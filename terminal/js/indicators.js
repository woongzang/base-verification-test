/* ============================================================
   Zetro Terminal — indicators.js
   pure math + the "ZETRO-FREE" signal engine
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;

  function sma(vals, p) {
    const out = new Array(vals.length).fill(null);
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
    if (vals.length < p) return out;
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
    const atrLast = (a && a[ a.length - 1 ]) || (last.close * 0.005);
    const tol = atrLast * 0.55;
    const all = pv.highs.map(function (p) { return { price: p.price, kind: 'res', touches: 1, i: p.i }; })
      .concat(pv.lows.map(function (p) { return { price: p.price, kind: 'sup', touches: 1, i: p.i }; }));
    // cluster nearby pivots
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
    // keep the freshest 5, drop ones already fully filled by later price action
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
     full analysis used by chart overlays, legend, modal, screener
     ------------------------------------------------------------------ */
  function analyze(candles, opts) {
    opts = opts || {};
    const n = candles.length;
    const closes = candles.map(function (c) { return c.close; });
    const vols = candles.map(function (c) { return c.volume || 0; });

    const e9 = ema(closes, 9), e21 = ema(closes, 21), e50 = ema(closes, 50);
    const r = rsi(closes, 14);
    const volMa = sma(vols, 20);
    const bbMid = sma(closes, 20);
    const bbDev = stdev(closes, 20, bbMid);
    const bbUp = bbMid.map(function (m, i) { return m === null ? null : m + 2 * bbDev[i]; });
    const bbLo = bbMid.map(function (m, i) { return m === null ? null : m - 2 * bbDev[i]; });
    const a14 = atr(candles, 14);

    const signals = [];
    let lastLong = -999, lastShort = -999, lastVol = -999;

    for (let i = 30; i < n; i++) {
      if (e9[i] === null || e21[i] === null || r[i] === null || bbUp[i] === null) continue;
      const c = candles[i];
      const crossUp = e9[i - 1] <= e21[i - 1] && e9[i] > e21[i];
      const crossDn = e9[i - 1] >= e21[i - 1] && e9[i] < e21[i];
      const breakUp = c.close > bbUp[i] && candles[i - 1].close <= bbUp[i - 1];
      const breakDn = c.close < bbLo[i] && candles[i - 1].close >= bbLo[i - 1];
      const upTrend = e9[i] > e21[i] && c.close > e50[i];
      const dnTrend = e9[i] < e21[i] && c.close < e50[i];

      let longScore = 0, shortScore = 0;
      if (crossUp) longScore += 2;
      if (crossDn) shortScore += 2;
      if (breakUp) longScore += 1.2;
      if (breakDn) shortScore += 1.2;
      if (r[i] > 52) longScore += 1;
      if (r[i] < 48) shortScore += 1;
      if (r[i] < 30) longScore += 0.8;        // oversold bounce
      if (r[i] > 70) shortScore += 0.8;       // overbought fade
      if (upTrend) longScore += 0.8;
      if (dnTrend) shortScore += 0.8;
      const volMult = volMa[i] ? vols[i] / volMa[i] : 1;
      if (volMult > 1.6) { if (c.close >= c.open) longScore += 0.6; else shortScore += 0.6; }

      if (longScore >= 3 && longScore > shortScore + 0.8 && i - lastLong >= 6) {
        signals.push({ i: i, time: c.time, price: c.low, side: 'long', score: longScore });
        lastLong = i;
      } else if (shortScore >= 3 && shortScore > longScore + 0.8 && i - lastShort >= 6) {
        signals.push({ i: i, time: c.time, price: c.high, side: 'short', score: shortScore });
        lastShort = i;
      }
    }

    const whales = [];
    for (let i = Math.max(20, n - 120); i < n; i++) {
      const ma = volMa[i];
      if (!ma) continue;
      const mult = vols[i] / ma;
      if (mult >= 2.5 && i - lastVol >= 3) {
        whales.push({ i: i, time: candles[i].time, mult: mult, price: candles[i].close, up: candles[i].close >= candles[i].open });
        lastVol = i;
      }
    }

    const lv = opts.levels === false ? [] : levels(candles, a14);
    const gaps = opts.fvg === false ? [] : fvgs(candles);

    const li = n - 1;
    const lastC = candles[li] || null;
    const volMultLast = volMa[li] ? vols[li] / volMa[li] : 1;
    const trend = e9[li] > e21[li] ? (lastC && lastC.close > e50[li] ? 'up' : 'weak-up')
      : (e9[li] < e21[li] ? (lastC && lastC.close < e50[li] ? 'down' : 'weak-down') : 'flat');
    const lastSignalObj = signals.length ? signals[signals.length - 1] : null;

    let score = 0;
    if (e9[li] !== null && e21[li] !== null) {
      score += e9[li] > e21[li] ? 1.5 : -1.5;
      score += lastC.close > e50[li] ? 0.8 : -0.8;
    }
    if (r[li] !== null) score += ZT.util.clamp((r[li] - 50) / 22, -2, 2);
    if (bbUp[li] !== null && lastC.close > bbUp[li]) score += 0.7;
    if (bbLo[li] !== null && lastC.close < bbLo[li]) score -= 0.7;
    if (volMultLast > 1.6) score += (lastC.close >= lastC.open ? 0.6 : -0.6);

    return {
      ema9: e9, ema21: e21, ema50: e50, rsi: r, volMa: volMa,
      bb: { up: bbUp, mid: bbMid, lo: bbLo }, atr: a14,
      signals: signals, levels: lv, whales: whales, fvgs: gaps,
      last: {
        rsi: r[li], ema9: e9[li], ema21: e21[li], ema50: e50[li],
        volMult: volMultLast, trend: trend, score: score,
        signal: lastSignalObj && (n - 1 - lastSignalObj.i) <= 5 ? lastSignalObj : null,
        close: lastC ? lastC.close : null
      }
    };
  }

  ZT.Ind = {
    sma: sma, ema: ema, rsi: rsi, atr: atr, analyze: analyze,
    fvgs: fvgs, levels: levels
  };
})();
