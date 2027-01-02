/* ============================================================
   ChartFlow — indicators.js
   pure math + the ChartFlow signal engine + indicator catalogue
   (all signals are visual reference only — no order execution)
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

  /* ---------- VWMA (volume-weighted moving average) ---------- */
  function vwma(candles, p) {
    p = Math.max(1, Math.round(p || 20));
    const out = new Array(candles.length).fill(null);
    let pv = 0, sv = 0;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const v = c.volume || 0;
      pv += c.close * v; sv += v;
      if (i >= p) {
        const o = candles[i - p];
        const ov = o.volume || 0;
        pv -= o.close * ov; sv -= ov;
      }
      if (i >= p - 1) out[i] = sv > 0 ? pv / sv : c.close;
    }
    return out;
  }

  /* ---------- SMA over a series that may contain nulls ---------- */
  function smaSeries(vals, p) {
    const out = new Array(vals.length).fill(null);
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] === null || vals[i] === undefined) continue;
      if (i < p - 1) continue;
      let s = 0, ok = true;
      for (let j = i - p + 1; j <= i; j++) {
        if (vals[j] === null || vals[j] === undefined) { ok = false; break; }
        s += vals[j];
      }
      if (ok) out[i] = s / p;
    }
    return out;
  }

  /* ---------- Stochastic oscillator (K, smoothed K, D) ---------- */
  function stochastic(candles, kP, kS, dS) {
    kP = Math.max(2, Math.round(kP || 25));
    kS = Math.max(1, Math.round(kS || 4));
    dS = Math.max(1, Math.round(dS || 4));
    const n = candles.length;
    const rawK = new Array(n).fill(null);
    for (let i = kP - 1; i < n; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i - kP + 1; j <= i; j++) {
        if (candles[j].high > hi) hi = candles[j].high;
        if (candles[j].low < lo) lo = candles[j].low;
      }
      rawK[i] = hi > lo ? ((candles[i].close - lo) / (hi - lo)) * 100 : 50;
    }
    const k = smaSeries(rawK, kS);
    const d = smaSeries(k, dS);
    return { k: k, d: d };
  }

  /* ---------- ADX (Wilder, 14) ---------- */
  function adx(candles, p) {
    p = Math.max(2, Math.round(p || 14));
    const n = candles.length;
    const out = new Array(n).fill(null);
    if (n < p * 2 + 2) return out;
    let smTR = 0, smP = 0, smM = 0;
    let dxSum = 0, dxCount = 0, adxPrev = null;
    for (let i = 1; i < n; i++) {
      const c = candles[i], pc = candles[i - 1];
      const up = c.high - pc.high, dn = pc.low - c.low;
      const plusDM = (up > dn && up > 0) ? up : 0;
      const minusDM = (dn > up && dn > 0) ? dn : 0;
      const tr = Math.max(c.high - c.low, Math.abs(c.high - pc.close), Math.abs(c.low - pc.close));
      if (i <= p) { smTR += tr; smP += plusDM; smM += minusDM; }
      else {
        smTR = smTR - smTR / p + tr;
        smP = smP - smP / p + plusDM;
        smM = smM - smM / p + minusDM;
      }
      if (i < p) continue;
      const diP = smTR > 0 ? 100 * smP / smTR : 0;
      const diM = smTR > 0 ? 100 * smM / smTR : 0;
      const dx = (diP + diM) > 0 ? 100 * Math.abs(diP - diM) / (diP + diM) : 0;
      if (adxPrev === null) {
        dxSum += dx; dxCount++;
        if (dxCount === p) { adxPrev = dxSum / p; out[i] = adxPrev; }
      } else {
        adxPrev = (adxPrev * (p - 1) + dx) / p;
        out[i] = adxPrev;
      }
    }
    return out;
  }

  /* ---------- AW regime (BTC 1D: EMA50 / EMA200 + ADX) ----------
     BULL  : EMA fast > EMA slow and close > EMA slow with ADX >= adxMin
     BEAR  : EMA fast < EMA slow and close < EMA slow with ADX >= adxMin
     SIDE  : everything else (including weak ADX)                       */
  function awRegime(candles, opts) {
    const o = opts || {};
    const fast = Math.max(2, Math.round(o.fast || 50));
    const slow = Math.max(3, Math.round(o.slow || 200));
    const adxP = Math.max(2, Math.round(o.adx || 14));
    const adxMin = o.adxMin === undefined || o.adxMin === null ? 18 : +o.adxMin;
    const n = candles.length;
    if (n < slow + 3) return null;
    const closes = candles.map(function (c) { return c.close; });
    const ef = ema(closes, fast), es = ema(closes, slow);
    const ax = adx(candles, adxP);
    const i = n - 1;
    if (ef[i] === null || es[i] === null) return null;
    const close = closes[i];
    const adxV = ax[i];
    let state;
    if (adxV !== null && adxV !== undefined && adxV < adxMin) state = 'SIDE';
    else if (ef[i] > es[i] && close > es[i]) state = 'BULL';
    else if (ef[i] < es[i] && close < es[i]) state = 'BEAR';
    else state = 'SIDE';
    return {
      state: state, close: close, emaFast: ef[i], emaSlow: es[i], adx: adxV,
      adxMin: adxMin, fast: fast, slow: slow, asOf: candles[i].time
    };
  }

  /* ---------- S5: Donchian breakout entry + 10-bar opposite breakout / 6×ATR trail ----------
     Signals are confirmed on CLOSED bars only (the forming bar never emits).
     Visual reference only — no orders are placed.                                  */
  function s5(candles, opts) {
    const o = opts || {};
    const N = Math.max(5, Math.round(o.entry || 20));
    const M = Math.max(2, Math.round(o.exit || 10));
    const AP = Math.max(2, Math.round(o.atr || 14));
    const K = o.mult === undefined || o.mult === null ? 6 : +o.mult;
    const n = candles.length;
    const out = {
      ready: false, upper: new Array(n).fill(null), lower: new Array(n).fill(null),
      trails: [], signals: [], live: null, pos: null,
      entryPeriod: N, exitPeriod: M, atrPeriod: AP, mult: K
    };
    if (n < N + AP + 5) return out;
    const closedEnd = n - 2;
    const eu = new Array(n).fill(null), el = new Array(n).fill(null);
    const xu = new Array(n).fill(null), xl = new Array(n).fill(null);
    for (let i = 1; i < n; i++) {
      if (i >= N) {
        let hi = -Infinity, lo = Infinity;
        for (let j = i - N; j <= i - 1; j++) {
          if (candles[j].high > hi) hi = candles[j].high;
          if (candles[j].low < lo) lo = candles[j].low;
        }
        eu[i] = hi; el[i] = lo; out.upper[i] = hi; out.lower[i] = lo;
      }
      if (i >= M) {
        let hi = -Infinity, lo = Infinity;
        for (let j = i - M; j <= i - 1; j++) {
          if (candles[j].high > hi) hi = candles[j].high;
          if (candles[j].low < lo) lo = candles[j].low;
        }
        xu[i] = hi; xl[i] = lo;
      }
    }
    const a14 = atr(candles, AP);
    let pos = null;
    const start = Math.max(N + 1, AP + 1);
    for (let i = start; i <= closedEnd; i++) {
      const c = candles[i], a = a14[i];
      if (a === null || eu[i] === null) continue;
      if (!pos) {
        if (c.close > eu[i]) {
          pos = { dir: 1, entryIdx: i, entryTime: c.time, entryPrice: c.close, extreme: c.high,
            stop: c.close - K * a, points: [{ i: i, price: c.close - K * a }] };
          out.signals.push({ i: i, time: c.time, side: 'buy', kind: 'entry', price: c.close });
        } else if (c.close < el[i]) {
          pos = { dir: -1, entryIdx: i, entryTime: c.time, entryPrice: c.close, extreme: c.low,
            stop: c.close + K * a, points: [{ i: i, price: c.close + K * a }] };
          out.signals.push({ i: i, time: c.time, side: 'sell', kind: 'entry', price: c.close });
        }
        continue;
      }
      if (pos.dir === 1) {
        const hitStop = c.low <= pos.stop;
        const hitOpp = c.close < xl[i];
        if (hitStop || hitOpp) {
          pos.points.push({ i: i, price: pos.stop });
          pos.endIdx = i; pos.ended = true;
          pos.exitKind = hitStop ? 'trail' : 'exit';
          pos.exitPrice = hitStop ? pos.stop : c.close;
          out.signals.push({ i: i, time: c.time, side: 'sell', kind: pos.exitKind, price: pos.exitPrice });
          out.trails.push(pos); pos = null;
        } else {
          pos.extreme = Math.max(pos.extreme, c.high);
          pos.stop = Math.max(pos.stop, pos.extreme - K * a);
          pos.points.push({ i: i, price: pos.stop });
        }
      } else {
        const hitStop = c.high >= pos.stop;
        const hitOpp = c.close > xu[i];
        if (hitStop || hitOpp) {
          pos.points.push({ i: i, price: pos.stop });
          pos.endIdx = i; pos.ended = true;
          pos.exitKind = hitStop ? 'trail' : 'exit';
          pos.exitPrice = hitStop ? pos.stop : c.close;
          out.signals.push({ i: i, time: c.time, side: 'buy', kind: pos.exitKind, price: pos.exitPrice });
          out.trails.push(pos); pos = null;
        } else {
          pos.extreme = Math.min(pos.extreme, c.low);
          pos.stop = Math.min(pos.stop, pos.extreme + K * a);
          pos.points.push({ i: i, price: pos.stop });
        }
      }
    }
    if (pos) {
      const lastPt = pos.points[pos.points.length - 1];
      if (lastPt.i < n - 1) pos.points.push({ i: n - 1, price: pos.stop, live: true });
      out.live = pos;
      out.pos = { dir: pos.dir, stop: pos.stop, entryIdx: pos.entryIdx, entryPrice: pos.entryPrice };
    }
    out.ready = true; out.closedEnd = closedEnd;
    return out;
  }

  /* ---------- UltraRR: Bollinger squeeze (inside Keltner) breakout + ATR trail ----------
     Closed bars only. Visual reference only — no orders are placed.          */
  function squeezeBreak(candles, opts) {
    const o = opts || {};
    const BP = Math.max(5, Math.round(o.bb || 20));
    const BM = o.bbMult === undefined || o.bbMult === null ? 2 : +o.bbMult;
    const KP = Math.max(5, Math.round(o.kc || 20));
    const KM = o.kcMult === undefined || o.kcMult === null ? 1.5 : +o.kcMult;
    const VM = o.volMult === undefined || o.volMult === null ? 1.2 : +o.volMult;
    const EP = Math.max(5, Math.round(o.ema || 50));
    const AP = Math.max(2, Math.round(o.atr || 14));
    const TK = o.trailMult === undefined || o.trailMult === null ? 2.5 : +o.trailMult;
    const n = candles.length;
    const out = { ready: false, bb: null, kc: null, squeeze: [], signals: [], trails: [], live: null, pos: null };
    if (n < Math.max(BP, KP, EP) + 12) return out;
    const closes = candles.map(function (c) { return c.close; });
    const vols = candles.map(function (c) { return c.volume || 0; });
    const bb = bbands(closes, BP, BM);
    const emaK = ema(closes, KP);
    const aK = atr(candles, KP);
    const kUp = new Array(n).fill(null), kLo = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      if (emaK[i] !== null && aK[i] !== null) {
        kUp[i] = emaK[i] + KM * aK[i];
        kLo[i] = emaK[i] - KM * aK[i];
      }
    }
    const squeeze = new Array(n).fill(false);
    for (let i = 0; i < n; i++) {
      if (bb.up[i] !== null && kUp[i] !== null) squeeze[i] = bb.up[i] < kUp[i] && bb.lo[i] > kLo[i];
    }
    const volMa = sma(vols, 20);
    const eTrend = ema(closes, EP);
    const a14 = atr(candles, AP);
    const closedEnd = n - 2;
    let pos = null;
    const start = Math.max(BP + 1, KP + 2, EP + 1, 21);
    for (let i = start; i <= closedEnd; i++) {
      const c = candles[i], a = a14[i];
      if (a === null || bb.up[i] === null || eTrend[i] === null) continue;
      const armed = squeeze[i - 1] || squeeze[i - 2] || squeeze[i - 3];
      const vOk = volMa[i] ? vols[i] >= volMa[i] * VM : true;
      if (!pos) {
        if (armed && c.close > bb.up[i] && c.close > eTrend[i] && vOk) {
          pos = { dir: 1, entryIdx: i, entryTime: c.time, entryPrice: c.close, extreme: c.high,
            stop: c.close - TK * a, points: [{ i: i, price: c.close - TK * a }] };
          out.signals.push({ i: i, time: c.time, side: 'buy', kind: 'entry', price: c.close });
        } else if (armed && c.close < bb.lo[i] && c.close < eTrend[i] && vOk) {
          pos = { dir: -1, entryIdx: i, entryTime: c.time, entryPrice: c.close, extreme: c.low,
            stop: c.close + TK * a, points: [{ i: i, price: c.close + TK * a }] };
          out.signals.push({ i: i, time: c.time, side: 'sell', kind: 'entry', price: c.close });
        }
        continue;
      }
      if (pos.dir === 1) {
        if (c.low <= pos.stop) {
          pos.points.push({ i: i, price: pos.stop });
          pos.endIdx = i; pos.ended = true;
          out.signals.push({ i: i, time: c.time, side: 'sell', kind: 'trail', price: pos.stop });
          out.trails.push(pos); pos = null;
        } else {
          pos.extreme = Math.max(pos.extreme, c.high);
          pos.stop = Math.max(pos.stop, pos.extreme - TK * a);
          pos.points.push({ i: i, price: pos.stop });
        }
      } else {
        if (c.high >= pos.stop) {
          pos.points.push({ i: i, price: pos.stop });
          pos.endIdx = i; pos.ended = true;
          out.signals.push({ i: i, time: c.time, side: 'buy', kind: 'trail', price: pos.stop });
          out.trails.push(pos); pos = null;
        } else {
          pos.extreme = Math.min(pos.extreme, c.low);
          pos.stop = Math.min(pos.stop, pos.extreme + TK * a);
          pos.points.push({ i: i, price: pos.stop });
        }
      }
    }
    if (pos) {
      const lastPt = pos.points[pos.points.length - 1];
      if (lastPt.i < n - 1) pos.points.push({ i: n - 1, price: pos.stop, live: true });
      out.live = pos;
      out.pos = { dir: pos.dir, stop: pos.stop, entryIdx: pos.entryIdx, entryPrice: pos.entryPrice };
    }
    out.ready = true; out.closedEnd = closedEnd;
    out.bb = { up: bb.up, mid: bb.mid, lo: bb.lo };
    out.kc = { up: kUp, lo: kLo };
    out.squeeze = squeeze;
    return out;
  }

  /* ==================================================================
     통합지표 (All-in-One) — open-source standard logic set
       · Donchian channel (N-bar high/low + mid)
       · previous-day pivot (H+L+C)/3
       · Supertrend regime (big-flow background)
       · ATR ratchet trailing stop spawned by BEST signals
       · SMC swing structure (HH/HL/LH/LL), BOS/CHoCH, order blocks
       · BEST / MAIN / SUB signals — CONFIRMED ON CLOSED BARS ONLY
         (the last candle is the forming bar and never emits a signal,
          so nothing repaints after the bar closes)
     ================================================================== */
  function prevDayPivot(candles) {
    const n = candles.length;
    if (n < 2) return null;
    const last = candles[n - 1];
    const dayLast = Math.floor(last.time / 86400);
    let hi = -Infinity, lo = Infinity, cl = null, cnt = 0;
    for (let i = n - 2; i >= 0; i--) {
      const d = Math.floor(candles[i].time / 86400);
      if (d === dayLast - 1) {
        if (candles[i].high > hi) hi = candles[i].high;
        if (candles[i].low < lo) lo = candles[i].low;
        cl = candles[i].close;
        cnt++;
      } else if (cnt) break;
    }
    if (cnt >= 1 && cl !== null) return (hi + lo + cl) / 3;
    const p = candles[n - 2];
    return (p.high + p.low + p.close) / 3;
  }

  /* ==================================================================
     Volume Profile (시각 참고용) — tests/best_vp_filter_backtest.py 와 동일 정의
       · 직전 lookback봉(확정봉 endIdx 까지, look-ahead 없음)의 low~high 를 nbins 등폭 bin 으로 분할
       · 각 봉 거래량은 봉 [low, high] 와 겹치는 bin 에 겹침 비율만큼 비례 배분
       · POC = 거래량 최대 bin 의 중심
       · 가치영역(VA, 70%) = POC bin 에서 시작해 위/아래 이웃 bin 중 큰 쪽을 더해가며 누적 70% 도달까지 확장
       · VAH = 포함된 최상단 bin 의 위 경계, VAL = 최하단 bin 의 아래 경계
     ================================================================== */
  const VP_LOOKBACK = 100, VP_BINS = 48, VP_VA_PCT = 0.70;
  function volumeProfile(candles, endIdx, lookback, nbins, vaPct) {
    const start = endIdx - lookback + 1;
    if (start < 0 || endIdx >= candles.length) return null;
    let lo = Infinity, hi = -Infinity;
    for (let i = start; i <= endIdx; i++) {
      const b = candles[i];
      if (b.low < lo) lo = b.low;
      if (b.high > hi) hi = b.high;
    }
    if (!(hi > lo)) return null;
    const w = (hi - lo) / nbins;
    const vols = new Array(nbins).fill(0);
    for (let i = start; i <= endIdx; i++) {
      const b = candles[i];
      const v = b.volume || 0;
      if (v <= 0) continue;
      const bl = b.low, bh = b.high;
      if (bh <= bl) {
        const k = Math.min(nbins - 1, Math.max(0, Math.floor((b.close - lo) / w)));
        vols[k] += v;
        continue;
      }
      const k0 = Math.max(0, Math.floor((bl - lo) / w));
      const k1 = Math.min(nbins - 1, Math.floor((bh - lo) / w));
      const rng = bh - bl;
      for (let k = k0; k <= k1; k++) {
        const bLo = lo + k * w, bHi = bLo + w;
        const ov = Math.min(bh, bHi) - Math.max(bl, bLo);
        if (ov > 0) vols[k] += v * ov / rng;
      }
    }
    let tot = 0, pocK = 0;
    for (let k = 0; k < nbins; k++) {
      tot += vols[k];
      if (vols[k] > vols[pocK]) pocK = k;
    }
    if (tot <= 0) return null;
    let vaLo = pocK, vaHi = pocK, acc = vols[pocK];
    let up = pocK + 1, dn = pocK - 1;
    while (acc < vaPct * tot && (up < nbins || dn >= 0)) {
      const uv = up < nbins ? vols[up] : -1;
      const dv = dn >= 0 ? vols[dn] : -1;
      if (uv >= dv) {
        if (up > vaHi) vaHi = up;
        acc += vols[up];
        up++;
      } else {
        if (dn < vaLo) vaLo = dn;
        acc += vols[dn];
        dn--;
      }
    }
    return {
      lookback: lookback, nbins: nbins, lo: lo, hi: hi, binW: w,
      poc: lo + (pocK + 0.5) * w, pocK: pocK,
      vah: lo + (vaHi + 1) * w, val: lo + vaLo * w,
      vaLoK: vaLo, vaHiK: vaHi, vaFrac: acc / tot, total: tot
    };
  }

  /* v2.4.0 원본 강도 필터 (선택 토글 · 기본 OFF · 1D 진입봉 전용)
     ① 직전 30봉 방향 수익률 ≥ 20% — 롱: c[i]/c[i-30]−1 ≥ 0.20, 숏: 1−c[i]/c[i-30] ≥ 0.20
     ② 거래량 v[i] ≥ 직전 20봉 평균 거래량 × 1.3 (v20 기준)
     90일 극값 돌파는 설명용 참고. 원본 표본 5개 사후 fitting — 과최적화 위험. */
  function strengthOK(candles, i, side) {
    if (!Array.isArray(candles) || i < 30 || !candles[i]) return false;
    const c = candles[i], base = candles[i - 30];
    if (!c || !base) return false;
    if (!(isFinite(base.close) && base.close > 0 && isFinite(c.close))) return false;
    const ratio = c.close / base.close;
    const ret = side === 'buy' ? (ratio - 1) : (1 - ratio);
    if (!(ret >= 0.20)) return false;
    let sum = 0;
    for (let k = i - 20; k <= i - 1; k++) {
      if (k < 0 || !candles[k]) return false;
      sum += isFinite(candles[k].volume) ? +candles[k].volume : 0;
    }
    const avg = sum / 20;
    if (!(avg > 0)) return false;
    const vol = isFinite(c.volume) ? +c.volume : 0;
    return vol >= avg * 1.3;
  }

  function allInOne(candles, opts) {
    const o = opts || {};
    const P = Math.max(2, Math.round(o.period || 20));
    const AP = Math.max(2, Math.round(o.atr || 14));
    const M = o.mult === undefined || o.mult === null ? 2.5 : +o.mult;
    const SW = Math.max(2, Math.round(o.swing || 5));
    /* v2.3.0 BEST 최종 규칙 옵션 — 진입봉별 상위 방향 시퀀스, 혼조 금지 토글(기본 OFF), 같은 방향 최소 6봉 간격 */
    const dirSeq = Array.isArray(o.dirSeq) ? o.dirSeq : null;
    const dirMixSeq = Array.isArray(o.dirMixedSeq) ? o.dirMixedSeq : null;
    const blockMixed = !!o.blockMixed;
    const origStrength = !!o.origStrength;   /* v2.4.0 원본 강도 필터 (기본 OFF · 1D 진입봉에만 적용하도록 호출자가 판단) */
    const longOnly = !!o.longOnly;           /* v2.4.0 양방향 기본 ON — OFF(롱 전용)일 때만 숏 BEST를 만들지 않는다 */
    const BEST_GAP = o.bestGap === undefined || o.bestGap === null ? 6 : Math.max(1, Math.round(+o.bestGap));
    const flag = function (k) { return o[k] === undefined || o[k] === null ? 1 : (+o[k] ? 1 : 0); };
    const layer = { ch: flag('ch'), piv: flag('piv'), bg: flag('bg'), trail: flag('trail'), smc: flag('smc'),
      ob: flag('ob'), best: flag('best'), main: flag('main'), sub: flag('sub'),
      /* 매물대 선(시각 참고용)은 기본 OFF — 미지정 시 0 */
      vp: (o.vp === undefined || o.vp === null) ? 0 : (+o.vp ? 1 : 0) };
    const n = candles.length;
    const empty = { ready: false, period: P, pivot: null, closedEnd: -1, dir: 1, last: null, layers: layer, vp: null,
      donchian: { upper: [], lower: [], mid: [] }, regime: [], trails: [], swings: [], breaks: [], obs: [], signals: [],
      atr: null, bestGap: BEST_GAP, hasDir: !!dirSeq, origStrength: origStrength, longOnly: longOnly };
    if (n < 30) return empty;
    const closedEnd = n - 2;   // last CLOSED bar — the last candle is still forming

    /* ---- Donchian channel ---- */
    const dUpper = new Array(n).fill(null), dLower = new Array(n).fill(null), dMid = new Array(n).fill(null);
    for (let i = P - 1; i < n; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i - P + 1; j <= i; j++) {
        if (candles[j].high > hi) hi = candles[j].high;
        if (candles[j].low < lo) lo = candles[j].low;
      }
      dUpper[i] = hi; dLower[i] = lo; dMid[i] = (hi + lo) / 2;
    }

    /* ---- ATR + Supertrend regime (closed bars only) ---- */
    const atrArr = atr(candles, AP);
    const dirs = new Array(n).fill(0);
    let fUp = null, fLo = null, stDir = 1;
    for (let i = AP; i <= closedEnd; i++) {
      const a = atrArr[i];
      if (a === null || a === undefined) continue;
      const hl2 = (candles[i].high + candles[i].low) / 2;
      const bu = hl2 + M * a, bl = hl2 - M * a;
      if (fUp === null) {
        fUp = bu; fLo = bl; stDir = candles[i].close >= bl ? 1 : -1;
      } else {
        const pc = candles[i - 1].close;
        const nUp = (bu < fUp || pc > fUp) ? bu : fUp;
        const nLo = (bl > fLo || pc < fLo) ? bl : fLo;
        if (stDir === 1) stDir = candles[i].close < nLo ? -1 : 1;
        else stDir = candles[i].close > nUp ? 1 : -1;
        fUp = nUp; fLo = nLo;
      }
      dirs[i] = stDir;
    }
    let lastDir = 0;
    for (let i = 0; i < n; i++) {
      if (i > closedEnd) { dirs[i] = lastDir || 1; continue; }
      if (dirs[i]) lastDir = dirs[i];
    }

    /* ---- previous-day pivot ---- */
    const pivot = layer.piv ? prevDayPivot(candles) : null;

    /* ---- volume profile lines (visual reference only, default OFF): last 100 closed bars ---- */
    const vp = layer.vp ? volumeProfile(candles, closedEnd, VP_LOOKBACK, VP_BINS, VP_VA_PCT) : null;

    /* ---- SMC swing pivots (left/right SW bars, closed bars only) ---- */
    const rawSwings = [];
    for (let i = SW; i <= closedEnd - SW; i++) {
      let isH = true, isL = true;
      const c = candles[i];
      for (let j = i - SW; j <= i + SW; j++) {
        if (j === i) continue;
        if (candles[j].high >= c.high) isH = false;
        if (candles[j].low <= c.low) isL = false;
      }
      if (isH) rawSwings.push({ i: i, time: c.time, price: c.high, side: 'H' });
      if (isL) rawSwings.push({ i: i, time: c.time, price: c.low, side: 'L' });
    }
    rawSwings.sort(function (a, b) { return a.i - b.i; });
    const swings = [];
    let prevH = null, prevL = null;
    rawSwings.forEach(function (s) {
      if (s.side === 'H') {
        s.label = prevH === null ? 'HH' : (s.price > prevH ? 'HH' : 'LH');
        prevH = s.price;
      } else {
        s.label = prevL === null ? 'LL' : (s.price < prevL ? 'LL' : 'HL');
        prevL = s.price;
      }
      swings.push(s);
    });
    const confirmAt = {};
    swings.forEach(function (s) {
      const at = s.i + SW;
      if (!confirmAt[at]) confirmAt[at] = [];
      confirmAt[at].push(s);
    });

    /* ---- main pass over closed bars: structure, OB, signals, trailing ---- */
    let trend = 0, activeH = null, activeL = null;
    const breaks = [], obs = [], signals = [], trails = [];
    const lastBest = { buy: -999, sell: -999 };
    const lastMain = { buy: -999, sell: -999 };
    const lastSub = { buy: -999, sell: -999 };
    const start = Math.max(P + 1, AP + 2, SW * 2 + 2, 30);

    for (let i = start; i <= closedEnd; i++) {
      const c = candles[i];
      const a = atrArr[i] || (c.close * 0.005);
      const bull = c.close > c.open, bear = c.close < c.open;

      if (confirmAt[i]) {
        confirmAt[i].forEach(function (s) { if (s.side === 'H') activeH = s; else activeL = s; });
      }
      if (!trend) trend = dirs[i] || 1;

      /* structure break: BOS = continuation, CHoCH = reversal */
      let brk = null;
      if (activeH && c.close > activeH.price) {
        brk = { i: i, time: c.time, price: activeH.price, fromIdx: activeH.i, fromTime: candles[activeH.i].time,
          kind: trend === 1 ? 'BOS' : 'CHoCH', dir: 1 };
        trend = 1; activeH = null;
      } else if (activeL && c.close < activeL.price) {
        brk = { i: i, time: c.time, price: activeL.price, fromIdx: activeL.i, fromTime: candles[activeL.i].time,
          kind: trend === -1 ? 'BOS' : 'CHoCH', dir: -1 };
        trend = -1; activeL = null;
      }
      if (brk) {
        breaks.push(brk);
        /* order block = last opposite candle before the break */
        let obIdx = -1;
        for (let j = i - 1; j >= Math.max(0, i - 15); j--) {
          const cj = candles[j];
          if (brk.dir === 1 && cj.close < cj.open) { obIdx = j; break; }
          if (brk.dir === -1 && cj.close > cj.open) { obIdx = j; break; }
        }
        if (obIdx >= 0) {
          const oc = candles[obIdx];
          const obDir = brk.dir === 1 ? 'demand' : 'supply';
          const lastOb = obs[obs.length - 1];
          if (!lastOb || lastOb.dir !== obDir || brk.i - lastOb.createdIdx > 2) {
            obs.push({ i: obIdx, t1: oc.time, createdIdx: brk.i, top: oc.high, bottom: oc.low, dir: obDir });
          }
        }
      }

      /* ---- ratchet trailing stop: advance active trails on this bar (before signals,
              so 'a live trail in this direction' is judged at this bar's close) ---- */
      for (let t = 0; t < trails.length; t++) {
        const tr = trails[t];
        if (tr.ended || i < tr.startIdx) continue;
        if (!tr.points.length) {
          /* first bar after the signal bar — seed the stop, never ends on its birth bar */
          tr.stop = tr.dir === 1 ? Math.max(tr.seed, c.low - a * M) : Math.min(tr.seed, c.high + a * M);
          tr.points.push({ i: i, time: c.time, price: tr.stop });
          continue;
        }
        const touched = tr.dir === 1 ? c.low <= tr.stop : c.high >= tr.stop;
        if (touched) {
          tr.points.push({ i: i, time: c.time, price: tr.stop });
          tr.ended = true; tr.endIdx = i;
          continue;
        }
        tr.stop = tr.dir === 1 ? Math.max(tr.stop, c.low - a * M) : Math.min(tr.stop, c.high + a * M);
        tr.points.push({ i: i, time: c.time, price: tr.stop });
      }

      /* ---- signals (closed bar only) ---- */
      const prevUp = dUpper[i - 1], prevLo = dLower[i - 1], prevMid = dMid[i - 1];
      let sig = null;
      let mainSig = null, subSig = null, bestSig = null;
      if (prevMid !== null && prevUp !== null) {
        const pc = candles[i - 1].close;
        /* MAIN / SUB — 표시·선택 알림용이며 기본 진입 신호가 아니다 (기존 표시 로직 유지) */
        const mainBuy = dirs[i - 1] === -1 && (c.close > prevUp || (brk && brk.dir === 1));
        const mainSell = dirs[i - 1] === 1 && (c.close < prevLo || (brk && brk.dir === -1));
        const subBuy = c.low < prevLo && c.close > prevLo && bull && (Math.min(c.open, c.close) - c.low) >= 0;
        const subSell = c.high > prevUp && c.close < prevUp && bear;

        /* BEST 최종 규칙 (진입봉 마감 확정 · 리페인팅 없음)
           ① 상위 방향과 일치 (혼조 금지 토글 ON이면 최근 마감 상위 방향봉 3개 모두 같은 방향일 때만)
           ② 종가가 진입봉 중앙선의 방향 쪽 (롱: 종가 ≥ 중앙선, 숏: 종가 < 중앙선)
           ③ 중앙선 기울기 mid[i] vs mid[i-5] 방향 일치 (동일 허용: 롱 ≥, 숏 ≤)
           ④ 직전 10봉 고점 돌파(롱: c > max h[i-10..i-1]) / 저점 이탈(숏: c < min l[i-10..i-1])
           ⑤ 봉 몸통 방향 일치 (롱: c > o, 숏: c < o)
           ⑥ 같은 방향 BEST는 최소 6봉 간격 (i - lastSameDirBestIdx >= 6) */
        const dMidNow = dMid[i], m5 = i >= 5 ? dMid[i - 5] : null;
        if (layer.best && dMidNow !== null && m5 !== null) {
          let hh = -Infinity, ll = Infinity;
          for (let k = Math.max(0, i - 10); k <= i - 1; k++) {
            if (candles[k].high > hh) hh = candles[k].high;
            if (candles[k].low < ll) ll = candles[k].low;
          }
          const hasDir = !!dirSeq;
          const hDir = hasDir ? (+dirSeq[i] || 0) : 0;
          const hMix = !!(hasDir && dirMixSeq && dirMixSeq[i]);
          const dirOk = hasDir ? (hDir !== 0 && (!blockMixed || !hMix)) : true;
          let bestBuy = dirOk && hDir !== -1 && c.close >= dMidNow && dMidNow >= m5 && c.close > hh && bull;
          let bestSell = dirOk && hDir !== 1 && c.close < dMidNow && dMidNow <= m5 && c.close < ll && bear;
          /* 원본 강도 필터 (선택 · 기본 OFF): 30봉 방향 수익률 ≥ 20% & 거래량 ≥ 직전 20봉 평균 × 1.3 */
          if (origStrength) {
            if (bestBuy && !strengthOK(candles, i, 'buy')) bestBuy = false;
            if (bestSell && !strengthOK(candles, i, 'sell')) bestSell = false;
          }
          if (longOnly) bestSell = false;
          if (bestBuy && i - lastBest.buy >= BEST_GAP) {
            bestSig = { i: i, time: c.time, kind: 'BEST', side: 'buy', price: c.low }; lastBest.buy = i;
          } else if (bestSell && i - lastBest.sell >= BEST_GAP) {
            bestSig = { i: i, time: c.time, kind: 'BEST', side: 'sell', price: c.high }; lastBest.sell = i;
          }
        }
        if (layer.main && mainBuy && i - lastMain.buy >= 6) {
          mainSig = { i: i, time: c.time, kind: 'MAIN', side: 'buy', price: c.low }; lastMain.buy = i;
        } else if (layer.main && mainSell && i - lastMain.sell >= 6) {
          mainSig = { i: i, time: c.time, kind: 'MAIN', side: 'sell', price: c.high }; lastMain.sell = i;
        }
        if (layer.sub && subBuy && i - lastSub.buy >= 6) {
          subSig = { i: i, time: c.time, kind: 'SUB', side: 'buy', price: c.low }; lastSub.buy = i;
        } else if (layer.sub && subSell && i - lastSub.sell >= 6) {
          subSig = { i: i, time: c.time, kind: 'SUB', side: 'sell', price: c.high }; lastSub.sell = i;
        }
        if (mainSig) signals.push(mainSig);
        if (subSig) signals.push(subSig);
        if (bestSig) signals.push(bestSig);
        sig = bestSig || subSig || mainSig;
      }

      /* ---- spawn a trail after a BEST signal (only if none in that direction) ----
              trails are always tracked (they are the exit logic); the '추적선' layer only toggles drawing */
      if (bestSig) {
        const dir = bestSig.side === 'buy' ? 1 : -1;
        const same = trails.some(function (t) { return !t.ended && t.dir === dir; });
        if (!same) {
          trails.forEach(function (t) { if (!t.ended && t.dir === -dir) { t.ended = true; t.endIdx = i; } });
          trails.push({
            dir: dir, startIdx: i + 1, seed: dir === 1 ? c.low - a * M : c.high + a * M,
            stop: null, points: [], ended: false, sigIdx: i, sigTime: c.time
          });
        }
      }
    }

    /* extend still-active trails to the forming bar (no ratchet until the bar closes) */
    trails.forEach(function (tr) {
      if (tr.ended || !tr.points.length || tr.stop === null) return;
      const lastPt = tr.points[tr.points.length - 1];
      if (lastPt.i < n - 1) {
        tr.points.push({ i: n - 1, time: candles[n - 1].time, price: tr.stop, live: true });
      }
    });

    /* ---- order blocks: drop broken ones, keep the 2 most recent per side ---- */
    const liveObs = [];
    obs.forEach(function (ob) {
      let broken = false;
      for (let k = ob.createdIdx + 1; k <= closedEnd; k++) {
        if (ob.dir === 'demand' && candles[k].close < ob.bottom) { broken = true; break; }
        if (ob.dir === 'supply' && candles[k].close > ob.top) { broken = true; break; }
      }
      if (!broken) liveObs.push(ob);
    });
    const demandObs = liveObs.filter(function (o) { return o.dir === 'demand'; }).slice(-2);
    const supplyObs = liveObs.filter(function (o) { return o.dir === 'supply'; }).slice(-2);
    const keptObs = demandObs.concat(supplyObs).sort(function (a, b) { return a.i - b.i; });

    const lastSig = signals.length ? signals[signals.length - 1] : null;
    return {
      ready: true, period: P, pivot: pivot, closedEnd: closedEnd, layers: layer, vp: vp,
      dir: dirs[closedEnd] || 1, last: lastSig,
      donchian: { upper: dUpper, lower: dLower, mid: dMid },
      regime: dirs, trails: trails, swings: swings, breaks: breaks, obs: keptObs, signals: signals,
      atr: atrArr, bestGap: BEST_GAP, hasDir: !!dirSeq, origStrength: origStrength, longOnly: longOnly
    };
  }

  /* ==================================================================
     상위 시간봉 방향 (v2.3.0 최종 규칙)
       · 마지막으로 닫힌 상위 봉 종가 >= 그 시점 돈치안 20 중앙선 → 상승(매수 쪽, +1), 미만 → 하락(매도 쪽, -1)
       · 최근 마감 방향봉 3개가 모두 같은 방향일 때만 '혼조 아님'. 그 외(2:1 포함)는 모두 혼조(mixed = true)
       · 진행 중인 봉은 제외
     ================================================================== */
  const TF_SEC = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1D': 86400, '1W': 604800 };
  const BAR4H = 4 * 3600;
  function dirHigh(candles, opts) {
    const o = opts || {};
    const tf = o.tf || '4h';
    const barSec = Math.max(60, Math.round(o.barSec || TF_SEC[tf] || BAR4H));
    const P = Math.max(2, Math.round(o.period || 20));
    const nowSec = o.nowSec === undefined ? Math.floor(Date.now() / 1000) : o.nowSec;
    if (!Array.isArray(candles) || candles.length < P + 1) return null;
    let end = candles.length - 1;
    while (end >= 0 && candles[end].time + barSec > nowSec) end--;   // 아직 끝나지 않은 봉 제외
    if (end < P - 1) return null;
    const midAt = function (i) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i - P + 1; j <= i; j++) {
        if (candles[j].high > hi) hi = candles[j].high;
        if (candles[j].low < lo) lo = candles[j].low;
      }
      return (hi + lo) / 2;
    };
    const bars = [];                                               // 최신 닫힌 봉부터 최대 3개
    for (let i = end; i >= P - 1 && bars.length < 3; i--) {
      const mid = midAt(i);
      const close = candles[i].close;
      const side = close >= mid ? 1 : -1;                          // 동일(>=)은 상승 쪽
      bars.push({ time: candles[i].time, close: close, mid: mid, side: side });
    }
    if (!bars.length) return null;
    const latest = bars[0];
    const allSame = bars.length >= 3 && bars[0].side === bars[1].side && bars[1].side === bars[2].side;
    const mixed = !allSame;                                        // 2:1 포함 모두 혼조
    return {
      dir: latest.side, mixed: mixed,
      close: latest.close, mid: latest.mid, time: latest.time,
      period: P, tf: tf, barSec: barSec, bars: bars
    };
  }

  /* 진입봉 i마다 '그 봉이 마감될 때 알 수 있던' 상위 방향과 혼조 여부.
     dir[i] = +1/-1 (0 = 아직 데이터 없음), mixed[i] = 최근 마감 상위 방향봉 3개가 모두 같은 방향이 아님.
     진입봉 마감 시각까지 닫힌 상위 봉만 사용하므로 미래 데이터를 보지 않는다(리페인팅 없음). */
  function dirSeq(entry, dir, opts) {
    const o = opts || {};
    const P = Math.max(2, Math.round(o.period || 20));
    const dirTf = o.tf || '4h';
    const entryTf = o.entryTF || '1D';
    const dirSec = Math.max(60, Math.round(o.dirBarSec || TF_SEC[dirTf] || BAR4H));
    const entSec = Math.max(60, Math.round(o.entryBarSec || TF_SEC[entryTf] || 86400));
    const n = Array.isArray(entry) ? entry.length : 0;
    const outDir = new Array(n).fill(0), outMix = new Array(n).fill(false);
    if (!n || !Array.isArray(dir) || dir.length < P) return { ready: false, dir: outDir, mixed: outMix };
    const sides = new Array(dir.length).fill(0), mixes = new Array(dir.length).fill(true);
    for (let j = P - 1; j < dir.length; j++) {
      let hi = -Infinity, lo = Infinity;
      for (let k = j - P + 1; k <= j; k++) {
        if (dir[k].high > hi) hi = dir[k].high;
        if (dir[k].low < lo) lo = dir[k].low;
      }
      const mid = (hi + lo) / 2;
      const side = dir[j].close >= mid ? 1 : -1;
      sides[j] = side;
      const same3 = j >= P + 1 && sides[j] === sides[j - 1] && sides[j - 1] === sides[j - 2];
      mixes[j] = !same3;
    }
    let j = P - 1;
    for (let i = 0; i < n; i++) {
      const cutoff = entry[i].time + entSec;   // 진입봉 마감 시각 — 그때까지 닫힌 상위 봉만 사용
      while (j + 1 < dir.length && dir[j + 1].time + dirSec <= cutoff) j++;
      if (dir[j].time + dirSec <= cutoff) { outDir[i] = sides[j]; outMix[i] = mixes[j]; }
    }
    return { ready: true, dir: outDir, mixed: outMix, period: P, tf: dirTf, entryTF: entryTf };
  }
  function dir4h(candles, opts) {
    return dirHigh(candles, Object.assign({ tf: '4h', barSec: BAR4H }, opts || {}));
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
    },
    vwma: {
      name: 'VWMA', ko: '거래량 가중이동평균', kind: 'overlay', color: '#ffffff', multi: true,
      sub: '거래량을 가중치로 계산한 이동평균. 기본은 두꺼운 흰색 선(100)입니다.',
      params: [{ key: 'period', label: '기간', min: 5, max: 400, step: 1, def: 100 }]
    },
    stoch: {
      name: 'Stochastic', ko: '스토캐스틱', kind: 'sub', color: '#2962ff', multi: false,
      sub: '하단 보조창에 %K(파랑)·%D(주황)와 20~80 밴드를 표시합니다.',
      params: [
        { key: 'k', label: '%K', min: 5, max: 100, step: 1, def: 25 },
        { key: 'kSmooth', label: '%K 둔화', min: 1, max: 20, step: 1, def: 4 },
        { key: 'dSmooth', label: '%D', min: 1, max: 20, step: 1, def: 4 }
      ]
    },
    aw: {
      name: 'AW 국면', ko: 'BTC 1D 국면 판별', kind: 'overlay', color: '#ffb23f', multi: false,
      sub: 'BTC 1D 캔들 EMA50/EMA200 + ADX로 BULL/BEAR/SIDE 국면을 판별해 차트 좌상단 레전드에 작은 배지로 표시합니다. 참고용 지표이며 주문을 실행하지 않습니다.',
      params: [
        { key: 'fast', label: '빠른 EMA', min: 5, max: 200, step: 1, def: 50 },
        { key: 'slow', label: '느린 EMA', min: 20, max: 400, step: 1, def: 200 },
        { key: 'adx', label: 'ADX', min: 5, max: 50, step: 1, def: 14 },
        { key: 'adxMin', label: 'ADX 최소', min: 5, max: 40, step: 1, def: 18 }
      ]
    },
    s5: {
      name: 'S5 돈치안', ko: '돈치안 돌파 + ATR 트레일', kind: 'overlay', color: '#26a69a', multi: false,
      sub: '돈치안 20봉 고저 돌파 진입 + 10봉 반대 돌파 또는 6×ATR 추적 스탑 청산 시그널(봉 마감 확정 기준, 리페인팅 없음). 참고용 시각화이며 주문을 실행하지 않습니다.',
      params: [
        { key: 'entry', label: '진입 N', min: 5, max: 120, step: 1, def: 20 },
        { key: 'exit', label: '청산 N', min: 2, max: 60, step: 1, def: 10 },
        { key: 'atr', label: 'ATR', min: 5, max: 50, step: 1, def: 14 },
        { key: 'mult', label: 'ATR 배수', min: 1, max: 12, step: 0.5, def: 6 }
      ]
    },
    sqz: {
      name: 'UltraRR', ko: '스퀴즈 돌파', kind: 'overlay', color: '#b388ff', multi: false,
      sub: '볼린저 밴드가 켈트너 채널 안으로 수축(스퀴즈)된 뒤 거래량·추세 필터를 동반한 방향성 돌파 + ATR 추적 참고 시그널(봉 마감 확정 기준). 참고용이며 주문을 실행하지 않습니다.',
      params: [
        { key: 'bb', label: 'BB', min: 5, max: 100, step: 1, def: 20 },
        { key: 'bbMult', label: 'BB σ', min: 0.5, max: 4, step: 0.1, def: 2 },
        { key: 'kc', label: 'KC', min: 5, max: 100, step: 1, def: 20 },
        { key: 'kcMult', label: 'KC 배수', min: 0.5, max: 4, step: 0.1, def: 1.5 },
        { key: 'volMult', label: '거래량 배수', min: 0.5, max: 5, step: 0.1, def: 1.2 },
        { key: 'ema', label: '추세 EMA', min: 5, max: 400, step: 1, def: 50 },
        { key: 'atr', label: 'ATR', min: 5, max: 50, step: 1, def: 14 },
        { key: 'trailMult', label: '추적 배수', min: 0.5, max: 8, step: 0.1, def: 2.5 }
      ]
    },
    aio: {
      name: '통합지표', ko: 'All-in-One 세트', kind: 'overlay', color: '#5b93ff', multi: false,
      sub: '깔끔한 기본: 얇은 돈치안 외곽선·은은한 흐름 배경·추적선·BEST BUY/SELL 칩. 전일 기준가·매물대(POC·VAH·VAL, 직전 100봉)·SMC 구조(HH/HL/LH/LL·BOS/CHoCH)·오더블록·메인·서브는 레이어 토글로 켜서 봅니다. 신호는 봉 마감 확정 기준(미마감 봉 미확정).',
      params: [
        { key: 'period', label: '돈치안 N', min: 5, max: 120, step: 1, def: 20 },
        { key: 'atr', label: 'ATR', min: 5, max: 50, step: 1, def: 14 },
        { key: 'mult', label: '추적 배수', min: 0.5, max: 6, step: 0.1, def: 2.5 },
        { key: 'swing', label: '스윙', min: 2, max: 15, step: 1, def: 5 },
        /* 깔끔한 기본값: 핵심만 ON, 세부 레이어는 토글로 켬 */
        { key: 'ch', label: '돈치안', type: 'bool', def: 1 },
        { key: 'bg', label: '배경', type: 'bool', def: 1 },
        { key: 'trail', label: '추적선', type: 'bool', def: 1 },
        { key: 'best', label: 'BEST', type: 'bool', def: 1 },
        { key: 'piv', label: '기준가', type: 'bool', def: 0 },
        { key: 'vp', label: '매물대', type: 'bool', def: 0 },
        { key: 'smc', label: '구조', type: 'bool', def: 0 },
        { key: 'ob', label: '오더블록', type: 'bool', def: 0 },
        { key: 'main', label: '메인', type: 'bool', def: 0 },
        { key: 'sub', label: '서브', type: 'bool', def: 0 }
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

  /* default chart: 통합지표 핵심만 (얇은 돈치안 외곽선 + 추적선 + BEST + 저투명도 배경) so candles breathe */
  function defaultInds() {
    return [newInd('aio')];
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
        fold: !!x.fold,
        color: x.color || def.color,
        params: params
      });
    });
    return out.length ? out : defaultInds();
  }

  /* ==================================================================
     AW regime data cache — BTC 1D candles (loaded once, refreshed every 10 min).
     On any network failure it stays empty and the badge simply hides.  
     ================================================================== */
  const Regime = {
    candles: null, at: 0, loading: false, cache: {}, _cbs: [],
    load: function (force, cb) {
      const self = this;
      if (!force && self.candles && Date.now() - self.at < 10 * 60 * 1000) { if (cb) cb(); return; }
      if (self.loading) { if (cb) self._cbs.push(cb); return; }
      self.loading = true;
      self._cbs = cb ? [cb] : [];
      const done = function () {
        self.loading = false;
        const cbs = self._cbs || [];
        self._cbs = [];
        cbs.forEach(function (f) { try { f(); } catch (e) { /* ignore */ } });
      };
      try {
        ZT.Feed.candles('BTC', '1D', 300).then(function (rows) {
          if (rows && rows.length) { self.candles = rows; self.at = Date.now(); self.cache = {}; }
          done();
        }).catch(done);
      } catch (e) { done(); }
    },
    get: function (params) {
      if (!this.candles || !this.candles.length) return null;
      const key = JSON.stringify(params || {});
      if (!(key in this.cache)) this.cache[key] = awRegime(this.candles, params || {});
      return this.cache[key];
    },
    state: function () { const r = this.get({}); return r ? r.state : null; }
  };
  ZT.Regime = Regime;

  /* ==================================================================
     4H 방향 데이터 캐시 — 심볼·기간별 4h 캔들(200봉)을 받아 두고 다시 계산.
     5분 지나면 다음 요청 때 조용히 갱신하고, 실패하면 60초 쉬었다 재시도.
     데이터가 없으면 null → 배지는 그냥 숨는다.
     ================================================================== */
  const DirHigh = {
    TTL: 5 * 60 * 1000, FAIL_WAIT: 60 * 1000,
    cache: {}, loading: {}, failAt: {},
    key: function (sym, tf, period) { return sym + '|' + (tf || '4h') + '|' + Math.max(2, Math.round(period || 20)); },
    load: function (sym, tf, period, cb) {
      const self = this;
      const key = this.key(sym, tf, period);
      const hit = self.cache[key];
      if (hit && Date.now() - hit.at < self.TTL) { if (cb) cb(); return; }
      if (self.loading[key]) { if (cb) self.loading[key].push(cb); return; }
      if (self.failAt[key] && Date.now() - self.failAt[key] < self.FAIL_WAIT) { if (cb) cb(); return; }
      const cbs = self.loading[key] = cb ? [cb] : [];
      const done = function (ok) {
        if (ok) delete self.failAt[key]; else self.failAt[key] = Date.now();
        const list = self.loading[key] || [];
        delete self.loading[key];
        list.forEach(function (f) { try { f(); } catch (e) { /* ignore */ } });
      };
      try {
        ZT.Feed.candles(sym, tf || '4h', 200).then(function (rows) {
          if (rows && rows.length) { self.cache[key] = { candles: rows, at: Date.now(), res: null }; done(true); }
          else done(false);
        }).catch(function () { done(false); });
      } catch (e) { done(false); }
    },
    get: function (sym, tf, period) {
      const hit = this.cache[this.key(sym, tf, period)];
      if (!hit) return null;
      if (hit.res === null || hit.res === undefined) hit.res = dirHigh(hit.candles, { tf: tf || '4h', period: period });
      return hit.res;
    }
  };
  ZT.DirHigh = DirHigh;

  /* 예전 4H 전용 API (다른 화면·테스트 호환) */
  const Dir4H = {
    load: function (sym, period, cb) { DirHigh.load(sym, '4h', period, cb); },
    get: function (sym, period) { return DirHigh.get(sym, '4h', period); }
  };
  ZT.Dir4H = Dir4H;

  ZT.Ind = {
    sma: sma, ema: ema, rsi: rsi, atr: atr, analyze: analyze,
    vwma: vwma, stochastic: stochastic, adx: adx, awRegime: awRegime, s5: s5, squeezeBreak: squeezeBreak,
    bbands: bbands, macd: macd, signals: signals, whales: whales,
    fvgs: fvgs, levels: levels, allInOne: allInOne, prevDayPivot: prevDayPivot, volumeProfile: volumeProfile,
    dir4h: dir4h, dirHigh: dirHigh, dirSeq: dirSeq, strengthOK: strengthOK
  };
  ZT.TF_SEC = TF_SEC;
  ZT.IND_TYPES = IND_TYPES;
  ZT.newInd = newInd;
  ZT.defaultInds = defaultInds;
  ZT.normalizeInds = normalizeInds;
})();
