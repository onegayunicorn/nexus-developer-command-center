// NEXUS service worker: offline cache for the app shell.
const CACHE = 'nexus-v1';

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './main.js',
  './manifest.webmanifest',
  './icon.svg',
  './locales/en.json',
  './modules/background.js',
  './modules/engine.js',
  './modules/hub.js',
  './modules/matrix.js',
  './modules/mesh.js',
  './modules/palette.js',
  './modules/publish.js',
  './modules/state.js',
  './modules/store.js',
  './modules/updates.js',
  './modules/wake.js',
  './modules/workbench.js',
  './modules/workbench-ui.js',
  './miniapp.i18n.json',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      // Cache each asset individually: a missing file must not fail install.
      .then((c) => Promise.allSettled(ASSETS.map((a) => c.add(a))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never intercept API/CDN calls
  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html'));
    }),
  );
});
