/* ============================================================
   Zetro Terminal — indicators.js
   pure math + the ZETRO-FREE signal engine + indicator catalogue
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;

  function sma(vals, p) {
    const out = new Array(vals.length).fill(null);
    if (!p || p < 1) return out;
    let sum = 0;
    for (let i = 0; i < vals.length; i++) {
      sum += vals[i];
      if (i >= p) sum -= vals[i - p];
      if (i >= p - 1) out[i] = sum / p;
    }
    return out;
  }

  function ema(vals, p) {
    const out = new Array(vals.length).fill(null);
    if (!p || vals.length < p) return out;
    const k = 2 / (p + 1);
    let seed = 0;
    for (let i = 0; i < p; i++) seed += vals[i];
    let prev = seed / p;
    out[p - 1] = prev;
    for (let i = p; i < vals.length; i++) {
      prev = vals[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  function rsi(vals, p) {
    p = p || 14;
    const out = new Array(vals.length).fill(null);
    if (vals.length <= p) return out;
    let gain = 0, loss = 0;
    for (let i = 1; i <= p; i++) {
      const d = vals[i] - vals[i - 1];
      if (d >= 0) gain += d; else loss -= d;
    }
    gain /= p; loss /= p;
    out[p] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    for (let i = p + 1; i < vals.length; i++) {
      const d = vals[i] - vals[i - 1];
      const g = d > 0 ? d : 0, l = d < 0 ? -d : 0;
      gain = (gain * (p - 1) + g) / p;
      loss = (loss * (p - 1) + l) / p;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
    return out;
  }

  function stdev(vals, p, mean) {
    const out = new Array(vals.length).fill(null);
    for (let i = p - 1; i < vals.length; i++) {
      let s = 0;
      for (let j = i - p + 1; j <= i; j++) s += Math.pow(vals[j] - mean[i], 2);
      out[i] = Math.sqrt(s / p);
    }
    return out;
  }

  function atr(candles, p) {
    p = p || 14;
    const tr = candles.map(function (c, i) {
      if (i === 0) return c.high - c.low;
      const pc = candles[i - 1].close;
      return Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    });
    const out = new Array(candles.length).fill(null);
    if (tr.length < p) return out;
    let prev = 0;
    for (let i = 0; i < p; i++) prev += tr[i];
    prev /= p;
    out[p - 1] = prev;
    for (let i = p; i < tr.length; i++) {
      prev = (prev * (p - 1) + tr[i]) / p;
      out[i] = prev;
    }
    return out;
  }

  /* ---------- Bollinger Bands (period + deviation both adjustable) ---------- */
  function bbands(closes, p, mult) {
    p = p || 20;
    mult = mult === undefined || mult === null ? 2 : mult;
    const mid = sma(closes, p);
    const dev = stdev(closes, p, mid);
    const up = new Array(closes.length).fill(null);
    const lo = new Array(closes.length).fill(null);
    for (let i = 0; i < closes.length; i++) {
      if (mid[i] === null || dev[i] === null) continue;
      up[i] = mid[i] + mult * dev[i];
      lo[i] = mid[i] - mult * dev[i];
    }
    return { mid: mid, up: up, lo: lo };
  }

  /* ---------- MACD (12/26/9 by default, all adjustable) ---------- */
  function macd(closes, fast, slow, sig) {
    fast = fast || 12; slow = slow || 26; sig = sig || 9;
    const ef = ema(closes, fast), es = ema(closes, slow);
    const line = new Array(closes.length).fill(null);
    for (let i = 0; i < closes.length; i++) {
      if (ef[i] !== null && es[i] !== null) line[i] = ef[i] - es[i];
    }
    const signal = new Array(closes.length).fill(null);
    const k = 2 / (sig + 1);
    let sum = 0, cnt = 0, prev = null, seeded = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === null) continue;
      if (!seeded) {
        sum += line[i]; cnt++;
        if (cnt >= sig) { prev = sum / sig; signal[i] = prev; seeded = true; }
        continue;
      }
      prev = line[i] * k + prev * (1 - k);
      signal[i] = prev;
    }
    const hist = line.map(function (v, i) {
      return (v === null || signal[i] === null) ? null : v - signal[i];
    });
    return { line: line, signal: signal, hist: hist };
  }

  /* pivot highs / lows -> clustered support / resistance */
  function pivots(candles, lb) {
    lb = lb || 3;
    const highs = [], lows = [];
    for (let i = lb; i < candles.length - lb; i++) {
      let isH = true, isL = true;
      for (let j = i - lb; j <= i + lb; j++) {
        if (j === i) continue;
        if (candles[j].high >= candles[i].high) isH = false;
        if (candles[j].low <= candles[i].low) isL = false;
      }
      if (isH) highs.push({ i: i, price: candles[i].high });
      if (isL) lows.push({ i: i, price: candles[i].low });
    }
    return { highs: highs, lows: lows };
  }

  function levels(candles, a) {
    const last = candles[candles.length - 1];
    if (!last) return [];
    const pv = pivots(candles, 3);
    const atrLast = (a && a[a.length - 1]) || (last.close * 0.005);
    const tol = atrLast * 0.55;
    const all = pv.highs.map(function (p) { return { price: p.price, kind: 'res', touches: 1, i: p.i }; })
      .concat(pv.lows.map(function (p) { return { price: p.price, kind: 'sup', touches: 1, i: p.i }; }));
    all.sort(function (x, y) { return x.price - y.price; });
    const clusters = [];
    all.forEach(function (p) {
      const c = clusters[clusters.length - 1];
      if (c && Math.abs(p.price - c.price) <= tol) {
        c.price = (c.price * c.touches + p.price) / (c.touches + 1);
        c.touches += 1;
        if (p.i > c.i) c.i = p.i;
        if (p.kind === 'sup') c.anySup = true; else c.anyRes = true;
      } else {
        clusters.push({ price: p.price, touches: 1, i: p.i, anySup: p.kind === 'sup', anyRes: p.kind === 'res' });
      }
    });
    const close = last.close;
    const sup = clusters.filter(function (c) { return c.price <= close * 1.0005; })
      .sort(function (x, y) { return y.price - x.price; }).slice(0, 3);
    const res = clusters.filter(function (c) { return c.price > close * 1.0005; })
      .sort(function (x, y) { return x.price - y.price; }).slice(0, 3);
    return sup.map(function (c) {
      return { price: c.price, kind: 'sup', touches: c.touches };
    }).concat(res.map(function (c) {
      return { price: c.price, kind: 'res', touches: c.touches };
    }));
  }

  /* ICT fair value gaps (3-candle imbalance) */
  function fvgs(candles) {
    const out = [];
    const start = Math.max(2, candles.length - 160);
    for (let i = start; i < candles.length; i++) {
      const c0 = candles[i - 2], c2 = candles[i];
      if (c2.low > c0.high) {
        const gap = (c2.low - c0.high) / c0.high;
        if (gap > 0.0008) out.push({ i: i, t1: c0.time, t2: c2.time, top: c2.low, bottom: c0.high, dir: 'bull' });
      } else if (c2.high < c0.low) {
        const gap = (c0.low - c2.high) / c0.low;
        if (gap > 0.0008) out.push({ i: i, t1: c0.time, t2: c2.time, top: c0.low, bottom: c2.high, dir: 'bear' });
      }
    }
    const last = candles[candles.length - 1];
    const kept = [];
    for (let k = out.length - 1; k >= 0 && kept.length < 5; k--) {
      const g = out[k];
      let filled = false;
      for (let j = g.i + 1; j < candles.length; j++) {
        if (g.dir === 'bull' && candles[j].low < g.bottom) { filled = true; break; }
        if (g.dir === 'bear' && candles[j].high > g.top) { filled = true; break; }
      }
      if (!filled) { g.endTime = last.time; kept.push(g); }
    }
    return kept.reverse();
  }

  /* ------------------------------------------------------------------
     scalp long / short signal engine — thresholds are adjustable
     opts: { sens: 3, rsi: 30, gap: 6 }
     ------------------------------------------------------------------ */
  function signals(candles, opts) {
    const o = opts || {};
    const sens = o.sens === undefined || o.sens === null ? 3 : o.sens;
    const rs = o.rsi === undefined || o.rsi === null ? 30 : o.rsi;
    const oversold = rs, overbought = 100 - rs;
    const gap = o.gap === undefined || o.gap === null ? 6 : o.gap;
    const n = candles.length;
    const closes = candles.map(function (c) { return c.close; });
    const vols = candles.map(function (c) { return c.volume || 0; });
    const e9 = ema(closes, 9), e21 = ema(closes, 21), e50 = ema(closes, 50);
    const r = rsi(closes, 14);
    const volMa = sma(vols, 20);
    const bb = bbands(closes, 20, 2);
    const out = [];
    let lastLong = -999, lastShort = -999;
    for (let i = 30; i < n; i++) {
      if (e9[i] === null || e21[i] === null || r[i] === null || bb.up[i] === null) continue;
      const c = candles[i];
      const crossUp = e9[i - 1] <= e21[i - 1] && e9[i] > e21[i];
      const crossDn = e9[i - 1] >= e21[i - 1] && e9[i] < e21[i];
      const breakUp = c.close > bb.up[i] && candles[i - 1].close <= bb.up[i - 1];
      const breakDn = c.close < bb.lo[i] && candles[i - 1].close >= bb.lo[i - 1];
      const upTrend = e9[i] > e21[i] && c.close > e50[i];
      const dnTrend = e9[i] < e21[i] && c.close < e50[i];

      let longScore = 0, shortScore = 0;
      if (crossUp) longScore += 2;
      if (crossDn) shortScore += 2;
      if (breakUp) longScore += 1.2;
      if (breakDn) shortScore += 1.2;
      if (r[i] > 52) longScore += 1;
      if (r[i] < 48) shortScore += 1;
      if (r[i] < oversold) longScore += 0.8;
      if (r[i] > overbought) shortScore += 0.8;
      if (upTrend) longScore += 0.8;
      if (dnTrend) shortScore += 0.8;
      const volMult = volMa[i] ? vols[i] / volMa[i] : 1;
      if (volMult > 1.6) { if (c.close >= c.open) longScore += 0.6; else shortScore += 0.6; }

      if (longScore >= sens && longScore > shortScore + 0.8 && i - lastLong >= gap) {
        out.push({ i: i, time: c.time, price: c.low, side: 'long', score: longScore });
        lastLong = i;
      } else if (shortScore >= sens && shortScore > longScore + 0.8 && i - lastShort >= gap) {
        out.push({ i: i, time: c.time, price: c.high, side: 'short', score: shortScore });
        lastShort = i;
      }
    }
    return out;
  }

  /* whale candles — volume spike multiplier adjustable */
  function whales(candles, mult) {
    mult = mult === undefined || mult === null ? 2.5 : mult;
    const vols = candles.map(function (c) { return c.volume || 0; });
    const volMa = sma(vols, 20);
    const out = [];
    let last = -999;
    const n = candles.length;
    for (let i = Math.max(20, n - 120); i < n; i++) {
      const ma = volMa[i];
      if (!ma) continue;
      const m = vols[i] / ma;
      if (m >= mult && i - last >= 3) {
        out.push({
          i: i, time: candles[i].time, mult: m, price: candles[i].close,
          up: candles[i].close >= candles[i].open
        });
        last = i;
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------
     full analysis — kept for the screener and the signal alert engine
     ------------------------------------------------------------------ */
  function analyze(candles, opts) {
    opts = opts || {};
    const n = candles.length;
    const closes = candles.map(function (c) { return c.close; });
    const vols = candles.map(function (c) { return c.volume || 0; });

    const e9 = ema(closes, 9), e21 = ema(closes, 21), e50 = ema(closes, 50);
    const r = rsi(closes, 14);
    const volMa = sma(vols, 20);
    const bb = bbands(closes, 20, 2);
    const a14 = atr(candles, 14);
    const sig = signals(candles, {});
    const wh = whales(candles, 2.5);
    const lv = opts.levels === false ? [] : levels(candles, a14);
    const gaps = opts.fvg === false ? [] : fvgs(candles);

    const li = n - 1;
    const lastC = candles[li] || null;
    if (!lastC) {
      return {
        ema9: e9, ema21: e21, ema50: e50, rsi: r, volMa: volMa, bb: bb, atr: a14,
        signals: [], levels: [], whales: [], fvgs: [],
        last: { rsi: null, ema9: null, ema21: null, ema50: null, volMult: 1, trend: 'flat', score: 0, signal: null, close: null }
      };
    }
    const volMultLast = volMa[li] ? vols[li] / volMa[li] : 1;
    const trend = e9[li] > e21[li] ? (lastC.close > e50[li] ? 'up' : 'weak-up')
      : (e9[li] < e21[li] ? (lastC.close < e50[li] ? 'down' : 'weak-down') : 'flat');
    const lastSignalObj = sig.length ? sig[sig.length - 1] : null;

    let score = 0;
    if (e9[li] !== null && e21[li] !== null) {
      score += e9[li] > e21[li] ? 1.5 : -1.5;
      score += lastC.close > e50[li] ? 0.8 : -0.8;
    }
    if (r[li] !== null) score += ZT.util.clamp((r[li] - 50) / 22, -2, 2);
    if (bb.up[li] !== null && lastC.close > bb.up[li]) score += 0.7;
    if (bb.lo[li] !== null && lastC.close < bb.lo[li]) score -= 0.7;
    if (volMultLast > 1.6) score += (lastC.close >= lastC.open ? 0.6 : -0.6);

    return {
      ema9: e9, ema21: e21, ema50: e50, rsi: r, volMa: volMa,
      bb: { up: bb.up, mid: bb.mid, lo: bb.lo }, atr: a14,
      signals: sig, levels: lv, whales: wh, fvgs: gaps,
      last: {
        rsi: r[li], ema9: e9[li], ema21: e21[li], ema50: e50[li],
        volMult: volMultLast, trend: trend, score: score,
        signal: lastSignalObj && (n - 1 - lastSignalObj.i) <= 5 ? lastSignalObj : null,
        close: lastC.close
      }
    };
  }

  /* ==================================================================
     indicator catalogue — the user picks, adds, tunes and removes these
     ================================================================== */
  const IND_TYPES = {
    ema: {
      name: 'EMA', ko: '지수이동평균', kind: 'overlay', color: '#f0b90b', multi: true,
      sub: '기간을 직접 넣어 여러 개 겹칠 수 있습니다.',
      params: [{ key: 'period', label: '기간', min: 2, max: 400, step: 1, def: 20 }]
    },
    sma: {
      name: 'SMA', ko: '단순이동평균', kind: 'overlay', color: '#e91e63', multi: true,
      sub: '단순 이동평균. 기간과 색상을 직접 지정합니다.',
      params: [{ key: 'period', label: '기간', min: 2, max: 400, step: 1, def: 20 }]
    },
    bb: {
      name: 'Bollinger', ko: '볼린저밴드', kind: 'overlay', color: '#5b93ff', multi: false,
      sub: '기간과 표준편차 배수를 조절해 상·하단 밴드를 그립니다.',
      params: [
        { key: 'period', label: '기간', min: 5, max: 200, step: 1, def: 20 },
        { key: 'mult', label: '표준편차', min: 0.5, max: 4, step: 0.1, def: 2 }
      ]
    },
    cloud: {
      name: 'Cloud Trend', ko: '추세 구름대', kind: 'overlay', color: '#4fc3f7', multi: false,
      sub: '단기·장기 EMA 구름대와 기준선. 구름 위는 상승, 아래는 하락 추세.',
      params: [
        { key: 'fast', label: '단기', min: 2, max: 100, step: 1, def: 9 },
        { key: 'slow', label: '장기', min: 3, max: 200, step: 1, def: 21 },
        { key: 'base', label: '기준', min: 5, max: 400, step: 1, def: 50 }
      ]
    },
    scalp: {
      name: 'Scalp Signals', ko: '단타 롱/숏', kind: 'overlay', color: '#2ee6c5', multi: false,
      sub: 'RSI·EMA 크로스·볼린저 돌파 조합. 민감도와 RSI 기준을 조절합니다.',
      params: [
        { key: 'sens', label: '민감도', min: 1, max: 6, step: 0.5, def: 3 },
        { key: 'rsi', label: 'RSI 기준', min: 15, max: 45, step: 1, def: 30 }
      ]
    },
    sr: {
      name: 'Support / Resistance', ko: '지지·저항', kind: 'overlay', color: '#26a69a', multi: false,
      sub: '피벗 고점·저점을 클러스터링해 가장 가까운 지지 3·저항 3을 표시.',
      params: []
    },
    whale: {
      name: 'Whale Volume', ko: '거래량 급등', kind: 'overlay', color: '#ffb23f', multi: false,
      sub: '20봉 평균 대비 지정 배수 이상 거래량 캔들을 강조합니다.',
      params: [{ key: 'mult', label: '배수', min: 1.5, max: 6, step: 0.1, def: 2.5 }]
    },
    fvg: {
      name: 'ICT FVG', ko: '페어밸류갭', kind: 'overlay', color: '#8b7bff', multi: false,
      sub: '3캔들 임밸런스(미체결 갭)를 레벨 박스로 표시.',
      params: []
    },
    rsi: {
      name: 'RSI', ko: '상대강도지수', kind: 'sub', color: '#b388ff', multi: true,
      sub: '메인 차트 아래 보조지표 창에 70/30 기준선과 함께 표시.',
      params: [{ key: 'period', label: '기간', min: 2, max: 60, step: 1, def: 14 }]
    },
    macd: {
      name: 'MACD', ko: '수렴확산', kind: 'sub', color: '#5b93ff', multi: false,
      sub: '메인 차트 아래 보조지표 창에 MACD·시그널·히스토그램 표시.',
      params: [
        { key: 'fast', label: '단기', min: 2, max: 100, step: 1, def: 12 },
        { key: 'slow', label: '장기', min: 3, max: 200, step: 1, def: 26 },
        { key: 'signal', label: '시그널', min: 2, max: 100, step: 1, def: 9 }
      ]
    }
  };

  let seq = 0;
  function newInd(type, overrides) {
    const def = IND_TYPES[type];
    if (!def) return null;
    const params = {};
    def.params.forEach(function (p) { params[p.key] = p.def; });
    seq += 1;
    const inst = {
      id: 'i' + Date.now().toString(36) + seq.toString(36),
      type: type,
      on: true,
      color: def.color,
      params: params
    };
    const o = Object.assign({}, overrides || {});
    if (o.params) {
      Object.keys(o.params).forEach(function (k) {
        if (isFinite(o.params[k])) params[k] = o.params[k];
      });
      delete o.params;
    }
    return Object.assign(inst, o);
  }

  /* default chart: one clean overlay so candles breathe */
  function defaultInds() {
    return [newInd('cloud')];
  }

  function normalizeInds(list) {
    if (!Array.isArray(list)) return defaultInds();
    const out = [];
    list.forEach(function (x) {
      if (!x) return;
      const def = IND_TYPES[x.type];
      if (!def) return;
      const params = {};
      def.params.forEach(function (p) {
        const v = x.params && x.params[p.key];
        params[p.key] = (v === undefined || v === null || !isFinite(v)) ? p.def : v;
      });
      out.push({
        id: x.id || ('i' + Math.random().toString(36).slice(2, 8)),
        type: x.type,
        on: x.on !== false,
        color: x.color || def.color,
        params: params
      });
    });
    return out.length ? out : defaultInds();
  }

  ZT.Ind = {
    sma: sma, ema: ema, rsi: rsi, atr: atr, analyze: analyze,
    bbands: bbands, macd: macd, signals: signals, whales: whales,
    fvgs: fvgs, levels: levels
  };
  ZT.IND_TYPES = IND_TYPES;
  ZT.newInd = newInd;
  ZT.defaultInds = defaultInds;
  ZT.normalizeInds = normalizeInds;
})();
