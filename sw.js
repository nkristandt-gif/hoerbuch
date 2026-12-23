// Hält die App offline bereit. Online kommt immer die neueste Version.
// Audiodateien laufen nicht hierüber, die speichert die App selbst.
const CACHE = 'hoerbuch-v2';
const SHELL = ['./', 'style.css', 'app.js', 'player.js', 'library.js', 'store.js', 'drive.js', 'config.js', 'manifest.webmanifest',
  'assets/great_vibes.ttf', 'assets/harp.mp3', 'assets/watercolor_background.jpg', 'assets/icon-192.png',
  ...[0, 1, 2, 3, 4, 5].map((i) => `assets/wash${i}.jpg`)];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('hoerbuch-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/audio/') || e.request.headers.has('range')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request, { cache: 'no-cache' });
      if (fresh.ok) cache.put(e.request, fresh.clone());
      return fresh;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true })) ?? Response.error();
    }
  })());
});
