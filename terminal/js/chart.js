/* ============================================================
   Zetro Terminal — chart.js
   lightweight-charts pane + custom overlay engine
   user-managed EMA/SMA/BB/cloud/signals/S-R/whale/FVG
   + RSI / MACD sub-chart panels
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;
  const U = ZT.util;
  const TYPES = ZT.IND_TYPES;

  function precisionFor(p) {
    const a = Math.abs(p || 1);
    if (a >= 1000) return 2;
    if (a >= 1) return 3;
    if (a >= 0.1) return 4;
    if (a >= 0.01) return 5;
    if (a >= 0.0001) return 6;
    return 8;
  }

  function hexA(hex, a) {
    const h = (hex || '#8b94a6').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(function (c) { return c + c; }).join('') : h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function lineOpts(color, width, dash) {
    return {
      color: color,
      lineWidth: width || 1.2,
      lineStyle: dash ? 2 : 0,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      crosshairMarkerRadius: 2
    };
  }

  function toData(candles, values) {
    const out = [];
    for (let i = 0; i < values.length && i < candles.length; i++) {
      if (values[i] === null || values[i] === undefined || !isFinite(values[i])) continue;
      out.push({ time: candles[i].time, value: values[i] });
    }
    return out;
  }

  class ChartPane {
    constructor(opts) {
      this.opts = opts;
      this.idx = opts.index || 0;
      this.sym = opts.sym || 'BTC';
      this.tf = opts.tf || '5m';
      this.inds = ZT.normalizeInds(opts.inds);
      this.candles = [];
      this.lineSeries = [];
      this.subs = [];
      this.drawings = this.loadDrawings();
      this.tool = null;
      this.pending = null;
      this.token = 0;
      this._raf = 0;
      this.build();
    }

    /* ---------------- DOM ---------------- */
    build() {
      const self = this;
      const root = U.el('div', 'pane');
      root.dataset.idx = this.idx;
      const meta = ZT.SYMBOLS[this.sym] || { color: '#8b94a6', glyph: '?' };

      root.innerHTML =
        '<div class="pane-head">' +
          '<button class="pane-sym" data-act="sym"><span class="ps-ico" style="background:' + hexA(meta.color, .16) +
            ';color:' + meta.color + '">' + U.esc(meta.glyph) + '</span>' + U.esc(this.sym) + '<em>perp</em></button>' +
          '<div class="tf-row">' +
            ZT.TFS.map(function (t) {
              return '<button data-tf="' + t.id + '"' + (t.id === self.tf ? ' class="on"' : '') + '>' + t.label + '</button>';
            }).join('') +
          '</div>' +
          '<div class="pane-tools">' +
            '<button class="ptool accent" data-act="ind" title="지표 매니저">★<span>지표</span><em class="ptool-n" data-indcount>0</em></button>' +
            '<button class="ptool" data-act="shot" title="화면 캡처">⤓<span>저장</span></button>' +
          '</div>' +
        '</div>' +
        '<div class="chart-body">' +
          '<div class="pane-legend"><span class="lg-ohlc"></span><span class="lg-chips"></span></div>' +
          '<div class="chart-host"></div>' +
          '<canvas class="overlay-canvas"></canvas>' +
          '<div class="pane-badge">ZETRO · FREE</div>' +
          '<div class="pane-empty">불러오는 중…</div>' +
        '</div>' +
        '<div class="subcharts empty"></div>';

      this.el = root;
      this.legendEl = root.querySelector('.pane-legend');
      this.ohlcEl = root.querySelector('.lg-ohlc');
      this.chipsEl = root.querySelector('.lg-chips');
      this.bodyEl = root.querySelector('.chart-body');
      this.host = root.querySelector('.chart-host');
      this.canvas = root.querySelector('.overlay-canvas');
      this.emptyEl = root.querySelector('.pane-empty');
      this.subHost = root.querySelector('.subcharts');
      this.opts.container.appendChild(root);

      root.querySelector('[data-act="sym"]').addEventListener('click', function () {
        if (self.opts.onRequestSymbol) self.opts.onRequestSymbol(self);
      });
      root.querySelector('[data-act="ind"]').addEventListener('click', function () {
        if (self.opts.onIndicators) self.opts.onIndicators(self);
      });
      root.querySelector('[data-act="shot"]').addEventListener('click', function () { self.snapshot(); });
      U.$$('.tf-row button', root).forEach(function (b) {
        b.addEventListener('click', function () { self.setTF(b.dataset.tf, true); });
      });

      this.makeChart();
      this.bindCanvas();
      this.updateIndBadge();
    }

    makeChart() {
      const LC = window.LightweightCharts;
      if (!LC) {
        this.emptyEl.textContent = '차트 라이브러리를 불러오지 못했습니다';
        return;
      }
      const small = (window.innerWidth || 1024) <= 880;
      this.chart = LC.createChart(this.host, {
        width: this.host.clientWidth || 600,
        height: this.host.clientHeight || 400,
        layout: {
          background: { type: 'solid', color: '#0b0e14' },
          textColor: '#7d8698',
          fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans KR",sans-serif',
          fontSize: small ? 9 : 10,
          attributionLogo: false
        },
        grid: {
          vertLines: { color: '#161b26' },
          horzLines: { color: '#161b26' }
        },
        rightPriceScale: {
          borderColor: '#232936',
          scaleMargins: { top: 0.09, bottom: 0.22 },
          entireTextOnly: true,
          ticksVisible: !small
        },
        timeScale: {
          borderColor: '#232936',
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 4,
          barSpacing: 6,
          minBarSpacing: 1.2
        },
        crosshair: {
          mode: LC.CrosshairMode.Normal,
          vertLine: { color: '#4a5568', width: 1, style: 2, labelBackgroundColor: '#2a3244' },
          horzLine: { color: '#4a5568', width: 1, style: 2, labelBackgroundColor: '#2a3244' }
        },
        handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
        handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
        localization: { priceFormatter: function (p) { return U.fmtPrice(p, 2); } }
      });

      this.candleSeries = this.chart.addCandlestickSeries({
        upColor: '#26a69a', downColor: '#ef5350',
        borderUpColor: '#26a69a', borderDownColor: '#ef5350',
        wickUpColor: '#26a69a', wickDownColor: '#ef5350',
        priceLineVisible: false, lastValueVisible: true,
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 }
      });

      this.volSeries = this.chart.addHistogramSeries({
        priceScaleId: 'vol',
        priceFormat: { type: 'volume' },
        lastValueVisible: false, priceLineVisible: false
      });
      this.chart.priceScale('vol').applyOptions({
        scaleMargins: { top: 0.84, bottom: 0.02 },
        drawTicks: false
      });

      const self = this;
      this.chart.timeScale().subscribeVisibleLogicalRangeChange(function (r) {
        self.scheduleDraw();
        self.syncSubRange(r, null);
      });
      this.chart.subscribeCrosshairMove(function (param) { self.onHover(param); });

      this.rebuildSeries();
      this.ro = new ResizeObserver(function () { self.resize(); });
      this.ro.observe(this.host);
      this.ro.observe(this.bodyEl);
      this.ro.observe(this.subHost);
      this.resize();
    }

    resize() {
      if (!this.chart) return;
      const w = this.host.clientWidth, h = this.host.clientHeight;
      if (w && h) {
        this.chart.applyOptions({ width: w, height: h });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
        this.canvas.style.width = w + 'px';
        this.canvas.style.height = h + 'px';
        this.ctx = this.canvas.getContext('2d');
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      this.subs.forEach(function (s) {
        const sw = s.host.clientWidth, sh = s.host.clientHeight;
        if (sw && sh) s.chart.applyOptions({ width: sw, height: sh });
      });
      this.scheduleDraw();
    }

    /* ---------------- indicator set ---------------- */
    setInds(list) {
      this.inds = ZT.normalizeInds(list);
      this.rebuildSeries();
      this.updateIndBadge();
      this.recompute();
      this.scheduleDraw();
    }

    updateIndBadge() {
      const n = this.inds.filter(function (i) { return i.on; }).length;
      const badge = this.el.querySelector('[data-indcount]');
      if (badge) badge.textContent = n;
      const btn = this.el.querySelector('[data-act="ind"]');
      if (btn) {
        btn.classList.toggle('off', n === 0);
        btn.title = '지표 매니저 — ' + n + '개 켜짐';
      }
    }

    /* ---------------- data ---------------- */
    setSymbol(sym) {
      this.sym = sym;
      this.drawings = this.loadDrawings();
      const meta = ZT.SYMBOLS[sym] || { color: '#8b94a6', glyph: '?' };
      const b = this.el.querySelector('[data-act="sym"]');
      if (b) {
        b.innerHTML = '<span class="ps-ico" style="background:' + hexA(meta.color, .16) + ';color:' + meta.color + '">' +
          U.esc(meta.glyph) + '</span>' + U.esc(sym) + '<em>perp</em>';
      }
      this.pending = null;
      this.load();
    }

    setTF(tf, notify) {
      if (this.tf === tf) return;
      this.tf = tf;
      U.$$('.tf-row button', this.el).forEach(function (b) {
        b.classList.toggle('on', b.dataset.tf === tf);
      });
      this.drawings = this.loadDrawings();
      this.pending = null;
      this.load();
      if (notify && this.opts.onTFChange) this.opts.onTFChange(this);
    }

    load() {
      const self = this;
      const token = ++this.token;
      const sym = this.sym, tf = this.tf;
      this.emptyEl.textContent = '불러오는 중…';
      this.emptyEl.style.display = 'grid';
      ZT.Feed.candles(sym, tf, 300).then(function (rows) {
        if (token !== self.token) return;
        self.candles = rows;
        self.applyData(rows);
        self.emptyEl.style.display = 'none';
        if (rows.length) {
          const prec = precisionFor(rows[rows.length - 1].close);
          try {
            self.candleSeries.applyOptions({
              priceFormat: { type: 'price', precision: prec, minMove: Math.pow(10, -prec) }
            });
            self.chart.applyOptions({
              localization: { priceFormatter: function (p) { return U.fmtPrice(p, prec); } }
            });
          } catch (e) { /* ignore */ }
          const from = Math.max(0, rows.length - 160);
          self.chart.timeScale().setVisibleLogicalRange({ from: from, to: rows.length + 4 });
        }
        self.recompute();
        self.scheduleDraw();
      }).catch(function () {
        if (token !== self.token) return;
        if (!self.candles.length) {
          self.emptyEl.textContent = '데이터 수신 실패 — 잠시 후 재시도';
          self.emptyEl.style.display = 'grid';
        }
      });
    }

    applyData(rows) {
      if (!this.chart) return;
      this.candleSeries.setData(rows);
      const vols = rows.map(function (c) {
        return {
          time: c.time,
          value: c.volume || 0,
          color: c.close >= c.open ? 'rgba(38,166,154,.42)' : 'rgba(239,83,80,.42)'
        };
      });
      this.volSeries.setData(vols);
    }

    updateLast(c) {
      if (!this.candles.length || !this.chart) return;
      if (!c || !isFinite(c.close)) return;
      const last = this.candles[this.candles.length - 1];
      if (c.time > last.time) {
        this.candles.push({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume || 0 });
        this.candleSeries.update(this.candles[this.candles.length - 1]);
      } else if (c.time === last.time) {
        last.close = c.close;
        last.high = Math.max(last.high || c.high, c.high);
        last.low = Math.min(last.low || c.low, c.low);
        if (!last.open) last.open = c.open;
        if (c.volume && c.volume > (last.volume || 0)) last.volume = c.volume;
        this.candleSeries.update(last);
        this.volSeries.update({
          time: last.time, value: last.volume || 0,
          color: last.close >= last.open ? 'rgba(38,166,154,.42)' : 'rgba(239,83,80,.42)'
        });
      } else {
        return;
      }
      this.recompute();
      this.scheduleDraw();
    }

    get closes() {
      return this.candles.map(function (c) { return c.close; });
    }

    /* ---------------- computation ---------------- */
    recompute() {
      if (!this.candles.length) return;
      const self = this;
      const closes = this.closes;
      const calc = { ma: {}, bb: {}, cloud: null, sr: [], whales: [], fvgs: [], signals: [], atr: ZT.Ind.atr(this.candles, 14) };
      const seen = {};

      this.inds.forEach(function (inst) {
        if (!inst.on) return;
        const def = TYPES[inst.type];
        if (!def) return;
        if (!def.multi && seen[inst.type]) return;
        seen[inst.type] = true;
        const p = inst.params || {};
        if (inst.type === 'ema') calc.ma[inst.id] = ZT.Ind.ema(closes, p.period);
        else if (inst.type === 'sma') calc.ma[inst.id] = ZT.Ind.sma(closes, p.period);
        else if (inst.type === 'bb') calc.bb[inst.id] = ZT.Ind.bbands(closes, p.period, p.mult);
        else if (inst.type === 'cloud') {
          calc.cloud = {
            fast: ZT.Ind.ema(closes, p.fast),
            slow: ZT.Ind.ema(closes, p.slow),
            base: ZT.Ind.ema(closes, p.base),
            color: inst.color
          };
        } else if (inst.type === 'sr') {
          calc.sr = ZT.Ind.levels(self.candles, calc.atr);
        } else if (inst.type === 'whale') {
          calc.whales = ZT.Ind.whales(self.candles, p.mult);
        } else if (inst.type === 'fvg') {
          calc.fvgs = ZT.Ind.fvgs(self.candles);
        } else if (inst.type === 'scalp') {
          calc.signals = ZT.Ind.signals(self.candles, { sens: p.sens, rsi: p.rsi });
        }
      });

      this.calc = calc;
      this.updateSeriesData();
      this.updateSubcharts();
      this.updateMarkers();
      this.updateLegend();
    }

    /* ---------------- line series (EMA / SMA / BB) ---------------- */
    rebuildSeries() {
      if (!this.chart) return;
      const chart = this.chart;
      this.lineSeries.forEach(function (s) {
        try { chart.removeSeries(s.series); } catch (e) { /* ignore */ }
      });
      this.lineSeries = [];
      const self = this;
      this.inds.forEach(function (inst) {
        if (!inst.on) return;
        if (inst.type === 'ema' || inst.type === 'sma') {
          self.lineSeries.push({
            inst: inst, kind: 'ma',
            series: chart.addLineSeries(lineOpts(inst.color, 1.4))
          });
        } else if (inst.type === 'bb') {
          ['up', 'mid', 'lo'].forEach(function (k) {
            self.lineSeries.push({
              inst: inst, kind: k,
              series: chart.addLineSeries(lineOpts(hexA(inst.color, k === 'mid' ? 1 : 0.75), k === 'mid' ? 1 : 1, k !== 'mid'))
            });
          });
        }
      });
      if (this.calc && this.candles.length) this.updateSeriesData();
    }

    updateSeriesData() {
      if (!this.calc || !this.candles.length) return;
      const candles = this.candles;
      this.lineSeries.forEach(function (s) {
        const inst = s.inst;
        let arr = null;
        if (s.kind === 'ma') arr = this.calc.ma[inst.id];
        else if (this.calc.bb[inst.id]) arr = this.calc.bb[inst.id][s.kind];
        if (!arr) return;
        try { s.series.setData(toData(candles, arr)); } catch (e) { /* ignore */ }
      }, this);
    }

    /* ---------------- sub charts (RSI / MACD) ---------------- */
    updateSubcharts() {
      const need = this.inds.filter(function (i) {
        return i.on && TYPES[i.type] && TYPES[i.type].kind === 'sub';
      });
      const sig = need.map(function (i) {
        return i.type + ':' + JSON.stringify(i.params) + ':' + i.color;
      }).join('|');
      if (sig !== this._subSig || this.subs.length !== need.length) {
        this._subSig = sig;
        this.buildSubcharts(need);
      }
      if (!this.candles.length) return;
      const closes = this.closes;
      this.subs.forEach(function (s) {
        const inst = s.inst, p = inst.params || {};
        if (inst.type === 'rsi') {
          const vals = ZT.Ind.rsi(closes, p.period);
          s.series.setData(toData(this.candles, vals));
          const last = vals[vals.length - 1];
          s.valEl.textContent = last === null || last === undefined ? '—' : last.toFixed(1);
          s.valEl.style.color = last >= 70 ? '#ff6b6b' : last <= 30 ? '#2ee6c5' : '#a3abbb';
        } else if (inst.type === 'macd') {
          const m = ZT.Ind.macd(closes, p.fast, p.slow, p.signal);
          s.hist.setData(toData(this.candles, m.hist).map(function (pt) {
            return { time: pt.time, value: pt.value, color: pt.value >= 0 ? 'rgba(38,166,154,.55)' : 'rgba(239,83,80,.55)' };
          }));
          s.line.setData(toData(this.candles, m.line));
          s.signal.setData(toData(this.candles, m.signal));
          const last = m.line[m.line.length - 1];
          s.valEl.textContent = last === null || last === undefined ? '—' : (last >= 0 ? '+' : '') + last.toPrecision(3);
          s.valEl.style.color = last >= 0 ? '#2ee6c5' : '#ff6b6b';
        }
      }, this);
    }

    buildSubcharts(need) {
      const LC = window.LightweightCharts;
      if (!LC) return;
      const self = this;
      this.subs.forEach(function (s) { try { s.chart.remove(); } catch (e) { /* ignore */ } });
      this.subs = [];
      this.subHost.innerHTML = '';
      if (!need.length) {
        this.subHost.classList.add('empty');
        this.resize();
        return;
      }
      this.subHost.classList.remove('empty');
      need.forEach(function (inst) {
        const wrap = U.el('div', 'subchart');
        const head = U.el('div', 'sc-head');
        const p = inst.params || {};
        const label = inst.type === 'rsi'
          ? 'RSI ' + p.period
          : 'MACD ' + p.fast + ' / ' + p.slow + ' / ' + p.signal;
        head.innerHTML = '<b style="color:' + inst.color + '">' + label + '</b><span class="sc-val">—</span>';
        const host = U.el('div', 'sc-host');
        wrap.appendChild(head);
        wrap.appendChild(host);
        self.subHost.appendChild(wrap);

        const chart = LC.createChart(host, {
          width: host.clientWidth || 300,
          height: host.clientHeight || 80,
          layout: {
            background: { type: 'solid', color: '#0b0e14' },
            textColor: '#7d8698',
            fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
            fontSize: 9,
            attributionLogo: false
          },
          grid: { vertLines: { color: '#161b26' }, horzLines: { color: '#141924' } },
          rightPriceScale: {
            borderColor: '#232936', entireTextOnly: true, ticksVisible: false,
            scaleMargins: { top: 0.12, bottom: 0.12 }
          },
          timeScale: { borderColor: '#232936', timeVisible: true, secondsVisible: false, rightOffset: 4, barSpacing: 6, visible: false },
          crosshair: {
            mode: LC.CrosshairMode.Normal,
            vertLine: { color: '#4a5568', width: 1, style: 2, labelBackgroundColor: '#2a3244' },
            horzLine: { color: '#4a5568', width: 1, style: 2, labelBackgroundColor: '#2a3244' }
          },
          handleScroll: { mouseWheel: false, pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false },
          handleScale: false
        });

        const sub = { inst: inst, chart: chart, host: host, valEl: head.querySelector('.sc-val') };
        if (inst.type === 'rsi') {
          const series = chart.addLineSeries(lineOpts(inst.color, 1.3));
          series.createPriceLine({ price: 70, color: 'rgba(239,83,80,.6)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
          series.createPriceLine({ price: 30, color: 'rgba(38,166,154,.6)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
          try {
            chart.priceScale('right').applyOptions({
              autoScale: false,
              autoscaleInfoProvider: function () { return { priceRange: { minValue: 0, maxValue: 100 } }; }
            });
          } catch (e) { /* ignore */ }
          sub.series = series;
        } else {
          sub.hist = chart.addHistogramSeries({ priceScaleId: 'right', priceLineVisible: false, lastValueVisible: false });
          sub.line = chart.addLineSeries(lineOpts(inst.color, 1.3));
          sub.signal = chart.addLineSeries(lineOpts('#ffb23f', 1.1));
          sub.series = sub.line;
        }

        chart.timeScale().subscribeVisibleLogicalRangeChange(function (r) {
          self.syncSubRange(r, chart);
        });
        self.subs.push(sub);
        if (self.subs.length === 1) {
          const r = self.chart.timeScale().getVisibleLogicalRange();
          if (r) chart.timeScale().setVisibleLogicalRange(r);
        }
      });
      this.resize();
    }

    syncSubRange(range, from) {
      if (!range || this._syncing) return;
      this._syncing = true;
      if (!from) {
        this.subs.forEach(function (s) {
          try { s.chart.timeScale().setVisibleLogicalRange(range); } catch (e) { /* ignore */ }
        });
      } else {
        try { this.chart.timeScale().setVisibleLogicalRange(range); } catch (e) { /* ignore */ }
      }
      this._syncing = false;
      this.scheduleDraw();
    }

    /* ---------------- markers / legend ---------------- */
    updateMarkers() {
      if (!this.chart || !this.calc) return;
      const marks = [];
      this.calc.signals.slice(-10).forEach(function (s) {
        marks.push({
          time: s.time,
          position: s.side === 'long' ? 'belowBar' : 'aboveBar',
          color: s.side === 'long' ? '#2ee6c5' : '#ff6b6b',
          shape: s.side === 'long' ? 'arrowUp' : 'arrowDown',
          text: s.side === 'long' ? 'L' : 'S',
          size: 1
        });
      });
      this.calc.whales.slice(-6).forEach(function (w) {
        marks.push({
          time: w.time,
          position: 'aboveBar',
          color: '#ffb23f',
          shape: 'circle',
          text: '×' + w.mult.toFixed(1),
          size: 0
        });
      });
      marks.sort(function (a, b) { return a.time - b.time; });
      try { this.candleSeries.setMarkers(marks); } catch (e) { /* ignore */ }
    }

    updateLegend() {
      if (!this.candles.length || !this.calc) return;
      const c = this.candles[this.candles.length - 1];
      const prev = this.candles[this.candles.length - 2] || c;
      const chg = prev.close ? ((c.close - prev.close) / prev.close) * 100 : 0;
      const cls = chg >= 0 ? 'up' : 'down';
      const prec = precisionFor(c.close);
      this.ohlcEl.innerHTML =
        '<i>O</i><b>' + U.fmtPrice(c.open, prec) + '</b>' +
        '<i>H</i><b>' + U.fmtPrice(c.high, prec) + '</b>' +
        '<i>L</i><b>' + U.fmtPrice(c.low, prec) + '</b>' +
        '<i>C</i><b class="' + cls + '">' + U.fmtPrice(c.close, prec) + '</b>' +
        '<b class="' + cls + '">' + U.fmtPct(chg) + '</b>';

      const li = this.candles.length - 1;
      const chips = [];
      this.inds.forEach(function (inst) {
        if (!inst.on) return;
        const def = TYPES[inst.type];
        if (!def || def.kind === 'sub') return;
        const p = inst.params || {};
        let name = '', val = '';
        if (inst.type === 'ema' || inst.type === 'sma') {
          const arr = this.calc.ma[inst.id];
          name = (inst.type === 'ema' ? 'EMA' : 'SMA') + p.period;
          val = arr ? U.fmtPrice(arr[li], prec) : '—';
        } else if (inst.type === 'bb') {
          const b = this.calc.bb[inst.id];
          name = 'BB' + p.period;
          val = b && b.mid[li] !== null ? U.fmtPrice(b.mid[li], prec) : '—';
        } else if (inst.type === 'cloud' && this.calc.cloud) {
          const cl = this.calc.cloud;
          name = 'EMA' + p.fast + '/' + p.slow;
          val = cl.fast[li] !== null && cl.slow[li] !== null
            ? (cl.fast[li] >= cl.slow[li] ? '▲ 상승' : '▼ 하락')
            : '—';
        } else if (inst.type === 'sr') {
          name = 'S/R';
          val = this.calc.sr.length + '개';
        } else if (inst.type === 'whale') {
          const v = this.calc.whales.length;
          name = 'Vol';
          val = v ? v + '개' : '—';
        } else if (inst.type === 'fvg') {
          name = 'FVG';
          val = this.calc.fvgs.length + '개';
        } else if (inst.type === 'scalp') {
          const last = this.calc.signals.length ? this.calc.signals[this.calc.signals.length - 1] : null;
          const fresh = last && (li - last.i) <= 3 ? last : null;
          name = 'Signal';
          val = fresh ? (fresh.side === 'long' ? '▲ LONG' : '▼ SHORT') : '대기';
        }
        if (!name) return;
        const vcls = /▲/.test(val) ? 'up' : /▼/.test(val) ? 'down' : '';
        chips.push('<span class="lg lg-chip' + (chips.length >= 3 ? ' lg-extra' : '') + '">' +
          '<i>' + U.esc(name) + '</i><b class="' + vcls + '" style="color:' +
          (vcls ? '' : inst.color) + '">' + U.esc(String(val)) + '</b></span>');
      }, this);

      this.chipsEl.innerHTML = chips.join('');
      if (ZT.onPaneData) ZT.onPaneData(this);
    }

    onHover(param) {
      if (!param || !param.time || !param.seriesData) return;
      const d = param.seriesData.get(this.candleSeries);
      if (!d) return;
      const prec = precisionFor(d.close);
      const cls = d.close >= d.open ? 'up' : 'down';
      if (this.ohlcEl) {
        this.ohlcEl.innerHTML =
          '<i>O</i><b>' + U.fmtPrice(d.open, prec) + '</b>' +
          '<i>H</i><b>' + U.fmtPrice(d.high, prec) + '</b>' +
          '<i>L</i><b>' + U.fmtPrice(d.low, prec) + '</b>' +
          '<i>C</i><b class="' + cls + '">' + U.fmtPrice(d.close, prec) + '</b>';
      }
    }

    /* ---------------- drawings ---------------- */
    loadDrawings() {
      return ZT.store.get('draw.' + this.sym + '.' + this.tf, []);
    }
    saveDrawings() {
      ZT.store.set('draw.' + this.sym + '.' + this.tf, this.drawings);
    }
    setTool(tool) {
      this.tool = tool;
      this.pending = null;
      this.el.classList.toggle('drawing', !!tool);
      this.scheduleDraw();
    }
    clearDrawings() {
      this.drawings = [];
      this.saveDrawings();
      this.scheduleDraw();
    }

    toPrice(x, y) {
      if (!this.candleSeries) return null;
      const p = this.candleSeries.coordinateToPrice(y);
      return isFinite(p) ? p : null;
    }
    toTime(x) {
      if (!this.chart) return null;
      const t = this.chart.timeScale().coordinateToTime(x);
      if (t !== null && t !== undefined) return t;
      const idx = this.chart.timeScale().coordinateToLogical(x);
      if (idx === null || !this.candles.length) return null;
      const i = U.clamp(Math.round(idx), 0, this.candles.length - 1);
      return this.candles[i].time;
    }

    bindCanvas() {
      const self = this;
      const pos = function (e) {
        const r = self.canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };
      this.canvas.addEventListener('pointerdown', function (e) {
        if (!self.tool) return;
        const p = pos(e);
        e.preventDefault();
        const time = self.toTime(p.x);
        let price = self.toPrice(p.x, p.y);
        if (time === null || price === null) return;
        if (self.magnet) {
          const bar = self.nearestBar(time);
          if (bar) price = self.nearestOhlc(bar, price);
        }
        if (self.tool === 'hline') {
          self.drawings.push({ type: 'hline', price: price, time: time });
          self.saveDrawings();
          self.scheduleDraw();
          return;
        }
        if (self.tool === 'trend' || self.tool === 'fib') {
          if (!self.pending) {
            self.pending = { type: self.tool, t1: time, p1: price, t2: time, p2: price };
          } else {
            self.pending.t2 = time;
            self.pending.p2 = price;
            self.drawings.push(self.pending);
            self.pending = null;
            self.saveDrawings();
          }
          self.scheduleDraw();
        }
      });
      this.canvas.addEventListener('pointermove', function (e) {
        if (!self.pending) return;
        const p = pos(e);
        const time = self.toTime(p.x);
        const price = self.toPrice(p.x, p.y);
        if (time === null || price === null) return;
        self.pending.t2 = time;
        self.pending.p2 = price;
        self.scheduleDraw();
      });
      this.canvas.addEventListener('pointerleave', function () { self.scheduleDraw(); });
      this.magnet = false;
    }

    nearestBar(time) {
      let best = null, bd = Infinity;
      for (let i = 0; i < this.candles.length; i++) {
        const d = Math.abs(this.candles[i].time - time);
        if (d < bd) { bd = d; best = this.candles[i]; }
      }
      return best;
    }
    nearestOhlc(bar, price) {
      const opts = [bar.open, bar.high, bar.low, bar.close];
      let best = price, bd = Infinity;
      opts.forEach(function (v) {
        const d = Math.abs(v - price);
        if (d < bd) { bd = d; best = v; }
      });
      return best;
    }

    /* ---------------- overlay draw ---------------- */
    scheduleDraw() {
      const self = this;
      if (this._raf) return;
      this._raf = requestAnimationFrame(function () {
        self._raf = 0;
        self.draw();
      });
    }

    draw() {
      const ctx = this.ctx;
      if (!ctx || !this.chart) return;
      const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
      ctx.clearRect(0, 0, w, h);
      if (!this.candles.length || !this.calc) return;
      const ts = this.chart.timeScale();
      const series = this.candleSeries;
      const self = this;
      let psW = 0;
      try { psW = this.chart.priceScale('right').width(); } catch (e) { psW = 0; }
      const rightEdge = w - psW - 1;
      const px = function (t) { const v = ts.timeToCoordinate(t); return v === null ? null : v; };
      const py = function (p) { const v = series.priceToCoordinate(p); return v === null ? null : v; };

      const range = ts.getVisibleLogicalRange();
      if (!range) return;
      const i0 = Math.max(0, Math.floor(range.from) - 2);
      const i1 = Math.min(this.candles.length - 1, Math.ceil(range.to) + 2);
      const calc = this.calc;
      const prec = precisionFor(this.candles[this.candles.length - 1].close);

      /* --- ICT FVG boxes --- */
      if (calc.fvgs.length) {
        calc.fvgs.forEach(function (g) {
          const x1 = px(g.t1);
          const yT = py(g.top), yB = py(g.bottom);
          if (x1 === null || yT === null || yB === null) return;
          const x2 = Math.min(rightEdge, Math.max(x1 + 8, rightEdge - 30));
          ctx.fillStyle = g.dir === 'bull' ? 'rgba(38,166,154,.12)' : 'rgba(239,83,80,.12)';
          ctx.fillRect(x1, Math.min(yT, yB), Math.max(6, x2 - x1), Math.abs(yB - yT));
          ctx.strokeStyle = g.dir === 'bull' ? 'rgba(38,166,154,.42)' : 'rgba(239,83,80,.42)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.strokeRect(x1, Math.min(yT, yB), Math.max(6, x2 - x1), Math.abs(yB - yT));
          ctx.setLineDash([]);
        });
      }

      /* --- cloud trend --- */
      if (calc.cloud) {
        const cl = calc.cloud;
        const slices = [];
        for (let i = i0; i <= i1; i++) {
          const c = self.candles[i];
          const a = cl.fast[i], b = cl.slow[i];
          if (a === null || b === null) continue;
          const x = px(c.time);
          const ya = py(a), yb = py(b);
          if (x === null || ya === null || yb === null) continue;
          slices.push({ x: x, a: ya, b: yb, fast: a, slow: b, up: a >= b });
        }
        if (slices.length > 1) {
          for (let k = 1; k < slices.length; k++) {
            const s0 = slices[k - 1], s1 = slices[k];
            ctx.beginPath();
            ctx.moveTo(s0.x, s0.a);
            ctx.lineTo(s1.x, s1.a);
            ctx.lineTo(s1.x, s1.b);
            ctx.lineTo(s0.x, s0.b);
            ctx.closePath();
            ctx.fillStyle = s1.up ? 'rgba(38,166,154,.11)' : 'rgba(239,83,80,.11)';
            ctx.fill();
          }
          [['fast', hexA(cl.color || '#4fc3f7', .9), 1.2], ['slow', hexA(cl.color || '#4fc3f7', .5), 1]].forEach(function (pair) {
            ctx.beginPath();
            let started = false;
            slices.forEach(function (s) {
              const yy = py(s[pair[0]]);
              if (yy === null) return;
              if (!started) { ctx.moveTo(s.x, yy); started = true; } else ctx.lineTo(s.x, yy);
            });
            ctx.strokeStyle = pair[1];
            ctx.lineWidth = pair[2];
            ctx.stroke();
          });
        }
        if (cl.base) {
          ctx.beginPath();
          let st = false;
          for (let i = i0; i <= i1; i++) {
            const v = cl.base[i];
            if (v === null) continue;
            const x = px(this.candles[i].time), y = py(v);
            if (x === null || y === null) continue;
            if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = 'rgba(255,178,63,.28)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      /* --- whale volume clusters --- */
      calc.whales.forEach(function (w) {
        const x = px(w.time);
        if (x === null) return;
        const c = self.candles[w.i];
        const yT = py(c.high), yB = py(c.low);
        if (yT === null || yB === null) return;
        ctx.fillStyle = w.up ? 'rgba(255,178,63,.10)' : 'rgba(255,140,60,.12)';
        ctx.fillRect(x - 5, Math.min(yT, yB), 10, Math.abs(yB - yT));
        ctx.strokeStyle = 'rgba(255,178,63,.38)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x - 5, Math.min(yT, yB), 10, Math.abs(yB - yT));
      });

      /* --- support / resistance: dashed line + small tag on the price axis --- */
      if (calc.sr.length) {
        let sIdx = 0, rIdx = 0;
        calc.sr.forEach(function (lv) {
          const y = py(lv.price);
          if (y === null || y < 0 || y > h) return;
          const isSup = lv.kind === 'sup';
          const label = (isSup ? 'S' : 'R') + (isSup ? (++sIdx) : (++rIdx));
          ctx.beginPath();
          ctx.setLineDash([5, 4]);
          ctx.moveTo(0, Math.round(y) + 0.5);
          ctx.lineTo(rightEdge, Math.round(y) + 0.5);
          ctx.strokeStyle = isSup ? 'rgba(38,166,154,.30)' : 'rgba(239,83,80,.30)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.setLineDash([]);
          const tag = label + ' ' + U.fmtPrice(lv.price, prec);
          ctx.font = '600 8.5px ui-monospace,Menlo,monospace';
          const tw = Math.min(ctx.measureText(tag).width, 76);
          const tx = rightEdge - tw - 7;
          ctx.fillStyle = isSup ? 'rgba(10,30,27,.72)' : 'rgba(34,14,15,.72)';
          ctx.fillRect(tx - 3, y - 6, tw + 6, 12);
          ctx.fillStyle = isSup ? 'rgba(93,226,205,.95)' : 'rgba(255,138,138,.95)';
          ctx.fillText(tag, tx, y + 3.2);
        });
      }

      /* --- user drawings --- */
      const allD = this.drawings.slice();
      if (this.pending) allD.push(this.pending);
      allD.forEach(function (d) {
        if (d.type === 'hline') {
          const y = py(d.price);
          if (y === null || y < 0 || y > h) return;
          ctx.beginPath();
          ctx.moveTo(0, Math.round(y) + 0.5);
          ctx.lineTo(rightEdge, Math.round(y) + 0.5);
          ctx.strokeStyle = '#5b93ff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          const txt = U.fmtPrice(d.price, prec);
          ctx.font = '9.5px ui-monospace,Menlo,monospace';
          const tw = ctx.measureText(txt).width;
          ctx.fillStyle = '#2f4f86';
          ctx.fillRect(rightEdge - tw - 10, y - 8, tw + 8, 13);
          ctx.fillStyle = '#dbe7ff';
          ctx.fillText(txt, rightEdge - tw - 6, y + 2);
        } else if (d.type === 'trend') {
          const x1 = px(d.t1), y1 = py(d.p1), x2 = px(d.t2), y2 = py(d.p2);
          if (x1 === null || x2 === null || y1 === null || y2 === null) return;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.strokeStyle = '#5b93ff';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          [[x1, y1], [x2, y2]].forEach(function (pt) {
            ctx.beginPath();
            ctx.arc(pt[0], pt[1], 2.6, 0, Math.PI * 2);
            ctx.fillStyle = '#8fb4ff';
            ctx.fill();
          });
        } else if (d.type === 'fib') {
          const x1 = px(d.t1), x2 = px(d.t2), y1 = py(d.p1), y2 = py(d.p2);
          if (x1 === null || x2 === null || y1 === null || y2 === null) return;
          const top = Math.min(d.p1, d.p2), bot = Math.max(d.p1, d.p2);
          const span = bot - top;
          const levelsF = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
          const xa = Math.min(x1, x2), xb = Math.max(x1, x2);
          levelsF.forEach(function (f) {
            const price = bot - span * f;
            const y = py(price);
            if (y === null) return;
            ctx.beginPath();
            ctx.moveTo(xa, Math.round(y) + 0.5);
            ctx.lineTo(Math.max(xb, xa + 60), Math.round(y) + 0.5);
            ctx.strokeStyle = f === 0 || f === 1 ? 'rgba(139,123,255,.8)' : 'rgba(139,123,255,.42)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.font = '9px ui-monospace,Menlo,monospace';
            ctx.fillStyle = 'rgba(200,193,255,.9)';
            ctx.fillText(f.toFixed(3) + '  ' + U.fmtPrice(price, prec), xa + 3, y - 3);
          });
        }
      });
    }

    /* ---------------- misc ---------------- */
    fit() {
      if (this.chart && this.candles.length) this.chart.timeScale().fitContent();
    }
    snapshot() {
      if (!this.chart) return;
      try {
        const shot = this.chart.takeScreenshot();
        const url = typeof shot === 'string' ? shot : shot.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = 'zetro-' + this.sym + '-' + this.tf + '.png';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 0);
        U.toast('차트 저장', this.sym + ' ' + this.tf + ' 이미지를 저장했습니다.');
      } catch (e) {
        U.toast('저장 실패', '이 브라우저에서는 차트 이미지를 내보낼 수 없습니다.', 'err');
      }
    }
    destroy() {
      if (this.ro) this.ro.disconnect();
      this.subs.forEach(function (s) { try { s.chart.remove(); } catch (e) { /* ignore */ } });
      if (this.chart) { try { this.chart.remove(); } catch (e) { /* ignore */ } }
      if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
    }
  }

  ZT.ChartPane = ChartPane;
  ZT.precisionFor = precisionFor;
  ZT.hexA = hexA;
})();
