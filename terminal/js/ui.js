/* ============================================================
   Zetro Terminal — ui.js
   market bar · watchlist · screener · orderbook · alerts
   indicator modal · symbol picker · ticker bar
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;
  const U = ZT.util;
  const $ = U.$;
  let App = null;

  const SCAN_SYMS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'SUI', 'ADA', 'AVAX', 'LINK',
    'TON', 'LTC', 'NEAR', 'APT', 'ARB', 'OP', 'INJ', 'PEPE', 'WIF', 'TIA'];

  const IND_ICONS = {
    cloud: '<svg viewBox="0 0 24 24"><path d="M6.5 18A3.5 3.5 0 0 1 6 11.02 5 5 0 0 1 15.6 9.4 3.7 3.7 0 0 1 18 18H6.5Z"/></svg>',
    signals: '<svg viewBox="0 0 24 24"><path d="M12 3l6.2 7.2h-3.8V21h-4.8V10.2H5.8L12 3Z"/></svg>',
    levels: '<svg viewBox="0 0 24 24"><path d="M3 6.2h18v2.1H3V6.2Zm0 9.5h18v2.1H3v-2.1Z"/><path d="M5 3.6h2.1v7H5v-7Zm11.9 9.5H19v7h-2.1v-7Z" opacity=".75"/></svg>',
    whale: '<svg viewBox="0 0 24 24"><path d="M12 2.4 16.6 10 12 21.6 7.4 10 12 2.4Z"/></svg>',
    fvg: '<svg viewBox="0 0 24 24"><path d="M3 4.6h18v3.3H3V4.6Zm0 11.5h18v3.3H3v-3.3Z"/><path d="M10.4 9.1h3.2v5.8h-3.2V9.1Z" opacity=".8"/></svg>'
  };

  const IND_DEFS = [
    { key: 'cloud', name: 'Cloud Trend', ko: '추세 구름대', icon: IND_ICONS.cloud, color: '#4fc3f7',
      sub: 'EMA 9/21 구름대 + EMA 50 기준선. 구름 위는 상승, 아래는 하락 추세.' },
    { key: 'signals', name: 'Scalp Signals', ko: '단타 시그널', icon: IND_ICONS.signals, color: '#2ee6c5', tag: 'CORE',
      sub: 'RSI(14) + EMA 크로스 + 볼린저밴드 돌파 조합으로 LONG/SHORT 마커 생성.' },
    { key: 'levels', name: 'Support / Resistance', ko: '자동 지지·저항', icon: IND_ICONS.levels, color: '#26a69a',
      sub: '피벗 고점·저점을 클러스터링해 가장 가까운 지지 3개·저항 3개를 표시.' },
    { key: 'whale', name: 'Whale Volume Cluster', ko: '거래량 폭발', icon: IND_ICONS.whale, color: '#ffb23f',
      sub: '20봉 평균 대비 2.5배 이상 거래량 캔들을 하이라이트.' },
    { key: 'fvg', name: 'ICT FVG', ko: '페어밸류갭', icon: IND_ICONS.fvg, color: '#8b7bff', tag: 'ICT',
      sub: '3캔들 임밸런스(미체결 갭)를 레벨 박스로 표시. 미충족 갭만 유지.' }
  ];

  const PRESETS = {
    scalp: { name: 'BTC 5m 스캘핑 세트', ind: { cloud: false, signals: true, levels: true, whale: true, fvg: false }, tf: '5m' },
    swing: { name: '스윙 추세 세트', ind: { cloud: true, signals: false, levels: true, whale: false, fvg: false }, tf: '4h' },
    ict: { name: 'ICT 구조 세트', ind: { cloud: false, signals: false, levels: true, whale: false, fvg: true }, tf: '15m' }
  };

  const UI = {};
  let book = { sym: null, data: null };
  let trades = [];
  let scanTimer = null;
  let scanning = false;
  let stars = ZT.store.get('stars', ['BTC', 'ETH', 'SOL', 'XRP']);
  let watchMode = 'crypto';
  let scanTF = '5m';
  let rsiCache = {};

  /* ================= market bar ================= */
  function chgEl(node, v) {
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
    ico.textContent = meta.glyph;
    ico.style.background = ZT.hexA(meta.color, 0.16);
    ico.style.color = meta.color;
    $('#mbSym').textContent = sym;
    $('#mbVenue').textContent = ZT.Feed.venue === 'gate' ? 'GATE' : 'OKX';

    const price = t.last;
    $('#mbPrice').textContent = U.fmtPrice(price);
    chgEl($('#mbChg'), t.chg || 0);
    $('#mbChg').textContent = (t.chg > 0 ? '▲ ' : t.chg < 0 ? '▼ ' : '') + U.fmtPct(t.chg || 0) +
      (t.chg !== undefined ? '' : '');

    const lo = t.low, hi = t.high;
    $('#mbLow').textContent = U.fmtPrice(lo);
    $('#mbHigh').textContent = U.fmtPrice(hi);
    if (isFinite(lo) && isFinite(hi) && hi > lo && isFinite(price)) {
      const pos = U.clamp(((price - lo) / (hi - lo)) * 100, 0, 100);
      $('#mbRangeFill').style.width = pos + '%';
      $('#mbRangeDot').style.left = pos + '%';
    }
    $('#mbTurnover').textContent = t.turnover ? '$' + U.fmtCompact(t.turnover) : '—';
    $('#mbOI').textContent = t.oi ? '$' + U.fmtCompact(t.oi) : '—';
    const f = t.funding;
    $('#mbFund').textContent = f === undefined || f === null ? '—' : (f * 100).toFixed(4) + '%';
    if (f !== undefined && f !== null) $('#mbFund').className = 'mb-val ' + (f >= 0 ? 'up' : 'down');
    const prem = ZT.Feed.premium(sym);
    $('#mbPrem').textContent = prem === null ? '—' : U.fmtPct(prem);
    if (prem !== null) $('#mbPrem').className = 'mb-val ' + (prem >= 0 ? 'up' : 'down');
    $('#mbFx').textContent = ZT.Feed.fx ? '₩' + U.fmtPrice(ZT.Feed.fx, 2) : '—';
    $('#setFx').textContent = ZT.Feed.fx ? '₩' + U.fmtPrice(ZT.Feed.fx, 2) + ' (' + (ZT.Feed.fxInfo || '') + ')' : '—';
    $('#setSource').textContent = (ZT.Feed.venue === 'gate' ? 'Gate.io' : 'OKX') +
      (ZT.Feed.live ? ' + WS' : '') + ' · Upbit';
  };

  UI.tickFundingCd = function () {
    const t = ZT.Feed.tickers[App.pane().sym] || {};
    const el = $('#mbFundCd');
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
    const query = (q || '').trim().toLowerCase();
    let syms = ZT.DEFAULT_WATCH.filter(function (s) { return ZT.Feed.available[s] || ZT.Feed.tickers[s]; });
    if (watchMode === 'krw') syms = syms.filter(function (s) { return ZT.Feed.upbit[s]; });
    if (query) {
      syms = syms.filter(function (s) {
        const m = ZT.SYMBOLS[s] || {};
        return s.toLowerCase().indexOf(query) === 0 || (m.name || '').toLowerCase().indexOf(query) >= 0;
      });
    }
    const active = App.pane() ? App.pane().sym : 'BTC';
    const html = syms.map(function (s) {
      const m = ZT.SYMBOLS[s] || { name: s, color: '#8b94a6', glyph: s[0] };
      const t = ZT.Feed.tickers[s] || {};
      const u = ZT.Feed.upbit[s];
      const isK = watchMode === 'krw';
      const price = isK ? (u ? u.price : null) : t.last;
      const chg = isK ? (u ? u.chg : null) : t.chg;
      const turnover = isK ? (u ? u.acc : null) : t.turnover;
      const on = stars.indexOf(s) >= 0;
      return '<div class="wrow' + (s === active ? ' on' : '') + '" data-sym="' + s + '">' +
        '<button class="star-btn' + (on ? ' on' : '') + '" data-star="' + s + '" title="즐겨찾기">' + starSvg(on) + '</button>' +
        '<div class="ws"><span class="ws-ico" style="background:' + ZT.hexA(m.color, .16) + ';color:' + m.color + '">' +
          U.esc(m.glyph) + '</span><div class="ws-t"><b>' + s + '</b><em>' + U.esc(m.name) + '</em></div></div>' +
        '<div class="wp">' + (price ? (isK ? '₩' + U.fmtPrice(price, 0) : U.fmtPrice(price)) : '—') + '</div>' +
        '<div class="wc ' + (chg > 0 ? 'up' : chg < 0 ? 'down' : '') + '">' + (chg === null || chg === undefined ? '—' : U.fmtPct(chg)) + '</div>' +
        '<div class="wt">' + (turnover ? (isK ? U.fmtCompact(turnover) + '원' : '$' + U.fmtCompact(turnover)) : '—') + '</div>' +
        '</div>';
    }).join('');
    wrap.innerHTML = html || '<div class="empty-note">검색 결과가 없습니다</div>';
  };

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
      b.addEventListener('click', function () {
        watchMode = b.dataset.watch;
        U.$$('#watchSeg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        UI.renderWatch($('#watchSearch').value);
      });
    });
    U.on($('#watchStarOnly'), 'click', function () {
      this.classList.toggle('on');
      const q = this.classList.contains('on') ? '' : '';
      if (this.classList.contains('on')) {
        // show only starred
        const wrap2 = $('#watchList');
        const html = stars.filter(function (s) { return ZT.Feed.tickers[s]; }).map(function (s) { return rowHtml(s); }).join('');
        wrap2.innerHTML = html || '<div class="empty-note">즐겨찾기가 없습니다</div>';
      } else UI.renderWatch($('#watchSearch').value);
    });
  }

  function rowHtml(s) {
    const m = ZT.SYMBOLS[s] || { name: s, color: '#8b94a6', glyph: s[0] };
    const t = ZT.Feed.tickers[s] || {};
    return '<div class="wrow" data-sym="' + s + '">' +
      '<button class="star-btn on" data-star="' + s + '">' + starSvg(true) + '</button>' +
      '<div class="ws"><span class="ws-ico" style="background:' + ZT.hexA(m.color, .16) + ';color:' + m.color + '">' +
      U.esc(m.glyph) + '</span><div class="ws-t"><b>' + s + '</b><em>' + U.esc(m.name) + '</em></div></div>' +
      '<div class="wp">' + (t.last ? U.fmtPrice(t.last) : '—') + '</div>' +
      '<div class="wc ' + (t.chg > 0 ? 'up' : t.chg < 0 ? 'down' : '') + '">' + (t.chg === undefined ? '—' : U.fmtPct(t.chg)) + '</div>' +
      '<div class="wt">' + (t.turnover ? '$' + U.fmtCompact(t.turnover) : '—') + '</div></div>';
  }

  /* ================= screener ================= */
  UI.renderScan = function (force) {
    const list = $('#scanList');
    if (!list) return;
    if (scanning) return;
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
    const color = up ? '#2ee6c5' : '#ff6b6b';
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
        UI.renderScan(true);
      });
    });
    U.on($('#scanRefresh'), 'click', function () {
      this.classList.add('on');
      const btn = this;
      UI.renderScan(true);
      setTimeout(function () { btn.classList.remove('on'); }, 600);
    });
  }

  UI.startScanLoop = function () {
    clearInterval(scanTimer);
    scanTimer = setInterval(function () {
      if (document.hidden) return;
      if (App.panel !== 'scan') return;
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
    if (mid) {
      $('#obMid').textContent = U.fmtPrice(mid);
    }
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

  /* ================= alerts ================= */
  function alerts() { return ZT.store.get('alerts', []); }
  function saveAlerts(a) { ZT.store.set('alerts', a); }

  UI.renderAlerts = function () {
    const list = $('#alertList');
    if (!list) return;
    const arr = alerts();
    if (!arr.length) {
      list.innerHTML = '<div class="empty-note">등록된 알림이 없습니다.<br>가격·RSI·시그널 조건을 등록하면<br>브라우저 알림과 비프음으로 알려드립니다.</div>';
      return;
    }
    list.innerHTML = arr.slice().reverse().map(function (a) {
      const cond = a.type === 'price' ? (a.op === 'above' ? '≥ ' : '≤ ') + U.fmtPrice(a.value)
        : a.type === 'rsi' ? 'RSI ' + (a.op === 'above' ? '≥ ' : '≤ ') + a.value
          : (a.side === 'long' ? 'LONG 시그널' : 'SHORT 시그널');
      return '<div class="alert-item' + (a.fired ? ' fired' : '') + '">' +
        '<div class="ai-main"><b>' + a.sym + ' · ' + cond + '</b>' +
        '<em>' + (a.fired ? '발동 ' + U.ago(a.firedAt) + ' 전' : '대기 중 · ' + U.ago(a.created) + ' 전 등록') + '</em></div>' +
        '<button class="ai-x" data-del="' + a.id + '">✕</button></div>';
    }).join('');
  };

  function fire(a, detail) {
    const arr = alerts();
    const item = arr.filter(function (x) { return x.id === a.id; })[0];
    if (!item || item.fired) return;
    item.fired = Date.now();
    saveAlerts(arr);
    UI.renderAlerts();
    U.beep(a.type === 'signal' ? 1180 : 920, 0.3, 0.06);
    U.toast('알림 · ' + a.sym, detail, 'fired', 6000);
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Zetro · ' + a.sym, { body: detail, tag: a.id, silent: false });
      }
    } catch (e) { /* ignore */ }
  }

  UI.checkAlerts = function () {
    if (!App) return;
    const arr = alerts();
    if (!arr.length) return;
    const sym = App.pane().sym;
    let changed = false;
    arr.forEach(function (a) {
      if (a.fired) return;
      if (a.type === 'price') {
        if (a.sym !== sym) return;
        const t = ZT.Feed.tickers[a.sym];
        if (!t || !t.last) return;
        if (a.op === 'above' && t.last >= a.value) fire(a, '가격 ' + U.fmtPrice(t.last) + ' 도달 (≥ ' + U.fmtPrice(a.value) + ')');
        else if (a.op === 'below' && t.last <= a.value) fire(a, '가격 ' + U.fmtPrice(t.last) + ' 도달 (≤ ' + U.fmtPrice(a.value) + ')');
      } else if (a.type === 'rsi') {
        const pane = App.pane();
        const v = (pane.sym === a.sym && pane.ind) ? pane.ind.last.rsi : rsiCache[a.sym];
        if (v === null || v === undefined) return;
        if (a.op === 'above' && v >= a.value) fire(a, 'RSI ' + v.toFixed(1) + ' (≥ ' + a.value + ')');
        else if (a.op === 'below' && v <= a.value) fire(a, 'RSI ' + v.toFixed(1) + ' (≤ ' + a.value + ')');
      } else if (a.type === 'signal') {
        const pane = App.pane();
        if (pane.sym !== a.sym || !pane.ind || !pane.ind.last.signal) return;
        if (pane.ind.last.signal.side === a.side) fire(a, (a.side === 'long' ? 'LONG' : 'SHORT') + ' 시그널 발생 · ' + U.fmtPrice(pane.ind.last.signal.price));
      }
    });
    // keep RSI cache warm for alert symbols
    arr.forEach(function (a) {
      if (a.fired || a.type !== 'rsi' || rsiCache[a.sym + ':t'] > Date.now() - 40000) return;
      rsiCache[a.sym + ':t'] = Date.now();
      ZT.Feed.candles(a.sym, '5m', 60).then(function (rows) {
        const r = ZT.Ind.rsi(rows.map(function (c) { return c.close; }), 14);
        rsiCache[a.sym] = r[r.length - 1];
      }).catch(function () { /* ignore */ });
    });
  };

  function bindAlerts() {
    const typeSel = $('#afType');
    U.on(typeSel, 'change', function () {
      const v = typeSel.value;
      $('#afCondRow').hidden = v === 'signal';
      $('#afSigRow').hidden = v !== 'signal';
      $('#afValue').placeholder = v === 'rsi' ? 'RSI 값 (예: 70)' : '가격';
    });
    U.on($('#afSym'), 'click', function () { UI.openSym(App.pane().sym, 'alert'); });
    U.on($('#alertForm'), 'submit', function (e) {
      e.preventDefault();
      const a = {
        id: 'a' + Date.now().toString(36),
        sym: $('#afSym').textContent.trim().split(' ')[0] || App.pane().sym,
        type: typeSel.value,
        op: $('#afOp').value,
        value: parseFloat($('#afValue').value),
        side: $('#afSide').value,
        created: Date.now(),
        fired: 0
      };
      if (a.type !== 'signal' && !isFinite(a.value)) {
        U.toast('알림 등록 실패', '가격 또는 RSI 값을 입력하세요.', 'err');
        return;
      }
      const arr = alerts();
      arr.push(a);
      saveAlerts(arr);
      UI.renderAlerts();
      U.toast('알림 등록', a.sym + ' · ' + (a.type === 'signal' ? a.side.toUpperCase() + ' 시그널' : a.type === 'rsi' ? 'RSI ' + a.value : U.fmtPrice(a.value)));
      $('#afValue').value = '';
    });
    U.on($('#alertList'), 'click', function (e) {
      const del = e.target.closest('[data-del]');
      if (!del) return;
      const arr = alerts().filter(function (x) { return x.id !== del.dataset.del; });
      saveAlerts(arr);
      UI.renderAlerts();
    });
  }

  UI.setAlertSymbol = function (sym) {
    const b = $('#afSym');
    if (b) b.textContent = sym;
  };

  /* ================= indicator modal ================= */
  UI.openInd = function () {
    UI.renderIndModal();
    $('#indModal').hidden = false;
  };

  UI.renderIndModal = function () {
    const pane = App.pane();
    if (!pane) return;
    const ind = pane.indicators;
    const live = pane.ind ? pane.ind.last : null;
    const list = $('#indList');
    list.innerHTML = IND_DEFS.map(function (d) {
      const on = !!ind[d.key];
      let val = '—';
      if (pane.ind) {
        if (d.key === 'cloud') val = { up: '상승', 'weak-up': '상승약', down: '하락', 'weak-down': '하락약', flat: '횡보' }[live.trend] || '—';
        else if (d.key === 'signals') val = live.signal ? (live.signal.side === 'long' ? 'LONG' : 'SHORT') : 'RSI ' + (live.rsi === null ? '—' : live.rsi.toFixed(1));
        else if (d.key === 'levels') val = pane.ind.levels.length + '개';
        else if (d.key === 'whale') val = pane.ind.whales.length + '개';
        else if (d.key === 'fvg') val = pane.ind.fvgs.length + '개';
      }
      return '<div class="ind-row" data-ind="' + d.key + '">' +
        '<div class="ir-ico" style="background:' + ZT.hexA(d.color, .15) + ';color:' + d.color + '">' + d.icon + '</div>' +
        '<div class="ir-txt"><b>' + d.name + ' <span class="dim" style="font-weight:500">' + d.ko + '</span>' +
          (d.tag ? ' <span class="tag-new">' + d.tag + '</span>' : '') + '</b><span>' + d.sub + '</span></div>' +
        '<div class="ir-val">' + val + '</div>' +
        '<button class="switch' + (on ? ' on' : '') + '" data-toggle="' + d.key + '"></button>' +
        '</div>';
    }).join('');
    const p = pane.ind;
    $('#indLive').innerHTML = p ?
      ('<span><b>' + pane.sym + ' ' + pane.tf + '</b></span>' +
        '<span>RSI ' + (p.last.rsi === null ? '—' : p.last.rsi.toFixed(1)) + '</span>' +
        '<span>추세 ' + ({ up: '상승', 'weak-up': '상승약', down: '하락', 'weak-down': '하락약', flat: '횡보' }[p.last.trend]) + '</span>' +
        '<span>스코어 <b class="' + (p.last.score >= 0 ? 'up' : 'down') + '">' + U.fmtSigned(p.last.score, 1) + '</b></span>' +
        '<span>거래량 ' + p.last.volMult.toFixed(1) + '×</span>' +
        '<span>S/R ' + p.levels.length + '</span>' +
        '<span>FVG ' + p.fvgs.length + '</span>') : '데이터 로딩 중…';
    // preset highlight
    const key = Object.keys(PRESETS).filter(function (k) {
      const pi = PRESETS[k].ind;
      return Object.keys(pi).every(function (x) { return pi[x] === ind[x]; });
    })[0];
    U.$$('#presetRow button').forEach(function (b) {
      b.classList.toggle('on', key === b.dataset.preset);
    });
  };

  function bindIndModal() {
    U.on($('#indList'), 'click', function (e) {
      const t = e.target.closest('[data-toggle]');
      if (!t) return;
      const key = t.dataset.toggle;
      const pane = App.pane();
      if (!pane) return;
      pane.indicators[key] = !pane.indicators[key];
      App.persistIndicators();
      pane.recompute();
      pane.scheduleDraw();
      UI.renderIndModal();
      U.beep(660, 0.06, 0.02);
    });
    U.$$('#presetRow button').forEach(function (b) {
      b.addEventListener('click', function () {
        const p = PRESETS[b.dataset.preset];
        if (!p) return;
        App.applyIndicators(p.ind, p.tf);
        UI.renderIndModal();
        U.toast('프리셋 적용', p.name + ' · ' + p.tf);
        U.beep(980, 0.14, 0.04);
      });
    });
    U.on($('#indReset'), 'click', function () {
      App.applyIndicators(ZT.DEFAULT_IND, null);
      UI.renderIndModal();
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
    let syms = Object.keys(ZT.Feed.tickers);
    syms = syms.filter(function (s) { return ZT.SYMBOLS[s]; });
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
        '<div class="si-s"><span class="ws-ico" style="background:' + ZT.hexA(m.color, .16) + ';color:' + m.color + ';width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:10px;font-weight:700">' +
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

  /* ================= ticker bar ================= */
  const TICKER_KRW = ['BTC', 'ETH', 'SOL', 'XRP', 'USDT'];
  const TICKER_PERP = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE'];

  UI.updateTicker = function () {
    const track = $('#tkTrack');
    if (!track) return;
    let html = '';
    TICKER_KRW.forEach(function (s) {
      if (s === 'USDT') {
        if (!ZT.Feed.fx) return;
      html += '<span class="tk"><span class="tk-krw">FX</span><b>USD/KRW</b> ' +
          U.fmtPrice(ZT.Feed.fx, 2) + '</span>';
        return;
      }
      const u = ZT.Feed.upbit[s];
      if (!u) return;
      html += '<span class="tk"><span class="tk-krw">KRW</span><b>' + s + '</b>' +
        '₩' + U.fmtPrice(u.price, 0) + ' <span class="tk-chg ' + (u.chg > 0 ? 'up' : u.chg < 0 ? 'down' : '') + '">' +
        U.fmtPct(u.chg) + '</span></span>';
    });
    TICKER_PERP.forEach(function (s) {
      const t = ZT.Feed.tickers[s];
      if (!t || !t.last) return;
      html += '<span class="tk"><span class="tk-usdt">USDT</span><b>' + s + '</b>' +
        U.fmtPrice(t.last) + ' <span class="tk-chg ' + (t.chg > 0 ? 'up' : t.chg < 0 ? 'down' : '') + '">' +
        U.fmtPct(t.chg) + '</span></span>';
    });
    const prem = ZT.Feed.premium('BTC');
    if (prem !== null) {
      html += '<span class="tk"><span class="tk-krw">김프</span><b>BTC</b> <span class="' +
        (prem > 0 ? 'up' : 'down') + '">' + U.fmtPct(prem) + '</span></span>';
    }
    html += '<span class="tk"><span class="tk-usdt">WS</span><b>' + (ZT.Feed.live ? 'connected' : 'polling') + '</b></span>';
    html += '<span class="tk"><b>' + (ZT.Feed.venue === 'gate' ? 'Gate.io' : 'OKX') + '</b> perp</span>';
    track.innerHTML = html;
  };

  /* ================= clock + live dot ================= */
  UI.tickClock = function () {
    const d = new Date();
    const el = $('#kstClock');
    if (el) el.textContent = U.fmtClock(d);
  };

  UI.setLive = function (ok) {
    const c = $('#connState');
    if (!c) return;
    c.classList.toggle('off', !ok);
    c.querySelector('span').textContent = ok ? 'LIVE' : 'POLL';
    $('#bookVenue').textContent = ok ? 'ws' : 'rest';
    UI.updateMarketBar();
  };

  /* ================= init ================= */
  UI.init = function (app) {
    App = app;
    bindWatch();
    bindScan();
    bindAlerts();
    bindIndModal();
    bindSymModal();
    U.$$('.modal').forEach(function (m) {
      m.addEventListener('click', function (e) {
        if (e.target === m) m.hidden = true;
      });
    });
    U.$$('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { $('#' + b.dataset.close).hidden = true; });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        U.$$('.modal').forEach(function (m) { m.hidden = true; });
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'i' || e.key === 'I')) {
        e.preventDefault();
        UI.openInd();
      }
    });
    UI.renderAlerts();
  };

  UI.IND_DEFS = IND_DEFS;
  UI.PRESETS = PRESETS;
  UI.SCAN_SYMS = SCAN_SYMS;
  UI.getBook = function () { return book; };
  UI.renderWatchRow = rowHtml;
  ZT.UI = UI;
})();
