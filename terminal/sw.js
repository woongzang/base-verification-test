/* ChartFlow — offline shell
   /terminal/ 하위 경로 전용. 캐시 이름은 'chartflow-' 접두사로만 다루어
   같은 오리진의 다른 PWA(작업관리 앱 등) 캐시를 지우지 않는다. */
const V = '2.0.1';
const CACHE = 'chartflow-v' + V;
const CACHE_PREFIX = 'chartflow-';
const SHELL = [
  './',
  './index.html',
  './css/app.css?v=' + V,
  './js/util.js?v=' + V,
  './js/indicators.js?v=' + V,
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
        return c.add(u).catch(function () { /* ignore missing */ });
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

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // never cache market data / third-party API calls
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) {
        fetch(req).then(function (res) {
          if (res && res.ok) caches.open(CACHE).then(function (c) { c.put(req, res.clone()); });
        }).catch(function () { /* offline */ });
        return hit;
      }
      return fetch(req).then(function (res) {
        if (res && res.ok && url.pathname.indexOf('/api/') < 0) {
          const copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html');
      });
    })
  );
});
