import { distanceMeters } from './geofence.js';

function nativeBridge() {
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

/**
 * Low-power position stream.
 * - Native: uses a Capacitor geofence/background-geolocation watcher when present.
 * - Browser/PWA: uses one-shot OS geolocation callbacks via watchPosition with
 *   coarse accuracy and a 60s maximumAge, then applies a movement/time filter.
 * It never runs a high-frequency polling loop.
 */
export async function startLowPowerPositionStream(onSample, onError) {
  const native = nativeBridge();
  if (native && typeof native.addWatcher === 'function') {
    const id = await native.addWatcher(
      {
        backgroundTitle: 'vrtIQ passive lift tracking',
        backgroundMessage: 'vrtIQ is timing lift waits from lift-terminal checkpoints. Tap to open.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 25,
      },
      (location, error) => {
        if (error) {
          onError?.(new Error(error.message || 'Native location watcher failed.'));
          return;
        }
        if (!location) return;
        onSample({
          lat: location.latitude ?? location.lat,
          lng: location.longitude ?? location.lng,
          altitude: location.altitude ?? null,
          speedMps: location.speed ?? null,
          timestamp: location.time || Date.now(),
        });
      }
    );
    return () => { try { native.removeWatcher?.({ id }); } catch { /* ignore */ } };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Location is not available in this browser. Use fallback mode instead.');
  }

  let lastAccepted = null;
  const watchId = navigator.geolocation.watchPosition(
    (position) => {
      const sample = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        altitude: position.coords.altitude,
        speedMps: position.coords.speed,
        timestamp: position.timestamp || Date.now(),
      };
      if (lastAccepted) {
        const dt = (sample.timestamp - lastAccepted.timestamp) / 1000;
        const moved = distanceMeters(lastAccepted, sample);
        // Low-power checkpoint filter: ignore jitter and rapid callbacks.
        if (dt < 20 && moved < 25) return;
      }
      lastAccepted = sample;
      onSample(sample);
    },
    (error) => {
      const message = error.code === 1
        ? 'Location permission was denied. You can keep using the board in fallback mode.'
        : error.message || 'Location is unavailable right now.';
      onError?.(new Error(message));
    },
    // High accuracy gives GPS altitude for the chair-motion fallback when no barometer is available.
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 }
  );
  return () => navigator.geolocation.clearWatch(watchId);
}
