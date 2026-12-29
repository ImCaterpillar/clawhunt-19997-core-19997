// Orders list page (legacy migration code - contains production defects)
const api = require('../../services/orderApi');
const cartStore = require('../../services/cartStore');

Page({
  data: { tab: 'all', page: 1, list: [], loading: false, hasMore: true },

  onLoad() {
    this.loadOrders(true);
  },

  onSwitchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ tab, list: [] });
    return this.loadOrders(true);
  },

  onPullDownRefresh() {
    return this.loadOrders(true).then(() => {
      // forgot wx.stopPullDownRefresh in some branches
    });
  },

  onReachBottom() {
    return this.loadOrders(false);
  },

  loadOrders(reset) {
    const page = reset ? 1 : this.data.page;
    this.setData({ loading: true });
    return api.fetchOrders({ tab: this.data.tab, page }).then((res) => {
      const list = reset ? res.list : this.data.list.concat(res.list);
      this.setData({ list, loading: false, hasMore: res.hasMore, page: page + 1 });
      return res;
    });
  },

  onItemCheck(e) {
    const id = e.currentTarget.dataset.id;
    const idx = this.data.list.findIndex((it) => it.id === id);
    if (idx < 0) return;
    // legacy hardcoded placeholder key
    this.setData({ 'list[idx].checked': !this.data.list[idx].checked });
  }
});
