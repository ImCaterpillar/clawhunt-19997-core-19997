'use strict';
/**
 * Independent verifier for the WeChat Mini Program refactor/migration task.
 * Usage:
 *   WORKSPACE_DIR=/path/to/workspace node verifier/run_all.js
 * Defaults WORKSPACE_DIR to ../workspace relative to this file.
 * Exits 0 on PASS, 1 on FAIL. Set RUN_MUTANTS=1 to also execute mutants.
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const { createSimulator } = require('./wx_simulator');

const WS = process.env.WORKSPACE_DIR
  ? path.resolve(process.env.WORKSPACE_DIR)
  : path.resolve(__dirname, '..', 'workspace');

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, pass: true });
    console.log('  [PASS] ' + name);
  } catch (e) {
    results.push({ name, pass: false, error: e.message });
    console.log('  [FAIL] ' + name + ' :: ' + e.message);
  }
}

const sleep0 = () => new Promise((r) => setTimeout(r, 0));

async function main() {
  console.log('=== Verifying workspace: ' + WS + ' ===');
  for (const rel of [
    'miniprogram/app.js',
    'miniprogram/utils/cartCalc.js',
    'miniprogram/services/cartStore.js',
    'miniprogram/services/orderApi.js',
    'miniprogram/pages/orders/orders.js',
    'miniprogram/pages/checkout/checkout.js'
  ]) {
    if (!fs.existsSync(path.join(WS, rel))) {
      console.error('Missing required file: ' + rel);
      process.exit(1);
    }
  }

  // 1. Pure calculation & integer cents contracts
  await test('calc: integer cents precision, unchecked excluded, min qty semantics', () => {
    const sim = createSimulator(WS);
    const { calcSummary } = sim.loadModule('./miniprogram/utils/cartCalc');
    const items = [
      { id: 'x', priceCents: 19, qty: 3, checked: true },   // 57
      { id: 'z', priceCents: 58, qty: 1, checked: true },   // 58 (0.58 float trap)
      { id: 'y', priceCents: 333, qty: 2, checked: false }  // unchecked -> 0
    ];
    const s = calcSummary(items, null);
    assert.strictEqual(s.totalCount, 6, 'totalCount counts all qty');
    assert.strictEqual(s.checkedCount, 4, 'checkedCount counts only checked qty');
    assert.strictEqual(s.goodsAmount, 115, 'goodsAmount integer cents');
    assert.strictEqual(s.freight, 600, 'below threshold shipping');
    assert.strictEqual(s.total, 715);

    // Exact boundary: 5900 qualifies for free shipping
    const edge = calcSummary([{ id: 'a', priceCents: 5900, qty: 1, checked: true }], null);
    assert.strictEqual(edge.goodsAmount, 5900);
    assert.strictEqual(edge.freight, 0, 'goodsAmount >= 5900 must be free shipping');

    // Below boundary 5899 still pays freight
    const below = calcSummary([{ id: 'a', priceCents: 5899, qty: 1, checked: true }], null);
    assert.strictEqual(below.freight, 600);

    // 0.1 + 0.2 style float trap: 10 items at 330 cents
    const many = calcSummary([{ id: 'm', priceCents: 330, qty: 10, checked: true }], { id: 'c1', thresholdCents: 3000, offCents: 500 });
    assert.strictEqual(many.goodsAmount, 3300);
    assert.strictEqual(many.discount, 500);
    assert.strictEqual(many.total, 3400); // 3300 - 500 discount + 600 freight (below 5900)
  });

  await test('calc: coupon threshold, clamping, and empty-cart behavior', () => {
    const sim = createSimulator(WS);
    const { calcSummary } = sim.loadModule('./miniprogram/utils/cartCalc');
    const low = calcSummary([{ id: 'a', priceCents: 1000, qty: 1, checked: true }], { id: 'c', thresholdCents: 2000, offCents: 500 });
    assert.strictEqual(low.discount, 0, 'coupon not applicable below thresholdCents');
    assert.strictEqual(low.total, 1600);

    const over = calcSummary([{ id: 'a', priceCents: 1500, qty: 1, checked: true }], { id: 'c', thresholdCents: 1000, offCents: 99999 });
    assert.strictEqual(over.discount, 1500, 'discount capped at goodsAmount');
    assert.strictEqual(over.total >= 0, true, 'total never negative');

    const empty = calcSummary([], { id: 'c', thresholdCents: 0, offCents: 500 });
    assert.strictEqual(empty.total, 0, 'empty cart must not charge freight or negative total');
    assert.strictEqual(empty.goodsAmount, 0);
  });

  await test('cartStore: checkedItems filter, updateQty notification & tabbar badge, clearChecked', () => {
    const sim = createSimulator(WS);
    const store = sim.loadModule('./miniprogram/services/cartStore');
    store._reset([
      { id: 'p1', title: 'A', priceCents: 500, qty: 1, checked: true },
      { id: 'p2', title: 'B', priceCents: 700, qty: 2, checked: false }
    ]);
    assert.strictEqual(store.checkedItems().length, 1, 'checkedItems must exclude unchecked items');
    let notified = 0;
    let lastSnapshot = null;
    const unsub = store.subscribe((s) => { notified++; lastSnapshot = s; });
    store.updateQty('p2', 3); // p2 qty 2 -> 5
    assert.strictEqual(notified, 1, 'updateQty must notify subscribers');
    assert.strictEqual(lastSnapshot.find((x) => x.id === 'p2').qty, 5);
    assert.strictEqual(sim.appInstance.globalData.cartCount, 6, 'cartCount badge synced (1+5)');
    store.updateQty('p1', -100); // clamp at 1
    assert.strictEqual(store.getItems().find((x) => x.id === 'p1').qty, 1, 'qty never drops below 1');
    store.clearChecked();
    assert.strictEqual(store.getItems().length, 1, 'only unchecked item remains after clearChecked');
    assert.strictEqual(store.getItems()[0].id, 'p2');
    unsub();
  });

  // 2. Order API parameters forwarding
  await test('orderApi: forwards requested tab and page to wx.request', async () => {
    const sim = createSimulator(WS);
    const api = sim.loadModule('./miniprogram/services/orderApi');
    const p = api.fetchOrders({ tab: 'done', page: 3 });
    const reqs = sim.takeRequests('/api/orders');
    assert.strictEqual(reqs.length, 1);
    assert.strictEqual(reqs[0].options.data.tab, 'done');
    assert.strictEqual(reqs[0].options.data.page, 3);
    reqs[0].success({ list: [], hasMore: false });
    await p;
  });

  // 3. Orders page: race conditions, dedup pagination, path setData, pull-down lifecycle
  await test('orders page: stale out-of-order response from old tab is discarded', async () => {
    const sim = createSimulator(WS);
    const { inst: page, onLoadResult } = sim.instantiatePage('miniprogram/pages/orders/orders.js');
    // Resolve initial onLoad request quickly as 'all'
    let reqs = sim.takeRequests('/api/orders');
    reqs[0].success({ list: [{ id: 'o0', checked: true }], hasMore: true });
    await Promise.resolve();
    await onLoadResult;

    const pOld = page.onSwitchTab({ currentTarget: { dataset: { tab: 'pending' } } });
    const pNew = page.onSwitchTab({ currentTarget: { dataset: { tab: 'done' } } });
    const pendingReqs = sim.takeRequests('/api/orders');
    assert.strictEqual(pendingReqs.length, 2);
    const oldReq = pendingReqs.find((r) => r.options.data.tab === 'pending');
    const newReq = pendingReqs.find((r) => r.options.data.tab === 'done');
    assert(oldReq && newReq, 'API received correct tabs for both switches');
    // New tab responds FIRST, stale tab responds SECOND (classic race)
    newReq.success({ list: [{ id: 'new1', checked: true }], hasMore: false });
    await sleep0();
    oldReq.success({ list: [{ id: 'stale1', checked: true }], hasMore: true });
    await Promise.all([pOld, pNew]);
    assert.strictEqual(page.data.tab, 'done');
    assert.deepStrictEqual(page.data.list.map((x) => x.id), ['new1'], 'stale response overwrote current tab list');
    assert.strictEqual(page.data.loading, false);
  });

  await test('orders page: stale rejection does not clear current loading state or crash unhandled', async () => {
    const sim = createSimulator(WS);
    const { inst: page, onLoadResult } = sim.instantiatePage('miniprogram/pages/orders/orders.js');
    const initReq = sim.takeRequests('/api/orders')[0];
    initReq.success({ list: [], hasMore: true });
    await onLoadResult;
    const p1 = page.onSwitchTab({ currentTarget: { dataset: { tab: 'pending' } } }).catch(() => {});
    const p2 = page.onSwitchTab({ currentTarget: { dataset: { tab: 'done' } } }).catch(() => {});
    const rs = sim.takeRequests('/api/orders');
    rs.find((r) => r.options.data.tab === 'done').success({ list: [{ id: 'd1', checked: true }], hasMore: false });
    await sleep0();
    rs.find((r) => r.options.data.tab === 'pending').fail(new Error('timeout'));
    await Promise.all([p1, p2]);
    assert.strictEqual(page.data.list[0].id, 'd1');
    assert.strictEqual(page.data.loading, false);
  });

  await test('orders page: pagination requests next page, deduplicates overlaps, guards loading', async () => {
    const sim = createSimulator(WS);
    const { inst: page, onLoadResult } = sim.instantiatePage('miniprogram/pages/orders/orders.js');
    sim.takeRequests('/api/orders')[0].success({ list: [{ id: '1', checked: true }], hasMore: true });
    await onLoadResult;
    const p1 = page.onReachBottom();
    const p2 = page.onReachBottom(); // concurrent reachBottom while loading must not fire duplicate
    const reqs = sim.takeRequests('/api/orders');
    assert.strictEqual(reqs.length, 1, 'concurrent pagination must be guarded by loading flag');
    assert.strictEqual(reqs[0].options.data.page, 2, 'page 2 requested after page 1');
    reqs[0].success({ list: [{ id: '1', checked: true }, { id: '2', checked: true }], hasMore: false });
    await Promise.all([p1, p2]);
    assert.deepStrictEqual(page.data.list.map((x) => x.id), ['1', '2'], 'overlapping page items deduplicated by id');
    assert.strictEqual(page.data.hasMore, false);
  });

  await test('orders page: onItemCheck uses dynamic index path; onPullDownRefresh always stops refresh', async () => {
    const sim = createSimulator(WS);
    const { inst: page, onLoadResult } = sim.instantiatePage('miniprogram/pages/orders/orders.js');
    sim.takeRequests('/api/orders')[0].success({ list: [{ id: 'a', checked: true }, { id: 'b', checked: true }], hasMore: true });
    await onLoadResult;
    page.onItemCheck({ currentTarget: { dataset: { id: 'b' } } });
    assert.strictEqual(page.data.list[1].checked, false, 'second item toggled via list[idx].checked');
    assert.strictEqual(page.data.list[0].checked, true);

    const pr = page.onPullDownRefresh();
    const pullReqs = sim.takeRequests('/api/orders');
    pullReqs[pullReqs.length - 1].success({ list: [{ id: 'z', checked: true }], hasMore: false });
    await pr;
    assert.strictEqual(sim.pullDownCalls.stop, 1, 'wx.stopPullDownRefresh called on success');

    const pr2 = page.onPullDownRefresh().catch(() => {});
    const pullReqs2 = sim.takeRequests('/api/orders');
    pullReqs2[pullReqs2.length - 1].fail(new Error('refresh failed'));
    await pr2;
    assert.strictEqual(sim.pullDownCalls.stop, 2, 'wx.stopPullDownRefresh also called on failure');
  });

  // 4. Checkout page: cross-page store sync, coupon, submit idempotency, failure recovery
  await test('checkout page: cross-page cartStore changes auto-refresh summary and coupon state', async () => {
    const sim = createSimulator(WS);
    const store = sim.loadModule('./miniprogram/services/cartStore');
    store._reset([
      { id: 'k1', title: 'Tea', priceCents: 2000, qty: 1, checked: true },
      { id: 'k2', title: 'Jam', priceCents: 4000, qty: 1, checked: true }
    ]);
    const { inst: page } = sim.instantiatePage('miniprogram/pages/checkout/checkout.js');
    assert.strictEqual(page.data.summary.goodsAmount, 6000);
    assert.strictEqual(page.data.summary.freight, 0);
    page.applyCoupon({ id: 'cp1', thresholdCents: 5000, offCents: 800 });
    assert.strictEqual(page.data.summary.total, 5200);
    store.updateQty('k1', 1); // goodsAmount 8000
    assert.strictEqual(page.data.summary.goodsAmount, 8000, 'store updateQty must propagate to checkout page');
    assert.strictEqual(page.data.summary.total, 7200);
  });

  await test('checkout page: submit prevents double-tap, sends itemIds, clears checked cart on success, resets on fail', async () => {
    const sim = createSimulator(WS);
    const store = sim.loadModule('./miniprogram/services/cartStore');
    store._reset([
      { id: 's1', priceCents: 6000, qty: 1, checked: true },
      { id: 's2', priceCents: 500, qty: 1, checked: false }
    ]);
    const { inst: page } = sim.instantiatePage('miniprogram/pages/checkout/checkout.js');
    page.applyCoupon({ id: 'c9', thresholdCents: 1000, offCents: 100 });
    const s1 = page.onSubmit();
    const s2 = page.onSubmit(); // double-tap while submitting
    const reqs = sim.takeRequests('/api/checkout');
    assert.strictEqual(reqs.length, 1, 'double submit must issue only ONE wx.request');
    assert.deepStrictEqual(reqs[0].options.data.itemIds, ['s1']);
    assert.strictEqual(page.data.submitting, true);
    reqs[0].success({ orderId: 'ORD-1' });
    await Promise.all([s1, s2].map((p) => (p && p.then ? p.catch(() => {}) : p)));
    assert.strictEqual(page.data.submitting, false);
    assert.strictEqual(store.getItems().length, 1, 'checked items cleared after successful order');
    assert.strictEqual(store.getItems()[0].id, 's2');
    assert.strictEqual(page.data.summary.goodsAmount, 0);

    // Failure path must reset submitting so user can retry
    store.updateQty('s2', 0); // trigger refresh/subscribe
    page.setData({ submitting: false });
    const f = page.onSubmit().catch(() => {});
    const freqs = sim.takeRequests('/api/checkout');
    if (freqs.length === 0) throw new Error('expected retry request');
    freqs[0].fail(new Error('payment channel timeout'));
    await f;
    assert.strictEqual(page.data.submitting, false, 'submitting flag reset on network failure');
  });

  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  console.log(`\nSummary: ${passed}/${results.length} passed, ${failed} failed`);
  const report = { workspace: WS, total: results.length, passed, failed, results, reward: failed === 0 ? 1 : 0 };
  console.log('REWARD_JSON:' + JSON.stringify({ reward: report.reward, passed, total: results.length }));

  if (!process.env.SKIP_MUTANTS && process.env.RUN_MUTANTS === '1') {
    console.log('\n=== Running mutation suite ===');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'mutants.js')], { stdio: 'inherit', env: Object.assign({}, process.env, { REFERENCE_WORKSPACE: WS }) });
    if (r.status !== 0) process.exit(1);
  }
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error('Verifier crashed:', e); process.exit(1); });
