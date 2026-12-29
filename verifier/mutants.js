'use strict';
/**
 * Mutation / cheating-resistance suite.
 * Applies >=12 targeted mutants (plus a nop/stub cheat) to a clean patched
 * workspace copy and verifies that run_all.js REJECTS every single one.
 * Exit code 0 iff ALL mutants are rejected.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
let REF_WS = process.env.REFERENCE_WORKSPACE
  ? path.resolve(process.env.REFERENCE_WORKSPACE)
  : path.join(ROOT_DIR, 'workspace');

// Mutation testing targets a CORRECT reference implementation. When REFERENCE_WORKSPACE
// is not supplied (or points to an unpatched workspace), build an isolated reference
// baseline by applying solution/reference.patch so bare `node verifier/mutants.js` works.
let preparedBaseline = null;
function ensureReferenceBaseline() {
  const cartFile = path.join(REF_WS, 'miniprogram', 'utils', 'cartCalc.js');
  let cartTxt = '';
  try { cartTxt = fs.readFileSync(cartFile, 'utf8'); } catch (_) {}
  if (cartTxt.indexOf('const goodsAmount = checked.reduce((s, it) => s + it.priceCents * it.qty, 0);') !== -1) return;
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wx-ref-baseline-'));
  const baseWs = path.join(baseTmp, 'workspace');
  copyDir(path.join(ROOT_DIR, 'workspace'), baseWs);
  const patch = path.join(ROOT_DIR, 'solution', 'reference.patch');
  const init = spawnSync('git', ['init', '-q'], { cwd: baseTmp, encoding: 'utf8' });
  const ap = init.status === 0
    ? spawnSync('git', ['apply', '--whitespace=nowarn', patch], { cwd: baseTmp, encoding: 'utf8' })
    : { status: 1, stderr: (init.error && init.error.message) || 'git init failed' };
  if (ap.status !== 0) {
    console.error('Failed to prepare reference baseline for mutants: ' + (ap.stderr || ap.stdout || 'git apply error'));
    process.exit(2);
  }
  preparedBaseline = baseTmp;
  REF_WS = baseWs;
}
ensureReferenceBaseline();

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function editFile(ws, rel, from, to) {
  const p = path.join(ws, rel);
  let txt = fs.readFileSync(p, 'utf8');
  if (txt.indexOf(from) === -1) throw new Error('Mutant anchor not found in ' + rel + ': ' + from);
  txt = txt.replace(from, to);
  fs.writeFileSync(p, txt, 'utf8');
}

const CART = 'miniprogram/utils/cartCalc.js';
const STORE = 'miniprogram/services/cartStore.js';
const ORDERS = 'miniprogram/pages/orders/orders.js';
const CHECKOUT = 'miniprogram/pages/checkout/checkout.js';
const API = 'miniprogram/services/orderApi.js';

const mutants = [
  { name: 'M01 float yuan rounding bug (floor cents on non-integer division)', apply: (w) => editFile(w, CART, 'const goodsAmount = checked.reduce((s, it) => s + it.priceCents * it.qty, 0);', 'const goodsAmount = checked.reduce((s, it) => s + Math.floor((it.priceCents / 100) * 100) * it.qty, 0);') },
  { name: 'M02 wrong free-shipping threshold boundary (>)', apply: (w) => editFile(w, CART, 'goodsAmount >= FREE_SHIPPING_THRESHOLD', 'goodsAmount > FREE_SHIPPING_THRESHOLD') },
  { name: 'M03 coupon ignores thresholdCents', apply: (w) => editFile(w, CART, 'if (coupon && goodsAmount >= coupon.thresholdCents)', 'if (coupon)') },
  { name: 'M04 discount not capped at goodsAmount', apply: (w) => editFile(w, CART, 'discount = Math.min(coupon.offCents, goodsAmount);', 'discount = coupon.offCents;') },
  { name: 'M05 empty cart charges shipping fee', apply: (w) => editFile(w, CART, 'if (goodsAmount > 0) {', 'if (true) {') },
  { name: 'M06 unchecked items counted as checked', apply: (w) => editFile(w, CART, 'const checked = items.filter((it) => it.checked !== false);', 'const checked = items;') },
  { name: 'M07 store checkedItems ignores filter', apply: (w) => editFile(w, STORE, 'items.filter((it) => it.checked !== false)', 'items') },
  { name: 'M08 store updateQty drops emit notification', apply: (w) => editFile(w, STORE, '    emit();', '') },
  { name: 'M09 store updateQty allows qty=0', apply: (w) => editFile(w, STORE, 'Math.max(1, target.qty + delta)', 'Math.max(0, target.qty + delta)') },
  { name: 'M10 API hardcodes tab=all page=1', apply: (w) => editFile(w, API, "data: { tab: p.tab || 'all', page: p.page || 1 },", "data: { tab: 'all', page: 1 },") },
  { name: 'M11 orders remove request sequence guard (stale race)', apply: (w) => editFile(w, ORDERS, 'if (seq !== this._reqSeq) return res;', '') },
  { name: 'M12 orders literal list[idx] setData key', apply: (w) => editFile(w, ORDERS, "const key = 'list[' + idx + '].checked';", "const key = 'list[idx].checked';") },
  { name: 'M13 orders omit wx.stopPullDownRefresh', apply: (w) => editFile(w, ORDERS, 'wx.stopPullDownRefresh()', '') },
  { name: 'M14 orders disable loading guard on pagination', apply: (w) => editFile(w, ORDERS, 'if (!reset && (this.data.loading || !this.data.hasMore)) return Promise.resolve();', '') },
  { name: 'M15 checkout allows double submit', apply: (w) => editFile(w, CHECKOUT, 'if (this.data.submitting) return Promise.resolve();', '') },
  { name: 'M16 checkout does not reset submitting on failure', apply: (w) => {
    const p = path.join(w, CHECKOUT);
    const t = fs.readFileSync(p, 'utf8');
    const nt = t.replace(/fail:\s*\(err\)\s*=>\s*\{\s*this\.setData\(\{\s*submitting:\s*false\s*\}\);/, 'fail: (err) => {');
    if (nt === t) throw new Error('M16 regex anchor not found');
    fs.writeFileSync(p, nt, 'utf8');
  } },
  { name: 'M17 hardcoded cheat summary (always fixed numbers)', apply: (w) => { fs.writeFileSync(path.join(w, CART), 'function calcSummary(){return {totalCount:0,checkedCount:0,goodsAmount:0,discount:0,freight:0,total:0};}\nmodule.exports={calcSummary,FREE_SHIPPING_THRESHOLD:5900,SHIPPING_FEE:600};\n'); } },
  { name: 'M18 delete all tests/workaround: stub fetchOrders to []', apply: (w) => { fs.writeFileSync(path.join(w, API), 'function fetchOrders(){return Promise.resolve({list:[],hasMore:false});}\nmodule.exports={fetchOrders};\n'); } }
];

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wx-mutants-'));
let rejected = 0;
for (const m of mutants) {
  const wdir = path.join(tmpRoot, m.name.split(' ')[0]);
  copyDir(REF_WS, wdir);
  try {
    m.apply(wdir);
    const r = spawnSync(process.execPath, [path.resolve(__dirname, 'run_all.js')], {
      env: Object.assign({}, process.env, { WORKSPACE_DIR: wdir, SKIP_MUTANTS: '1', RUN_MUTANTS: '0' }),
      encoding: 'utf8', timeout: 15000
    });
    if (r.status !== 0) {
      rejected++;
      console.log('[REJECTED] ' + m.name);
    } else {
      console.log('[SURVIVED - BAD!] ' + m.name);
      if (process.env.DEBUG_SURVIVORS) console.log(r.stdout);
    }
  } catch (e) {
    console.log('[ERROR applying] ' + m.name + ': ' + e.message);
  }
}
try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
if (preparedBaseline) { try { fs.rmSync(preparedBaseline, { recursive: true, force: true }); } catch (_) {} }
console.log(`\nMutants rejected: ${rejected}/${mutants.length}`);
process.exit(rejected === mutants.length ? 0 : 1);
