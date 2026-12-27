import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { preview } from "vite";
import { chromium } from "playwright";
import {
  migrateState,
  packState,
  unpackState,
  backupSnapshot,
  validateBackup,
} from "../../src/storage-core.js";
import { calculate } from "../../src/nutrition-core.js";
import { labelFood } from "../../src/label-food.js";
import { planMealContext } from "../../src/plan-state.js";
import { mergeProfiles } from "../../src/sync-merge.js";
import foods from "../../src/foods.json" with { type: "json" };

const key = "youdu-disposable-prototype-v1-qa";
let server, browser, base;
before(async () => {
  server = await preview({
    configFile: false,
    build: { outDir: "dist/client" },
    preview: { host: "127.0.0.1", port: 4373 },
    logLevel: "silent",
  });
  base = server.resolvedUrls.local[0] + "?sandbox=1#/";
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
});

const food = {
  id: "custom-yogurt",
  title: "原味酸奶",
  brand: "小家",
  basis: "100g",
  label: { kcal: 120, energyUnit: "kcal" },
  date: "2026-12-25",
  revision: "v1",
};
const bowl = {
  id: "own-bowl",
  name: "香蕉酸奶碗",
  type: "自创菜谱",
  servings: 1,
  steps: [],
  ingredients: [
    { foodId: food.id, grams: 200, snapshot: labelFood(food) },
    { foodId: "banana", grams: 100, snapshot: foods.find((f) => f.id === "banana") },
  ],
};
const route = "recipe/" + bowl.id;
async function visit(t, path = route, current = food) {
  const page = await browser.newPage({
    viewport: { width: 320, height: 780 },
    locale: "zh-CN",
    timezoneId: "UTC",
    serviceWorkers: "block",
  });
  t.after(() => page.close());
  await page.clock.setFixedTime(new Date("2026-12-26T12:00:00Z"));
  const state = migrateState({
    version: 2,
    profileId: "p",
    profile: { name: "小宁", height: 165 },
    meals: [
      {
        id: "bf",
        title: bowl.name,
        recipeId: bowl.id,
        date: food.date,
        meal: "早餐",
        items: bowl.ingredients,
      },
    ],
    customFoods: [current],
    customRecipes: { [bowl.id]: bowl },
  });
  await page.addInitScript(
    ([key, value]) => {
      if (location.search === "?sandbox=1" && !localStorage.getItem(key))
        localStorage.setItem(key, value);
    },
    [key, packState(state)],
  );
  await page.goto(base + path);
  const read = async () => unpackState(await page.evaluate((k) => localStorage.getItem(k), key));
  const click = (name) =>
    page.getByRole("button", { name, exact: typeof name === "string" }).click();
  return { page, read, click, dialog: page.getByRole("dialog") };
}

test("recipe label choices are independent for a meal, a cooked batch and future use", async (t) => {
  const { page, read, click, dialog } = await visit(t, "food-detail/" + food.id);
  const beforeCorrection = await read();
  await click("按标签更正");
  await dialog.locator("[name=kcal]").fill("60");
  await click("保存更正");
  await dialog.waitFor({ state: "hidden" });
  await page.goto(base + route);
  await click("记录我吃的");
  await click(/用最新标签.*209/);
  await click("确认保存");
  await dialog.waitFor({ state: "hidden" });
  await page.goto(base + route);
  await click("记录我吃的");
  await click(/沿用原配方.*329/);
  await click("确认保存");
  await dialog.waitFor({ state: "hidden" });
  await page.goto(base + route);
  for (const option of [/用最新标签.*209/, /沿用原配方.*329/]) {
    await click("开始做菜");
    await page.locator('input[name="cookedGrams"]').fill("280");
    await click("完成制作，先保存");
    await click(option);
    await page.waitForURL(/#\/batch\//);
    await page.goto(base + route);
  }
  assert.equal(calculate((await read()).customRecipes[bowl.id].ingredients).kcal, 329);
  assert.match(await page.locator(".recipe-commands").innerText(), /整道菜 · 329 → 209 千卡/);
  await click("核对并更新配方");
  await click(/用最新标签更新配方.*209/);
  await page.reload();
  await click("记录我吃的");
  assert.match(await dialog.innerText(), /热量\n209\n千卡/);
  const restored = validateBackup({
    format: "youdu-backup",
    version: 2,
    state: backupSnapshot(await read()),
    files: [],
  }).state;
  for (const state of [restored, mergeProfiles(beforeCorrection, restored).state]) {
    assert.equal(calculate(state.customRecipes[bowl.id].ingredients).kcal, 209);
    assert.deepEqual(
      state.meals.map((m) => calculate(m.items).kcal),
      [329, 209, 329],
    );
    assert.deepEqual(
      state.batches.map((b) => [b.cookedGrams, calculate(b.items).kcal]),
      [
        [280, 209],
        [280, 329],
      ],
    );
  }
});

test("the picker can replace a stale label with its own corrected version exactly once", async (t) => {
  const { page, click, read } = await visit(t, route, {
    ...food,
    revision: "v2",
    label: { ...food.label, kcal: 60 },
  });
  const picker = page.locator(".recipe-picker");
  const choose = async () => {
    await click(/替换.*酸奶/);
    await picker
      .locator("input[type=search],input[type=text],input:not([type])")
      .first()
      .fill(food.title);
    await picker.getByText(/小家/).first().click();
  };
  await choose();
  await picker.waitFor({ state: "hidden" });
  const current = (await read()).customRecipes[bowl.id].ingredients;
  assert.equal(calculate(current).kcal, 209);
  assert.equal(current[0].grams, 200);
  await choose();
  await picker.getByText(/这项食材已在用料中/).waitFor();
});

test("shopping quantities, scheduled meals and actual intake stay independent", async (t) => {
  const { page, click, read, dialog } = await visit(t);
  await click("只加备餐清单");
  await click(/菜谱灵感/);
  await click(/^备餐清单 \d+$/);
  await dialog.getByLabel(/采购份数/).selectOption("3");
  assert.equal((await read()).shoppingServings[bowl.id], 3);
  await click(/移出清单/);
  await page.keyboard.press("Escape");
  await page.goto(base + route);
  await page.reload();
  assert.deepEqual((await read()).shopping, []);
  assert.deepEqual((await read()).plans, []);
  const schedule = async (time, button) => {
    await click("安排日期和餐次");
    await page.getByLabel("计划日期").fill("2026-12-29");
    await page.getByRole("combobox", { name: "餐次", exact: true }).selectOption(time);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await click(button);
  };
  await schedule("07:30", "只加计划");
  assert.deepEqual((await read()).shopping, []);
  await schedule("12:00", "计划和清单");
  await schedule("12:00", "计划和清单");
  await click("加入今日计划与备餐清单");
  await page.reload();
  const state = await read();
  assert.deepEqual(state.plans.map(planMealContext), [
    { date: "2026-12-29", meal: "早餐" },
    { date: "2026-12-29", meal: "午餐" },
    { date: "2026-12-26", meal: "晚餐" },
  ]);
  assert.deepEqual(state.shopping, [bowl.id]);
  assert.equal(state.customRecipes[bowl.id].servings, 1);
  assert.equal(state.meals.length, 1);
});
