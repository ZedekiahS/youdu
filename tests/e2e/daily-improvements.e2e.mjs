// Real browser interactions, a disposable QA store and a local relay only.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { preview } from "vite";
import { chromium } from "playwright";
import {
  migrateState,
  packState,
  unpackState,
  backupSnapshot,
  validateBackup,
} from "../../src/storage-core.js";
import { localDate } from "../../src/day-clock.js";
import { addDays, weeklyReport, weekStart } from "../../src/weekly-report.js";
import { labelFood } from "../../src/label-food.js";
import { calculate } from "../../src/nutrition-core.js";
import { remainingGrams } from "../../src/workflows.js";
import foods from "../../src/foods.json" with { type: "json" };
let browser, server, base, dir;
const key = "youdu-disposable-prototype-v1-qa";
const today = localDate(),
  yesterday = addDays(today, -1);
const btn = (where, name) => where.getByRole("button", { name, exact: typeof name === "string" });
const click = (where, name) => btn(where, name).click();
const read = async (p) => unpackState(await p.evaluate((k) => localStorage.getItem(k), key));
const testProfile = (id) =>
  migrateState({ version: 2, profileId: id, profile: { name: "周宁", height: 168 }, meals: [] });
const egg = { foodId: "egg", grams: 200, snapshot: foods.find((f) => f.id === "egg") };
const pot = (id, title, grams) => ({
  id,
  title,
  recipeId: "tomato-eggs",
  date: "2025-01-01",
  servings: 2,
  cookedGrams: grams,
  items: [egg],
});
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "youdu-daily-"));
  process.env.YOUDU_SYNC_CODE = "123456";
  process.env.YOUDU_SYNC_DIR = dir;
  server = await preview({ preview: { host: "127.0.0.1", port: 4192 }, logLevel: "silent" });
  base = server.resolvedUrls.local[0] + "?sandbox=1#/";
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((r) => server.httpServer.close(r));
  if (dir) await rm(dir, { recursive: true, force: true });
});
async function visit(t, state, route, width = 375, setup) {
  const p = await browser.newPage({ viewport: { width, height: 812 }, locale: "zh-CN" });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  t.after(async () => {
    await p.close();
    assert.deepEqual(errors, []);
  });
  await p.addInitScript(
    ([k, s]) => {
      if (!location.search.includes("sandbox=1")) return;
      if (!localStorage.getItem(k)) localStorage.setItem(k, s);
      localStorage.setItem("youdu-sync-code", "123456");
    },
    [key, packState(state)],
  );
  await setup?.(p);
  await p.goto(base + route);
  await p.locator("h1").first().waitFor();
  return p;
}
const fits = async (p) =>
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
test("historical meal and pending item survive prepared dishes, plan date survives reload", async (t) => {
  const day = "2025-01-02";
  const s = testProfile("history");
  s.batches.push(pot("a", "早餐蒸蛋", 300));
  s.pendingMeals.push({
    id: "pending",
    date: day,
    title: "待确认蒸蛋",
    amountText: "一碗",
    meal: "早餐",
  });
  s.plans.push({
    id: "p",
    title: "早餐",
    type: "meal",
    date: day,
    time: "07:00",
    ref: "tomato-eggs",
  });
  const p = await visit(t, s, "food/diary", 320);
  const date = p.getByLabel("饮食日记日期");
  await date.fill(day);
  await click(p, "已做好的菜");
  await p.getByText(/正在记录.*2025-01-02/).waitFor();
  await click(p, "饮食日记");
  assert.equal(await date.inputValue(), day);
  await click(p, "添加早餐记录");
  await click(p, "已做好的菜");
  await p.reload();
  await click(p, /早餐蒸蛋/);
  await click(p, "记录这次吃了多少");
  const dialog = p.getByRole("dialog");
  assert.equal(await dialog.locator("[name=date]").inputValue(), day);
  assert.equal(await dialog.locator("[name=meal]").inputValue(), "早餐");
  await click(dialog, "取消");
  assert.equal(remainingGrams(await read(p), "a"), 300);
  await p.goto(base + "food/diary/" + day);
  await click(p, /核对待确认蒸蛋/);
  await click(p, "已做好的菜");
  await click(p, /早餐蒸蛋/);
  await click(p, "记录这次吃了多少");
  await dialog.locator("[name=portion]").fill("100");
  await dialog.getByRole("checkbox").check();
  await click(dialog, "确认保存");
  await p.waitForURL(base + "food/diary/" + day);
  const logged = await read(p);
  assert.equal(logged.pendingMeals.length, 0);
  assert.deepEqual(
    logged.meals.map((m) => [m.date, m.meal]),
    [[day, "早餐"]],
  );
  await p.goto(base + "plan/2025-01-01");
  await click(p, /2025-01-02 周/);
  await p.waitForURL(base + "plan/" + day);
  await p.reload();
  await click(p, "查看饮食");
  await click(p, "记录我吃的");
  assert.equal(await dialog.locator("[name=date]").inputValue(), day);
  assert.equal(await dialog.locator("[name=meal]").inputValue(), "早餐");
  await fits(p);
});
test("meal plans keep their date on back navigation and cannot become a future intake", async (t) => {
  const s = testProfile("plans"),
    future = addDays(today, 1);
  s.plans.push(
    { id: "old", date: yesterday, time: "09:00", title: "早餐", type: "meal" },
    { id: "next", date: future, time: "12:00", title: "午餐", type: "meal", ref: "tomato-eggs" },
  );
  const p = await visit(t, s, "plan/" + yesterday, 390);
  await click(p, "查看饮食");
  assert.equal(await p.getByLabel("饮食日记日期").inputValue(), yesterday);
  await p.goBack();
  await p.waitForURL(base + "plan/" + yesterday);
  await p.goto(base + "plan/" + future);
  await p.getByText("午餐", { exact: true }).waitFor();
  await click(p, "查看饮食");
  await click(p, "记录我吃的");
  const d = p.getByRole("dialog");
  await d.getByText("未来的计划不能提前记为已吃。").waitFor();
  assert.equal(await d.locator("[name=date]").inputValue(), future);
  assert.equal(await d.locator("[name=date]").evaluate((x) => x.validity.rangeOverflow), true);
  await click(d, "取消");
  assert.equal((await read(p)).meals.length, 0);
});
test("multi-dish portions, a gift and an undo never log a gift as intake", async (t) => {
  const s = testProfile("pots");
  s.batches.push(pot("one", "番茄蒸蛋", 300), pot("two", "葱花蒸蛋"));
  const p = await visit(t, s, "food/diary/" + yesterday);
  await click(p, "添加午餐记录");
  await click(p, "已做好的菜");
  await click(p, "一起记多道菜");
  const form = p.getByRole("form", { name: "一起记录多道菜" });
  await form.getByRole("checkbox", { name: /番茄蒸蛋/ }).check();
  await form.getByRole("checkbox", { name: /葱花蒸蛋/ }).check();
  await form.getByLabel("番茄蒸蛋摄入克数").fill("100");
  await form.getByLabel("葱花蒸蛋摄入份数").fill("0.5");
  await fits(p);
  await click(form, "确认记录 2 道菜");
  await p.waitForURL(base + "food/diary/" + yesterday);
  assert.deepEqual(
    (await read(p)).meals.map((m) => m.meal),
    ["午餐", "午餐"],
  );
  await click(p, "已做好的菜");
  await click(p, /番茄蒸蛋.*制作/);
  await click(p, "记录送出或丢弃");
  await click(p, "全部剩余");
  await click(p, "确认扣除");
  await p.getByText("0 克尚可记录").waitFor();
  await click(p, "先留着，以后再记");
  await p.getByText(/已分完的菜/).click();
  await click(p, /番茄蒸蛋.*制作/);
  await click(p, "撤销扣除");
  await p.getByText("200 克尚可记录").waitFor();
  const saved = await read(p);
  assert.equal(saved.meals.length, 2);
  assert.equal(saved.batchAdjustments.length, 0);
  validateBackup({ format: "youdu-backup", version: 2, state: backupSnapshot(saved), files: [] });
});
test("return to a recipe draft, enter a missing label in ml, copy and compare without changing the original", async (t) => {
  const seed = testProfile("draft");
  const other = testProfile("other-draft");
  other.profile.name = "李明";
  seed.otherProfiles[other.profileId] = other;
  const p = await visit(t, seed, "recipe/new", 320);
  await p.getByLabel("菜谱名称").fill("紫薯燕麦碗");
  await p.getByLabel(/做法（可选/).fill("混合并搅匀");
  await p.goto(base + "settings");
  await click(p, "切换到李明");
  await p.waitForURL(base + "today");
  await p.goto(base + "recipe/new");
  assert.equal(await p.getByLabel("菜谱名称").inputValue(), "");
  await p.getByLabel("菜谱名称").fill("另一份草稿");
  await click(p, "放弃草稿");
  await click(p, "确认放弃");
  await p.waitForURL(base + "food/recipes");
  assert.deepEqual((await read(p)).recipeEdits, {});
  await p.goto(base + "settings");
  await click(p, "切换到周宁");
  await p.waitForURL(base + "today");
  await p.goto(base + "food/recipes");
  await click(p, /继续编辑 · 紫薯燕麦碗/);
  await p.reload();
  assert.equal(await p.getByLabel(/做法（可选/).inputValue(), "混合并搅匀");
  await click(p, "添加食材");
  await p.getByRole("searchbox").fill("青禾无糖燕麦饮");
  await btn(p, "照标签录入").last().click();
  const dlg = p.getByRole("dialog");
  assert.equal(await dlg.locator("[name=title]").inputValue(), "青禾无糖燕麦饮");
  await dlg.locator("[name=basis]").selectOption("100ml");
  await dlg.locator("[name=energyUnit]").selectOption("kcal");
  await dlg.locator("[name=kcal]").fill("40");
  await click(dlg, "存入我的食品");
  await p.getByLabel("这锅用多少毫升").fill("250");
  await click(p, "确认添加");
  await p.reload();
  assert.equal(await p.getByLabel("青禾无糖燕麦饮用量").inputValue(), "250");
  await click(p, "保存菜谱");
  await click(p, "复制为新菜谱");
  await p.getByLabel("菜谱名称").fill("燕麦饮小份");
  await p.getByLabel("青禾无糖燕麦饮用量").fill("125");
  await p.getByText("100 → 50 千卡").waitFor();
  await fits(p);
  await click(p, "保存菜谱");
  await p.getByRole("heading", { name: "燕麦饮小份" }).waitFor();
  const final = await read(p);
  assert.deepEqual(
    Object.values(final.customRecipes).map((r) => r.ingredients[0].grams),
    [250, 125],
  );
  assert.deepEqual(final.recipeEdits, {});
  await click(p, "加入今日计划与备餐清单");
  await click(p, "菜谱灵感");
  await click(p, /^备餐清单 \d+$/);
  await dlg.getByLabel("燕麦饮小份采购份数").selectOption("3");
  await dlg.getByText("375 毫升").waitFor();
  await click(dlg, "移出清单 燕麦饮小份");
  assert.equal((await read(p)).plans.length, 1);
  assert.equal((await read(p)).shopping.length, 0);
});
test("recent meals and copying breakfast ask which label to use for a new diary entry", async (t) => {
  const s = testProfile("versions");
  const drink = {
    id: "custom-1",
    date: yesterday,
    title: "燕麦饮",
    basis: "100ml",
    label: { kcal: 60, energyUnit: "kcal" },
    revision: "v1",
  };
  s.meals.push({
    id: "m",
    date: yesterday,
    title: "燕麦饮",
    meal: "早餐",
    items: [{ foodId: drink.id, grams: 250, snapshot: labelFood(drink) }],
  });
  s.customFoods.push({ ...drink, label: { kcal: 40, energyUnit: "kcal" }, revision: "v2" });
  const p = await visit(t, s, "food/diary");
  await click(p, /燕麦饮 · 150 千卡/);
  await click(p, "沿用当时记录 · 150 千卡");
  await p.getByRole("dialog", { name: "确认饮食记录" }).waitFor();
  await click(p, "取消");
  await click(p, /复制 昨天 的早餐/);
  await click(p, "用最新标签 · 100 千卡");
  const result = await read(p);
  assert.deepEqual(
    result.meals.map((m) => calculate(m.items).kcal),
    [150, 100],
  );
});
test("new weigh-ins start empty and repeating a session keeps only moves, not completion", async (t) => {
  const s = testProfile("workouts");
  s.weights = [{ id: "last", date: yesterday, value: 63.1 }];
  s.workouts = [
    {
      id: "prior",
      date: yesterday,
      title: "舒展",
      duration: 10,
      targetMinutes: 20,
      sets: 1,
      completedSets: [{ key: "chair-0", exerciseId: "chair", set: 1, reps: 5 }],
      prescription: [{ exerciseId: "chair", sets: 2, reps: 5 }],
    },
  ];
  const p = await visit(t, s, "body");
  await click(p, "记录体重");
  const dlg = p.getByRole("dialog");
  assert.equal(await dlg.locator("[name=value]").inputValue(), "");
  await dlg.getByText(/上次测量.*63.1/).waitFor();
  await click(dlg, "取消");
  await p.goto(base + "workout");
  await click(p, "训练历史");
  await click(p, "更正时长");
  await dlg.locator("[name=duration]").fill("12");
  await click(dlg, "确认保存");
  await p.getByText(/实际 12 分钟/).waitFor();
  await click(p, "再练一次");
  await click(p, "开始这次训练");
  await p.getByText(/上次.*1 组共 5 次/).waitFor();
  const active = (await read(p)).activeWorkout;
  assert.deepEqual(active.checked, []);
  assert.equal(active.prescription[0].sets, 2);
  assert.equal((await read(p)).workouts.length, 1);
});
test("backfill actual sets, correct progress, then save individual reps after a reload", async (t) => {
  const s = testProfile("logged-sets");
  for (const date of [yesterday, today])
    s.plans.push({
      id: date,
      type: "workout",
      date,
      time: "10:00",
      title: "坐站",
      training: { minutes: 10, moves: [{ exerciseId: "chair", sets: 3, reps: 10 }] },
    });
  const p = await visit(t, s, "workout-plan/" + yesterday, 320);
  await click(p, "补记训练");
  const dialog = p.getByRole("dialog");
  const checks = dialog.getByRole("checkbox");
  await dialog.locator("[name=duration]").fill("8");
  await checks.nth(0).check();
  await checks.nth(1).check();
  await dialog.getByLabel(/第 2 组实际次数/).fill("8");
  await fits(p);
  await click(dialog, "确认保存");
  await p.getByText(/部分完成/).waitFor();
  let state = await read(p);
  assert.equal(state.workouts[0].date, yesterday);
  assert.deepEqual(
    state.workouts[0].completedSets.map((m) => m.reps),
    [10, 8],
  );
  await click(p, "更正组次");
  await checks.nth(2).check();
  await dialog.getByLabel(/第 2 组实际次数/).fill("10");
  await click(dialog, "确认保存");
  await dialog.waitFor({ state: "hidden" });
  state = await read(p);
  assert.equal(state.workouts.length, 1);
  assert.equal(state.plans.find((plan) => plan.id === yesterday).done, true);
  await p.goto(base + "workout-plan/" + today);
  await click(p, "开始这次训练");
  await btn(p, "完成这一组").first().click();
  const actual = p.getByLabel(/第 1 组实际次数/);
  await actual.fill("7");
  await fits(p);
  await p.reload();
  assert.equal(await actual.inputValue(), "7");
  await click(p, "结束并保存训练");
  await click(p, "训练历史");
  await p.getByText(/第1组 7次/).waitFor();
  state = await read(p);
  assert.equal(state.workouts.length, 2);
  assert.equal(state.workouts.at(-1).prescription[0].reps, 10);
});
async function syncActivity(p, id) {
  await p.goto(base + "settings");
  // A success toast can still be visible from the previous sync. Wait for
  // this profile's upload and for the client to finish acknowledging it.
  const uploaded = p.waitForResponse(
    (r) =>
      r.request().method() === "PUT" &&
      new URL(r.url()).pathname === "/__youdu-sync/profiles/" + id,
  );
  await click(p, "同步这个档案");
  assert.ok((await uploaded).ok());
  await btn(p, "同步这个档案").waitFor();
  assert.ok(!(await read(p)).syncPendingUploads?.length);
  await p
    .getByRole("status")
    .filter({ hasText: /已发送本机记录|已合并/ })
    .waitFor();
}
const walkPlan = {
  id: "walk",
  type: "workout",
  templateId: "free",
  title: "晚饭后散步",
  time: "19:00",
  date: today,
};
test("free activity on a rescheduled plan stays on its original day across both devices", async (t) => {
  const s = testProfile("walk-reschedule");
  s.plans.push({ ...walkPlan });
  const a = await visit(t, s, "workout-plan/walk", 320);
  const b = await visit(t, s, "plan", 390);
  const tomorrow = addDays(today, 1);
  await b.locator('summary[aria-label="调整晚饭后散步"]').click();
  await click(b, "修改内容或时间");
  await b.locator("[name=date]").fill(tomorrow);
  await click(b, "确认保存");
  await b.getByRole("dialog").waitFor({ state: "hidden" });
  await syncActivity(b, s.profileId);
  await click(a, "记录实际活动");
  await a.locator("[name=duration]").fill("25");
  await click(a, "确认保存");
  await a.getByRole("dialog").waitFor({ state: "hidden" });
  await syncActivity(a, s.profileId);
  await syncActivity(b, s.profileId);
  for (const p of [a, b]) {
    const { workouts, plans } = await read(p);
    assert.equal(workouts.length, 1);
    assert.equal(workouts[0].planId, null);
    assert.equal(workouts[0].planDate, today);
    assert.equal(workouts[0].date, today);
    assert.equal(workouts[0].duration, 25);
    assert.equal(plans[0].date, tomorrow);
    assert.ok(!plans[0].done);
    await p.goto(base + "plan/" + tomorrow);
    await p.locator('summary[aria-label="调整晚饭后散步"]').click();
    assert.ok(await btn(p, "修改内容或时间").isEnabled());
  }
});
test("free activity from Today and history only links by choice and preserves independent walks", async (t) => {
  const s = testProfile("walk-link");
  s.plans.push(
    { ...walkPlan },
    { ...walkPlan, id: "past", date: yesterday },
    { ...walkPlan, id: "training", templateId: "home-basic" },
  );
  const p = await visit(t, s, "today", 320);
  await click(p, "快捷记录");
  await click(p.getByRole("dialog"), "记录活动");
  const options = p.locator("select[name=activityPlan]");
  assert.equal(await options.inputValue(), "");
  assert.equal(await options.locator("option").count(), 2);
  await options.selectOption("walk");
  await p.locator("[name=date]").fill(yesterday);
  assert.equal(await options.inputValue(), "");
  await p.locator("[name=date]").fill(today);
  await p.locator("[name=duration]").fill("30");
  await click(p, "确认保存");
  await p.getByRole("dialog").waitFor({ state: "hidden" });
  assert.ok(!(await read(p)).plans[0].done);
  await p.goto(base + "workout");
  await click(p, "训练历史");
  await click(p, "关联安排");
  assert.equal(await options.inputValue(), "");
  await options.selectOption("walk");
  await fits(p);
  await click(p, "确认保存");
  await btn(p, "查看关联安排").waitFor();
  const linked = await read(p);
  assert.equal(linked.workouts.length, 1);
  assert.equal(linked.workouts[0].duration, 30);
  assert.equal(linked.plans[0].done, true);
  await click(p, "撤销最近更正");
  await btn(p, "关联安排").waitFor();
  assert.ok(!(await read(p)).plans[0].done);
  await click(p, "记录活动");
  await options.selectOption("walk");
  await click(p, "确认保存");
  await p.getByRole("dialog").waitFor({ state: "hidden" });
  const both = await read(p);
  assert.deepEqual(
    both.workouts.map((w) => w.planId),
    [null, "walk"],
  );
  assert.equal(both.plans[0].done, true);
  assert.equal(await btn(p, "关联安排").count(), 0);
  await fits(p);
});
test("guided timer freezes exactly at the last set until the person confirms", async (t) => {
  const s = testProfile("guided-stop");
  s.plans.push({
    ...walkPlan,
    id: "chair",
    title: "餐后坐站",
    training: { minutes: 1, moves: [{ exerciseId: "chair", sets: 1, reps: 10 }] },
  });
  const at = (m) => new Date(today + "T10:0" + m + ":00");
  const p = await visit(t, s, "workout-plan/chair", 320, (p) => p.clock.setFixedTime(at(0)));
  await click(p, "开始这次训练");
  await p.getByLabel("每组跟练时间（秒）").fill("55");
  await click(p, "5 秒准备后开始跟练");
  await btn(p, "暂停跟练").waitFor();
  await p.clock.setFixedTime(at(6));
  await btn(p, "继续手动训练计时").waitFor();
  const paused = await read(p);
  assert.equal(paused.activeWorkout.pausedAt, +at(1));
  assert.deepEqual(paused.activeWorkout.checked, []);
  assert.equal(paused.workouts.length, 0);
  const note = await p.getByText(/训练计时已暂停/).boundingBox();
  const confirm = await btn(p, "我确认这些组已完成").boundingBox();
  assert.ok(note.y + note.height <= confirm.y, "核对按钮不能盖住暂停说明");
  await click(p, "我确认这些组已完成");
  await p.getByText(/保存计入 1 分钟/).waitFor();
  await fits(p);
  await click(p, "结束并保存训练");
  await click(p, "训练历史");
  assert.equal((await read(p)).workouts[0].duration, 1);
});
test("resume excludes time away, review stays paused and the other device can reschedule", async (t) => {
  const s = testProfile("pause-reschedule");
  const tomorrow = addDays(today, 1);
  s.plans.push({
    id: "chair",
    type: "workout",
    title: "餐后坐站",
    date: today,
    time: "10:00",
    training: { minutes: 10, moves: [{ exerciseId: "chair", sets: 2, reps: 10 }] },
  });
  const at = (minute) => new Date(today + "T10:0" + minute + ":00");
  const sync = (p) => syncActivity(p, s.profileId);
  const route = "workout-plan/chair";
  const a = await visit(t, s, route, 320, (p) => p.clock.setFixedTime(at(0)));
  const b = await visit(t, s, "plan", 390, (p) => p.clock.setFixedTime(at(0)));
  await click(a, "开始这次训练");
  await btn(a, "完成这一组").first().click();
  await a.clock.setFixedTime(at(1));
  await click(a, "暂时离开，暂停并保留进度");
  await sync(a);
  await b.locator('summary[aria-label="调整餐后坐站"]').click();
  await click(b, "修改内容或时间");
  await b.locator("[name=date]").fill(tomorrow);
  await click(b, "确认保存");
  await b.getByRole("dialog").waitFor({ state: "hidden" });
  await sync(b);
  await sync(a);
  assert.equal((await read(a)).activeWorkout.planId, null);
  await a.goto(base + "workout");
  await a.getByText(/原安排已变更/).waitFor();
  await fits(a);
  await a.clock.setFixedTime(at(2));
  await click(a, "只核对组次");
  await btn(a, "继续训练计时").waitFor();
  await a.clock.setFixedTime(at(3));
  await click(a, "完成这一组");
  await a.getByText(/已暂停.*保存计入 1 分钟.*2 组/).waitFor();
  await click(a, "暂时离开，暂停并保留进度");
  await click(a, "继续计时训练");
  await btn(a, "暂停训练计时").waitFor();
  await a.clock.setFixedTime(at(8));
  await a.getByText(/保存计入 6 分钟.*2 组/).waitFor();
  await fits(a);
  await click(a, "结束并保存训练");
  await click(a, "训练历史");
  await a.getByText(/原安排已变更，本次训练已单独保存/).waitFor();
  const [record] = (await read(a)).workouts;
  assert.equal(record.duration, 6);
  assert.equal(record.planId, null);
  assert.equal(record.date, today);
  await click(a, "更正时长");
  await a.locator("[name=duration]").fill("15");
  await click(a, "确认保存");
  await a.getByRole("dialog").waitFor({ state: "hidden" });
  await sync(a);
  await sync(b);
  await b.clock.setFixedTime(new Date(tomorrow + "T10:00:00"));
  await b.goto(base + route);
  await b.reload();
  await click(b, "开始这次训练");
  await btn(b, "暂停训练计时").waitFor();
  const after = await read(b);
  assert.equal(after.workouts[0].duration, 15);
  assert.equal(after.activeWorkout.date, tomorrow);
  assert.equal(after.activeWorkout.planId, "chair");
});
test("replace a model mismatch locally and add omitted items, without a second model request", async (t) => {
  const s = testProfile("ai");
  s.customFoods.push({
    id: "custom-oat",
    title: "青禾无糖燕麦饮",
    basis: "100ml",
    date: yesterday,
    label: { kcal: 40, energyUnit: "kcal" },
    revision: "v1",
  });
  s.customRecipes = {
    "own-bowl": {
      id: "own-bowl",
      type: "自创菜谱",
      name: "私房蒸蛋",
      ingredients: [egg],
      servings: 2,
      steps: [],
    },
  };
  s.batches = [pot("pot", "早上蒸蛋", 300)];
  let sends = 0;
  const p = await visit(t, s, "assistant", 320, (page) =>
    page.context().route("**/__youdu-ai/**", async (route) => {
      const req = route.request();
      if (req.method() === "GET")
        return route.fulfill({
          json: { ready: true, id: "openai", name: "OpenAI", photo: "支持照片" },
        });
      sends++;
      assert.doesNotMatch(req.postData(), /私房蒸蛋|早上蒸蛋|青禾无糖燕麦饮/);
      assert.ok(req.postDataJSON().photo);
      await route.fulfill({
        json: req.url().includes("match")
          ? { picks: [] }
          : { items: [{ name: "午餐未知菜", grams: 120 }] },
      });
    }),
  );
  await p.getByText("由 OpenAI 认出").waitFor();
  await p.getByLabel("吃了什么、吃了多少").fill("午餐未知菜");
  const png = await p.screenshot({ type: "png", clip: { x: 0, y: 0, width: 32, height: 32 } });
  await p
    .getByLabel("选照片")
    .setInputFiles({ name: "food.png", mimeType: "image/png", buffer: png });
  await p.getByRole("img", { name: "要识别的饭菜照片" }).waitFor();
  assert.equal(sends, 0);
  await click(p, "识别");
  const form = p.getByRole("form", { name: "核对这一餐" });
  const dlg = p.getByRole("dialog");
  await click(form, "搜索替换");
  const count = sends;
  assert.equal(count, 1);
  await click(dlg, "我的配方");
  await click(dlg, /私房蒸蛋/);
  assert.equal(await form.getByLabel("午餐未知菜的份量").inputValue(), "120");
  await click(form, "补充食品或菜谱");
  await click(dlg, "已做好的菜");
  await click(dlg, /早上蒸蛋/);
  await form.getByLabel("早上蒸蛋的份量").fill("90");
  await click(form, "补充食品或菜谱");
  await dlg.getByRole("searchbox").fill("鸡蛋");
  await dlg.locator("button.food-row").first().click();
  const last = form.locator("fieldset").last();
  await last.locator('input[type="number"]').fill("50");
  await click(form, "补充食品或菜谱");
  await click(dlg, "我的食品");
  await click(dlg, /青禾无糖燕麦饮/);
  await form.getByLabel("青禾无糖燕麦饮的份量").fill("250");
  await last.getByText(/约 100 千卡/).waitFor();
  await last.getByText(/吃了多少（毫升）/).waitFor();
  await fits(p);
  assert.equal((await read(p)).meals.length, 0);
  await click(form, "确认保存");
  await p.waitForURL(/food\/diary/);
  const saved = await read(p);
  assert.equal(saved.meals.length, 2);
  assert.deepEqual(
    saved.meals[0].items.map((i) => i.grams),
    [120, 50, 250],
  );
  assert.equal(saved.meals[0].items[2].snapshot.basisUnit, "ml");
  assert.equal(remainingGrams(saved, "pot"), 210);
  assert.equal(sends, count);
});
test("reject an equally long damaged report before restore, then open the intact original", async (t) => {
  const p = await visit(t, testProfile("png-backup"), "body");
  const png = await p.screenshot({ type: "png", clip: { x: 0, y: 0, width: 32, height: 32 } });
  await click(p, "报告资料");
  await click(p, "添加资料");
  const dialog = p.getByRole("dialog");
  await dialog
    .locator("input[type=file]")
    .setInputFiles({ name: "报告.png", mimeType: "image/png", buffer: png });
  await click(dialog, "确认保存");
  await dialog.waitFor({ state: "hidden" });
  await p.goto(base + "settings");
  const downloading = p.waitForEvent("download");
  await click(p, "导出备份（含报告原件）");
  const file = await (await downloading).path();
  const data = JSON.parse(await readFile(file, "utf8"));
  const bytes = Buffer.from(data.files[0].base64, "base64");
  assert.deepEqual(bytes, png);
  bytes[Math.floor(bytes.length / 2)] ^= 1;
  data.files[0].base64 = bytes.toString("base64");
  const picker = p.getByLabel("导入有度备份");
  await picker.setInputFiles({
    name: "损坏.backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await p
    .getByRole("alert")
    .filter({ hasText: /校验失败.*报告.png/ })
    .waitFor();
  const unchanged = await read(p);
  assert.equal(unchanged.profileId, "png-backup");
  assert.deepEqual(Object.keys(unchanged.otherProfiles), []);
  await picker.setInputFiles(file);
  await p.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
  await p.reload();
  const restored = await read(p);
  assert.notEqual(restored.profileId, "png-backup");
  assert.equal(restored.otherProfiles["png-backup"].reports.length, 1);
  await p.goto(base + "body");
  await click(p, "报告资料");
  await click(p, "查看原件");
  await dialog.locator(".report-preview").evaluate((image) => image.decode());
  const original = p.waitForEvent("download");
  await dialog.getByRole("link", { name: /下载原件/ }).click();
  assert.deepEqual(await readFile(await (await original).path()), png);
});

test("consecutive indicator entry stays on the selected report, including after preview", async (t) => {
  const p = await visit(t, testProfile("indicators"), "body", 390);
  await click(p, "报告资料");
  const dlg = p.getByRole("dialog");
  const png = await p.screenshot({ type: "png", clip: { x: 0, y: 0, width: 24, height: 24 } });
  for (const [name, date] of [
    ["A.png", "2025-02-03"],
    ["B.png", "2025-01-02"],
  ]) {
    await click(p, "添加资料");
    await dlg.locator("[name=date]").fill(date);
    await dlg
      .locator("input[type=file]")
      .setInputFiles({ name, mimeType: "image/png", buffer: png });
    await click(dlg, "确认保存");
    await dlg.waitFor({ state: "hidden" });
  }
  await click(p, "录入指标 B.png");
  const form = p.getByRole("form", { name: "录入报告指标" });
  const submit = async (name, value) => {
    for (const [k, v] of Object.entries({
      name,
      value,
      unit: "U",
      location: "1",
      originalText: name + value,
    }))
      await form.locator("[name=" + k + "]").fill(v);
    await form.getByRole("checkbox").check();
    await click(form, "保存核对指标");
    assert.equal(await form.getByRole("checkbox").isChecked(), false);
  };
  await submit("测试值", "42");
  assert.equal(await form.locator("[name=date]").inputValue(), "2025-01-02");
  await click(form, /对照原件/);
  await dlg.getByRole("img", { name: "B.png" }).waitFor();
  await click(dlg, "关闭对话框");
  await submit("测试项", "20");
  const manual = "2025-01-03";
  await form.locator("[name=date]").fill(manual);
  await submit("附加项", "10");
  assert.equal(await form.locator("[name=date]").inputValue(), manual);
  p.once("dialog", (d) => d.dismiss());
  await form.locator("[name=reportId]").selectOption({ index: 0 });
  assert.equal(await form.locator("[name=date]").inputValue(), manual);
  assert.equal(await form.locator("[name=reportId]").inputValue(), (await read(p)).reports[1].id);
  p.once("dialog", (d) => d.accept());
  await form.locator("[name=reportId]").selectOption({ index: 0 });
  assert.equal(await form.locator("[name=date]").inputValue(), "2025-02-03");
  await submit("测试值", "45");
  await p.getByText(/比上次 \+3 U/).waitFor();
  const saved = await read(p);
  assert.deepEqual(
    saved.indicators.map((i) => i.reportId),
    [saved.reports[1].id, saved.reports[1].id, saved.reports[1].id, saved.reports[0].id],
  );
  await fits(p);
});
test("two independent clients keep both groceries and ask before counting the same walk twice", async (t) => {
  const s = testProfile("walk");
  s.plans = [
    { id: "walk", date: today, time: "08:00", type: "workout", title: "散步", minutes: 30 },
  ];
  const a = await visit(t, s, "workout-plan/walk");
  const b = await visit(t, s, "workout-plan/walk", 1280);
  for (const [page, recipe] of [
    [a, "tomato-eggs"],
    [b, "banana-milk"],
  ]) {
    await click(page, "记录实际活动");
    await page.locator("[name=duration]").fill("30");
    await click(page, "确认保存");
    await page.goto(base + "recipe/" + recipe);
    await click(page, "收藏菜谱");
    await click(page, "加入今日计划与备餐清单");
    await page.goto(base + "settings");
    await click(page, "同步这个档案");
    if (page === a)
      await page
        .getByRole("status")
        .filter({ hasText: /已发送本机记录/ })
        .waitFor();
  }
  const review = b.getByRole("form", { name: "核对重复训练" });
  await review.getByRole("radio").first().check();
  await click(review, "确认并继续同步");
  await b
    .getByRole("status")
    .filter({ hasText: /已合并/ })
    .waitFor();
  await click(a, "同步这个档案");
  await a
    .getByRole("status")
    .filter({ hasText: /已合并/ })
    .waitFor();
  for (const p of [a, b]) {
    const data = await read(p);
    assert.equal(data.workouts.length, 1);
    assert.equal(weeklyReport(data, weekStart(today), today).week.minutes, 30);
    assert.equal(data.deletedRecords.filter((d) => d.kind === "workouts").length, 1);
    assert.deepEqual(data.shopping.sort(), ["banana-milk", "tomato-eggs"]);
    assert.deepEqual(data.saved.sort(), ["banana-milk", "tomato-eggs"]);
    assert.ok(data.lastSyncAt);
    assert.ok(!data.syncReceivedAt);
  }
  const before = (await read(a)).lastSyncAt;
  await a.route(/__youdu-sync\/profiles\/[^?]+/, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 507, json: { error: "本次没有发送成功" } })
      : route.continue(),
  );
  await click(a, "同步这个档案");
  await a.getByText("本次没有发送成功").waitFor();
  await a.reload();
  await a.getByText(/待上传确认/).waitFor();
  assert.equal((await read(a)).lastSyncAt, before);
});
test("both devices edit the same weight: cancel leaves each intact, then the selected version converges", async (t) => {
  const seed = testProfile("shared-weight");
  seed.weights.push({ id: "initial", date: today, value: 68 });
  const a = await visit(t, seed, "settings", 320),
    b = await visit(t, seed, "settings", 390);
  const done = (p) =>
    p
      .getByRole("status")
      .filter({ hasText: /已发送本机记录|已合并/ })
      .waitFor();
  for (const p of [a, b]) {
    await click(p, "同步这个档案");
    await done(p);
    await p.goto(base + "body");
    await click(p, "记录体重");
    await p
      .getByRole("dialog")
      .locator("[name=value]")
      .fill(p === a ? "69" : "70");
    await click(p, "确认保存");
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    await p.goto(base + "settings");
    assert.ok((await read(p)).syncEdits["weights:initial"]);
  }
  await click(a, "同步这个档案");
  await done(a);
  await click(b, "同步这个档案");
  const review = b.getByRole("form", { name: "核对同步记录" });
  await review.getByText(/同步副本.*69 千克/).waitFor();
  await fits(b);
  await click(review, "取消同步");
  assert.equal((await read(b)).weights[0].value, 70);
  assert.equal((await read(a)).weights[0].value, 69);
  await click(b, "同步这个档案");
  await review.getByRole("radio", { name: /本机.*70 千克/ }).check();
  await click(review, "确认并继续同步");
  await done(b);
  await a.reload();
  await click(a, "同步这个档案");
  await done(a);
  for (const p of [a, b]) {
    const data = await read(p);
    assert.deepEqual(
      data.weights.map((w) => w.value),
      [70],
    );
    assert.ok(!data.syncEdits);
    validateBackup({ format: "youdu-backup", version: 2, state: backupSnapshot(data), files: [] });
  }
});
