/* ============================================================
   ChartFlow — signal.js
   신호 프리셋 (기본 B: 방향 1W + 진입 1D) · 리스크 % 포지션 사이징
   신호 마감 확정 평가 · 수동 매매용 신호 알림 (중복 방지·조용한 시간)
   ※ 서버 없음 — 모든 계산·감시는 이 브라우저 안에서 돈다.
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;
  const U = ZT.util;

  /* 신호 프리셋 — 방향(상위 시간봉)과 진입(신호 시간봉)의 조합 */
  const PRESETS = {
    B: { key: 'B', short: 'B · 1W→1D', name: 'B — 1W 방향 + 1D 진입', dirTF: '1W', entryTF: '1D', desc: '기본 · 1W 방향 배지 + 1D BEST', warn: '' },
    A: { key: 'A', short: 'A · 1D→4H', name: 'A — 1D 방향 + 4H 진입', dirTF: '1D', entryTF: '4h', desc: '1D 방향 배지 + 4H BEST', warn: '⚠ 경고: 최근 2년 검증에서 손실 (BTC −20.33% · ETH −42.23%) — 선택 옵션' },
    '4h15m': { key: '4h15m', short: '4H→15m', name: '기존 — 4H 방향 + 15m 진입', dirTF: '4h', entryTF: '15m', desc: '신호차트 가이드 ①~③ 그대로', warn: '⚠ 경고: 별도 검증 없는 기존/선택 옵션 — 참고용' },
    '4h1h': { key: '4h1h', short: '4H→1H', name: '4H 방향 + 1H 진입', dirTF: '4h', entryTF: '1h', desc: '1H 자리에서 BEST', warn: '⚠ 경고: 별도 검증 없는 선택 옵션 — 참고용' }
  };
  const PRESET_ORDER = ['B', 'A', '4h15m', '4h1h'];
  const FAVS = ['BTC', 'ETH', 'XAUT'];
  const KINDS = ['BEST', 'MAIN', 'SUB'];
  const WATCHABLE = ['BTC', 'ETH', 'XAUT', 'SOL', 'XRP', 'DOGE', 'BNB', 'SUI', 'ADA', 'AVAX', 'LINK', 'TON'];

  function num(v, d) { const n = typeof v === 'number' ? v : parseFloat(v); return isFinite(n) ? n : d; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  const SIG_VER = 24;   /* v2.4.0: 양방향(롱·숏) 기본 ON · BTC+ETH 50/50 슬리브 · 슬리브당 리스크 1.5% · 원본 강도 필터 기본 OFF */

  function defaultSettings() {
    return {
      preset: 'B', blockMixed: false, sigVer: SIG_VER,
      origStrength: false,        /* v2.4.0 원본 재현용 BEST 강도 필터 — 선택 토글 · 기본 OFF */
      bothSides: true,            /* v2.4.0 양방향(롱·숏) — 기본 ON, OFF는 롱 전용 */
      sleeveMode: '5050',         /* v2.4.0 기본: BTC + ETH 절반씩(50/50) 동시 운용 · 'single' = 단일 종목 100% */
      capital: 1000, riskPct: 1.5,   /* 슬리브당 리스크 1.5% → 50/50에서 전체 자본 대비 최대 0.75% */
      alertOn: true,
      watch: ['BTC', 'ETH'],      /* 기본 감시 BTC·ETH (XAUT는 선택 유지) */
      kinds: { BEST: true, MAIN: false, SUB: false },
      channels: { sound: true, vibrate: true, notif: true, telegram: true },
      quietOn: false, quietFrom: '23:00', quietTo: '07:00',
      fontSize: 'md', thinLabels: true, recentOnly: false
    };
  }

  let cacheSet = null;
  const changeCbs = [];
  function sanitize(s) {
    const d = defaultSettings();
    const out = Object.assign(d, s && typeof s === 'object' ? s : {});
    out.kinds = Object.assign({ BEST: true, MAIN: false, SUB: false }, out.kinds || {});
    out.channels = Object.assign({ sound: true, vibrate: true, notif: true, telegram: true }, out.channels || {});
    KINDS.forEach(function (k) { out.kinds[k] = !!out.kinds[k]; });
    Object.keys(out.channels).forEach(function (k) { out.channels[k] = !!out.channels[k]; });
    if (!PRESETS[out.preset]) out.preset = 'B';
    if (!Array.isArray(out.watch) || !out.watch.length) out.watch = d.watch.slice();
    out.watch = out.watch.filter(function (s, i, a) { return !!ZT.SYMBOLS[s] && a.indexOf(s) === i; });
    if (!out.watch.length) out.watch = d.watch.slice();
    out.capital = Math.max(0, num(out.capital, 1000));
    out.riskPct = clamp(num(out.riskPct, 1.5), 0.05, 100);
    out.sleeveMode = out.sleeveMode === 'single' ? 'single' : '5050';
    out.bothSides = out.bothSides !== false;     /* 기본 ON — 롱·숏 양방향 */
    out.origStrength = out.origStrength === true; /* 기본 OFF — 선택 토글 */
    if (['sm', 'md', 'lg'].indexOf(out.fontSize) < 0) out.fontSize = 'md';
    out.blockMixed = out.blockMixed === true;   /* 기본 OFF — 선택 토글로만 제공 */
    out.sigVer = SIG_VER;
    out.alertOn = out.alertOn !== false;
    out.thinLabels = out.thinLabels !== false;
    out.recentOnly = !!out.recentOnly;
    out.quietOn = !!out.quietOn;
    if (!/^\d{1,2}:\d{2}$/.test(out.quietFrom || '')) out.quietFrom = '23:00';
    if (!/^\d{1,2}:\d{2}$/.test(out.quietTo || '')) out.quietTo = '07:00';
    return out;
  }

  function settings() {
    if (!cacheSet) {
      const raw = ZT.store.get('sigset', null);
      if (raw && typeof raw === 'object' && !(raw.sigVer >= SIG_VER)) {
        /* v2.2.0 사용자: 기본값 때문에 저장된 chopBlock(blockMixed)=true를 1회 false로 전환 */
        if (!(raw.sigVer >= 23)) raw.blockMixed = false;
        /* v2.3.0 → v2.4.0 (1회): 기존 기본 리스크 1.0% → 1.5%, 50/50 슬리브 · 양방향 ON · 원본 강도 필터 OFF */
        if (!(raw.sigVer >= 24)) {
          if (raw.riskPct === undefined || raw.riskPct === null || Math.abs(num(raw.riskPct, 1) - 1) < 1e-9) raw.riskPct = 1.5;
          if (raw.sleeveMode !== 'single' && raw.sleeveMode !== '5050') raw.sleeveMode = '5050';
          if (raw.bothSides === undefined || raw.bothSides === null) raw.bothSides = true;
          if (raw.origStrength === undefined || raw.origStrength === null) raw.origStrength = false;
          /* v2.3.0 기본 감시 목록(BTC·ETH·XAUT)이면 v2.4.0 기본 BTC·ETH로 — XAUT는 선택 유지 */
          if (Array.isArray(raw.watch) && raw.watch.length === 3 && raw.watch.indexOf('BTC') >= 0 &&
              raw.watch.indexOf('ETH') >= 0 && raw.watch.indexOf('XAUT') >= 0) {
            raw.watch = ['BTC', 'ETH'];
          }
        }
        raw.sigVer = SIG_VER;
        cacheSet = sanitize(raw);
        ZT.store.set('sigset', cacheSet);
      } else {
        cacheSet = sanitize(raw);
      }
    }
    return cacheSet;
  }

  function emitChange() {
    applyDisplay();
    refreshFromCache();
    changeCbs.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } });
  }

  function save(patch) {
    const s = settings();
    const prevPreset = s.preset;
    if (patch) {
      Object.keys(patch).forEach(function (k) {
        if (k === 'kinds' || k === 'channels') Object.assign(s[k], patch[k] || {});
        else s[k] = patch[k];
      });
    }
    cacheSet = sanitize(s);
    ZT.store.set('sigset', cacheSet);
    if (cacheSet.preset !== prevPreset) {
      /* 다른 프리셋은 다른 시간봉 캔들이 필요 — 캐시 비움 (베이스라인은 프리셋별로 따로 저장) */
      Object.keys(evalCache).forEach(function (k) { delete evalCache[k]; });
    }
    emitChange();
    return cacheSet;
  }

  function resetSettings() {
    cacheSet = sanitize(defaultSettings());
    ZT.store.set('sigset', cacheSet);
    Object.keys(evalCache).forEach(function (k) { delete evalCache[k]; });
    emitChange();
    return cacheSet;
  }

  function preset(key) { return PRESETS[key || settings().preset] || PRESETS.B; }
  function fontScale() { const f = settings().fontSize; return f === 'sm' ? 0.9 : f === 'lg' ? 1.18 : 1; }

  function applyDisplay() {
    try {
      const st = settings();
      document.documentElement.dataset.font = st.fontSize || 'md';
      document.documentElement.style.setProperty('--fmult', String(fontScale()));
    } catch (e) { /* pre-DOM */ }
  }

  /* ==================================================================
     리스크 % 포지션 사이징 — 손절 거리로 수량을 정한다 (v2.4.0 슬리브)
     기본: BTC + ETH 절반씩(50/50) 동시 운용 · 슬리브당 리스크 1.5%
       · 50/50 : 슬리브 자본 = 전체 자본 × 0.5 · 손실 한도 = 슬리브 자본 × 리스크%
                 → 전체 자본 대비 최대 0.75% (합의 규칙 2% 이내)
       · 단일 종목 100% : 슬리브 자본 = 전체 자본 × 1.0 · 손실 한도 = 전체 자본 × 리스크%
       · 수량 = 손실 한도 ÷ |진입가 − ATR(14)×2 손절가|  · 부분 익절 없음
     ================================================================== */
  function sleeveFactor(mode) { return mode === 'single' ? 1 : 0.5; }
  function size(entry, stop, capital, riskPct, mode) {
    const st = settings();
    const cap = capital === undefined || capital === null ? st.capital : num(capital, st.capital);
    const rp = riskPct === undefined || riskPct === null ? st.riskPct : num(riskPct, st.riskPct);
    const md = (mode === 'single' || mode === '5050') ? mode : (st.sleeveMode === 'single' ? 'single' : '5050');
    const e = num(entry, NaN), s = num(stop, NaN);
    if (!(isFinite(e) && isFinite(s) && e > 0 && s > 0 && cap > 0 && rp > 0)) return null;
    const dist = Math.abs(e - s);
    if (!(dist > 0)) return null;
    const factor = sleeveFactor(md);
    const sleeveCap = cap * factor;
    const lossLimit = sleeveCap * rp / 100;
    const totalRiskPct = rp * factor;          /* 전체 자본 대비 리스크 % (50/50 · 1.5% → 0.75%) */
    const qty = lossLimit / dist;
    const notional = qty * e;
    return {
      qty: qty, notional: notional, lossLimit: lossLimit, dist: dist,
      distPct: dist / e * 100, leverage: notional / sleeveCap,
      capital: cap, riskPct: rp, sleeveMode: md, sleeveCount: md === 'single' ? 1 : 2,
      sleeveFactor: factor, sleeveCapital: sleeveCap, totalRiskPct: totalRiskPct
    };
  }

  function pctNum(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return String(Math.round(Number(v) * 100) / 100) + '%';
  }

  function fmtQty(q) {
    if (q === null || q === undefined || !isFinite(q)) return '—';
    let s;
    if (q >= 1000) s = q.toFixed(2);
    else if (q >= 1) s = q.toFixed(4);
    else if (q >= 0.000001) s = q.toFixed(6);
    else s = q.toPrecision(3);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }
  function money(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /* ==================================================================
     신호 평가 — 봉 마감 확정 기준 (마지막 닫힌 봉에서만 신호를 판정)
     entryRows: 진입 시간봉 원본 캔들 (미마감 봉 포함 가능)
     dirRows  : 방향 시간봉 원본 캔들
     ================================================================== */
  function normalizeEntry(rows, tf, nowSec) {
    const bar = (ZT.TF_SEC && ZT.TF_SEC[tf]) || 86400;
    const sorted = [];
    for (let i = 0; i < rows.length; i++) {
      const c = rows[i];
      if (!c || !isFinite(c.time) || !isFinite(c.close) || !isFinite(c.open)) continue;
      sorted.push(c);
    }
    sorted.sort(function (a, b) { return a.time - b.time; });
    const closed = sorted.filter(function (c) { return c.time + bar <= nowSec; });
    if (closed.length < 32) return null;
    const lastClosed = closed[closed.length - 1];
    let forming = null;
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].time + bar > nowSec && sorted[i].time > lastClosed.time) { forming = sorted[i]; break; }
    }
    if (!forming) {
      forming = {
        time: lastClosed.time + bar, open: lastClosed.close, high: lastClosed.close,
        low: lastClosed.close, close: lastClosed.close, volume: 0, synthetic: true
      };
    }
    return closed.concat([forming]);
  }

  function planFor(sig, aio, arr, dirRes, st, pre) {
    if (!sig) return null;
    const n = arr.length;
    const sideDir = sig.side === 'buy' ? 1 : -1;
    /* 상위 방향 일치: 방향이 반대면 차단. 혼조 금지 토글 ON일 때만 혼조(최근 3봉 모두 같은 방향 아님)도 차단 */
    let aligned = false, why = '';
    if (!dirRes) { aligned = false; why = 'nodir'; }
    else if (!dirRes.dir) { aligned = false; why = 'flat'; }
    else if (dirRes.dir !== sideDir) { aligned = false; why = 'opposite'; }
    else if (st.blockMixed && dirRes.mixed) { aligned = false; why = 'mixed'; }
    else { aligned = true; why = dirRes.mixed ? 'mixed-ok' : 'aligned'; }

    /* 진입 기준가 = 신호 봉 다음 봉의 시가 (그 봉이 시작한 가격) */
    const nextBar = arr[sig.i + 1];
    const entry = nextBar && isFinite(nextBar.open) ? nextBar.open : (arr[n - 1] ? arr[n - 1].close : null);

    /* 초기 손절 = 진입 기준가 ∓ 진입 시간봉 ATR(14) × 2 (신호 마감 시점 ATR) — 검증 기준과 통일 */
    const atrSeries = aio && aio.atr;
    const atrSig = (atrSeries && isFinite(atrSeries[sig.i])) ? atrSeries[sig.i] : null;
    let stop = null;
    if (atrSig !== null && entry !== null && isFinite(entry)) {
      stop = sig.side === 'buy' ? entry - atrSig * 2 : entry + atrSig * 2;
    }
    if (!isFinite(stop)) stop = null;

    /* 정리 기준가 = 진입봉 중앙선(돈치안 mid[i]). 종가가 중앙선 반대편에서 마감하면 정리(트레일링선 이탈과 먼저 닿는 쪽) */
    const mids = aio && aio.donchian ? aio.donchian.mid : null;
    const mid = mids ? mids[sig.i] : null;
    const exit = (mid !== null && mid !== undefined && isFinite(mid)) ? mid : null;

    const sz = (entry !== null && stop !== null) ? size(entry, stop, st.capital, st.riskPct, st.sleeveMode) : null;
    return {
      sig: sig, kind: sig.kind, side: sig.side, fresh: sig.i === aio.closedEnd,
      aligned: aligned, why: why, entry: entry, stop: stop, stopBasis: 'ATR(14)×2', atr: atrSig,
      exit: exit, sizing: sz,
      dirTF: pre.dirTF, entryTF: pre.entryTF,
      sleeveMode: st.sleeveMode, bothSides: st.bothSides !== false
    };
  }

  function evalFromParts(p) {
    const st = (p.settings && sanitize(p.settings)) || settings();
    const pre = preset(p.presetKey || st.preset);
    const arr = p.arr, aio = p.aio;
    const out = {
      sym: p.sym, preset: pre.key, dirTF: pre.dirTF, entryTF: pre.entryTF,
      dir: p.dir || null, dirEntry: p.dirEntry || null,
      source: p.source || null,
      at: p.now || Date.now(), price: p.price, chg: p.chg,
      closedEnd: aio.closedEnd, plans: {}, primary: null, primaryKind: null, lastSig: null,
      fresh: false, status: 'WAIT',
      /* v2.4.0 확정 기본값을 평가 결과에 노출 (카드·알림·테스트용) */
      bothSides: st.bothSides !== false, origStrength: !!st.origStrength,
      strengthApplied: !!(st.origStrength && pre.entryTF === '1D'), sleeveMode: st.sleeveMode
    };
    const enabled = KINDS.filter(function (k) { return st.kinds[k]; });
    const kindsToUse = enabled.length ? enabled : ['BEST'];
    let latest = null;
    kindsToUse.forEach(function (k) {
      let last = null;
      for (let i = aio.signals.length - 1; i >= 0; i--) {
        if (aio.signals[i].kind === k) { last = aio.signals[i]; break; }
      }
      if (!last) return;
      const plan = planFor(last, aio, arr, out.dir, st, pre);
      out.plans[k] = plan;
      if (!latest || last.i > latest.plan.sig.i || (last.i === latest.plan.sig.i && last.time > latest.plan.sig.time)) {
        latest = { kind: k, plan: plan };
      }
    });
    if (latest) {
      out.primary = latest.plan;
      out.primaryKind = latest.kind;
      out.lastSig = latest.plan.sig;
      out.fresh = !!latest.plan.fresh;
      if (out.fresh) {
        if (!out.dir) out.status = 'WAIT';
        else if (out.dir.mixed && st.blockMixed) out.status = 'MIXED';
        else if (out.dir.dir === 0 && st.blockMixed) out.status = 'MIXED';
        else if (!latest.plan.aligned) out.status = 'OPPOSITE';
        else out.status = 'ENTER';
      }
    }
    return out;
  }

  function evalFromCandles(entryRows, dirRows, opt) {
    const o = opt || {};
    const st = (o.settings && sanitize(o.settings)) || settings();
    const pre = preset(o.presetKey || st.preset);
    const nowSec = o.nowSec === undefined ? Math.floor(Date.now() / 1000) : o.nowSec;
    if (!Array.isArray(entryRows) || !entryRows.length) return null;
    const arr = normalizeEntry(entryRows, pre.entryTF, nowSec);
    if (!arr) return null;
    const params = Object.assign({ period: 20, atr: 14, mult: 2.5, swing: 5 }, o.aio || {}, {
      ch: 1, bg: 1, trail: 1, best: 1, main: 1, sub: 1, piv: 1, smc: 1, ob: 1, vp: 0,
      blockMixed: !!st.blockMixed, bestGap: 6,
      /* 원본 강도 필터는 1D 진입봉에만 적용 — 다른 시간봉은 N봉 환산 없이 비활성 */
      origStrength: !!(st.origStrength && pre.entryTF === '1D'),
      longOnly: st.bothSides === false
    });
    const period = Math.max(2, Math.round(params.period || 20));
    /* 진입봉별 상위 방향 시퀀스 — 진입봉 마감 시각까지 닫힌 상위 봉만 사용(혼조 = 최근 3봉 모두 같은 방향 아님) */
    let seq = null;
    if (Array.isArray(dirRows) && dirRows.length) {
      try {
        seq = ZT.Ind.dirSeq(arr, dirRows, { tf: pre.dirTF, entryTF: pre.entryTF, period: period });
      } catch (e) { seq = null; }
    }
    if (seq && seq.ready) { params.dirSeq = seq.dir; params.dirMixedSeq = seq.mixed; }
    const aio = ZT.Ind.allInOne(arr, params);
    const dirRes = (Array.isArray(dirRows) && dirRows.length)
      ? ZT.Ind.dirHigh(dirRows, { tf: pre.dirTF, period: period, nowSec: nowSec }) : null;
    const dirEntry = ZT.Ind.dirHigh(arr, { tf: pre.entryTF, period: period, nowSec: nowSec });
    const lastC = arr[arr.length - 1];
    return evalFromParts({
      sym: o.sym, arr: arr, aio: aio, dir: dirRes, dirEntry: dirEntry,
      presetKey: pre.key, settings: st, now: o.now || Date.now(),
      price: o.price !== undefined ? o.price : lastC.close, chg: o.chg,
      source: o.source || null
    });
  }

  /* ---------- 평가 캐시 + 데이터 로딩 (차트 데이터 경로 재사용) ---------- */
  const EVAL_TTL = 15000;
  const evalCache = {};   // sym|preset|source -> { sym, presetKey, res, at, entryRows, dirRows, src, loading, cbs }
  let updateCb = null;
  let recalcStamp = 0;

  function emitUpdate() { if (updateCb) { try { updateCb(); } catch (e) { /* ignore */ } } }
  function sourceMode() { return (ZT.Feed && ZT.Feed.sourceMode) ? ZT.Feed.sourceMode() : 'auto'; }
  function cacheKey(sym) { return sym + '|' + settings().preset + '|' + sourceMode(); }

  function fetch(sym, cb, opt) {
    const st = settings();
    const key = cacheKey(sym);
    const c = evalCache[key];
    if (c && c.res && Date.now() - c.at < EVAL_TTL && !c.loading && !(opt && opt.force)) return c.res;
    if (c && c.loading) { if (cb) c.cbs.push(cb); return c.res || null; }
    const entry = c || { sym: sym, presetKey: st.preset, res: null, at: 0, entryRows: null, dirRows: null, src: null };
    entry.loading = true;
    entry.cbs = cb ? [cb] : [];
    entry.presetKey = st.preset;
    evalCache[key] = entry;
    const pre = preset(st.preset);
    const recalcAt = (opt && opt.recalc) ? (recalcStamp || Date.now()) : null;
    const finish = function () {
      let res = null;
      try {
        if (entry.entryRows && entry.entryRows.length) {
          res = evalFromCandles(entry.entryRows, entry.dirRows, {
            sym: sym, presetKey: pre.key, settings: settings(), source: entry.src
          });
        }
      } catch (e) { res = null; }
      if (res) {
        const t = ZT.Feed.tickers[sym];
        if (t) { if (isFinite(t.last)) res.price = t.last; if (isFinite(t.chg)) res.chg = t.chg; }
        if (res.source) { res.source.calcedAt = Date.now(); res.source.recalcAt = recalcAt; }
        entry.res = res;
      }
      entry.at = Date.now();
      entry.loading = false;
      const cbs = entry.cbs || []; entry.cbs = [];
      cbs.forEach(function (f) { setTimeout(function () { try { f(entry.res); } catch (e) { /* ignore */ } }, 0); });
      emitUpdate();
    };
    /* 같은 소스에서 진입봉·방향봉을 한 쌍으로 받는다 — OKX·바이낸스 데이터를 섞지 않는다 */
    ZT.Feed.loadPair(sym, pre.entryTF, pre.dirTF, 300, 200).then(function (pack) {
      entry.entryRows = pack.entryRows;
      entry.dirRows = pack.dirRows;
      entry.src = { key: pack.sourceKey, label: pack.sourceLabel, mode: pack.mode, fetchedAt: pack.at, asOf: pack.asOf, stale: false };
      finish();
    }).catch(function (err) {
      /* 조회 실패: 이전 캐시와 기준 시각을 그대로 표시한다(다른 거래소로 몰래 섞지 않음) */
      if (entry.entryRows && entry.entryRows.length) {
        entry.src = Object.assign({}, entry.src || {}, { stale: true, error: String((err && err.message) || err) });
        finish();
      } else {
        entry.loading = false;
        entry.at = Date.now();
        entry.cbs = [];
        emitUpdate();
      }
    });
    return entry.res || null;
  }

  function refreshFromCache() {
    const st = settings();
    Object.keys(evalCache).forEach(function (k) {
      const c = evalCache[k];
      if (!c) return;
      if (c.presetKey !== st.preset) { delete evalCache[k]; return; }
      if (!c.entryRows) return;
      try {
        const res = evalFromCandles(c.entryRows, c.dirRows, {
          sym: c.sym, presetKey: st.preset, settings: st, source: c.src
        });
        if (res) {
          const t = ZT.Feed.tickers[c.sym];
          if (t) { if (isFinite(t.last)) res.price = t.last; if (isFinite(t.chg)) res.chg = t.chg; }
          if (res.source) {
            res.source.calcedAt = Date.now();
            res.source.recalcAt = (c.res && c.res.source && c.res.source.recalcAt) || null;
          }
          c.res = res; c.at = Date.now();
        }
      } catch (e) { /* ignore */ }
    });
  }

  /* 데이터 소스 변경 등으로 캐시를 비우고 감시 종목 전체를 다시 계산한다.
     같은 소스 캐시의 행(entryRows/dirRows)은 남겨 둔다 — 조회 실패 시 '이전 캐시 + 기준 시각'으로 표시하기 위해서. */
  function recalc() {
    recalcStamp = Date.now();
    Object.keys(evalCache).forEach(function (k) {
      const c = evalCache[k];
      if (c) { c.res = null; c.at = 0; }
    });
    const syms = settings().watch.slice();
    const cur = (ZT.App && ZT.App.pane) ? ZT.App.pane() : null;
    if (cur && cur.sym && syms.indexOf(cur.sym) < 0) syms.push(cur.sym);
    syms.forEach(function (s) { fetch(s, function () { emitUpdate(); }, { force: true, recalc: true }); });
  }

  function peek(sym) {
    const c = evalCache[cacheKey(sym)];
    return c ? c.res : null;
  }

  /* ==================================================================
     신호 알림 — 봉 마감 확정 + 방향 일치일 때만, 봉당 1회
     state.base : sym|preset|kind → 마지막으로 본 신호 봉 시각 (첫 목격은 기준선만 기록)
     state.fired: sym|entryTF|kind|side|sigTime → 발송 시각 (봉당 1회 중복 방지)
     ================================================================== */
  let stateMem = null;
  function getState() {
    if (!stateMem) {
      const s = ZT.store.get('sigstate', null);
      stateMem = (s && typeof s === 'object') ? { base: s.base || {}, fired: s.fired || {} } : { base: {}, fired: {} };
    }
    return stateMem;
  }
  function saveState(s) {
    const now = Date.now();
    const fired = {};
    Object.keys((s && s.fired) || {}).forEach(function (k) {
      if (now - s.fired[k] < 60 * 86400000) fired[k] = s.fired[k];
    });
    stateMem = { base: (s && s.base) || {}, fired: fired };
    ZT.store.set('sigstate', stateMem);
  }

  /* 알림 중복 방지 키 — symbol + 전략(B/A 등) + 신호봉 마감시각 + 방향 (봉당 1회, 신호 종류 무관) */
  function alertDedupeKey(r, sig) {
    const barSec = (ZT.TF_SEC && ZT.TF_SEC[r.entryTF]) || 86400;
    const closeTime = (sig.time || 0) + barSec;
    return r.sym + '|' + (r.preset || '') + '|' + closeTime + '|' + sig.side;
  }

  function decideAlerts(results, state, opt) {
    const st = ((opt && opt.settings) || settings());
    const base = Object.assign({}, (state && state.base) || {});
    const fired = Object.assign({}, (state && state.fired) || {});
    const alerts = [];
    (results || []).forEach(function (r) {
      if (!r || !r.plans) return;
      KINDS.forEach(function (kind) {
        if (!st.kinds[kind]) return;
        const bk = r.sym + '|' + r.preset + '|' + kind;
        const plan = r.plans[kind];
        if (!plan || !plan.sig) { if (base[bk] === undefined) base[bk] = 0; return; }
        const sig = plan.sig;
        const prev = base[bk];
        if (prev === undefined || prev === null) { base[bk] = sig.time; return; }  // 첫 목격 = 기준선만
        if (!(sig.time > prev)) return;
        base[bk] = sig.time;
        if (!plan.fresh) return;      // 방금 닫힌 봉의 확정 신호가 아니면 알리지 않음
        if (!plan.aligned) return;    // 방향 불일치·혼조 금지
        const fk = alertDedupeKey(r, sig);
        if (fired[fk]) return;        // 봉당 1회 (같은 봉·같은 방향은 신호 종류가 달라도 한 번)
        fired[fk] = Date.now();
        alerts.push(buildAlert(r, kind, plan, st, opt && opt.now));
      });
    });
    return { alerts: alerts, state: { base: base, fired: fired } };
  }

  /* 주문 한 줄 요약 — 방향(롱/숏) · 진입가 · 손절가(ATR×2) · 정리 · 수량 · 슬리브/전체 리스크%를 한 번에 */
  function orderLine(r, kind, plan, opt) {
    const o = opt || {};
    const sig = plan.sig || {};
    const side = plan.side || sig.side || 'buy';
    const buy = side === 'buy';
    const prec = ZT.precisionFor ? ZT.precisionFor(plan.entry || r.price || 1) : 2;
    const fp = function (v) {
      return v === null || v === undefined || !isFinite(v) ? '—' : U.fmtPrice(v, prec);
    };
    const dirTxt = r.dir ? ((r.dir.dir === 1 ? '매수 쪽' : '매도 쪽') + (r.dir.mixed ? '(혼조)' : '')) : '—';
    const arrow = r.dir ? (r.dir.dir === 1 ? '↑' : '↓') : '';
    const sz = plan.sizing;
    const exitTxt = plan.exit === null || plan.exit === undefined ? '—' : (buy ? '< ' : '> ') + fp(plan.exit);
    return (r.sym || '') + ' ' + (r.entryTF || '') + ' ' + (kind || '') + ' ' + (buy ? '롱(BUY)' : '숏(SELL)') + (o.test ? '·테스트' : '') +
      ' · ' + (r.dirTF || '') + arrow + ' ' + dirTxt +
      ' · 진입 ' + fp(plan.entry) + ' · 손절 ' + fp(plan.stop) + '(ATR14×2) · 정리 ' + exitTxt + '(중앙선)' +
      ' · 수량 ' + (sz ? fmtQty(sz.qty) : '—') +
      (sz ? ' (슬리브 ' + pctNum(sz.riskPct) + ' / 전체 ' + pctNum(sz.totalRiskPct) + ' · 손실 ' + money(sz.lossLimit) + ')' : '');
  }

  function buildAlert(r, kind, plan, st, now) {
    const sig = plan.sig;
    const buy = sig.side === 'buy';
    const line = orderLine(r, kind, plan, {});
    const at = Date.now();
    const barSec = (ZT.TF_SEC && ZT.TF_SEC[r.entryTF]) || 86400;
    return {
      id: 's' + at.toString(36) + Math.random().toString(36).slice(2, 5),
      at: at, sym: r.sym, preset: r.preset, dirTF: r.dirTF, entryTF: r.entryTF,
      kind: kind, side: sig.side, sideLabel: buy ? '롱' : '숏', sigTime: sig.time, barTime: sig.time,
      sigCloseTime: sig.time + barSec, dedupeKey: alertDedupeKey(r, sig),
      dir: r.dir ? { dir: r.dir.dir, mixed: r.dir.mixed } : null,
      entry: plan.entry, stop: plan.stop, stopBasis: plan.stopBasis || 'ATR(14)×2', atr: plan.atr, exit: plan.exit,
      qty: plan.sizing ? plan.sizing.qty : null,
      notional: plan.sizing ? plan.sizing.notional : null,
      lossLimit: plan.sizing ? plan.sizing.lossLimit : null,
      capital: plan.sizing ? plan.sizing.capital : null,
      riskPct: plan.sizing ? plan.sizing.riskPct : null,
      sleeveMode: plan.sizing ? plan.sizing.sleeveMode : (st && st.sleeveMode),
      sleeveCapital: plan.sizing ? plan.sizing.sleeveCapital : null,
      totalRiskPct: plan.sizing ? plan.sizing.totalRiskPct : null,
      line: line,
      text: 'ChartFlow 신호 · ' + r.entryTF + ' 봉 마감 확정\n' + line + '\n' + U.fmtClock(new Date(at)) + ' (참고용 · 직접 매매)'
    };
  }

  /* ---------- 알림 채널 ---------- */
  function history() {
    const h = ZT.store.get('sighist', []);
    return Array.isArray(h) ? h : [];
  }
  function saveHistory(h) {
    ZT.store.set('sighist', (h || []).slice(0, 60));
  }

  function inQuiet(st, d) {
    if (!st.quietOn) return false;
    const toMin = function (s) {
      const m = /^(\d{1,2}):(\d{2})$/.exec(s || '');
      return m ? (+m[1]) * 60 + (+m[2]) : null;
    };
    const a = toMin(st.quietFrom), b = toMin(st.quietTo);
    if (a === null || b === null) return false;
    const dd = d || new Date();
    const now = dd.getHours() * 60 + dd.getMinutes();
    return a <= b ? (now >= a && now < b) : (now >= a || now < b);
  }

  function signalSound(side) {
    if (side === 'buy') {
      U.beep(660, 0.14, 0.06);
      setTimeout(function () { U.beep(880, 0.16, 0.06); }, 150);
      setTimeout(function () { U.beep(1175, 0.26, 0.06); }, 310);
    } else {
      U.beep(1175, 0.14, 0.06);
      setTimeout(function () { U.beep(880, 0.16, 0.06); }, 150);
      setTimeout(function () { U.beep(587, 0.28, 0.06); }, 310);
    }
  }

  let notifyFn = null;
  function setNotifier(fn) { notifyFn = fn; }

  function fire(rec, opt) {
    const st = settings();
    const quiet = inQuiet(st, new Date(rec.at || Date.now()));
    const ch = st.channels || {};
    const did = { sound: false, vibrate: false, notif: false, telegram: false, quiet: quiet };
    rec.quiet = quiet;
    rec.fired = did;
    const h = history();
    h.unshift(rec);
    saveHistory(h.slice(0, 60));
    if (!quiet) {
      if (ch.sound) { try { signalSound(rec.side); did.sound = true; } catch (e) { /* audio blocked */ } }
      if (ch.vibrate && typeof navigator !== 'undefined' && navigator.vibrate) {
        try { navigator.vibrate(rec.side === 'buy' ? [120, 60, 120] : [220, 80, 220]); did.vibrate = true; } catch (e) { /* ignore */ }
      }
      if (ch.notif && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification('ChartFlow 신호 · ' + rec.sym + ' ' + rec.entryTF + ' ' + rec.kind + ' ' + (rec.side === 'buy' ? 'BUY' : 'SELL'), {
            body: rec.line, tag: 'cf-sig-' + (rec.dedupeKey || (rec.sym + '-' + rec.preset + '-' + rec.sigTime + '-' + rec.side)).replace(/\|/g, '-')
          });
          did.notif = true;
        } catch (e) { /* ignore */ }
      }
      if (ch.telegram && ZT.UI && ZT.UI.telegramSend) {
        try { ZT.UI.telegramSend('📡 ' + rec.text); did.telegram = true; } catch (e) { /* ignore */ }
      }
    }
    if (notifyFn) { try { notifyFn(rec, opt || {}); } catch (e) { /* ignore */ } }
    return rec;
  }

  function check() {
    const st = settings();
    if (!st.alertOn) return;
    const syms = st.watch.slice();
    syms.forEach(function (sym) {
      fetch(sym, function (res) {
        const st2 = settings();
        if (!st2.alertOn) return;
        const r = peek(sym) || res;
        if (!r) return;
        const state = getState();
        const out = decideAlerts([r], state, { settings: st2 });
        saveState(out.state);
        if (out.alerts.length) out.alerts.forEach(function (a) { fire(a); });
      });
    });
  }

  function demoAlert(sym) {
    const st = settings();
    const pre = preset();
    const t = ZT.Feed.tickers[sym] || {};
    const entry = isFinite(t.last) && t.last > 0 ? t.last : 100;
    const atr = entry * 0.025;             /* ATR(14)×2 손절 거리 = 5% (테스트용 가정) */
    const stop = entry - 2 * atr;
    const exit = entry * 0.98;
    const sz = size(entry, stop, st.capital, st.riskPct, st.sleeveMode);
    const rLike = { sym: sym, dirTF: pre.dirTF, entryTF: pre.entryTF, dir: { dir: 1, mixed: false }, price: entry };
    const plan = { sig: { side: 'buy' }, side: 'buy', entry: entry, stop: stop, exit: exit, atr: atr, sizing: sz };
    const testLine = orderLine(rLike, 'BEST', plan, { test: true });
    return {
      id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      at: Date.now(), sym: sym, preset: pre.key, dirTF: pre.dirTF, entryTF: pre.entryTF,
      kind: 'BEST', side: 'buy', sideLabel: '롱', sigTime: Math.floor(Date.now() / 1000), barTime: Math.floor(Date.now() / 1000),
      dir: { dir: 1, mixed: false }, entry: entry, stop: stop, atr: atr, exit: exit, stopBasis: 'ATR(14)×2',
      qty: sz ? sz.qty : null, notional: sz ? sz.notional : null, lossLimit: sz ? sz.lossLimit : null,
      capital: sz ? sz.capital : null, riskPct: sz ? sz.riskPct : null,
      sleeveMode: sz ? sz.sleeveMode : st.sleeveMode, sleeveCapital: sz ? sz.sleeveCapital : null,
      totalRiskPct: sz ? sz.totalRiskPct : null,
      test: true, line: testLine, text: 'ChartFlow 신호 테스트\n' + testLine
    };
  }

  function testAlert() {
    const sym = (ZT.App && ZT.App.pane && ZT.App.pane().sym) || 'BTC';
    const r = peek(sym);
    let rec = null;
    if (r && r.primary) {
      try { rec = buildAlert(r, r.primaryKind || 'BEST', r.primary, settings()); } catch (e) { rec = null; }
    }
    if (!rec) rec = demoAlert(sym);
    rec.test = true;
    rec.at = Date.now();
    return fire(rec, { test: true });
  }

  /* ---------- 차트 표시 옵션 ---------- */
  function chartOpts() {
    const st = settings();
    return { thinLabels: st.thinLabels !== false, recentOnly: !!st.recentOnly, fontScale: fontScale() };
  }

  const Signal = {
    PRESETS: PRESETS, PRESET_ORDER: PRESET_ORDER, FAVS: FAVS, KINDS: KINDS, WATCHABLE: WATCHABLE,
    settings: settings, save: save, reset: resetSettings, resetSettings: resetSettings, defaults: defaultSettings,
    preset: preset, fontScale: fontScale, applyDisplay: applyDisplay,
    size: size, fmtQty: fmtQty, money: money, pctNum: pctNum, sleeveFactor: sleeveFactor, orderLine: orderLine,
    evalFromCandles: evalFromCandles, evalFromParts: evalFromParts, normalizeEntry: normalizeEntry,
    fetch: fetch, peek: peek, check: check, decideAlerts: decideAlerts, buildAlert: buildAlert,
    alertDedupeKey: alertDedupeKey, recalc: recalc,
    fire: fire, testAlert: testAlert,
    history: history, saveHistory: saveHistory, inQuiet: inQuiet,
    getState: getState, saveState: saveState,
    chartOpts: chartOpts,
    setNotifier: setNotifier, setUpdate: function (fn) { updateCb = fn; },
    onChange: function (fn) { if (typeof fn === 'function') changeCbs.push(fn); }
  };
  ZT.Signal = Signal;
  ZT.ChartOpts = chartOpts;
  applyDisplay();
})();
