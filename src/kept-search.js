// Search words stay for this browser tab while someone keeps adding food, so
// opening a food and coming back does not start over. Shell clears them on
// leaving the food search and its details.
const key = "youdu-food-search";
const read = () => {
  try {
    return JSON.parse(sessionStorage.getItem(key)) || {};
  } catch {
    return {};
  }
};
export const keptSearch = (tab) => read()[tab];
export function keepSearch(tab, text) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...read(), [tab]: text }));
  } catch {
    // The search still works; it only starts empty next time.
  }
}
export function clearKeptSearch() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
}
