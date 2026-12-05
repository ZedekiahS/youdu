// Daily reference values. The person sets them; the estimate below only
// suggests numbers to start from and is never applied on its own.
export const ACTIVITY = {
  久坐: 1.2,
  轻度活动: 1.375,
  中度活动: 1.55,
  较高活动: 1.725,
};
const GOAL_FACTOR = { 减脂: 0.85, 维持: 1, 增肌塑形: 1.1, 提高体能: 1 };
const PROTEIN_PER_KG = { 减脂: 1.2, 维持: 1.0, 增肌塑形: 1.6, 提高体能: 1.2 };
// Mifflin-St Jeor resting energy, times an activity factor, adjusted for the goal.
export function estimateTargets({ sex, birthYear, height, weight, activity, goal }, year) {
  const age = year - birthYear,
    missing = [];
  if (!["女", "男"].includes(sex)) missing.push("性别");
  if (!Number.isFinite(age) || age < 18 || age > 100) missing.push("出生年份（18 岁以上）");
  if (!(height >= 80 && height <= 250)) missing.push("身高");
  if (!(weight >= 20 && weight <= 350)) missing.push("最近体重");
  if (!ACTIVITY[activity]) missing.push("日常活动水平");
  if (missing.length) return { missing };
  const bmr = 10 * weight + 6.25 * height - 5 * age + (sex === "男" ? 5 : -161),
    tdee = bmr * ACTIVITY[activity],
    // Never suggest less than resting energy.
    kcal = Math.round(Math.max(bmr, tdee * (GOAL_FACTOR[goal] ?? 1)) / 10) * 10;
  return {
    missing,
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    kcal,
    protein: Math.round(weight * (PROTEIN_PER_KG[goal] ?? 1)),
    fiber: 25,
    sodium: 2000,
  };
}
// The values shown on Today: only the ones the person has set.
export function dailyTargets(profile = {}) {
  return [
    ["kcal", "热量", "千卡", profile.kcal, "goal"],
    ["protein", "蛋白质", "克", profile.proteinTarget, "goal"],
    ["fiber", "膳食纤维", "克", profile.fiberTarget, "goal"],
    ["sodium", "钠", "毫克", profile.sodiumLimit, "limit"],
  ]
    .filter(([, , , value]) => Number.isFinite(value) && value > 0)
    .map(([key, label, unit, value, kind]) => ({ key, label, unit, value, kind }));
}
