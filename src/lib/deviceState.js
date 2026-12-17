// Device helpers and storage for offline, battery, low-data, and API errors.

export const SIM_OFFLINE_KEY = 'vrtiq_sim_offline';
export const SIM_BATTERY_KEY = 'vrtiq_sim_battery';
export const AUDIO_ENABLED_KEY = 'vrtiq_audio_enabled';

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
  } catch {
    // Storage can be unavailable in private or embedded contexts.
  }
}

export function readSimulatedOffline() {
  return safeGet(SIM_OFFLINE_KEY) === '1';
}

export function writeSimulatedOffline(value) {
  safeSet(SIM_OFFLINE_KEY, value ? '1' : '0');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vrtiq:device-change', { detail: { simulatedOffline: Boolean(value) } }));
  }
}

export function readSimulatedBattery() {
  const raw = safeGet(SIM_BATTERY_KEY);
  if (raw === null || raw === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : null;
}

export function writeSimulatedBattery(level) {
  safeSet(SIM_BATTERY_KEY, level === null || level === undefined ? null : String(level));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vrtiq:device-change', { detail: { simulatedBattery: level } }));
  }
}

export function readAudioEnabled() {
  const raw = safeGet(AUDIO_ENABLED_KEY);
  return raw === '1';
}

export function writeAudioEnabled(value) {
  safeSet(AUDIO_ENABLED_KEY, value ? '1' : '0');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vrtiq:device-change', { detail: { audioEnabled: Boolean(value) } }));
  }
}

export function isOfflineNow() {
  if (readSimulatedOffline()) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return false;
}

// Slow or data-saving connections: slow down background refreshes.
export function prefersLowData() {
  try {
    const connection = typeof navigator !== 'undefined' ? navigator.connection : null;
    if (!connection) return false;
    if (connection.saveData) return true;
    return ['slow-2g', '2g', '3g'].includes(String(connection.effectiveType || ''));
  } catch {
    return false;
  }
}

// Skip large automatic downloads (the voice model) on mobile data, slow links,
// or when the browser asks to save data. User taps still load the voice.
export function prefersMeteredNetwork() {
  try {
    const connection = typeof navigator !== 'undefined' ? navigator.connection : null;
    if (!connection) return false;
    if (prefersLowData()) return true;
    return connection.type === 'cellular';
  } catch {
    return false;
  }
}

export class OfflineError extends Error {
  constructor(message = 'You are offline. Cached mountain data will be used.') {
    super(message);
    this.name = 'OfflineError';
    this.code = 'offline';
    this.isOffline = true;
  }
}

export class ApiError extends Error {
  constructor(message, status = 500, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}
