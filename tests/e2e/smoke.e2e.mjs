// Browser smoke tests for the main personal flows. Run after `npm run build`:
//   npm run test:e2e
// Uses the QA store (?sandbox=1) in a fresh browser profile; never real data.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { preview } from "vite";
import { chromium } from "playwright";
import curated from "../../src/foods.json" with { type: "json" };
import recipeFoods from "../../src/recipe-foods.json" with { type: "json" };
import extraRecipes from "../../src/recipes-extra.json" with { type: "json" };

let server, browser, base;
before(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 4179 }, logLevel: "silent" });
  base = server.resolvedUrls.local[0] + "?sandbox=1#/";
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
    // The diary keyboard test types MMDDYYYY. On Windows the native date
    // control takes its field order from Chromium, not the page locale.
    args: ["--lang=en-US"],
  });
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

test("today fits narrow screens and carries its selected day into planning", async () => {
  const context = await browser.newContext();
  try {
    const { page, errors } = await open(context);
    for (const width of [1280, 798, 390, 320]) {
      await page.setViewportSize({ width, height: 812 });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `Today overflows at ${width}px`,
      );
    }
    const otherDay = page.locator('.agenda-week [aria-pressed="false"]').first();
    const date = (await otherDay.getAttribute("aria-label")).slice(0, 10);
    await otherDay.click();
    const add = page.locator(".agenda-add");
    await add.click();
    const dialog = page.getByRole("dialog");
    assert.equal(await dialog.locator('input[name="date"]').inputValue(), date);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await add.evaluate((button) => button === document.activeElement));
    await page.getByRole("button", { name: "全部计划" }).click();
    const selected = page.locator('.week-strip [aria-pressed="true"]');
    assert.ok((await selected.getAttribute("aria-label")).startsWith(date));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("Today opens recipe plans on the scheduled day and meal, including future plans", async (t) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: "UTC",
  });
  t.after(() => context.close());
  const { page, errors } = await open(context);
  await page.clock.setFixedTime(new Date("2026-12-02T12:00:00Z"));
  await page.evaluate(() => {
    const key = "youdu-disposable-prototype-v1-qa";
    const saved = JSON.parse(localStorage.getItem(key));
    saved.state.plans = ["2026-12-01", "2026-12-03"].map((date) => ({
      id: date,
      date,
      time: "09:00",
      type: "meal",
      title: "番茄炒蛋",
      ref: "tomato-eggs",
    }));
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  const dialog = page.getByRole("dialog");
  for (const date of ["2026-12-03", "2026-12-01"]) {
    await page.getByRole("button", { name: date + "，有安排" }).click();
    await page.locator(".agenda-entry", { hasText: "番茄炒蛋" }).click();
    await page.getByRole("button", { name: "记录我吃的" }).click();
    assert.equal(await dialog.locator("[name=date]").inputValue(), date);
    assert.equal(await dialog.locator("[name=meal]").inputValue(), "早餐");
    if (date === "2026-12-03") {
      await dialog.getByText("未来的计划不能提前记为已吃。").waitFor();
      assert.ok(await dialog.locator("[name=date]").evaluate((el) => el.validity.rangeOverflow));
      await dialog.getByRole("button", { name: "取消" }).click();
      await page.goto(base + "today");
    } else {
      await dialog.getByRole("button", { name: "确认保存" }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.goto(base + "food/diary/" + date);
      await page
        .locator(".diary-meals section", { hasText: "早餐" })
        .locator(".diary-entry", { hasText: "番茄炒蛋" })
        .waitFor();
    }
  }
  assert.deepEqual(errors, []);
});

test("water entry shows the saved total for the selected day, including corrections", async (t) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  t.after(() => context.close());
  const { page, errors } = await open(context);
  const water = page.getByRole("button", { name: "记录饮水" });
  const dialog = page.getByRole("dialog", { name: "记录饮水" });
  const date = dialog.getByLabel("日期");
  const total = dialog.locator(".note");
  await water.click();
  assert.equal(await total.innerText(), "今天已记录 500 毫升。");
  await date.fill("2025-01-02");
  assert.equal(await total.innerText(), "2025-01-02 已记录 0 毫升。");
  await dialog.getByLabel("记录方式").selectOption("total");
  await dialog.getByLabel("饮水量").fill("650");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await dialog.waitFor({ state: "hidden" });
  await water.click();
  assert.equal(await total.innerText(), "今天已记录 500 毫升。");
  await date.fill("2025-01-02");
  assert.equal(await total.innerText(), "2025-01-02 已记录 650 毫升。");
  await date.fill("");
  assert.doesNotMatch(await dialog.innerText(), /已记录 \d+ 毫升/);
  assert.deepEqual(errors, []);
});

test("all twelve staples show sourced per-serving energy and a decodable recipe photo", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const { page, errors } = await open(context, "food/recipes");
    await page.getByRole("button", { name: "家常主食", exact: true }).click();
    const cards = page.locator(".recipe-card");
    const staples = extraRecipes.filter((r) => r.type === "家常主食");
    const byId = new Map([...curated, ...recipeFoods].map((f) => [f.id, f]));
    assert.equal(staples.length, 12);
    assert.equal(await cards.count(), staples.length);
    for (const r of staples) {
      const card = cards.filter({ has: page.getByRole("heading", { name: r.name, exact: true }) });
      const total = r.ingredients.reduce(
        (sum, i) => sum + (i.grams * byId.get(i.foodId).nutrients.kcal) / 100,
        0,
      );
      await card.getByText("约 " + Math.round(total / r.servings) + " 千卡/份").waitFor();
      await card.scrollIntoViewIfNeeded();
      assert.equal(
        await card.locator("img").evaluate(async (img) => {
          await img.decode();
          return img.naturalWidth;
        }),
        960,
      );
      await card.click();
      await page.getByRole("img", { name: r.name + "成品示意图" }).waitFor();
      assert.equal(await page.locator(".ingredient-row").count(), r.ingredients.length);
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      );
      await page.getByRole("button", { name: "菜谱灵感" }).click();
      await page.getByRole("button", { name: "家常主食", exact: true }).click();
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a DIY recipe recalculates nutrients, reopens from My Recipes and preserves the logged portion after reset", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const { page, errors } = await open(context, "recipe/pepper-pork-rice");
    const source = new Map([...curated, ...recipeFoods].map((f) => [f.id, f]));
    const recipe = extraRecipes.find((r) => r.id === "pepper-pork-rice");
    const amounts = new Map(recipe.ingredients.map((i) => [i.foodId, i.grams]));
    const nutrient = (key) =>
      [...amounts].reduce((sum, [id, g]) => sum + (source.get(id).nutrients[key] * g) / 100, 0);
    const result = page.locator(".recipe-estimate output");
    const display = (n, digits = 0) => n.toLocaleString("zh-CN", { maximumFractionDigits: digits });
    const expected = (fraction) =>
      "预计摄入 " +
      display(nutrient("kcal") * fraction) +
      " 千卡 · 钠 " +
      display(nutrient("sodium") * fraction) +
      " 毫克 · 膳食纤维 " +
      (amounts.has("tfda-P0700501")
        ? "≥ " + display(Math.floor(nutrient("fiber") * fraction * 10) / 10, 1)
        : display(nutrient("fiber") * fraction, 1)) +
      " 克";
    assert.equal(await result.innerText(), expected(0.5));
    await page.getByRole("button", { name: "换低钠酱油" }).click();
    amounts.delete("tfda-P0700401");
    amounts.set("tfda-P0700501", 12);
    assert.equal(await result.innerText(), expected(0.5));
    // The low-sodium sample lacks fat: show the rest as a lower bound instead of a blank.
    const fat = page.locator(".recipe-summary .nutrients > div").filter({ hasText: "脂肪" });
    await fat.getByText("部分食材未测").waitFor();
    const knownFat = [...amounts].reduce(
      (sum, [id, g]) => sum + ((source.get(id).nutrients.fat ?? 0) * g) / 100,
      0,
    );
    assert.equal(
      await fat.locator("strong").textContent(),
      "≥ " + Math.floor((knownFat / 2) * 10) / 10 + "克，部分食材未测",
    );
    await page.getByLabel("大豆油（通用条目）用量").fill("5");
    amounts.set("soybean-oil", 5);
    await page.getByRole("button", { name: "去掉甜椒，绿色，生" }).click();
    amounts.delete("usda-170427");
    await page.getByRole("button", { name: "添加食材", exact: true }).click();
    await page.getByLabel("这锅用多少克").fill("100");
    await page.getByRole("searchbox", { name: "搜索食品" }).fill("胡萝卜（生）");
    await page.locator("button.food-row").filter({ hasText: "胡萝卜（生）" }).first().click();
    amounts.set("carrot-raw", 100);
    assert.equal(await result.innerText(), expected(0.5));
    await page.getByRole("button", { name: "增加人数" }).click();
    assert.equal(await result.innerText(), expected(0.5));
    await page.getByRole("button", { name: "减少人数" }).click();
    await page.reload();
    await page.getByRole("button", { name: "换回淡色酱油" }).waitFor();
    await page.getByLabel("预计吃几份").fill("0.5");
    assert.equal(await result.innerText(), expected(0.25));
    await page.getByRole("button", { name: "记录我吃的" }).click();
    assert.equal(await page.locator('input[name="portion"]').inputValue(), "0.5");
    await page.getByRole("button", { name: "确认保存" }).click();
    await page.getByText(/^已记入/).waitFor();
    await page.getByRole("button", { name: "收藏菜谱", exact: true }).waitFor();
    await page.getByRole("button", { name: "菜谱灵感" }).click();
    await page.reload();
    const myRecipes = page.getByRole("button", { name: "我的配方", exact: true });
    await myRecipes.click();
    const cards = page.locator(".recipe-card");
    assert.equal(await cards.count(), 1);
    const search = page.getByLabel("搜索菜谱");
    await search.fill("虾仁");
    await page.getByText("没有找到这道菜", { exact: true }).waitFor();
    await search.fill("胡萝卜");
    await cards.filter({ has: page.getByRole("heading", { name: recipe.name }) }).click();
    await page.getByRole("button", { name: "换回淡色酱油" }).waitFor();
    await page.getByRole("button", { name: "恢复原配方" }).click();
    await page.getByRole("button", { name: "换低钠酱油" }).waitFor();
    await page.getByRole("button", { name: "菜谱灵感" }).click();
    await myRecipes.click();
    await search.fill("");
    await page.getByText("还没有自选配方", { exact: true }).waitFor();
    assert.equal(await cards.count(), 0);
    await page.goto(base + "food/diary");
    const saved = page.locator(".diary-entry").filter({ hasText: recipe.name });
    await saved.first().waitFor();
    assert.ok((await saved.first().innerText()).includes(display(nutrient("kcal") * 0.25)));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a pre-white-shrimp draft opens, exports and restores without changing its ingredient identity", async () => {
  const recipeId = "shrimp-egg-fried-rice";
  const draft = {
    servings: 3,
    ingredients: [
      { foodId: "rice-white-cooked", grams: 360 },
      { foodId: "usda-174210", grams: 140 },
      { foodId: "egg", grams: 100 },
      { foodId: "carrot-raw", grams: 70 },
      { foodId: "soybean-oil", grams: 10 },
      { foodId: "salt", grams: 1 },
    ],
  };
  const context = await browser.newContext({ acceptDownloads: true });
  try {
    const { page, errors } = await open(context, "recipe/" + recipeId);
    const legacy = recipeFoods.find((f) => f.id === "usda-174210");
    const current = recipeFoods.find((f) => f.id === "tfda-J21009");
    await page.getByLabel(current.name + "用量").waitFor();
    // Older versions persisted default recipe ingredients as bare IDs and grams.
    await page.evaluate(
      ({ recipeId, draft }) => {
        const key = "youdu-disposable-prototype-v1-qa";
        const saved = JSON.parse(localStorage.getItem(key));
        saved.state.recipeDrafts = { [recipeId]: draft };
        localStorage.setItem(key, JSON.stringify(saved));
      },
      { recipeId, draft },
    );
    await page.reload();
    assert.equal(await page.getByLabel(legacy.name + "用量").inputValue(), "210");
    const before = await page.locator(".recipe-estimate").innerText();
    await page.getByRole("button", { name: "菜谱灵感" }).click();
    await page.getByRole("heading", { name: "虾仁蛋炒饭", exact: true }).waitFor();
    await page.goto(base + "settings");
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出备份（含报告原件）" }).click();
    const download = await downloading;
    const file = await download.path();
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")).state.recipeDrafts[recipeId], draft);
    await page.getByLabel("导入有度备份").setInputFiles(file);
    await page.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
    await page.goto(base + "recipe/" + recipeId);
    assert.equal(await page.getByLabel(legacy.name + "用量").inputValue(), "210");
    assert.equal(await page.locator(".recipe-estimate").innerText(), before);
    await page.getByRole("button", { name: "恢复原配方" }).click();
    assert.equal(await page.getByLabel(current.name + "用量").inputValue(), "140");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("missing sodium and fiber show conservative bounds for a batch, serving, logged portion and daily goals", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const { page, errors } = await open(context, "plan");
    await page.getByRole("button", { name: "调整目标", exact: true }).click();
    await page.locator('[name="fiberTarget"]').fill("25");
    await page.locator('[name="sodiumLimit"]').fill("2000");
    await page.getByRole("button", { name: "确认保存" }).click();
    await page.goto(base + "recipe/pepper-pork-rice");
    await page.getByRole("button", { name: "换低钠酱油" }).click();
    await page.getByRole("button", { name: "添加食材", exact: true }).click();
    await page.getByLabel("这锅用多少克").fill("10");
    await page.getByRole("searchbox", { name: "搜索食品" }).fill("174833");
    await page.locator("button.food-row").click();
    await page.getByRole("button", { name: "添加食材", exact: true }).waitFor();
    // FoodData Central 174833 omits sodium and fiber, low-sodium soy also omits fiber.
    // Other ingredients contribute 525.36 mg sodium and 4.5 g fiber to the two-serving dish.
    const grid = async (root, sodium, fiber) => {
      for (const [label, expected] of [
        ["钠", "≥ " + sodium + "毫克"],
        ["膳食纤维", "≥ " + fiber + "克"],
      ]) {
        const cell = root
          .locator(".nutrients > div")
          .filter({ has: page.getByText(label, { exact: true }) });
        assert.equal(await cell.locator("strong").textContent(), expected + "，部分食材未测");
      }
    };
    await grid(page.locator(".recipe-summary"), 262, 2.2);
    await page.getByRole("button", { name: "营养与来源", exact: true }).click();
    await grid(page.locator(".detail-columns section").first(), 525, 4.5);
    assert.match(
      await page.locator(".recipe-estimate .row-between").innerText(),
      /钠 ≥ 525 毫克 · 膳食纤维 ≥ 4.5 克/,
    );
    await page.getByLabel("预计吃几份").fill("0.5");
    const expectedHalf = "钠 ≥ 131 毫克 · 膳食纤维 ≥ 1.1 克";
    assert.ok((await page.locator(".recipe-estimate output").innerText()).includes(expectedHalf));
    await page.getByRole("button", { name: "记录我吃的" }).click();
    await grid(page.getByRole("dialog"), 131, 1.1);
    const date = "2020-05-01";
    await page.locator('input[name="date"]').fill(date);
    await page.getByRole("button", { name: "确认保存" }).click();
    await page.getByRole("status").filter({ hasText: "已记入" }).waitFor();
    await page.goto(base + "food/diary/" + date);
    for (const [label, now] of [
      ["钠", "≥ 131 毫克"],
      ["膳食纤维", "≥ 1.1 克"],
    ]) {
      const meter = page.getByRole("meter", { name: label, exact: true });
      assert.equal(await meter.getAttribute("aria-valuetext"), now);
      await page
        .locator(".target-bar")
        .filter({ has: meter })
        .getByText(now.split(" ").slice(0, 2).join(" ") + " /", { exact: false })
        .waitFor();
    }
    await page.locator(".diary-entry .entry-main").filter({ hasText: "青椒肉丝盖饭" }).click();
    await grid(page.locator("main"), 131, 1.1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a full-catalog replacement survives backup and is used in shopping and the cooked batch", async () => {
  const context = await browser.newContext({ acceptDownloads: true });
  try {
    const { page, errors } = await open(context, "recipe/pepper-pork-rice");
    await page.getByRole("button", { name: "替换淡色醬油", exact: true }).click();
    const search = page.getByRole("searchbox", { name: "搜索食品" });
    await search.fill("减盐生抽");
    await page.locator("button.food-row").filter({ hasText: "薄鹽醬油(低鈉)" }).waitFor();
    await search.fill("P0700701");
    await page.locator("button.food-row").filter({ hasText: "醬油膏" }).click();
    await page.getByLabel("醬油膏用量").waitFor();
    assert.equal(await page.getByLabel("醬油膏用量").inputValue(), "12");
    await page.getByRole("button", { name: "加入今日计划与备餐清单" }).click();
    await page.goto(base + "settings");
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出备份（含报告原件）" }).click();
    const file = path.join(await mkdtemp(path.join(tmpdir(), "youdu-recipe-")), "backup.json");
    await (await downloading).saveAs(file);
    await page.getByLabel("导入有度备份").setInputFiles(file);
    await page.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
    await page.goto(base + "food/recipes");
    await page.getByRole("button", { name: /^备餐清单 \d+$/ }).click();
    await page.getByRole("dialog").getByText("醬油膏", { exact: true }).waitFor();
    await page.getByRole("button", { name: "关闭对话框" }).click();
    await page.goto(base + "recipe/pepper-pork-rice");
    await page.getByLabel("醬油膏用量").waitFor();
    await page.getByRole("button", { name: "开始做菜" }).click();
    await page.getByText("醬油膏 12 克").waitFor();
    await page.getByRole("button", { name: "步骤 3" }).click();
    await page.getByRole("button", { name: "完成制作，先保存" }).click();
    await page.locator(".facts-row").filter({ hasText: "醬油膏" }).getByText("12 克").waitFor();
    const batch = page.url();
    await page.getByRole("button", { name: "查看原菜谱" }).click();
    await page.getByRole("button", { name: "恢复原配方" }).click();
    await page.goto(batch);
    await page.locator(".facts-row").filter({ hasText: "醬油膏" }).getByText("12 克").waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("adding and editing recipes only unchecks groceries whose total changed", async (t) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  t.after(() => context.close());
  const { page, errors } = await open(context, "recipe/tomato-eggs");
  const list = async () => {
    await page.getByRole("button", { name: "加入今日计划与备餐清单" }).click();
    await page.getByRole("button", { name: "菜谱灵感" }).click();
    await page.getByRole("button", { name: /^备餐清单 \d+$/ }).click();
  };
  const dialog = page.getByRole("dialog");
  const egg = dialog.getByRole("checkbox", { name: /鸡蛋/ });
  const tomato = dialog.getByRole("checkbox", { name: /番茄/ });
  await list();
  await egg.check();
  await tomato.check();
  await page.keyboard.press("Escape");
  await page.goto(base + "recipe/tomato-tofu");
  await list();
  assert.equal(await egg.isChecked(), true);
  assert.equal(await tomato.isChecked(), false);
  await tomato.check();
  await page.keyboard.press("Escape");
  await page.goto(base + "recipe/tomato-eggs");
  await page.getByLabel("鸡蛋用量").fill("150");
  await list();
  assert.equal(await egg.isChecked(), false);
  assert.equal(await tomato.isChecked(), true);
  assert.deepEqual(errors, []);
});

async function createFamily(page) {
  for (const name of ["小清", "小禾"]) {
    if (name === "小禾") await page.getByText("创建另一个个人档案").click();
    await page.getByLabel("称呼").fill(name);
    await page.getByLabel("身高（厘米）").fill("165");
    await page.getByRole("button", { name: /创建并开始个人试用|创建档案/ }).click();
    await page.locator("h1").filter({ hasText: name }).waitFor();
    await page.goto(base + "settings");
  }
}

test("a personal recipe with a liquid label keeps its weighed family portions through edits and backup", async (t) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    acceptDownloads: true,
  });
  t.after(() => context.close());
  const { page, errors } = await open(context, "settings");
  await createFamily(page);
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog");
  const search = page.getByRole("searchbox", { name: "搜索食品" });
  await page.goto(base + "food/foods");
  await search.fill("青禾燕麦饮");
  await page.locator(".btn", { hasText: "照标签录入" }).click();
  await dialog.locator('[name="basis"]').selectOption("100ml");
  await dialog.locator('[name="energyUnit"]').selectOption("kcal");
  for (const [name, value] of Object.entries({
    bottleMl: 500,
    kcal: 60,
    protein: 3,
    fat: 2,
    carbs: 7,
    sodium: 40,
  }))
    await dialog.locator('[name="' + name + '"]').fill(String(value));
  await click("存入我的食品");
  await click("半瓶 250 毫升");
  await page.getByRole("button", { name: /^记入/ }).click();
  await click("确认保存");
  await search.waitFor();
  await click("菜谱灵感");
  await click("新建菜谱");
  await page.getByLabel("菜谱名称").fill("燕麦蒸蛋");
  await page.getByLabel("分成几份").selectOption("2");
  await click("添加食材");
  await page.getByLabel("这锅用多少克").fill("100");
  await search.fill("鸡蛋");
  await page.locator("button.food-row").first().click();
  await click("添加食材");
  await search.fill("青禾燕麦饮");
  await page.locator("button.food-row", { hasText: "青禾燕麦饮" }).click();
  await page.getByLabel("这锅用多少毫升").fill("200");
  await click("确认添加");
  await page.getByLabel("做法（可选").fill("混合打匀\n蒸熟");
  assert.match(await page.locator(".recipe-subtotal").innerText(), /263 千卡/);
  await click("保存菜谱");
  await click("加入今日计划与备餐清单");
  await click("菜谱灵感");
  await page.getByRole("button", { name: /^备餐清单 \d+$/ }).click();
  assert.match(await dialog.innerText(), /200 毫升/);
  await page.keyboard.press("Escape");
  await click("我的配方");
  await page.locator(".recipe-open", { hasText: "燕麦蒸蛋" }).click();
  await click("开始做菜");
  await click("步骤 2");
  await page.locator('[name="cookedGrams"]').fill("250");
  await click("完成制作，先保存");
  await click("记录这次吃了多少");
  await dialog.locator('[name="portion"]').fill("75");
  await click("确认保存");
  await page.getByText("175 克尚可记录").waitFor();
  await click("为家人记录");
  await page.locator('[name="portion"]').fill("100");
  await page.getByLabel("已经得到同意").check();
  await click("保存这位成员的份量");
  await page.getByText("75 克尚可记录").waitFor();
  await click("查看原菜谱");
  await click("编辑菜谱");
  await page.getByLabel("青禾燕麦饮用量").fill("150");
  await click("保存修改");
  await page.getByRole("button", { name: "编辑菜谱" }).waitFor();
  assert.match(await page.locator(".recipe-subtotal").innerText(), /233 千卡/);
  await click("归档菜谱");
  await click("我的配方");
  await page.getByText(/已归档的菜谱/).click();
  assert.equal(await page.locator(".recipe-open").count(), 0);
  await click("恢复");
  await page.locator(".recipe-open", { hasText: "燕麦蒸蛋" }).waitFor();

  await page.goto(base + "settings");
  const downloading = page.waitForEvent("download");
  await click("导出备份（含报告原件）");
  const file = await (await downloading).path();
  const { state } = JSON.parse(await readFile(file, "utf8"));
  assert.equal(state.otherProfiles, undefined);
  assert.equal(state.batches[0].cookedGrams, 250);
  assert.equal(state.batches[0].items[1].grams, 200);
  assert.equal(state.batches[0].items[1].snapshot.basisUnit, "ml");
  assert.equal(state.customRecipes[state.batches[0].recipeId].ingredients[1].grams, 150);
  await page.getByLabel("导入有度备份").setInputFiles(file);
  await page.getByRole("status").filter({ hasText: "已恢复为新档案" }).waitFor();
  await page.goto(base + "food/diary");
  assert.match(await page.locator(".diary-entry", { hasText: "燕麦蒸蛋" }).innerText(), /79/);
  assert.match(
    await page
      .locator(".diary-entry", { hasText: "青禾燕麦饮" })
      .filter({ hasNotText: "燕麦蒸蛋" })
      .innerText(),
    /150/,
  );
  await click("已做好的菜");
  await page.locator(".source-row", { hasText: "燕麦蒸蛋" }).click();
  await page.getByText("75 克尚可记录").waitFor();
  await click("查看原菜谱");
  assert.equal(await page.getByLabel("青禾燕麦饮用量").inputValue(), "150");
  assert.deepEqual(errors, []);
});

test("Next reaches the last cooking step before saving a backdated weighed batch for two people", async (t) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: "UTC",
  });
  t.after(() => context.close());
  const { page, errors } = await open(context, "settings");
  await page.clock.setFixedTime(new Date("2026-12-02T23:59:00Z"));
  await createFamily(page);
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  await page.goto(base + "recipe/tomato-eggs");
  await click("开始做菜");
  await click("下一步");
  await click("下一步");
  const date = page.getByLabel("制作日期", { exact: true });
  await page.locator("#cooked-weight, .batch-total").first().waitFor();
  assert.equal(await page.locator("#cooked-weight").count(), 1);
  assert.equal(await date.inputValue(), "2026-12-02");
  await date.fill("2026-12-03");
  assert.ok(await date.evaluate((el) => el.validity.rangeOverflow));
  await click("完成制作，先保存");
  const day = "2026-12-01";
  await date.fill(day);
  const weight = page.locator('[name="cookedGrams"]');
  await weight.fill("500.01");
  assert.ok(await page.getByRole("button", { name: "完成制作，先保存" }).isDisabled());
  await weight.fill("500");
  await click("上一步");
  await click("下一步");
  await page.clock.setFixedTime(new Date("2026-12-03T00:01:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.equal(await date.getAttribute("max"), "2026-12-03");
  assert.equal(await date.inputValue(), day);
  assert.equal(await weight.inputValue(), "500");
  await click("完成制作，先保存");
  await page.getByText("500 克尚可记录").waitFor();
  await click("记录这次吃了多少");
  const dialog = page.getByRole("dialog");
  assert.equal(await dialog.locator("[name=date]").getAttribute("min"), day);
  await dialog.locator("[name=date]").fill(day);
  await dialog.locator("[name=meal]").selectOption("晚餐");
  await dialog.locator("[name=portion]").fill("125");
  await click("确认保存");
  await page.getByText("375 克尚可记录").waitFor();
  await click("为家人记录");
  assert.equal(await page.locator("[name=date]").getAttribute("min"), day);
  await page.locator("[name=date]").fill(day);
  await page.locator("[name=meal]").selectOption("晚餐");
  await page.locator("[name=portion]").fill("125");
  await page.getByLabel("已经得到同意").check();
  await click("保存这位成员的份量");
  await page.getByText("250 克尚可记录").waitFor();
  await page.reload();
  await page.getByText("250 克尚可记录").waitFor();
  for (const name of ["小清", "小禾"])
    await page.getByText(name + " · " + day + " · 晚餐").waitFor();
  assert.deepEqual(errors, []);
});

test("family entry skips used batches but keeps a specific batch and its limits", async (t) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  t.after(() => context.close());
  const { page, errors } = await open(context, "settings");
  await createFamily(page);
  const cook = async (id) => {
    await page.goto(base + "cook/" + id);
    await page.locator(".step-progress button").last().click();
    await page.getByRole("button", { name: "完成制作，先保存" }).click();
    await page.getByRole("button", { name: "为家人记录" }).waitFor();
    return page.url();
  };
  const first = await cook("tomato-eggs");
  await cook("banana-milk");
  await page.goto(first);
  await page.getByRole("heading", { name: "番茄炒蛋", exact: true }).waitFor();
  await page.getByRole("button", { name: "为家人记录" }).click();
  const batch = page.locator('select[name="batch"]');
  const save = page.getByRole("button", { name: "保存这位成员的份量" });
  const firstId = await batch.inputValue();
  assert.match(await batch.locator("option:checked").innerText(), /番茄炒蛋/);
  await page.getByLabel("实际吃了几份").fill("2");
  await page.getByLabel("已经得到同意").check();
  await save.click();
  await page.getByText("0 份尚可记录").waitFor();
  await page.goto(base + "family");
  assert.match(await batch.locator("option:checked").innerText(), /香蕉牛奶/);
  assert.equal(await save.isEnabled(), true);
  await batch.selectOption(firstId);
  assert.equal(await save.isEnabled(), false);
  assert.deepEqual(errors, []);
});

test("a weight survives reload", async () => {
  const context = await browser.newContext();
  const { page, errors } = await open(context);
  await addWeight(page, 66.6);
  await page.reload();
  await page.getByText("66.6").first().waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("a slow food index never puts a recipe ahead of the egg search result", async () => {
  const context = await browser.newContext({ serviceWorkers: "block" });
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await context.route("**/data/sr-legacy/index.json", async (route) => {
    await held;
    await route.continue();
  });
  try {
    const { page, errors } = await open(context, "food/foods");
    const search = page.getByRole("searchbox", { name: "搜索食品" });
    await search.fill("鸡蛋");
    const loading = page.getByText("正在读取公共食品库…");
    await loading.waitFor();
    const first = page.locator(".food-row").first();
    assert.equal(await page.locator('.food-row[href^="#/recipe/"]').count(), 0);
    assert.doesNotMatch(await page.locator(".food-results-bar").innerText(), /找到 0 项/);
    release();
    await loading.waitFor({ state: "hidden" });
    assert.equal(await first.locator("strong").innerText(), "鸡蛋");
    assert.match(await first.getAttribute("href"), /^#\/food-detail\/egg\//);
    await search.fill("土豆鸡蛋沙拉");
    assert.equal(await first.getAttribute("href"), "#/recipe/potato-egg-salad");
    assert.deepEqual(errors, []);
  } finally {
    release();
    await context.close();
  }
});

test("search a food and record it in the diary", async () => {
  const context = await browser.newContext();
  const { page, errors } = await open(context, "food/foods");
  await page.getByRole("searchbox", { name: "搜索食品" }).fill("鸡蛋");
  await page.locator(".food-row").first().click();
  await page.getByRole("button", { name: /^记入/ }).click();
  await page.getByRole("button", { name: "确认保存" }).click();
  await page.getByRole("status").filter({ hasText: "已记入" }).waitFor();
  await page.goto(base + "food/diary");
  assert.ok((await page.locator(".diary-entry").count()) > 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("grams can be cleared and retyped, and two foods go into the same meal in a row", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const { page, errors } = await open(context, "food");
    const lunch = page.locator(".diary-meals section").filter({ hasText: "午餐" });
    await lunch.getByRole("button", { name: "添加" }).first().click();
    const search = page.getByRole("searchbox", { name: "搜索食品" });
    for (const [food, grams] of [
      ["米饭", "50"],
      ["鸡蛋", "60"],
    ]) {
      await search.fill(food);
      await page.locator(".food-row").first().click();
      const amount = page.getByLabel("食品份量");
      await amount.fill("");
      await amount.pressSequentially(grams);
      assert.equal(await amount.inputValue(), grams);
      await page.getByRole("button", { name: "记入午餐" }).click();
      await page.getByRole("button", { name: "确认保存" }).click();
      await page.getByRole("status").filter({ hasText: "已记入午餐" }).waitFor();
      assert.equal(await search.inputValue(), food);
    }
    await page.goto(base + "food");
    const entries = lunch.locator(".diary-entry");
    await entries.first().waitFor();
    // 50 g of cooked rice at 130 kcal per 100 g.
    assert.ok((await entries.allInnerTexts()).some((text) => /\b65\b/.test(text)));
    assert.equal(await entries.count(), 2);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a pending lunch stays on its date and blocks a complete day until matched", async (t) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  t.after(() => context.close());
  const { page, errors } = await open(context, "food/diary");
  const date = page.getByLabel("饮食日记日期");
  const today = await date.inputValue();
  const complete = page.getByLabel("记录完整度", { exact: true });
  const lunch = page.locator(".diary-meals section").filter({
    has: page.getByRole("heading", { name: "午餐", exact: true }),
  });
  await complete.selectOption("complete");
  await page.getByRole("button", { name: "手动记录", exact: true }).click();
  await page.getByLabel("食品或菜名").fill("鸡蛋");
  await page.locator('.manual-record [name="meal"]').selectOption("午餐");
  await page.getByLabel("实际吃了多少").fill("一个");
  await page.getByRole("button", { name: "保存待核对记录" }).click();
  await page.getByRole("status").filter({ hasText: "已保留" }).waitFor();
  await date.fill("2020-05-01");
  assert.equal(await page.getByText("鸡蛋", { exact: true }).count(), 0);
  await date.fill(today);
  await page.reload();
  await lunch.getByText("鸡蛋", { exact: true }).waitFor();
  assert.match(await lunch.innerText(), /待核对/);
  assert.doesNotMatch(await lunch.innerText(), /还没有记录|复制/);
  assert.notEqual(await complete.inputValue(), "complete");
  assert.ok(await complete.locator('option[value="complete"]').isDisabled());
  await page.goto(base + "today");
  const intake = page.getByRole("button", { name: "记录饮食", exact: true });
  assert.match(await intake.innerText(), /待核对/);
  assert.doesNotMatch(await intake.innerText(), /还可摄入/);
  await page.goto(base + "progress/week");
  await page
    .locator(".report-notes")
    .getByText(/待核对/)
    .waitFor();
  await page.goto(base + "food/diary");
  await lunch.getByRole("button", { name: "查找对应食品或菜谱" }).click();
  await page.locator('.food-row[href^="#/food-detail/egg/"]').click();
  await page.getByLabel("食品份量").fill("50");
  await page.getByRole("button", { name: "记入午餐" }).click();
  await page.getByLabel("已核对食品对应关系与实际份量").check();
  await page.getByRole("button", { name: "确认保存" }).click();
  await lunch.locator(".diary-entry").getByText("鸡蛋", { exact: true }).waitFor();
  assert.match(await lunch.innerText(), /72\s*千卡/);
  assert.doesNotMatch(await lunch.innerText(), /待核对/);
  assert.notEqual(await complete.inputValue(), "complete");
  await complete.selectOption("complete");
  await page.reload();
  assert.equal(await complete.inputValue(), "complete");
  assert.deepEqual(errors, []);
});

test("a past diary day survives typing, back, reload and adding food", async () => {
  const context = await browser.newContext();
  try {
    const { page, errors } = await open(context, "food/diary/2026-12-11");
    await page.evaluate(() => {
      const key = "youdu-disposable-prototype-v1-qa";
      const saved = JSON.parse(localStorage.getItem(key));
      saved.state.meals = [{ ...saved.state.meals[0], date: "2026-12-11", title: "测试旧餐" }];
      localStorage.setItem(key, JSON.stringify(saved));
    });
    await page.goto(base + "today");
    await page.reload();
    await page.goto(base + "food/diary");
    const date = page.getByLabel("饮食日记日期"),
      entry = page.locator(".entry-main").filter({ hasText: "测试旧餐" }),
      stays = async () => {
        await entry.waitFor();
        assert.equal(await date.inputValue(), "2026-12-11");
      };
    const today = await date.inputValue();
    // Typing passes through other years; the field must stay the same element.
    await date.focus();
    await page.keyboard.type("12112026");
    await stays();
    assert.ok(await date.evaluate((input) => input === document.activeElement));
    await page.reload();
    await stays();
    await entry.click();
    await page.getByRole("heading", { level: 1, name: "测试旧餐" }).waitFor();
    await page.goBack();
    await stays();
    await page.getByRole("button", { name: "添加食品" }).click();
    await page.getByText("正在记录：2026-12-11 · ").waitFor();
    await page.getByRole("button", { name: "饮食日记", exact: true }).click();
    await stays();
    // Choosing a day replaces the address, so back leaves the diary, and a
    // diary opened without a day still shows today.
    await page.goto(base + "food/diary");
    await entry.waitFor({ state: "detached" });
    assert.equal(await date.inputValue(), today);
    await page.goto(base + "today");
    await page.goto(base + "food/diary");
    await date.fill("2026-12-11");
    await stays();
    await date.fill("2026-12-02");
    await page.waitForURL(/food\/diary\/2026-12-02$/);
    await page.goBack();
    await page.waitForURL(/#\/today$/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a food entered from its label is found, logged, corrected and usable in a recipe", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const { page, errors } = await open(context, "food/foods");
    const search = page.getByRole("searchbox", { name: "搜索食品" });
    await search.fill("测试苏打饼干");
    await page.locator(".btn", { hasText: "照标签录入" }).click();
    const dialog = page.getByRole("dialog");
    assert.equal(await dialog.locator('[name="title"]').inputValue(), "测试苏打饼干");
    await dialog.locator('[name="basis"]').selectOption("serving");
    for (const [name, value] of [
      ["servingGrams", "25"],
      ["kcal", "523"],
      ["protein", "2.5"],
      ["fat", "5"],
      ["carbs", "17.5"],
      ["sodium", "150"],
    ])
      await dialog.locator(`[name="${name}"]`).fill(value);
    await dialog.getByText("500千卡").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await dialog.getByRole("button", { name: "存入我的食品" }).click();
    await page.getByRole("heading", { level: 1, name: "测试苏打饼干" }).waitFor();
    await page.getByRole("button", { name: "包装 1 份 25 克" }).click();
    await page.getByRole("button", { name: /^记入/ }).click();
    await page.getByRole("button", { name: "确认保存" }).click();
    await page.getByRole("status").filter({ hasText: "已记入" }).waitFor();
    // Saving returns to the search it came from, ready for the next food.
    await search.waitFor();
    assert.equal(await search.inputValue(), "测试苏打饼干");
    await page.locator(".food-row").first().click();
    await page.getByRole("button", { name: "按标签更正" }).click();
    await dialog.locator('[name="kcal"]').fill("627.6");
    await dialog.getByRole("button", { name: "保存更正" }).click();
    await page.getByRole("button", { name: "撤销最近更正" }).waitFor();
    await page.goto(base + "food/diary");
    const entry = page.locator(".diary-entry").filter({ hasText: "测试苏打饼干" });
    assert.ok((await entry.innerText()).includes("125"));
    await page.goto(base + "recipe/banana-milk");
    await page.getByRole("button", { name: "添加食材", exact: true }).click();
    await page.getByLabel("这锅用多少克").fill("50");
    await search.fill("测试苏打饼干");
    await page.locator("button.food-row").click();
    await page.getByLabel("测试苏打饼干用量").waitFor();
    await page.reload();
    assert.equal(await page.getByLabel("测试苏打饼干用量").inputValue(), "50");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the weight chart shows the seven-day average, weekly change and distance to the goal", async () => {
  const context = await browser.newContext({ viewport: { width: 320, height: 800 } });
  try {
    const { page, errors } = await open(context, "body");
    const trend = page.locator(".weight-trend");
    await trend.getByText("72.7 千克").waitFor();
    await trend.getByText("−0.3 千克").waitFor();
    await trend.getByText("4.7 千克").waitFor();
    await page.getByRole("img", { name: /7 天平均 72.7/ }).waitFor();
    await page.goto(base + "progress");
    await trend.waitFor();
    // Measurements older than the chosen period must not appear as its trend.
    await page.evaluate(() => {
      const key = "youdu-disposable-prototype-v1-qa";
      const saved = JSON.parse(localStorage.getItem(key));
      for (const w of saved.state.weights) w.date = w.date.replace(/^\d{4}/, "2020");
      localStorage.setItem(key, JSON.stringify(saved));
    });
    await page.reload();
    await page.getByText("还没有体重记录").waitFor();
    assert.equal(await trend.count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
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
  const old = page.getByText("资料查询（旧）");
  await old.click();
  await page.getByRole("switch", { name: "开启 AI 流程演示" }).check();
  await page.getByLabel("给 AI 助手的消息").fill("查询 鸡蛋 的来源");
  await page.waitForTimeout(1200);
  await page.reload();
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  await old.click();
  assert.equal(await page.getByLabel("给 AI 助手的消息").inputValue(), "查询 鸡蛋 的来源");
  assert.deepEqual(errors, []);
  await context.close();
});

test("one sentence becomes a checked meal, with unmatched food kept as pending", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  // Canned model replies; the real service is never called here.
  let ready = false;
  const sent = [];
  await context.route("**/__youdu-ai/**", async (route) => {
    const request = route.request(),
      name = new URL(request.url()).pathname.split("/").at(-1);
    if (request.headers()["x-youdu-sync-code"] !== "246810")
      return route.fulfill({ status: 401, json: { error: "同步码不正确" } });
    if (name === "status")
      return route.fulfill({
        json: ready
          ? { ready, id: "openai", name: "OpenAI", privacy: "保留说明。" }
          : { ready, problem: "电脑上还没有填 AI 服务的密钥" },
      });
    const body = request.postDataJSON();
    sent.push(body);
    if (name === "meal")
      return route.fulfill({
        json: {
          date: null,
          meal: "午餐",
          items: [
            ["米饭", "一碗", ["米饭"]],
            ["番茄炒蛋", "半盘", ["番茄炒蛋"]],
            ["外星果", "一个", ["外星果"]],
          ].map(([name, amountText, searchTerms]) => ({
            name,
            amountText,
            grams: 150,
            ml: null,
            estimated: true,
            searchTerms,
          })),
        },
      });
    const at = (index, words) => ({
      index,
      choice: body.items[index].candidates.findIndex((c) => c.startsWith(words)),
    });
    return route.fulfill({
      json: {
        picks: [at(0, "长粒白米饭（美国"), at(1, "番茄炒蛋（菜谱"), { index: 2, choice: null }],
      },
    });
  });
  // A food file that answers late, to change the choice while it loads.
  let release;
  const held = new Promise((r) => (release = r));
  await context.route("**/data/sr-legacy/names-zh.json", async (route) => {
    await held;
    await route.continue();
  });
  const day = new Date(Date.now() - 3 * 86400000).toLocaleDateString("sv-SE");
  const { page, errors } = await open(context, "food/diary/" + day);
  await page.getByRole("button", { name: "一句话记餐" }).click();
  await page.getByLabel(/同步码/).fill("246810");
  await page.getByRole("button", { name: "连接" }).click();
  await page.getByText("还没有填 AI 服务的密钥").waitFor();
  ready = true;
  await page.getByRole("button", { name: "我填好了" }).click();
  await page.getByText("由 OpenAI 认出").waitFor();
  await page.getByLabel("吃了什么、吃了多少").fill("中午一碗米饭，半盘番茄炒蛋，一个外星果");
  await page.getByRole("button", { name: "识别" }).click();
  const form = page.getByRole("form", { name: "核对这一餐" });
  await form.waitFor();
  assert.deepEqual(Object.keys(sent[0]).sort(), ["provider", "text", "time", "today", "weekday"]);
  const rice = form.getByLabel("米饭对应的食品"),
    cooked = await rice.inputValue(),
    uncached = await rice
      .locator("option")
      .evaluateAll((all) => all.map((o) => o.value).find((v) => v.startsWith("usda-")));
  await rice.selectOption(uncached);
  assert.ok(await form.getByRole("button", { name: "确认保存" }).isDisabled());
  await rice.selectOption("skip");
  release();
  await page.waitForTimeout(500);
  assert.equal(await rice.inputValue(), "skip");
  await rice.selectOption(cooked);
  await form.getByLabel("米饭的份量").fill("200");
  await form.getByText("1 项没有对应食品").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const stored = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem("youdu-disposable-prototype-v1-qa")).state);
  const before = (await stored()).meals.length;
  await form.getByRole("button", { name: "确认保存" }).click();
  await page.getByRole("status").filter({ hasText: "1 项留作待核对" }).waitFor();
  const after = await stored();
  assert.equal(after.meals.length, before + 1);
  const saved = after.meals.at(-1);
  assert.equal(saved.title, "米饭、番茄炒蛋");
  assert.equal(saved.date, day);
  assert.equal(saved.items[0].grams, 200);
  assert.ok(saved.items.length > 2);
  assert.deepEqual(
    after.pendingMeals.map((m) => [m.title, m.amountText]),
    [["外星果", "一个"]],
  );
  assert.deepEqual(errors, []);
  await context.close();
});

test("a photo of a meal is sent only on request and checked before saving", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const sent = [];
  let items = [];
  await context.route("**/__youdu-ai/**", async (route) => {
    const request = route.request(),
      name = new URL(request.url()).pathname.split("/").at(-1);
    if (name === "status")
      return route.fulfill({
        json: { ready: true, id: "openai", name: "OpenAI", privacy: "", photo: "照片说明。" },
      });
    const body = request.postDataJSON();
    sent.push([name, body]);
    return route.fulfill({
      json:
        name === "photo"
          ? { date: null, meal: "午餐", items }
          : {
              picks: [
                {
                  index: 0,
                  choice: body.items[0].candidates.findIndex((c) => c.startsWith("番茄炒蛋（菜谱")),
                },
                { index: 1, choice: null },
              ],
            },
    });
  });
  const { page, errors } = await open(context, "assistant");
  const read = page.getByRole("button", { name: "识别" });
  const pick = (file) => page.getByLabel("选照片").setInputFiles(file);
  await page.getByLabel("选照片").waitFor();
  await pick({ name: "a.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") });
  await page.getByText("这张照片打不开").waitFor();
  await pick("public/images/recipes/tomato-eggs.webp");
  await page.getByText("这张照片会发给 OpenAI").waitFor();
  assert.equal(sent.length, 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  // Nothing recognised: the photo stays, to add a note or take another.
  await read.click();
  await page.getByText("照片里没有认出吃的").waitFor();
  items = [
    ["番茄炒蛋", "约半盘", 180],
    ["外星果", "一个", 90],
  ].map(([name, amountText, grams]) => ({
    name,
    amountText,
    grams,
    ml: null,
    estimated: true,
    searchTerms: [name],
  }));
  await read.click();
  const form = page.getByRole("form", { name: "核对这一餐" });
  await form.getByText("从照片估计重量").waitFor();
  const [name, body] = sent[1];
  assert.equal(name, "photo");
  assert.equal(body.text, "");
  const size = await page.evaluate(async (data) => {
    const image = await createImageBitmap(
      await (await fetch("data:image/jpeg;base64," + data)).blob(),
    );
    return Math.max(image.width, image.height);
  }, body.photo);
  assert.ok(size > 0 && size <= 1536, String(size));
  assert.ok(!("photo" in sent[2][1]));

  await form.getByLabel("番茄炒蛋的份量").fill("150");
  await form.getByRole("button", { name: "确认保存" }).click();
  await page.getByRole("status").filter({ hasText: "1 项留作待核对" }).waitFor();
  const raw = await page.evaluate(() => localStorage.getItem("youdu-disposable-prototype-v1-qa")),
    { state } = JSON.parse(raw);
  assert.equal(state.meals.at(-1).title, "番茄炒蛋");
  assert.match(state.pendingMeals.at(-1).source, /照片/);
  // The photo itself is kept nowhere.
  const kept = raw + (await page.evaluate(() => JSON.stringify(sessionStorage)));
  assert.ok(!kept.includes(body.photo.slice(0, 200)));
  assert.deepEqual(errors, []);
  await context.close();
});

async function milkReview(t) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  t.after(() => context.close());
  const sent = [];
  await context.route("**/__youdu-ai/**", (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.split("/").at(-1);
    if (path === "status")
      return route.fulfill({
        json: { ready: true, id: "openai", name: "OpenAI", photo: "支持照片" },
      });
    sent.push(path);
    if (path === "match") {
      const choice = request
        .postDataJSON()
        .items[0].candidates.findIndex((c) => c.startsWith("全脂牛奶（"));
      return route.fulfill({ json: { picks: [{ index: 0, choice }] } });
    }
    const item = { name: "牛奶", grams: 250, ml: 240, searchTerms: ["香蕉牛奶", "MOS Fresh Milk"] };
    return route.fulfill({ json: { items: [item] } });
  });
  const { page } = await open(context, "assistant");
  const pick = (name) =>
      page.getByLabel("选照片").setInputFiles("public/images/recipes/" + name + ".webp"),
    read = page.getByRole("button", { name: "识别", exact: true }),
    form = page.getByRole("form", { name: "核对这一餐" });
  await pick("banana-milk");
  await page.getByRole("img", { name: "要识别的饭菜照片" }).waitFor();
  await read.click();
  await form.waitFor();
  return { page, form, read, pick, sent };
}

test("corrected meal amounts survive a food or recipe change in the same unit only", async (t) => {
  const { page, form } = await milkReview(t);
  const choice = form.getByLabel("牛奶对应的食品"),
    amount = form.getByLabel("牛奶的份量");
  await amount.fill("100");
  await choice.selectOption("milk-skim");
  assert.equal(await amount.inputValue(), "100");
  await choice.selectOption("recipe:banana-milk");
  assert.equal(await amount.inputValue(), "100");
  await page.reload();
  await choice.selectOption("pack-4710009840000");
  await form.getByText("吃了多少（毫升）").waitFor();
  assert.equal(await amount.inputValue(), "");
  await amount.fill("120");
  await choice.selectOption("milk");
  assert.equal(await amount.inputValue(), "");
});

test("changing a meal photo or its note invalidates the review without uploading again", async (t) => {
  const { page, form, read, pick, sent } = await milkReview(t);
  await page.getByLabel(/补充说明/).fill("只喝了一半");
  assert.equal(await form.count(), 0);
  await read.click();
  await form.waitFor();
  await page.getByRole("button", { name: "移除照片" }).click();
  assert.equal(await form.count(), 0);
  await read.click();
  await form.waitFor();
  await pick("tomato-eggs");
  await page.getByRole("img", { name: "要识别的饭菜照片" }).waitFor();
  assert.equal(await form.count(), 0);
  await page.reload();
  await read.waitFor();
  assert.equal(await form.count(), 0);
  assert.deepEqual(sent, ["photo", "match", "photo", "match", "meal", "match"]);
});

test("a late meal reply cannot restore an old review after returning and picking a new photo", async (t) => {
  const { page, form, read, pick } = await milkReview(t);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route("**/__youdu-ai/match**", async (route) => {
    await held;
    await route.fulfill({ json: { picks: [] } });
  });
  const matching = page.waitForRequest("**/__youdu-ai/match**");
  await read.click();
  await matching;
  assert.ok(await page.getByLabel(/补充说明/).isDisabled());
  await page.goto(base + "today");
  await page.getByLabel(/补充说明/).waitFor({ state: "detached" });
  await page.goto(base + "assistant");
  await pick("tomato-eggs");
  await page.getByRole("img", { name: "要识别的饭菜照片" }).waitFor();
  const response = page.waitForResponse("**/__youdu-ai/match**");
  release();
  await (await response).finished();
  await page.reload();
  await read.waitFor();
  assert.equal(await form.count(), 0);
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

test("goal estimates describe the selected goal before saving", async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const { page } = await open(context, "plan");
  await page.getByRole("button", { name: "调整目标" }).click();
  const form = page.getByRole("dialog");
  await form.getByText("按身高、体重估算一组起始值").click();
  await form.getByLabel("性别").selectOption("男");
  await form.getByLabel("出生年份").fill("1995");
  await form.getByLabel("日常活动水平").selectOption("久坐");
  for (const goal of ["维持", "减脂"]) {
    await form.locator("select[name=goal]").selectOption(goal);
    await form.getByRole("button", { name: "估算并填入上面" }).click();
    assert.ok((await form.getByRole("status").innerText()).includes(goal));
  }
});

test("free activities do not show example training instructions", async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const { page } = await open(context, "workout");
  await page.getByText("安排自己的训练").click();
  await page.getByLabel("使用情境").selectOption("低记录负担");
  await page.getByLabel("安排名称").fill("散步安排");
  await page.getByRole("button", { name: "保存这次训练安排" }).click();
  await page.getByRole("button", { name: "记录实际活动" }).waitFor();
  assert.equal(await page.getByText(/这是示例训练|示例训练如何安排/).count(), 0);
  await page.goto(base + "workout-plan/template");
  await page.getByText("示例训练如何安排").waitFor();
});

test("a prominent reminder looks different on Today", async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const { page } = await open(context, "plan");
  await page.clock.setFixedTime(new Date(2026, 11, 2, 12, 30));
  const styles = [];
  for (const strength of ["轻提醒", "醒目提示"]) {
    await page.getByText("设置提醒时间与频率").click();
    await page.getByLabel("提醒时间", { exact: true }).fill("12:15");
    await page.getByLabel("提醒强度").selectOption(strength);
    await page.goto(base + "today");
    const card = page.locator("section").filter({ hasText: "应用内提醒" });
    styles.push(await card.evaluate((el) => getComputedStyle(el).backgroundColor));
    await page.getByRole("button", { name: "查看今天安排" }).click();
  }
  assert.notEqual(styles[0], styles[1]);
});

test("a previous weekly report survives visiting its diary, browser back and reload", async () => {
  const context = await browser.newContext();
  try {
    const { page, errors } = await open(context, "progress/week");
    const week = page.locator(".report-week strong");
    const current = await week.innerText();
    await page.getByRole("button", { name: "上一周" }).click();
    const previous = await week.filter({ hasNotText: current }).innerText();
    await page.getByRole("button", { name: "查看这周的饮食日记" }).click();
    const day = page.getByLabel("饮食日记日期");
    const monday = await day.inputValue();
    assert.ok(previous.startsWith(monday.slice(5)));
    await page.goBack();
    assert.equal(await week.innerText(), previous);
    await page.reload();
    assert.equal(await week.innerText(), previous);
    await page.goForward();
    assert.equal(await day.inputValue(), monday);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("returning from a nutrient trace restores the selected 14-day range", async () => {
  const context = await browser.newContext();
  try {
    const { page, errors } = await open(context, "progress");
    const fortnight = page.getByRole("button", { name: "近 14 天" });
    await fortnight.click();
    await page.locator(".record-days button").nth(13).waitFor();
    await page.locator(".period-nutrients button").first().click();
    await page.getByRole("button", { name: "返回复盘" }).click();
    assert.equal(await fortnight.getAttribute("aria-pressed"), "true");
    await page.reload();
    assert.equal(await fortnight.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator(".record-days button").count(), 14);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the weekly report includes diary lower bounds even when protein is unavailable", async () => {
  const context = await browser.newContext({ timezoneId: "UTC" });
  try {
    const { page, errors } = await open(context, "food/diary/2026-12-01");
    await page.clock.setFixedTime(new Date("2026-12-02T12:00:00Z"));
    await page.evaluate(() => {
      const key = "youdu-disposable-prototype-v1-qa";
      const saved = JSON.parse(localStorage.getItem(key));
      const item = (name, sodium, fiber) => ({
        foodId: name,
        grams: 100,
        snapshot: { id: name, name, nutrients: { kcal: 100, sodium, fiber } },
      });
      saved.state.meals = [
        { date: "2026-11-30", items: [item("测试食材 A", 600, 1.2)] },
        {
          date: "2026-12-01",
          items: [item("测试食材 B", 2200, 3.39), item("测试食材 C", null, null)],
        },
      ].map((meal) => ({ ...meal, id: meal.date, title: "测试午餐", meal: "午餐" }));
      Object.assign(saved.state.profile, { sodiumLimit: 2000, fiberTarget: 25 });
      localStorage.setItem(key, JSON.stringify(saved));
    });
    await page.reload();
    for (const [name, reading] of [
      ["钠", "≥ 2,200 毫克"],
      ["膳食纤维", "≥ 3.3 克"],
    ]) {
      const meter = page.getByRole("meter", { name, exact: true });
      assert.equal(await meter.getAttribute("aria-valuetext"), reading);
    }
    await page.goto(base + "progress/week");
    await page.getByText("钠日均 ≥ 1,400 毫克（2/2 天有数据）", { exact: true }).waitFor();
    await page.getByText("膳食纤维日均 ≥ 2.2 克（2/2 天有数据）", { exact: true }).waitFor();
    await page.getByText("至少 1 天的已记录钠超过你设的上限。").waitFor();
    await page.goto(base + "progress");
    for (const [name, reading] of [
      ["钠", "≥ 2,800 毫克"],
      ["膳食纤维", "≥ 4.5 克"],
    ]) {
      await page.locator(".period-nutrients button").filter({ hasText: name }).click();
      await page.getByText("已记录合计：" + reading, { exact: true }).waitFor();
      await page.getByRole("button", { name: "返回复盘" }).click();
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
