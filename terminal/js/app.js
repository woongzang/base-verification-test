/* ============================================================
   Zetro Terminal — app.js
   workspace tabs · panes · wiring · PWA
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;
  const U = ZT.util;
  const $ = U.$;

  const DEFAULT_IND = { cloud: true, signals: true, levels: true, whale: true, fvg: false };

  const App = {
    tabs: [],
    activeTab: 0,
    activePaneIdx: 0,
    panes: [],
    panel: 'watch',
    ready: false
  };
  ZT.App = App;

  /* ---------------- tab model ---------------- */
  function newId() { return 't' + Math.random().toString(36).slice(2, 7); }

  function defaultTabs() {
    return [
      { id: newId(), name: 'Single chart', icon: '#f7931a', split: 1,
        panes: [{ sym: 'BTC', tf: '5m' }], ind: Object.assign({}, DEFAULT_IND) },
      { id: newId(), name: 'Bitcoin split', icon: '#f7931a', split: 2,
        panes: [{ sym: 'BTC', tf: '5m' }, { sym: 'BTC', tf: '1h' }], ind: Object.assign({}, DEFAULT_IND) },
      { id: newId(), name: 'Altcoin split', icon: '#8b7bff', split: 4,
        panes: [{ sym: 'ETH', tf: '5m' }, { sym: 'SOL', tf: '5m' }, { sym: 'XRP', tf: '15m' }, { sym: 'DOGE', tf: '15m' }],
        ind: Object.assign({}, DEFAULT_IND) },
      { id: newId(), name: 'BTC 5m scalp', icon: '#26a69a', split: 1,
        panes: [{ sym: 'BTC', tf: '5m' }],
        ind: { cloud: false, signals: true, levels: true, whale: true, fvg: false } }
    ];
  }

  function loadState() {
    const saved = ZT.store.get('ws', null);
    if (saved && Array.isArray(saved.tabs) && saved.tabs.length) {
      App.tabs = saved.tabs.map(function (t) {
        return {
          id: t.id || newId(),
          name: t.name || 'Chart',
          icon: t.icon || '#3d7eff',
          split: t.split || 1,
          panes: (t.panes && t.panes.length ? t.panes : [{ sym: 'BTC', tf: '5m' }]).map(function (p) {
            return { sym: p.sym || 'BTC', tf: p.tf || '5m' };
          }),
          ind: Object.assign({}, DEFAULT_IND, t.ind || {})
        };
      });
      App.activeTab = U.clamp(saved.active || 0, 0, App.tabs.length - 1);
    } else {
      App.tabs = defaultTabs();
      App.activeTab = 0;
    }
  }

  function persist() {
    ZT.store.set('ws', {
      tabs: App.tabs.map(function (t) {
        return { id: t.id, name: t.name, icon: t.icon, split: t.split, panes: t.panes, ind: t.ind };
      }),
      active: App.activeTab
    });
  }

  App.tab = function () { return App.tabs[App.activeTab]; };
  App.pane = function () {
    return App.panes[App.activePaneIdx] || App.panes[0] || null;
  };

  /* ---------------- tabs UI ---------------- */
  App.renderTabs = function () {
    const wrap = $('#wsTabs');
    const cur = App.tab();
    wrap.innerHTML = App.tabs.map(function (t, i) {
      return '<button class="wtab' + (i === App.activeTab ? ' on' : '') + '" data-tab="' + i + '" title="' + U.esc(t.name) + '">' +
        '<span class="wt-ico" style="background:' + (t.icon || '#3d7eff') + '"></span>' +
        '<span class="wt-txt">' + U.esc(t.name) + '</span>' +
        '<span class="wt-x" data-close="' + i + '">✕</span></button>';
    }).join('');
    U.$$('.wtab', wrap).forEach(function (b) {
      b.addEventListener('click', function (e) {
        if (e.target.dataset.close !== undefined) return;
        App.mountTab(parseInt(b.dataset.tab, 10));
      });
      b.addEventListener('dblclick', function () {
        const t = App.tabs[parseInt(b.dataset.tab, 10)];
        const name = window.prompt('워크스페이스 이름', t.name);
        if (name) { t.name = name.slice(0, 24); persist(); App.renderTabs(); }
      });
    });
    U.$$('.wt-x', wrap).forEach(function (x) {
      x.addEventListener('click', function (e) {
        e.stopPropagation();
        const i = parseInt(x.dataset.close, 10);
        if (App.tabs.length <= 1) { U.toast('삭제 불가', '워크스페이스는 최소 1개가 필요합니다.', 'err'); return; }
        App.tabs.splice(i, 1);
        const next = U.clamp(App.activeTab, 0, App.tabs.length - 1);
        App.activeTab = next;
        persist();
        App.renderTabs();
        App.mountTab(next);
      });
    });
  };

  /* ---------------- panes ---------------- */
  App.mountTab = function (idx) {
    App.activeTab = idx;
    App.activePaneIdx = 0;
    const tab = App.tab();
    const host = $('#panes');
    App.panes.forEach(function (p) { p.destroy(); });
    App.panes = [];
    host.className = 'panes split-' + (tab.split || 1);
    host.innerHTML = '';
    tab.panes.forEach(function (cfg, i) {
      const pane = new ZT.ChartPane({
        container: host,
        index: i,
        sym: cfg.sym,
        tf: cfg.tf,
        indicators: tab.ind,
        onRequestSymbol: function (p) { ZT.UI.openSym(p.sym, 'pane'); },
        onTFChange: function (p) { App.syncPaneCfg(p); },
        onIndicators: function () { ZT.UI.openInd(); }
      });
      pane.el.addEventListener('pointerdown', function () { App.focusPane(i); }, true);
      pane.load();
      App.panes.push(pane);
    });
    // split buttons state
    U.$$('#splitGroup button').forEach(function (b) {
      b.classList.toggle('on', parseInt(b.dataset.split, 10) === (tab.split || 1));
    });
    App.focusPane(0);
    App.renderTabs();
    persist();
    ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
    ZT.UI.updateMarketBar();
    ZT.UI.setAlertSymbol(tab.panes[0].sym);
  };

  App.focusPane = function (i) {
    if (i === App.activePaneIdx && App.panes[i]) {
      const p = App.panes[i];
      ZT.Feed.setActive(p.sym, p.tf);
      return;
    }
    App.activePaneIdx = i;
    const p = App.panes[i];
    if (!p) return;
    ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
    ZT.UI.updateMarketBar();
    ZT.UI.setAlertSymbol(p.sym);
    ZT.Feed.setActive(p.sym, p.tf);
    // refresh the book panel for the new symbol
    const b = ZT.UI.getBook();
    if (b && b.sym !== p.sym) {
      $('#obAsks').innerHTML = '';
      $('#obBids').innerHTML = '';
      $('#obMid').textContent = '—';
      $('#tradeList').innerHTML = '';
    }
    ZT.Feed.refreshBook();
    ZT.Feed.tradesRest(p.sym).then(function (tr) { ZT.UI.renderTrades(p.sym, tr, true); }).catch(function () {});
  };

  App.syncPaneCfg = function (pane) {
    const tab = App.tab();
    const i = App.panes.indexOf(pane);
    if (i >= 0 && tab.panes[i]) tab.panes[i].tf = pane.tf;
    persist();
    ZT.Feed.setActive(pane.sym, pane.tf);
  };

  App.selectSymbol = function (sym, paneIdx) {
    const i = paneIdx === undefined ? App.activePaneIdx : paneIdx;
    const pane = App.panes[i];
    if (!pane) return;
    App.activePaneIdx = i;
    const tab = App.tab();
    if (tab.panes[i]) tab.panes[i].sym = sym;
    pane.setSymbol(sym);
    persist();
    ZT.Feed.setActive(pane.sym, pane.tf);
    ZT.UI.updateMarketBar();
    ZT.UI.setAlertSymbol(sym);
    ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
    const $v = $('#afValue');
    const t = ZT.Feed.tickers[sym];
    if ($v && t && !$v.value) $v.placeholder = '가격 (현재 ' + U.fmtPrice(t.last) + ')';
    if ($('#symModal')) $('#symModal').hidden = true;
  };

  App.setSplit = function (n) {
    const tab = App.tab();
    const base = tab.panes[0] || { sym: 'BTC', tf: '5m' };
    const cur = tab.panes[App.activePaneIdx] || base;
    const next = [];
    for (let i = 0; i < n; i++) {
      next.push(tab.panes[i] ? { sym: tab.panes[i].sym, tf: tab.panes[i].tf }
        : { sym: cur.sym, tf: cur.tf });
    }
    tab.split = n;
    tab.panes = next;
    App.mountTab(App.activeTab);
  };

  App.persistIndicators = function () {
    const tab = App.tab();
    const p = App.pane();
    if (!tab || !p) return;
    tab.ind = Object.assign({}, p.indicators);
    App.panes.forEach(function (x) { x.indicators = Object.assign({}, tab.ind); x.recompute(); x.scheduleDraw(); });
    persist();
  };

  App.applyIndicators = function (ind, tf) {
    const tab = App.tab();
    tab.ind = Object.assign({}, DEFAULT_IND, ind);
    if (tf) {
      tab.panes = tab.panes.map(function (p) { return { sym: p.sym, tf: tf }; });
      App.mountTab(App.activeTab);
      U.$$('.tf-row button', $('#panes')).forEach(function (b) {
        b.classList.toggle('on', b.dataset.tf === tf);
      });
    } else {
      App.panes.forEach(function (p) {
        p.indicators = Object.assign({}, tab.ind);
        p.recompute();
        p.updateMarkers();
        p.scheduleDraw();
      });
      persist();
    }
    ZT.UI.updateMarketBar();
  };

  /* ---------------- panels ---------------- */
  App.setPanel = function (name) {
    App.panel = name;
    U.$$('.prail').forEach(function (b) { b.classList.toggle('on', b.dataset.panel === name); });
    U.$$('#panelBody .panel').forEach(function (p) { p.hidden = p.dataset.panel !== name; });
    if (name === 'scan') ZT.UI.renderScan();
    if (name === 'alerts') ZT.UI.renderAlerts();
    if (name === 'book') {
      const p = App.pane();
      if (p) {
        ZT.Feed.refreshBook();
        ZT.Feed.tradesRest(p.sym).then(function (t) { ZT.UI.renderTrades(p.sym, t, true); }).catch(function () {});
      }
    }
    if (name === 'info') ZT.UI.updateMarketBar();
    // mobile: keep the drawer open after switching
  };

  function foldPanel(force) {
    const sb = $('#sidebar');
    const mobile = window.innerWidth <= 880;
    if (mobile) {
      const open = force === undefined ? !sb.classList.contains('mobile-open') : force;
      sb.classList.toggle('mobile-open', open);
      $('#scrim').classList.toggle('show', open);
      return;
    }
    sb.classList.toggle('folded', force === undefined ? !sb.classList.contains('folded') : !force);
  }

  /* ---------------- tools ---------------- */
  function bindTools() {
    U.$$('#toolrail .tool').forEach(function (b) {
      b.addEventListener('click', function () {
        const t = b.dataset.tool;
        const pane = App.pane();
        if (!pane) return;
        if (t === 'panel') { foldPanel(); return; }
        if (t === 'clear') {
          pane.clearDrawings();
          U.toast('작도 삭제', pane.sym + ' ' + pane.tf + ' 작도를 모두 지웠습니다.');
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
          return;
        }
        const on = b.classList.contains('on');
        U.$$('#toolrail .tool').forEach(function (x) { x.classList.remove('on'); });
        if (on) { pane.setTool(null); return; }
        b.classList.add('on');
        pane.setTool(t);
        U.toast('그리기 도구', t === 'trend' ? '차트에서 두 점을 찍어 추세선을 그립니다.' :
          t === 'hline' ? '차트를 클릭해 수평선을 놓습니다.' :
            '두 점을 찍으면 피보나치 되돌림 레벨이 생성됩니다.', '', 3000);
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        const p = App.pane();
        if (p) { p.setTool(null); p.pending = null; p.scheduleDraw(); }
        U.$$('#toolrail .tool').forEach(function (x) { x.classList.remove('on'); });
      }
    });
  }

  /* ---------------- pane → indicator modal live refresh ---------------- */
  let indRefresh = 0;
  ZT.onPaneData = function (pane) {
    if (pane !== App.pane()) return;
    const m = $('#indModal');
    if (!m || m.hidden) return;
    clearTimeout(indRefresh);
    indRefresh = setTimeout(function () { ZT.UI.renderIndModal(); }, 300);
  };

  /* ---------------- feed wiring ---------------- */
  function bindFeed() {
    const F = ZT.Feed;
    F.on('snapshot', function () {
      ZT.UI.updateMarketBar();
      ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
      ZT.UI.updateTicker();
      if (!$('#symModal').hidden) ZT.UI.renderSymList($('#symSearch').value);
    });
    F.on('upbit', function () {
      ZT.UI.updateTicker();
      ZT.UI.updateMarketBar();
    });
    F.on('fx', function () { ZT.UI.updateMarketBar(); ZT.UI.updateTicker(); });
    F.on('stat', function () { ZT.UI.updateMarketBar(); });
    F.on('tick', function (sym) {
      const p = App.pane();
      if (p && p.sym === sym) ZT.UI.updateMarketBar();
    });
    F.on('live', function (ok) { ZT.UI.setLive(ok); });
    F.on('candle', function (sym, tf, c) {
      App.panes.forEach(function (p) {
        if (p.sym === sym && p.tf === tf) p.updateLast(c);
      });
      if (App.pane() && App.pane().sym === sym) {
        ZT.UI.tickFundingCd();
        ZT.UI.checkAlerts();
      }
    });
    F.on('book', function (sym, data) { ZT.UI.renderBook(sym, data); });
    F.on('trades', function (sym, rows) {
      ZT.UI.renderTrades(sym, rows, false);
    });
  }

  /* ---------------- top bar / static wiring ---------------- */
  function bindChrome() {
    U.on($('#tabAdd'), 'click', function () {
      const p = App.pane();
      const tab = {
        id: newId(),
        name: (p ? p.sym + ' ' + p.tf : 'Custom') + ' ' + (App.tabs.length + 1),
        icon: '#3d7eff',
        split: 1,
        panes: [{ sym: p ? p.sym : 'BTC', tf: p ? p.tf : '5m' }],
        ind: Object.assign({}, App.tab().ind)
      };
      App.tabs.push(tab);
      persist();
      App.mountTab(App.tabs.length - 1);
      U.toast('워크스페이스 추가', tab.name + ' — 탭 이름은 더블클릭으로 변경할 수 있습니다.');
    });

    U.$$('#splitGroup button').forEach(function (b) {
      b.addEventListener('click', function () { App.setSplit(parseInt(b.dataset.split, 10)); });
    });
    U.on($('#btnInd'), 'click', function () { ZT.UI.openInd(); });
    U.on($('#symBtn'), 'click', function () { ZT.UI.openSym(App.pane().sym, 'pane'); });
    U.on($('#btnPanel'), 'click', function () { foldPanel(); });
    U.on($('#toolPanelMobile'), 'click', function () { foldPanel(); });
    U.on($('#scrim'), 'click', function () { foldPanel(false); });
    U.on($('#sbClose'), 'click', function () { foldPanel(false); });
    U.on($('#btnFull'), 'click', function () {
      try {
        if (!document.fullscreenElement) document.documentElement.requestFullscreen();
        else document.exitFullscreen();
      } catch (e) { /* ignore */ }
    });
    U.on($('#btnSound'), 'click', function () {
      ZT.state.sound = !ZT.state.sound;
      ZT.store.set('sound', ZT.state.sound);
      this.classList.toggle('on', ZT.state.sound);
      if (ZT.state.sound) U.beep(880, 0.15, 0.05);
      U.toast('알림음', ZT.state.sound ? '켜짐' : '꺼짐');
    });
    $('#btnSound').classList.toggle('on', ZT.state.sound);

    U.$$('.prail').forEach(function (b) {
      b.addEventListener('click', function () { App.setPanel(b.dataset.panel); });
    });
    App.setPanel('watch');

    // settings
    const sw = $('#setSound');
    if (sw) {
      sw.classList.toggle('on', ZT.state.sound);
      sw.addEventListener('click', function () {
        ZT.state.sound = !ZT.state.sound;
        ZT.store.set('sound', ZT.state.sound);
        sw.classList.toggle('on', ZT.state.sound);
        $('#btnSound').classList.toggle('on', ZT.state.sound);
      });
    }
    U.on($('#setNotif'), 'click', function () {
      if (!('Notification' in window)) { U.toast('알림 미지원', '이 브라우저는 알림을 지원하지 않습니다.', 'err'); return; }
      Notification.requestPermission().then(function (p) {
        $('#notifState').textContent = p;
        U.toast('브라우저 알림', p === 'granted' ? '알림이 허용되었습니다.' : '알림이 허용되지 않았습니다. 알림음과 화면 메시지만 표시됩니다.');
      });
    });
    if ('Notification' in window) $('#notifState').textContent = Notification.permission;
    U.on($('#setRate'), 'change', function () {
      ZT.Feed.rate = parseInt(this.value, 10);
      if (ZT.Feed.setRate) ZT.Feed.setRate(ZT.Feed.rate);
    });
    const cd = $('#setClearDraw');
    if (cd) cd.addEventListener('click', function () {
      App.panes.forEach(function (p) { p.clearDrawings(); });
      U.toast('작도 삭제', '모든 차트의 작도를 지웠습니다.');
    });
    U.on($('#setReset'), 'click', function () {
      ['ws', 'alerts', 'stars', 'draw.BTC.5m'].forEach(function (k) { ZT.store.del(k); });
      try {
        Object.keys(localStorage).forEach(function (k) {
          if (k.indexOf('zt.') === 0) localStorage.removeItem(k);
        });
      } catch (e) { /* ignore */ }
      location.reload();
    });

    // keyboard: timeframe on number keys like TradingView
    document.addEventListener('keydown', function (e) {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      const map = { '1': '1m', '5': '5m', '2': '15m', '3': '1h', '4': '4h', '6': '1D', '7': '1W' };
      if (map[e.key]) {
        const p = App.pane();
        if (p) { p.setTF(map[e.key], true); }
      }
    });

    window.addEventListener('resize', function () {
      if (window.innerWidth > 880) {
        $('#sidebar').classList.remove('mobile-open');
        $('#scrim').classList.remove('show');
      }
    });
  }

  /* ---------------- timers ---------------- */
  function startTimers() {
    setInterval(function () { ZT.UI.tickClock(); }, 1000);
    setInterval(function () { ZT.UI.tickFundingCd(); }, 1000);
    setInterval(function () {
      if (document.hidden) return;
      ZT.UI.updateMarketBar();
    }, 3000);
    setInterval(function () {
      if (document.hidden) return;
      ZT.UI.checkAlerts();
    }, 4000);
    setInterval(function () {
      if (document.hidden) return;
      ZT.UI.updateTicker();
      ZT.UI.tickFundingCd();
    }, 7000);
    ZT.UI.tickClock();
    ZT.UI.startScanLoop();
  }

  /* ---------------- boot ---------------- */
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

    App.mountTab(App.activeTab);
    startTimers();
    ZT.UI.updateTicker();
    ZT.UI.setLive(false);

    ZT.Feed.init().then(function () {
      App.ready = true;
      ZT.UI.updateMarketBar();
      ZT.UI.renderWatch('');
      ZT.UI.renderSymList('');
      ZT.Feed.start();
      ZT.Feed.setActive(App.pane().sym, App.pane().tf);
      ZT.Feed.refreshBook();
      ZT.Feed.tradesRest(App.pane().sym).then(function (tr) { ZT.UI.renderTrades(App.pane().sym, tr, true); }).catch(function () {});
      // warm the screener once the panel is opened
      setTimeout(function () {
        if (App.panel === 'scan') ZT.UI.renderScan();
      }, 800);
    }).catch(function () {
      U.toast('데이터 연결 실패', '공개 시장 데이터에 연결하지 못했습니다. 네트워크를 확인하세요.', 'err', 8000);
    });

    // PWA
    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () { /* offline only */ });
      });
    }
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        ZT.UI.updateMarketBar();
        ZT.UI.updateTicker();
        ZT.UI.renderWatch($('#watchSearch') ? $('#watchSearch').value : '');
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
