/* ============================================================
   ChartFlow — ui.js
   details sheet · watchlist+screener · orderbook
   alerts (price / RSI / signal · telegram) · indicator manager
   symbol picker · settings
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;
  const U = ZT.util;
  const $ = U.$;
  let App = null;

  const SCAN_SYMS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'SUI', 'ADA', 'AVAX', 'LINK',
    'TON', 'LTC', 'NEAR', 'APT', 'ARB', 'OP', 'INJ', 'PEPE', 'WIF', 'TIA'];

  const TYPE_BADGE = {
    ema: 'MA', sma: 'MA', vwma: 'VW', bb: 'BB', cloud: '☁', scalp: '↯',
    sr: 'S/R', whale: '◆', fvg: 'FVG', rsi: 'RSI', macd: 'M', stoch: 'ST',
    aio: 'ALL', aw: 'AW', s5: 'S5', sqz: 'RR'
  };

  const PRESETS = {
    mytv: {
      name: '내 트레이딩뷰 세트', tf: null,
      make: function () {
        const aio = ZT.newInd('aio', { params: { ch: 1, bg: 1, trail: 1, best: 1, piv: 1, vp: 0, smc: 1, ob: 1, main: 1, sub: 1 } });
        return [
          aio,
          ZT.newInd('vwma', { params: { period: 100 }, color: '#ffffff' }),
          ZT.newInd('sma', { params: { period: 25 }, color: '#ff9800' }),
          ZT.newInd('sma', { params: { period: 50 }, color: '#4caf50' }),
          ZT.newInd('sma', { params: { period: 200 }, color: '#ef5350' }),
          ZT.newInd('sma', { params: { period: 400 }, color: '#26c6da' }),
          ZT.newInd('bb', { params: { period: 20, mult: 2 }, color: '#5b93ff' }),
          ZT.newInd('stoch', { params: { k: 25, kSmooth: 4, dSmooth: 4 } }),
          ZT.newInd('rsi', { params: { period: 14 }, color: '#b388ff' })
        ];
      }
    },
    allinone: {
      name: '통합지표 세트', tf: '15m',
      make: function () { return [ZT.newInd('aio')]; }
    },
    scalp: {
      name: 'BTC 5m 스캘핑', tf: '5m',
      make: function () { return [ZT.newInd('scalp'), ZT.newInd('sr'), ZT.newInd('whale')]; }
    },
    swing: {
      name: '스윙 추세', tf: '4h',
      make: function () {
        return [ZT.newInd('cloud'), ZT.newInd('ema', { params: { period: 200 }, color: '#cfd8e3' }), ZT.newInd('sr')];
      }
    },
    ict: {
      name: 'ICT 구조', tf: '15m',
      make: function () { return [ZT.newInd('fvg'), ZT.newInd('sr')]; }
    },
    aw: {
      name: 'AW 국면 추세', tf: '4h',
      make: function () { return [ZT.newInd('aw'), ZT.newInd('s5')]; }
    },
    squeeze: {
      name: 'UltraRR 스퀴즈', tf: '1h',
      make: function () { return [ZT.newInd('sqz'), ZT.newInd('aw')]; }
    }
  };

  const UI = {};
  let book = { sym: null, data: null };
  let trades = [];
  let scanTimer = null;
  let scanning = false;
  let stars = ZT.store.get('stars', ['BTC', 'ETH', 'SOL', 'XRP']);
  let watchMode = 'all';
  let scanTF = '5m';
  let rsiCache = {};
  let sigCache = {};
  let alType = 'price';
  let alSide = 'long';

  /* ================= details sheet ================= */
  function chgEl(node, v) {
    if (!node) return;
    node.textContent = U.fmtPct(v);
    node.classList.toggle('up', v > 0);
    node.classList.toggle('down', v < 0);
  }

  UI.updateMarketBar = function () {
    const pane = App && App.pane();
    if (!pane) return;
    const sym = pane.sym;
    const t = ZT.Feed.tickers[sym] || {};
    const meta = ZT.SYMBOLS[sym] || { color: '#8b94a6', glyph: '?' };
    const ico = $('#mbIco');
    if (ico) {
      ico.textContent = meta.glyph;
      ico.style.background = ZT.hexA(meta.color, 0.16);
      ico.style.color = meta.color;
    }
    const dpSym = $('#dpSym');
    if (dpSym) dpSym.textContent = sym + 'USDT';
    const venue = $('#mbVenue');
    if (venue) venue.textContent = (ZT.Feed.venue === 'gate' ? 'Gate.io' : 'OKX') + ' · perp';
    const priceEl = $('#mbPrice');
    if (priceEl) priceEl.textContent = U.fmtPrice(t.last);
    const chg = $('#mbChg');
    if (chg) {
      chg.textContent = (t.chg > 0 ? '▲ ' : t.chg < 0 ? '▼ ' : '') + U.fmtPct(t.chg || 0);
      chg.classList.toggle('up', (t.chg || 0) > 0);
      chg.classList.toggle('down', (t.chg || 0) < 0);
    }

    const lo = t.low, hi = t.high;
    const lowEl = $('#mbLow'), highEl = $('#mbHigh');
    if (lowEl) lowEl.textContent = U.fmtPrice(lo);
    if (highEl) highEl.textContent = U.fmtPrice(hi);
    if (isFinite(lo) && isFinite(hi) && hi > lo && isFinite(t.last)) {
      const pos = U.clamp(((t.last - lo) / (hi - lo)) * 100, 0, 100);
      const fill = $('#mbRangeFill'), dot = $('#mbRangeDot');
      if (fill) fill.style.width = pos + '%';
      if (dot) dot.style.left = pos + '%';
    }
    const set = function (sel, txt) { const el = $(sel); if (el) el.textContent = txt; };
    set('#mbTurnover', t.turnover ? '$' + U.fmtCompact(t.turnover) : '—');
    set('#mbOI', t.oi ? '$' + U.fmtCompact(t.oi) : '—');
    const f = t.funding;
    const fundEl = $('#mbFund');
    if (fundEl) {
      fundEl.textContent = f === undefined || f === null ? '—' : (f * 100).toFixed(4) + '%';
      if (f !== undefined && f !== null) fundEl.className = 'mb-val ' + (f >= 0 ? 'up' : 'down');
    }
    const prem = ZT.Feed.premium(sym);
    const premEl = $('#mbPrem');
    if (premEl) {
      premEl.textContent = prem === null ? '—' : U.fmtPct(prem);
      if (prem !== null) premEl.className = 'mb-val ' + (prem >= 0 ? 'up' : 'down');
    }
    set('#mbFx', ZT.Feed.fx ? '₩' + U.fmtPrice(ZT.Feed.fx, 2) : '—');
    set('#setFx', ZT.Feed.fx ? '₩' + U.fmtPrice(ZT.Feed.fx, 2) + ' (' + (ZT.Feed.fxInfo || '') + ')' : '—');
    set('#setSource', (ZT.Feed.venue === 'gate' ? 'Gate.io' : 'OKX') +
      (ZT.Feed.live ? ' + WS' : '') + ' · Upbit');
  };

  UI.tickFundingCd = function () {
    const pane = App && App.pane();
    if (!pane) return;
    const t = ZT.Feed.tickers[pane.sym] || {};
    const el = $('#mbFundCd');
    if (!el) return;
    if (!t.nextFunding) { el.textContent = '—:—:—'; return; }
    const ms = t.nextFunding - Date.now();
    el.textContent = ms > 0 ? U.fmtCountdown(ms) : '정산중';
  };

  /* ================= watchlist ================= */
  function starSvg(on) {
    return '<svg viewBox="0 0 24 24" style="' + (on ? '' : 'opacity:.7') + '"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3Z" ' +
      (on ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.6"') + '/></svg>';
  }

  UI.renderWatch = function (q) {
    const wrap = $('#watchList');
    if (!wrap) return;
    if (watchMode === 'scan') return;
    const query = (q || '').trim().toLowerCase();
    let syms;
    if (watchMode === 'star') {
      syms = stars.slice();
    } else {
      syms = ZT.DEFAULT_WATCH.filter(function (s) { return ZT.Feed.available[s] || ZT.Feed.tickers[s]; });
      // nothing arrived yet (REST + websocket cold): show the list with blank prices
      if (!syms.length && !query && watchMode !== 'krw') syms = ZT.DEFAULT_WATCH.slice(0, 36);
      if (watchMode === 'krw') syms = syms.filter(function (s) { return ZT.Feed.upbit[s]; });
    }
    if (query) {
      syms = syms.filter(function (s) {
        const m = ZT.SYMBOLS[s] || {};
        return s.toLowerCase().indexOf(query) === 0 || (m.name || '').toLowerCase().indexOf(query) >= 0;
      });
    }
    const active = App.pane() ? App.pane().sym : 'BTC';
    const html = syms.map(function (s) {
      return rowHtml(s, s === active, watchMode === 'krw');
    }).join('');
    wrap.innerHTML = html || '<div class="empty-note">' +
      (watchMode === 'star' ? '즐겨찾기가 없습니다. 종목 옆 ★를 눌러 추가하세요.' : '검색 결과가 없습니다') + '</div>';
  };

  function rowHtml(s, isActive, isK) {
    const m = ZT.SYMBOLS[s] || { name: s, color: '#8b94a6', glyph: s[0] };
    const t = ZT.Feed.tickers[s] || {};
    const u = ZT.Feed.upbit[s];
    const price = isK ? (u ? u.price : null) : t.last;
    const chg = isK ? (u ? u.chg : null) : t.chg;
    const turnover = isK ? (u ? u.acc : null) : t.turnover;
    const on = stars.indexOf(s) >= 0;
    return '<div class="wrow' + (isActive ? ' on' : '') + '" data-sym="' + s + '">' +
      '<button class="star-btn' + (on ? ' on' : '') + '" data-star="' + s + '" title="즐겨찾기">' + starSvg(on) + '</button>' +
      '<div class="ws"><span class="ws-ico" style="background:' + ZT.hexA(m.color, .16) + ';color:' + m.color + '">' +
        U.esc(m.glyph) + '</span><div class="ws-t"><b>' + s + '</b><em>' + U.esc(m.name) + '</em></div></div>' +
      '<div class="wp">' + (price ? (isK ? '₩' + U.fmtPrice(price, 0) : U.fmtPrice(price)) : '—') + '</div>' +
      '<div class="wc ' + (chg > 0 ? 'up' : chg < 0 ? 'down' : '') + '">' + (chg === null || chg === undefined ? '—' : U.fmtPct(chg)) + '</div>' +
      '<div class="wt">' + (turnover ? (isK ? U.fmtCompact(turnover) + '원' : '$' + U.fmtCompact(turnover)) : '—') + '</div>' +
      '</div>';
  }

  function setWatchMode(mode) {
    watchMode = mode;
    U.$$('#watchSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.watch === mode); });
    const isScan = mode === 'scan';
    const wb = $('#watchBody'), sb = $('#scanBody');
    if (wb) wb.hidden = isScan;
    if (sb) sb.hidden = !isScan;
    if (isScan) UI.renderScan();
    else UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
  }
  UI.setWatchMode = setWatchMode;
  UI.watchMode = function () { return watchMode; };

  function bindWatch() {
    const wrap = $('#watchList');
    U.on(wrap, 'click', function (e) {
      const star = e.target.closest('[data-star]');
      if (star) {
        e.stopPropagation();
        const s = star.dataset.star;
        const i = stars.indexOf(s);
        if (i >= 0) stars.splice(i, 1); else stars.push(s);
        ZT.store.set('stars', stars);
        UI.renderWatch($('#watchSearch').value);
        return;
      }
      const row = e.target.closest('.wrow');
      if (row) App.selectSymbol(row.dataset.sym);
    });
    U.on($('#watchSearch'), 'input', function () { UI.renderWatch(this.value); });
    U.$$('#watchSeg button').forEach(function (b) {
      b.addEventListener('click', function () { setWatchMode(b.dataset.watch); });
    });
  }

  /* ================= screener ================= */
  UI.renderScan = function () {
    const list = $('#scanList');
    if (!list || scanning) return;
    scanning = true;
    const note = $('#scanNote');
    note.textContent = '스캔 중…';
    const syms = SCAN_SYMS.filter(function (s) { return ZT.Feed.available[s] || ZT.Feed.tickers[s]; });
    const rows = [];
    let i = 0;
    function next() {
      if (i >= syms.length) {
        rows.sort(function (a, b) { return Math.abs(b.score) - Math.abs(a.score); });
        list.innerHTML = rows.map(scanRow).join('') || '<div class="empty-note">스캔 결과가 없습니다</div>';
        note.textContent = '실시간 스캔 · ' + syms.length + '종목 · 무제한';
        scanning = false;
        return;
      }
      const batch = syms.slice(i, i + 4);
      i += 4;
      Promise.all(batch.map(function (s) {
        return ZT.Feed.candles(s, scanTF, 120).then(function (rows2) {
          const a = ZT.Ind.analyze(rows2, { levels: false, fvg: false });
          const last = a.signals.length ? a.signals[a.signals.length - 1] : null;
          const recent = last && (rows2.length - 1 - last.i) <= 3 ? last : null;
          rows.push({
            sym: s, rsi: a.last.rsi, trend: a.last.trend, score: a.last.score,
            vol: a.last.volMult, sig: recent ? recent.side : null, price: a.last.close
          });
        }).catch(function () { /* skip symbol */ });
      })).then(next);
    }
    next();
  };

  function scanRow(r) {
    const m = ZT.SYMBOLS[r.sym] || { name: r.sym, color: '#8b94a6', glyph: r.sym[0] };
    const trendCls = r.trend.indexOf('up') >= 0 ? 'up-b' : r.trend.indexOf('down') >= 0 ? 'dn-b' : 'fl-b';
    const trendTxt = r.trend.indexOf('up') >= 0 ? '▲ 상승' : r.trend.indexOf('down') >= 0 ? '▼ 하락' : '– 횡보';
    const scoreAbs = Math.min(Math.abs(r.score) / 5, 1) * 100;
    const up = r.score >= 0;
    const color = up ? '#26a69a' : '#ef5350';
    const rsiCls = r.rsi >= 70 ? 'down' : r.rsi <= 30 ? 'up' : '';
    return '<div class="srow" data-sym="' + r.sym + '">' +
      '<div class="ss"><span class="ws-ico" style="background:' + ZT.hexA(m.color, .16) + ';color:' + m.color + '">' +
        U.esc(m.glyph) + '</span><b>' + r.sym + '</b><span class="trend ' + trendCls + '">' + trendTxt + '</span>' +
        (r.sig ? '<span class="trend ' + (r.sig === 'long' ? 'up-b' : 'dn-b') + '" style="margin-left:2px">' +
          (r.sig === 'long' ? 'L' : 'S') + '</span>' : '') + '</div>' +
      '<div class="sr ' + rsiCls + '">' + (r.rsi === null ? '—' : r.rsi.toFixed(1)) + '</div>' +
      '<div class="sv">' + r.vol.toFixed(1) + '×</div>' +
      '<div class="sc"><i class="sc-heat" style="width:' + scoreAbs.toFixed(0) + '%;background:' + color + '"></i>' +
        '<span class="score-txt" style="color:' + color + '">' + U.fmtSigned(r.score, 1) + '</span></div>' +
      '</div>';
  }

  function bindScan() {
    U.on($('#scanList'), 'click', function (e) {
      const row = e.target.closest('.srow');
      if (row) App.selectSymbol(row.dataset.sym);
    });
    U.$$('#scanSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        scanTF = b.dataset.scan;
        U.$$('#scanSeg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        UI.renderScan();
      });
    });
    U.on($('#scanRefresh'), 'click', function () {
      this.classList.add('on');
      const btn = this;
      UI.renderScan();
      setTimeout(function () { btn.classList.remove('on'); }, 600);
    });
  }

  UI.startScanLoop = function () {
    clearInterval(scanTimer);
    scanTimer = setInterval(function () {
      if (document.hidden) return;
      if (!App || App.panel !== 'watch' || watchMode !== 'scan') return;
      UI.renderScan();
    }, 30000);
  };

  /* ================= orderbook ================= */
  UI.renderBook = function (sym, data) {
    if (!data || !App) return;
    if (App.pane().sym !== sym) return;
    book = { sym: sym, data: data };
    const asks = (data.asks || []).slice(0, 20);
    const bids = (data.bids || []).slice(0, 20);
    const maxSize = Math.max.apply(null, asks.concat(bids).map(function (r) { return r.s; }).concat([1]));
    const sumOf = function (arr) { return arr.reduce(function (a, r) { return a + (r.s || 0); }, 0); };
    const totalA = sumOf(asks), totalB = sumOf(bids);
    let cumA = 0, cumB = 0;
    const asksHtml = asks.slice().reverse().map(function (r) {
      cumA += r.s;
      return '<div class="ob-row ask"><span>' + U.fmtPrice(r.p) + '</span><span>' + U.fmtCompact(r.s) +
        '</span><span class="ob-sum">' + U.fmtCompact(cumA) + '</span>' +
        '<i class="ob-bar" style="width:' + (r.s / maxSize) * 100 + '%"></i></div>';
    }).join('');
    const bidsHtml = bids.map(function (r) {
      cumB += r.s;
      return '<div class="ob-row bid"><span>' + U.fmtPrice(r.p) + '</span><span>' + U.fmtCompact(r.s) +
        '</span><span class="ob-sum">' + U.fmtCompact(cumB) + '</span>' +
        '<i class="ob-bar" style="width:' + (r.s / maxSize) * 100 + '%"></i></div>';
    }).join('');
    $('#obAsks').innerHTML = asksHtml;
    $('#obBids').innerHTML = bidsHtml;
    const mid = asks.length && bids.length ? (asks[0].p + bids[0].p) / 2 : (asks[0] || bids[0] || {}).p;
    if (mid) $('#obMid').textContent = U.fmtPrice(mid);
    if (asks.length && bids.length) {
      const spread = asks[0].p - bids[0].p;
      $('#obSpread').textContent = spread >= 0
        ? 'spread ' + U.fmtPrice(spread) + ' (' + ((spread / mid) * 100).toFixed(3) + '%)'
        : '재정렬 중…';
      const now = Date.now();
      if ((spread < 0 || asks.length < 12 || bids.length < 12) && now - (UI._lastReseed || 0) > 2500) {
        UI._lastReseed = now;
        if (ZT.Feed.reseedBook) ZT.Feed.reseedBook();
      }
    }
    const tot = totalA + totalB || 1;
    $('#obAskBar').style.width = (totalA / tot) * 100 + '%';
    $('#obBidBar').style.width = (totalB / tot) * 100 + '%';
  };

  UI.renderTrades = function (sym, rows, replace) {
    if (!App || App.pane().sym !== sym) return;
    if (replace) trades = rows.slice(0, 30);
    else trades = rows.concat(trades).slice(0, 30);
    $('#tradeList').innerHTML = trades.map(function (t) {
      return '<div class="tr-row"><span class="' + (t.side === 'buy' ? 'up' : 'down') + '">' + U.fmtPrice(t.p) +
        '</span><span>' + U.fmtCompact(t.s) + '</span><span>' + U.fmtTimeShort(t.ts) + '</span></div>';
    }).join('');
  };

  function bindBook() {
    U.$$('#bookSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        const isBook = b.dataset.book === 'book';
        U.$$('#bookSeg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        const ob = $('#obWrap'), tw = $('#tradesWrap');
        if (ob) ob.hidden = !isBook;
        if (tw) tw.hidden = isBook;
      });
    });
  }

  /* ==================================================================
     ALERTS
     ================================================================== */
  function alerts() { return ZT.store.get('alerts', []); }
  function saveAlerts(a) { ZT.store.set('alerts', a); UI.updateAlertBadge(); }
  function hist() { return ZT.store.get('alertHist', []); }
  function saveHist(h) { ZT.store.set('alertHist', h.slice(0, 40)); }
  function tgCfg() { return ZT.store.get('tg', { token: '', chat: '' }); }

  function activeAlerts() {
    return alerts().filter(function (a) { return !a.paused; });
  }

  function condLabel(a) {
    if (a.type === 'price') return (a.op === 'above' ? '≥ ' : '≤ ') + U.fmtPrice(a.value);
    if (a.type === 'rsi') return 'RSI ' + (a.op === 'above' ? '≥ ' : '≤ ') + a.value;
    return (a.side === 'long' ? 'LONG' : 'SHORT') + ' 시그널';
  }

  function typeTag(a) {
    if (a.type === 'price') return '<span class="ai-tag">가격</span>';
    if (a.type === 'rsi') return '<span class="ai-tag">RSI</span>';
    return '<span class="ai-tag ' + (a.side === 'long' ? 'long' : 'short') + '">시그널</span>';
  }

  UI.updateAlertBadge = function () {
    const n = activeAlerts().length;
    ['#navAlertBadge', '#tbAlertBadge'].forEach(function (sel) {
      const b = $(sel);
      if (b) {
        b.textContent = n;
        b.hidden = n === 0;
      }
    });
    const c = $('#alCount');
    if (c) c.textContent = n + (alerts().length - n ? ' / ' + alerts().length : '');
  };

  UI.renderAlerts = function () {
    const list = $('#alertList');
    if (!list) return;
    const arr = alerts();
    if (!arr.length) {
      list.innerHTML = '<div class="empty-note">등록된 알림이 없습니다.<br>가격·RSI·시그널 조건을 추가하면<br>알림음·토스트·브라우저 알림으로 알려드립니다.</div>';
    } else {
      list.innerHTML = arr.slice().reverse().map(function (a) {
        return '<div class="alert-item' + (a.paused ? ' paused' : '') + '">' +
          '<div class="ai-main"><b>' + U.esc(a.sym) + ' ' + typeTag(a) + '</b>' +
          '<em>' + condLabel(a) + ' · ' + (a.paused ? '일시정지'
            : '대기 중 · ' + (U.ago(a.created) === 'now' ? '방금 등록' : U.ago(a.created) + ' 전 등록')) + '</em></div>' +
          '<button class="ai-btn' + (a.paused ? ' on' : '') + '" data-pause="' + a.id + '" title="' +
            (a.paused ? '다시 켜기' : '일시정지') + '">' + (a.paused ? '▶' : '⏸') + '</button>' +
          '<button class="ai-btn" data-del="' + a.id + '" title="삭제">✕</button></div>';
      }).join('');
    }
    UI.updateAlertBadge();
    UI.renderAlertHist();
  };

  UI.renderAlertHist = function () {
    const list = $('#alertHist');
    if (!list) return;
    const h = hist();
    if (!h.length) {
      list.innerHTML = '<div class="empty-note">아직 울린 알림이 없습니다.</div>';
      return;
    }
    list.innerHTML = h.map(function (x) {
      return '<div class="alert-item hist">' +
        '<div class="ai-main"><b>' + U.esc(x.sym) + ' ' + (x.type === 'signal'
          ? '<span class="ai-tag ' + (x.side === 'long' ? 'long' : 'short') + '">시그널</span>'
          : '<span class="ai-tag">' + (x.type === 'rsi' ? 'RSI' : '가격') + '</span>') + '</b>' +
        '<em>' + U.esc(x.detail) + ' · ' + (U.ago(x.at) === 'now' ? '방금' : U.ago(x.at) + ' 전') + '</em></div>' +
        '<button class="ai-btn" data-hdel="' + x.id + '" title="내역 삭제">✕</button></div>';
    }).join('');
  };

  /* ---------- alerts: audio / notification / telegram ---------- */
  function alertSound() {
    if (ZT.state.sound === false) return;
    U.beep(940, 0.16, 0.06);
    setTimeout(function () { U.beep(1320, 0.22, 0.05); }, 170);
  }

  function browserNotify(title, body, tag) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(title, { body: body, tag: tag, silent: false });
      }
    } catch (e) { /* ignore */ }
  }

  function telegramSend(text) {
    const cfg = tgCfg();
    if (!cfg || !cfg.token || !cfg.chat) return Promise.resolve(false);
    const url = 'https://api.telegram.org/bot' + encodeURIComponent(cfg.token).replace(/%3A/g, ':') + '/sendMessage';
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.chat, text: text, disable_web_page_preview: true })
    }).then(function (r) { return r.json(); })
      .then(function (j) { return !!(j && j.ok); })
      .catch(function () { return false; });
  }
  UI.telegramSend = telegramSend;

  function fire(a, detail) {
    const arr = alerts().filter(function (x) { return x.id !== a.id; });
    saveAlerts(arr);
    const h = hist();
    h.unshift({ id: a.id, sym: a.sym, type: a.type, side: a.side, detail: detail, at: Date.now() });
    saveHist(h);
    UI.renderAlerts();

    alertSound();
    U.toast('🔔 ' + a.sym + ' 알림', detail, 'fired', 8000);
    browserNotify('ChartFlow · ' + a.sym, detail, a.id);
    telegramSend('🔔 ChartFlow 알림\n' + a.sym + ' · ' + detail + '\n' + U.fmtClock(new Date()));
  }

  /* ---------- alerts: evaluation ---------- */
  function refreshRsi(sym) {
    const c = rsiCache[sym];
    if (c && Date.now() - c.at < 30000) return;
    if (c && c.busy) return;
    rsiCache[sym] = { at: c ? c.at : 0, busy: true, value: c ? c.value : null };
    ZT.Feed.candles(sym, '5m', 120).then(function (rows) {
      const r = ZT.Ind.rsi(rows.map(function (x) { return x.close; }), 14);
      rsiCache[sym] = { at: Date.now(), value: r[r.length - 1] };
    }).catch(function () {
      rsiCache[sym] = { at: Date.now() - 20000, value: c ? c.value : null };
    });
  }

  function refreshSignals(sym) {
    const c = sigCache[sym];
    if (c && Date.now() - c.at < 25000) return;
    if (c && c.busy) return;
    sigCache[sym] = { at: c ? c.at : 0, busy: true, signals: c ? c.signals : [] };
    ZT.Feed.candles(sym, '5m', 200).then(function (rows) {
      const aio = ZT.Ind.allInOne(rows, {});
      sigCache[sym] = {
        at: Date.now(), signals: ZT.Ind.signals(rows, {}),
        aioSignals: aio.signals || [], len: rows.length
      };
    }).catch(function () {
      sigCache[sym] = {
        at: Date.now() - 20000, signals: c ? c.signals : [],
        aioSignals: c ? (c.aioSignals || []) : [], len: c ? c.len : 0
      };
    });
  }

  UI.checkAlerts = function () {
    if (!App) return;
    const arr = alerts();
    if (!arr.length) return;
    let dirty = false;

    arr.forEach(function (a) {
      if (a.paused) return;
      if (a.type === 'price') {
        const t = ZT.Feed.tickers[a.sym];
        if (!t || !isFinite(t.last)) return;
        if (a.op === 'above' && t.last >= a.value) {
          fire(a, '가격 ' + U.fmtPrice(t.last) + ' 도달 (' + condLabel(a) + ')');
        } else if (a.op === 'below' && t.last <= a.value) {
          fire(a, '가격 ' + U.fmtPrice(t.last) + ' 도달 (' + condLabel(a) + ')');
        }
      } else if (a.type === 'rsi') {
        refreshRsi(a.sym);
        const v = rsiCache[a.sym] && rsiCache[a.sym].value;
        if (v === null || v === undefined) return;
        if (a.op === 'above' && v >= a.value) fire(a, 'RSI ' + v.toFixed(1) + ' (' + condLabel(a) + ')');
        else if (a.op === 'below' && v <= a.value) fire(a, 'RSI ' + v.toFixed(1) + ' (' + condLabel(a) + ')');
      } else if (a.type === 'signal') {
        refreshSignals(a.sym);
        const c = sigCache[a.sym];
        if (!c || !c.signals) return;
        const last = c.signals.length ? c.signals[c.signals.length - 1] : null;
        const latest = last ? last.time : 0;
        if (a.baseline === undefined || a.baseline === null) {
          a.baseline = latest;
          dirty = true;
          return;
        }
        if (last && last.time > a.baseline && last.side === a.side) {
          a.baseline = latest;
          dirty = true;
          fire(a, (a.side === 'long' ? 'LONG' : 'SHORT') + ' 시그널 발생 · ' + U.fmtPrice(last.price));
          return;
        }
        /* 통합지표(BEST·MAIN·SUB) — closed-bar confirmed signals also watched */
        const aioSig = c.aioSignals && c.aioSignals.length ? c.aioSignals[c.aioSignals.length - 1] : null;
        const aioLatest = aioSig ? aioSig.time : 0;
        if (a.baselineAio === undefined || a.baselineAio === null) {
          a.baselineAio = aioLatest;
          dirty = true;
          return;
        }
        if (aioSig && aioSig.time > a.baselineAio && (aioSig.side === 'buy' ? 'long' : 'short') === a.side) {
          a.baselineAio = aioLatest;
          dirty = true;
          fire(a, '통합지표 ' + aioSig.kind + (aioSig.side === 'buy' ? ' BUY' : ' SELL') + ' · ' + U.fmtPrice(aioSig.price));
        }
      }
    });

    if (dirty) saveAlerts(alerts());
  };

  /* ---------- alerts: compose ---------- */
  function currentAlertSym() {
    const t = ($('#afSym').textContent || '').trim();
    return t || (App.pane() ? App.pane().sym : 'BTC');
  }

  function setAlertType(type) {
    alType = type;
    U.$$('#alTypeSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.altype === type); });
    $('#alPriceBox').hidden = type !== 'price';
    $('#alRsiBox').hidden = type !== 'rsi';
    $('#alSigBox').hidden = type !== 'signal';
  }

  function setSide(side) {
    alSide = side;
    U.$$('#quickSig button').forEach(function (b) { b.classList.toggle('on', b.dataset.side === side); });
  }

  function fillPrice(pct) {
    const t = ZT.Feed.tickers[currentAlertSym()];
    if (!t || !isFinite(t.last)) { U.toast('가격 없음', '시세를 기다린 뒤 다시 시도하세요.', 'err'); return; }
    const v = pct === 0 ? t.last : t.last * (1 + pct / 100);
    const prec = ZT.precisionFor(t.last);
    $('#afValue').value = Number(v.toFixed(prec));
    $('#afOp').value = pct > 0 ? 'above' : pct < 0 ? 'below' : 'above';
  }

  function addAlert() {
    const sym = currentAlertSym();
    const t = ZT.Feed.tickers[sym];
    const a = {
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      sym: sym,
      type: alType,
      created: Date.now(),
      paused: false
    };
    if (alType === 'price') {
      const v = parseFloat($('#afValue').value);
      if (!isFinite(v) || v <= 0) { U.toast('알림 등록 실패', '목표가를 입력하세요.', 'err'); return; }
      a.op = $('#afOp').value;
      if (t && isFinite(t.last)) {
        if ((a.op === 'above' && t.last >= v) || (a.op === 'below' && t.last <= v)) {
          U.toast('이미 조건 충족', '현재가 ' + U.fmtPrice(t.last) + ' 기준으로 이미 ' +
            (a.op === 'above' ? '위' : '아래') + '입니다. 다른 목표가를 넣어주세요.', 'err', 6000);
          return;
        }
      }
      a.value = v;
    } else if (alType === 'rsi') {
      const v = parseFloat($('#afRsiVal').value);
      if (!isFinite(v) || v < 1 || v > 99) { U.toast('알림 등록 실패', 'RSI 값을 1~99로 입력하세요.', 'err'); return; }
      a.op = $('#afRsiOp').value;
      a.value = v;
      const cached = rsiCache[sym] && rsiCache[sym].value;
      if (cached !== null && cached !== undefined &&
        ((a.op === 'above' && cached >= v) || (a.op === 'below' && cached <= v))) {
        U.toast('이미 조건 충족', '현재 RSI ' + cached.toFixed(1) + ' — 기준을 바꿔보세요.', 'err', 6000);
        return;
      }
    } else {
      a.side = alSide;
      const c = sigCache[sym];
      a.baseline = c && c.signals && c.signals.length ? c.signals[c.signals.length - 1].time : null;
      a.baselineAio = c && c.aioSignals && c.aioSignals.length ? c.aioSignals[c.aioSignals.length - 1].time : null;
      refreshSignals(sym);
    }
    const arr = alerts();
    arr.push(a);
    saveAlerts(arr);
    UI.renderAlerts();
    U.toast('알림 등록', sym + ' · ' + (alType === 'price' ? (a.op === 'above' ? '≥ ' : '≤ ') + U.fmtPrice(a.value)
      : alType === 'rsi' ? 'RSI ' + (a.op === 'above' ? '≥ ' : '≤ ') + a.value
        : (a.side === 'long' ? 'LONG' : 'SHORT') + ' 시그널'), '', 2200);
    U.beep(760, 0.08, 0.03);
  }

  function syncSoundUI() {
    const on = ZT.state.sound !== false;
    U.$$('#setSound, #alSound').forEach(function (el) { el.classList.toggle('on', on); });
  }
  UI.syncSoundUI = syncSoundUI;

  function toggleSound() {
    ZT.state.sound = ZT.state.sound === false;
    ZT.store.set('sound', ZT.state.sound);
    syncSoundUI();
    if (ZT.state.sound) U.beep(880, 0.12, 0.04);
  }

  function bindAlerts() {
    U.$$('#alTypeSeg button').forEach(function (b) {
      b.addEventListener('click', function () { setAlertType(b.dataset.altype); });
    });
    U.on($('#afSym'), 'click', function () { UI.openSym(currentAlertSym(), 'alert'); });
    U.on($('#quickPrice'), 'click', function (e) {
      const b = e.target.closest('[data-quick]');
      if (!b) return;
      fillPrice(b.dataset.quick === 'cur' ? 0 : parseFloat(b.dataset.quick));
    });
    U.on($('#quickRsi'), 'click', function (e) {
      const b = e.target.closest('[data-rsi]');
      if (!b) return;
      $('#afRsiVal').value = b.dataset.rsi;
      $('#afRsiOp').value = parseFloat(b.dataset.rsi) >= 50 ? 'above' : 'below';
    });
    U.on($('#quickSig'), 'click', function (e) {
      const b = e.target.closest('[data-side]');
      if (!b) return;
      setSide(b.dataset.side);
    });
    U.on($('#alAdd'), 'click', addAlert);
    U.on($('#alertList'), 'click', function (e) {
      const del = e.target.closest('[data-del]');
      if (del) {
        saveAlerts(alerts().filter(function (x) { return x.id !== del.dataset.del; }));
        UI.renderAlerts();
        return;
      }
      const p = e.target.closest('[data-pause]');
      if (p) {
        const arr = alerts();
        const a = arr.filter(function (x) { return x.id === p.dataset.pause; })[0];
        if (a) { a.paused = !a.paused; saveAlerts(arr); UI.renderAlerts(); }
      }
    });
    U.on($('#alertHist'), 'click', function (e) {
      const del = e.target.closest('[data-hdel]');
      if (!del) return;
      saveHist(hist().filter(function (x) { return x.id !== del.dataset.hdel; }));
      UI.renderAlertHist();
    });
    U.on($('#alClearHist'), 'click', function () {
      saveHist([]);
      UI.renderAlertHist();
      U.toast('내역 삭제', '최근 울린 알림 내역을 비웠습니다.');
    });

    /* telegram */
    const cfg = tgCfg();
    if ($('#tgToken')) $('#tgToken').value = cfg.token || '';
    if ($('#tgChat')) $('#tgChat').value = cfg.chat || '';
    function tgState() {
      const c = tgCfg();
      const on = !!(c.token && c.chat);
      const el = $('#alTgState');
      if (el) el.textContent = on ? '연동됨' : '미연동';
      return on;
    }
    tgState();
    U.on($('#tgSave'), 'click', function () {
      const token = $('#tgToken').value.trim();
      const chat = $('#tgChat').value.trim();
      if (!token || !chat) { U.toast('저장 실패', 'Bot Token과 Chat ID를 모두 입력하세요.', 'err'); return; }
      if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) {
        U.toast('형식 확인', 'Bot Token은 123456789:AA… 형태입니다.', 'err');
        return;
      }
      ZT.store.set('tg', { token: token, chat: chat });
      tgState();
      U.toast('텔레그램 저장', '이 브라우저에만 저장했습니다. 테스트 전송으로 확인하세요.');
    });
    U.on($('#tgClear'), 'click', function () {
      ZT.store.del('tg');
      if ($('#tgToken')) $('#tgToken').value = '';
      if ($('#tgChat')) $('#tgChat').value = '';
      tgState();
      U.toast('텔레그램 해제', '저장된 토큰을 지웠습니다.');
    });
    U.on($('#tgTest'), 'click', function () {
      if (!(tgCfg().token && tgCfg().chat)) { U.toast('연동 필요', '먼저 저장을 눌러 토큰과 Chat ID를 저장하세요.', 'err'); return; }
      U.toast('테스트 전송', '텔레그램으로 보내는 중…');
      telegramSend('🔔 ChartFlow 테스트 알림\n연동이 정상입니다.').then(function (ok) {
        U.toast(ok ? '전송 성공' : '전송 실패',
          ok ? '텔레그램으로 테스트 메시지를 보냈습니다.' : '토큰·Chat ID 또는 네트워크를 확인하세요.', ok ? '' : 'err');
      });
    });

    const askNotif = function () {
      if (!('Notification' in window)) { U.toast('알림 미지원', '이 브라우저는 알림을 지원하지 않습니다.', 'err'); return; }
      Notification.requestPermission().then(function (p) {
        UI.setNotifState(p);
        U.toast('브라우저 알림', p === 'granted' ? '알림이 허용되었습니다.' : '허용되지 않았습니다. 알림음과 토스트만 표시됩니다.');
      });
    };
    U.on($('#alNotif2'), 'click', askNotif);
    U.on($('#setNotif'), 'click', askNotif);
    U.$$('#setSound, #alSound').forEach(function (el) {
      el.addEventListener('click', toggleSound);
    });
    UI.setNotifState('Notification' in window ? Notification.permission : 'unsupported');
    syncSoundUI();
  }

  UI.setNotifState = function (p) {
    const st = $('#notifState');
    if (!st) return;
    st.textContent = p === 'granted' ? '알림 허용' : p === 'denied' ? '알림 차단'
      : p === 'unsupported' ? '알림 미지원' : '권한 필요';
  };

  UI.setAlertSymbol = function (sym) {
    const b = $('#afSym');
    if (b) b.textContent = sym;
    const v = $('#afValue');
    const t = ZT.Feed.tickers[sym];
    if (v && t && t.last) v.placeholder = '현재 ' + U.fmtPrice(t.last);
  };

  function closeModal(id) {
    const m = $('#' + id);
    if (!m) return;
    const wasOpen = !m.hidden;
    m.hidden = true;
    if (wasOpen && App && App.onModalClosed) App.onModalClosed(id);
  }

  /* ==================================================================
     SIGNAL CARD · 포지션 사이징 · 신호 알림 내역 (v2.2)
     ================================================================== */
  let sigBannerTimer = null;
  let lastSigPaint = 0;

  function sigTimeTxt(sec) {
    const d = new Date(sec * 1000);
    return U.pad2(d.getMonth() + 1) + '-' + U.pad2(d.getDate()) + ' ' + U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes());
  }
  function dirCls(d) { return !d ? 'wait' : d.mixed ? 'mixed' : (d.dir === 1 ? 'buy' : 'sell'); }
  function dirTxt(d) { return !d ? '방향 대기' : (d.dir === 1 ? '매수 쪽' : '매도 쪽') + (d.mixed ? '(혼조)' : ''); }
  function kindsTxt(st) {
    return ZT.Signal.KINDS.filter(function (k) { return st.kinds[k]; }).join('· ') || 'BEST';
  }

  function statusOf(r, st) {
    const pre = ZT.Signal.preset(r ? r.preset : st.preset);
    if (!r) return { cls: 'wait', badge: '불러오는 중…', desc: pre.entryTF + ' 캔들과 ' + pre.dirTF + ' 방향을 불러오는 중입니다.' };
    if (!r.dir) return { cls: 'wait', badge: pre.dirTF + ' 방향 대기', desc: pre.dirTF + ' 봉 데이터를 기다리는 중입니다.' };
    const pl = r.primary;
    if (!pl) {
      return {
        cls: 'wait', badge: '신호 없음 — 대기',
        desc: pre.entryTF + ' 마지막 닫힌 봉에 ' + kindsTxt(st) + ' 신호가 없습니다. 신호가 뜨면 봉 마감 확정으로 알립니다.'
      };
    }
    const sideTxt = pl.side === 'buy' ? '롱(BUY)' : '숏(SELL)';
    const sideKo = pl.side === 'buy' ? '롱' : '숏';
    const bothTxt = st.bothSides === false ? ' · 롱 전용 모드 ⚠' : ' · 양방향(롱·숏) ON';
    const when = sigTimeTxt(pl.sig.time) + ' 마감';
    if (r.status === 'ENTER') {
      return {
        cls: pl.side === 'buy' ? 'buy' : 'sell',
        badge: pre.entryTF + ' ' + r.primaryKind + ' ' + sideTxt + ' 확정',
        desc: when + ' · ' + pre.dirTF + ' ' + dirTxt(r.dir) + ' 방향 일치 — ' + sideKo + ' · 다음 ' + pre.entryTF + ' 봉 시가 기준 진입' + bothTxt
      };
    }
    if (r.status === 'MIXED') {
      return {
        cls: 'mixed', badge: pre.entryTF + ' ' + r.primaryKind + ' ' + sideTxt + ' · 혼조 관망',
        desc: when + ' · 최근 ' + pre.dirTF + ' 방향봉 3개가 모두 같은 방향이 아니라(혼조) — 혼조 금지로 진입하지 않습니다.'
      };
    }
    if (r.status === 'OPPOSITE') {
      return {
        cls: 'wait', badge: pre.entryTF + ' ' + r.primaryKind + ' ' + sideTxt + ' · 방향 불일치',
        desc: when + ' · ' + pre.dirTF + ' 방향(' + dirTxt(r.dir) + ')과 반대라 진입하지 않습니다.'
      };
    }
    return {
      cls: 'wait', badge: pre.entryTF + ' ' + r.primaryKind + ' ' + sideTxt + ' (지난 신호)',
      desc: when + ' 확정 · 새 ' + pre.entryTF + ' 봉 마감 신호를 기다립니다.'
    };
  }

  function planCell(label, sub, val, sub2) {
    return '<div class="sg-cell"><em>' + label + '<i>' + sub + '</i></em><b>' + val + '</b>' +
      (sub2 ? '<span class="sg-sub">' + sub2 + '</span>' : '') + '</div>';
  }

  function cardHtml(sym, r, st) {
    const meta = ZT.SYMBOLS[sym] || { name: sym, color: '#8b94a6', glyph: sym[0] };
    const t = ZT.Feed.tickers[sym] || {};
    const pre = ZT.Signal.preset(r ? r.preset : st.preset);
    const price = isFinite(t.last) ? t.last : (r && isFinite(r.price) ? r.price : null);
    const chg = isFinite(t.chg) ? t.chg : (r && isFinite(r.chg) ? r.chg : null);
    const prec = ZT.precisionFor(price || 100);
    const fp = function (v) { return v === null || v === undefined || !isFinite(v) ? '—' : U.fmtPrice(v, prec); };
    const stt = statusOf(r, st);
    const badges = [];
    if (r) {
      if (r.dir) badges.push('<span class="sig-dir ' + dirCls(r.dir) + '">' + r.dirTF + ' ' + dirTxt(r.dir) + '</span>');
      else badges.push('<span class="sig-dir wait">' + r.dirTF + ' 방향 대기</span>');
      if (r.dirEntry) badges.push('<span class="sig-dir ' + dirCls(r.dirEntry) + '">' + r.entryTF + ' ' + dirTxt(r.dirEntry) + '</span>');
    }
    badges.push('<span class="sig-status ' + stt.cls + '">' + U.esc(stt.badge) + '</span>');
    /* v2.4.0 확정 기본값 배지 — 양방향(롱·숏) 기본 ON · 원본 강도 필터 기본 OFF(선택) */
    if (st.bothSides === false) badges.push('<span class="sig-mode off">롱 전용 ⚠</span>');
    else badges.push('<span class="sig-mode">양방향 롱·숏</span>');
    if (st.origStrength) {
      if (pre.entryTF === '1D') badges.push('<span class="sig-mode warn">원본강도 ON</span>');
      else badges.push('<span class="sig-mode off">원본강도 비활성(1D 전용)</span>');
    }
    /* 데이터 소스 배지 — 지금 실제로 계산에 사용한 소스 (OKX 선물 / Binance 현물 공개데이터 / Gate.io 선물) */
    const src = (r && r.source) ? r.source : null;
    if (src) {
      badges.push('<span class="sig-src' + (src.stale ? ' stale' : '') + '" data-src="' + U.esc(src.key || '') + '">' +
        U.esc(src.label || src.key || '') + (src.stale ? ' · 캐시' : '') + '</span>');
    } else {
      const fallbackLabel = (ZT.Feed && ZT.Feed.sourceMode && ZT.Feed.sourceMode() === 'binance') ? 'Binance 현물 공개데이터' : 'OKX 선물';
      badges.push('<span class="sig-src" data-src="">' + fallbackLabel + '</span>');
    }
    const srcNote = src ? (
      '기준 ' + sigTimeTxt(Math.floor((src.asOf || 0) / 1000)) + ' 봉 마감' +
      (src.fetchedAt ? ' · 조회 ' + U.fmtClock(new Date(src.fetchedAt)) : '') +
      (src.recalcAt ? ' · ↻ 재계산 ' + U.fmtClock(new Date(src.recalcAt)) : '') +
      (src.stale ? ' · 조회 실패 — 이전 캐시 사용' : '')
    ) : '';
    /* 진입·손절·정리·수량은 방금 마감된 봉에서 확정된 신호(fresh)일 때만 보여준다.
       지난 신호의 값을 지금 진입가처럼 보여주면 직접 매매에 오해를 줄 수 있다. */
    const pl = (r && r.primary && r.primary.fresh) ? r.primary : null;
    const slFactor = st.sleeveMode === 'single' ? 1 : 0.5;
    const riskPair = '슬리브 ' + ZT.Signal.pctNum(st.riskPct) + ' · 전체 ' + ZT.Signal.pctNum(st.riskPct * slFactor);
    let cells;
    let orderHtml = '';
    if (pl) {
      const buy = pl.side === 'buy';
      const sideKo = buy ? '롱(BUY)' : '숏(SELL)';
      const exitTxt = pl.exit === null || pl.exit === undefined ? '—' : fp(pl.exit);
      const exitSub = buy ? pre.entryTF + ' 종가 &lt; 중앙선·트레일' : pre.entryTF + ' 종가 &gt; 중앙선·트레일';
      const sz = pl.sizing;
      const qtyTxt = sz ? ZT.Signal.fmtQty(sz.qty) + ' ' + sym : '—';
      const qtySub = sz
        ? '손실 ' + ZT.Signal.money(sz.lossLimit) + ' · 명목 ' + U.fmtPrice(sz.notional, 2)
        : 'ATR(14)×2 손절이 있는 BEST 신호에서 계산';
      const capTxt = sz ? sz.sleeveCapital : st.capital * slFactor;
      const atrTxt = (pl.atr !== null && pl.atr !== undefined && isFinite(pl.atr)) ? 'ATR ' + fp(pl.atr) + ' × 2' : '';
      cells =
        planCell('진입 기준가', '다음 ' + pre.entryTF + ' 봉 시가', fp(pl.entry), sideKo) +
        planCell('손절', 'ATR(14)×2', fp(pl.stop), atrTxt) +
        planCell('정리 기준가', exitSub, exitTxt, '') +
        planCell('수량', riskPair + ' · 자본 ' + U.fmtPrice(capTxt, 0) + ' USDT', qtyTxt, qtySub);
      /* 한 줄 주문 요약 — 방향(롱/숏) · 진입가 · 손절가(ATR×2) · 수량 · 슬리브/전체 리스크% */
      orderHtml = '<div class="sig-order"><b>' + sideKo + '</b> 진입 ' + fp(pl.entry) + ' · 손절 ' + fp(pl.stop) +
        '(ATR×2) · 수량 ' + (sz ? ZT.Signal.fmtQty(sz.qty) + ' ' + sym : '—') +
        (sz ? ' · 슬리브 ' + ZT.Signal.pctNum(sz.riskPct) + ' / 전체 ' + ZT.Signal.pctNum(sz.totalRiskPct) : '') + '</div>';
    } else {
      cells =
        planCell('진입 기준가', '다음 ' + pre.entryTF + ' 봉 시가', '—', '') +
        planCell('손절', 'ATR(14)×2', '—', '') +
        planCell('정리 기준가', pre.entryTF + ' 종가 vs 중앙선', '—', '') +
        planCell('수량', riskPair, '—', '');
    }
    return '<div class="sig-head">' +
      '<span class="sig-ico" style="background:' + ZT.hexA(meta.color, .18) + ';color:' + meta.color + '">' + U.esc(meta.glyph) + '</span>' +
      '<div class="sig-id"><b>' + sym + 'USDT</b><em>' + U.esc(meta.name) + ' · ' + pre.short + '</em></div>' +
      '<div class="sig-px"><b>' + fp(price) + '</b><span class="' + (chg > 0 ? 'up' : chg < 0 ? 'down' : '') + '">' + (isFinite(chg) ? U.fmtPct(chg) : '—') + '</span></div>' +
      '</div>' +
      '<div class="sig-badges">' + badges.join('') + '</div>' +
      (srcNote ? '<div class="sig-srcnote" id="sigSrcNote">' + U.esc(srcNote) + '</div>' : '') +
      '<div class="sig-desc">' + U.esc(stt.desc) + '</div>' +
      orderHtml +
      '<div class="sig-grid">' + cells + '</div>';
  }

  function watchCardHtml(sym, r, st, active) {
    const meta = ZT.SYMBOLS[sym] || { name: sym, color: '#8b94a6', glyph: sym[0] };
    const t = ZT.Feed.tickers[sym] || {};
    const price = isFinite(t.last) ? t.last : (r && isFinite(r.price) ? r.price : null);
    const chg = isFinite(t.chg) ? t.chg : (r && isFinite(r.chg) ? r.chg : null);
    const stt = statusOf(r, st);
    const pl = (r && r.primary && r.primary.fresh) ? r.primary : null;
    let line = '신호 대기';
    if (pl) {
      const prec = ZT.precisionFor(pl.entry || price || 100);
      const fp = function (v) { return v === null || v === undefined || !isFinite(v) ? '—' : U.fmtPrice(v, prec); };
      line = (pl.side === 'buy' ? '롱' : '숏') + ' 진입 ' + fp(pl.entry) + ' · 손절 ' + fp(pl.stop) + ' · 정리 ' +
        (pl.side === 'buy' ? '&lt; ' : '&gt; ') + fp(pl.exit) + ' · 수량 ' +
        (pl.sizing ? ZT.Signal.fmtQty(pl.sizing.qty) + ' ' + sym : '—') +
        (pl.sizing ? ' · 전체 ' + ZT.Signal.pctNum(pl.sizing.totalRiskPct) : '');
    }
    return '<button type="button" class="sig-wcard' + (active ? ' on' : '') + '" data-sym="' + sym + '">' +
      '<div class="sw-top">' +
        '<span class="ws-ico" style="background:' + ZT.hexA(meta.color, .16) + ';color:' + meta.color + '">' + U.esc(meta.glyph) + '</span>' +
        '<b>' + sym + '</b>' +
        (r && r.dir ? '<span class="sig-mini ' + dirCls(r.dir) + '">' + r.dirTF + ' ' + dirTxt(r.dir) + '</span>' : '') +
        '<span class="sig-mini ' + stt.cls + '">' + U.esc(stt.badge) + '</span>' +
        '<span class="sw-px">' + (price !== null && isFinite(price) ? U.fmtPrice(price, ZT.precisionFor(price)) : '—') +
        ' <em class="' + (chg > 0 ? 'up' : chg < 0 ? 'down' : '') + '">' + (isFinite(chg) ? U.fmtPct(chg) : '') + '</em></span>' +
      '</div>' +
      '<div class="sw-line">' + line + '</div></button>';
  }

  function renderQuickControls() {
    if (!App) return;
    const st = ZT.Signal.settings();
    const p = App.pane();
    const sym = p ? p.sym : 'BTC';
    const tf = p ? p.tf : '';
    const fav = $('#sqFav');
    if (fav) {
      fav.innerHTML = ZT.Signal.FAVS.map(function (s) {
        const m = ZT.SYMBOLS[s] || { glyph: s[0], color: '#8b94a6' };
        return '<button type="button" class="sq-btn sq-fav' + (s === sym ? ' on' : '') + '" data-fav="' + s + '">' +
          '<i style="color:' + m.color + '">' + U.esc(m.glyph) + '</i>' + s + '</button>';
      }).join('');
    }
    const tfRow = $('#sqTF');
    if (tfRow) {
      tfRow.innerHTML = ['15m', '1h', '4h', '1D', '1W'].map(function (t) {
        return '<button type="button" class="sq-btn' + (t === tf ? ' on' : '') + '" data-stf="' + t + '">' + t + '</button>';
      }).join('');
    }
    const indRow = $('#sqInd');
    if (indRow) {
      const aio = p ? (p.inds || []).filter(function (i) { return i.type === 'aio'; })[0] : null;
      const on = !!(aio && aio.on);
      const pr = (aio && aio.params) || {};
      const items = [
        ['aio', '통합지표', on],
        ['trail', '추적선', !!(on && pr.trail)],
        ['best', 'BEST', !!(on && pr.best)],
        ['main', '메인', !!(on && pr.main)],
        ['sub', '서브', !!(on && pr.sub)]
      ];
      indRow.innerHTML = items.map(function (it) {
        return '<button type="button" class="sq-btn sq-ind-b' + (it[2] ? ' on' : '') + '" data-sind="' + it[0] + '">' + it[1] + '</button>';
      }).join('') +
        '<button type="button" class="sq-btn sq-ind-b' + (st.recentOnly ? ' on' : '') + '" data-sopt="recentOnly">최근 구조만</button>' +
        '<button type="button" class="sq-btn sq-ind-b' + (st.thinLabels !== false ? ' on' : '') + '" data-sopt="thinLabels">라벨 솎기</button>';
    }
  }

  UI.syncSizingUI = function () {
    if (!ZT.Signal) return;
    const st = ZT.Signal.settings();
    const act = document.activeElement;
    const sc = $('#szCapital');
    if (sc && act !== sc) sc.value = st.capital;
    const sr = $('#szRisk');
    if (sr && act !== sr) sr.value = st.riskPct;
    const rv = $('#szRiskVal');
    if (rv) rv.textContent = ZT.Signal.pctNum(st.riskPct);
    const sm = st.sleeveMode === 'single' ? 'single' : '5050';
    U.$$('#szSleeveSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.sleeve === sm); });
    const mt = $('#szModeTag');
    if (mt) mt.textContent = sm === 'single'
      ? '단일 종목 100% · 리스크 ' + ZT.Signal.pctNum(st.riskPct) + ' (전체 기준)'
      : 'BTC+ETH 50/50 · 슬리브 ' + ZT.Signal.pctNum(st.riskPct) + ' / 전체 ' + ZT.Signal.pctNum(st.riskPct * 0.5);
  };

  function renderSizingOut(r) {
    const out = $('#szOut');
    if (!out) return;
    const st = ZT.Signal.settings();
    const pl = (r && r.primary && r.primary.fresh) ? r.primary : null;
    if (!pl) { out.textContent = '신호가 확정되면 진입·손절 거리로 수량을 계산합니다.'; return; }
    if (pl.entry === null || pl.entry === undefined || pl.stop === null || pl.stop === undefined) {
      out.textContent = 'ATR(14)×2 손절이 있는 BEST 신호에서 수량을 계산합니다.';
      return;
    }
    const sz = ZT.Signal.size(pl.entry, pl.stop, st.capital, st.riskPct, st.sleeveMode);
    if (!sz) { out.textContent = '—'; return; }
    const prec = ZT.precisionFor(pl.entry);
    const mdTxt = sz.sleeveMode === 'single' ? '단일 종목 100%' : 'BTC+ETH 50/50';
    out.innerHTML =
      '<div><em>진입가 → 손절가 (ATR14×2)</em><b>' + U.fmtPrice(pl.entry, prec) + ' → ' + U.fmtPrice(pl.stop, prec) + '</b></div>' +
      '<div><em>손절 거리</em><b>' + U.fmtPrice(sz.dist, prec) + ' (' + sz.distPct.toFixed(2) + '%)</b></div>' +
      '<div><em>슬리브 자본 (' + mdTxt + ')</em><b>' + ZT.Signal.money(sz.sleeveCapital) + ' / 전체 ' + ZT.Signal.money(sz.capital) + '</b></div>' +
      '<div><em>손실 한도 (슬리브 ' + ZT.Signal.pctNum(sz.riskPct) + ' → 전체 ' + ZT.Signal.pctNum(sz.totalRiskPct) + ')</em><b>' + ZT.Signal.money(sz.lossLimit) + '</b></div>' +
      '<div><em>수량</em><b>' + ZT.Signal.fmtQty(sz.qty) + ' ' + r.sym + '</b></div>' +
      '<div><em>명목가치</em><b>' + U.fmtPrice(sz.notional, 2) + ' USDT (' + sz.leverage.toFixed(2) + '× 슬리브)</b></div>';
  }

  UI.renderSignalHist = function () {
    const list = $('#sigHistList');
    if (!list) return;
    const h = ZT.Signal.history();
    if (!h.length) {
      list.innerHTML = '<div class="empty-note">아직 울린 신호 알림이 없습니다.<br>봉 마감으로 신호가 확정되면 여기에 쌓입니다.</div>';
      return;
    }
    list.innerHTML = h.map(function (x) {
      const a = U.ago(x.at);
      return '<div class="sig-hist-item ' + (x.side === 'buy' ? 'buy' : 'sell') + '">' +
        '<div class="sh-top"><b>' + U.esc(x.sym) + ' · ' + U.esc(x.entryTF || '') + ' ' + U.esc(x.kind || '') + ' ' + (x.side === 'buy' ? 'BUY' : 'SELL') + '</b>' +
        '<span>' + (x.test ? '<em class="sh-tag">테스트</em>' : '') + (x.quiet ? '<em class="sh-tag">조용한 시간</em>' : '') +
        (a === 'now' ? '방금' : a + ' 전') + '</span></div>' +
        '<div class="sh-line">' + U.esc(x.line || '') + '</div></div>';
    }).join('');
  };

  UI.renderSignalPanel = function () {
    const main = $('#sigCardMain');
    if (!main || !App || !ZT.Signal) return;
    const st = ZT.Signal.settings();
    const pre = ZT.Signal.preset(st.preset);
    const p = App.pane();
    if (!p) return;
    const sym = p.sym;
    const tag = $('#sigPresetTag');
    if (tag) tag.textContent = pre.short + ' · ' + (st.bothSides !== false ? '양방향 롱·숏' : '롱 전용 ⚠') +
      ' · 혼조금지 ' + (st.blockMixed ? 'ON' : 'OFF') +
      ' · 원본강도 ' + (st.origStrength ? (pre.entryTF === '1D' ? 'ON' : '비활성(1D 전용)') : 'OFF') +
      (pre.warn ? ' · ⚠ 선택 옵션' : '');
    const syms = [sym].concat(st.watch.filter(function (s) { return s !== sym; }));
    syms.forEach(function (s) { ZT.Signal.fetch(s, function () { UI.renderSignalPanel(); }); });
    const r = ZT.Signal.peek(sym);
    main.innerHTML = cardHtml(sym, r, st);
    main.dataset.sym = sym;
    main.dataset.status = r ? r.status : 'LOADING';
    main.dataset.ready = r ? '1' : '0';
    const wl = $('#sigWatchList');
    if (wl) {
      wl.innerHTML = st.watch.map(function (s) {
        return watchCardHtml(s, ZT.Signal.peek(s), st, s === sym);
      }).join('');
    }
    const wn = $('#sigWatchN');
    if (wn) wn.textContent = st.watch.length + '종목';
    UI.syncSizingUI();
    renderSizingOut(r);
    renderQuickControls();
    UI.renderSignalHist();
  };

  UI.tickSignalPanel = function () {
    const now = Date.now();
    if (now - lastSigPaint < 1200) return;
    if (App && App.panel !== 'signal') return;
    if (window.innerWidth <= 880) {
      const sb = $('#sidebar');
      if (sb && !sb.classList.contains('mobile-open')) return;
    }
    lastSigPaint = now;
    if (App) UI.renderSignalPanel();
  };

  UI.showSignalBanner = function (rec) {
    const b = $('#sigBanner');
    if (!b) return;
    const buy = rec.side === 'buy';
    b.className = 'sig-banner ' + (buy ? 'buy' : 'sell');
    b.innerHTML = '<button class="sb-x" id="sbnClose" title="닫기">✕</button>' +
      '<div class="sb-title"><b>📡 ' + U.esc(rec.sym) + ' · ' + U.esc(rec.entryTF || '') + ' ' + U.esc(rec.kind || '') + ' ' + (buy ? 'BUY' : 'SELL') + (rec.test ? ' · 테스트' : '') + '</b>' +
      '<span>' + U.esc(rec.dirTF || '') + ' 방향 · ' + (rec.quiet ? '조용한 시간' : '봉 마감 확정') + '</span></div>' +
      '<div class="sb-line">' + U.esc(rec.line || '') + '</div>' +
      '<button class="sb-go" id="sbGo">신호 카드 보기</button>';
    b.hidden = false;
    clearTimeout(sigBannerTimer);
    sigBannerTimer = setTimeout(function () { b.hidden = true; }, 15000);
  };
  UI.hideSignalBanner = function () {
    const b = $('#sigBanner');
    if (b) b.hidden = true;
    clearTimeout(sigBannerTimer);
  };

  function quickToggleAio(layer) {
    if (!App) return;
    const p = App.pane();
    if (!p) return;
    if (layer === 'aio') { App.toggleAio(); return; }
    let aio = p.inds.filter(function (i) { return i.type === 'aio'; })[0];
    if (!aio) { aio = ZT.newInd('aio'); p.inds.push(aio); }
    else if (!aio.on) aio.on = true;
    aio.params[layer] = aio.params[layer] ? 0 : 1;
    App.applyPaneInds();
    U.beep(aio.params[layer] ? 880 : 520, 0.05, 0.02);
  }

  function setCapitalFromInput(inp) {
    const v = parseFloat(inp.value);
    if (!isFinite(v) || v <= 0) {
      U.toast('자본 확인', '0보다 큰 USDT 금액을 입력하세요.', 'err');
      inp.value = ZT.Signal.settings().capital;
      return;
    }
    ZT.Signal.save({ capital: v });
  }
  function setRiskFromInput(inp) {
    const v = parseFloat(inp.value);
    if (!isFinite(v)) return;
    ZT.Signal.save({ riskPct: v });
  }

  function bindSignal() {
    if (!ZT.Signal) return;
    ZT.Signal.onChange(function () {
      UI.syncSettingsUI();
      if (App) App.panes.forEach(function (p) { if (p.recompute) p.recompute(); p.scheduleDraw(); });
      UI.renderSignalPanel();
    });
    ZT.Signal.setNotifier(function (rec) { UI.showSignalBanner(rec); UI.renderSignalHist(); });
    ZT.Signal.setUpdate(function () { UI.renderSignalPanel(); });

    const wc = $('#setWatchChips');
    if (wc) {
      wc.innerHTML = ZT.Signal.WATCHABLE.map(function (s) {
        return '<button type="button" class="chip-btn" data-wsym="' + s + '">' + s + '</button>';
      }).join('');
    }

    U.on($('#sqFav'), 'click', function (e) {
      const b = e.target.closest('[data-fav]');
      if (!b || !App) return;
      App.selectSymbol(b.dataset.fav, undefined, true);
      UI.renderSignalPanel();
    });
    U.on($('#sqTF'), 'click', function (e) {
      const b = e.target.closest('[data-stf]');
      if (!b || !App) return;
      App.setPaneTF(b.dataset.stf, true);
      UI.renderSignalPanel();
    });
    U.on($('#sqInd'), 'click', function (e) {
      const b = e.target.closest('button');
      if (!b || !App) return;
      if (b.dataset.sind) quickToggleAio(b.dataset.sind);
      else if (b.dataset.sopt) {
        const st = ZT.Signal.settings();
        if (b.dataset.sopt === 'recentOnly') ZT.Signal.save({ recentOnly: !st.recentOnly });
        else if (b.dataset.sopt === 'thinLabels') ZT.Signal.save({ thinLabels: st.thinLabels === false });
        const now = ZT.Signal.settings();
        U.toast('차트 표시', (b.dataset.sopt === 'recentOnly' ? '최근 구조만 보기 ' : '라벨 솎아내기 ') +
          ((b.dataset.sopt === 'recentOnly' ? now.recentOnly : now.thinLabels !== false) ? '켜짐' : '꺼짐'), '', 1600);
      }
      UI.renderSignalPanel();
    });
    U.on($('#sigWatchList'), 'click', function (e) {
      const b = e.target.closest('[data-sym]');
      if (!b || !App) return;
      App.selectSymbol(b.dataset.sym, undefined, true);
      UI.renderSignalPanel();
    });
    U.on($('#sigHistClear'), 'click', function () {
      ZT.Signal.saveHistory([]);
      UI.renderSignalHist();
      U.toast('내역 삭제', '최근 신호 알림 내역을 비웠습니다.');
    });
    U.on($('#sigBanner'), 'click', function (e) {
      if (e.target.closest('#sbnClose')) { UI.hideSignalBanner(); return; }
      if (e.target.closest('#sbGo') || e.target.closest('.sb-title') || e.target.closest('.sb-line')) {
        UI.hideSignalBanner();
        if (App) {
          if (window.innerWidth <= 880) App.setView('signal');
          else App.setPanel('signal');
        }
      }
    });
    U.on($('#szCapital'), 'change', function () { setCapitalFromInput(this); });
    U.on($('#szRisk'), 'input', function () { setRiskFromInput(this); });
    U.on($('#szSleeveSeg'), 'click', function (e) {
      const b = e.target.closest('[data-sleeve]');
      if (!b) return;
      ZT.Signal.save({ sleeveMode: b.dataset.sleeve === 'single' ? 'single' : '5050' });
      const now = ZT.Signal.settings();
      U.toast('운용 방식', now.sleeveMode === 'single'
        ? '단일 종목 100% · 리스크 ' + ZT.Signal.pctNum(now.riskPct) + ' (전체 기준)'
        : 'BTC+ETH 50/50 · 슬리브 리스크 ' + ZT.Signal.pctNum(now.riskPct) + ' (전체 ' + ZT.Signal.pctNum(now.riskPct * 0.5) + ')', '', 2400);
    });

    UI.syncSizingUI();
    UI.renderSignalHist();
  }

  /* ==================================================================
     INDICATOR MANAGER
     ================================================================== */
  function paneFor() { return App && App.pane(); }

  function summary(inst) {
    const p = inst.params || {};
    switch (inst.type) {
      case 'ema': return 'EMA ' + p.period;
      case 'sma': return 'SMA ' + p.period;
      case 'vwma': return 'VWMA ' + p.period;
      case 'bb': return 'BB ' + p.period + ' · ' + p.mult + 'σ';
      case 'cloud': return 'Cloud ' + p.fast + '/' + p.slow + ' · 기준 ' + p.base;
      case 'scalp': return 'Scalp · 민감도 ' + p.sens;
      case 'sr': return '자동 지지·저항';
      case 'whale': return 'Whale ×' + p.mult;
      case 'fvg': return 'ICT FVG';
      case 'rsi': return 'RSI ' + p.period;
      case 'macd': return 'MACD ' + p.fast + '/' + p.slow + '/' + p.signal;
      case 'stoch': return '스토캐스틱 ' + p.k + ' ' + p.kSmooth + ' ' + p.dSmooth;
      case 'aio': return '통합지표 · ' + p.period + '봉 · ATR ' + p.atr + ' ×' + p.mult;
      case 'aw': return 'AW 국면 · EMA' + p.fast + '/' + p.slow + ' · ADX ' + p.adx + ' (최소 ' + p.adxMin + ')';
      case 's5': return 'S5 돈치안 ' + p.entry + '/' + p.exit + ' · ATR ' + p.atr + ' ×' + p.mult;
      case 'sqz': return 'UltraRR · BB' + p.bb + '/' + p.kc + ' KC×' + p.kcMult + ' · ATR×' + p.trailMult;
      default: return inst.type;
    }
  }

  UI.openInd = function (focus) {
    UI.renderIndModal();
    $('#indModal').hidden = false;
    if (focus) {
      setTimeout(function () {
        let row = null;
        if (focus.id) row = U.$('.ind-row[data-id="' + focus.id + '"]', $('#indList'));
        else if (focus.type) row = U.$('.ind-row[data-type="' + focus.type + '"]', $('#indList'));
        if (row) {
          try { row.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
          row.classList.add('focus');
          setTimeout(function () { row.classList.remove('focus'); }, 1800);
        }
      }, 60);
    }
  };

  UI.renderIndModal = function () {
    const pane = paneFor();
    if (!pane) return;
    const onN = pane.inds.filter(function (i) { return i.on; }).length;
    $('#indOnCount').textContent = onN + '개 켜짐';

    /* add grid */
    const grid = $('#addGrid');
    grid.innerHTML = Object.keys(ZT.IND_TYPES).map(function (k) {
      const d = ZT.IND_TYPES[k];
      return '<button class="add-chip" data-add="' + k + '" title="' + U.esc(d.sub || d.name) + '">' +
        '<span class="ac-dot" style="background:' + d.color + '"></span>' +
        '<span>' + U.esc(d.name) + '</span>' +
        '<span class="ac-kind">' + (d.kind === 'sub' ? '보조창' : '오버레이') + '</span></button>';
    }).join('');

    /* applied list */
    const list = $('#indList');
    $('#indAppliedNote').textContent = pane.inds.length ? pane.inds.length + '개' : '없음 — 위에서 추가하세요';
    if (!pane.inds.length) {
      list.innerHTML = '<div class="empty-note">적용 중인 지표가 없습니다.<br>차트가 가장 깔끔한 상태입니다.</div>';
    } else {
      list.innerHTML = pane.inds.map(function (inst) {
        const def = ZT.IND_TYPES[inst.type] || { name: inst.type, color: '#8b94a6', params: [] };
        const params = def.params.map(function (p) {
          const v = inst.params[p.key];
          if (p.type === 'bool') {
            return '<button type="button" class="ir-param ir-bool' + (v ? ' on' : '') + '" data-btoggle="' + p.key +
              '" title="레이어 켜기/끄기"><label>' + U.esc(p.label) + '</label><i></i></button>';
          }
          return '<span class="ir-param"><label>' + U.esc(p.label) + '</label>' +
            '<input type="number" data-param="' + p.key + '" value="' + v + '" min="' + p.min +
            '" max="' + p.max + '" step="' + p.step + '" inputmode="decimal"></span>';
        }).join('');
        return '<div class="ind-row' + (inst.on ? '' : ' off') + '" data-id="' + inst.id + '" data-type="' + inst.type + '" title="' + U.esc(def.sub || '') + '">' +
          '<div class="ir-ico" style="background:' + ZT.hexA(inst.color, .15) + ';color:' + inst.color + '">' +
            U.esc(TYPE_BADGE[inst.type] || '') + '</div>' +
          '<div class="ir-main">' +
            '<div class="ir-name"><span class="ir-tt">' + U.esc(summary(inst)) +
              (def.kind === 'sub' ? ' <span class="ir-kind">보조창</span>' : '') + '</span>' +
              '<input type="color" data-param="color" value="' + inst.color + '" title="색상"></div>' +
            '<div class="ir-params">' + params + '</div>' +
          '</div>' +
          '<button class="switch' + (inst.on ? ' on' : '') + '" data-toggle="' + inst.id + '" title="켜기/끄기"></button>' +
          '<button class="ir-del" data-del="' + inst.id + '" title="삭제(해제)">✕</button>' +
          '</div>';
      }).join('');
    }

    /* preset highlight */
    U.$$('#presetRow button').forEach(function (b) {
      b.classList.toggle('on', App.presetKey && App.presetKey() === b.dataset.preset);
    });

    /* 통합지표가 적용돼 있을 때만 '신호 읽기 · 거래 순서' 접이식 안내를 보인다 */
    const guide = $('#aioGuide');
    if (guide) guide.hidden = !pane.inds.some(function (i) { return i.type === 'aio'; });
  };

  function applyToChart(refreshModal) {
    App.applyPaneInds();
    if (refreshModal !== false) {
      const pane = paneFor();
      if (pane) {
        const n = pane.inds.filter(function (i) { return i.on; }).length;
        $('#indOnCount').textContent = n + '개 켜짐';
        $('#indAppliedNote').textContent = pane.inds.length ? pane.inds.length + '개' : '없음 — 위에서 추가하세요';
      }
    }
  }

  function bindIndModal() {
    U.on($('#addGrid'), 'click', function (e) {
      const b = e.target.closest('[data-add]');
      if (!b) return;
      const type = b.dataset.add;
      const def = ZT.IND_TYPES[type];
      const pane = paneFor();
      if (!pane) return;
      if (!def.multi) {
        const exist = pane.inds.filter(function (i) { return i.type === type; })[0];
        if (exist) {
          exist.on = true;
          applyToChart();
          UI.renderIndModal();
          U.toast('이미 추가됨', def.name + '은(는) 한 개만 추가됩니다. 설정에서 조절하세요.', '', 3000);
          return;
        }
      }
      // give repeated EMA/SMA/VWMA a sensible, non-duplicated period
      let over = null;
      if (type === 'ema' || type === 'sma' || type === 'vwma') {
        const used = pane.inds.filter(function (i) { return i.type === type; })
          .map(function (i) { return i.params.period; });
        const order = [20, 50, 200, 9, 21, 100, 400];
        const pick = order.filter(function (p) { return used.indexOf(p) < 0; })[0] || 20;
        over = { params: { period: pick } };
        if (type === 'vwma') over.color = '#ffffff';
      }
      pane.inds.push(ZT.newInd(type, over));
      applyToChart();
      UI.renderIndModal();
      U.toast('지표 추가', def.name + ' — ' + summary(pane.inds[pane.inds.length - 1]) + ' · 설정에서 기간·색상 조절', '', 2400);
      U.beep(920, 0.1, 0.03);
    });

    U.on($('#indList'), 'click', function (e) {
      const btg = e.target.closest('[data-btoggle]');
      if (btg) {
        const row = btg.closest('.ind-row');
        const inst = row ? paneFor().inds.filter(function (i) { return i.id === row.dataset.id; })[0] : null;
        if (!inst) return;
        const key = btg.dataset.btoggle;
        inst.params[key] = inst.params[key] ? 0 : 1;
        btg.classList.toggle('on', !!inst.params[key]);
        applyToChart(false);
        U.beep(inst.params[key] ? 880 : 520, 0.05, 0.02);
        return;
      }
      const tg = e.target.closest('[data-toggle]');
      if (tg) {
        const inst = paneFor().inds.filter(function (i) { return i.id === tg.dataset.toggle; })[0];
        if (!inst) return;
        inst.on = !inst.on;
        applyToChart(false);
        UI.renderIndModal();
        U.beep(inst.on ? 880 : 520, 0.06, 0.02);
        return;
      }
      const del = e.target.closest('[data-del]');
      if (del) {
        const pane = paneFor();
        const inst = pane.inds.filter(function (i) { return i.id === del.dataset.del; })[0];
        if (!inst) return;
        pane.inds = pane.inds.filter(function (i) { return i.id !== inst.id; });
        applyToChart(false);
        UI.renderIndModal();
        U.toast('지표 해제', (ZT.IND_TYPES[inst.type] || {}).name + '을(를) 차트에서 제거했습니다.', '', 2600);
      }
    });

    function commitParam(input) {
      const row = input.closest('.ind-row');
      if (!row) return;
      const inst = paneFor().inds.filter(function (i) { return i.id === row.dataset.id; })[0];
      if (!inst) return;
      const key = input.dataset.param;
      if (key === 'color') {
        inst.color = input.value;
      } else {
        const def = ZT.IND_TYPES[inst.type];
        const meta = (def.params || []).filter(function (p) { return p.key === key; })[0];
        let v = parseFloat(input.value);
        if (!isFinite(v)) v = meta ? meta.def : 1;
        if (meta && meta.min !== undefined) v = U.clamp(v, meta.min, meta.max);
        if (meta && meta.type === 'bool') v = v ? 1 : 0;
        else if (meta && meta.step >= 1) v = Math.round(v);
        else if (meta && meta.step) v = Math.round(v / meta.step) * meta.step;
        inst.params[key] = v;
        input.value = v;
      }
      applyToChart(false);
      const nameEl = row.querySelector('.ir-tt');
      if (nameEl) {
        nameEl.innerHTML = U.esc(summary(inst)) +
          ((ZT.IND_TYPES[inst.type] || {}).kind === 'sub' ? ' <span class="ir-kind">보조창</span>' : '');
      }
      row.querySelector('.ir-ico').style.color = inst.color;
      row.querySelector('.ir-ico').style.background = ZT.hexA(inst.color, .15);
    }
    U.on($('#indList'), 'change', function (e) {
      const input = e.target;
      if (input && input.dataset && input.dataset.param) commitParam(input);
    });
    U.on($('#indList'), 'input', function (e) {
      const input = e.target;
      if (input && input.type === 'color' && input.dataset.param === 'color') commitParam(input);
    });

    U.$$('#presetRow button').forEach(function (b) {
      b.addEventListener('click', function () {
        const p = PRESETS[b.dataset.preset];
        if (!p) return;
        App.applyInds(p.make(), p.tf);
        UI.renderIndModal();
        U.toast('프리셋 적용', p.name + (p.tf ? ' · ' + p.tf : ''), '', 3000);
        U.beep(980, 0.14, 0.04);
      });
    });
    U.on($('#indReset'), 'click', function () {
      App.applyInds(ZT.defaultInds(), null);
      UI.renderIndModal();
      U.toast('기본값', '깔끔한 기본 지표로 돌렸습니다.');
    });
    U.on($('#indAllOff'), 'click', function () {
      paneFor().inds.forEach(function (i) { i.on = false; });
      applyToChart();
      UI.renderIndModal();
      U.toast('모두 끄기', '차트를 깨끗한 캔들만 남겼습니다. 목록은 유지됩니다.');
    });
  }

  /* ================= symbol picker ================= */
  let symTarget = 'pane';
  UI.openSym = function (current, target) {
    symTarget = target || 'pane';
    $('#symModal').hidden = false;
    const input = $('#symSearch');
    input.value = '';
    UI.renderSymList('');
    setTimeout(function () { input.focus(); }, 50);
  };

  UI.renderSymList = function (q) {
    const query = (q || '').trim().toLowerCase();
    let syms = Object.keys(ZT.Feed.tickers).filter(function (s) { return ZT.SYMBOLS[s]; });
    if (query) {
      syms = syms.filter(function (s) {
        const m = ZT.SYMBOLS[s] || {};
        return s.toLowerCase().indexOf(query) === 0 || (m.name || '').toLowerCase().indexOf(query) >= 0;
      });
    }
    syms.sort(function (a, b) {
      const ta = ZT.Feed.tickers[a].turnover || 0, tb = ZT.Feed.tickers[b].turnover || 0;
      return tb - ta;
    });
    const cur = App.pane() ? App.pane().sym : '';
    $('#symList').innerHTML = syms.slice(0, 80).map(function (s) {
      const m = ZT.SYMBOLS[s] || { name: s, color: '#8b94a6', glyph: s[0] };
      const t = ZT.Feed.tickers[s] || {};
      return '<div class="sym-item' + (s === cur ? ' sel' : '') + '" data-sym="' + s + '">' +
        '<div class="si-s"><span class="ws-ico" style="background:' + ZT.hexA(m.color, .16) + ';color:' + m.color +
          ';width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:10px;font-weight:700">' +
          U.esc(m.glyph) + '</span><div class="si-t"><b>' + s + '</b><em>' + U.esc(m.name) + '</em></div></div>' +
        '<div class="si-p">' + U.fmtPrice(t.last) + '</div>' +
        '<div class="si-c ' + (t.chg > 0 ? 'up' : t.chg < 0 ? 'down' : '') + '">' + U.fmtPct(t.chg) + '</div></div>';
    }).join('') || '<div class="empty-note">검색 결과가 없습니다</div>';
  };

  function bindSymModal() {
    U.on($('#symSearch'), 'input', function () { UI.renderSymList(this.value); });
    U.on($('#symList'), 'click', function (e) {
      const row = e.target.closest('.sym-item');
      if (!row) return;
      const sym = row.dataset.sym;
      if (symTarget === 'alert') UI.setAlertSymbol(sym);
      else App.selectSymbol(sym);
      $('#symModal').hidden = true;
    });
  }

  /* ================= legacy ticker/clock stubs (kept so callers stay safe) ================= */
  UI.updateTicker = function () {};
  UI.tickClock = function () {};

  UI.setLive = function (ok) {
    const c = $('#connState');
    if (c) {
      c.classList.toggle('off', !ok);
      c.querySelector('span').textContent = ok ? 'LIVE' : 'POLL';
    }
    const bv = $('#bookVenue');
    if (bv) bv.textContent = ok ? 'ws' : 'rest';
    UI.updateMarketBar();
  };

  /* ================= settings ================= */
  UI.syncSettingsUI = function () {
    if (!ZT.Signal) return;
    const st = ZT.Signal.settings();
    const pre = ZT.Signal.preset(st.preset);
    U.$$('#setPresetSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.preset === st.preset); });
    const pd = $('#setPresetDesc');
    if (pd) pd.textContent = pre.name + ' — 방향 ' + pre.dirTF + ' · 진입 ' + pre.entryTF + '. ' + pre.desc + ' 방향은 마지막 닫힌 ' + pre.dirTF + '봉 종가 vs 돈치안 20 중앙선.';
    const bm = $('#setBlockMixed');
    if (bm) bm.classList.toggle('on', !!st.blockMixed);
    /* v2.4.0 확정 기본값 — 양방향(롱·숏) 기본 ON · 원본 강도 필터 기본 OFF · BTC+ETH 50/50 슬리브 */
    const bs = $('#setBothSides');
    if (bs) bs.classList.toggle('on', st.bothSides !== false);
    const os = $('#setOrigStrength');
    if (os) os.classList.toggle('on', st.origStrength === true);
    const sn = $('#setStrengthNote');
    if (sn) {
      if (st.origStrength !== true) {
        sn.textContent = '원본 재현용 · 표본 5개 사후 fitting(과최적화 위험) · 기본 OFF — 켜면 1D 봉에서 직전 30봉 방향 수익률 ≥ 20% & 거래량 ≥ 직전 20봉 평균 × 1.3 (v20 기준). 참고: 90일 극값 돌파. 필터 없음 누적 +49.05% vs 필터 ON +2.8~+15.0%';
      } else if (pre.entryTF === '1D') {
        sn.textContent = '지금 적용 중 — 1D 봉 기준: 직전 30봉 방향 수익률 ≥ 20% & 거래량 ≥ 직전 20봉 평균 × 1.3 (v20 기준). ⚠ 원본 재현용 · 표본 5개 사후 fitting(과최적화 위험) — 필터 없음(+49.05%)보다 불리(+2.8~+15.0%)';
      } else {
        sn.textContent = '⚠ 지금 프리셋의 진입 시간봉은 ' + pre.entryTF + ' — 원본 강도 필터는 1D 봉 전용이라 적용되지 않습니다 (다른 시간봉 N봉 환산 없음 · 비활성)';
      }
      sn.classList.toggle('warn', st.origStrength === true);
    }
    const slm = st.sleeveMode === 'single' ? 'single' : '5050';
    U.$$('#setSleeveSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.sleeve === slm); });
    U.$$('#setRiskQuick button').forEach(function (b) { b.classList.toggle('on', Math.abs(parseFloat(b.dataset.risk) - st.riskPct) < 1e-9); });
    const pw = $('#setPresetWarn');
    if (pw) { pw.hidden = !pre.warn; pw.textContent = pre.warn || ''; }
    /* 데이터 소스 세그먼트 + 현재 실제 사용 중인 소스 배지 */
    const sm = (ZT.Feed && ZT.Feed.sourceMode) ? ZT.Feed.sourceMode() : 'auto';
    U.$$('#setSourceSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.src === sm); });
    const sbBadge = $('#setSourceBadge');
    if (sbBadge) {
      const cur = App && App.pane ? App.pane() : null;
      const info = (cur && ZT.Feed && ZT.Feed.sourceInfo) ? ZT.Feed.sourceInfo(cur.sym, cur.tf) : null;
      sbBadge.textContent = info ? info.label : (sm === 'binance' ? 'Binance 현물 공개데이터' : '자동/OKX');
    }
    const act = document.activeElement;
    const cap = $('#setCapital');
    if (cap && act !== cap) cap.value = st.capital;
    const rk = $('#setRisk');
    if (rk && act !== rk) rk.value = st.riskPct;
    const rv = $('#setRiskVal');
    if (rv) rv.textContent = ZT.Signal.pctNum(st.riskPct);
    const sa = $('#setSigAlert');
    if (sa) sa.classList.toggle('on', !!st.alertOn);
    U.$$('#setWatchChips [data-wsym]').forEach(function (b) { b.classList.toggle('on', st.watch.indexOf(b.dataset.wsym) >= 0); });
    U.$$('#setKindChips [data-kind]').forEach(function (b) { b.classList.toggle('on', !!st.kinds[b.dataset.kind]); });
    [['#setChSound', 'sound'], ['#setChVib', 'vibrate'], ['#setChNotif', 'notif'], ['#setChTg', 'telegram']].forEach(function (m) {
      const el = $(m[0]);
      if (el) el.classList.toggle('on', !!st.channels[m[1]]);
    });
    const q = $('#setQuiet');
    if (q) q.classList.toggle('on', !!st.quietOn);
    const qf = $('#setQuietFrom');
    if (qf && act !== qf) qf.value = st.quietFrom;
    const qt = $('#setQuietTo');
    if (qt && act !== qt) qt.value = st.quietTo;
    U.$$('#setFontSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.font === st.fontSize); });
    const th = $('#setThin');
    if (th) th.classList.toggle('on', st.thinLabels !== false);
    const rc = $('#setRecent');
    if (rc) rc.classList.toggle('on', !!st.recentOnly);
    syncSoundUI();
    UI.setNotifState('Notification' in window ? Notification.permission : 'unsupported');
    const ver = 'v' + (ZT.VERSION || '');
    const v1 = $('#setVersion');
    if (v1) v1.textContent = ver;
    const v2 = $('#aboutVer');
    if (v2) v2.textContent = ver;
    UI.syncSizingUI();
  };

  UI.openSettings = function () {
    const m = $('#setModal');
    if (!m) return;
    UI.syncSettingsUI();
    syncSoundUI();
    UI.updateMarketBar();
    UI.setNotifState('Notification' in window ? Notification.permission : 'unsupported');
    m.hidden = false;
  };

  /* 데이터 소스 전환 — 배지를 바꾸고 신호를 재계산한다("재계산" 사실을 토스트·카드에 표시) */
  UI.setDataSource = function (mode) {
    if (!ZT.Feed || !ZT.Feed.setSourceMode) return;
    const next = mode === 'binance' ? 'binance' : 'auto';
    if (ZT.Feed.sourceMode() === next) return;
    ZT.Feed.setSourceMode(next);
    if (ZT.DirHigh) { ZT.DirHigh.cache = {}; ZT.DirHigh.failAt = {}; ZT.DirHigh.loading = {}; }
    if (ZT.Signal && ZT.Signal.recalc) ZT.Signal.recalc();
    if (App && App.panes) App.panes.forEach(function (p) { p._indSig = ''; p.load(); });
    UI.syncSettingsUI();
    UI.renderSignalPanel();
    const label = next === 'binance' ? 'Binance 현물 공개데이터' : '자동/OKX';
    U.toast('데이터 소스 변경', label + ' · 신호 재계산', '', 2800);
  };

  function bindSettings() {
    const verTxt = 'v' + (ZT.VERSION || '');
    const verEl = $('#setVersion');
    if (verEl) verEl.textContent = verTxt;
    const aboutVer = $('#aboutVer');
    if (aboutVer) aboutVer.textContent = verTxt;
    U.on($('#setUpdate'), 'click', function () {
      U.toast('업데이트 확인', verTxt + ' · 새 버전이 있으면 자동으로 새로고침됩니다.', '', 2600);
      if (window.ZTAppCheckUpdate) window.ZTAppCheckUpdate();
      else if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        navigator.serviceWorker.getRegistration().then(function (r) { if (r && r.update) r.update().catch(function () {}); });
      }
    });
    U.on($('#prailSettings'), 'click', function () { UI.openSettings(); });
    U.on($('#setRate'), 'change', function () {
      ZT.Feed.rate = parseInt(this.value, 10);
      if (ZT.Feed.setRate) ZT.Feed.setRate(ZT.Feed.rate);
    });
    const cd = $('#setClearDraw');
    if (cd) cd.addEventListener('click', function () {
      if (App) App.panes.forEach(function (p) { p.clearDrawings(); });
      U.toast('작도 삭제', '모든 차트의 작도를 지웠습니다.');
    });
    U.on($('#setReset'), 'click', function () {
      ZT.store.clearAll();
      location.reload();
    });

    /* ---- v2.2 신호 프리셋 · 사이징 · 알림 · 차트 표시 ---- */
    if (ZT.Signal) {
      U.on($('#setPresetSeg'), 'click', function (e) {
        const b = e.target.closest('[data-preset]');
        if (!b || !App) return;
        App.applySignalPreset(b.dataset.preset, { setTF: true });
        const pre = ZT.Signal.preset(b.dataset.preset);
        U.toast('신호 프리셋', pre.name + ' · 차트 ' + pre.entryTF + ' · 방향 ' + pre.dirTF, '', 2600);
        U.beep(980, 0.12, 0.04);
      });
      U.on($('#setBlockMixed'), 'click', function () { ZT.Signal.save({ blockMixed: ZT.Signal.settings().blockMixed === false }); });
      U.on($('#setBothSides'), 'click', function () {
        const on = ZT.Signal.settings().bothSides !== false;
        ZT.Signal.save({ bothSides: !on });
        const now = ZT.Signal.settings();
        U.toast('방향', now.bothSides ? '양방향(롱·숏) ON — 롱·숏 모두 진입' : '롱 전용 ⚠ — 최근 2년 BTC −1.1% · ETH −0.7% 손실 구간', now.bothSides ? '' : 'err', 2600);
      });
      U.on($('#setOrigStrength'), 'click', function () {
        const on = ZT.Signal.settings().origStrength === true;
        ZT.Signal.save({ origStrength: !on });
        const now = ZT.Signal.settings();
        const preNow = ZT.Signal.preset(now.preset);
        U.toast('원본 강도 필터', now.origStrength
          ? (preNow.entryTF === '1D' ? 'ON — 원본 재현용 · 표본 5개 사후 fitting(과최적화 위험) · 기본 OFF 권장' : 'ON — 1D 진입 프리셋에서만 적용(지금은 ' + preNow.entryTF + ' 비활성)')
          : 'OFF — 기본값 (필터 없음 권장)', now.origStrength ? 'err' : '', 2800);
      });
      U.on($('#setSleeveSeg'), 'click', function (e) {
        const b = e.target.closest('[data-sleeve]');
        if (b) ZT.Signal.save({ sleeveMode: b.dataset.sleeve === 'single' ? 'single' : '5050' });
      });
      U.on($('#setSourceSeg'), 'click', function (e) {
        const b = e.target.closest('[data-src]');
        if (b) UI.setDataSource(b.dataset.src);
      });
      U.on($('#setCapital'), 'change', function () { setCapitalFromInput(this); });
      U.on($('#setRisk'), 'input', function () { setRiskFromInput(this); });
      U.on($('#setRiskQuick'), 'click', function (e) {
        const b = e.target.closest('[data-risk]');
        if (b) ZT.Signal.save({ riskPct: parseFloat(b.dataset.risk) });
      });
      U.on($('#setSigAlert'), 'click', function () { ZT.Signal.save({ alertOn: ZT.Signal.settings().alertOn === false }); });
      U.on($('#setWatchChips'), 'click', function (e) {
        const b = e.target.closest('[data-wsym]');
        if (!b) return;
        const st = ZT.Signal.settings();
        const sym = b.dataset.wsym;
        const arr = st.watch.slice();
        const i = arr.indexOf(sym);
        if (i >= 0) {
          if (arr.length <= 1) { U.toast('감시 종목', '최소 1개 종목은 남겨야 합니다.', 'err'); return; }
          arr.splice(i, 1);
        } else {
          if (arr.length >= 8) { U.toast('감시 종목', '최대 8개까지 감시합니다.', 'err'); return; }
          arr.push(sym);
        }
        ZT.Signal.save({ watch: arr });
        ZT.Signal.fetch(sym, function () { UI.renderSignalPanel(); });
      });
      U.on($('#setKindChips'), 'click', function (e) {
        const b = e.target.closest('[data-kind]');
        if (!b) return;
        const st = ZT.Signal.settings();
        const next = Object.assign({}, st.kinds);
        next[b.dataset.kind] = !next[b.dataset.kind];
        if (!next.BEST && !next.MAIN && !next.SUB) { U.toast('신호 종류', '최소 1개 신호 종류를 선택하세요.', 'err'); return; }
        ZT.Signal.save({ kinds: next });
      });
      [['#setChSound', 'sound'], ['#setChVib', 'vibrate'], ['#setChNotif', 'notif'], ['#setChTg', 'telegram']].forEach(function (m) {
        U.on($(m[0]), 'click', function () {
          const ch = {};
          ch[m[1]] = !ZT.Signal.settings().channels[m[1]];
          ZT.Signal.save({ channels: ch });
        });
      });
      U.on($('#setQuiet'), 'click', function () { ZT.Signal.save({ quietOn: !ZT.Signal.settings().quietOn }); });
      U.on($('#setQuietFrom'), 'change', function () { ZT.Signal.save({ quietFrom: this.value || '23:00' }); });
      U.on($('#setQuietTo'), 'change', function () { ZT.Signal.save({ quietTo: this.value || '07:00' }); });
      U.on($('#sigTest'), 'click', function () { ZT.Signal.testAlert(); });
      U.on($('#setFontSeg'), 'click', function (e) {
        const b = e.target.closest('[data-font]');
        if (b) ZT.Signal.save({ fontSize: b.dataset.font });
      });
      U.on($('#setThin'), 'click', function () { ZT.Signal.save({ thinLabels: ZT.Signal.settings().thinLabels === false }); });
      U.on($('#setRecent'), 'click', function () { ZT.Signal.save({ recentOnly: !ZT.Signal.settings().recentOnly }); });
      U.on($('#setRestore'), 'click', function () {
        ZT.Signal.resetSettings();
        ZT.state.sound = true;
        ZT.store.set('sound', true);
        if (ZT.Feed && ZT.Feed.setRate) { ZT.Feed.rate = 3000; ZT.Feed.setRate(3000); }
        const sr = $('#setRate');
        if (sr) sr.value = '3000';
        if (App) App.applySignalPreset(ZT.Signal.settings().preset, { setTF: true });
        UI.syncSettingsUI();
        syncSoundUI();
        U.toast('기본값 복원', '신호 프리셋 B · 자본 1000 · 슬리브 1.5% (50/50, 전체 0.75%) · 양방향 ON · 원본 강도 OFF · 알림 · 차트 표시를 기본값으로 되돌렸습니다.', '', 3400);
      });
    }
  }

  /* ================= init ================= */
  UI.init = function (app) {
    App = app;
    bindWatch();
    bindScan();
    bindBook();
    bindAlerts();
    bindIndModal();
    bindSymModal();
    bindSettings();
    bindSignal();
    setAlertType('price');
    setSide('long');
    U.$$('.modal').forEach(function (m) {
      m.addEventListener('click', function (e) {
        if (e.target === m) closeModal(m.id);
      });
    });
    U.$$('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { closeModal(b.dataset.close); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        U.$$('.modal').forEach(function (m) { if (!m.hidden) closeModal(m.id); });
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'i' || e.key === 'I')) {
        e.preventDefault();
        UI.openInd();
      }
    });
    UI.renderAlerts();
  };

  UI.PRESETS = PRESETS;
  UI.SCAN_SYMS = SCAN_SYMS;
  UI.signalCardHtml = cardHtml;
  UI.signalStatusOf = statusOf;
  UI.getBook = function () { return book; };
  UI.renderWatchRow = rowHtml;
  ZT.UI = UI;
})();
