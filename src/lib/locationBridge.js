// Native and browser location bridge that feeds the lift geofence state machine.

import { distanceMeters } from './geofence.js';

export function nativeBridge() {
  if (typeof window === 'undefined') return null;
  const capacitor = window.Capacitor;
  if (!capacitor?.isNativePlatform?.()) return null;
  // Capacitor registers native plugins in the global Plugins proxy. The
  // background-geolocation package is native-only, so it is not imported into
  // the browser bundle.
  return capacitor.Plugins?.BackgroundGeolocation
    || capacitor.Plugins?.GeofenceTracker
    || capacitor.Plugins?.Geofence
    || capacitor.Plugins?.Geolocation
    || null;
}

export function isNativeLocationAvailable() {
  const native = nativeBridge();
  return Boolean(native && typeof native.addWatcher === 'function');
}

// Native background tracking is adaptive. Outside a resort the watcher uses
// coarse, slow fixes and pauses when the phone is still. Near and inside a
// resort it switches to accurate 10 s / 20 m fixes for lift-terminal timing.
// The native background-geolocation plugin is patched to read these options.
const NATIVE_COMMON_OPTIONS = {
  backgroundTitle: 'vrtIQ lift timing',
  backgroundMessage: 'Timing lift waits in the background. Tap to open.',
  requestPermissions: true,
  stale: false,
};
export const NATIVE_LOW_POWER_OPTIONS = Object.freeze({
  ...NATIVE_COMMON_OPTIONS,
  distanceFilter: 50,
  intervalMs: 60_000,
  accuracy: 'balanced',
  pauseWhenStationary: true,
});
export const NATIVE_ACCURATE_OPTIONS = Object.freeze({
  ...NATIVE_COMMON_OPTIONS,
  distanceFilter: 20,
  intervalMs: 10_000,
  accuracy: 'high',
  pauseWhenStationary: false,
});

// Browser/PWA geolocation presets. Outside a resort the app asks for coarse
// network location; near and inside a resort it asks for GPS accuracy.
export const BROWSER_LOW_POWER_OPTIONS = Object.freeze({
  enableHighAccuracy: false,
  maximumAge: 60_000,
  timeout: 30_000,
});

export const BROWSER_HIGH_ACCURACY_OPTIONS = Object.freeze({
  enableHighAccuracy: true,
  maximumAge: 15_000,
  timeout: 30_000,
});

// Ignore rapid GPS jitter. Real movement of 12 m or any sample older than 5 s
// is accepted, so lift queue entry and unload checks stay accurate.
export const SAMPLE_FILTER = Object.freeze({
  minIntervalMs: 5_000,
  minDistanceMeters: 12,
});

export function nativeWatcherOptions(highAccuracy = false) {
  return highAccuracy ? { ...NATIVE_ACCURATE_OPTIONS } : { ...NATIVE_LOW_POWER_OPTIONS };
}

export function browserGeolocationOptions(highAccuracy = false) {
  return highAccuracy ? { ...BROWSER_HIGH_ACCURACY_OPTIONS } : { ...BROWSER_LOW_POWER_OPTIONS };
}

export function shouldAcceptSample(previous, sample, options = SAMPLE_FILTER) {
  if (!previous) return true;
  const dt = Number(sample?.timestamp ?? 0) - Number(previous.timestamp ?? 0);
  if (!Number.isFinite(dt) || dt < 0) return false;
  if (dt >= options.minIntervalMs) return true;
  const moved = distanceMeters(previous, sample);
  return !Number.isFinite(moved) || moved >= options.minDistanceMeters;
}

/**
 * Low-power position stream.
 * - Native: uses the patched background-geolocation watcher with balanced
 *   accuracy, a 10 s interval, a 25 m displacement filter, and automatic pause
 *   when stationary on iOS. It keeps running while the app is in the background.
 * - Browser/PWA: uses watchPosition with a dynamic preset (coarse outside a
 *   resort, GPS inside it) and ignores rapid jitter. It never polls in a loop.
 */
export async function startLowPowerPositionStream(onSample, onError, { highAccuracy = false } = {}) {
  let lastAccepted = null;
  const native = nativeBridge();
  if (native && typeof native.addWatcher === 'function') {
    const id = await native.addWatcher(
      nativeWatcherOptions(highAccuracy),
      (location, error) => {
        if (error) {
          onError?.(new Error(error.message || 'Native location watcher failed.'));
          return;
        }
        if (!location) return;
        const sample = {
          lat: location.latitude ?? location.lat,
          lng: location.longitude ?? location.lng,
          altitude: location.altitude ?? null,
          accuracy: location.accuracy ?? null,
          speedMps: location.speed ?? null,
          timestamp: location.time || Date.now(),
        };
        if (!shouldAcceptSample(lastAccepted, sample)) return;
        lastAccepted = sample;
        onSample(sample);
      }
    );
    return () => { try { native.removeWatcher?.({ id }); } catch { /* ignore */ } };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Location is not available in this browser. Use fallback mode instead.');
  }

  const watchId = navigator.geolocation.watchPosition(
    (position) => {
      const sample = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        altitude: position.coords.altitude,
        accuracy: position.coords.accuracy,
        speedMps: position.coords.speed,
        timestamp: position.timestamp || Date.now(),
      };
      if (!shouldAcceptSample(lastAccepted, sample)) return;
      lastAccepted = sample;
      onSample(sample);
    },
    (error) => {
      const message = error.code === 1
        ? 'Location permission was denied. You can keep using the board in fallback mode.'
        : error.message || 'Location is unavailable right now.';
      onError?.(new Error(message));
    },
    browserGeolocationOptions(highAccuracy)
  );
  return () => navigator.geolocation.clearWatch(watchId);
}
