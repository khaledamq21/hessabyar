/* دفتر حساب — service worker
   Keeps the whole app available offline. App files are served from the cache
   immediately and refreshed in the background (stale-while-revalidate), so a
   new version is picked up on the next launch. Bump VERSION on every release. */
'use strict';
const VERSION = 'daftar-v24';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './js/core.js',
  './js/store.js',
  './js/nlu.js',
  './js/sms.js',
  './js/assistant.js',
  './js/actions.js',
  './js/views.js',
  './js/sheets.js',
  './js/chat.js',
  './js/voice.js',
  './js/a11y.js',
  './js/motion.js',
  './js/main.js',
  './manifest.webmanifest',
  './fonts/Vazirmatn-var.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      // the offline voice model lives in its own cache («daftar-voice-…»): a new app version must never throw 60 MB away
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k.indexOf('daftar-voice') !== 0).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const reqUrl = new URL(req.url);
  if (req.method !== 'GET' || reqUrl.origin !== self.location.origin) return;
  // the voice pack is big and versioned by file name; API calls must always hit network
  if (reqUrl.pathname.indexOf('/voice/') > -1 || reqUrl.pathname.indexOf('/api/') === 0) return;
  e.respondWith(
    caches.open(VERSION).then((cache) =>
      cache.match(req, { ignoreSearch: true }).then((hit) => {
        const fresh = fetch(req)
          .then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; })
          .catch(() => null);
        if (hit) { e.waitUntil(fresh); return hit; }
        return fresh.then((res) => res || (req.mode === 'navigate' ? cache.match('./index.html') : Response.error()));
      })
    )
  );
});
