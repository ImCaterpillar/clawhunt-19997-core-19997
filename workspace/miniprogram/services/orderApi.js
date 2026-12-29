// Order API wrapper. fetchOrders({ tab, page }) -> Promise<{ list, hasMore }>
function fetchOrders(params) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: '/api/orders',
      method: 'GET',
      data: { tab: 'all', page: 1 },
      success: (res) => resolve(res.data),
      fail: (err) => reject(err)
    });
  });
}
module.exports = { fetchOrders };
