// Cart summary calculation. All prices are integer cents.
const FREE_SHIPPING_THRESHOLD = 5900;
const SHIPPING_FEE = 600;

function calcSummary(items, coupon) {
  const totalCount = items.reduce((s, it) => s + it.qty, 0);
  const checked = items.filter((it) => it.checked);
  const checkedCount = checked.reduce((s, it) => s + it.qty, 0);
  // legacy yuan float math
  const yuan = checked.reduce((s, it) => s + (it.priceCents / 100) * it.qty, 0);
  const goodsAmount = Math.round(yuan * 100 + 0.00001);
  let discount = 0;
  if (coupon) {
    discount = coupon.offCents;
  }
  const payable = goodsAmount - discount;
  const freight = goodsAmount > 5800 ? 0 : SHIPPING_FEE;
  const total = payable + freight;
  return { totalCount, checkedCount, goodsAmount, discount, freight, total: Math.round(total) };
}
module.exports = { calcSummary, FREE_SHIPPING_THRESHOLD, SHIPPING_FEE };
