// Helpers for asking the native app for "Allow all the time" location access.
// Browsers and installed PWAs cannot read location while closed, so the web
// flow explains that limit instead of promising background tracking.

import { isNativeLocationAvailable, nativeBridge } from './locationBridge';

export function isNativeBackgroundSupported() {
  return isNativeLocationAvailable();
}

export async function getBackgroundLocationState() {
  if (!isNativeLocationAvailable()) {
    return { native: false, granted: false, mode: 'browser' };
  }
  const native = nativeBridge();
  if (native && typeof native.checkBackgroundLocation === 'function') {
    try {
      const result = await native.checkBackgroundLocation();
      return { native: true, granted: Boolean(result?.granted), mode: result?.granted ? 'always' : 'foreground_only' };
    } catch {
      return { native: true, granted: false, mode: 'unknown' };
    }
  }
  return { native: true, granted: null, mode: 'unknown' };
}

export async function requestBackgroundLocationAccess() {
  if (!isNativeLocationAvailable()) {
    return { native: false, granted: false, mode: 'browser', opened_settings: false };
  }
  const native = nativeBridge();
  if (native && typeof native.requestBackgroundLocation === 'function') {
    try {
      const result = await native.requestBackgroundLocation();
      return { native: true, opened_settings: Boolean(result?.opened_settings), granted: Boolean(result?.granted), mode: result?.mode || null };
    } catch (error) {
      return { native: true, granted: false, error: error?.message || 'Could not open location settings.' };
    }
  }
  if (native && typeof native.openSettings === 'function') {
    try {
      await native.openSettings();
      return { native: true, granted: false, opened_settings: true };
    } catch (error) {
      return { native: true, granted: false, error: error?.message || 'Could not open settings.' };
    }
  }
  return { native: true, granted: false, error: 'Background location settings are not available on this build.' };
}

export async function openLocationSettings() {
  const native = nativeBridge();
  if (native && typeof native.openSettings === 'function') {
    try { await native.openSettings(); return true; } catch { return false; }
  }
  return false;
}
