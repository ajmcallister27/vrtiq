// The landing page does not use a service worker. This script unregisters any
// old vrtIQ app worker and clears its caches on devices that visited the app
// when it was served from vrtiq.com.
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.getRegistrations().then(async function (registrations) {
    if (!registrations || registrations.length === 0) return;
    var wasControlled = Boolean(navigator.serviceWorker.controller);
    await Promise.all(registrations.map(function (registration) {
      return registration.unregister().catch(function () { return false; });
    }));
    if ('caches' in window) {
      try {
        var keys = await caches.keys();
        await Promise.all(keys.map(function (key) { return caches.delete(key).catch(function () { return false; }); }));
      } catch (error) { /* ignore */ }
    }
    if (wasControlled) window.location.reload();
  }).catch(function () { /* ignore */ });
})();
