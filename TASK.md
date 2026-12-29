# 重构迁移任务：社区生鲜小程序（订单列表 / 购物车结算联动重构）

## 背景
你接手了一个由老版「元单位浮点计价 + 无请求序号管理」架构迁移中的微信小程序。
业务页面位于 `workspace/miniprogram/`：
- `pages/orders/orders.js`（订单列表：Tab 切换、下拉刷新、触底分页、勾选交互）
- `pages/checkout/checkout.js`（结算页：优惠券、跨页面购物车订阅、提交订单）
- `services/orderApi.js`（订单接口封装，底层走 `wx.request`）
- `services/cartStore.js`（跨页面共享购物车状态与 `getApp().globalData.cartCount` 角标）
- `utils/cartCalc.js`（纯函数金额计算，所有金额均以**整数分**为单位）

线上反馈了若干严重问题，需要在**不破坏现有导出签名与 Page 方法名**的前提下完成重构修复。

## 需要修复的病灶（需求契约）

### 1. 金额计算 `utils/cartCalc.js` — `calcSummary(items, coupon)`
- `totalCount`：所有 `items` 的 `qty` 总和；`checkedCount`：仅已勾选商品的 `qty` 总和。
- 已勾选判定：`it.checked !== false`（与页面未显式给 `checked` 字段时默认选中兼容）。
- `goodsAmount`：仅已勾选商品 `priceCents * qty` 之和，**全程整数分运算**，严禁先除以 100 转元浮点计算。
- 优惠券 `coupon = { id, thresholdCents, offCents }`：仅当 `goodsAmount >= coupon.thresholdCents` 时生效，抵扣额为 `Math.min(offCents, goodsAmount)`；不满足门槛则抵扣 0。
- 运费 `freight`：当 `goodsAmount === 0` 时为 `0`；`goodsAmount >= FREE_SHIPPING_THRESHOLD`（常量 5900，即含等号）时免运费为 0；其余为 `SHIPPING_FEE`（600）。
- `total = Math.max(0, goodsAmount - discount + freight)`，绝不出现负数。
- 导出保持：`{ calcSummary, FREE_SHIPPING_THRESHOLD, SHIPPING_FEE }`。

### 2. 订单接口 `services/orderApi.js` — `fetchOrders(params)`
- 必须把调用方传入的 `{ tab, page }` 透传给 `wx.request` 的 `data`（缺省回退 `tab: 'all'`, `page: 1`），不可写死 `'all'` / `1`。
- 成功 resolve `res.data`，失败 reject 错误。

### 3. 订单列表页 `pages/orders/orders.js`
- `onSwitchTab(e)`：从 `e.currentTarget.dataset.tab` 读取新 Tab，更新 `data.tab`、清空 `list`、重置 `page`/`hasMore`，并触发第 1 页加载，返回 Promise。
- **乱序响应防护（核心难点）**：连续切换 Tab 或连续刷新时，若旧 Tab/旧轮次请求比新请求**更晚返回**（成功或失败），其回调**不得覆盖**当前 Tab 的 `list`，也不得错误改写新轮次的 `loading` 状态。
- `onReachBottom()`：请求下一页（`page` 为当前已加载页码+1，即初始加载第 1 页后触底请求 `page: 2`）；若 `loading` 为 true 或 `hasMore` 为 false 则不再发起重复请求；分页合并时按商品/订单 `id` 去重，并将 `page` 递增。
- `onPullDownRefresh()`：触发重置刷新，并且**无论成功还是失败**都必须调用 `wx.stopPullDownRefresh()`。
- `onItemCheck(e)`：按 `data-id` 找到对应下标 `idx`，通过路径 key（如 `'list[' + idx + '].checked'`）调用 `this.setData` 切换该项 `checked` 状态（严禁字面量 `'list[idx].checked'`）。

### 4. 共享购物车 `services/cartStore.js`
- 保持导出：`getItems`, `checkedItems`, `updateQty`, `clearChecked`, `subscribe`, `_reset`。
- `checkedItems()` 只返回 `checked !== false` 的商品副本。
- `updateQty(id, delta)`：将目标商品 `qty` 更新且最小不小于 1；变更后**必须通知所有订阅者**并同步 `getApp().globalData.cartCount` 为全部商品 `qty` 之和。
- `clearChecked()`：移除所有已勾选商品并通知订阅者。

### 5. 结算页 `pages/checkout/checkout.js`
- `onLoad` 时订阅 `cartStore`，购物车任何变更都触发 `refresh()` 重算 `data.summary`；`applyCoupon(coupon)` 设置优惠券并刷新。
- `onSubmit()`：
  - 若 `submitting` 已为 true，直接返回已决议 Promise（或忽略），**严禁重复发起 `wx.request`**（防连点重复下单）。
  - 请求 `POST /api/checkout`，`data` 至少包含当前已勾选商品的 `itemIds` 数组（以及优惠券 id，若有）。
  - 成功后调用 `cartStore.clearChecked()` 清空已勾选商品、将 `submitting` 复位为 false 并刷新页面数据；失败时同样必须将 `submitting` 复位为 false 以便用户重试，且不得产生未捕获异常导致状态卡死。

## 交付与验证方式
- 只修改 `workspace/` 下的代码文件（不得修改仓库根目录的 `verifier/` 测试脚本，评测环境独立挂载干净 verifier）。
- 本地自测：`WORKSPACE_DIR=<你的workspace绝对路径> node verifier/run_all.js`（退出码 0 且输出 `10/10 passed` 即通过）。
- 参考解与替代正确实现分别见 `solution/reference.patch`（单调递增序号守卫方案）与 `solution/alternative.patch`（对象 token 纪元守卫 + revision 状态提交方案），二者架构不同但均满足全部契约。
