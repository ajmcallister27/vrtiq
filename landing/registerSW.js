// The landing page does not use a service worker. This script unregisters any
// old vrtIQ worker from when the app was served at the site root and clears its
// old caches. The app's own worker at /app/ and its offline voice cache are
// left alone.
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  var APP_CACHE = 'vrtiq-piper-assets-v1';
  function isRootScope(scope) {
    try {
      return new URL(scope, window.location.href).pathname.indexOf('/app/') !== 0;
    } catch (error) {
      return true;
    }
  }
  function isAppCache(key) {
    return key === APP_CACHE || String(key).indexOf('/app/') !== -1;
  }
  navigator.serviceWorker.getRegistrations().then(async function (registrations) {
    var rootRegistrations = (registrations || []).filter(function (registration) {
      return isRootScope(registration.scope);
    });
    if (rootRegistrations.length === 0) return;
    var wasControlled = Boolean(navigator.serviceWorker.controller);
    await Promise.all(rootRegistrations.map(function (registration) {
      return registration.unregister().catch(function () { return false; });
    }));
    if ('caches' in window) {
      try {
        var keys = await caches.keys();
        await Promise.all(keys.filter(function (key) { return !isAppCache(key); }).map(function (key) {
          return caches.delete(key).catch(function () { return false; });
        }));
      } catch (error) { /* ignore */ }
    }
    if (wasControlled) window.location.reload();
  }).catch(function () { /* ignore */ });
})();
