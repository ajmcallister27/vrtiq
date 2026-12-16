// Kill switch for the old app service worker that used to live at vrtiq.com.
// It clears every cache, unregisters itself, and reloads open tabs onto the
// new landing page. The landing page does not register a service worker.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      if (self.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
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
