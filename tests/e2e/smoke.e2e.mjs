// Browser smoke tests for the main personal flows. Run after `npm run build`:
//   npm run test:e2e
// Uses the QA store (?sandbox=1) in a fresh browser profile; never real data.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { preview } from "vite";
import { chromium } from "playwright";

let server, browser, base;
before(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 4179 }, logLevel: "silent" });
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

async function open(context, route = "today") {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + route);
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  return { page, errors };
}
async function addWeight(page, value) {
  await page.getByRole("button", { name: "快捷记录" }).click();
  await page.getByRole("button", { name: "记录体重" }).click();
  await page.locator('input[name="value"]').fill(String(value));
  await page.getByRole("button", { name: "确认保存" }).click();
  await page.getByRole("status").filter({ hasText: "体重已保存" }).waitFor();
}

test("a weight survives reload", async () => {
  const context = await browser.newContext();
  const { page, errors } = await open(context);
  await addWeight(page, 66.6);
  await page.reload();
  await page.getByText("66.6").first().waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("search a food and record it in the diary", async () => {
  const context = await browser.newContext();
  const { page, errors } = await open(context, "food/foods");
  await page.getByRole("searchbox", { name: "搜索食品" }).fill("鸡蛋");
  await page.locator(".food-row").first().click();
  await page.getByRole("button", { name: "单独记入一餐" }).click();
  await page.getByRole("button", { name: "确认保存" }).click();
  await page.getByRole("status").filter({ hasText: "已保存实际摄入" }).waitFor();
  await page.goto(base + "food/diary");
  assert.ok((await page.locator(".diary-entry").count()) > 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("only one tab edits at a time and a takeover loads the latest records", async () => {
  const context = await browser.newContext();
  const a = await open(context);
  await addWeight(a.page, 61.2);
  // Opening a second tab hands it the editor role; the first becomes read-only.
  const b = await open(context);
  await b.page.getByText("61.2").first().waitFor();
  await a.page.getByText("另一页面拥有编辑权").waitFor();
  await addWeight(b.page, 61.4);
  await a.page.getByRole("button", { name: "载入最新资料并在此编辑" }).click();
  await a.page.getByText("61.4").first().waitFor();
  await b.page.getByText("另一页面拥有编辑权").waitFor();
  // The tab without the editor role cannot overwrite the other one.
  await b.page.getByRole("button", { name: "快捷记录" }).click();
  await b.page.getByRole("button", { name: "记录体重" }).click();
  await b.page.locator('input[name="value"]').fill("70.0");
  await b.page.getByRole("button", { name: "确认保存" }).click();
  await b.page.getByText("当前页面未取得编辑权").waitFor();
  await a.page.reload();
  await a.page.getByText("61.4").first().waitFor();
  assert.equal(await a.page.getByText("70.0").count(), 0);
  assert.deepEqual([...a.errors, ...b.errors], []);
  await context.close();
});

test("export a backup and import it as a new profile", async () => {
  const context = await browser.newContext({ acceptDownloads: true });
  const { page, errors } = await open(context, "settings");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出备份（含报告原件）" }).click();
  const file = path.join(await mkdtemp(path.join(tmpdir(), "youdu-")), "backup.json");
  await (await download).saveAs(file);
  await page.getByText("上次导出：").waitFor();
  await page.getByLabel("导入有度备份").setInputFiles(file);
  await page.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
  await page.getByText("（恢复）").first().waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("an unsent assistant draft survives a reload", async () => {
  const context = await browser.newContext();
  const { page, errors } = await open(context, "assistant");
  await page.getByRole("switch", { name: "开启 AI 流程演示" }).check();
  await page.getByLabel("给 AI 助手的消息").fill("查询 鸡蛋 的来源");
  await page.waitForTimeout(1200);
  await page.reload();
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  assert.equal(await page.getByLabel("给 AI 助手的消息").inputValue(), "查询 鸡蛋 的来源");
  assert.deepEqual(errors, []);
  await context.close();
});

test("a broken stored record shows a recovery screen instead of a blank page", async () => {
  const context = await browser.newContext();
  const { page } = await open(context);
  await page.evaluate(() => {
    const key = "youdu-disposable-prototype-v1-qa";
    const data = JSON.parse(localStorage.getItem(key));
    const today = new Date().toLocaleDateString("sv-SE");
    data.state.plans.push({ id: "bad", date: today, time: "08:00", type: "habit", title: {} });
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.reload();
  await page.getByRole("heading", { name: "页面出错了" }).waitFor();
  await page.getByRole("button", { name: "下载原始数据（含本机全部档案）" }).waitFor();
  await context.close();
});

test("a failed save is reported as failed and leaves storage unchanged", async () => {
  const context = await browser.newContext();
  const { page, errors } = await open(context);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "youdu-disposable-prototype-v1-qa")
        throw new DOMException("full", "QuotaExceededError");
      return original.call(this, key, value);
    };
  });
  await page.getByRole("button", { name: "快捷记录" }).click();
  await page.getByRole("button", { name: "记录体重" }).click();
  await page.locator('input[name="value"]').fill("59.9");
  await page.getByRole("button", { name: "确认保存" }).click();
  await page.getByText("浏览器存储已满或不可用").waitFor();
  await page.reload();
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  assert.equal(await page.getByText("59.9").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
