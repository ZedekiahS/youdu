// LAN sync between two "devices" (two browser profiles) through the preview
// server's relay, plus offline start from the service worker. Run after
// `npm run build`. QA store only (?sandbox=1).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { preview } from "vite";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";

let server, browser, base;
before(async () => {
  process.env.YOUDU_SYNC_CODE = "246810";
  process.env.YOUDU_SYNC_DIR = await mkdtemp(path.join(tmpdir(), "youdu-sync-e2e-"));
  server = await preview({ preview: { host: "127.0.0.1", port: 4181 }, logLevel: "silent" });
  base = server.resolvedUrls.local[0] + "?sandbox=1#/";
  browser = await chromium.launch(
    process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
      : {},
  );
});
after(async () => {
  await browser?.close();
  await new Promise((resolve) => server?.httpServer.close(resolve));
});

async function device(options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "settings");
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  return { context, page, errors };
}
async function connect(page) {
  await page.getByLabel(/同步码/).fill("246810");
  await page.getByRole("button", { name: "连接" }).click();
}
async function addWeight(page, date, value) {
  await page.goto(base + "today");
  await page.getByRole("button", { name: "快捷记录" }).click();
  await page.getByRole("button", { name: "记录体重" }).click();
  await page.locator('input[name="date"]').fill(date);
  await page.locator('input[name="value"]').fill(String(value));
  await page.getByRole("button", { name: "确认保存" }).click();
  await page.getByRole("status").filter({ hasText: "体重已保存" }).waitFor();
}
async function addWater(page, amount = 250) {
  await page.goto(base + "today");
  await page.getByRole("button", { name: "记录饮水" }).click();
  await page.locator('input[name="amount"]').fill(String(amount));
  await page.getByRole("button", { name: "确认保存" }).click();
  await page.getByRole("status").filter({ hasText: "饮水已保存" }).waitFor();
}
async function sync(page) {
  await page.goto(base + "settings");
  await page.getByRole("button", { name: "同步这个档案" }).click();
  await page
    .getByRole("status")
    .filter({ hasText: /已合并|两边记录一致|已发送本机记录/ })
    .waitFor();
}

test("two devices exchange new records of the same profile", async () => {
  const a = await device();
  await a.page.locator('form input[name="name"]').first().fill("同步测试");
  await a.page.locator('form input[name="height"]').first().fill("170");
  await a.page.getByRole("button", { name: "创建并开始个人试用" }).click();
  await a.page.getByRole("heading", { level: 1 }).first().waitFor();
  await addWeight(a.page, "2026-12-01", 70.2);
  await a.page.goto(base + "settings");
  await connect(a.page);
  // Switching profiles while the first sync waits must still send this profile.
  let release;
  const held = new Promise((r) => (release = r));
  await a.page.route(/__youdu-sync\/profiles\/[^?]+/, async (route) => {
    if (route.request().method() === "GET") await held;
    await route.continue();
  });
  await a.page.getByRole("button", { name: "同步这个档案" }).click();
  await a.page.getByRole("button", { name: "体验用户" }).click();
  release();
  await a.page.waitForTimeout(1500);
  await a.page.unroute(/__youdu-sync\/profiles\/[^?]+/);
  const sent = await a.page.evaluate(() =>
    fetch("/__youdu-sync/profiles?space=qa", { headers: { "x-youdu-sync-code": "246810" } }).then(
      (r) => r.json(),
    ),
  );
  assert.deepEqual(
    sent.map((x) => x.name),
    ["同步测试"],
  );
  await a.page.goto(base + "settings");
  await a.page.getByRole("button", { name: "同步测试" }).click();
  await a.page.getByRole("heading", { level: 1 }).first().waitFor();

  const b = await device();
  await connect(b.page);
  await b.page.getByRole("button", { name: "加到本机" }).click();
  await b.page.getByRole("status").filter({ hasText: "加到本机并切换" }).waitFor();
  await addWeight(b.page, "2026-12-02", 69.8);
  await addWater(a.page);
  await sync(a.page);
  await addWater(b.page);
  await sync(b.page);

  await sync(a.page);
  await a.page.goto(base + "today");
  await a.page.getByText("500 毫升已记录").waitFor();
  await a.page.goto(base + "body");
  await a.page.locator(".facts-row strong", { hasText: "69.8 千克" }).waitFor();
  await a.page.locator(".facts-row strong", { hasText: "70.2 千克" }).waitFor();
  assert.deepEqual([...a.errors, ...b.errors], []);
  await a.context.close();
  await b.context.close();
});

test("lost upload receipt survives reload and an intervening upload from another device", async () => {
  const a = await device({ serviceWorkers: "block" }),
    b = await device();
  try {
    await a.page.locator('form input[name="name"]').first().fill("回执回归");
    await a.page.locator('form input[name="height"]').first().fill("170");
    await a.page.getByRole("button", { name: "创建并开始个人试用" }).click();
    await addWater(a.page, 500);
    await a.page.goto(base + "settings");
    await connect(a.page);
    await sync(a.page);
    await connect(b.page);
    await b.page
      .locator(".source-row")
      .filter({ hasText: "回执回归" })
      .getByRole("button", { name: "加到本机" })
      .click();
    await b.page.getByRole("status").filter({ hasText: "加到本机并切换" }).waitFor();
    await addWater(a.page, 100);
    await addWater(b.page, 200);
    await sync(b.page);
    const profileUrl = /__youdu-sync\/profiles\/[^?]+/;
    let committed;
    await a.page.route(profileUrl, async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      committed = (await route.fetch()).status();
      await route.abort("connectionreset");
    });
    await a.page.goto(base + "settings");
    await a.page.getByRole("button", { name: "同步这个档案" }).click();
    await a.page.getByRole("alert").filter({ hasText: "连不上电脑" }).waitFor();
    assert.equal(committed, 200);
    await a.page.unroute(profileUrl);
    await a.page.reload();
    await addWater(b.page, 50);
    await sync(b.page);
    await addWater(a.page, 25);
    await sync(a.page);
    await sync(b.page);
    for (const { page } of [a, b]) {
      await page.goto(base + "today");
      await page.getByText("875 毫升已记录").waitFor();
    }
  } finally {
    await a.context.close();
    await b.context.close();
  }
});

test("the installed app opens offline after the first visit", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(base + "today");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  // Pages and dialogs that were never opened online still load from the cache.
  await page.getByRole("button", { name: "快捷记录" }).click();
  await page.getByRole("button", { name: "记录饮水" }).click();
  await page.locator('input[name="amount"]').waitFor();
  await page.goto(base + "progress/week");
  await page.getByRole("button", { name: "周报" }).waitFor();
  await context.close();
});
