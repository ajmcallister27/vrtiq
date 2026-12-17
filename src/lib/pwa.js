// PWA install prompt handling. The browser fires `beforeinstallprompt` when
// the app qualifies for installation; we hold that event until the user taps
// an Install button, then show the native install prompt.

let initialized = false;
let deferredPrompt = null;
let installedEvent = false;
const listeners = new Set();

function emit() {
  for (const listener of listeners) {
    try { listener(); } catch { /* ignore */ }
  }
}

function matchesStandalone() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
    if (window.matchMedia?.('(display-mode: minimal-ui)').matches) return true;
  } catch { /* ignore */ }
  return window.navigator?.standalone === true
    || /^android-app:\/\//i.test(typeof document !== 'undefined' ? document.referrer : '');
}

export function initPwaInstall() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedEvent = true;
    emit();
  });
  try {
    window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', emit);
  } catch { /* ignore */ }
}

export function isInstalledPwa() {
  return installedEvent || matchesStandalone();
}

export function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const ios = /iphone|ipad|ipod/i.test(ua);
  const ipadDesktop = /macintosh/i.test(ua) && navigator.maxTouchPoints > 1;
  return ios || ipadDesktop;
}

export function getPwaInstallState() {
  return {
    canInstall: Boolean(deferredPrompt),
    installed: isInstalledPwa(),
    ios: isIosDevice(),
  };
}

export async function promptPwaInstall() {
  if (!deferredPrompt) return { outcome: 'unavailable' };
  const event = deferredPrompt;
  deferredPrompt = null;
  try {
    await event.prompt();
    const choice = await event.userChoice;
    emit();
    return { outcome: choice?.outcome || 'dismissed' };
  } catch {
    emit();
    return { outcome: 'unavailable' };
  }
}

export function subscribePwaInstall(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
