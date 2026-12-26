import test from "node:test";
import assert from "node:assert/strict";
import {
  amountFor,
  availableForRow,
  batchClaims,
  batchMeal,
  byServing,
  candidatesFor,
  menuVersion,
  personalMatches,
  personalMenu,
  recipePortion,
} from "../src/meal-sentence.js";

const tomato = { id: "tomato-eggs", name: "番茄炒蛋", servings: 2 };
const draft = { servings: 3, ingredients: [{ foodId: "egg", grams: 120 }] };
const pot = {
  id: "pot",
  title: tomato.name,
  date: "2026-01-01",
  servings: 2,
  cookedGrams: 350,
  items: [{ foodId: "egg", grams: 200 }],
};
const drink = {
  id: "custom-milk",
  title: "自家酸奶",
  basis: "100ml",
  label: { kcal: 60, energyUnit: "kcal" },
  revision: "v1",
};

test("private matches are local, distinct from model choices and never reserve a batch automatically", () => {
  const state = { recipeDrafts: { [tomato.id]: draft }, batches: [pot] };
  const name = "西红柿炒鸡蛋";
  const options = candidatesFor([name], [], [tomato]);
  const menu = personalMenu(state, { [tomato.id]: tomato });
  const row = personalMatches({ name, terms: [name], options }, menu);
  assert.equal(row.choice, "mine:tomato-eggs");
  assert.deepEqual(
    row.options.map((o) => o.id),
    [row.choice, "batch:pot", "recipe:tomato-eggs"],
  );
  assert.deepEqual(
    options.map((o) => o.id),
    ["recipe:tomato-eggs"],
  );
  const source = menu.get(row.choice);
  assert.equal(source.recipe.ingredients[0].grams, 180);
  const before = menuVersion(source);
  source.recipe.ingredients[0].grams++;
  assert.notEqual(menuVersion(source), before);
  const onlyBatch = personalMenu({ batches: [pot] }, {});
  assert.equal(personalMatches({ name, terms: [name], options, choice: "" }, onlyBatch).choice, "");
});

test("personal recipes and label foods retain units and archived recipes stay out of suggestions", () => {
  const recipe = {
    id: "own-milk",
    name: "自家酸奶碗",
    servings: 1,
    ingredients: [
      { foodId: drink.id, grams: 120, snapshot: { basisUnit: "ml" } },
      { foodId: "egg", grams: 50 },
    ],
  };
  const menu = personalMenu(
    {
      customFoods: [drink],
      customRecipes: {
        [recipe.id]: recipe,
        "own-old": { ...recipe, id: "own-old", archived: true },
      },
    },
    {},
  );
  assert.equal(menu.size, 2);
  const match = (name) => personalMatches({ name, terms: [name], options: [] }, menu).choice;
  assert.equal(match(drink.title), drink.id);
  assert.equal(match(recipe.name), "mine:own-milk");
  assert.equal(byServing(menu.get("mine:own-milk")), true);
  assert.throws(() => recipePortion(recipe, 85), /按份/);
  const food = menu.get(drink.id).food;
  assert.equal(amountFor({ grams: 150 }, food), "");
  assert.equal(amountFor({ grams: 150, ml: 120 }, food), 120);
});

test("one claim per batch checks the total against reservations, the date and the recorded unit", () => {
  const state = {
    batches: [pot, { ...pot, id: "other", cookedGrams: null }],
    otherProfiles: {
      member: { profileId: "member", meals: [{ id: "shared", batchId: pot.id, batchPortions: 1 }] },
    },
  };
  const menu = personalMenu(state, {});
  const claim = (amount, date = pot.date) =>
    batchClaims(
      [
        { choice: "batch:pot", amount: 100 },
        { choice: "batch:other", amount: 0.5 },
        { choice: "batch:pot", amount },
      ],
      menu,
      state,
      date,
    );
  assert.match(claim(76).get(pot.id).error, /超过剩余的 175 克/);
  assert.match(claim(75, "2025-12-31").get(pot.id).error, /制作日期/);
  assert.match(claim(75.001).get(pot.id).error, /两位小数/);
  const claims = claim(75);
  assert.equal(claims.size, 2);
  assert.equal(claims.get(pot.id).amount, 175);
  assert.equal(claims.get(pot.id).error, undefined);
  assert.equal(byServing(menu.get("batch:other")), true);
  const meals = [...claims.values()].map(({ batch, amount }) => batchMeal(batch, amount));
  assert.deepEqual(
    meals.map((m) => [m.batchPortions, m.items[0].grams]),
    [
      [1, 100],
      [0.5, 50],
    ],
  );
  // A third of the pot was already claimed. The final "all remaining"
  // action must exclude the first row without discarding fractions of a gram.
  state.otherProfiles.member.meals[0].batchPortions = 2 / 3;
  const left = availableForRow(claim("").get(pot.id), "");
  assert.ok(Math.abs(left - ((350 * 2) / 3 - 100)) < 1e-7);
  const complete = claim(left).get(pot.id);
  assert.equal(complete.amount, complete.available);
  assert.equal(complete.error, undefined);
});
