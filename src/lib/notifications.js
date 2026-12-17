// Local next-lift notifications. Everything stays on the device; no push
// server or account is involved. Users turn them on from the controls on the
// Lift times page.
import { buildNotificationBody, notificationTitle } from './cues';

export const NOTIFICATIONS_ENABLED_KEY = 'vrtiq_notifications_enabled';

function safeGet(key) {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch { /* ignore */ }
}

function emit() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vrtiq:notifications'));
  }
}

export function notificationsSupported() {
  return typeof window !== 'undefined' && typeof Notification !== 'undefined';
}

export function getNotificationPermission() {
  if (!notificationsSupported()) return 'unsupported';
  try { return Notification.permission; } catch { return 'unsupported'; }
}

export function readNotificationsEnabled() {
  return safeGet(NOTIFICATIONS_ENABLED_KEY) === '1';
}

export function writeNotificationsEnabled(enabled) {
  safeSet(NOTIFICATIONS_ENABLED_KEY, enabled ? '1' : '0');
  emit();
}

export async function requestNotificationPermission() {
  if (!notificationsSupported()) return 'unsupported';
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    const result = await Notification.requestPermission();
    emit();
    return result;
  } catch {
    return 'denied';
  }
}

export async function enableNotifications() {
  const permission = await requestNotificationPermission();
  if (permission !== 'granted') return { enabled: false, permission };
  writeNotificationsEnabled(true);
  return { enabled: true, permission };
}

function iconUrl() {
  try {
    return new URL('pwa-192x192.png', new URL(import.meta.env.BASE_URL || '/', window.location.href)).href;
  } catch {
    return undefined;
  }
}

export function showLocalNotification(title, body, { tag = 'vrtiq-next-lift', data = {} } = {}) {
  if (!readNotificationsEnabled()) return false;
  if (getNotificationPermission() !== 'granted') return false;
  const options = {
    body,
    tag,
    renotify: true,
    icon: iconUrl(),
    badge: iconUrl(),
    data: { url: './', ...data },
  };
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.ready) {
      navigator.serviceWorker.ready
        .then((registration) => registration.showNotification(title, options))
        .catch(() => {
          try { new Notification(title, options); } catch { /* ignore */ }
        });
      return true;
    }
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

export function showNextLiftNotification(primary, { fromLiftName = null, fromResortName = null } = {}) {
  if (!readNotificationsEnabled() || getNotificationPermission() !== 'granted') return false;
  const title = notificationTitle(primary);
  const adjusted = primary
    ? { ...primary, from_resort_name: primary.from_resort_name || primary.source_resort_name || fromResortName || null }
    : primary;
  const body = buildNotificationBody(adjusted, { fromLiftName, fromResortName });
  return showLocalNotification(title, body, { tag: 'vrtiq-next-lift' });
}

export function showTestNotification() {
  return showLocalNotification(
    'vrtIQ notifications are on',
    'You will get a quiet alert with the best next lift when you reach the top.',
    { tag: 'vrtiq-notifications-on' }
  );
}
