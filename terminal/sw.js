/* ChartFlow — offline shell (v2.3.0)
   /terminal/ 하위 경로 전용. 캐시 이름은 'chartflow-' 접두사로만 다루어
   같은 오리진의 다른 PWA(작업관리 앱 등) 캐시를 지우지 않는다.

   전략
   · HTML 문서(탐색 요청 · index.html · ./)는 **network-first** — 매번 서버의 최신 HTML을 받고
     (받은 사본을 캐시에 갱신), 오프라인일 때만 캐시로 폴백한다.
     → 새 버전이 배포되면 열자마자 새 HTML → 새 ?v= 스크립트가 로드된다.
   · 버전 쿼리가 붙은 정적 자산(?v=2.3.0)은 URL 자체가 버전 키 — cache-first + 백그라운드 갱신. */
const V = '2.3.0';
const CACHE = 'chartflow-v' + V;
const CACHE_PREFIX = 'chartflow-';
const SHELL = [
  './',
  './index.html',
  './css/app.css?v=' + V,
  './js/util.js?v=' + V,
  './js/indicators.js?v=' + V,
  './js/signal.js?v=' + V,
  './js/feeds.js?v=' + V,
  './js/chart.js?v=' + V,
  './js/ui.js?v=' + V,
  './js/app.js?v=' + V,
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(SHELL.map(function (u) {
        /* cache: 'reload' — bypass the HTTP cache so a new SW never stores an older copy */
        return c.add(new Request(u, { cache: 'reload' })).catch(function () { /* ignore missing */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf(CACHE_PREFIX) === 0 && k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e.data === 'SKIP_WAITING' || (e.data && e.data.type === 'SKIP_WAITING')) self.skipWaiting();
});

function isDocumentRequest(req, url) {
  if (req.mode === 'navigate' || req.destination === 'document') return true;
  const p = url.pathname;
  return p.charAt(p.length - 1) === '/' || p.slice(-11) === '/index.html' || p === '/index.html';
}

function cachePut(keyReq, res) {
  try {
    const copy = res.clone();
    caches.open(CACHE).then(function (c) { c.put(keyReq, copy); }).catch(function () {});
  } catch (e) { /* ignore */ }
}

function networkFirst(req, url) {
  /* normalize the cache key so every navigation to /terminal/ (even with ?query) hits the same entry */
  const key = new Request(url.origin + url.pathname, { method: 'GET' });
  return fetch(req, { cache: 'no-cache' }).then(function (res) {
    if (res && res.ok) cachePut(key, res);
    return res;
  }).catch(function () {
    return caches.match(key).then(function (hit) {
      return hit || caches.match('./index.html') || caches.match('./');
    }).then(function (hit) {
      return hit || new Response('<h1>오프라인</h1><p>ChartFlow를 불러올 수 없습니다. 네트워크를 확인하세요.</p>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    });
  });
}

function cacheFirst(req) {
  return caches.match(req).then(function (hit) {
    if (hit) {
      fetch(req).then(function (res) {
        if (res && res.ok) cachePut(req, res);
      }).catch(function () { /* offline */ });
      return hit;
    }
    return fetch(req).then(function (res) {
      if (res && res.ok) cachePut(req, res);
      return res;
    }).catch(function () {
      return caches.match('./index.html');
    });
  });
}

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // never cache market data / third-party API calls
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/api/') >= 0) return;
  if (isDocumentRequest(req, url)) {
    e.respondWith(networkFirst(req, url));
    return;
  }
  e.respondWith(cacheFirst(req));
});
