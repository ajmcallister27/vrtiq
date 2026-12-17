// Imported by the app service worker. Opens (or focuses) the at-a-glance home
// when the rider taps a local next-lift notification.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  let target;
  try {
    target = new URL(data.url || './', self.registration.scope).href;
  } catch {
    target = self.registration.scope;
  }
  event.waitUntil((async () => {
    let clients = [];
    try {
      clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    } catch { /* ignore */ }
    for (const client of clients) {
      try {
        if (typeof client.focus === 'function') {
          if (target && typeof client.navigate === 'function' && client.url !== target) {
            try { await client.navigate(target); } catch { /* focus anyway */ }
          }
          return client.focus();
        }
      } catch { /* try the next window */ }
    }
    if (typeof self.clients.openWindow === 'function') {
      return self.clients.openWindow(target);
    }
    return null;
  })());
});
