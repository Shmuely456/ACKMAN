// Offline shell for the installed app. Bump VERSION whenever app files change so phones pick up the new version.
// Only this site's own files are cached; data and prices always come from the network.
const VERSION = 'ack-2026-12-01-2';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/logo.svg', 'icons/favicon-64.png'];

self.addEventListener('install', e => {
  e.waitUntil((async () => { const c = await caches.open(VERSION); await c.addAll(SHELL); await self.skipWaiting(); })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('index.html')) {
    // The page: network first, so updates show up; the cached copy when offline.
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put('./', copy)); }
      return res;
    }).catch(async () => (await caches.match('./')) || Response.error()));
    return;
  }
  e.respondWith((async () => (await caches.match(req, {ignoreSearch: true})) || fetch(req))());
});
