// Kill switch for the old app service worker that used to live at vrtiq.com.
// It clears the old root caches, unregisters itself, and reloads open root
// tabs onto the landing page. The landing page does not register a service
// worker, and the app's /app/ worker and offline voice cache are kept.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      if (self.caches) {
        const APP_CACHE = 'vrtiq-piper-assets-v1';
        const keys = await caches.keys();
        await Promise.all(keys
          .filter((key) => key !== APP_CACHE && String(key).indexOf('/app/') === -1)
          .map((key) => caches.delete(key)));
      }
    } catch { /* ignore */ }
    let clients = [];
    try {
      clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    } catch { /* ignore */ }
    try { await self.registration.unregister(); } catch { /* ignore */ }
    try { await self.clients.claim(); } catch { /* ignore */ }
    for (const client of clients) {
      try { await client.navigate(client.url); } catch { /* ignore */ }
    }
  })());
});
