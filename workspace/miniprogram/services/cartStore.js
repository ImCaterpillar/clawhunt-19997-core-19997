// Shared cart store used by orders and checkout pages.
const listeners = new Set();
let items = [
  { id: 'a1', title: 'Milk 250ml', priceCents: 330, qty: 2, checked: true },
  { id: 'b2', title: 'Bread', priceCents: 1250, qty: 1, checked: true }
];

function syncBadge() {
  const app = getApp();
  if (app && app.globalData) {
    app.globalData.cartCount = items.reduce((s, it) => s + it.qty, 0);
  }
}
function getItems() { return items.map((it) => Object.assign({}, it)); }
function checkedItems() { return items.map((it) => Object.assign({}, it)); }
function updateQty(id, delta) {
  const target = items.find((it) => it.id === id);
  if (target) {
    target.qty = Math.max(1, target.qty + delta);
  }
  // legacy forgot to notify listeners or sync tabbar badge
}
function clearChecked() {
  items = items.filter((it) => it.checked === false);
  listeners.forEach((fn) => fn(getItems()));
}
function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function _reset(next) { items = next.map((it) => Object.assign({}, it)); syncBadge(); listeners.forEach((fn) => fn(getItems())); }

module.exports = { getItems, checkedItems, updateQty, clearChecked, subscribe, _reset };
