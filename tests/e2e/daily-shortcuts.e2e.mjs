// Only the built client is needed. Keep the AI replies local and the profiles disposable.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";
import { migrateState, packState, unpackState } from "../../src/storage-core.js";

const key = "youdu-disposable-prototype-v1-qa";
let browser, server, base;
before(async () => {
  server = await preview({
    configFile: false,
    build: { outDir: "dist/client" },
    preview: { host: "127.0.0.1", port: 4335 },
    logLevel: "silent",
  });
  base = server.resolvedUrls.local[0] + "?sandbox=1#/";
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
});

async function visit(t, data, path) {
  const page = await browser.newPage({
    viewport: { width: 320, height: 780 },
    timezoneId: "UTC",
    locale: "zh-CN",
    serviceWorkers: "block",
  });
  t.after(() => page.close());
  await page.clock.setFixedTime(new Date("2026-12-26T19:00:00Z"));
  const state = migrateState({ version: 2, profile: { name: "小叶" }, meals: [], ...data });
  await page.addInitScript(
    ([k, data]) => {
      if (location.search === "?sandbox=1" && !localStorage.getItem(k))
        localStorage.setItem(k, data);
    },
    [key, packState(state)],
  );
  await page.goto(base + path);
  await page.locator("h1").first().waitFor();
  return page;
}

test("Today keeps unfinished plans in view and expands the rest of the selected day", async (t) => {
  const plans = ["早餐", "午餐", "晚餐", "饭后散步"].map((title, i) => ({
    title,
    id: "p" + i,
    date: "2026-12-26",
    time: ["07:00", "12:00", "17:30", "19:30"][i],
    type: i === 3 ? "workout" : "meal",
    done: i < 2,
    skipped: i === 2,
  }));
  const page = await visit(t, { plans }, "today");
  const entries = page.locator(".agenda-entry");
  assert.match(await entries.first().innerText(), /饭后散步/);
  assert.equal(await entries.count(), 3);
  await page.getByRole("button", { name: "展开其余 1 项" }).click();
  assert.equal(await entries.count(), 4);
  await page.getByRole("button", { name: "2026-12-25" }).click();
  assert.equal(await entries.count(), 0);
  await page.getByRole("button", { name: /2026-12-26/ }).click();
  assert.equal(await entries.count(), 3);
  await page.getByRole("button", { name: "全部计划" }).click();
  await page.waitForURL(base + "plan/2026-12-26");
});

test("the weekly report links each pending date once and keeps the original week on return", async (t) => {
  const pendingMeals = ["2026-12-17", "2026-12-18", "2026-12-17", "2026-12-25"].map((date, i) => ({
    id: "f" + i,
    date,
    title: "早餐面包" + i,
    amountText: "一片",
    meal: "早餐",
  }));
  const page = await visit(t, { pendingMeals }, "progress/week/2026-12-18");
  await page.locator(".week-summary").waitFor();
  const buttons = page.getByRole("button", { name: /待核对饮食/ });
  assert.deepEqual(await buttons.allTextContents(), ["12-17", "12-18"]);
  await buttons.last().click();
  assert.equal(await page.getByLabel("饮食日记日期").inputValue(), "2026-12-18");
  await page.getByText("早餐面包1", { exact: true }).waitFor();
  await page.goBack();
  await page.locator(".week-summary").waitFor();
  await buttons.first().click();
  assert.equal(await page.getByLabel("饮食日记日期").inputValue(), "2026-12-17");
});

test("only the current AI review carries its quantity method across a reload", async (t) => {
  const page = await visit(t, {}, "food/diary/2026-12-25");
  await page.route("**/__youdu-ai/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/status"))
      return route.fulfill({ json: { ready: true, id: "openai", name: "OpenAI" } });
    if (path.endsWith("/meal"))
      return route.fulfill({
        json: {
          meal: "早餐",
          items: [{ name: "鸡蛋", grams: 100, amountText: "100克", estimated: false }],
        },
      });
    const choice = request
      .postDataJSON()
      .items[0].candidates.findIndex((x) => x.startsWith("鸡蛋（"));
    return route.fulfill({ json: { picks: [{ index: 0, choice }] } });
  });
  const open = async () => {
    await page.getByRole("button", { name: "拍照或一句话记餐" }).click();
    await page.getByLabel("吃了什么、吃了多少").fill("早餐吃了鸡蛋");
    await page.getByRole("button", { name: "识别", exact: true }).click();
  };
  await open();
  const review = page.getByRole("form", { name: "核对这一餐" });
  const method = review.getByLabel("份量依据");
  await review.getByLabel("鸡蛋的份量").fill("80");
  await method.selectOption("称量");
  await page.reload();
  assert.equal(await method.inputValue(), "称量");
  await review.getByRole("button", { name: "确认保存" }).click();
  await page.locator(".diary-entry").first().waitFor();
  const { meals } = unpackState(await page.evaluate((k) => localStorage.getItem(k), key));
  assert.deepEqual(
    meals.map((m) => [m.date, m.items[0].grams, m.quantityMethod]),
    [["2026-12-25", 80, "称量"]],
  );
  await open();
  assert.equal(await method.inputValue(), "估计");
});
