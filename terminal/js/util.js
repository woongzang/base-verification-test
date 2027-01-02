/* ============================================================
   ChartFlow — util.js
   helpers · symbol meta · formatting · storage · feedback
   ============================================================ */
(function () {
  'use strict';
  const ZT = (window.ZT = window.ZT || {});
  /* app version — keep in sync with sw.js V, index.html ?v= query and manifest */
  ZT.VERSION = '2.3.0';

  /* ---------- symbol catalogue ----------
     every symbol is a USDT perpetual. gate/okx ids are derived,
     upbit KRW market is resolved at runtime from Upbit.      */
  const LIST = [
    ['BTC', 'Bitcoin', '#f7931a', '₿'],
    ['ETH', 'Ethereum', '#627eea', 'Ξ'],
    ['XAUT', 'Tether Gold', '#d4af37', 'Au'],
    ['SOL', 'Solana', '#14f195', 'S'],
    ['XRP', 'XRP', '#23a8e0', 'X'],
    ['DOGE', 'Dogecoin', '#c3a634', 'Ð'],
    ['BNB', 'BNB', '#f3ba2f', 'B'],
    ['ADA', 'Cardano', '#0d6efd', 'A'],
    ['AVAX', 'Avalanche', '#e84142', 'A'],
    ['LINK', 'Chainlink', '#2a5ada', 'L'],
    ['DOT', 'Polkadot', '#e6007a', 'D'],
    ['TON', 'Toncoin', '#0098ea', 'T'],
    ['SUI', 'Sui', '#4da2ff', 'S'],
    ['PEPE', 'Pepe', '#4caf50', 'P'],
    ['WIF', 'dogwifhat', '#c98a5a', 'W'],
    ['NEAR', 'NEAR Protocol', '#8f9ba8', 'N'],
    ['LTC', 'Litecoin', '#b8b8b8', 'Ł'],
    ['BCH', 'Bitcoin Cash', '#8dc351', 'B'],
    ['TRX', 'TRON', '#ff060a', 'T'],
    ['APT', 'Aptos', '#4b9fd5', 'A'],
    ['ARB', 'Arbitrum', '#2d9bf0', 'A'],
    ['OP', 'Optimism', '#ff0420', 'O'],
    ['INJ', 'Injective', '#00b3ff', 'I'],
    ['SEI', 'Sei', '#9e1f19', 'S'],
    ['TIA', 'Celestia', '#7b2bf9', 'T'],
    ['ENA', 'Ethena', '#6a7d8b', 'E'],
    ['HYPE', 'Hyperliquid', '#50d2c1', 'H'],
    ['TAO', 'Bittensor', '#8b8b8b', 'τ'],
    ['AAVE', 'Aave', '#b6509e', 'A'],
    ['UNI', 'Uniswap', '#ff3aa0', 'U'],
    ['FIL', 'Filecoin', '#0090ff', 'F'],
    ['ETC', 'Ethereum Classic', '#3ab83a', 'E'],
    ['ATOM', 'Cosmos', '#6f7390', 'A'],
    ['ICP', 'Internet Computer', '#29abe2', 'I'],
    ['STX', 'Stacks', '#5546ff', 'S'],
    ['WLD', 'Worldcoin', '#9b9b9b', 'W'],
    ['JUP', 'Jupiter', '#2fb39a', 'J'],
    ['ONDO', 'Ondo', '#5b6ef5', 'O'],
    ['SHIB', 'Shiba Inu', '#f00500', 'S'],
    ['CRV', 'Curve', '#40649f', 'C'],
    ['LDO', 'Lido DAO', '#00a3ff', 'L'],
    ['FET', 'Artificial SI', '#6a41ff', 'F'],
    ['PYTH', 'Pyth Network', '#7b5cf0', 'P'],
    ['JTO', 'Jito', '#5ac8fa', 'J'],
    ['BONK', 'Bonk', '#f7901a', 'B'],
    ['FLOKI', 'Floki', '#f5a623', 'F'],
    ['RENDER', 'Render', '#ff4d4d', 'R'],
    ['KAS', 'Kaspa', '#70c7ba', 'K'],
    ['HBAR', 'Hedera', '#9dc6f0', 'H'],
    ['MNT', 'Mantle', '#3c3c3c', 'M'],
    ['POL', 'Polygon', '#8247e5', 'P'],
    ['ALGO', 'Algorand', '#6a6a6a', 'A'],
    ['VET', 'VeChain', '#15bdff', 'V'],
    ['GRT', 'The Graph', '#6f4cff', 'G'],
    ['SAND', 'The Sandbox', '#00adef', 'S'],
    ['MANA', 'Decentraland', '#ff2d55', 'M'],
    ['GALA', 'Gala', '#1e1e1e', 'G'],
    ['BLUR', 'Blur', '#ff6b00', 'B'],
    ['ORDI', 'ORDI', '#f0b90b', 'O'],
    ['1000SATS', 'SATS', '#c9a227', 'S']
  ];

  const SYMBOLS = {};
  const ORDER = [];
  LIST.forEach(function (r, i) {
    SYMBOLS[r[0]] = { sym: r[0], name: r[1], color: r[2], glyph: r[3], rank: i };
    ORDER.push(r[0]);
  });

  /* default watchlist order (most traded perps) */
  const DEFAULT_WATCH = [
    'BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'SUI', 'ADA', 'AVAX', 'LINK',
    'TON', 'LTC', 'BCH', 'TRX', 'NEAR', 'APT', 'ARB', 'OP', 'INJ', 'PEPE',
    'WIF', 'TIA', 'SEI', 'HYPE', 'ENA', 'TAO', 'AAVE', 'UNI', 'DOT', 'FIL',
    'ETC', 'ATOM', 'ICP', 'STX', 'WLD', 'JUP'
  ];

  const TFS = [
    { id: '1m', label: '1m', okx: '1m', gate: '1m', sec: 60 },
    { id: '5m', label: '5m', okx: '5m', gate: '5m', sec: 300 },
    { id: '15m', label: '15m', okx: '15m', gate: '15m', sec: 900 },
    { id: '1h', label: '1h', okx: '1H', gate: '1h', sec: 3600 },
    { id: '4h', label: '4h', okx: '4H', gate: '4h', sec: 14400 },
    { id: '1D', label: '1D', okx: '1D', gate: '1d', sec: 86400 },
    { id: '1W', label: '1W', okx: '1W', gate: '7d', sec: 604800 }
  ];

  /* ---------- storage ----------
     new keys live under 'chartflow_'. Older builds stored settings under 'zt.';
     they are read once and copied over so nothing the user saved
     (favourites, alerts, drawings, telegram, workspace) is lost.        */
  const STORE_PREFIX = 'chartflow_';
  const LEGACY_PREFIX = ['zt.'];
  const store = {
    get: function (k, d) {
      try {
        const v = localStorage.getItem(STORE_PREFIX + k);
        if (v !== null) return JSON.parse(v);
        for (let i = 0; i < LEGACY_PREFIX.length; i++) {
          const lv = localStorage.getItem(LEGACY_PREFIX[i] + k);
          if (lv !== null) {
            try { localStorage.setItem(STORE_PREFIX + k, lv); } catch (e) { /* quota */ }
            return JSON.parse(lv);
          }
        }
        return d;
      } catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem(STORE_PREFIX + k, JSON.stringify(v)); } catch (e) { /* quota */ }
    },
    del: function (k) {
      try {
        localStorage.removeItem(STORE_PREFIX + k);
        for (let i = 0; i < LEGACY_PREFIX.length; i++) localStorage.removeItem(LEGACY_PREFIX[i] + k);
      } catch (e) { /* ignore */ }
    },
    clearAll: function () {
      try {
        Object.keys(localStorage).forEach(function (key) {
          if (key.indexOf(STORE_PREFIX) === 0 || LEGACY_PREFIX.some(function (p) { return key.indexOf(p) === 0; })) {
            localStorage.removeItem(key);
          }
        });
      } catch (e) { /* ignore */ }
    }
  };

  /* ---------- formatting ---------- */
  function fmtPrice(v, force) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    const a = Math.abs(v);
    let d;
    if (force !== undefined) d = force;
    else if (a >= 1000) d = 2;
    else if (a >= 100) d = 2;
    else if (a >= 1) d = 3;
    else if (a >= 0.1) d = 4;
    else if (a >= 0.01) d = 5;
    else if (a >= 0.0001) d = 6;
    else d = 8;
    return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function fmtCompact(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e12) return (v / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return v.toFixed(2);
  }
  function fmtPct(v, digits) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    const d = digits === undefined ? 2 : digits;
    return (v > 0 ? '+' : '') + v.toFixed(d) + '%';
  }
  function fmtSigned(v, digits) {
    if (!isFinite(v)) return '—';
    const d = digits === undefined ? 2 : digits;
    return (v > 0 ? '+' : '') + v.toFixed(d);
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtClock(d) {
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  function fmtTimeShort(ts) {
    const d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  function fmtCountdown(ms) {
    if (!isFinite(ms) || ms < 0) return '—:—:—';
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return pad2(h) + ':' + pad2(m) + ':' + pad2(sec);
  }
  /* countdown shown under the last-price axis tag: mm:ss (hh:mm:ss if >= 1h) */
  function fmtCountShort(sec) {
    if (!isFinite(sec) || sec < 0) return '';
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h > 0 ? pad2(h) + ':' + pad2(m) + ':' + pad2(s) : pad2(m) + ':' + pad2(s);
  }
  function ago(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 5) return 'now';
    if (s < 60) return s + 's';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    return Math.floor(s / 3600) + 'h';
  }
  function chgClass(v) { return v > 0 ? 'up' : (v < 0 ? 'down' : ''); }

  /* ---------- tiny DOM ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, cls, html) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    return n;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function on(target, ev, fn, opts) { if (target) target.addEventListener(ev, fn, opts); }

  /* ---------- feedback ---------- */
  let audioCtx = null;
  function beep(freq, dur, gain) {
    if (ZT.state && ZT.state.sound === false) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = freq || 880;
      g.gain.value = 0.0001;
      o.connect(g); g.connect(audioCtx.destination);
      const t = audioCtx.currentTime;
      g.gain.exponentialRampToValueAtTime(gain || 0.05, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.22));
      o.start(t); o.stop(t + (dur || 0.24));
    } catch (e) { /* audio blocked */ }
  }

  function toast(title, msg, type, ttl) {
    const wrap = document.getElementById('toastWrap');
    if (!wrap) return;
    const t = el('div', 'toast ' + (type || ''));
    t.innerHTML = '<b>' + esc(title) + '</b>' + (msg ? '<span>' + msg + '</span>' : '');
    while (wrap.children.length >= 3) wrap.removeChild(wrap.firstChild);
    wrap.appendChild(t);
    setTimeout(function () {
      t.style.transition = 'opacity .3s, transform .3s';
      t.style.opacity = '0';
      t.style.transform = 'translateX(12px)';
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 320);
    }, ttl || 4200);
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  ZT.util = {
    $: $, $$: $$, el: el, esc: esc, on: on, clamp: clamp,
    fmtPrice: fmtPrice, fmtCompact: fmtCompact, fmtPct: fmtPct, fmtSigned: fmtSigned,
    fmtClock: fmtClock, fmtTimeShort: fmtTimeShort, fmtCountdown: fmtCountdown, fmtCountShort: fmtCountShort, ago: ago,
    chgClass: chgClass, beep: beep, toast: toast, pad2: pad2
  };
  ZT.store = store;
  ZT.SYMBOLS = SYMBOLS;
  ZT.SYMBOL_ORDER = ORDER;
  ZT.DEFAULT_WATCH = DEFAULT_WATCH;
  ZT.TFS = TFS;
  ZT.state = {
    sound: store.get('sound', true),
    source: 'okx'
  };
})();
