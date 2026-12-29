'use strict';
/**
 * Zero-dependency WeChat Mini Program runtime simulator.
 * Implements App(), Page(), getApp(), this.setData() with path expressions
 * (e.g. 'list[0].checked'), lifecycle dispatch, and a controllable wx.request
 * mock supporting manual out-of-order response resolution for race testing.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function setByPath(obj, expr, value) {
  // Normalize 'a[0].b' -> tokens ['a', 0, 'b']
  const tokens = [];
  const re = /([^[.\]]+)|\[(\d+)\]/g;
  let m;
  while ((m = re.exec(expr)) !== null) {
    tokens.push(m[1] !== undefined ? m[1] : Number(m[2]));
  }
  if (tokens.length === 0) return;
  let cur = obj;
  for (let i = 0; i < tokens.length - 1; i++) {
    const k = tokens[i];
    if (cur[k] === undefined || cur[k] === null) {
      cur[k] = typeof tokens[i + 1] === 'number' ? [] : {};
    }
    cur = cur[k];
  }
  cur[tokens[tokens.length - 1]] = value;
}

function deepClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function createSimulator(workspaceDir) {
  const mpRoot = path.join(workspaceDir, 'miniprogram');
  const cache = {};
  const pendingRequests = [];
  const pullDownCalls = { stop: 0 };
  const appInstance = { globalData: { cartCount: 0, env: 'test' } };
  let lastPageOptions = null;

  function mockRequire(fromFile, spec) {
    let resolved;
    if (spec.startsWith('.')) {
      resolved = path.resolve(path.dirname(fromFile), spec);
    } else {
      resolved = path.join(mpRoot, spec);
    }
    if (!resolved.endsWith('.js')) resolved += '.js';
    if (cache[resolved]) return cache[resolved].exports;
    const code = fs.readFileSync(resolved, 'utf8');
    const mod = { exports: {} };
    cache[resolved] = mod;
    const wrapper = new Function(
      'module', 'exports', 'require', 'Page', 'App', 'getApp', 'wx', 'console',
      code + '\n//# sourceURL=' + resolved
    );
    wrapper(mod, mod.exports, (s) => mockRequire(resolved, s), (opts) => { lastPageOptions = opts; },
      (opts) => Object.assign(appInstance, opts), () => appInstance, wxObj, console);
    return mod.exports;
  }

  const wxObj = {
    request(opts) {
      pendingRequests.push({
        options: opts,
        success: (data) => opts.success && opts.success({ data }),
        fail: (err) => opts.fail && opts.fail(err || new Error('network error'))
      });
    },
    stopPullDownRefresh() { pullDownCalls.stop += 1; }
  };

  const sandbox = {
    Page: (opts) => { lastPageOptions = opts; },
    App: (opts) => Object.assign(appInstance, opts),
    getApp: () => appInstance,
    wx: wxObj,
    console
  };
  vm.runInNewContext('', sandbox);

  function instantiatePage(pageJsPath) {
    lastPageOptions = null;
    const clean = pageJsPath.replace(/^\.\//, '').replace(/^miniprogram\//, '');
    mockRequire(path.join(mpRoot, clean), './' + clean.split('/').pop());
    if (!lastPageOptions) throw new Error('Page() was not registered by ' + pageJsPath);
    const opts = lastPageOptions;
    const inst = { _opts: opts, setDataLog: [] };
    inst.data = deepClone(opts.data || {});
    for (const k of Object.keys(opts)) {
      if (k !== 'data' && k !== 'setData') inst[k] = opts[k];
    }
    inst.setData = function (patch, cb) {
      if (!patch || typeof patch !== 'object') throw new TypeError('setData expects object');
      for (const key of Object.keys(patch)) setByPath(this.data, key, deepClone(patch[key]));
      this.setDataLog.push(JSON.parse(JSON.stringify(this.data)));
      if (typeof cb === 'function') cb();
    };
    if (typeof inst.onLoad === 'function') {
      const r = inst.onLoad.call(inst);
      return { inst, onLoadResult: r };
    }
    return { inst, onLoadResult: undefined };
  }

  function loadModule(relPath) {
    let clean = relPath.replace(/^\.\//, '');
    if (clean.startsWith('miniprogram/')) clean = clean.slice('miniprogram/'.length);
    return mockRequire(path.join(mpRoot, '__entry__.js'), './' + clean);
  }

  return {
    workspaceDir, mpRoot, appInstance, pendingRequests, pullDownCalls,
    instantiatePage, loadModule,
    pending() { return pendingRequests.slice(); },
    takeRequests(urlPart) {
      const found = [];
      for (let i = pendingRequests.length - 1; i >= 0; i--) {
        if (!urlPart || pendingRequests[i].options.url.includes(urlPart)) {
          found.unshift(pendingRequests.splice(i, 1)[0]);
        }
      }
      return found;
    }
  };
}

module.exports = { createSimulator, setByPath };
