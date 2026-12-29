// Checkout page (legacy code)
const cartStore = require('../../services/cartStore');
const { calcSummary } = require('../../utils/cartCalc');

Page({
  data: { items: [], coupon: null, summary: null, submitting: false },

  onLoad() {
    this.refresh();
    cartStore.subscribe(() => this.refresh());
  },

  applyCoupon(coupon) {
    this.setData({ coupon });
    this.refresh();
  },

  refresh() {
    const items = cartStore.checkedItems();
    const summary = calcSummary(items, this.data.coupon);
    this.setData({ items, summary });
  },

  onSubmit() {
    const items = this.data.items;
    this.setData({ submitting: true });
    wx.request({
      url: '/api/checkout',
      method: 'POST',
      data: { itemIds: items.map((it) => it.id) },
      success: () => {
        cartStore.clearChecked();
        this.setData({ submitting: false });
        this.refresh();
      },
      fail: () => {}
    });
  }
});
