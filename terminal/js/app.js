/* ============================================================
   ChartFlow — app.js
   workspace state · panes & layouts · slim toolbar wiring
   multiview presets · mobile tabs + drawers · PWA
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;
  const U = ZT.util;
  const $ = U.$;

  const App = {
    state: null,
    panes: [],
    activePaneIdx: 0,
    panel: 'signal',
    ready: false
  };
  ZT.App = App;

  function isMobile() { return window.innerWidth <= 880; }
  function newId() { return 'i' + Math.random().toString(36).slice(2, 8); }
  /* 기본 차트 시간봉 = 신호 프리셋의 진입 시간봉 (기본 B: 1D) */
  function defaultTF() {
    return (ZT.Signal && ZT.Signal.preset) ? ZT.Signal.preset().entryTF : '15m';
  }

  function cloneInds(list) {
    return (list || []).map(function (i) {
      return { id: i.id, type: i.type, on: i.on, fold: !!i.fold, color: i.color, params: Object.assign({}, i.params) };
    });
  }

  function defaultState() {
    return {
      split: 1,
      panes: [{ sym: 'BTC', tf: defaultTF() }],
      inds: ZT.defaultInds(),
      mv: false, dual: false, linked: false, mvMobile: false,
      activePane: 0
    };
  }

  /* ---------- state ---------- */
  function loadState() {
    const saved = ZT.store.get('ws', null);
    let st = null;
    if (saved && Array.isArray(saved.panes) && saved.panes.length) {
      st = {
        split: saved.split || saved.panes.length || 1,
        panes: saved.panes.map(function (p) { return { sym: p.sym || 'BTC', tf: p.tf || defaultTF() }; }),
        inds: ZT.normalizeInds(saved.inds),
        mv: !!saved.mv, dual: !!saved.dual, linked: !!saved.linked, mvMobile: !!saved.mvMobile,
        activePane: 0
      };
    } else if (saved && Array.isArray(saved.tabs) && saved.tabs.length) {
      /* legacy multi-workspace save → keep the active workspace as the single ChartFlow workspace */
      const t = saved.tabs[U.clamp(saved.active || 0, 0, saved.tabs.length - 1)];
      let inds = t.inds ? ZT.normalizeInds(t.inds) : ZT.defaultInds();
      /* old default was Cloud Trend only → move to the new clean default (통합지표 핵심) */
      if (inds.length === 1 && inds[0].type === 'cloud') inds = ZT.defaultInds();
      st = {
        split: t.split || 1,
        panes: (t.panes && t.panes.length ? t.panes : [{ sym: 'BTC', tf: '15m' }]).map(function (p) {
          return { sym: p.sym || 'BTC', tf: p.tf || '15m' };
        }),
        inds: inds, mv: false, dual: false, linked: false, mvMobile: false, activePane: 0
      };
    }
    if (!st) st = defaultState();
    /* v2.2: v2.1 이전의 기본 작업공간(BTC 15m · 통합지표만)은 새 기본 프리셋 B의 진입 봉(1D)으로 한 번만 옮긴다 */
    if (saved && saved.ver !== 22 && st.panes.length === 1 && st.panes[0].sym === 'BTC' && st.panes[0].tf === '15m' &&
        st.inds.length === 1 && st.inds[0].type === 'aio') {
      st.panes[0].tf = defaultTF();
    }
    if ([1, 2, 3, 4].indexOf(st.split) < 0) st.split = 1;
    if (st.panes.length < st.split) {
      const base = st.panes[0];
      while (st.panes.length < st.split) st.panes.push({ sym: base.sym, tf: base.tf });
    }
    if (st.panes.length > st.split) st.panes = st.panes.slice(0, st.split);
    st.split = st.panes.length;
    App.state = st;
  }

  function persist() {
    const st = App.state;
    if (!st) return;
    ZT.store.set('ws', {
      split: st.split,
      panes: st.panes,
      inds: cloneInds(st.inds),
      mv: !!st.mv, dual: !!st.dual, linked: !!st.linked, mvMobile: !!st.mvMobile,
      ver: 22
    });
  }

  App.pane = function () {
    return App.panes[App.activePaneIdx] || App.panes[0] || null;
  };

  /* ---------- mount panes ---------- */
  App.mount = function () {
    const st = App.state;
    const host = $('#panes');
    App.panes.forEach(function (p) { p.destroy(); });
    App.panes = [];
    if (!st || !host) return;
    host.className = 'panes split-' + (st.split || 1);
    host.innerHTML = '';
    st.panes.forEach(function (cfg, i) {
      const pane = new ZT.ChartPane({
        container: host,
        index: i,
        sym: cfg.sym,
        tf: cfg.tf,
        inds: st.inds,
        onRequestSymbol: function () { ZT.UI.openSym(App.pane().sym, 'pane'); },
        onTFChange: function (p) { App.syncPaneCfg(p); },
        onIndicators: function (p, indId) { ZT.UI.openInd(indId ? { id: indId } : null); },
        onIndsChanged: function () { App.applyPaneInds(); }
      });
      pane.el.addEventListener('pointerdown', function () { App.focusPane(i); }, true);
      pane.load();
      App.panes.push(pane);
    });
    App.activePaneIdx = U.clamp(App.activePaneIdx || 0, 0, App.panes.length - 1);
    App.focusPane(App.activePaneIdx, true);
    App.syncToolbar();
    persist();
    ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
    ZT.UI.updateMarketBar();
    ZT.UI.setAlertSymbol(st.panes[App.activePaneIdx].sym);
    if (ZT.UI.renderSignalPanel) ZT.UI.renderSignalPanel();
  };
  App.mountTab = App.mount; /* legacy alias */

  App.focusPane = function (i, force) {
    i = U.clamp(i, 0, Math.max(0, App.panes.length - 1));
    const was = App.activePaneIdx;
    App.activePaneIdx = i;
    App.panes.forEach(function (p, k) { p.el.classList.toggle('active', k === i); });
    const p = App.panes[i];
    if (!p) return;
    if (!force && was === i) { ZT.Feed.setActive(p.sym, p.tf); return; }
    ZT.Feed.setActive(p.sym, p.tf);
    ZT.UI.setAlertSymbol(p.sym);
    App.syncToolbar();
    ZT.UI.updateMarketBar();
    ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
    const b = ZT.UI.getBook();
    if (b && b.sym !== p.sym) {
      const oa = $('#obAsks'), ob = $('#obBids'), om = $('#obMid'), tl = $('#tradeList');
      if (oa) oa.innerHTML = '';
      if (ob) ob.innerHTML = '';
      if (om) om.textContent = '—';
      if (tl) tl.innerHTML = '';
    }
    ZT.Feed.refreshBook();
    ZT.Feed.tradesRest(p.sym).then(function (tr) { ZT.UI.renderTrades(p.sym, tr, true); }).catch(function () {});
    if (ZT.Signal && ZT.Signal.fetch) ZT.Signal.fetch(p.sym);
    if (ZT.UI.renderSignalPanel) ZT.UI.renderSignalPanel();
  };

  App.syncPaneCfg = function (pane) {
    const i = App.panes.indexOf(pane);
    if (i >= 0 && App.state.panes[i]) App.state.panes[i].tf = pane.tf;
    persist();
    App.syncToolbar();
    ZT.Feed.setActive(pane.sym, pane.tf);
  };

  App.setPaneTF = function (tf, notify) {
    const p = App.pane();
    if (!p) return;
    if (p.tf === tf) { App.syncToolbar(); return; }
    p.setTF(tf, notify !== false);
  };

  App.selectSymbol = function (sym, paneIdx, keepView) {
    const st = App.state;
    const i = paneIdx === undefined ? App.activePaneIdx : paneIdx;
    if (st.linked) {
      st.panes.forEach(function (cfg, k) {
        cfg.sym = sym;
        if (App.panes[k] && App.panes[k].sym !== sym) App.panes[k].setSymbol(sym);
      });
    } else {
      if (st.panes[i]) st.panes[i].sym = sym;
      if (App.panes[i] && App.panes[i].sym !== sym) {
        App.panes[i].setSymbol(sym);
      } else if (App.panes[i]) {
        App.panes[i].load();
      }
    }
    persist();
    App.syncToolbar();
    const p = App.panes[i] || App.panes[0];
    if (p) ZT.Feed.setActive(p.sym, p.tf);
    ZT.UI.updateMarketBar();
    ZT.UI.setAlertSymbol(sym);
    ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
    if ($('#symModal')) $('#symModal').hidden = true;
    if (isMobile() && !keepView) {
      App.toggleDrawer(false);
      App.syncNav('chart');
    }
    if (ZT.Signal && ZT.Signal.fetch) ZT.Signal.fetch(sym);
    if (ZT.UI.renderSignalPanel) ZT.UI.renderSignalPanel();
  };

  App.setSplit = function (n) {
    const st = App.state;
    const cur = st.panes[App.activePaneIdx] || st.panes[0];
    const next = [];
    for (let i = 0; i < n; i++) {
      next.push(st.panes[i] ? { sym: st.panes[i].sym, tf: st.panes[i].tf } : { sym: cur.sym, tf: cur.tf });
    }
    st.split = n;
    st.panes = next;
    st.mv = false; st.dual = false; st.linked = false;
    App.activePaneIdx = 0;
    App.mount();
  };

  /* 2-split preset (left 1h / right 15m, linked symbol) — like TradingView dual chart */
  App.toggleDual = function () {
    const st = App.state;
    if (st.dual && st.split === 2) { App.setSplit(1); return; }
    if (isMobile()) { App.toggleMultiview(); return; }
    const cur = st.panes[App.activePaneIdx] || st.panes[0];
    st.split = 2;
    st.dual = true; st.mv = false; st.linked = true;
    st.panes = [{ sym: cur.sym, tf: '1h' }, { sym: cur.sym, tf: '15m' }];
    App.activePaneIdx = 0;
    App.mount();
    U.toast('2분할 프리셋', cur.sym + ' · 좌 1h / 우 15m (심볼 연동)', '', 2400);
  };

  /* 4H → 1H → 15m multiview (desktop 3 columns; mobile 1-tap TF bar) */
  App.toggleMultiview = function () {
    const st = App.state;
    if ($('#detailsPop')) $('#detailsPop').hidden = true;
    if (isMobile()) {
      st.mvMobile = !st.mvMobile;
      if (st.mvMobile) {
        const p = App.pane();
        if (p && ['4h', '1h', '15m'].indexOf(p.tf) < 0) App.setPaneTF('15m', true);
      }
      App.syncMvBar();
      App.syncToolbar();
      return;
    }
    if (st.mv && st.split === 3) { App.setSplit(1); return; }
    const cur = st.panes[App.activePaneIdx] || st.panes[0];
    st.split = 3; st.mv = true; st.dual = false; st.linked = true;
    st.panes = [{ sym: cur.sym, tf: '4h' }, { sym: cur.sym, tf: '1h' }, { sym: cur.sym, tf: '15m' }];
    App.activePaneIdx = 2;
    App.mount();
    U.toast('멀티뷰', cur.sym + ' · 4H 방향 → 1H 자리 → 15m 신호', '', 2400);
  };

  /* ---------- indicators ---------- */
  App.applyPaneInds = function () {
    const p = App.pane();
    if (!p) return;
    App.state.inds = cloneInds(p.inds);
    const snapshot = ZT.normalizeInds(App.state.inds);
    App.panes.forEach(function (x) { x.setInds(snapshot); });
    persist();
    App.syncToolbar();
  };

  App.applyInds = function (list, tf) {
    const st = App.state;
    st.inds = ZT.normalizeInds(list);
    if (tf) {
      st.panes = st.panes.map(function (p) { return { sym: p.sym, tf: tf }; });
      App.mount();
    } else {
      App.panes.forEach(function (p) { p.setInds(st.inds); });
    }
    persist();
    App.syncToolbar();
    ZT.UI.updateMarketBar();
  };

  App.toggleAio = function () {
    const p = App.pane();
    if (!p) return;
    const list = cloneInds(p.inds);
    const aio = list.filter(function (i) { return i.type === 'aio'; })[0];
    if (aio) {
      aio.on = !aio.on;
      U.toast('통합지표', aio.on ? '켜짐' : '꺼짐', '', 1600);
    } else {
      list.push(ZT.newInd('aio'));
      U.toast('통합지표', '추가됨 — 핵심 레이어만 기본 ON', '', 1800);
    }
    App.applyInds(list, null);
  };

  App.presetKey = function () {
    const st = App.state;
    if (!st) return null;
    const on = (st.inds || []).filter(function (i) { return i.on; })
      .map(function (i) { return i.type; }).sort().join(',');
    const map = {
      scalp: 'scalp,sr,whale',
      swing: 'cloud,ema,sr',
      ict: 'fvg,sr',
      allinone: 'aio',
      aw: 'aw,s5',
      squeeze: 'aw,sqz',
      mytv: 'aio,bb,rsi,sma,sma,sma,sma,stoch,vwma'
    };
    const hit = Object.keys(map).filter(function (k) { return map[k] === on; })[0];
    return hit || null;
  };

  /* ---------- toolbar sync ---------- */
  App.syncMvBar = function () {
    const bar = $('#mvBar');
    if (!bar) return;
    const show = isMobile() && App.state && App.state.mvMobile;
    bar.hidden = !show;
    if (!show) return;
    const p = App.pane();
    const tf = p ? p.tf : '';
    U.$$('[data-mv]', bar).forEach(function (b) { b.classList.toggle('on', b.dataset.mv === tf); });
    const sym = $('#mvSym');
    if (sym && p) sym.textContent = p.sym + 'USDT';
  };

  App.syncToolbar = function () {
    const st = App.state;
    const p = App.pane();
    if (!st || !p) return;
    const meta = ZT.SYMBOLS[p.sym] || { color: '#8b94a6', glyph: '?' };
    const symEl = $('#mbSym');
    if (symEl) symEl.textContent = p.sym + 'USDT';
    const ico = $('#mbIco');
    if (ico) {
      ico.textContent = meta.glyph;
      ico.style.background = ZT.hexA(meta.color, 0.16);
      ico.style.color = meta.color;
    }
    U.$$('#tfGroup [data-tf]').forEach(function (b) {
      b.classList.toggle('on', b.dataset.tf === p.tf);
    });
    const mainTFs = ['15m', '1h', '4h', '1D'];
    const more = $('#tfMore');
    if (more) more.classList.toggle('on', mainTFs.indexOf(p.tf) < 0);
    const aioOn = (st.inds || []).some(function (i) { return i.type === 'aio' && i.on; });
    const aioBtn = $('#btnAio');
    if (aioBtn) aioBtn.classList.toggle('on', aioOn);
    U.$$('#splitGroup button').forEach(function (b) {
      b.classList.toggle('on', parseInt(b.dataset.split, 10) === (st.split || 1) && !st.mv && !st.dual);
    });
    const dual = $('#btnDual');
    if (dual) dual.classList.toggle('on', !!st.dual);
    const mult = $('#btnMulti');
    if (mult) mult.classList.toggle('on', !!st.mv || (isMobile() && !!st.mvMobile));
    App.syncMvBar();
  };

  function setDetails(open) {
    const dp = $('#detailsPop');
    if (!dp) return;
    dp.hidden = !open;
    const b = $('#btnDetail');
    if (b) b.classList.toggle('on', open);
    if (open) ZT.UI.updateMarketBar();
  }

  /* ---------- 신호 프리셋 적용 (기본 B: 방향 1W + 진입 1D) ---------- */
  App.applySignalPreset = function (key, opts) {
    if (!ZT.Signal) return;
    const st = ZT.Signal.save({ preset: key });
    const pre = ZT.Signal.preset(st.preset);
    if (opts && opts.setTF) {
      const p = App.pane();
      if (p && p.tf !== pre.entryTF) App.setPaneTF(pre.entryTF, true);
    }
    App.panes.forEach(function (p) {
      p._indSig = '';
      if (p.ensureDir4H) p.ensureDir4H();
      if (p.updateLegend) p.updateLegend();
      p.scheduleDraw();
    });
    if (ZT.UI.syncSettingsUI) ZT.UI.syncSettingsUI();
    if (ZT.UI.renderSignalPanel) ZT.UI.renderSignalPanel();
  };

  /* ---------- panels & mobile chrome ---------- */
  App.setPanel = function (name) {
    App.panel = name;
    U.$$('.prail').forEach(function (b) { b.classList.toggle('on', b.dataset.panel === name); });
    U.$$('#panelBody .panel').forEach(function (p) { p.hidden = p.dataset.panel !== name; });
    if (name === 'alerts') ZT.UI.renderAlerts();
    if (name === 'signal' && ZT.UI.renderSignalPanel) ZT.UI.renderSignalPanel();
    if (name === 'book') {
      const p = App.pane();
      if (p) {
        ZT.Feed.refreshBook();
        ZT.Feed.tradesRest(p.sym).then(function (t) { ZT.UI.renderTrades(p.sym, t, true); }).catch(function () {});
      }
    }
    if (isMobile()) App.syncNav(name);
  };

  App.toggleDrawer = function (force) {
    const sb = $('#sidebar');
    const open = force === undefined ? !sb.classList.contains('mobile-open') : force;
    sb.classList.toggle('mobile-open', open);
    const sc = $('#scrim');
    if (sc) sc.classList.toggle('show', open && isMobile());
    return open;
  };

  App.syncNav = function (view) {
    U.$$('#bottomNav button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.view === view);
    });
    App._view = view;
  };

  App.setView = function (view) {
    if (view === 'chart') {
      if (isMobile()) App.toggleDrawer(false);
      App.syncNav('chart');
      return;
    }
    if (view === 'settings') {
      App.syncNav('settings');
      ZT.UI.openSettings();
      return;
    }
    App.setPanel(view);
    if (isMobile()) App.toggleDrawer(true);
    App.syncNav(view);
  };

  /* 설정 시트가 닫히면 모바일 하단 탭 표시를 되돌린다 */
  App.onModalClosed = function (id) {
    if (id === 'setModal' && App._view === 'settings') App.syncNav('chart');
  };

  /* ---------- drawing rail ---------- */
  function isRailOpen() { return $('#toolrail').classList.contains('open'); }
  function setRail(open) {
    const rail = $('#toolrail');
    rail.classList.toggle('open', open);
    const fab = $('#drawFab');
    if (fab) fab.classList.toggle('on', open);
  }

  function bindTools() {
    U.$$('#toolrail .tool').forEach(function (b) {
      b.addEventListener('click', function () {
        const t = b.dataset.tool;
        const pane = App.pane();
        if (!pane) return;
        if (t === 'clear') {
          pane.clearDrawings();
          U.toast('작도 삭제', pane.sym + ' ' + pane.tf + ' 작도를 모두 지웠습니다.');
          if (isMobile()) setRail(false);
          return;
        }
        if (t === 'magnet') {
          pane.magnet = !pane.magnet;
          b.classList.toggle('on', pane.magnet);
          return;
        }
        if (t === 'cross') {
          pane.setTool(null);
          U.$$('#toolrail .tool').forEach(function (x) { x.classList.remove('on'); });
          b.classList.add('on');
          if (isMobile()) setRail(false);
          return;
        }
        const on = b.classList.contains('on');
        U.$$('#toolrail .tool').forEach(function (x) { x.classList.remove('on'); });
        if (on) { pane.setTool(null); if (isMobile()) setRail(false); return; }
        b.classList.add('on');
        pane.setTool(t);
        U.toast('그리기 도구', t === 'trend' ? '차트에서 두 점을 찍어 추세선을 그립니다.' :
          t === 'hline' ? '차트를 클릭해 수평선을 놓습니다.' :
            '두 점을 찍으면 피보나치 되돌림 레벨이 생성됩니다.', '', 2600);
        if (isMobile()) setRail(false);
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        const p = App.pane();
        if (p) { p.setTool(null); p.pending = null; p.scheduleDraw(); }
        U.$$('#toolrail .tool').forEach(function (x) { x.classList.remove('on'); });
        setRail(false);
        setDetails(false);
        const tm = $('#tfMenu'); if (tm) tm.hidden = true;
      }
    });
    U.on($('#drawFab'), 'click', function () { setRail(!isRailOpen()); });
    U.on($('#drawClose'), 'click', function () { setRail(false); });
  }

  /* ---------- feed wiring ---------- */
  function bindFeed() {
    const F = ZT.Feed;
    F.on('snapshot', function () {
      ZT.UI.updateMarketBar();
      ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
      if (App.panes[0] && App.panes[0].refreshLegend) App.panes.forEach(function (p) { p.refreshLegend(); });
      if ($('#symModal') && !$('#symModal').hidden) ZT.UI.renderSymList($('#symSearch').value);
      if (ZT.UI.renderSignalPanel) ZT.UI.renderSignalPanel();
    });
    F.on('upbit', function () { ZT.UI.updateMarketBar(); ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : ''); });
    F.on('fx', function () { ZT.UI.updateMarketBar(); });
    F.on('stat', function () { ZT.UI.updateMarketBar(); });
    let lastWatchPaint = 0;
    F.on('tick', function (sym) {
      const p = App.pane();
      if (p && p.sym === sym) ZT.UI.updateMarketBar();
      const now = Date.now();
      if (now - lastWatchPaint > 1600) {
        lastWatchPaint = now;
        ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
        if ($('#symModal') && !$('#symModal').hidden) ZT.UI.renderSymList($('#symSearch').value);
      }
    });
    F.on('live', function (ok) { ZT.UI.setLive(ok); });
    F.on('candle', function (sym, tf, c) {
      App.panes.forEach(function (p) {
        if (p.sym === sym && p.tf === tf) p.updateLast(c);
      });
      if (App.pane() && App.pane().sym === sym) {
        ZT.UI.tickFundingCd();
        ZT.UI.checkAlerts();
        if (ZT.UI.tickSignalPanel) ZT.UI.tickSignalPanel();
      }
    });
    F.on('book', function (sym, data) { ZT.UI.renderBook(sym, data); });
    F.on('trades', function (sym, rows) { ZT.UI.renderTrades(sym, rows, false); });
  }

  /* ---------- toolbar & chrome wiring ---------- */
  function bindChrome() {
    /* symbol button */
    U.on($('#symBtn'), 'click', function () { ZT.UI.openSym(App.pane().sym, 'pane'); });

    /* timeframe buttons + more dropdown */
    const tfGroup = $('#tfGroup');
    U.on(tfGroup, 'click', function (e) {
      const more = e.target.closest('#tfMore');
      const menu = $('#tfMenu');
      if (more) {
        menu.hidden = !menu.hidden;
        return;
      }
      const b = e.target.closest('[data-tf]');
      if (!b) return;
      menu.hidden = true;
      App.setPaneTF(b.dataset.tf, true);
    });

    U.on($('#btnInd'), 'click', function () { ZT.UI.openInd(); });
    U.on($('#btnAio'), 'click', function () { App.toggleAio(); });
    U.on($('#btnAlerts'), 'click', function () {
      if (isMobile()) App.setView('alerts');
      else App.setPanel('alerts');
    });
    U.on($('#btnDetail'), 'click', function () {
      const dp = $('#detailsPop');
      setDetails(dp.hidden);
    });
    U.on($('#btnSettings'), 'click', function () { ZT.UI.openSettings(); });
    U.on($('#btnShot'), 'click', function () { const p = App.pane(); if (p) p.snapshot(); });
    U.$$('#splitGroup button').forEach(function (b) {
      b.addEventListener('click', function () { App.setSplit(parseInt(b.dataset.split, 10)); });
    });
    U.on($('#btnDual'), 'click', function () { App.toggleDual(); });
    U.on($('#btnMulti'), 'click', function () { App.toggleMultiview(); });

    /* details sheet buttons */
    U.on($('#dpMulti'), 'click', function () { App.toggleMultiview(); });
    U.on($('#dpWatch'), 'click', function () { setDetails(false); App.setView('watch'); });
    U.on($('#dpBook'), 'click', function () { setDetails(false); App.setView('book'); });
    U.on($('#dpSettings'), 'click', function () { setDetails(false); ZT.UI.openSettings(); });

    /* mobile multiview 1-tap bar */
    U.on($('#mvBar'), 'click', function (e) {
      const b = e.target.closest('[data-mv]');
      if (b) { App.setPaneTF(b.dataset.mv, true); return; }
      if (e.target.closest('#mvClose')) {
        App.state.mvMobile = false;
        persist();
        App.syncMvBar();
        App.syncToolbar();
      }
    });

    /* click outside closes popovers */
    document.addEventListener('pointerdown', function (e) {
      const dp = $('#detailsPop');
      if (dp && !dp.hidden) {
        if (!e.target.closest('#detailsPop') && !e.target.closest('#btnDetail')) setDetails(false);
      }
      const menu = $('#tfMenu');
      if (menu && !menu.hidden) {
        if (!e.target.closest('#tfGroup')) menu.hidden = true;
      }
    });

    /* mobile bottom tabs */
    U.$$('#bottomNav button').forEach(function (b) {
      b.addEventListener('click', function () { App.setView(b.dataset.view); });
    });
    U.$$('.prail[data-panel]').forEach(function (b) {
      b.addEventListener('click', function () { App.setPanel(b.dataset.panel); });
    });
    U.on($('#scrim'), 'click', function () { App.toggleDrawer(false); App.syncNav('chart'); });
    U.on($('#sbClose'), 'click', function () { App.toggleDrawer(false); App.syncNav('chart'); });

    App.setPanel('signal');

    /* keyboard shortcuts: 1..7 timeframes */
    document.addEventListener('keydown', function (e) {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
      const map = { '1': '1m', '5': '5m', '2': '15m', '3': '1h', '4': '4h', '6': '1D', '7': '1W' };
      if (map[e.key]) App.setPaneTF(map[e.key], true);
    });

    let wasMobile = isMobile();
    window.addEventListener('resize', function () {
      const now = isMobile();
      if (wasMobile !== now) {
        wasMobile = now;
        if (!now) {
          const sb = $('#sidebar');
          if (sb) sb.classList.remove('mobile-open');
          const sc = $('#scrim');
          if (sc) sc.classList.remove('show');
          setRail(false);
          App.syncNav('chart');
        }
        App.syncToolbar();
      }
      App.panes.forEach(function (p) { p.resize(); });
    });
  }

  /* ---------- timers ---------- */
  function startTimers() {
    setInterval(function () { ZT.UI.tickFundingCd(); }, 1000);
    /* redraw overlays every second so the candle-close countdown stays live */
    setInterval(function () {
      if (document.hidden) return;
      App.panes.forEach(function (p) { p.scheduleDraw(); });
    }, 1000);
    setInterval(function () {
      if (document.hidden) return;
      ZT.UI.updateMarketBar();
    }, 3000);
    setInterval(function () {
      if (document.hidden) return;
      ZT.UI.checkAlerts();
    }, 4000);
    /* 신호 마감 감시 — 20초마다 (봉 마감 확정 + 방향 일치일 때 1회 알림) */
    setInterval(function () {
      if (document.hidden) return;
      if (ZT.Signal) ZT.Signal.check();
    }, 20000);
    setTimeout(function () { if (ZT.Signal) ZT.Signal.check(); }, 3500);
    /* BTC 1D AW regime refresh (silent when offline) */
    setInterval(function () {
      if (document.hidden || !ZT.Regime) return;
      ZT.Regime.load(false, function () { App.panes.forEach(function (p) { p.recompute(); p.scheduleDraw(); }); });
    }, 15 * 60 * 1000);
    ZT.UI.startScanLoop();
  }

  /* ---------- boot ---------- */
  function boot() {
    if (!window.LightweightCharts) {
      document.body.insertAdjacentHTML('afterbegin',
        '<div style="position:fixed;top:0;left:0;right:0;z-index:999;background:#3a1a1a;color:#ffb4b4;padding:8px 12px;font:12px sans-serif">' +
        '차트 라이브러리(lightweight-charts)를 CDN에서 불러오지 못했습니다. 네트워크를 확인하고 새로고침하세요.</div>');
      return;
    }
    loadState();
    ZT.UI.init(App);
    bindChrome();
    bindTools();
    bindFeed();

    App.mount();
    if (isMobile()) App.setView('signal');
    else App.syncNav('chart');
    startTimers();
    ZT.UI.setLive(false);

    ZT.Feed.init().then(function () {
      App.ready = true;
      ZT.UI.updateMarketBar();
      ZT.UI.renderWatch('');
      ZT.UI.renderSymList('');
      ZT.Feed.start();
      const p = App.pane();
      if (p) {
        ZT.Feed.setActive(p.sym, p.tf);
        ZT.Feed.refreshBook();
        ZT.Feed.tradesRest(p.sym).then(function (tr) { ZT.UI.renderTrades(p.sym, tr, true); }).catch(function () {});
        if (ZT.Signal && ZT.Signal.fetch) ZT.Signal.fetch(p.sym);
      }
      if (ZT.UI.renderSignalPanel) ZT.UI.renderSignalPanel();
      if (ZT.Regime) {
        ZT.Regime.load(false, function () {
          App.panes.forEach(function (x) { x.recompute(); x.scheduleDraw(); });
        });
      }
    }).catch(function () {
      U.toast('데이터 연결 실패', '공개 시장 데이터에 연결하지 못했습니다. 네트워크를 확인하세요.', 'err', 8000);
    });

    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      let swReg = null;
      const checkUpdate = function () {
        if (swReg && swReg.update) swReg.update().catch(function () { /* ignore */ });
      };
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
          swReg = reg;
          checkUpdate();
        }).catch(function () { /* offline only */ });
      });
      /* back from background (iPhone PWA): check for a newer sw.js so the fresh build loads right away.
         The one-time reload on controllerchange is hooked in index.html so it works even when an old JS bundle is cached. */
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) checkUpdate();
      });
      window.ZTAppCheckUpdate = checkUpdate;
    }
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        ZT.UI.updateMarketBar();
        ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
        App.panes.forEach(function (p) { p.scheduleDraw(); });
        if (ZT.Signal) ZT.Signal.check();
        if (ZT.UI.renderSignalPanel) ZT.UI.renderSignalPanel();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
