import test from "node:test";
import assert from "node:assert/strict";
import { preview } from "vite";
import { chromium } from "playwright";
import { labelFood } from "../../src/label-food.js";
import { packState, unpackState } from "../../src/storage-core.js";
import { validateProfileRecords } from "../../src/validate-profile.js";
import foods from "../../src/foods.json" with { type: "json" };

test("review a personal meal, split a weighed batch, then reopen a stale photo review", async (t) => {
  const server = await preview({ preview: { host: "127.0.0.1", port: 4184 }, logLevel: "silent" });
  t.after(() => new Promise((resolve) => server.httpServer.close(resolve)));
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
  const errors = [],
    candidates = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tomato = { name: "番茄炒蛋", grams: 180 };
  const own = { name: "私房酸奶碗", grams: 90 };
  const milk = { name: "私房酸奶", grams: 200, ml: 125 };
  await page.route("**/__youdu-ai/**", (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.split("/").at(-1);
    if (path === "status")
      return route.fulfill({
        json: { ready: true, id: "openai", name: "OpenAI", photo: "支持照片" },
      });
    if (path === "match") {
      const picks = request.postDataJSON().items.map((row, index) => {
        candidates.push(...row.candidates);
        return { index, choice: row.candidates.findIndex((c) => c.startsWith("番茄炒蛋（菜谱")) };
      });
      return route.fulfill({ json: { picks } });
    }
    return route.fulfill({
      json: {
        items: path === "photo" ? [tomato] : [tomato, tomato, own, milk, { name: "外星果" }],
      },
    });
  });
  const key = "youdu-disposable-prototype-v1-qa";
  const read = async () =>
    unpackState(await page.evaluate((key) => localStorage.getItem(key), key));
  const seed = async (state) => {
    await page.evaluate(([key, data]) => localStorage.setItem(key, data), [key, packState(state)]);
    await page.reload();
    await page.getByLabel("选照片").waitFor();
  };
  await page.goto(server.resolvedUrls.local[0] + "?sandbox=1#/assistant");
  await page.getByLabel("选照片").waitFor();
  const state = await read();
  const date = "2025-01-01";
  const entry = {
    id: "custom-private",
    title: milk.name,
    brand: "私密品牌",
    basis: "100ml",
    date,
    label: { energyUnit: "kcal", kcal: 80 },
    revision: "qa",
  };
  const egg = { foodId: "egg", grams: 120, snapshot: foods.find((f) => f.id === "egg") };
  state.customFoods = [entry];
  state.recipeDrafts = { "tomato-eggs": { servings: 2, ingredients: [egg] } };
  state.customRecipes = {
    "own-bowl": {
      id: "own-bowl",
      name: own.name,
      type: "自创菜谱",
      servings: 2,
      steps: [],
      ingredients: [egg, { foodId: entry.id, grams: 120, snapshot: labelFood(entry) }],
    },
  };
  state.batches.push({
    id: "qa-pot",
    recipeId: "tomato-eggs",
    title: tomato.name,
    date,
    servings: 2,
    cookedGrams: 300,
    items: [{ ...egg, grams: 240 }],
  });
  await seed(state);

  await page.getByLabel("吃了什么、吃了多少").fill("番茄炒蛋，酸奶碗，酸奶和外星果");
  const recognize = page.getByRole("button", { name: "识别", exact: true });
  await recognize.click();
  const form = page.getByRole("form", { name: "核对这一餐" });
  const choices = form.getByLabel("番茄炒蛋对应的食品");
  const save = form.getByRole("button", { name: "确认保存" });
  assert.equal(await choices.first().inputValue(), "mine:tomato-eggs");
  assert.ok(candidates.some((c) => c.startsWith("番茄炒蛋（菜谱")));
  assert.doesNotMatch(candidates.join(" "), /私房|私密品牌|本人按标签录入|已做好的菜|我的配方/);
  await choices.first().selectOption("recipe:tomato-eggs");
  await choices.first().selectOption("batch:qa-pot");
  await choices.last().selectOption("batch:qa-pot");
  await form.getByText(/本餐共 360 克，已超过剩余的 300 克/).waitFor();
  assert.ok(await save.isDisabled());
  await form.getByRole("button", { name: "全部剩余" }).first().click();
  assert.equal(await form.getByLabel("番茄炒蛋的份量").first().inputValue(), "120");
  const bowl = form.getByLabel("私房酸奶碗的份量");
  assert.equal(await bowl.inputValue(), "");
  await bowl.fill("0.5");
  assert.equal(await form.getByLabel("私房酸奶的份量").inputValue(), "125");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal((await read()).meals.length, state.meals.length);
  await save.click();
  await page.getByRole("status").filter({ hasText: "1 项留作待核对" }).waitFor();
  const saved = await read();
  validateProfileRecords(saved);
  const meals = saved.meals.slice(state.meals.length);
  assert.equal(meals.length, 2);
  assert.equal(meals[1].batchId, "qa-pot");
  assert.equal(meals[1].batchPortions, 2);
  assert.equal(meals[1].items[0].grams, 240);
  assert.deepEqual(
    meals[0].items.map((i) => i.grams),
    [30, 30, 125],
  );
  assert.equal(meals[0].items[2].snapshot.basisUnit, "ml");
  assert.equal(saved.pendingMeals.at(-1).title, "外星果");

  await page.goto(server.resolvedUrls.local[0] + "?sandbox=1#/assistant");
  await page.getByLabel("选照片").setInputFiles("public/images/recipes/tomato-eggs.webp");
  await page.getByRole("img", { name: "要识别的饭菜照片" }).waitFor();
  await recognize.click();
  assert.equal(await choices.inputValue(), "mine:tomato-eggs");
  saved.recipeDrafts["tomato-eggs"].ingredients[0].grams = 80;
  await seed(saved);
  await form.getByText(/所选食品或配方已变更/).waitFor();
  assert.ok(await save.isDisabled());
  await choices.selectOption("mine:tomato-eggs");
  await save.click();
  await page.getByRole("status").filter({ hasText: "已保存到饮食日记" }).waitFor();
  const latest = await read();
  assert.equal(latest.meals.at(-1).items.length, 1);
  assert.equal(latest.meals.at(-1).items[0].grams, 180);
  assert.deepEqual(errors, []);
});
