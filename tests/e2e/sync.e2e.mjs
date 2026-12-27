// LAN sync between two "devices" (two browser profiles) through the preview
// server's relay, plus offline start from the service worker. Run after
// `npm run build`. QA store only (?sandbox=1).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { preview } from "vite";
import { mkdtemp, readFile } from "node:fs/promises";
import foods from "../../src/foods.json" with { type: "json" };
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

const LIBRARY = "**/data/**";
async function device(options, { libraryBlocked } = {}) {
  const context = await browser.newContext(options);
  // The background download fails, as when the connection is lost right away.
  if (libraryBlocked) await context.route(LIBRARY, (route) => route.abort());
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
async function upload(page, button) {
  const put = page.waitForResponse(
    (r) => r.request().method() === "PUT" && r.url().includes("/__youdu-sync/profiles/"),
  );
  await button.click();
  assert.equal((await put).status(), 200);
  await page.getByRole("button", { name: "同步这个档案" }).waitFor();
}
async function sync(page) {
  await page.goto(base + "settings");
  await upload(page, page.getByRole("button", { name: "同步这个档案" }));
  await page
    .getByRole("status")
    .filter({ hasText: /已合并|两边记录一致|已发送本机记录/ })
    .waitFor();
}

test("personal screens keep recording and privacy controls without demo instructions", async (t) => {
  const { context, page, errors } = await device();
  t.after(() => context.close());
  await page.locator('form input[name="name"]').first().fill("小禾");
  await page.locator('form input[name="height"]').first().fill("168");
  await page.getByRole("button", { name: "创建并开始个人试用" }).click();
  await page.locator("h1").filter({ hasText: "小禾" }).waitFor();
  const check = async () =>
    assert.doesNotMatch(
      await page.locator("body").innerText(),
      /试用|原型|示例档案|示例训练|演示|资料查询（旧）|预览服务器|npm run|\.env\b|YOUDU_/,
    );
  await check();
  await page.goto(base + "settings");
  await page.getByText("创建另一个个人档案").click();
  await page.getByRole("button", { name: "创建档案", exact: true }).waitFor();
  await page.getByText("数据使用与共享说明").click();
  await page.getByText(/都会传递报告原件/).waitFor();
  await check();
  await page.goto(base + "workout-plan/template");
  await page.getByText(/请量力而行/).waitFor();
  await page.getByRole("button", { name: "开始这次训练" }).waitFor();
  await check();
  await page.goto(base + "assistant");
  await page.getByText("拍照或一句话记餐", { exact: true }).waitFor();
  await page.getByText("会发送什么").click();
  await page.getByText(/身体资料、报告和以往记录不会发送/).waitFor();
  assert.equal(await page.locator(".chat-panel").count(), 0);
  await check();

  // An older profile may still have a draft linked to a recipe.
  await page.goto(base + "assistant/recipe/tomato-eggs");
  const input = page.getByLabel("本机查询内容");
  await input.fill("这道菜的营养从哪来");
  await input.blur();
  await page.goto(base + "assistant");
  await page.getByText("本机查询与对话记录").click();
  await page.getByRole("button", { name: "番茄炒蛋" }).click();
  await page.waitForURL(base + "assistant/recipe/tomato-eggs");
  // The hash can change while the general chat still shows its identically labelled input.
  await page.getByRole("button", { name: "正在讨论：番茄炒蛋", exact: true }).waitFor();
  assert.equal(await input.inputValue(), "这道菜的营养从哪来");
  await check();
  assert.deepEqual(errors, []);
});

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
  await a.page.getByRole("button", { name: "切换到体验用户" }).click();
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
  await a.page.getByRole("button", { name: "切换到同步测试" }).click();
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

async function waterPair(t, name) {
  const a = await device({ serviceWorkers: "block" }),
    b = await device();
  t.after(() => Promise.all([a.context.close(), b.context.close()]));
  await a.page.locator('form input[name="name"]').first().fill(name);
  await a.page.locator('form input[name="height"]').first().fill("170");
  await a.page.getByRole("button", { name: "创建并开始个人试用" }).click();
  await addWater(a.page, 500);
  await a.page.goto(base + "settings");
  await connect(a.page);
  await sync(a.page);
  await connect(b.page);
  await b.page
    .locator(".source-row")
    .filter({ hasText: name })
    .getByRole("button", { name: "加到本机" })
    .click();
  await b.page.getByRole("status").filter({ hasText: "加到本机并切换" }).waitFor();
  return [a, b];
}
const clickButton = (p, name) => p.getByRole("button", { name, exact: true }).click();
async function exportProfile(p) {
  await p.goto(base + "settings");
  const download = p.waitForEvent("download");
  await clickButton(p, "导出备份（含报告原件）");
  const file = await (await download).path();
  return { file, data: JSON.parse(await readFile(file, "utf8")) };
}

test("corrected daily water and a later drink survive extra sync, reload and profile changes on separate devices", async (t) => {
  const [{ page: a, errors: ea }, { page: b, errors: eb }] = await waterPair(t, "更正和新增");
  const height = async (p, value) => {
    await p.goto(base + "body");
    await clickButton(p, "基础资料");
    await p.locator("input[name=height]").fill(value);
    await clickButton(p, "保存基础资料");
    await p.getByRole("status").filter({ hasText: "基础资料已保存" }).waitFor();
  };
  await a.goto(base + "plan");
  await clickButton(a, "调整目标");
  await a.locator("[name=targetWeight]").fill("64");
  await clickButton(a, "确认保存");
  await a.getByRole("dialog").waitFor({ state: "hidden" });
  await height(b, "172");
  for (const [index, total] of ["300", "200"].entries()) {
    await a.goto(base + "today");
    await clickButton(a, "记录饮水");
    await a.locator("[name=mode]").selectOption("total");
    await a.locator("[name=amount]").fill(total);
    await clickButton(a, "确认保存");
    await a.getByText(total + " 毫升已记录").waitFor();
    await sync(a);
    if (index) await sync(a);
    await addWater(b, 100);
    for (const p of [b, a, b]) await sync(p);
    for (const p of [a, b]) {
      await p.goto(base + "today");
      await p.reload();
      await p.getByText(Number(total) + 100 + " 毫升已记录").waitFor();
      const {
        data: {
          state: { profile },
        },
      } = await exportProfile(p);
      assert.equal(profile.height, 172);
      assert.equal(profile.targetWeight, 64);
    }
  }
  await height(a, "173");
  await height(b, "174");
  await sync(a);
  await b.goto(base + "settings");
  await clickButton(b, "同步这个档案");
  const review = b.getByRole("form", { name: "核对同步记录" });
  await review.getByText("身高（厘米）").waitFor();
  await review.getByLabel(/同步副本.*173/).check();
  await clickButton(review, "确认并继续同步");
  await review.waitFor({ state: "hidden" });
  await sync(a);
  for (const p of [a, b]) assert.equal((await exportProfile(p)).data.state.profile.height, 173);
  assert.deepEqual([...ea, ...eb], []);
});

test("report deletion versus a new reading can defer files, sync a weight, restore the original and relink old data", async (t) => {
  const [{ page: a, errors: ea }, { page: b, errors: eb }] = await waterPair(t, "原件冲突");
  await b.setViewportSize({ width: 390, height: 844 });
  const reports = async (p) => {
    await p.goto(base + "body");
    await clickButton(p, "报告资料");
  };
  const png = await a.screenshot({ type: "png", clip: { x: 0, y: 0, width: 26, height: 26 } });
  await reports(a);
  await clickButton(a, "添加资料");
  const dialog = a.getByRole("dialog");
  await dialog
    .locator("input[type=file]")
    .setInputFiles({ name: "复查.png", mimeType: "image/png", buffer: png });
  await clickButton(dialog, "确认保存");
  await dialog.waitFor({ state: "hidden" });
  await sync(a);
  await sync(b);
  await reports(b);
  await clickButton(b, "录入指标 复查.png");
  const form = b.getByRole("form", { name: "录入报告指标" });
  for (const [name, value] of Object.entries({
    name: "测试指标",
    value: "3",
    unit: "U",
    location: "1",
    originalText: "测试指标 3 U",
  }))
    await form.locator("[name=" + name + "]").fill(value);
  await form.getByRole("checkbox").check();
  await clickButton(form, "保存核对指标");
  await b.getByRole("status").filter({ hasText: "指标已保存" }).waitFor();
  await addWeight(b, "2025-01-02", 68);
  await reports(a);
  await clickButton(a, "删除报告");
  await clickButton(a, "确认永久删除");
  await a.getByRole("status").filter({ hasText: "已删除此报告" }).waitFor();
  await sync(a);
  await b.goto(base + "settings");
  const review = b.getByRole("form", { name: "核对同步记录" });
  await clickButton(b, "同步这个档案");
  await review.getByText(/复查.png.*测试指标/).waitFor();
  await clickButton(review, "取消同步");
  await clickButton(b, "同步这个档案");
  await review.getByLabel(/暂不合并报告/).check();
  await clickButton(review, "确认并继续同步");
  await b.getByText(/上次只同步了其他记录/).waitFor();
  await sync(a);
  const partial = (await exportProfile(a)).data;
  assert.equal(partial.state.weights[0].value, 68);
  assert.equal(partial.files.length, 0);
  await b.reload();
  await b.getByText(/上次只同步了其他记录/).waitFor();
  await clickButton(b, "同步这个档案");
  await review.getByLabel(/保留列出的报告/).check();
  await clickButton(review, "确认并继续同步");
  await b.getByRole("status").filter({ hasText: "已合并" }).waitFor();
  await sync(a);
  await sync(b);
  const { file, data } = await exportProfile(a);
  assert.equal(data.state.indicators[0].reportId, data.state.reports[0].id);
  assert.deepEqual(Buffer.from(data.files[0].base64, "base64"), png);
  await a.getByLabel("导入有度备份").setInputFiles(file);
  await a.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
  await a.reload();
  await reports(a);
  await clickButton(a, "查看原件");
  await dialog.locator(".report-preview").evaluate((img) => img.decode());
  const original = a.waitForEvent("download");
  await dialog.getByRole("link", { name: /下载原件/ }).click();
  assert.deepEqual(await readFile(await (await original).path()), png);

  // A legacy reading lost its report link. Require explicit association.
  data.state.indicators[0].reportId = "older-missing-id";
  await b.getByLabel("导入有度备份").setInputFiles({
    name: "旧档案.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await b.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
  await b.reload();
  await sync(b);
  await b.goto(base + "body");
  await clickButton(b, "测量与指标");
  await b.getByText(/原件待重新关联/).waitFor();
  await clickButton(b, "重新关联原件");
  assert.equal(await form.locator("select[name=reportId]").inputValue(), "");
  await form.locator("select[name=reportId]").selectOption({ index: 1 });
  await form.getByRole("checkbox").check();
  await clickButton(form, "保存指标更正");
  await b.getByRole("status").filter({ hasText: "指标已保存" }).waitFor();
  await sync(b);
  const fixed = (await exportProfile(b)).data.state;
  assert.equal(fixed.indicators[0].reportId, fixed.reports[0].id);
  assert.equal(fixed.indicators[0].corrections[0].before.unlinkedReportId, "older-missing-id");
  assert.deepEqual([...ea, ...eb], []);
});

async function loseWaterReply(page) {
  const profileUrl = /__youdu-sync\/profiles\/[^?]+/;
  let committed;
  await page.route(profileUrl, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    committed = (await route.fetch()).status();
    await route.abort("connectionreset");
  });
  await page.goto(base + "settings");
  await page.getByRole("button", { name: "同步这个档案" }).click();
  await page.getByRole("alert").filter({ hasText: "连不上电脑" }).waitFor();
  assert.equal(committed, 200);
  await page.unroute(profileUrl);
  await page.reload();
}

test("a drink back to the old total survives a shared reset, lost receipt, reload and backup", async (t) => {
  const [{ page: a, errors: ea }, { page: b, errors: eb }] = await waterPair(t, "补回原水量");
  for (const p of [a, b]) {
    await p.goto(base + "today");
    await clickButton(p, "记录饮水");
    await p.locator("[name=mode]").selectOption("total");
    await p.locator("[name=amount]").fill("250");
    await clickButton(p, "确认保存");
    await p.getByText("250 毫升已记录").waitFor();
  }
  await addWater(b);
  await sync(a);
  await loseWaterReply(b);
  for (const p of [b, a, b]) await sync(p);
  for (const p of [a, b]) {
    const { file, data } = await exportProfile(p);
    assert.deepEqual(Object.values(data.state.water), [500]);
    await p.getByLabel("导入有度备份").setInputFiles(file);
    await p.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
    await p.reload();
    await p.goto(base + "today");
    await p.getByText("500 毫升已记录").waitFor();
  }
  assert.deepEqual([...ea, ...eb], []);
});

test("deletion on the stale device offers the corrected reading and preserves undo after sync and restore", async (t) => {
  const [{ page: a, errors: ea }, { page: b, errors: eb }] = await waterPair(t, "更正和删除");
  await addWeight(a, "2025-01-05", 68);
  await sync(a);
  await sync(b);
  await a.goto(base + "body");
  await clickButton(a, "更正");
  await a.locator("input[name=value]").fill("66.4");
  await clickButton(a, "确认保存");
  await a.getByRole("dialog").waitFor({ state: "hidden" });
  await sync(a);
  await b.goto(base + "body");
  await b.getByRole("button", { name: /删除.*体重记录/ }).click();
  await b.goto(base + "settings");
  await clickButton(b, "同步这个档案");
  const review = b.getByRole("form", { name: "核对同步记录" });
  await review.getByText(/删除时.*68 千克/).waitFor();
  await review.getByText(/更正后.*66.4 千克/).waitFor();
  await review.getByLabel(/移到已删除记录/).check();
  await upload(b, review.getByRole("button", { name: "确认并继续同步" }));
  for (const p of [a, b]) await sync(p);
  for (const p of [a, b]) {
    const { file, data } = await exportProfile(p);
    assert.equal(data.state.weights.length, 0);
    const w = data.state.deletedRecords.find((d) => d.kind === "weights").record;
    assert.equal(w.value, 66.4);
    assert.equal(w.corrections[0].before.value, 68);
    await p.getByLabel("导入有度备份").setInputFiles(file);
    await p.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
    await p.reload();
    await p.goto(base + "body");
    await p.getByText("查看并恢复").click();
    await clickButton(p, "恢复这条记录");
    await clickButton(p, "撤销最近更正");
    assert.equal((await exportProfile(p)).data.state.weights[0].value, 68);
  }
  assert.deepEqual([...ea, ...eb], []);
});

test("lost upload receipt survives reload and an intervening upload from another device", async (t) => {
  const [a, b] = await waterPair(t, "回执回归");
  await addWater(a.page, 100);
  await addWater(b.page, 200);
  await sync(b.page);
  await loseWaterReply(a.page);
  await addWater(b.page, 50);
  await sync(b.page);
  await addWater(a.page, 25);
  await sync(a.page);
  await sync(b.page);
  for (const { page } of [a, b]) {
    await page.goto(base + "today");
    await page.getByText("875 毫升已记录").waitFor();
  }
});

test("a lost reply for a corrected total does not swallow later drinks from either device", async (t) => {
  const [a, b] = await waterPair(t, "更正后追加");
  await a.page.goto(base + "today");
  await a.page.getByRole("button", { name: "记录饮水" }).click();
  await a.page.locator('[name="mode"]').selectOption("total");
  await a.page.locator('[name="amount"]').fill("600");
  await a.page.getByRole("button", { name: "确认保存" }).click();
  await a.page.getByText("600 毫升已记录").waitFor();
  await loseWaterReply(a.page);
  await a.page.getByText(/待上传确认/).waitFor();
  await sync(b.page);
  await b.page.goto(base + "today");
  await b.page.getByText("600 毫升已记录").waitFor();
  await addWater(a.page, 50);
  await addWater(b.page, 100);
  for (const p of [b.page, a.page, b.page, a.page]) await sync(p);
  for (const { page } of [a, b]) {
    await page.goto(base + "today");
    await page.reload();
    await page.getByText("750 毫升已记录").waitFor();
  }
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test("an old duplicated session and breakfast can be reviewed, backed up and synced to a new device", async (t) => {
  const a = await device(),
    b = await device({ viewport: { width: 390, height: 844 } });
  t.after(() => Promise.all([a.context.close(), b.context.close()]));
  const date = "2025-01-02",
    title = "家中坐站",
    prescription = [{ exerciseId: "chair", sets: 2, reps: 10 }];
  const workouts = [2, 1].map((sets) => ({
    id: "session",
    date,
    title,
    sets,
    duration: sets,
    prescription,
    completedSets: Array.from({ length: sets }, (_, i) => ({
      exerciseId: "chair",
      set: i + 1,
      reps: 10,
      key: "chair-" + i,
    })),
  }));
  const meals = ["a", "b"].map((id) => ({
    id,
    date,
    meal: "早餐",
    title: "鸡蛋",
    pendingOriginal: { id: "original", date, title: "鸡蛋", meal: "早餐", amountText: "100 克" },
    items: [{ foodId: "egg", grams: 100, snapshot: foods.find((f) => f.id === "egg") }],
  }));
  const state = {
    version: 2,
    profileId: "legacy",
    profile: { name: "旧训练和早餐" },
    workouts,
    meals,
    activeWorkout: {
      id: "session",
      date,
      startedAt: 1000,
      pausedAt: 2000,
      prescription,
      checked: ["chair-0"],
    },
  };
  await a.page.getByLabel("导入有度备份").setInputFiles({
    name: "old.backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ format: "youdu-backup", version: 2, state, files: [] })),
  });
  await a.page.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
  await a.page.goto(base + "workout");
  await a.page.getByRole("button", { name: "训练历史" }).click();
  const review = a.page.getByRole("form", { name: "核对重复记录" });
  await review.getByRole("radio", { name: /2 组/ }).check();
  await review.getByRole("button", { name: "确认保留记录" }).click();
  await review.waitFor({ state: "hidden" });
  await a.page.goto(base + "settings");
  await connect(a.page);
  await sync(a.page);
  await connect(b.page);
  await b.page
    .locator(".source-row")
    .filter({ hasText: "旧训练和早餐" })
    .getByRole("button", { name: "加到本机" })
    .click();
  await b.page.getByRole("status").filter({ hasText: "加到本机并切换" }).waitFor();
  await sync(b.page);
  await sync(a.page);
  const download = b.page.waitForEvent("download");
  await b.page.getByRole("button", { name: "导出备份（含报告原件）" }).click();
  const file = await (await download).path();
  const copy = JSON.parse(await readFile(file, "utf8")).state;
  assert.deepEqual(
    copy.workouts.map((w) => w.sets),
    [2],
  );
  assert.equal(copy.meals.length, 1);
  assert.equal(copy.deletedRecords.length, 2);
  assert.ok(!copy.activeWorkout);
  await b.page.getByLabel("导入有度备份").setInputFiles(file);
  await b.page.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
  await b.page.reload();
  await b.page.goto(base + "food/diary/" + date);
  await b.page.locator(".diary-entry").getByText(/143/).waitFor();
  assert.equal(await b.page.locator(".diary-entry").count(), 1);
  await b.page.goto(base + "workout");
  await b.page.getByRole("button", { name: "训练历史" }).click();
  await b.page.locator(".training-history").first().getByText(/2 组/).waitFor();
  await b.page.getByText("查看并恢复", { exact: true }).click();
  await b.page.getByText("重新选择版本", { exact: true }).click();
  const again = b.page.getByRole("form", { name: "核对重复记录" });
  await again.getByRole("radio", { name: /1 组/ }).check();
  await again.getByRole("button", { name: "确认保留记录" }).click();
  await b.page.reload();
  await b.page.getByRole("button", { name: "训练历史" }).click();
  await b.page.locator(".training-history").first().getByText(/1 组/).waitFor();
  assert.equal(await b.page.locator(".training-history:visible").count(), 1);
  assert.deepEqual([...a.errors, ...b.errors], []);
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

test("a label food synced to a new device is found and logged offline before the library was ever opened", async () => {
  const a = await device(),
    b = await device({}, { libraryBlocked: true });
  try {
    await a.page.locator('form input[name="name"]').first().fill("离线食品");
    await a.page.locator('form input[name="height"]').first().fill("170");
    await a.page.getByRole("button", { name: "创建并开始个人试用" }).click();
    await a.page.goto(base + "food/foods");
    await a.page.getByRole("button", { name: "照标签录入" }).first().click();
    const dialog = a.page.getByRole("dialog");
    await dialog.locator('[name="title"]').fill("试用芝麻吐司");
    await dialog.locator('[name="kcal"]').fill("1046");
    await dialog.getByRole("button", { name: "存入我的食品" }).click();
    await a.page.getByRole("heading", { level: 1, name: "试用芝麻吐司" }).waitFor();
    await a.page.goto(base + "settings");
    await connect(a.page);
    await sync(a.page);

    await b.page.evaluate(() => navigator.serviceWorker.ready);
    await connect(b.page);
    await b.page
      .locator(".source-row")
      .filter({ hasText: "离线食品" })
      .getByRole("button", { name: "加到本机" })
      .click();
    await b.page.getByRole("status").filter({ hasText: "加到本机并切换" }).waitFor();
    await b.context.setOffline(true);
    await b.page.goto(base + "food/foods");
    await b.page.reload();
    await b.page.getByText("现在只能查到你自己录入的食品").waitFor();
    assert.equal(await b.page.getByText("Failed to fetch").count(), 0);
    await b.page.getByRole("button", { name: "照标签录入" }).first().waitFor();
    const search = b.page.getByRole("searchbox", { name: "搜索食品" }),
      row = b.page.locator(".food-row").filter({ hasText: "试用芝麻吐司" });
    await search.fill("榴槤");
    await b.page.getByText("没有找到符合条件的食品").waitFor();
    await search.fill("芝麻");
    await row.getByText("250").waitFor();
    // Back online, retrying brings the public library back.
    await b.context.unroute(LIBRARY);
    await b.context.setOffline(false);
    await b.page.getByRole("button", { name: "重新读取资料库" }).click();
    await search.fill("鸡蛋");
    await b.page.locator(".food-row").first().waitFor();
    await b.context.setOffline(true);
    await search.fill("芝麻");
    await row.click();
    await b.page.getByRole("button", { name: /^记入/ }).click();
    await b.page.getByRole("button", { name: "确认保存" }).click();
    await b.page.getByRole("status").filter({ hasText: "已记入" }).waitFor();
    assert.deepEqual([...a.errors, ...b.errors], []);
  } finally {
    await a.context.close();
    await b.context.close();
  }
});

test("foods already on the device stay usable while newly added libraries are missing", async () => {
  const { context, page, errors } = await device({}, { libraryBlocked: true });
  try {
    const added = /\/data\/(packaged|dishes|fndds|mext)\//;
    await context.route(added, (route) => route.abort());
    await context.unroute(LIBRARY);
    await page.goto(base + "food/foods");
    await page.reload();
    await page.getByText("有一部分食品还没存到这台设备上").waitFor();
    const search = page.getByRole("searchbox", { name: "搜索食品" });
    await search.fill("榴莲");
    await page.locator(".food-row").first().waitFor();
    await context.unroute(added);
    await page.getByRole("button", { name: "重新读取资料库" }).click();
    await search.fill("螺蛳粉");
    await page.locator(".food-row").first().waitFor();
    assert.equal(await page.getByText("有一部分食品还没存到这台设备上").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the whole public library works offline on a device that never opened it", async () => {
  const { context, page, errors } = await device();
  try {
    await page.getByText("公共食品库：已存到本机，断网也能查").waitFor();
    await context.setOffline(true);
    await page.goto(base + "food/foods");
    await page.reload();
    const search = page.getByRole("searchbox", { name: "搜索食品" }),
      row = page.locator(".food-row").first();
    // One food from each library, neither among the foods built into the app.
    for (const [name, id] of [
      ["榴莲", "usda-"],
      ["榴槤", "tfda-"],
    ]) {
      await page.goto(base + "food/foods");
      await search.fill(name);
      await row.filter({ hasText: name }).click();
      await page.waitForURL(new RegExp(id));
      await page.getByRole("button", { name: /^记入/ }).click();
      await page.getByRole("button", { name: "确认保存" }).click();
      await page.getByRole("status").filter({ hasText: "已记入" }).waitFor();
    }
    // Reopening online does not download the library again.
    await context.setOffline(false);
    const downloads = [];
    context.on("request", (r) => /\/data\//.test(r.url()) && downloads.push(r.url()));
    await page.goto(base + "settings");
    await page.reload();
    await page.getByText("公共食品库：已存到本机，断网也能查").waitFor();
    assert.deepEqual(downloads, []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
