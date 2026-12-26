import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { aiRelay, chooseProvider } from "../scripts/ai-relay.mjs";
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

// One local server stands in for all three services, so the real requests are
// what gets checked. `answer` is the reply text, or a refused status and error.
const replies = {
  "/v1/messages": (text) => ({
    type: "message",
    role: "assistant",
    stop_reason: text ? "end_turn" : "schema_enforcement_failed",
    content: [{ type: "text", text }],
  }),
  "/responses": (text) => ({
    status: text ? "completed" : "incomplete",
    output: [
      { type: "reasoning", summary: [] },
      { type: "message", content: [{ type: "output_text", text }] },
    ],
  }),
  "/chat/completions": (text) => ({
    choices: [{ finish_reason: text ? "stop" : "length", message: { content: text } }],
  }),
};
async function setUp(env, limit) {
  const seen = [],
    answer = { text: '{"items":[]}' };
  const service = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const path = req.url.split("?")[0];
      seen.push({ path, auth: req.headers.authorization, body: JSON.parse(body) });
      res.writeHead(answer.status || 200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          answer.status ? { type: "error", error: answer.error } : replies[path](answer.text),
        ),
      );
    });
  });
  const routes = [];
  const computer = { middlewares: { use: (path, fn) => routes.push([path, fn]) } };
  const authorize = lanSyncRelay(computer, { code: "123456", dir: false });
  aiRelay(computer, { authorize, env: () => env, baseURL: service.url, limit });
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
  const log = console.error,
    errors = [];
  console.error = (...args) => errors.push(args.join(" "));
  const close = () => {
    console.error = log;
    service.server.close();
    app.server.close();
  };
  return { seen, answer, call, close, errors };
}

test("the relay keeps the key on the computer, checks the code and caps requests", async () => {
  const env = {},
    { seen, answer, call, close } = await setUp(env, 3);
  const body = { ...sentence, provider: "claude" };
  try {
    assert.equal((await call("status", null, "000000")).status, 401);
    assert.equal((await call("status")).body.ready, false);
    assert.equal((await call("meal", body)).status, 503);
    env.YOUDU_ANTHROPIC_API_KEY = "test-key";
    assert.equal((await call("status")).body.name, "Claude");
    assert.equal((await call("meal", { ...body, text: "饭".repeat(501) })).status, 400);
    // A page still showing another service, or none, sends nothing.
    assert.equal((await call("meal", { ...body, provider: "openai" })).status, 409);
    assert.equal((await call("meal", sentence)).status, 409);
    assert.equal(seen.length, 0);

    assert.equal((await call("meal", body)).status, 200);
    answer.text = "";
    assert.equal((await call("meal", body)).status, 502);
    answer.text = '{"other":1}';
    assert.equal((await call("meal", body)).status, 502);
    assert.equal((await call("meal", body)).status, 429);
    assert.equal(seen.length, 3);
  } finally {
    close();
  }
});

for (const [id, keyName, path, input] of [
  ["claude", "YOUDU_ANTHROPIC_API_KEY", "/v1/messages", (b) => b.messages[0].content],
  ["openai", "YOUDU_OPENAI_API_KEY", "/responses", (b) => b.input],
  ["deepseek", "YOUDU_DEEPSEEK_API_KEY", "/chat/completions", (b) => b.messages[1].content],
])
  test(`${id} gets only the sentence, and its errors are explained`, async () => {
    const { seen, answer, call, close } = await setUp({ [keyName]: " test-key " });
    // Extra fields from the page never reach the model.
    const ask = () => call("meal", { ...sentence, provider: id, weights: [70] });
    try {
      assert.deepEqual(await ask(), { status: 200, body: { items: [] } });
      assert.equal(seen[0].path, path);
      assert.equal(seen[0].auth, "Bearer test-key");
      assert.deepEqual(JSON.parse(input(seen[0].body)), sentence);
      assert.ok(!JSON.stringify(seen[0].body).includes("weights"));
      assert.ok(JSON.stringify(seen[0].body).includes("searchTerms"));
      if (id === "openai") assert.equal(seen[0].body.store, false);
      for (const [status, error, expected] of [
        [401, { type: "authentication_error", message: "bad key" }, keyName],
        [402, { type: "billing_error", message: "no balance" }, "额度"],
        [400, { type: "invalid_request_error", message: "Other" }, "400"],
      ]) {
        Object.assign(answer, { status, error });
        const failed = await ask();
        assert.equal(failed.status, 502);
        assert.ok(failed.body.error.includes(expected), failed.body.error);
        assert.ok(!failed.body.error.includes("test-key"));
      }
      if (id !== "openai") return;
      Object.assign(answer, { status: 429, error: { code: "credit_balance_exhausted" } });
      assert.match((await ask()).body.error, /额度/);
      Object.assign(answer, { status: 429, error: { code: "rate_limit_exceeded" } });
      assert.match((await ask()).body.error, /限流/);
    } finally {
      close();
    }
  });

const jpeg = Buffer.from("ffd8ffe000104a464946", "hex").toString("base64"),
  dataUrl = "data:image/jpeg;base64," + jpeg;

test("the relay logs no meal content from malformed answers or provider errors", async () => {
  const { answer, call, close, errors } = await setUp({ YOUDU_OPENAI_API_KEY: "test-key" });
  const note = "PRIVATE_NOTE";
  const ask = () => call("photo", { ...sentence, provider: "openai", photo: jpeg, text: note });
  try {
    answer.text = note;
    assert.equal((await ask()).status, 502);
    answer.status = 400;
    answer.error = { message: note + jpeg };
    assert.equal((await ask()).status, 502);
    assert.equal(errors.length, 2);
    assert.ok(!errors.some((line) => line.includes("PRIVATE") || line.includes(jpeg)));
    assert.match(errors[0], /OpenAI.*响应/);
    assert.match(errors[1], /OpenAI.*HTTP 400/);
  } finally {
    close();
  }
});

for (const [id, keyName, model, parts] of [
  [
    "claude",
    "YOUDU_ANTHROPIC_API_KEY",
    "claude-opus-5-6",
    (b) => [b.messages[0].content[0].source.data, b.messages[0].content[1].text],
  ],
  [
    "openai",
    "YOUDU_OPENAI_API_KEY",
    "gpt-6.2-sol",
    (b) => [b.input[0].content[0].image_url, b.input[0].content[1].text],
  ],
  // DeepSeek's text model takes no pictures, so its photo model is another one.
  [
    "deepseek",
    "YOUDU_DEEPSEEK_API_KEY",
    "deepseek-flash",
    (b) => [b.messages[1].content[0].image_url.url, b.messages[1].content[1].text],
  ],
])
  test(`${id} gets the photo once, with the note beside it`, async () => {
    const { seen, call, close } = await setUp({ [keyName]: "test-key" });
    const note = { ...sentence, text: "" },
      send = (photo) => call("photo", { ...note, provider: id, photo });
    try {
      assert.ok((await call("status")).body.photo);
      for (const bad of [undefined, "", dataUrl, "aGVsbG8=", jpeg + "A".repeat(4 * 1024 * 1024)])
        assert.equal((await send(bad)).status, 400);
      assert.equal(seen.length, 0);
      assert.equal((await send(jpeg)).status, 200);
      assert.equal(seen[0].body.model, model);
      const [picture, input] = parts(seen[0].body);
      assert.equal(picture, id === "claude" ? jpeg : dataUrl);
      assert.deepEqual(JSON.parse(input), note);
      // Picking among library foods works without a sentence, and without the photo.
      const items = [{ name: "米饭", candidates: ["白米饭"] }];
      await call("match", { provider: id, text: "", items, photo: jpeg });
      assert.equal(seen.length, 2);
      assert.ok(!JSON.stringify(seen[1].body).includes(jpeg));
    } finally {
      close();
    }
  });

test("the filled-in key picks the service, and .env can name one", () => {
  const openai = { YOUDU_OPENAI_API_KEY: "o" },
    deepseek = { YOUDU_DEEPSEEK_API_KEY: "d" };
  assert.equal(chooseProvider(deepseek).id, "deepseek");
  assert.equal(chooseProvider({ ...deepseek, ...openai }).id, "openai");
  const named = chooseProvider({ ...deepseek, ...openai, YOUDU_AI_PROVIDER: " DeepSeek " });
  assert.deepEqual([named.id, named.key], ["deepseek", "d"]);
  // A named service without a key is a mistake to report, not to work around.
  assert.match(chooseProvider({ ...openai, YOUDU_AI_PROVIDER: "claude" }).problem, /ANTHROPIC/);
  assert.match(chooseProvider({ ...openai, YOUDU_AI_PROVIDER: "gemini" }).problem, /只能填/);
  assert.ok(chooseProvider({}).problem);
});

test("the page never contains a key's name or a service address", () => {
  const dir = "dist/client/assets/";
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
    const built = readFileSync(dir + file, "utf8");
    assert.doesNotMatch(built, /YOUDU_\w+_API_KEY|api\.(anthropic|openai|deepseek)\.com/, file);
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

test("explicit weights and volumes keep their decimals, estimates still round", () => {
  const { items } = readMeal(
    {
      items: [
        { name: "食盐", grams: 1.5, estimated: false },
        { name: "生抽", ml: 2.75, estimated: false },
        { name: "牛奶", grams: 252.7, ml: 250.3, estimated: true },
      ],
    },
    "2026-12-26",
  );
  assert.equal(amountFor(items[0], { basisUnit: "g" }), 1.5);
  assert.equal(amountFor(items[1], { basisUnit: "ml" }), 2.75);
  assert.equal(amountFor(items[1], { basisUnit: "g" }), "");
  assert.deepEqual([items[2].grams, items[2].ml], [253, 250]);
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
