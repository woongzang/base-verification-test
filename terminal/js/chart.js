/* ============================================================
   ChartFlow — chart.js
   lightweight-charts pane + TradingView-style custom overlay engine
   + RSI / MACD / Stochastic sub-chart panels
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;
  const U = ZT.util;
  const TYPES = ZT.IND_TYPES;

  /* 신호차트 가이드 표기 색 — 위치가 먼저(봉 아래 = 매수, 봉 위 = 매도), 색은 그 다음.
     BEST = 글자 상자(초록 매수 / 빨간 매도), 메인 = 큰 원(빨강 매수 / 파랑 매도),
     서브 = ×(분홍 매수 / 파랑 매도) */
  const SIG_COLORS = {
    bestBuy: '#0fb37a', bestSell: '#e5484d',
    mainBuy: '#ef4444', mainSell: '#3b82f6',
    subBuy: '#f472b6', subSell: '#3b82f6'
  };
  ZT.SIG_COLORS = SIG_COLORS;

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

  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  /* ==================================================================
     통합지표 (All-in-One) canvas renderer
     regime bg → order blocks → Donchian band → prev-day pivot →
     volume profile lines (POC/VAH/VAL, default OFF) →
     trailing stops → SMC structure → BEST/MAIN/SUB signal labels
     ================================================================== */
  function drawAIO(ctx, aio, candles, i0, i1, px, py, rightEdge, w, h, prec, opt) {
    const n = candles.length;
    const dU = aio.donchian.upper, dL = aio.donchian.lower, dM = aio.donchian.mid;
    const L = aio.layers || { ch: 1, piv: 1, bg: 1, trail: 1, smc: 1, ob: 1, best: 1, main: 1, sub: 1, vp: 0 };
    const compact = w < 640;                       // mobile / narrow pane
    /* 표시 옵션: 라벨 솎아내기(겹침 제거) · 최근 구조만 보기 · 글씨 배율 */
    const thin = !opt || opt.thinLabels !== false;
    const recentOnly = !!(opt && opt.recentOnly);
    const FS = (opt && opt.fontScale) || 1;
    const recentFrom = recentOnly ? Math.max(0, (aio.closedEnd === undefined ? n - 2 : aio.closedEnd) - 60) : -1;
    const stepX = function (i) {
      const a = px(candles[i].time);
      const b = i + 1 < n ? px(candles[i + 1].time) : null;
      if (a !== null && b !== null) return b - a;
      return 6;
    };

    /* per-bar vertical occupancy — markers (●/×), BOS/CHoCH chips, swing labels and
       BEST chips on the same bar never stack on top of each other (≥14px separation) */
    const occ = {};
    const occAdd = function (i, y0, y1) { (occ[i] || (occ[i] = [])).push([y0, y1]); };
    const occHit = function (i, y0, y1, near) {
      for (let k = i - (near || 0); k <= i + (near || 0); k++) {
        const a = occ[k];
        if (!a) continue;
        for (let m = 0; m < a.length; m++) if (y0 < a[m][1] + 2 && y1 > a[m][0] - 2) return true;
      }
      return false;
    };

    /* right-side label chips (전일 기준가 · POC/VAH/VAL) — never stack on another chip,
       on a candle wick/body in the same columns, or on a signal/structure label */
    const chipRects = [];
    const chipHit = function (x, y, w, h) {
      for (let k = 0; k < chipRects.length; k++) {
        const r = chipRects[k];
        if (x < r.x + r.w + 2 && x + w > r.x - 2 && y < r.y + r.h + 2 && y + h > r.y - 2) return true;
      }
      return false;
    };
    const spanHit = function (x, y, w, h) {
      for (let i = i0; i <= i1; i++) {
        const cx = px(candles[i].time);
        if (cx === null) continue;
        const half = Math.abs(stepX(i)) / 2 || 3;
        if (cx + half < x || cx - half > x + w) continue;
        const yh = py(candles[i].high), yl = py(candles[i].low);
        if (yh !== null && yl !== null && y < Math.max(yh, yl) + 2 && y + h > Math.min(yh, yl) - 2) return true;
        if (occHit(i, y, y + h, 0)) return true;
      }
      return false;
    };

    /* 라벨 솎아내기: 이미 놓인 라벨과 겹치는 신호·구조 라벨은 건너뛴다 (밀집 구간 겹침 제거) */
    const placed = [];
    const rectHit = function (x, y, w, h, pad) {
      const p = pad === undefined ? 1 : pad;
      for (let k = 0; k < placed.length; k++) {
        const r = placed[k];
        if (x < r.x + r.w + p && x + w > r.x - p && y < r.y + r.h + p && y + h > r.y - p) return true;
      }
      return false;
    };

    /* 1) big-flow regime background — barely-there tint so candles stay crisp */
    if (L.bg) {
      let runStart = -1, runDir = 0;
      const flushRun = function (s, e, dir) {
        if (s < 0 || !dir) return;
        const xa = px(candles[s].time), xb = px(candles[e].time);
        if (xa === null || xb === null) return;
        const half = Math.abs(stepX(s)) / 2 || 3;
        const x0 = Math.max(-2, xa - half), x1 = Math.min(rightEdge + 2, xb + half);
        if (x1 <= x0) return;
        /* 배경색 = 신호차트 가이드: 분홍 = 상승 쪽, 하늘 = 하락 쪽 (신호 하나보다 큰 흐름) */
        ctx.fillStyle = dir > 0 ? 'rgba(244, 114, 182, 0.075)' : 'rgba(56, 152, 236, 0.10)';
        ctx.fillRect(x0, 0, x1 - x0, h);
      };
      for (let i = i0; i <= i1; i++) {
        const d = aio.regime[i] || 0;
        if (d !== runDir) {
          if (runDir) flushRun(runStart, i - 1, runDir);
          runStart = i; runDir = d;
        }
      }
      if (runDir) flushRun(runStart, i1, runDir);
    }

    /* 2) order blocks: demand = blue box, supply = red box */
    if (L.ob) {
      aio.obs.forEach(function (ob) {
        if (ob.i > i1 + 40) return;
        const x1 = px(ob.t1);
        const yT = py(ob.top), yB = py(ob.bottom);
        if (x1 === null || yT === null || yB === null) return;
        const lastX = px(candles[n - 1].time);
        const x2 = Math.min(rightEdge, (lastX === null ? rightEdge : lastX + 28));
        if (x2 <= x1) return;
        const top = Math.min(yT, yB), hh = Math.max(2, Math.abs(yB - yT));
        const demand = ob.dir === 'demand';
        ctx.fillStyle = demand ? 'rgba(91, 147, 255, 0.18)' : 'rgba(239, 83, 80, 0.18)';
        ctx.fillRect(x1, top, x2 - x1, hh);
        ctx.strokeStyle = demand ? 'rgba(120, 170, 255, 0.62)' : 'rgba(255, 120, 120, 0.62)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 2]);
        ctx.strokeRect(x1 + 0.5, top + 0.5, x2 - x1 - 1, hh - 1);
        ctx.setLineDash([]);
      });
    }

    /* 3) Donchian channel: thin outer lines + minimal fill + faint dashed mid */
    if (L.ch && dU.length) {
      const sl = [];
      for (let i = Math.max(i0, 0); i <= Math.min(i1, n - 1); i++) {
        if (dU[i] === null || dL[i] === null) continue;
        const x = px(candles[i].time);
        const yu = py(dU[i]), yl = py(dL[i]), ym = py(dM[i]);
        if (x === null || yu === null || yl === null || ym === null) continue;
        sl.push({ x: x, u: yu, l: yl, m: ym });
      }
      if (sl.length > 1) {
        ctx.beginPath();
        ctx.moveTo(sl[0].x, sl[0].u);
        for (let k = 1; k < sl.length; k++) ctx.lineTo(sl[k].x, sl[k].u);
        for (let k = sl.length - 1; k >= 0; k--) ctx.lineTo(sl[k].x, sl[k].l);
        ctx.closePath();
        ctx.fillStyle = 'rgba(91, 147, 255, 0.026)';
        ctx.fill();
        [['u', 'rgba(77,127,255,0.66)', 1.0], ['l', 'rgba(77,127,255,0.66)', 1.0]].forEach(function (p) {
          ctx.beginPath();
          for (let k = 0; k < sl.length; k++) {
            if (k === 0) ctx.moveTo(sl[k].x, sl[k][p[0]]); else ctx.lineTo(sl[k].x, sl[k][p[0]]);
          }
          ctx.strokeStyle = p[1];
          ctx.lineWidth = p[2];
          ctx.stroke();
        });
        /* pivot / centre line: short orange horizontal segments every ~12 bars */
        ctx.strokeStyle = 'rgba(255,159,26,0.92)';
        ctx.lineWidth = 1.5;
        for (let k = 0; k < sl.length - 1; k++) {
          const gi = Math.max(i0, 0) + k;
          if ((gi % 12) !== 0) continue;
          const k2 = Math.min(sl.length - 1, k + 7);
          if (sl[k2].x <= sl[k].x) continue;
          ctx.beginPath();
          ctx.moveTo(sl[k].x, Math.round(sl[k].m) + 0.5);
          ctx.lineTo(sl[k2].x, Math.round(sl[k].m) + 0.5);
          ctx.stroke();
        }
      }
    }

    /* ---- right-axis price tags (전일 기준가 · 추적선 · POC/VAH/VAL) ----
       placed in a priority order with vertical dodging so none of them overlap
       each other, the last-price axis label (with its candle-close countdown)
       or a candle wick.                                                          */
    const lastBar = candles[n - 1];
    const yLast = lastBar ? py(lastBar.close) : null;
    const priceBand = yLast === null ? null : { y0: yLast - 11, y1: yLast + 25 };
    const labels = [];
    const addLabel = function (txt, price, prio, style) {
      labels.push({ txt: txt, price: price, prio: prio, style: style });
    };
    const STY = {
      piv: { fill: 'rgba(46, 28, 6, 0.90)', stroke: 'rgba(255, 159, 26, 0.78)', ink: 'rgba(255, 200, 110, 0.98)' },
      poc: { fill: 'rgba(46, 28, 6, 0.90)', stroke: 'rgba(255, 179, 63, 0.82)', ink: 'rgba(255, 206, 122, 0.98)' },
      va: { fill: 'rgba(17, 24, 39, 0.86)', stroke: 'rgba(148, 163, 184, 0.48)', ink: 'rgba(186, 199, 217, 0.90)' },
      trL: { fill: 'rgba(12, 42, 38, 0.94)', stroke: 'rgba(38, 166, 154, 0.95)', ink: '#7de0d1' },
      trS: { fill: 'rgba(48, 20, 22, 0.94)', stroke: 'rgba(239, 83, 80, 0.95)', ink: '#ff9c9c' }
    };

    /* 4) previous-day pivot: orange line + chip on the right */
    if (L.piv && aio.pivot !== null && aio.pivot !== undefined) {
      const y = py(aio.pivot);
      if (y !== null && y >= -4 && y <= h + 4) {
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(rightEdge, Math.round(y) + 0.5);
        ctx.strokeStyle = 'rgba(255, 159, 26, 0.90)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        addLabel('전일 기준가 ' + U.fmtPrice(aio.pivot, prec), aio.pivot, 3, STY.piv);
      }
    }

    /* 4b) volume profile lines (visual reference only, default OFF): last 100 closed bars */
    if (L.vp && aio.vp) {
      const vp = aio.vp;
      const lv = [
        { label: 'VAH', price: vp.vah, txt: 'VAH', c: STY.va, prio: 4 },
        { label: 'VAL', price: vp.val, txt: 'VAL', c: STY.va, prio: 5 },
        { label: 'POC', price: vp.poc, txt: 'POC ' + U.fmtPrice(vp.poc, prec), c: STY.poc, prio: 2 }
      ];
      lv.forEach(function (d) {
        const y = py(d.price);
        if (y === null || y < -4 || y > h + 4) return;
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(rightEdge, Math.round(y) + 0.5);
        ctx.strokeStyle = d.c.stroke;
        ctx.lineWidth = d.label === 'POC' ? 1.4 : 0.9;
        ctx.setLineDash(d.label === 'POC' ? [] : [3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
        addLabel(d.txt, d.price, d.prio, d.c);
      });
    }

    /* 5) ratchet trailing stop lines (teal = long / coral = short) + live price tag */
    if (L.trail) {
      let liveTrail = null;
      aio.trails.forEach(function (tr) {
        if (tr.points.length < 2) return;
        ctx.beginPath();
        let st = false;
        tr.points.forEach(function (pt) {
          const x = px(pt.time), y = py(pt.price);
          if (x === null || y === null) return;
          if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
        });
        if (!st) return;
        const lp = tr.points[tr.points.length - 1];
        const lx = px(lp.time), ly = py(lp.price);
        if (!tr.ended && lx !== null && ly !== null && lx < rightEdge - 2) {
          ctx.lineTo(rightEdge, ly);
          liveTrail = { dir: tr.dir, price: lp.price };
        }
        ctx.strokeStyle = tr.dir === 1 ? 'rgba(38, 166, 154, 0.95)' : 'rgba(239, 83, 80, 0.95)';
        ctx.lineWidth = 1.6;
        ctx.lineJoin = 'round';
        ctx.stroke();
      });
      if (liveTrail) {
        addLabel(U.fmtPrice(liveTrail.price, prec), liveTrail.price, 1, liveTrail.dir === 1 ? STY.trL : STY.trS);
      }
    }

    /* chips: priority order with vertical dodge (never on the last-price row) */
    const fsc = '700 ' + ((compact ? 7 : 7.5) * FS).toFixed(1) + 'px -apple-system,sans-serif';
    const chipH = Math.round((compact ? 12 : 14) * FS);
    const hitChip = function (yy, cx, cw) {
      if (yy < 2 || yy + chipH > h - 2) return true;
      if (priceBand && yy < priceBand.y1 + 2 && yy + chipH > priceBand.y0 - 2) return true;
      return chipHit(cx, yy, cw, chipH);
    };
    labels.sort(function (a, b) { return a.prio - b.prio; }).forEach(function (d) {
      const y = py(d.price);
      if (y === null || y < -2 || y > h + 2) return;
      ctx.font = fsc;
      const tw = ctx.measureText(d.txt).width;
      const cw = Math.ceil(tw) + 10;
      const cx = Math.max(2, rightEdge - cw - 4);
      const y0 = Math.round(y) - chipH / 2;
      let cy = y0;
      if (hitChip(cy, cx, cw) || spanHit(cx, cy, cw, chipH)) {
        let placedOk = false;
        for (let step = 1; step <= 10 && !placedOk; step++) {
          const cand = [y0 - step * (chipH + 3), y0 + step * (chipH + 3)];
          for (let q = 0; q < cand.length; q++) {
            const yy = cand[q];
            if (hitChip(yy, cx, cw)) continue;
            if (spanHit(cx, yy, cw, chipH)) continue;   /* v2.3: 어느 단계에서도 캔들·신호 자리를 침범하지 않는다 */
            cy = yy; placedOk = true; break;
          }
        }
        if (!placedOk) return;
      }
      chipRects.push({ x: cx, y: cy, w: cw, h: chipH });
      placed.push({ x: cx, y: cy, w: cw, h: chipH });
      roundRectPath(ctx, cx, cy, cw, chipH, chipH / 2);
      ctx.fillStyle = d.style.fill;
      ctx.fill();
      ctx.strokeStyle = d.style.stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = fsc;
      ctx.fillStyle = d.style.ink;
      ctx.fillText(d.txt, cx + 5, cy + chipH / 2 + (compact ? 2.4 : 2.7));
    });

    /* 6) signal markers — placed first so SMC labels can dodge them on the same bar */
    const sigs = [];
    aio.signals.forEach(function (s) {
      if (s.i < i0 - 4 || s.i > i1 + 4) return;
      if (recentOnly && s.i < recentFrom) return;
      const x = px(s.time), yp = py(s.price);
      if (x === null || yp === null) return;
      const d = { s: s, x: x, yp: yp };
      if (s.kind !== 'BEST') {
        const buy = s.side === 'buy';
        const r = s.kind === 'MAIN' ? 7 : 6;
        let cy = buy ? yp + 9 : yp - 9;
        let g = 0;
        while (occHit(s.i, cy - r, cy + r, 0) && g < 6) { cy += buy ? 14 : -14; g++; }
        if (cy < 4 || cy > h - 4) return;
        d.cy = cy;
        occAdd(s.i, cy - r, cy + r);
      }
      sigs.push(d);
    });

    let lastBuyY = -999, lastBuyX = -999, lastSellY = 999, lastSellX = -999;
    sigs.forEach(function (d) {
      const s = d.s, x = d.x, yp = d.yp;
      if (s.kind === 'BEST') {
        /* rounded chip (desktop: two lines BEST / BUY·SELL, compact: one letter) + short stem + anchor dot */
        const buy = s.side === 'buy';
        const fs = '800 ' + (6.5 * FS).toFixed(1) + 'px -apple-system,sans-serif';
        ctx.font = fs;
        const labelTop = 'BEST';
        const labelBot = buy ? 'BUY' : 'SELL';
        let bw, bh;
        if (compact) {
          bw = Math.ceil(ctx.measureText(buy ? 'B' : 'S').width) + 7;
          bh = Math.round(11 * FS);
        } else {
          bw = Math.ceil(Math.max(ctx.measureText(labelTop).width, ctx.measureText(labelBot).width)) + 10;
          bh = Math.round(22 * FS);
        }
        const gap = compact ? 4 : 6;
        let bx = x - bw / 2;
        let by = buy ? yp + gap : yp - gap - bh;
        if (buy) {
          if (Math.abs(x - lastBuyX) < bw + 6 && by < lastBuyY + bh + 4) by = lastBuyY + bh + 4;
          let g = 0;
          while (occHit(s.i, by, by + bh, 1) && g < 8) { by += 14; g++; }
          by = Math.min(by, h - bh - 2);
          lastBuyY = by; lastBuyX = x;
        } else {
          if (Math.abs(x - lastSellX) < bw + 6 && by + bh > lastSellY - 4) by = lastSellY - bh - 4;
          let g = 0;
          while (occHit(s.i, by, by + bh, 1) && g < 8) { by -= 14; g++; }
          by = Math.max(by, 2);
          lastSellY = by; lastSellX = x;
        }
        bx = Math.max(2, Math.min(rightEdge - bw - 2, bx));
        if (thin) {
          if (rectHit(bx, by, bw, bh, 1)) {
            const step = bh + 3;
            const cand = [by + step, by - step];
            let ok = -1;
            for (let q = 0; q < cand.length; q++) {
              if (cand[q] >= 2 && cand[q] + bh <= h - 2 && !rectHit(bx, cand[q], bw, bh, 1)) { ok = cand[q]; break; }
            }
            if (ok < 0) return;
            by = ok;
          }
        }
        placed.push({ x: bx, y: by, w: bw, h: bh });
        occAdd(s.i, by, by + bh);
        const col = buy ? SIG_COLORS.bestBuy : SIG_COLORS.bestSell;
        const ay = buy ? yp + 2 : yp - 2;          // anchor dot at the signal price
        ctx.beginPath();
        ctx.moveTo(x, ay);
        ctx.lineTo(x, buy ? by : by + bh);
        ctx.strokeStyle = buy ? SIG_COLORS.bestBuy : SIG_COLORS.bestSell;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, ay, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        roundRectPath(ctx, bx, by, bw, bh, compact ? bh / 2 : 4);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.font = fs;
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        if (compact) {
          ctx.fillText(buy ? 'B' : 'S', bx + bw / 2, by + bh / 2 + 2.3);
        } else {
          ctx.fillText(labelTop, bx + bw / 2, by + 8.2);
          ctx.fillText(labelBot, bx + bw / 2, by + 17.2);
        }
        ctx.textAlign = 'left';
      } else if (s.kind === 'MAIN') {
        const cy = d.cy;
        if (cy === undefined) return;
        const buy = s.side === 'buy';
        if (thin && rectHit(x - 5.5, cy - 5.5, 11, 11, 1)) return;
        placed.push({ x: x - 5.5, y: cy - 5.5, w: 11, h: 11 });
        ctx.beginPath();
        ctx.arc(x, cy, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = buy ? SIG_COLORS.mainBuy : SIG_COLORS.mainSell;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        const cy = d.cy;
        if (cy === undefined) return;
        const buy = s.side === 'buy';
        const r = 4.2;
        if (thin && rectHit(x - r, cy - r, r * 2, r * 2, 1)) return;
        placed.push({ x: x - r, y: cy - r, w: r * 2, h: r * 2 });
        ctx.beginPath();
        ctx.moveTo(x - r, cy - r); ctx.lineTo(x + r, cy + r);
        ctx.moveTo(x + r, cy - r); ctx.lineTo(x - r, cy + r);
        ctx.strokeStyle = buy ? SIG_COLORS.subBuy : SIG_COLORS.subSell;
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    });

    /* 7) SMC structure: BOS / CHoCH lines & chips, swing labels
          (same-bar markers push these out by ≥14px) */
    if (L.smc) {
      aio.breaks.forEach(function (b) {
        if (b.i < i0 - 60 || b.i > i1 + 20) return;
        if (recentOnly && b.i < recentFrom) return;
        const x1 = px(b.fromTime), x2 = px(b.time), y = py(b.price);
        if (x1 === null || x2 === null || y === null) return;
        if (x2 < 0 || x1 > rightEdge) return;
        if (y < -10 || y > h + 10) return;
        const col = b.kind === 'CHoCH' ? 'rgba(139, 123, 255, 0.95)' :
          (b.dir === 1 ? 'rgba(46, 230, 160, 0.9)' : 'rgba(255, 91, 91, 0.9)');
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.strokeStyle = col;
        ctx.lineWidth = 0.9;
        ctx.stroke();
        const label = b.kind;
        ctx.font = '700 ' + (7.5 * FS).toFixed(1) + 'px -apple-system,sans-serif';
        const tw = ctx.measureText(label).width;
        let ly = b.dir === 1 ? y - 12 : y + 2;
        let g = 0;
        while (occHit(b.i, ly, ly + 10, 1) && g < 8) { ly += b.dir === 1 ? -14 : 14; g++; }
        if (ly < 2 || ly > h - 12) return;
        const lx = Math.min(rightEdge - tw - 10, Math.max(2, (x1 + x2) / 2 + (b.dir === 1 ? 6 : -tw - 10)));
        if (thin && rectHit(lx, ly, tw + 6, 10, 1)) return;
        placed.push({ x: lx, y: ly, w: tw + 6, h: 10 });
        occAdd(b.i, ly, ly + 10);
        roundRectPath(ctx, lx, ly, tw + 6, 10, 2.5);
        ctx.fillStyle = b.kind === 'CHoCH' ? 'rgba(139,123,255,0.22)' :
          (b.dir === 1 ? 'rgba(46,230,160,0.18)' : 'rgba(255,91,91,0.18)');
        ctx.fill();
        ctx.fillStyle = col;
        ctx.fillText(label, lx + 3, ly + 7.5);
      });

      aio.swings.forEach(function (s) {
        if (s.i < i0 - 6 || s.i > i1 + 6) return;
        if (recentOnly && s.i < recentFrom) return;
        const x = px(s.time);
        if (x === null || x < -6 || x > rightEdge + 6) return;
        const isH = s.side === 'H';
        const yp = py(s.price);
        if (yp === null) return;
        let y = isH ? yp - 4 : yp + 11;
        let g = 0;
        while (occHit(s.i, y - 8, y + 1, 1) && g < 8) { y += isH ? -14 : 14; g++; }
        if (y < 8 || y > h - 2) return;
        ctx.font = '700 ' + (7 * FS).toFixed(1) + 'px -apple-system,sans-serif';
        const sw = Math.max(8, ctx.measureText(s.label).width);
        if (thin && rectHit(x - sw, y - 8, sw + 2, 9, 1)) return;
        placed.push({ x: x - sw, y: y - 8, w: sw + 2, h: 9 });
        occAdd(s.i, y - 8, y + 1);
        ctx.fillStyle = s.label === 'HH' ? 'rgba(255, 122, 168, 0.95)' :
          s.label === 'HL' ? 'rgba(46, 230, 160, 0.95)' :
          s.label === 'LH' ? 'rgba(255, 178, 63, 0.95)' : 'rgba(122, 168, 255, 0.95)';
        ctx.fillText(s.label, x - 5, y);
      });
    }
  }

  /* ==================================================================
     S5 overlay — Donchian breakout + ATR trailing stop (reference only)
     ================================================================== */
  function drawS5(ctx, d, candles, i0, i1, px, py, rightEdge, w, h, prec, compact) {
    if (!d || !d.ready) return;
    const n = candles.length;
    /* Donchian entry channel: thin blue outer lines */
    ['upper', 'lower'].forEach(function (k) {
      const arr = d[k];
      ctx.beginPath();
      let st = false;
      for (let i = Math.max(i0, 0); i <= Math.min(i1, n - 1); i++) {
        if (arr[i] === null || arr[i] === undefined) continue;
        const x = px(candles[i].time), y = py(arr[i]);
        if (x === null || y === null) continue;
        if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(77,127,255,0.58)';
      ctx.lineWidth = 1;
      ctx.stroke();
    });
    /* trailing stops (closed + live) */
    const all = d.trails.concat(d.live ? [d.live] : []);
    all.forEach(function (tr) {
      if (tr.points.length < 2) return;
      ctx.beginPath();
      let st = false;
      tr.points.forEach(function (pt) {
        const x = px(candles[pt.i].time), y = py(pt.price);
        if (x === null || y === null) return;
        if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
      });
      if (!st) return;
      const lp = tr.points[tr.points.length - 1];
      const lx = px(candles[lp.i].time), ly = py(lp.price);
      if (!tr.ended && lx !== null && ly !== null && lx < rightEdge - 2) ctx.lineTo(rightEdge, ly);
      ctx.strokeStyle = tr.dir === 1 ? 'rgba(38,166,154,0.92)' : 'rgba(239,83,80,0.92)';
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
    });
    /* signals: entry triangles, exit dots */
    d.signals.forEach(function (s) {
      if (s.i < i0 - 2 || s.i > i1 + 2) return;
      const c = candles[s.i];
      if (!c) return;
      const x = px(c.time);
      if (x === null) return;
      const buy = s.side === 'buy';
      if (s.kind === 'entry') {
        const yb = py(buy ? c.low : c.high);
        if (yb === null) return;
        const y = buy ? yb + (compact ? 8 : 11) : yb - (compact ? 8 : 11);
        const r = compact ? 3.5 : 4.5;
        ctx.beginPath();
        if (buy) { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r); ctx.lineTo(x - r, y + r); }
        else { ctx.moveTo(x, y + r); ctx.lineTo(x + r, y - r); ctx.lineTo(x - r, y - r); }
        ctx.closePath();
        ctx.fillStyle = buy ? '#26a69a' : '#ef5350';
        ctx.fill();
        ctx.strokeStyle = 'rgba(19,23,34,0.9)';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        const yp = py(s.price);
        if (yp === null) return;
        const y = buy ? yp + 8 : yp - 8;
        ctx.beginPath();
        ctx.arc(x, y, 2.4, 0, Math.PI * 2);
        ctx.fillStyle = s.kind === 'trail' ? 'rgba(200,205,220,0.85)' : (buy ? '#26a69a' : '#ef5350');
        ctx.fill();
      }
    });
  }

  /* ==================================================================
     UltraRR squeeze-break overlay (reference only)
     ================================================================== */
  function drawSqz(ctx, d, candles, i0, i1, px, py, rightEdge, w, h, prec, compact) {
    if (!d || !d.ready) return;
    const n = candles.length;
    /* squeeze dots (small purple marks above the time axis) */
    for (let i = Math.max(i0, 0); i <= Math.min(i1, n - 1); i++) {
      if (!d.squeeze[i]) continue;
      const x = px(candles[i].time);
      if (x === null) continue;
      ctx.beginPath();
      ctx.arc(x, h - 16, 1.7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(179,136,255,0.85)';
      ctx.fill();
    }
    /* faint Bollinger outer lines */
    ['up', 'lo'].forEach(function (k) {
      const arr = d.bb[k];
      ctx.beginPath();
      let st = false;
      for (let i = Math.max(i0, 0); i <= Math.min(i1, n - 1); i++) {
        if (arr[i] === null || arr[i] === undefined) continue;
        const x = px(candles[i].time), y = py(arr[i]);
        if (x === null || y === null) continue;
        if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(179,136,255,0.32)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    });
    /* trailing stops */
    const all = d.trails.concat(d.live ? [d.live] : []);
    all.forEach(function (tr) {
      if (tr.points.length < 2) return;
      ctx.beginPath();
      let st = false;
      tr.points.forEach(function (pt) {
        const x = px(candles[pt.i].time), y = py(pt.price);
        if (x === null || y === null) return;
        if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
      });
      if (!st) return;
      const lp = tr.points[tr.points.length - 1];
      const lx = px(candles[lp.i].time), ly = py(lp.price);
      if (!tr.ended && lx !== null && ly !== null && lx < rightEdge - 2) ctx.lineTo(rightEdge, ly);
      ctx.strokeStyle = tr.dir === 1 ? 'rgba(38,166,154,0.92)' : 'rgba(239,83,80,0.92)';
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
    });
    /* entry arrows + exit dots */
    d.signals.forEach(function (s) {
      if (s.i < i0 - 2 || s.i > i1 + 2) return;
      const c = candles[s.i];
      if (!c) return;
      const x = px(c.time);
      if (x === null) return;
      const buy = s.side === 'buy';
      if (s.kind === 'entry') {
        const yb = py(buy ? c.low : c.high);
        if (yb === null) return;
        const y = buy ? yb + (compact ? 8 : 11) : yb - (compact ? 8 : 11);
        const r = compact ? 3.5 : 4.5;
        ctx.beginPath();
        if (buy) { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r); ctx.lineTo(x - r, y + r); }
        else { ctx.moveTo(x, y + r); ctx.lineTo(x + r, y - r); ctx.lineTo(x - r, y - r); }
        ctx.closePath();
        ctx.fillStyle = buy ? '#26a69a' : '#ef5350';
        ctx.fill();
        ctx.strokeStyle = 'rgba(19,23,34,0.9)';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        const yp = py(s.price);
        if (yp === null) return;
        const y = buy ? yp + 8 : yp - 8;
        ctx.beginPath();
        ctx.arc(x, y, 2.4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(200,205,220,0.85)';
        ctx.fill();
      }
    });
  }

  function tfShort(tf) {
    return tf === '15m' ? '15' : tf === '5m' ? '5' : tf === '1m' ? '1' : tf;
  }

  const AIO_LAYERS = [
    ['ch', '돈치안'], ['bg', '배경'], ['trail', '추적선'], ['best', 'BEST'], ['piv', '피벗'],
    ['vp', '매물대'], ['smc', 'SMC'], ['ob', 'OB'], ['main', '메인'], ['sub', '서브']
  ];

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
      this.tf = opts.tf || '15m';
      this.inds = ZT.normalizeInds(opts.inds);
      this.candles = [];
      this.lineSeries = [];
      this.subs = [];
      this.drawings = this.loadDrawings();
      this.tool = null;
      this.pending = null;
      this.token = 0;
      this._raf = 0;
      this._prec = 2;
      this._indSig = '';
      this.manualRange = null;   // { min, max } visible price range when the user scales the right axis
      this._axis = null;
      this._pan = null;          // vertical body drag (touch / mouse) → Y-axis pan
      this._pendingRange = null;
      this._rangeRaf = 0;
      this._mouseDrag = false;
      this._lastAxisTap = 0;
      this.build();
    }

    /* ---------------- DOM ---------------- */
    build() {
      const self = this;
      const root = U.el('div', 'pane');
      root.dataset.idx = this.idx;
      root.innerHTML =
        '<div class="chart-body">' +
          '<div class="pane-legend">' +
            '<div class="lg-top">' +
              '<span class="lg-sym"></span>' +
              '<span class="lg-ohlc"></span>' +
              '<button class="lg-regime" hidden></button>' +
              '<button class="lg-dir" hidden></button>' +
            '</div>' +
            '<div class="lg-vol"></div>' +
            '<div class="lg-indlist"></div>' +
            '<div class="lg-chiprow"></div>' +
          '</div>' +
          '<div class="chart-host"></div>' +
          '<canvas class="overlay-canvas"></canvas>' +
          '<div class="pane-empty">불러오는 중…</div>' +
          '<button class="auto-scale" type="button" hidden title="자동 스케일로 복귀 (Auto)">A</button>' +
        '</div>' +
        '<div class="subcharts empty"></div>';

      this.el = root;
      this.legendEl = root.querySelector('.pane-legend');
      this.symEl = root.querySelector('.lg-sym');
      this.ohlcEl = root.querySelector('.lg-ohlc');
      this.volEl = root.querySelector('.lg-vol');
      this.indListEl = root.querySelector('.lg-indlist');
      this.chipRowEl = root.querySelector('.lg-chiprow');
      this.regimeEl = root.querySelector('.lg-regime');
      this.dir4hEl = root.querySelector('.lg-dir');
      this.bodyEl = root.querySelector('.chart-body');
      this.host = root.querySelector('.chart-host');
      this.canvas = root.querySelector('.overlay-canvas');
      this.emptyEl = root.querySelector('.pane-empty');
      this.subHost = root.querySelector('.subcharts');
      this.autoBtn = root.querySelector('.auto-scale');
      this.opts.container.appendChild(root);

      /* legend 1-tap actions: ▾ fold · 👁 hide/show · ⚙ settings · ✕ remove · AIO layer chips */
      this.legendEl.addEventListener('click', function (e) {
        const reg = e.target.closest('.lg-regime');
        if (reg) { self.showRegimeInfo(); return; }
        const d4 = e.target.closest('.lg-dir');
        if (d4) { self.showDirInfo(); return; }
        const fold = e.target.closest('[data-fold]');
        if (fold) { self.toggleIndFold(fold.dataset.fold); return; }
        const eye = e.target.closest('[data-eye]');
        if (eye) { self.toggleIndOn(eye.dataset.eye); return; }
        const gear = e.target.closest('[data-gear]');
        if (gear) { if (self.opts.onIndicators) self.opts.onIndicators(self, gear.dataset.gear); return; }
        const del = e.target.closest('[data-del]');
        if (del) { self.removeInd(del.dataset.del); return; }
        const layer = e.target.closest('[data-layer]');
        if (layer) { self.toggleAioLayer(layer.dataset.layer, layer.dataset.ind); return; }
      });

      this.makeChart();
      this.bindCanvas();
      this.bindAxisScale();
    }

    /* ==================================================================
       Right price-axis drag / pinch-style manual scale + Auto (A) reset
       – touch (touchstart/move/end) + mouse drag on the right price axis
       – double tap / double click → back to auto scale
       ================================================================== */
    axisGeom() {
      const r = this.bodyEl.getBoundingClientRect();
      let psW = 0, tsH = 0;
      try { psW = this.chart.priceScale('right').width() || 0; } catch (e) { psW = 0; }
      try { tsH = this.chart.timeScale().height() || 0; } catch (e) { tsH = 0; }
      /* robust fallbacks: before the library lays out, keep the TradingView-like ~56px price axis / 24px time axis */
      if (!(psW > 0)) psW = 56;
      if (!(tsH > 0)) tsH = 24;
      psW = Math.min(psW, Math.max(24, r.width * 0.4));
      const plotW = Math.max(40, r.width - psW);
      const plotH = Math.max(60, r.height - tsH);
      return { r: r, psW: psW, tsH: tsH, plotW: plotW, plotH: plotH };
    }
    inPriceAxis(x, y, g) {
      /* strictly the right price-axis band [plotW .. width] above the time axis — never the candle area */
      return x >= g.plotW && x <= g.r.width + 2 && y >= 0 && y <= g.plotH;
    }
    inPlotArea(x, y, g) {
      /* the candle area only — never the right price axis nor the bottom time axis */
      return x >= 0 && x < g.plotW && y >= 0 && y < g.plotH;
    }
    beginBodyPan(cx, cy, g, mode) {
      if (!g) return null;
      let topP = null, botP = null;
      try {
        topP = this.candleSeries.coordinateToPrice(0);
        botP = this.candleSeries.coordinateToPrice(g.plotH);
      } catch (e) { topP = null; botP = null; }
      if (topP === null || botP === null || !isFinite(topP) || !isFinite(botP)) return null;
      const max = Math.max(topP, botP), min = Math.min(topP, botP);
      if (!(max > min)) return null;
      return {
        mode: mode || 'touch', startCX: cx, startCY: cy,
        baseMin: min, baseMax: max, ppp: (max - min) / g.plotH,
        active: false, lastDy: 0,
        /* lightweight-charts turns a touch held still ≥240ms into a "long press" crosshair drag and
           then stops scrolling (and stays in that state until a tap). Detected in onHover(); when set,
           panStep() pans the time scale itself so dragging always moves the chart. */
        longPress: false, baseFrom: null, baseTo: null
      };
    }
    panStep(e) {
      /* drag on the chart body pans the time scale (X) and, when clearly vertical, the price scale (Y).
         Horizontal movement is normally left to the chart itself — this never preventDefaults. */
      const p = this._pan;
      if (!p) return;
      const dx = e.clientX - p.startCX, dy = e.clientY - p.startCY;
      if (p.longPress && p.baseFrom !== null) {
        /* chart library is in long-press crosshair mode and won't scroll — shift the visible range ourselves */
        if (Math.abs(dx) > 2) {
          const g = this.axisGeom();
          const span = p.baseTo - p.baseFrom;
          const shift = -(dx / Math.max(40, g.plotW)) * span;
          try { this.chart.timeScale().setVisibleLogicalRange({ from: p.baseFrom + shift, to: p.baseTo + shift }); } catch (err) { /* ignore */ }
        }
      }
      if (!p.active) {
        const th = this.manualRange ? 3 : 6;
        if (Math.abs(dy) < th) return;
        /* auto scale: only a clearly vertical drag takes over the Y scale — a horizontal swipe keeps auto */
        if (!this.manualRange && Math.abs(dy) <= Math.abs(dx)) return;
        p.active = true;
      }
      p.lastDy = dy;
      const shift = dy * p.ppp;
      /* applied on the next animation frame: changing series options inside the touchmove event
         would invalidate the chart before its own pan handler runs and stall the horizontal scroll */
      this.queueManualPriceRange(p.baseMin + shift, p.baseMax + shift);
    }
    queueManualPriceRange(min, max) {
      if (!isFinite(min) || !isFinite(max) || !(max > min)) return;
      this._pendingRange = { min: min, max: max };
      if (this._rangeRaf) return;
      const self = this;
      this._rangeRaf = requestAnimationFrame(function () {
        self._rangeRaf = 0;
        const r = self._pendingRange;
        self._pendingRange = null;
        if (r) self.setManualPriceRange(r.min, r.max);
      });
    }
    beginAxisDrag(y, g) {
      let topP = null, botP = null;
      try {
        topP = this.candleSeries.coordinateToPrice(0);
        botP = this.candleSeries.coordinateToPrice(g.plotH);
      } catch (e) { topP = null; botP = null; }
      if (topP === null || botP === null || !isFinite(topP) || !isFinite(botP)) return null;
      const max = Math.max(topP, botP), min = Math.min(topP, botP);
      if (!(max > min)) return null;
      const f0 = U.clamp(y / g.plotH, 0, 1);
      const span = max - min;
      return { startY: y, plotH: g.plotH, min: min, max: max, span: span, f0: f0, anchor: max - f0 * span, lastDy: 0 };
    }
    moveAxisDrag(y) {
      const d = this._axis;
      if (!d) return;
      const dy = y - d.startY;
      d.lastDy = dy;
      /* drag down → range expands (zoom out), drag up → range shrinks (zoom in).
         the price under the finger stays anchored. */
      const factor = Math.exp((dy * 1.9) / Math.max(140, d.plotH));
      const span = d.span * factor;
      const newMax = d.anchor + d.f0 * span;
      const newMin = newMax - span;
      this.setManualPriceRange(newMin, newMax);
    }
    installManualProviders() {
      const self = this;
      const prov = function (original) {
        const r = self.manualRange;
        if (!r) return original ? original() : null;
        let mt = 0.1, mb = 0.2;
        try {
          const sm = self.chart.priceScale('right').options().scaleMargins;
          mt = sm.top; mb = sm.bottom;
        } catch (e) { /* defaults */ }
        const S = r.max - r.min;
        const P = S * Math.max(0.1, 1 - mt - mb);
        const pMax = r.max - mt * S;
        return { priceRange: { minValue: pMax - P, maxValue: pMax } };
      };
      this._provider = prov;
      try { this.candleSeries.applyOptions({ autoscaleInfoProvider: prov }); } catch (e) { /* ignore */ }
      this.lineSeries.forEach(function (s) {
        try { s.series.applyOptions({ autoscaleInfoProvider: prov }); } catch (e) { /* ignore */ }
      });
    }
    setManualPriceRange(min, max) {
      if (!isFinite(min) || !isFinite(max) || !(max > min)) return;
      this.manualRange = { min: min, max: max };
      this.installManualProviders();
      this.showAutoBtn(true);
      this.scheduleDraw();
    }
    showAutoBtn(on) {
      if (this.autoBtn) this.autoBtn.hidden = !on;
    }
    resetPriceScale() {
      if (!this.manualRange) return;
      this.manualRange = null;
      this._pendingRange = null;
      const orig = function (o) { return o ? o() : null; };
      try { this.candleSeries.applyOptions({ autoscaleInfoProvider: orig }); } catch (e) { /* ignore */ }
      this.lineSeries.forEach(function (s) {
        try { s.series.applyOptions({ autoscaleInfoProvider: orig }); } catch (e) { /* ignore */ }
      });
      try { this.chart.priceScale('right').applyOptions({ autoScale: true }); } catch (e) { /* ignore */ }
      this.showAutoBtn(false);
      this.scheduleDraw();
    }
    bindAxisScale() {
      const self = this;
      const onAutoBtn = function (e) {
        return !!(e.target && e.target.closest && e.target.closest('.auto-scale'));
      };
      const canBodyPan = function (e, x, y, g) {
        const tgt = e.target;
        return self.inPlotArea(x, y, g) && !onAutoBtn(e) && tgt !== self.canvas &&
          !(tgt && tgt.closest && (tgt.closest('.pane-legend') || tgt.closest('.pane-empty'))) &&
          !self.el.classList.contains('drawing');
      };
      const touchStart = function (e) {
        if (e.touches.length !== 1) { self._axis = null; self._pan = null; return; }
        if (!self.chart) return;
        const g = self.axisGeom();
        const t = e.touches[0];
        const x = t.clientX - g.r.left, y = t.clientY - g.r.top;
        if (self.inPriceAxis(x, y, g)) {
          /* right price-axis band only — the candle area is never intercepted */
          e.preventDefault();
          e.stopPropagation();
          self._pan = null;
          const now = Date.now();
          if (self._lastAxisTap && now - self._lastAxisTap < 360) {
            self._lastAxisTap = 0;
            self._axis = null;
            self.resetPriceScale();
            return;
          }
          self._lastAxisTap = now;
          self._axis = self.beginAxisDrag(y, g);
          return;
        }
        /* chart body: NO preventDefault / stopPropagation here — the chart's own touch pan (horzTouchDrag)
           receives the gesture unchanged. We only track a vertical drag so the body can move the Y scale. */
        self._axis = null;
        self._pan = canBodyPan(e, x, y, g) ? self.beginBodyPan(t.clientX, t.clientY, g, 'touch') : null;
      };
      const touchMove = function (e) {
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        if (self._axis) {
          e.preventDefault();
          e.stopPropagation();
          const g = self.axisGeom();
          self.moveAxisDrag(t.clientY - g.r.top);
          return;
        }
        if (!self._pan || self._pan.mode !== 'touch') return;
        self.panStep(t);
      };
      const touchEnd = function () {
        if (self._axis) {
          if (Math.abs(self._axis.lastDy || 0) > 6) self._lastAxisTap = 0;
          self._axis = null;
        }
        if (self._pan && self._pan.mode === 'touch') self._pan = null;
      };
      this.bodyEl.addEventListener('touchstart', touchStart, { passive: false, capture: true });
      this.bodyEl.addEventListener('touchmove', touchMove, { passive: false, capture: true });
      this.bodyEl.addEventListener('touchend', touchEnd, { capture: true });
      this.bodyEl.addEventListener('touchcancel', touchEnd, { capture: true });

      /* desktop: mouse drag on the price axis = scale, vertical drag on the body = Y pan, double click axis = auto */
      const move = function (e) {
        if (self._axis && self._mouseDrag) {
          const g = self.axisGeom();
          self.moveAxisDrag(e.clientY - g.r.top);
          e.preventDefault();
          return;
        }
        if (self._pan && self._pan.mode === 'mouse') self.panStep(e);
      };
      const up = function () {
        self._mouseDrag = false;
        self._axis = null;
        if (self._pan) self._pan = null;
        window.removeEventListener('mousemove', move, true);
        window.removeEventListener('mouseup', up, true);
      };
      this.bodyEl.addEventListener('mousedown', function (e) {
        if (e.button !== 0 || !self.chart) return;
        const g = self.axisGeom();
        const x = e.clientX - g.r.left, y = e.clientY - g.r.top;
        if (self.inPriceAxis(x, y, g)) {
          e.preventDefault();
          e.stopPropagation();
          const d = self.beginAxisDrag(y, g);
          if (!d) return;
          self._axis = d;
          self._mouseDrag = true;
          window.addEventListener('mousemove', move, true);
          window.addEventListener('mouseup', up, true);
          return;
        }
        self._axis = null;
        if (canBodyPan(e, x, y, g)) {
          self._pan = self.beginBodyPan(e.clientX, e.clientY, g, 'mouse');
          window.addEventListener('mousemove', move, true);
          window.addEventListener('mouseup', up, true);
        }
      }, { capture: true });
      this.bodyEl.addEventListener('dblclick', function (e) {
        if (!self.chart) return;
        const g = self.axisGeom();
        const x = e.clientX - g.r.left, y = e.clientY - g.r.top;
        if (!self.inPriceAxis(x, y, g)) return;
        e.preventDefault();
        e.stopPropagation();
        self.resetPriceScale();
      }, { capture: true });

      if (this.autoBtn) {
        this.autoBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          self.resetPriceScale();
        });
      }
    }

    /* ---------------- legend actions ---------------- */
    indsChanged() {
      if (this.opts.onIndsChanged) this.opts.onIndsChanged(this);
      else { this.rebuildSeries(); this.recompute(); this.scheduleDraw(); }
    }
    toggleIndOn(id) {
      const inst = this.inds.filter(function (i) { return i.id === id; })[0];
      if (!inst) return;
      inst.on = !inst.on;
      U.beep(inst.on ? 880 : 520, 0.05, 0.02);
      this.indsChanged();
    }
    toggleIndFold(id) {
      const inst = this.inds.filter(function (i) { return i.id === id; })[0];
      if (!inst) return;
      inst.fold = !inst.fold;
      this.indsChanged();
    }
    removeInd(id) {
      this.inds = this.inds.filter(function (i) { return i.id !== id; });
      this.indsChanged();
      U.toast('지표 삭제', '차트에서 지표를 제거했습니다.', '', 2000);
    }
    toggleAioLayer(key, id) {
      const inst = this.inds.filter(function (i) { return i.id === id; })[0] ||
        this.inds.filter(function (i) { return i.type === 'aio'; })[0];
      if (!inst) return;
      inst.params[key] = inst.params[key] ? 0 : 1;
      U.beep(inst.params[key] ? 880 : 520, 0.05, 0.02);
      this.indsChanged();
    }
    showRegimeInfo() {
      const r = this.calc && this.calc.aw;
      if (!r) { U.toast('AW 국면', 'BTC 1D 국면 데이터를 아직 불러오지 못했습니다.'); return; }
      const txt = r.state === 'BULL' ? '상승 국면 — 추세 추종에 유리, 숏 진입 주의'
        : r.state === 'BEAR' ? '하락 국면 — 롱 진입 주의'
        : '횡보 국면 — 돌파 신호 신뢰도 낮음';
      U.toast('AW 국면 · ' + r.state,
        txt + '<br>BTC 1D · EMA' + r.fast + ' ' + U.fmtPrice(r.emaFast, 0) + ' / EMA' + r.slow + ' ' + U.fmtPrice(r.emaSlow, 0) +
        ' · ADX ' + (r.adx === null || r.adx === undefined ? '—' : r.adx.toFixed(1)) + ' (기준 ' + r.adxMin + ') · 참고용', '', 6500);
    }

    dirCfg() {
      return ZT.Signal ? ZT.Signal.preset() : { dirTF: '4h', entryTF: '15m' };
    }
    showDirInfo() {
      const cfg = this.dirCfg();
      const tf = cfg.dirTF;
      const period = this.aioDirPeriod() || 20;
      const d = ZT.DirHigh ? ZT.DirHigh.get(this.sym, tf, period) : null;
      if (!d) { U.toast(tf + ' 방향', tf + ' 봉 데이터를 아직 불러오지 못했습니다.'); return; }
      const prec = this._prec || 2;
      const head = d.mixed ? (d.dir === 1 ? '매수 쪽(혼조)' : '매도 쪽(혼조)') : (d.dir === 1 ? '매수 쪽' : '매도 쪽');
      const desc = d.mixed ? '최근 마감한 ' + tf + ' 방향봉 3개가 모두 같은 방향이 아닙니다(혼조) — 혼조 금지 토글 ON이면 잠시 기다립니다.'
        : d.dir === 1 ? '마지막 닫힌 ' + tf + '봉 종가가 중앙선 이상에서 끝났습니다 — 매수 쪽.'
        : '마지막 닫힌 ' + tf + '봉 종가가 중앙선 미만에서 끝났습니다 — 매도 쪽.';
      const bars = d.bars.map(function (b) { return b.side > 0 ? '위' : b.side < 0 ? '아래' : '같음'; }).join(' · ');
      U.toast(tf + ' 방향 · ' + head,
        desc + '<br>종가 ' + U.fmtPrice(d.close, prec) + ' · 중앙선 ' + U.fmtPrice(d.mid, prec) +
        ' (돈치안 ' + d.period + '봉)<br>최근 닫힌 봉부터: ' + bars + ' · 참고용', '', 6500);
    }

    makeChart() {
      const LC = window.LightweightCharts;
      if (!LC) {
        this.emptyEl.textContent = '차트 라이브러리를 불러오지 못했습니다';
        return;
      }
      const small = (window.innerWidth || 1024) <= 880;
      const self = this;
      this.chart = LC.createChart(this.host, {
        width: this.host.clientWidth || 600,
        height: this.host.clientHeight || 400,
        layout: {
          background: { type: 'solid', color: '#131722' },
          textColor: '#787b86',
          fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans KR",sans-serif',
          fontSize: small ? 10 : 11,
          attributionLogo: false
        },
        grid: {
          vertLines: { color: '#1b202b' },
          horzLines: { color: '#1f2430' }
        },
        rightPriceScale: {
          borderColor: '#2a2e39',
          scaleMargins: small ? { top: 0.13, bottom: 0.20 } : { top: 0.10, bottom: 0.20 },
          entireTextOnly: true,
          ticksVisible: !small
        },
        timeScale: {
          borderColor: '#2a2e39',
          timeVisible: true,
          secondsVisible: false,
          rightOffset: small ? 6 : 5,
          barSpacing: 6,
          minBarSpacing: 1.2
        },
        crosshair: {
          mode: LC.CrosshairMode.Normal,
          vertLine: { color: '#4a5568', width: 1, style: 2, labelBackgroundColor: '#363a45' },
          horzLine: { color: '#4a5568', width: 1, style: 2, labelBackgroundColor: '#363a45' }
        },
        handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
        handleScale: {
          axisPressedMouseMove: { time: true, price: true },
          axisDoubleClickReset: { time: true, price: true },
          mouseWheel: true,
          pinch: true
        },
        localization: { priceFormatter: function (p) { return U.fmtPrice(p, self._prec || 2); } }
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
        this.drawSubOverlay(s);
      }, this);
      if (this.autoBtn) {
        let psW = 0, tsH = 0;
        try { psW = this.chart.priceScale('right').width() || 0; tsH = this.chart.timeScale().height() || 0; } catch (e) { /* ignore */ }
        this.autoBtn.style.right = (psW + 5) + 'px';
        this.autoBtn.style.bottom = (tsH + 5) + 'px';
      }
      this.scheduleDraw();
    }

    /* ---------------- indicator set ---------------- */
    setInds(list) {
      this.inds = ZT.normalizeInds(list);
      this._indSig = '';
      this.rebuildSeries();
      this.recompute();
      this.scheduleDraw();
    }

    refreshLegend() {
      this.updateLegend();
    }

    /* ---------------- data ---------------- */
    setSymbol(sym) {
      this.sym = sym;
      this.drawings = this.loadDrawings();
      this.pending = null;
      this.load();
    }

    setTF(tf, notify) {
      if (this.tf === tf) return;
      this.tf = tf;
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
          self._prec = prec;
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
          color: c.close >= c.open ? 'rgba(38,166,154,.35)' : 'rgba(239,83,80,.35)'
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
          color: last.close >= last.open ? 'rgba(38,166,154,.35)' : 'rgba(239,83,80,.35)'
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
      const calc = {
        ma: {}, vwma: {}, bb: {}, cloud: null, sr: [], whales: [], fvgs: [], signals: [],
        aio: null, aw: null, s5: null, sqz: null, atr: ZT.Ind.atr(this.candles, 14)
      };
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
        else if (inst.type === 'vwma') calc.vwma[inst.id] = ZT.Ind.vwma(self.candles, p.period);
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
        } else if (inst.type === 'aio') {
          const aioOpts = {
            period: p.period, atr: p.atr, mult: p.mult, swing: p.swing,
            ch: p.ch, piv: p.piv, bg: p.bg, trail: p.trail, smc: p.smc, ob: p.ob,
            best: p.best, main: p.main, sub: p.sub, vp: p.vp
          };
          /* v2.3.0 BEST 최종 규칙 — 진입봉별 상위 방향 시퀀스(같은 소스의 방향 캔들만) + 혼조 금지 토글 */
          try {
            const dtf = self.dirCfg().dirTF;
            const dper = Math.max(2, Math.round(p.period || 20));
            const hit = ZT.DirHigh ? ZT.DirHigh.cache[ZT.DirHigh.key(self.sym, dtf, dper)] : null;
            if (hit && hit.candles && hit.candles.length && ZT.Ind.dirSeq) {
              const seq = ZT.Ind.dirSeq(self.candles, hit.candles, { tf: dtf, entryTF: self.tf, period: dper });
              if (seq && seq.ready) { aioOpts.dirSeq = seq.dir; aioOpts.dirMixedSeq = seq.mixed; }
            }
            aioOpts.blockMixed = !!(ZT.Signal && ZT.Signal.settings().blockMixed);
            /* v2.4.0 — 양방향(기본 ON, OFF는 롱 전용) · 원본 강도 필터(기본 OFF, 1D 차트에서만) */
            const sigSt = ZT.Signal ? ZT.Signal.settings() : {};
            aioOpts.longOnly = sigSt.bothSides === false;
            aioOpts.origStrength = !!(sigSt.origStrength && self.tf === '1D');
          } catch (e) { /* 방향 데이터 없이 계산 */ }
          self._aioDirSig = self.dirSigKey(p);
          calc.aio = ZT.Ind.allInOne(self.candles, aioOpts);
        } else if (inst.type === 'aw') {
          calc.aw = ZT.Regime ? ZT.Regime.get(p) : null;
        } else if (inst.type === 's5') {
          calc.s5 = ZT.Ind.s5(self.candles, p);
        } else if (inst.type === 'sqz') {
          calc.sqz = ZT.Ind.squeezeBreak(self.candles, p);
        }
      });

      this.calc = calc;
      this.updateSeriesData();
      this.updateSubcharts();
      this.updateMarkers();
      this.updateLegend();
      this.ensureDir4H();
    }

    /* 4H 방향 (신호차트 가이드 ①) — 마지막 닫힌 4H봉 종가 vs 돈치안 중앙선(같은 N).
       통합지표가 켜져 있을 때만 4h 캔들을 조용히 받아 두고, 실패하면 배지만 숨는다. */
    aioDirPeriod() {
      const aio = this.inds.filter(function (i) { return i.type === 'aio' && i.on; })[0];
      if (!aio) return 0;
      return Math.max(2, Math.round((aio.params && aio.params.period) || 20));
    }
    ensureDir4H() {
      if (!ZT.DirHigh) return;
      const period = this.aioDirPeriod();
      if (!period) return;
      const tf = this.dirCfg().dirTF;
      const self = this;
      ZT.DirHigh.load(this.sym, tf, period, function () {
        self.updateLegend();
        const aio = self.inds.filter(function (i) { return i.type === 'aio' && i.on; })[0];
        if (!aio) return;
        /* 방향 캔들이 새로 들어오거나 혼조 토글·소스가 바뀌면 BEST 신호를 다시 계산한다 */
        if (self.dirSigKey(aio.params) !== self._aioDirSig) {
          self.recompute();
          self.scheduleDraw();
        }
      });
    }
    dirSigKey(p) {
      const tf = this.dirCfg().dirTF;
      const per = Math.max(2, Math.round((p && p.period) || 20));
      const hit = ZT.DirHigh ? ZT.DirHigh.cache[ZT.DirHigh.key(this.sym, tf, per)] : null;
      const st = ZT.Signal ? ZT.Signal.settings() : {};
      return tf + '|' + per + '|' + (hit ? hit.at : 0) + '|' + (st.blockMixed ? 1 : 0) + '|' +
        (st.bothSides === false ? 'L' : 'B') + '|' + (st.origStrength && this.tf === '1D' ? 'S' : '-') + '|' +
        (ZT.Feed && ZT.Feed.sourceMode ? ZT.Feed.sourceMode() : 'auto');
    }

    /* ---------------- line series (EMA / SMA / VWMA / BB) ---------------- */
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
        if (inst.type === 'ema' || inst.type === 'sma' || inst.type === 'vwma') {
          const width = inst.type === 'vwma' ? 2.4 : 1.4;
          self.lineSeries.push({
            inst: inst, kind: inst.type === 'vwma' ? 'vwma' : 'ma',
            series: chart.addLineSeries(lineOpts(inst.color, width))
          });
        } else if (inst.type === 'bb') {
          ['up', 'mid', 'lo'].forEach(function (k) {
            self.lineSeries.push({
              inst: inst, kind: k,
              series: chart.addLineSeries(lineOpts(hexA(inst.color, k === 'mid' ? 0.9 : 0.55), k === 'mid' ? 1 : 1, k !== 'mid'))
            });
          });
        }
      });
      if (this.calc && this.candles.length) this.updateSeriesData();
      if (this.manualRange) this.installManualProviders();
    }

    updateSeriesData() {
      if (!this.calc || !this.candles.length) return;
      const candles = this.candles;
      this.lineSeries.forEach(function (s) {
        const inst = s.inst;
        let arr = null;
        if (s.kind === 'ma') arr = this.calc.ma[inst.id];
        else if (s.kind === 'vwma') arr = this.calc.vwma[inst.id];
        else if (this.calc.bb[inst.id]) arr = this.calc.bb[inst.id][s.kind];
        if (!arr) return;
        try { s.series.setData(toData(candles, arr)); } catch (e) { /* ignore */ }
      }, this);
    }

    /* ---------------- sub charts (RSI / MACD / Stochastic) ---------------- */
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
      const pane = this;
      this.subs.forEach(function (s) {
        const inst = s.inst, p = inst.params || {};
        if (inst.type === 'rsi') {
          const vals = ZT.Ind.rsi(closes, p.period);
          s.series.setData(toData(pane.candles, vals));
          const last = vals[vals.length - 1];
          s.lastVal = last === null || last === undefined ? '—' : last.toFixed(1);
          s.valEl.textContent = s.lastVal;
          s.valEl.style.color = last >= 70 ? '#26a69a' : last <= 30 ? '#ef5350' : '#787b86';
          s.values = vals; s.candles = pane.candles;
        } else if (inst.type === 'stoch') {
          const st = ZT.Ind.stochastic(pane.candles, p.k, p.kSmooth, p.dSmooth);
          s.kSeries.setData(toData(pane.candles, st.k));
          s.dSeries.setData(toData(pane.candles, st.d));
          const kv = st.k[st.k.length - 1], dv = st.d[st.d.length - 1];
          const kt = kv === null || kv === undefined ? '—' : kv.toFixed(1);
          const dt = dv === null || dv === undefined ? '—' : dv.toFixed(1);
          s.lastVal = kt + ' / ' + dt;
          s.valEl.textContent = s.lastVal;
          s.valEl.style.color = '#787b86';
          s.kVals = st.k; s.dVals = st.d; s.candles = pane.candles;
        } else if (inst.type === 'macd') {
          const m = ZT.Ind.macd(closes, p.fast, p.slow, p.signal);
          s.hist.setData(toData(pane.candles, m.hist).map(function (pt) {
            return { time: pt.time, value: pt.value, color: pt.value >= 0 ? 'rgba(38,166,154,.55)' : 'rgba(239,83,80,.55)' };
          }));
          s.line.setData(toData(pane.candles, m.line));
          s.signal.setData(toData(pane.candles, m.signal));
          const last = m.line[m.line.length - 1];
          s.lastVal = last === null || last === undefined ? '—' : (last >= 0 ? '+' : '') + last.toPrecision(3);
          s.valEl.textContent = s.lastVal;
          s.valEl.style.color = last >= 0 ? '#26a69a' : '#ef5350';
        }
        pane.drawSubOverlay(s);
      });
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
        let label;
        if (inst.type === 'rsi') label = 'RSI ' + p.period;
        else if (inst.type === 'stoch') label = '스토캐스틱 ' + p.k + ' ' + p.kSmooth + ' ' + p.dSmooth;
        else label = 'MACD ' + p.fast + ' ' + p.slow + ' ' + p.signal;
        const accent = inst.type === 'stoch' ? '#2962ff' : inst.color;
        head.innerHTML = '<b style="color:' + accent + '">' + U.esc(label) + '</b><span class="sc-val">—</span>';
        const hostWrap = U.el('div', 'sc-host-wrap');
        const host = U.el('div', 'sc-host');
        const canvas = U.el('canvas', 'sc-canvas');
        hostWrap.appendChild(host);
        hostWrap.appendChild(canvas);
        wrap.appendChild(head);
        wrap.appendChild(hostWrap);
        self.subHost.appendChild(wrap);

        const chart = LC.createChart(host, {
          width: host.clientWidth || 300,
          height: host.clientHeight || 80,
          layout: {
            background: { type: 'solid', color: '#131722' },
            textColor: '#787b86',
            fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
            fontSize: 9,
            attributionLogo: false
          },
          grid: { vertLines: { color: '#1b202b' }, horzLines: { color: '#1f2430' } },
          rightPriceScale: {
            borderColor: '#2a2e39', entireTextOnly: true, ticksVisible: true,
            scaleMargins: { top: 0.14, bottom: 0.14 }
          },
          timeScale: { borderColor: '#2a2e39', timeVisible: true, secondsVisible: false, rightOffset: 5, barSpacing: 6, visible: false },
          crosshair: {
            mode: LC.CrosshairMode.Normal,
            vertLine: { color: '#4a5568', width: 1, style: 2, labelBackgroundColor: '#363a45' },
            horzLine: { color: '#4a5568', width: 1, style: 2, labelBackgroundColor: '#363a45' }
          },
          handleScroll: { mouseWheel: false, pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false },
          handleScale: false
        });

        const sub = { inst: inst, chart: chart, host: host, canvas: canvas, valEl: head.querySelector('.sc-val'), lastVal: '—' };
        if (inst.type === 'rsi') {
          const series = chart.addLineSeries(lineOpts(inst.color, 1.25));
          series.createPriceLine({ price: 70, color: 'rgba(120,130,150,.55)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
          series.createPriceLine({ price: 30, color: 'rgba(120,130,150,.55)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
          try {
            chart.priceScale('right').applyOptions({
              autoScale: false,
              autoscaleInfoProvider: function () { return { priceRange: { minValue: 0, maxValue: 100 } }; }
            });
          } catch (e) { /* ignore */ }
          sub.series = series;
        } else if (inst.type === 'stoch') {
          const ks = chart.addLineSeries(lineOpts('#2962ff', 1.25));
          const ds = chart.addLineSeries(lineOpts('#ff9800', 1.25));
          [80, 20].forEach(function (v) {
            ks.createPriceLine({ price: v, color: 'rgba(120,130,150,.55)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
          });
          try {
            chart.priceScale('right').applyOptions({
              autoScale: false,
              autoscaleInfoProvider: function () { return { priceRange: { minValue: 0, maxValue: 100 } }; }
            });
          } catch (e) { /* ignore */ }
          sub.kSeries = ks; sub.dSeries = ds; sub.series = ks;
        } else {
          sub.hist = chart.addHistogramSeries({ priceScaleId: 'right', priceLineVisible: false, lastValueVisible: false });
          sub.line = chart.addLineSeries(lineOpts(inst.color, 1.25));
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

    /* shading bands on the sub charts: RSI 30~70 band + >70 green highlight, Stochastic 20~80 band */
    drawSubOverlay(sub) {
      if (!sub || !sub.canvas || !sub.chart) return;
      const type = sub.inst.type;
      if (type !== 'rsi' && type !== 'stoch') return;
      const cv = sub.canvas;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
        cv.style.width = w + 'px';
        cv.style.height = h + 'px';
      }
      const ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      let pw = 0;
      try { pw = sub.chart.priceScale('right').width(); } catch (e) { pw = 0; }
      const rightEdge = w - pw - 1;
      const series = sub.series;
      const py = function (v) {
        const c = series.priceToCoordinate(v);
        return c === null || c === undefined ? null : c;
      };
      const ts = sub.chart.timeScale();
      const candles = sub.candles || this.candles;
      const barRect = function (i) {
        if (!candles[i]) return null;
        const x = ts.timeToCoordinate(candles[i].time);
        if (x === null || x === undefined) return null;
        let half = 3;
        const xn = i + 1 < candles.length ? ts.timeToCoordinate(candles[i + 1].time) : null;
        if (xn !== null && xn !== undefined) half = Math.abs(xn - x) / 2;
        return { x: x - half, w: Math.max(1, half * 2) };
      };
      if (type === 'rsi') {
        const y70 = py(70), y30 = py(30);
        if (y70 === null || y30 === null) return;
        /* 30~70 band: subtle tint; 70+ green fill; 30- red fill */
        ctx.fillStyle = 'rgba(120,130,150,0.085)';
        ctx.fillRect(0, Math.min(y70, y30), rightEdge, Math.abs(y30 - y70));
        const vals = sub.values || [];
        const range = ts.getVisibleLogicalRange();
        if (range) {
          const i0 = Math.max(0, Math.floor(range.from));
          const i1 = Math.min(vals.length - 1, Math.ceil(range.to));
          for (let i = i0; i <= i1; i++) {
            const v = vals[i];
            if (v === null || v === undefined) continue;
            const rc = barRect(i);
            if (!rc || rc.x + rc.w < 0 || rc.x > rightEdge) continue;
            if (v > 70) {
              const yv = py(Math.min(v, 100));
              if (yv === null) continue;
              ctx.fillStyle = 'rgba(38,166,154,0.40)';
              ctx.fillRect(rc.x, yv, rc.w, y70 - yv);
            } else if (v < 30) {
              const yv = py(Math.max(v, 0));
              if (yv === null) continue;
              ctx.fillStyle = 'rgba(239,83,80,0.28)';
              ctx.fillRect(rc.x, y30, rc.w, yv - y30);
            }
          }
        }
      } else {
        const y80 = py(80), y20 = py(20);
        if (y80 === null || y20 === null) return;
        ctx.fillStyle = 'rgba(120,130,150,0.10)';
        ctx.fillRect(0, Math.min(y80, y20), rightEdge, Math.abs(y20 - y80));
      }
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
      const self = this;
      requestAnimationFrame(function () {
        self.subs.forEach(function (s) { self.drawSubOverlay(s); });
      });
    }

    /* ---------------- markers / legend ---------------- */
    updateMarkers() {
      if (!this.chart || !this.calc) return;
      const marks = [];
      this.calc.signals.slice(-10).forEach(function (s) {
        marks.push({
          time: s.time,
          position: s.side === 'long' ? 'belowBar' : 'aboveBar',
          color: s.side === 'long' ? '#26a69a' : '#ef5350',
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

    indTitle(inst) {
      const p = inst.params || {};
      switch (inst.type) {
        case 'ema': return 'EMA ' + p.period;
        case 'sma': return 'SMA ' + p.period;
        case 'vwma': return 'VWMA ' + p.period;
        case 'bb': return 'BB ' + p.period + ' ' + p.mult;
        case 'cloud': return 'Cloud ' + p.fast + '/' + p.slow + '/' + p.base;
        case 'scalp': return 'Scalp · 감도 ' + p.sens;
        case 'sr': return '지지·저항';
        case 'whale': return 'Whale ×' + p.mult;
        case 'fvg': return 'ICT FVG';
        case 'rsi': return 'RSI ' + p.period;
        case 'macd': return 'MACD ' + p.fast + ' ' + p.slow + ' ' + p.signal;
        case 'stoch': return '스토캐스틱 ' + p.k + ' ' + p.kSmooth + ' ' + p.dSmooth;
        case 'aio': return '통합지표 ' + p.period + ' · ATR ' + p.atr + ' ×' + p.mult;
        case 'aw': return 'AW 국면 EMA' + p.fast + '/' + p.slow + ' ADX' + p.adx;
        case 's5': return 'S5 돈치안 ' + p.entry + '/' + p.exit + ' · ATR×' + p.mult;
        case 'sqz': return 'UltraRR BB' + p.bb + ' KC' + p.kc + '×' + p.kcMult + ' · ATR×' + p.trailMult;
        default: return inst.type;
      }
    }

    indValue(inst, li, prec) {
      const self = this;
      const calc = this.calc;
      switch (inst.type) {
        case 'ema':
        case 'sma': {
          const arr = calc.ma[inst.id];
          return arr && arr[li] !== null && arr[li] !== undefined ? U.fmtPrice(arr[li], prec) : '—';
        }
        case 'vwma': {
          const arr = calc.vwma[inst.id];
          return arr && arr[li] !== null && arr[li] !== undefined ? U.fmtPrice(arr[li], prec) : '—';
        }
        case 'bb': {
          const b = calc.bb[inst.id];
          return b && b.mid[li] !== null && b.mid[li] !== undefined ? U.fmtPrice(b.mid[li], prec) : '—';
        }
        case 'cloud': {
          const cl = calc.cloud;
          return cl && cl.fast[li] !== null && cl.slow[li] !== null ? (cl.fast[li] >= cl.slow[li] ? '▲ 상승' : '▼ 하락') : '—';
        }
        case 'sr': return calc.sr.length + '개';
        case 'whale': return calc.whales.length ? calc.whales.length + '개' : '—';
        case 'fvg': return calc.fvgs.length + '개';
        case 'scalp': {
          const last = calc.signals.length ? calc.signals[calc.signals.length - 1] : null;
          const fresh = last && (li - last.i) <= 3 ? last : null;
          return fresh ? (fresh.side === 'long' ? '▲ LONG' : '▼ SHORT') : '대기';
        }
        case 'rsi':
        case 'macd':
        case 'stoch': {
          const s = this.subs.filter(function (x) { return x.inst.id === inst.id; })[0];
          return s && s.lastVal ? s.lastVal : '—';
        }
        case 'aio': {
          const a = calc.aio;
          if (!a || !a.ready) return '—';
          const last = a.last;
          const fresh = last && (a.closedEnd - last.i) <= 3 ? last : null;
          return (a.dir === 1 ? '▲ 상승' : '▼ 하락') + (fresh ? ' · ' + fresh.kind + ' ' + (fresh.side === 'buy' ? 'BUY' : 'SELL') : '');
        }
        case 'aw': {
          const r = calc.aw;
          return r ? r.state : '대기';
        }
        case 's5': {
          const d = calc.s5;
          if (!d || !d.ready) return '—';
          if (d.pos) return (d.pos.dir === 1 ? '▲ LONG' : '▼ SHORT') + ' · 추적 ' + U.fmtPrice(d.pos.stop, prec);
          return '대기';
        }
        case 'sqz': {
          const d = calc.sqz;
          if (!d || !d.ready) return '—';
          if (d.pos) return (d.pos.dir === 1 ? '▲ LONG' : '▼ SHORT') + ' · 추적 ' + U.fmtPrice(d.pos.stop, prec);
          return '대기';
        }
        default: return '';
      }
    }

    renderOHLC(c, prev, prec) {
      if (!this.ohlcEl) return;
      const chgP = prev && prev.close ? ((c.close - prev.close) / prev.close) * 100 : 0;
      const cls = c.close >= c.open ? 'up' : 'down';
      const chgCls = chgP > 0 ? 'up' : chgP < 0 ? 'down' : '';
      this.ohlcEl.innerHTML =
        '<i>O</i><b>' + U.fmtPrice(c.open, prec) + '</b>' +
        '<i>H</i><b>' + U.fmtPrice(c.high, prec) + '</b>' +
        '<i>L</i><b>' + U.fmtPrice(c.low, prec) + '</b>' +
        '<i>C</i><b class="' + cls + '">' + U.fmtPrice(c.close, prec) + '</b>' +
        '<b class="' + chgCls + '">' + U.fmtPct(chgP) + '</b>';
    }

    updateLegend() {
      if (!this.candles.length || !this.calc) return;
      const c = this.candles[this.candles.length - 1];
      const prev = this.candles[this.candles.length - 2] || c;
      const li = this.candles.length - 1;
      const prec = precisionFor(c.close);
      this._prec = prec;
      const venue = (ZT.Feed && ZT.Feed.sourceShort) ? ZT.Feed.sourceShort(this.sym, this.tf) : (ZT.Feed.venue === 'gate' ? 'Gate.io' : 'OKX');
      if (this.symEl) this.symEl.textContent = this.sym + 'USDT.P · ' + tfShort(this.tf) + ' · ' + venue;
      this.renderOHLC(c, prev, prec);

      if (this.volEl) {
        const up = c.close >= c.open;
        this.volEl.innerHTML = '<i>볼륨</i><b>· ' + U.esc(this.sym) + '</b><span class="' + (up ? 'up' : 'down') + '">' + U.fmtCompact(c.volume || 0) + '</span>';
      }

      /* AW regime badge: shown only when the AW indicator is on and BTC 1D data is ready */
      const aioInst = this.inds.filter(function (i) { return i.type === 'aio'; })[0];
      const awInst = this.inds.filter(function (i) { return i.type === 'aw' && i.on; })[0];
      const reg = awInst && this.calc.aw ? this.calc.aw : null;
      if (this.regimeEl) {
        if (awInst && reg) {
          this.regimeEl.hidden = false;
          this.regimeEl.textContent = reg.state;
          this.regimeEl.className = 'lg-regime ' + reg.state.toLowerCase();
          this.regimeEl.title = 'AW 국면 (BTC 1D) — 클릭해서 설명';
        } else {
          this.regimeEl.hidden = true;
        }
      }

      /* 방향 배지 (신호 프리셋의 방향 시간봉 — 기본 B는 1W): 마지막 닫힌 봉 종가 vs 돈치안 중앙선(같은 N) */
      const dcfg = this.dirCfg();
      const dtf = dcfg.dirTF;
      const d4period = this.aioDirPeriod();
      const d4 = (aioInst && aioInst.on && ZT.DirHigh && d4period) ? ZT.DirHigh.get(this.sym, dtf, d4period) : null;
      if (this.dir4hEl) {
        if (d4) {
          this.dir4hEl.hidden = false;
          this.dir4hEl.textContent = dtf + (d4.dir === 1 ? ' 매수 쪽' : ' 매도 쪽') + (d4.mixed ? '(혼조)' : '');
          this.dir4hEl.className = 'lg-dir ' + (d4.mixed ? 'mixed' : (d4.dir === 1 ? 'buy' : 'sell'));
          this.dir4hEl.dataset.tf = dtf;
          this.dir4hEl.dataset.dir = String(d4.dir);
          this.dir4hEl.dataset.mixed = d4.mixed ? '1' : '0';
          this.dir4hEl.title = dtf + ' 방향 — 마지막 닫힌 ' + dtf + '봉 종가 ' + U.fmtPrice(d4.close, prec) +
            ' vs 중앙선 ' + U.fmtPrice(d4.mid, prec) + ' (돈치안 ' + d4.period + '봉 · 종가 ≥ 중앙선이면 매수 쪽) · 눌러서 설명';
        } else {
          this.dir4hEl.hidden = true;
        }
      }

      /* indicator rows — DOM rebuilt only when something structural changes */
      const sig = this.inds.map(function (i) {
        return [i.id, i.type, i.on ? 1 : 0, i.fold ? 1 : 0, i.color, JSON.stringify(i.params)].join(':');
      }).join('|') + '#' + (aioInst ? (aioInst.on ? 1 : 0) + ':' + (aioInst.fold ? 1 : 0) + ':' + aioInst.id : '-');
      if (sig !== this._indSig) {
        this._indSig = sig;
        this.indListEl.innerHTML = this.inds.map(function (inst) {
          return '<div class="lg-ind' + (inst.on ? '' : ' off') + (inst.fold ? ' folded' : '') + '" data-id="' + inst.id + '">' +
            '<button class="li-btn li-fold" data-fold="' + inst.id + '" title="' + (inst.fold ? '펼치기' : '접기') + '">' + (inst.fold ? '▸' : '▾') + '</button>' +
            '<span class="li-name" style="color:' + inst.color + '">' + U.esc(this.indTitle(inst)) + '</span>' +
            '<span class="li-val"></span>' +
            '<span class="li-acts">' +
              '<button class="li-btn" data-eye="' + inst.id + '" title="' + (inst.on ? '숨기기' : '보이기') + '">👁</button>' +
              '<button class="li-btn" data-gear="' + inst.id + '" title="설정">⚙</button>' +
              '<button class="li-btn li-x" data-del="' + inst.id + '" title="삭제">✕</button>' +
            '</span>' +
          '</div>';
        }, this).join('');

        if (aioInst && aioInst.on) {
          this.chipRowEl.innerHTML = AIO_LAYERS.map(function (l) {
            return '<button class="qchip' + (aioInst.params[l[0]] ? ' on' : '') + '" data-layer="' + l[0] + '" data-ind="' + aioInst.id + '">' + l[1] + '</button>';
          }).join('');
          this.chipRowEl.style.display = aioInst.fold ? 'none' : '';
        } else {
          this.chipRowEl.innerHTML = '';
          this.chipRowEl.style.display = 'none';
        }
      }
      /* values */
      U.$$('.lg-ind', this.indListEl).forEach(function (row) {
        const inst = this.inds.filter(function (i) { return i.id === row.dataset.id; })[0];
        const vEl = row.querySelector('.li-val');
        if (!inst || !vEl) return;
        const val = inst.on ? this.indValue(inst, li, prec) : '숨김';
        vEl.textContent = val;
        vEl.className = 'li-val' + (/▲/.test(val) ? ' up' : /▼/.test(val) ? ' down' : '');
      }, this);
    }

    onHover(param) {
      /* A crosshair moving while a finger drags the chart body means lightweight-charts entered its
         240ms long-press crosshair mode (and stopped scrolling). Flag it so panStep pans the X axis itself. */
      const pan = this._pan;
      if (pan && pan.mode === 'touch' && !pan.longPress && param && param.point) {
        pan.longPress = true;
        try {
          const lr = this.chart.timeScale().getVisibleLogicalRange();
          if (lr) { pan.baseFrom = lr.from; pan.baseTo = lr.to; }
        } catch (e) { pan.baseFrom = null; pan.baseTo = null; }
      }
      if (!param || !param.time || !param.seriesData) return;
      const d = param.seriesData.get(this.candleSeries);
      if (!d) return;
      if (this.ohlcEl) {
        const prec = precisionFor(d.close);
        const cls = d.close >= d.open ? 'up' : 'down';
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
      const compact = w < 640;

      /* --- 통합지표 (All-in-One) full set --- */
      if (calc.aio && calc.aio.ready) {
        const copt = ZT.ChartOpts ? ZT.ChartOpts() : null;
        drawAIO(ctx, calc.aio, this.candles, i0, i1, px, py, rightEdge, w, h, prec, copt);
      }

      /* --- S5 Donchian breakout + ATR trail --- */
      if (calc.s5 && calc.s5.ready) {
        drawS5(ctx, calc.s5, this.candles, i0, i1, px, py, rightEdge, w, h, prec, compact);
      }

      /* --- UltraRR squeeze breakout --- */
      if (calc.sqz && calc.sqz.ready) {
        drawSqz(ctx, calc.sqz, this.candles, i0, i1, px, py, rightEdge, w, h, prec, compact);
      }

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

      /* --- candle-close countdown right under the last-price axis tag --- */
      const lastC = this.candles[this.candles.length - 1];
      const yP = lastC ? py(lastC.close) : null;
      if (yP !== null && yP > -20 && yP < h + 20) {
        const tfMeta = ZT.TFS.filter(function (t) { return t.id === self.tf; })[0];
        const sec = tfMeta ? tfMeta.sec : 0;
        if (sec) {
          const nowS = Date.now() / 1000;
          const left = Math.ceil((Math.floor(nowS / sec) + 1) * sec - nowS);
          const txt = U.fmtCountShort(left);
          const x0 = rightEdge + 1;
          const bw = w - x0 - 0.5;
          if (bw > 18) {
            const up = lastC.close >= lastC.open;
            const y0 = Math.round(yP) + 11;
            ctx.fillStyle = up ? '#26a69a' : '#ef5350';
            ctx.fillRect(x0, y0, bw, 13);
            ctx.fillStyle = '#ffffff';
            /* shrink the font so hh:mm:ss fits even on a narrow axis */
            let fsz = bw < 50 ? 8 : 9;
            let font = '700 ' + fsz + 'px ui-monospace,Menlo,monospace';
            ctx.font = font;
            while (fsz > 6 && ctx.measureText(txt).width > bw - 3) {
              fsz -= 0.5;
              font = '700 ' + fsz + 'px ui-monospace,Menlo,monospace';
              ctx.font = font;
            }
            ctx.textAlign = 'center';
            ctx.fillText(txt, x0 + bw / 2, y0 + 9.6);
            ctx.textAlign = 'left';
          }
        }
      }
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
        a.download = 'chartflow-' + this.sym + '-' + this.tf + '.png';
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
