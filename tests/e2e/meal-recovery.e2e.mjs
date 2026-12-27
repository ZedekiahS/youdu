import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { preview } from "vite";
import { chromium } from "playwright";
import {
  migrateState,
  packState,
  unpackState,
  validateBackup,
  backupSnapshot,
} from "../../src/storage-core.js";
import { addDays } from "../../src/weekly-report.js";
import { labelFood } from "../../src/label-food.js";
import { calculate } from "../../src/nutrition-core.js";
import { cookedPortion, portionItems } from "../../src/workflows.js";
import foods from "../../src/foods.json" with { type: "json" };

let server, browser, base;
const key = "youdu-disposable-prototype-v1-qa";
const today = "2026-12-26",
  yesterday = addDays(today, -1),
  tomorrow = addDays(today, 1);
const item = (foodId, grams) => ({ foodId, grams, snapshot: foods.find((f) => f.id === foodId) });
const breakfast = {
  id: "breakfast",
  title: "鸡蛋和香蕉",
  date: yesterday,
  meal: "早餐",
  items: [item("egg", 100), item("banana", 120)],
};
const button = (where, name) =>
  where.getByRole("button", { name, exact: typeof name === "string" });
const click = (where, name) => button(where, name).click();
const read = async (p) => unpackState(await p.evaluate((k) => localStorage.getItem(k), key));
before(async () => {
  process.env.YOUDU_SYNC_CODE = "123456";
  process.env.YOUDU_SYNC_DIR = await mkdtemp(path.join(tmpdir(), "youdu-meal-recovery-"));
  server = await preview({ preview: { host: "127.0.0.1", port: 4331 }, logLevel: "silent" });
  base = server.resolvedUrls.local[0] + "?sandbox=1#/";
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
});
after(async () => {
  await browser?.close();
  server?.httpServer.close();
});
async function visit(t, route, data = {}, width = 375) {
  const state = migrateState({
    version: 2,
    profileId: "p",
    profile: { name: "小宁", height: 165 },
    meals: [],
    ...data,
  });
  const p = await browser.newPage({ viewport: { width, height: 812 }, locale: "zh-CN" });
  await p.clock.setFixedTime(new Date(today + "T12:00:00"));
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  t.after(async () => {
    await p.close();
    assert.deepEqual(errors, []);
  });
  await p.addInitScript(
    ([k, v]) => {
      if (location.search === "?sandbox=1" && !localStorage.getItem(k)) localStorage.setItem(k, v);
    },
    [key, packState(state)],
  );
  await p.goto(base + route);
  await p.locator("h1").first().waitFor();
  return p;
}

test("returning to a recipe and reloading restores the cooking date and weight until completion", async (t) => {
  const p = await visit(t, "recipe/tomato-eggs");
  await click(p, "开始做菜");
  await click(p, "下一步");
  await click(p, "下一步");
  const date = p.getByLabel("制作日期"),
    weight = p.getByLabel("整锅实际熟重（克，可选）");
  await date.fill(yesterday);
  await weight.fill("500");
  await click(p, "返回菜谱，保留进度");
  await click(p, "继续做菜");
  assert.equal(await date.inputValue(), yesterday);
  await p.reload();
  assert.equal(await date.inputValue(), yesterday);
  assert.equal(await weight.inputValue(), "500");
  await click(p, "完成制作，先保存");
  await p
    .getByText(/整锅熟重 500 克/)
    .first()
    .waitFor();
  const saved = await read(p);
  assert.equal(saved.batches[0].date, yesterday);
  assert.equal(saved.batches[0].cookedGrams, 500);
  assert.equal(saved.cookingDrafts["tomato-eggs"], undefined);
  assert.equal(saved.meals.length, 0);
});

test("an old unweighed preparation can be supplemented without changing a meal already logged", async (t) => {
  const pot = { id: "pot", title: "蒸蛋", date: today, servings: 2, items: [item("egg", 200)] };
  const meal = {
    ...breakfast,
    title: pot.title,
    date: today,
    items: [item("egg", 100)],
    batchId: pot.id,
    batchPortions: 1,
  };
  const p = await visit(t, "batch/pot", { meals: [meal], batches: [pot] });
  await p.getByText("补录制作日期和熟重").click();
  await p.getByLabel("实际制作日期").fill(yesterday);
  await p.getByLabel("整锅实际熟重（克，可选）").fill("500");
  await click(p, "保存补录");
  await p.reload();
  await p
    .getByText(/整锅熟重 500 克/)
    .first()
    .waitFor();
  assert.match(await p.locator(".batch-total").innerText(), /250/);
  const saved = await read(p);
  assert.equal(saved.batches[0].date, yesterday);
  assert.equal(saved.meals[0].batchPortions, 1);
  assert.deepEqual(saved.meals[0].items, meal.items);
});

const pot = {
  id: "pot",
  ownerId: "p",
  title: "蒸蛋",
  recipeId: "tomato-eggs",
  date: today,
  servings: 2,
  items: [item("egg", 200)],
};
const relative = (meals = []) =>
  migrateState({
    version: 2,
    profileId: "b",
    profile: { name: "小林", height: 165 },
    meals,
    batches: meals.length ? [pot] : [],
  });

test("rematching a corrected portion can use a weighed dish but cannot turn ml into grams", async (t) => {
  for (const unit of ["克", "毫升"]) {
    const pending = {
      id: "old",
      title: "鸡蛋",
      date: today,
      meal: "早餐",
      amountText: "80 " + unit,
      correctedAmount: { value: 80, unit },
      quantityMethod: "称量",
      originalAmountText: "100克",
    };
    const p = await visit(t, "food/diary/" + today, {
      pendingMeals: [pending],
      batches: [{ ...pot, cookedGrams: 500 }],
    });
    await click(p, /核对鸡蛋，查找/);
    if (unit === "毫升") {
      await p.locator('.food-row[href^="#/food-detail/egg/"]').click();
      assert.equal(await p.getByLabel("食品份量").inputValue(), "");
      assert.ok(await button(p, "记入早餐").isDisabled());
      await p.getByLabel("食品份量").fill("71");
      assert.ok(await button(p, "记入早餐").isEnabled());
      await p.getByText(/当前按 71 克换算/).waitFor();
    }
    await p.goto(base + "batch/pot");
    await click(p, "记录这次吃了多少");
    const d = p.getByRole("dialog");
    await d.getByText(/补全原记录/).waitFor();
    assert.equal(await d.locator("[name=portion]").inputValue(), unit === "克" ? "80" : "");
    assert.equal(await d.getByLabel("份量依据").inputValue(), unit === "克" ? "称量" : "估计");
  }
});

test("family member sees the supplemented weight and can log the final 249 g only", async (t) => {
  const p = await visit(t, "batch/pot", { batches: [pot], otherProfiles: { b: relative() } });
  await click(p, "为家人记录");
  await p.locator("[name=portion]").fill("0.5");
  await p.getByLabel("已经得到同意").check();
  await click(p, "保存这位成员的份量");
  await p.getByText("补录制作日期和熟重").click();
  await p.getByLabel("整锅实际熟重（克，可选）").fill("500");
  await click(p, "保存补录");
  await p.getByText("375 克尚可记录").waitFor();
  const d = p.getByRole("dialog");
  await click(p, "记录这次吃了多少");
  await d.locator("[name=portion]").fill("126");
  await click(d, "确认保存");
  await p.getByText("249 克尚可记录").waitFor();
  await p.goto(base + "settings");
  await click(p, "切换到小林");
  await p.waitForURL("**#/today");
  await p.goto(base + "batch/pot");
  await p.getByText("249 克尚可记录").waitFor();
  await click(p, "记录这次吃了多少");
  await d.locator("[name=portion]").fill("250");
  assert.equal(await button(d, "确认保存").isDisabled(), true);
  await click(d, "全部剩余");
  await click(d, "确认保存");
  await p.getByText("0 克尚可记录", { exact: true }).waitFor();
  const state = await read(p);
  assert.deepEqual(
    state.meals.map((m) => m.batchPortions),
    [0.5, 0.996],
  );
  assert.equal(state.otherProfiles.p.meals[0].batchPortions, 0.504);
});

test("family over-allocation is reviewable after restoring a backup and correcting on a second device", async (t) => {
  const weighed = { ...pot, cookedGrams: 500 };
  const lunch = { date: today, meal: "午餐", title: pot.title };
  const member = relative(
    [0.5, 1].map((n) => ({
      ...lunch,
      id: "shared-" + n,
      batchId: pot.id,
      batchPortions: n,
      items: portionItems(pot, n),
    })),
  );
  const a = await visit(
    t,
    "food/prepared",
    {
      meals: [{ ...lunch, id: "own", ...cookedPortion(weighed, 126) }],
      batches: [weighed],
      otherProfiles: { b: member },
    },
    1100,
  );
  async function review(p) {
    await p.goto(base + "food/prepared");
    await click(p, /分餐待核对.*超出 1 克/);
    await p.getByText(/共分出 501 克/).waitFor();
    assert.equal(await button(p, "记录这次吃了多少").isDisabled(), true);
  }
  async function connect(p) {
    await p.goto(base + "settings");
    await p.getByLabel(/同步码/).fill("123456");
    await click(p, "连接");
  }
  async function sync(p) {
    await p.goto(base + "settings");
    await click(p, "同步这个档案");
    await p
      .getByRole("status")
      .filter({ hasText: /已合并|两边记录一致|已发送本机记录/ })
      .waitFor();
  }
  await review(a);
  await connect(a);
  await button(a, "同步这个档案").waitFor();
  const download = a.waitForEvent("download");
  await click(a, "导出备份（含报告原件）");
  const file = await (await download).path();
  const backup = JSON.parse(await readFile(file, "utf8"));
  assert.equal(backup.state.batches[0].reservedPortions, 1.5);
  assert.equal(backup.state.otherProfiles, undefined);
  await sync(a);
  const b = await visit(t, "settings", { profileId: "new", profile: { name: "小王" } });
  await connect(b);
  await click(b, "加到本机");
  await b.getByRole("status").filter({ hasText: "加到本机并切换" }).waitFor();
  await b.reload();
  await review(b);
  await click(b, /小宁 · .* · 午餐/);
  const d = b.getByRole("dialog");
  await d.locator("[name=portion]").fill("125");
  await click(d, "确认保存");
  await d.waitFor({ state: "hidden" });
  await sync(b);
  await sync(a);
  await a.goto(base + "batch/pot");
  await a.getByText("0 克尚可记录", { exact: true }).waitFor();
  assert.equal(await a.getByText(/分餐待核对/).count(), 0);
  const corrected = await read(a);
  assert.equal(corrected.meals[0].batchPortions, 0.5);
  assert.equal(corrected.meals[0].corrections[0].before.batchPortions, 0.504);
  assert.deepEqual(
    corrected.otherProfiles.b.meals.map((m) => m.batchPortions),
    [0.5, 1],
  );
  await a.goto(base + "settings");
  await a.getByLabel("导入有度备份").setInputFiles(file);
  await a.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
  await a.reload();
  await review(a);
  assert.equal((await read(a)).meals[0].batchPortions, 0.504);
  delete backup.state.batches[0].reviewTotal;
  await a.goto(base + "settings");
  await a.getByLabel("导入有度备份").setInputFiles({
    name: "legacy.backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await a.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
  await a.reload();
  await review(a);
  const restored = await read(a);
  assert.equal(restored.batches[0].reservedPortions, 1.5);
  assert.equal(restored.batches[0].reviewTotal, 2.004);
  await sync(a);
  const second = a.waitForEvent("download");
  await click(a, "导出备份（含报告原件）");
  const secondBackup = JSON.parse(await readFile(await (await second).path(), "utf8"));
  assert.equal(secondBackup.state.batches[0].reviewTotal, 2.004);
});

test("update a saved breakfast, save a separate version, skip banana once without editing either version", async (t) => {
  const p = await visit(t, "meal/breakfast", { meals: [breakfast] }, 320);
  await click(p, "保存为常吃组合");
  await click(p, "更正份量或餐次");
  const dialog = p.getByRole("dialog");
  await dialog.getByLabel("鸡蛋（克）").fill("50");
  await click(dialog, "确认保存");
  await p.getByText("常吃组合 · 更新或另存").click();
  assert.equal((await read(p)).combos[0].items[0].grams, 100);
  await click(p, "更新原组合");
  await p.getByLabel("新组合名称").fill("轻早餐");
  await click(p, "另存为新组合");
  const combos = (await read(p)).combos;
  assert.deepEqual(
    combos.map((c) => [c.title, c.items[0].grams]),
    [
      ["鸡蛋和香蕉", 50],
      ["轻早餐", 50],
    ],
  );
  await p.goto(base + "food/diary");
  await p.reload();
  await click(p, /鸡蛋和香蕉.*核对份量/);
  await dialog.getByLabel("计入香蕉").uncheck();
  await dialog.getByLabel("计入鸡蛋").uncheck();
  assert.ok(await button(dialog, "确认保存").isDisabled());
  await dialog.getByLabel("计入鸡蛋").check();
  await click(dialog, "确认保存");
  const saved = await read(p);
  assert.deepEqual(saved.combos, combos);
  assert.equal(saved.meals[0].items.length, 2);
  assert.equal(saved.meals[1].title, "鸡蛋");
  assert.deepEqual(
    saved.meals[1].items.map((i) => [i.foodId, i.grams]),
    [["egg", 50]],
  );
  validateBackup({ format: "youdu-backup", version: 2, state: backupSnapshot(saved), files: [] });
});

test("a new meal from historical label evidence can use the corrected or historical nutrition", async (t) => {
  const food = {
    id: "custom-biscuit",
    title: "饼干",
    basis: "100g",
    date: yesterday,
    label: { energyUnit: "kcal", kcal: 200 },
    revision: "v1",
  };
  const original = {
    ...breakfast,
    title: food.title,
    items: [{ foodId: food.id, grams: 100, snapshot: labelFood(food) }],
  };
  const updated = { ...food, label: { energyUnit: "kcal", kcal: 360 }, revision: "v2" };
  const p = await visit(t, "meal/breakfast", { meals: [original], customFoods: [updated] });
  await click(p, /查看依据/);
  for (const label of [/用最新标签.*360/, /沿用当时记录.*200/]) {
    await click(p, "记入一餐");
    await click(p, label);
    await click(p, "确认保存");
  }
  const saved = await read(p);
  assert.deepEqual(
    saved.meals.map((m) => calculate(m.items).kcal),
    [200, 360, 200],
  );
  assert.equal(saved.meals[0].items[0].snapshot.revision, "v1");
});

test("desktop date entry blocks copying to the future and exposes existing mistaken copies for correction", async (t) => {
  const future = {
    ...breakfast,
    id: "mistake",
    date: tomorrow,
    meal: "晚餐",
    copiedFrom: "breakfast",
  };
  const p = await visit(t, "food/diary", { meals: [breakfast, future] }, 1280);
  const date = p.getByLabel("饮食日记日期");
  await button(p, /复制.*早餐/).waitFor();
  // Find the day segment regardless of the browser's date field order.
  await date.focus();
  for (let i = 0; i < 3; i++) {
    await p.keyboard.press("ArrowDown");
    if ((await date.inputValue()) === yesterday) break;
    await p.keyboard.press("ArrowUp");
    await p.keyboard.press("ArrowRight");
  }
  assert.equal(await date.inputValue(), yesterday);
  await p.keyboard.type(tomorrow.slice(-2));
  assert.equal(await date.inputValue(), tomorrow);
  assert.equal(new URL(p.url()).hash, "#/food/diary/" + tomorrow);
  await p.getByText(/摄入日期不能晚于今天/).waitFor();
  assert.equal(await button(p, /复制.*早餐/).count(), 0);
  assert.ok(await button(p, "添加食品").isDisabled());
  await p.reload();
  await p.getByText(/摄入日期不能晚于今天/).waitFor();
  assert.equal(await date.inputValue(), tomorrow);
  assert.equal(await button(p, /复制/).count(), 0);
  assert.ok(await button(p, "添加食品").isDisabled());
  await click(p, "回到今天");
  await click(p, "更正日期");
  const dialog = p.getByRole("dialog");
  await dialog.locator("[name=date]").fill(today);
  await click(dialog, "确认保存");
  await p.reload();
  await button(p, /复制.*早餐/).waitFor();
  assert.equal(await button(p, "更正日期").count(), 0);
  const saved = await read(p);
  const corrected = saved.meals.find((m) => m.id === "mistake");
  assert.equal(corrected.date, today);
  assert.equal(corrected.corrections[0].before.date, tomorrow);
  assert.equal(saved.meals.length, 2);
});
