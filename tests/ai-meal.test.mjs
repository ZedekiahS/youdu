import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { aiRelay } from "../scripts/ai-relay.mjs";
import { lanSyncRelay } from "../scripts/lan-sync-relay.mjs";
import {
  amountFor,
  applyPicks,
  candidatesFor,
  readMeal,
  recipePortion,
} from "../src/meal-sentence.js";

const listen = async (handler) => {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
};
const sentence = { text: "一碗米饭", today: "2026-12-24", weekday: "周四", time: "12:30" };

test("the relay keeps the key on the computer, checks the code and caps requests", async () => {
  // Stands in for api.anthropic.com, so the real SDK request is what gets checked.
  const seen = [];
  let answer = { status: 200, stop: "end_turn", text: '{"items":[]}' };
  const claude = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ headers: req.headers, body: JSON.parse(body) });
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          answer.status === 200
            ? {
                type: "message",
                role: "assistant",
                stop_reason: answer.stop,
                content: [{ type: "text", text: answer.text }],
              }
            : { type: "error", error: { type: "authentication_error", message: "bad key" } },
        ),
      );
    });
  });
  const routes = [];
  const computer = { middlewares: { use: (path, fn) => routes.push([path, fn]) } };
  let key = "";
  const authorize = lanSyncRelay(computer, { code: "123456", dir: false });
  aiRelay(computer, { authorize, apiKey: () => key, baseURL: claude.url, limit: 3 });
  const app = await listen((req, res) => {
    const [path, fn] = routes.find(([p]) => req.url.startsWith(p));
    req.url = req.url.slice(path.length);
    fn(req, res);
  });
  const call = async (path, body, code = "123456") => {
    const res = await fetch(app.url + "/__youdu-ai/" + path, {
      method: body ? "POST" : "GET",
      headers: { "x-youdu-sync-code": code },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const log = console.error;
  console.error = () => {};
  try {
    assert.equal((await call("status", null, "000000")).status, 401);
    assert.deepEqual((await call("status")).body, { ready: false });
    assert.equal((await call("meal", sentence)).status, 503);
    key = "test-key";
    assert.deepEqual((await call("status")).body, { ready: true });
    assert.equal((await call("meal", { ...sentence, text: "饭".repeat(501) })).status, 400);
    assert.equal(seen.length, 0);

    // Extra fields from the page never reach the model.
    assert.deepEqual(await call("meal", { ...sentence, weights: [70] }), {
      status: 200,
      body: { items: [] },
    });
    assert.equal(seen[0].headers.authorization, "Bearer test-key");
    assert.deepEqual(JSON.parse(seen[0].body.messages[0].content), sentence);
    assert.equal(seen[0].body.output_config.format.type, "json_schema");

    answer = { status: 200, stop: "schema_enforcement_failed", text: "{" };
    assert.equal((await call("meal", sentence)).status, 502);
    answer = { status: 401 };
    const rejected = await call("meal", sentence);
    assert.equal(rejected.status, 502);
    assert.match(rejected.body.error, /密钥/);
    assert.ok(!JSON.stringify(rejected).includes("test-key"));
    assert.equal((await call("meal", sentence)).status, 429);
    assert.equal(seen.length, 3);
  } finally {
    console.error = log;
    claude.server.close();
    app.server.close();
  }
});

test("the page never contains the key's name or the SDK", () => {
  const dir = "dist/client/assets/";
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
    const built = readFileSync(dir + file, "utf8");
    assert.ok(!built.includes("YOUDU_ANTHROPIC_API_KEY"), file);
    assert.ok(!built.includes("api.anthropic.com"), file);
  }
});

test("a reading is checked before it reaches the form", () => {
  const read = readMeal(
    {
      date: "2027-01-01",
      meal: "夜宵",
      items: [
        { name: " 豆浆 ", amountText: "", grams: 250.4, ml: 250, searchTerms: ["豆浆", 3] },
        { name: "", grams: 1 },
        { name: "饭", amountText: "一碗", grams: -5, ml: null, estimated: false },
      ],
    },
    "2026-12-24",
  );
  assert.equal(read.date, "2026-12-24");
  assert.equal(read.meal, "午餐");
  assert.deepEqual(
    read.items.map((i) => [i.name, i.amountText, i.grams, i.ml, i.estimated, i.terms]),
    [
      ["豆浆", "未说明", 250, 250, true, ["豆浆"]],
      ["饭", "一碗", null, null, false, ["饭"]],
    ],
  );
  // A sentence without a date goes to the diary day it was opened from.
  assert.equal(readMeal({ date: null }, "2026-12-24", "2026-12-20").date, "2026-12-20");
  assert.equal(readMeal({ date: "2026-12-23" }, "2026-12-24", "2026-12-20").date, "2026-12-23");
  // Foods kept in millilitres take millilitres and are never converted from grams.
  assert.equal(amountFor(read.items[0], { basisUnit: "ml" }), 250);
  assert.equal(amountFor({ grams: 200, ml: null }, { basisUnit: "ml" }), "");
});

test("candidates mix recipes and every search term, and only offered picks count", () => {
  const entries = Array.from({ length: 40 }, (_, i) => ({
    id: "f" + i,
    name: "鸡蛋" + i,
    originalName: "",
    sourceLabel: "来源",
  })).concat({ id: "rice", name: "米饭", originalName: "", sourceLabel: "来源" });
  const recipes = [{ id: "te", name: "番茄炒蛋" }];
  const options = candidatesFor(["番茄炒蛋", "鸡蛋", "米饭"], entries, recipes);
  assert.equal(options.length, 24);
  assert.deepEqual(options[0], { id: "recipe:te", label: "番茄炒蛋（菜谱）" });
  assert.ok(options.some((o) => o.id === "rice"));
  const picks = [
    { index: 0, choice: 0 },
    { index: 1, choice: 99 },
  ];
  assert.deepEqual(
    applyPicks([{ options }, { options }, { options }], { picks }).map((i) => i.choice),
    ["recipe:te", "", ""],
  );
});

test("a recipe portion keeps the ingredient proportions", () => {
  const recipe = {
    ingredients: [
      { foodId: "a", grams: 300 },
      { foodId: "b", grams: 100 },
    ],
  };
  assert.deepEqual(
    recipePortion(recipe, 200).map((i) => i.grams),
    [150, 50],
  );
});
