import { cookedPortion, portionItems } from "./workflows.js";
import { addMeal } from "./record-history.js";
import { localDate } from "./day-clock.js";
import { validDate } from "./validate-profile.js";
export function recordFamilyPortion(state, { member, batchId, portion, grams, date, meal, id }) {
  const target = state.otherProfiles?.[member],
    batch = state.batches.find((b) => b.id === batchId);
  if (!target || target.demo || !batch) throw Error("请选择家人的档案和已有制作记录");
  if (!validDate(date) || date > localDate() || !["早餐", "午餐", "晚餐", "加餐"].includes(meal))
    throw Error("请核对日期和餐次");
  if (grams == null && (!Number.isFinite(portion) || portion <= 0))
    throw Error("请填写实际吃掉的份量");
  const record = {
    id,
    title: batch.title,
    ownerId: member,
    recordedBy: state.profileId,
    date,
    meal,
    quantityMethod: grams == null ? "按本次制作等分估计" : "按本次制作熟重分配",
    ...(grams != null
      ? cookedPortion(batch, grams)
      : {
          batchId,
          batchPortions: portion,
          recipeId: batch.recipeId,
          items: portionItems(batch, portion),
        }),
  };
  const shared = target.batches.find((b) => b.id === batchId);
  // A previous allocation may predate the cook filling in the date or weight.
  // Check placement against the supplemented batch before updating the copy.
  if (
    shared &&
    batch.ownerId === state.profileId &&
    (batch.date < shared.date || (batch.cookedGrams && !shared.cookedGrams))
  ) {
    const revised = { ...shared };
    if (batch.date < revised.date) revised.date = batch.date;
    if (batch.cookedGrams && !revised.cookedGrams) revised.cookedGrams = batch.cookedGrams;
    const recipient = {
      ...target,
      batches: target.batches.map((b) => (b === shared ? revised : b)),
    };
    if (
      !addMeal(
        { ...state, otherProfiles: { ...state.otherProfiles, [member]: recipient } },
        record,
        member,
      )
    )
      return false;
    target.batches = recipient.batches;
    return true;
  }
  if (!addMeal(state, record, member)) return false;
  if (!shared) target.batches.push(structuredClone(batch));
  return true;
}
