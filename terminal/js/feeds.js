/* ============================================================
   ChartFlow — feeds.js
   public data: OKX · Gate.io (WS) · Upbit · FX
   everything runs in the browser, no backend.
   ============================================================ */
(function () {
  'use strict';
  const ZT = window.ZT;
  const U = ZT.util;

  /* ------------------------- helpers ------------------------- */
  function num(v) { const n = parseFloat(v); return isFinite(n) ? n : null; }

  const HTTP = {
    get: function (url, ms) {
      const ctrl = new AbortController();
      const timer = setTimeout(function () { ctrl.abort(); }, ms || 9000);
      return fetch(url, { signal: ctrl.signal, cache: 'no-store', mode: 'cors' })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then(function (j) { clearTimeout(timer); return j; },
          function (e) { clearTimeout(timer); throw e; });
    }
  };

  /* ------------------------- emitter ------------------------- */
  const listeners = {};
  function on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); }
  function emit(evt, a, b, c) {
    const l = listeners[evt];
    if (!l) return;
    for (let i = 0; i < l.length; i++) {
      try { l[i](a, b, c); } catch (e) { /* keep the feed alive */ }
    }
  }

  /* ------------------------- venue ids ------------------------- */
  function okxId(s) { return s + '-USDT-SWAP'; }
  function gateId(s) { return s + '_USDT'; }
  function bybitId(s) { return s + 'USDT'; }
  const GATE_TF = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1D': '1d', '1W': '7d' };
  const BYBIT_TF = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1D': 'D', '1W': 'W' };
  const BIN_TF = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1D': '1d', '1W': '1w' };
  const BIN_SPOT_TF = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1D': '1d', '1W': '1w' };
  const SRC_LABELS = {
    okx: 'OKX 선물', gate: 'Gate.io 선물', bybit: 'Bybit 선물',
    binance_fut: 'Binance 선물', binance_spot: 'Binance 현물 공개데이터'
  };
  const SRC_SHORT = { okx: 'OKX', gate: 'Gate.io', bybit: 'Bybit', binance_fut: 'Binance', binance_spot: 'Binance' };

  /* ------------------------- state ------------------------- */
  const Feed = {
    ready: false,
    venue: 'okx',
    available: {},          // sym -> true (tradable USDT perp on our venues)
    tickers: {},            // sym -> quote
    upbit: {},              // sym -> {price, chg, acc}
    upbitMarkets: {},
    fx: 0,
    fxInfo: '',
    live: false,            // websocket connected
    active: { sym: 'BTC', tf: '5m' },
    _venueFor: {},          // sym -> candle source that worked
    candleMeta: {}          // 'sym|tf' -> { key, label, short, at, count } — 실제 사용 중인 소스 배지용
  };

  /* ------------------------- tickers ------------------------- */
  const CATALOG = ZT.SYMBOLS;

  function buildFromOkx(rows) {
    const out = {};
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.instId || r.instId.slice(-10) !== '-USDT-SWAP') continue;
      const sym = r.instId.slice(0, -10);
      if (!CATALOG[sym]) continue;
      const last = num(r.last);
      const open = num(r.open24h);
      if (!last) continue;
      const turnover = num(r.volCcy24h) ? num(r.volCcy24h) * last : null;
      out[sym] = {
        sym: sym,
        last: last,
        chg: open ? ((last - open) / open) * 100 : 0,
        high: num(r.high24h), low: num(r.low24h),
        turnover: turnover,
        ts: num(r.ts) || Date.now()
      };
    }
    return out;
  }

  function buildFromGate(rows) {
    const out = {};
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.contract || r.contract.slice(-5) !== '_USDT') continue;
      const sym = r.contract.slice(0, -5);
      if (!CATALOG[sym]) continue;
      const last = num(r.last);
      if (!last) continue;
      out[sym] = {
        sym: sym,
        last: last,
        chg: num(r.change_percentage) || 0,
        high: num(r.high_24h), low: num(r.low_24h),
        turnover: num(r.volume_24h),
        funding: num(r.funding_rate),
        ts: Date.now()
      };
    }
    return out;
  }

  function mergeTickers(map) {
    Object.keys(map).forEach(function (sym) {
      const prev = Feed.tickers[sym] || {};
      Feed.tickers[sym] = Object.assign({}, prev, map[sym]);
      Feed.available[sym] = true;
    });
  }

  /* OKX USDT 스왑에 없는 종목(예: XAUT — Gate.io 선물에만 있음)은 Gate 티커를 따로 받아 합친다 */
  const GATE_ONLY = ['XAUT'];
  let gateOnlyAt = 0;
  function gateOnlyTickers(force) {
    if (!force && Date.now() - gateOnlyAt < 10000) return;
    gateOnlyAt = Date.now();
    GATE_ONLY.forEach(function (sym) {
      if (!CATALOG[sym]) return;
      HTTP.get('https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=' + gateId(sym), 8000)
        .then(function (rows) {
          if (!Array.isArray(rows) || !rows.length) return;
          mergeTickers(buildFromGate(rows));
          emit('snapshot', Feed.tickers);
        }).catch(function () { /* keep previous */ });
    });
  }

  let snapBusy = false;
  function snapshot() {
    if (snapBusy) return;
    snapBusy = true;
    HTTP.get('https://www.okx.com/api/v5/market/tickers?instType=SWAP', 10000)
      .then(function (j) {
        if (!j || j.code !== '0' || !j.data) throw new Error('okx');
        Feed.venue = 'okx';
        mergeTickers(buildFromOkx(j.data));
        gateOnlyTickers(false);
        emit('snapshot', Feed.tickers);
        snapBusy = false;
      })
      .catch(function () {
        return HTTP.get('https://api.gateio.ws/api/v4/futures/usdt/tickers', 10000)
          .then(function (rows) {
            Feed.venue = 'gate';
            mergeTickers(buildFromGate(rows));
            emit('snapshot', Feed.tickers);
          });
      })
      .then(function () { snapBusy = false; },
        function () { snapBusy = false; emit('status', false); });
  }

  /* ------------------------- fx + upbit ------------------------- */
  let fxTimer = null;
  function loadFx() {
    HTTP.get('https://open.er-api.com/v6/latest/USD', 9000)
      .then(function (j) {
        if (j && j.rates && j.rates.KRW) {
          Feed.fx = j.rates.KRW;
          Feed.fxInfo = 'er-api';
          emit('fx', Feed.fx);
        } else { throw new Error('fx'); }
      })
      .catch(function () {
        return HTTP.get('https://api.frankfurter.app/latest?from=USD&to=KRW', 9000)
          .then(function (j) {
            if (j && j.rates && j.rates.KRW) {
              Feed.fx = j.rates.KRW;
              Feed.fxInfo = 'ECB';
              emit('fx', Feed.fx);
            }
          });
      })
      .catch(function () { /* keep previous */ });
    clearTimeout(fxTimer);
    fxTimer = setTimeout(loadFx, 15 * 60 * 1000);
  }

  let upbitReady = false;
  const UPBIT_BACKOFF = [4000, 10000, 25000];
  function fetchUpbitMarkets(attempt) {
    return HTTP.get('https://api.upbit.com/v1/market/all', 9000)
      .then(function (rows) {
        const map = {};
        rows.forEach(function (r) {
          if (r.market.indexOf('KRW-') !== 0) return;
          const base = r.market.slice(4);
          map[base] = r.market;
        });
        Feed.upbitMarkets = map;
        upbitReady = true;
        return map;
      })
      .catch(function () {
        // Upbit 은 IP 단위로 호출을 제한해서 429 가 떨어질 때가 있다.
        // 한 번 실패해도 김프·원화 시세가 영영 비지 않도록 몇 차례 다시 시도한다.
        if (upbitReady || attempt >= UPBIT_BACKOFF.length) return {};
        return new Promise(function (res) { setTimeout(res, UPBIT_BACKOFF[attempt]); })
          .then(function () { return fetchUpbitMarkets(attempt + 1); });
      });
  }

  function loadUpbitMarkets() {
    if (upbitReady) return Promise.resolve(Feed.upbitMarkets);
    return fetchUpbitMarkets(0);
  }

  let upbitTickerBusy = false;
  function loadUpbitTickers() {
    if (!upbitReady || upbitTickerBusy) return;
    const markets = [];
    Object.keys(Feed.upbitMarkets).forEach(function (base) {
      if (CATALOG[base] && Feed.available[base]) markets.push(Feed.upbitMarkets[base]);
    });
    if (!markets.length) return;
    upbitTickerBusy = true;
    // Upbit 은 48종목 묶음 ticker 호출에 초당 쿼터가 빡빡해서 연속 호출 시 429 가 떨어진다.
    // 시세 갱신은 한 번에 하나만 보내고, 실패하면 잠시 뒤 조용히 다시 시도한다.
    HTTP.get('https://api.upbit.com/v1/ticker?markets=' + markets.join(','), 9000)
      .then(function (rows) {
        upbitTickerBusy = false;
        if (!Array.isArray(rows)) return;
        rows.forEach(function (r) {
          const base = r.market.slice(4);
          Feed.upbit[base] = {
            price: num(r.trade_price),
            chg: (num(r.signed_change_rate) || 0) * 100,
            acc: num(r.acc_trade_price_24h),
            high: num(r.high_price),
            low: num(r.low_price)
          };
        });
        emit('upbit', Feed.upbit);
      })
      .catch(function () {
        upbitTickerBusy = false;
        setTimeout(loadUpbitTickers, 12000);
      });
  }

  function premium(sym) {
    const u = Feed.upbit[sym], t = Feed.tickers[sym];
    if (!u || !t || !Feed.fx || !u.price) return null;
    return ((u.price / Feed.fx) / t.last - 1) * 100;
  }

  /* ------------------------- candles ------------------------- */
  function okxCandles(sym, tf, limit) {
    const bar = (ZT.TFS.filter(function (t) { return t.id === tf; })[0] || {}).okx || tf;
    return HTTP.get('https://www.okx.com/api/v5/market/candles?instId=' + okxId(sym) +
      '&bar=' + bar + '&limit=' + Math.min(limit || 300, 300), 9000)
      .then(function (j) {
        if (!j || j.code !== '0' || !j.data || !j.data.length) throw new Error('okx candles');
        return j.data.map(function (r) {
          return {
            time: Math.floor(+r[0] / 1000),
            open: +r[1], high: +r[2], low: +r[3], close: +r[4],
            volume: +r[7] || +r[5] || 0
          };
        }).reverse();
      });
  }

  function gateCandles(sym, tf, limit) {
    return HTTP.get('https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract=' + gateId(sym) +
      '&interval=' + (GATE_TF[tf] || tf) + '&limit=' + Math.min(limit || 300, 1000), 9000)
      .then(function (arr) {
        if (!Array.isArray(arr) || !arr.length) throw new Error('gate candles');
        return arr.map(function (r) {
          return {
            time: r.t, open: num(r.o), high: num(r.h), low: num(r.l), close: num(r.c),
            volume: num(r.sum) || 0
          };
        }).sort(function (a, b) { return a.time - b.time; });
      });
  }

  function bybitCandles(sym, tf, limit) {
    return HTTP.get('https://api.bybit.com/v5/market/kline?category=linear&symbol=' + bybitId(sym) +
      '&interval=' + (BYBIT_TF[tf] || '5') + '&limit=' + Math.min(limit || 300, 1000), 9000)
      .then(function (j) {
        if (!j || j.retCode !== 0 || !j.result || !j.result.list || !j.result.list.length) throw new Error('bybit');
        return j.result.list.map(function (r) {
          return {
            time: Math.floor(+r[0] / 1000), open: +r[1], high: +r[2], low: +r[3],
            close: +r[4], volume: +r[6] || +r[5] || 0
          };
        }).reverse();
      });
  }

  function binanceCandles(sym, tf, limit) {
    return HTTP.get('https://fapi.binance.com/fapi/v1/klines?symbol=' + bybitId(sym) +
      '&interval=' + (BIN_TF[tf] || '5m') + '&limit=' + Math.min(limit || 300, 500), 9000)
      .then(function (arr) {
        if (!Array.isArray(arr) || !arr.length) throw new Error('binance');
        return arr.map(function (r) {
          return {
            time: Math.floor(r[0] / 1000), open: +r[1], high: +r[2], low: +r[3],
            close: +r[4], volume: +r[7] || 0
          };
        });
      });
  }

  /* ------------------------- Binance 현물 공개데이터 어댑터 (v2.3.0) -------------------------
     GET https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000
     정규화: {t: 봉 시작 ms(UTC), o, h, l, c, v, closeTime, closed: closeTime < 현재시각}
     시간순 정렬·중복 제거. 진행 봉은 closed=false 로 표시만 하고 신호 계산에서는 제외된다. */
  const BIN_SPOT_BASE = 'https://data-api.binance.vision/api/v3/klines';
  function normalizeBinanceKlines(raw, nowMs) {
    const now = nowMs === undefined ? Date.now() : nowMs;
    const byT = {};
    (Array.isArray(raw) ? raw : []).forEach(function (r) {
      if (!Array.isArray(r) || r.length < 7) return;
      const t = +r[0], closeTime = +r[6];
      if (!isFinite(t) || !isFinite(closeTime)) return;
      const k = { t: t, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5], closeTime: closeTime, closed: closeTime < now };
      if (!(isFinite(k.o) && isFinite(k.h) && isFinite(k.l) && isFinite(k.c))) return;
      byT[t] = k;   // 같은 봉 시작 시각은 뒤에 온 값으로 덮어쓴다(중복 제거)
    });
    return Object.keys(byT).map(Number).sort(function (a, b) { return a - b; }).map(function (t) { return byT[t]; });
  }
  function binanceSpotRows(norm) {
    return (norm || []).map(function (k) {
      return { time: Math.floor(k.t / 1000), open: k.o, high: k.h, low: k.l, close: k.c, volume: k.v };
    });
  }
  function binanceSpotKlines(sym, tf, limit, endTime) {
    const url = BIN_SPOT_BASE + '?symbol=' + sym + 'USDT&interval=' + (BIN_SPOT_TF[tf] || tf) +
      '&limit=' + Math.max(1, Math.min(Math.round(limit || 300), 1000)) + (endTime ? '&endTime=' + endTime : '');
    return HTTP.get(url, 10000);
  }
  function binanceSpotCandles(sym, tf, limit) {
    const want = Math.max(1, Math.min(Math.round(limit || 300), 5000));
    const nowMs = Date.now();
    const rawAll = [];
    function page(endTime) {
      const take = Math.min(1000, want - rawAll.length);
      if (take <= 0) return Promise.resolve();
      /* Feed.Adapter.binanceSpot.fetch 경로로 호출 — 테스트에서 이 함수를 비활성화해 실패 폴백을 검증할 수 있다 */
      return Feed.Adapter.binanceSpot.fetch(sym, tf, take, endTime).then(function (raw) {
        if (!Array.isArray(raw) || !raw.length) return;
        rawAll.push.apply(rawAll, raw);
        if (raw.length < take || rawAll.length >= want) return;
        let earliest = Infinity;
        raw.forEach(function (r) { if (+r[0] < earliest) earliest = +r[0]; });
        return page(earliest - 1);   // endTime으로 역방향 페이지네이션
      });
    }
    return page(null).then(function () {
      const norm = normalizeBinanceKlines(rawAll, nowMs);
      if (!norm.length) throw new Error('binance spot candles');
      return binanceSpotRows(norm);
    });
  }

  const LOADERS = { okx: okxCandles, gate: gateCandles, bybit: bybitCandles, binance_fut: binanceCandles, binance_spot: binanceSpotCandles };

  /* 데이터 소스 모드 — 'auto': OKX 우선(폴백 Gate/Bybit/Binance 선물) · 'binance': Binance 현물 공개데이터만 */
  function sourceMode() {
    return ZT.store.get('datasrc', 'auto') === 'binance' ? 'binance' : 'auto';
  }
  function setSourceMode(m) {
    const next = m === 'binance' ? 'binance' : 'auto';
    ZT.store.set('datasrc', next);
    Feed.candleMeta = {};
    Feed._venueFor = {};
    return next;
  }
  function sourceOrder(sym) {
    if (sourceMode() === 'binance') return ['binance_spot'];
    const pref = Feed._venueFor[sym] || 'okx';
    return pref === 'gate' ? ['gate', 'okx', 'bybit', 'binance_fut'] : ['okx', 'gate', 'bybit', 'binance_fut'];
  }
  function cleanRows(rows) {
    return (rows || []).filter(function (c) {
      return c && isFinite(c.open) && isFinite(c.close) && c.close > 0;
    });
  }
  function sourceShort(sym, tf) {
    const m = Feed.candleMeta[sym + '|' + tf];
    if (m) return m.short;
    if (sourceMode() === 'binance') return 'Binance';
    return Feed.venue === 'gate' ? 'Gate.io' : 'OKX';
  }
  function sourceInfo(sym, tf) {
    return Feed.candleMeta[sym + '|' + tf] || null;
  }

  function candles(sym, tf, limit) {
    const order = sourceOrder(sym);
    let i = 0;
    function next() {
      if (i >= order.length) return Promise.reject(new Error('no candle source'));
      const v = order[i++];
      return LOADERS[v](sym, tf, limit).then(function (rows) {
        const clean = cleanRows(rows);
        if (!clean.length) throw new Error('thin');
        Feed._venueFor[sym] = v;
        Feed.candleMeta[sym + '|' + tf] = { key: v, label: SRC_LABELS[v], short: SRC_SHORT[v], at: Date.now(), count: clean.length };
        return clean;
      }).catch(next);
    }
    return next();
  }

  /* 신호 계산용 — 진입봉과 방향봉을 '같은 소스'에서만 한 쌍으로 받는다(혼합 금지).
     그 소스가 실패하면 둘 다 통째로 다음 소스로 넘어간다. */
  function loadPair(sym, entryTF, dirTF, entryLimit, dirLimit) {
    const order = sourceOrder(sym);
    let i = 0;
    function attempt() {
      if (i >= order.length) return Promise.reject(new Error('no candle source'));
      const v = order[i++];
      return Promise.all([LOADERS[v](sym, entryTF, entryLimit || 300), LOADERS[v](sym, dirTF, dirLimit || 200)])
        .then(function (pair) {
          const entryRows = cleanRows(pair[0]), dirRows = cleanRows(pair[1]);
          if (!entryRows.length || !dirRows.length) throw new Error('thin');
          const entSec = (ZT.TF_SEC && ZT.TF_SEC[entryTF]) || 86400;
          const nowSec = Math.floor(Date.now() / 1000);
          let cut = entryRows.length - 1;
          while (cut >= 0 && entryRows[cut].time + entSec > nowSec) cut--;
          const lastClosed = cut >= 0 ? entryRows[cut] : entryRows[entryRows.length - 1];
          return {
            entryRows: entryRows, dirRows: dirRows,
            sourceKey: v, sourceLabel: SRC_LABELS[v], sourceShort: SRC_SHORT[v], mode: sourceMode(),
            at: Date.now(), asOf: (lastClosed.time + entSec) * 1000
          };
        }).catch(attempt);
    }
    return attempt();
  }

  Feed.Adapter = {
    binanceSpot: {
      base: BIN_SPOT_BASE, tfs: BIN_SPOT_TF,
      normalize: normalizeBinanceKlines, toRows: binanceSpotRows,
      fetch: binanceSpotKlines, candles: binanceSpotCandles
    }
  };

  /* ------------------------- orderbook / trades (REST) ------------------------- */
  function okxBook(sym) {
    return HTTP.get('https://www.okx.com/api/v5/market/books?instId=' + okxId(sym) + '&sz=25', 7000)
      .then(function (j) {
        if (!j || j.code !== '0' || !j.data || !j.data[0]) throw new Error('book');
        const d = j.data[0];
        return {
          bids: d.bids.map(function (r) { return { p: +r[0], s: +r[1] }; }),
          asks: d.asks.map(function (r) { return { p: +r[0], s: +r[1] }; })
        };
      });
  }

  function gateBook(sym) {
    return HTTP.get('https://api.gateio.ws/api/v4/futures/usdt/order_book?contract=' + gateId(sym) + '&limit=50&with_id=false', 7000)
      .then(function (j) {
        if (!j || !j.bids) throw new Error('gate book');
        return {
          bids: (j.bids || []).map(function (r) { return { p: num(r[0]), s: num(r[1]) }; }),
          asks: (j.asks || []).map(function (r) { return { p: num(r[0]), s: num(r[1]) }; })
        };
      });
  }

  function bookRest(sym, venue) {
    if (venue === 'gate') return gateBook(sym).catch(function () { return okxBook(sym); });
    return okxBook(sym).catch(function () { return gateBook(sym); });
  }

  function tradesRest(sym) {
    return HTTP.get('https://www.okx.com/api/v5/market/trades?instId=' + okxId(sym) + '&limit=30', 7000)
      .then(function (j) {
        if (!j || j.code !== '0' || !j.data) throw new Error('trades');
        return j.data.map(function (r) {
          return { p: +r.px, s: +r.sz, side: r.side, ts: +r.ts };
        });
      })
      .catch(function () {
        return HTTP.get('https://api.gateio.ws/api/v4/futures/usdt/trades?contract=' + gateId(sym) + '&limit=30', 7000)
          .then(function (arr) {
            return arr.map(function (r) {
              return { p: num(r.price), s: Math.abs(num(r.size)), side: num(r.size) > 0 ? 'buy' : 'sell', ts: (r.create_time || 0) * 1000 };
            });
          });
      });
  }

  /* ------------------------- OI / funding (active symbol) ------------------------- */
  function activeStats(sym) {
    HTTP.get('https://www.okx.com/api/v5/public/open-interest?instId=' + okxId(sym), 7000)
      .then(function (j) {
        const d = j && j.data && j.data[0];
        if (!d) return;
        const t = Feed.tickers[sym] || (Feed.tickers[sym] = {});
        t.oi = num(d.oiUsd);
        t.oiCoin = num(d.oiCcy);
        emit('stat', sym);
      })
      .catch(function () { /* ignore */ });

    HTTP.get('https://www.okx.com/api/v5/public/funding-rate?instId=' + okxId(sym), 7000)
      .then(function (j) {
        const d = j && j.data && j.data[0];
        if (!d) return;
        const t = Feed.tickers[sym] || (Feed.tickers[sym] = {});
        t.funding = num(d.fundingRate);
        t.nextFunding = num(d.nextFundingTime);
        emit('stat', sym);
      })
      .catch(function () { /* ignore */ });
  }

  /* ------------------------- Gate.io websocket ------------------------- */
  const WS = {
    url: 'wss://fx-ws.gateio.ws/v4/ws/usdt',
    ws: null,
    open: false,
    tries: 0,
    ping: null,
    subs: [],            // {channel, payload}
    book: null,          // {sym, bids:Map, asks:Map}
    candles: null,       // {sym, tf, last}
    trades: [],
    started: false
  };

  function wsSend(obj) {
    if (WS.ws && WS.ws.readyState === 1) {
      try { WS.ws.send(JSON.stringify(obj)); } catch (e) { /* ignore */ }
    }
  }

  function sameSub(s, channel, payload) {
    return s.channel === channel && JSON.stringify(s.payload) === JSON.stringify(payload);
  }

  function wsSub(channel, payload) {
    WS.subs = WS.subs.filter(function (s) { return !sameSub(s, channel, payload); });
    WS.subs.push({ channel: channel, payload: payload });
    wsSend({ time: Math.floor(Date.now() / 1000), channel: channel, event: 'subscribe', payload: payload });
  }

  function wsUnsub(channel, payload) {
    WS.subs = WS.subs.filter(function (s) {
      return !(s.channel === channel && JSON.stringify(s.payload) === JSON.stringify(payload));
    });
    wsSend({ time: Math.floor(Date.now() / 1000), channel: channel, event: 'unsubscribe', payload: payload });
  }

  function resubAll() {
    WS.subs.slice().forEach(function (s) {
      wsSend({ time: Math.floor(Date.now() / 1000), channel: s.channel, event: 'subscribe', payload: s.payload });
    });
  }

  /* ---- throttled emitters (DOM-friendly) ---- */
  let bookLast = 0, bookTimer = null, bookPending = null;
  function emitBook(sym, data) {
    bookPending = { sym: sym, data: data };
    const now = Date.now();
    if (now - bookLast >= 200) {
      bookLast = now;
      emit('book', sym, data);
    } else if (!bookTimer) {
      bookTimer = setTimeout(function () {
        bookTimer = null;
        bookLast = Date.now();
        if (bookPending) emit('book', bookPending.sym, bookPending.data);
      }, 200);
    }
  }

  let trTimer = null, trBuf = [], trSym = null;
  function emitTrades(sym, rows) {
    if (trSym !== sym) { trBuf = []; trSym = sym; }
    trBuf = trBuf.concat(rows).slice(0, 40);
    if (trTimer) return;
    trTimer = setTimeout(function () {
      trTimer = null;
      const r = trBuf; trBuf = [];
      if (r.length) emit('trades', sym, r);
    }, 260);
  }

  function normLevels(rows) {
    const out = [];
    if (!Array.isArray(rows)) return out;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (Array.isArray(r)) out.push([num(r[0]), num(r[1])]);
      else if (r && r.p !== undefined) out.push([num(r.p), num(r.s)]);
    }
    return out;
  }

  function trimSide(side, best60) {
    if (side.size <= 80) return;
    const keys = Array.from(side.keys()).sort(function (a, b) { return a - b; });
    const keep = best60 === 'bid' ? keys.slice(-60) : keys.slice(0, 60);
    const snap = keep.map(function (k) { return [k, side.get(k)]; });
    side.clear();
    snap.forEach(function (kv) { side.set(kv[0], kv[1]); });
  }

  function bookApply(update) {
    if (!WS.book || update.s !== gateId(WS.book.sym)) return;
    const apply = function (side, rows) {
      normLevels(rows).forEach(function (lv) {
        const p = lv[0], s = lv[1];
        if (p === null || p === undefined || isNaN(p)) return;
        if (s === null || s === undefined) return;
        if (s <= 0) side.delete(p); else side.set(p, s);
      });
    };
    if (update.b) apply(WS.book.bids, update.b);
    if (update.a) apply(WS.book.asks, update.a);
    trimSide(WS.book.bids, 'bid');
    trimSide(WS.book.asks, 'ask');
    emitBook(WS.book.sym, bookSnapshot(WS.book));
  }

  function bookSnapshot(b) {
    const bids = [], asks = [];
    b.bids.forEach(function (s, p) {
      if (isFinite(p) && isFinite(s) && s > 0 && p > 0) bids.push({ p: p, s: s });
    });
    b.asks.forEach(function (s, p) {
      if (isFinite(p) && isFinite(s) && s > 0 && p > 0) asks.push({ p: p, s: s });
    });
    bids.sort(function (x, y) { return y.p - x.p; });
    asks.sort(function (x, y) { return x.p - y.p; });
    return { bids: bids.slice(0, 20), asks: asks.slice(0, 20) };
  }

  function wsSeedBook(sym) {
    bookRest(sym, 'gate').then(function (b) {
      if (!WS.book || WS.book.sym !== sym) return;
      const bids = new Map(), asks = new Map();
      b.bids.forEach(function (r) { if (isFinite(r.p) && isFinite(r.s)) bids.set(r.p, r.s); });
      b.asks.forEach(function (r) { if (isFinite(r.p) && isFinite(r.s)) asks.set(r.p, r.s); });
      if (!bids.size || !asks.size) return;
      WS.book.bids = bids;
      WS.book.asks = asks;
      emitBook(sym, bookSnapshot(WS.book));
    }).catch(function () { /* ignore */ });
  }

  function wsRoute(msg) {
    const ch = msg.channel, res = msg.result;
    if (!ch || !res) return;
    if (ch === 'futures.order_book' || ch === 'futures.order_book_update') {
      if (Array.isArray(res)) {
        res.forEach(function (u) { if (u && (u.b || u.a)) bookApply(u); });
      } else if (res && (res.b || res.a)) { bookApply(res); }
    } else if (ch === 'futures.trades') {
      if (!Array.isArray(res) || !WS.candles) return;
      const sym = WS.candles.sym;
      const rows = res.map(function (r) {
        const size = num(r.size) || 0;
        return { p: num(r.price), s: Math.abs(size), side: size > 0 ? 'buy' : 'sell', ts: num(r.create_time_ms) || (num(r.create_time) || 0) * 1000 };
      });
      WS.trades = rows.concat(WS.trades).slice(0, 40);
      emitTrades(sym, rows);
    } else if (ch === 'futures.candlesticks') {
      if (!WS.candles || !Array.isArray(res)) return;
      const r = res[res.length - 1];
      if (!r || r.t === undefined) return;
      const c = num(r.c);
      const t = Feed.tickers[WS.candles.sym];
      if (t && c) t.last = c;
      Feed.candleEvents = (Feed.candleEvents || 0) + 1;
      emit('candle', WS.candles.sym, WS.candles.tf, {
        time: r.t, open: num(r.o), high: num(r.h), low: num(r.l), close: c, volume: num(r.sum) || 0
      });
    } else if (ch === 'futures.tickers') {
      if (!Array.isArray(res)) return;
      res.forEach(function (r) {
        if (!r || !r.contract) return;
        if (r.contract.slice(-5) !== '_USDT') return;
        const sym = r.contract.slice(0, -5);
        const t = Feed.tickers[sym] || (Feed.tickers[sym] = { sym: sym });
        const last = num(r.last);
        if (last) t.last = last;
        const chg = num(r.change_percentage);
        if (chg !== null) t.chg = chg;
        if (num(r.funding_rate) !== null) t.funding = num(r.funding_rate);
        emit('tick', sym);
      });
    }
  }

  function wsConnect() {
    if (!WS.started) return;
    if (typeof WebSocket === 'undefined') return;
    try {
      WS.ws = new WebSocket(WS.url);
    } catch (e) { return; }
    WS.ws.onopen = function () {
      WS.open = true;
      WS.tries = 0;
      Feed.live = true;
      resubAll();
      emit('live', true);
      clearInterval(WS.ping);
      WS.ping = setInterval(function () {
        wsSend({ time: Math.floor(Date.now() / 1000), channel: 'futures.ping' });
      }, 15000);
    };
    WS.ws.onmessage = function (ev) {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.error) return;
      wsRoute(msg);
    };
    WS.ws.onclose = function () {
      WS.open = false;
      Feed.live = false;
      clearInterval(WS.ping);
      emit('live', false);
      if (!WS.started || WS.tries >= 3) return;
      WS.tries += 1;
      setTimeout(function () { if (WS.started && !WS.open) wsConnect(); }, 4000 * WS.tries);
    };
    WS.ws.onerror = function () { /* handled by onclose */ };
  }

  /* ------------------------- subscriptions ------------------------- */
  function setActive(sym, tf) {
    Feed.active = { sym: sym, tf: tf };
    if (!WS.candles || WS.candles.sym !== sym || WS.candles.tf !== tf) {
      if (WS.candles) {
        wsUnsub('futures.candlesticks', [GATE_TF[WS.candles.tf] || WS.candles.tf, gateId(WS.candles.sym)]);
      }
      WS.candles = { sym: sym, tf: tf };
      wsSub('futures.candlesticks', [GATE_TF[tf] || tf, gateId(sym)]);
    }
    if (!WS.book || WS.book.sym !== sym) {
      WS.book = { sym: sym, bids: new Map(), asks: new Map() };
      WS.trades = [];
      wsSub('futures.trades', [gateId(sym)]);
      bookRest(sym).then(function (b) { emitBook(sym, b); }).catch(function () {});
      activeStats(sym);
    }
  }

  /* ------------------------- polling loops ------------------------- */
  let timers = {};
  function later(name, fn, ms) {
    clearTimeout(timers[name]);
    timers[name] = setTimeout(function () {
      if (document.hidden) { later(name, fn, ms); return; }
      fn();
      later(name, fn, ms);
    }, ms);
  }

  function pollActive() {
    const sym = Feed.active.sym, tf = Feed.active.tf;
    candles(sym, tf, 3).then(function (rows) {
      if (Feed.active.sym !== sym || Feed.active.tf !== tf) return;
      const last = rows[rows.length - 1];
      if (last) {
        Feed.candleEvents = (Feed.candleEvents || 0) + 1;
        Feed.lastCandleAt = Date.now();
        emit('candle', sym, tf, last);
      }
    }).catch(function () { /* ignore */ });

    if (!Feed.live) {
      bookRest(sym).then(function (b) { emit('book', sym, b); }).catch(function () {});
      tradesRest(sym).then(function (t) { emit('trades', sym, t); }).catch(function () {});
    }
  }

  function start() {
    WS.started = true;
    wsConnect();

    snapshot();
    later('snap', snapshot, 6000);
    loadUpbitMarkets().then(function () { setTimeout(loadUpbitTickers, 2000); });
    later('upbit', loadUpbitTickers, 7000);
    loadFx();

    // active symbol live candle keep-alive (also refreshes volume)
    setTimeout(function () { pollActive(); }, 600);
    later('active', pollActive, 3500);

    // re-anchor the book from REST so the 20 levels stay deep and consistent
    later('seed', function () {
      const app = window.ZT.App;
      if (app && app.panel !== 'book') return;
      bookRest(Feed.active.sym).then(function (b) { emitBook(Feed.active.sym, b); }).catch(function () {});
    }, 1500);

    // stats (OI / funding) for the active symbol
    activeStats(Feed.active.sym);
    later('stats', function () { activeStats(Feed.active.sym); }, 15000);

    // subscribe tickers for the first screenful of the watchlist
    setTimeout(function () {
      const contracts = (ZT.DEFAULT_WATCH.slice(0, 12)).map(gateId);
      wsSub('futures.tickers', contracts);
    }, 2500);
  }

  Feed.setRate = function (ms) {
    Feed.rate = ms;
    later('active', pollActive, Math.max(1200, ms || 3500));
  };

  function init() {
    Feed.active = { sym: 'BTC', tf: '5m' };
    // prime availability from whichever venue answers first
    const bo = HTTP.get('https://www.okx.com/api/v5/market/tickers?instType=SWAP', 10000)
      .then(function (j) {
        if (j && j.data) { mergeTickers(buildFromOkx(j.data)); Feed.venue = 'okx'; return true; }
        return false;
      })
      .catch(function () { return false; });
    const bg = bo.then(function (ok) {
      if (ok) return true;
      return HTTP.get('https://api.gateio.ws/api/v4/futures/usdt/tickers', 10000)
        .then(function (rows) { mergeTickers(buildFromGate(rows)); Feed.venue = 'gate'; return true; })
        .catch(function () { return false; });
    });
    return bg.then(function () {
      Feed.ready = true;
      gateOnlyTickers(true);
      setTimeout(function () { gateOnlyTickers(true); }, 2500);
      /* Upbit (김프·KRW) is optional: never hold app start on its quota / outage */
      loadUpbitMarkets().catch(function () {});
      return true;
    });
  }

  Feed.on = on;
  Feed.init = init;
  Feed.start = start;
  Feed.snapshot = snapshot;
  Feed.candles = candles;
  Feed.loadPair = loadPair;
  Feed.sourceMode = sourceMode;
  Feed.setSourceMode = setSourceMode;
  Feed.sourceShort = sourceShort;
  Feed.sourceInfo = sourceInfo;
  Feed.SOURCE_LABELS = SRC_LABELS;
  Feed.tradesRest = tradesRest;
  Feed.bookRest = bookRest;
  Feed.premium = premium;
  Feed.setActive = setActive;
  Feed.reseedBook = function () {
    bookRest(Feed.active.sym).then(function (b) { emitBook(Feed.active.sym, b); }).catch(function () {});
  };

  Feed.refreshBook = function () {
    const sym = Feed.active.sym;
    bookRest(sym).then(function (b) { emitBook(sym, b); }).catch(function () {});
  };

  Feed.wsSubTickers = function (syms) {
    if (!WS.open) return;
    wsSub('futures.tickers', syms.map(gateId));
  };
  ZT.Feed = Feed;
})();
