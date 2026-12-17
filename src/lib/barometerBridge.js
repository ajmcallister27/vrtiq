// Capacitor bridge for reading phone barometer samples while riding.

import { Capacitor } from '@capacitor/core';
import { CapacitorBarometer } from '@capgo/capacitor-barometer';

/**
 * Stream phone barometer readings (pressure in hPa) while a rider is on a
 * chair. Returns a stop function, or null when no barometer is available
 * (for example in a phone browser). The caller then falls back to GPS altitude.
 */
export async function startBarometerStream(onPressure, onError) {
  try {
    if (!Capacitor?.isNativePlatform?.()) return null;
    const available = await CapacitorBarometer.isAvailable();
    if (!available?.isAvailable) return null;
    try {
      await CapacitorBarometer.requestPermissions?.();
    } catch {
      // Android needs no permission for the pressure sensor.
    }
    const listener = await CapacitorBarometer.addListener('measurement', (event) => {
      const pressure = Number(event?.pressure);
      if (!Number.isFinite(pressure) || pressure <= 0) return;
      onPressure?.({
        pressureHpa: pressure,
        relativeAltitude: Number.isFinite(Number(event?.relativeAltitude)) ? Number(event.relativeAltitude) : null,
        timestampMs: Date.now(),
      });
    });
    await CapacitorBarometer.startMeasurementUpdates();
    return async () => {
      try { await listener?.remove?.(); } catch { /* ignore */ }
      try { await CapacitorBarometer.stopMeasurementUpdates?.(); } catch { /* ignore */ }
    };
  } catch (error) {
    onError?.(error);
    return null;
  }
}
