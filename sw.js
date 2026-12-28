// Meal Prep Network-First App Shell Service Worker
// Ensures iOS Home Screen PWA always fetches the latest index.html on launch
// (bypassing GitHub Pages max-age=600 & Safari disk cache) while keeping offline fallback.
const CACHE_NAME = 'meal-prep-shell-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isNav = req.mode === 'navigate'
    || (req.headers.get('accept') || '').includes('text/html');
  if (!isNav) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const freshUrl = new URL('./index.html?_cb=' + Date.now(), self.registration.scope).href;
      const netRes = await fetch(freshUrl, { cache: 'no-store', signal: ctrl.signal });
      clearTimeout(timer);
      if (netRes && netRes.ok) {
        const body = await netRes.arrayBuffer();
        const cleanRes = new Response(body, {
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
        cache.put('./index.html', cleanRes.clone()).catch(() => {});
        return cleanRes;
      }
    } catch (e) {
      clearTimeout(timer);
    }
    const cached = await cache.match('./index.html');
    if (cached) return cached;
    return fetch(req);
  })());
});
