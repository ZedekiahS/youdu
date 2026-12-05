// LAN sync between two "devices" (two browser profiles) through the preview
// server's relay, plus offline start from the service worker. Run after
// `npm run build`. QA store only (?sandbox=1).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { preview } from "vite";
import { chromium } from "playwright";

let server, browser, base;
before(async () => {
  process.env.YOUDU_SYNC_CODE = "246810";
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

async function device() {
  const context = await browser.newContext();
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
  await sync(a.page);

  const b = await device();
  await connect(b.page);
  await b.page.getByRole("button", { name: "加到本机" }).click();
  await b.page.getByRole("status").filter({ hasText: "加到本机并切换" }).waitFor();
  await addWeight(b.page, "2026-12-02", 69.8);
  await sync(b.page);

  await sync(a.page);
  await a.page.goto(base + "body");
  await a.page.locator(".facts-row strong", { hasText: "69.8 千克" }).waitFor();
  await a.page.locator(".facts-row strong", { hasText: "70.2 千克" }).waitFor();
  assert.deepEqual([...a.errors, ...b.errors], []);
  await a.context.close();
  await b.context.close();
});

test("the installed app opens offline after the first visit", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(base + "today");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  await context.setOffline(true);
  await page.reload();
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  await context.close();
});
