import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BROWSER_HIGH_ACCURACY_OPTIONS,
  BROWSER_LOW_POWER_OPTIONS,
  NATIVE_ACCURATE_OPTIONS,
  NATIVE_LOW_POWER_OPTIONS,
  browserGeolocationOptions,
  nativeWatcherOptions,
  shouldAcceptSample,
  startLowPowerPositionStream,
} from '../../src/lib/locationBridge.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('battery-aware location options', () => {
  it('uses slow, balanced native updates with automatic pause outside resorts', () => {
    const options = nativeWatcherOptions(false);
    expect(options).toEqual(NATIVE_LOW_POWER_OPTIONS);
    expect(options.accuracy).toBe('balanced');
    expect(options.intervalMs).toBe(60_000);
    expect(options.distanceFilter).toBe(50);
    expect(options.pauseWhenStationary).toBe(true);
  });

  it('uses accurate, more frequent native updates inside resorts', () => {
    const options = nativeWatcherOptions(true);
    expect(options).toEqual(NATIVE_ACCURATE_OPTIONS);
    expect(options.accuracy).toBe('high');
    expect(options.intervalMs).toBe(10_000);
    expect(options.distanceFilter).toBe(20);
    expect(options.pauseWhenStationary).toBe(false);
  });

  it('uses coarse browser geolocation outside resorts and GPS inside', () => {
    expect(browserGeolocationOptions(false)).toEqual(BROWSER_LOW_POWER_OPTIONS);
    expect(browserGeolocationOptions(false).enableHighAccuracy).toBe(false);
    expect(browserGeolocationOptions(false).maximumAge).toBeGreaterThanOrEqual(60_000);
    expect(browserGeolocationOptions(true)).toEqual(BROWSER_HIGH_ACCURACY_OPTIONS);
    expect(browserGeolocationOptions(true).enableHighAccuracy).toBe(true);
  });

  it('filters rapid GPS jitter but accepts movement and normal updates', () => {
    const first = { lat: 47.435, lng: -121.413, timestamp: 1_000_000 };
    expect(shouldAcceptSample(null, first)).toBe(true);
    // 2 seconds later and about 1 m away: jitter, reject.
    expect(shouldAcceptSample(first, { lat: 47.43501, lng: -121.413, timestamp: 1_002_000 })).toBe(false);
    // 2 seconds later and about 22 m away: real movement, accept.
    expect(shouldAcceptSample(first, { lat: 47.4352, lng: -121.413, timestamp: 1_002_000 })).toBe(true);
    // 8 seconds later at the same spot: accept as a routine low-frequency check.
    expect(shouldAcceptSample(first, { lat: 47.435, lng: -121.413, timestamp: 1_008_000 })).toBe(true);
    expect(shouldAcceptSample(first, { lat: 47.435, lng: -121.413, timestamp: 999_000 })).toBe(false);
  });

  it('passes the options to the native background watcher and filters callbacks', async () => {
    let capturedOptions = null;
    let callback = null;
    const removeWatcher = vi.fn();
    const addWatcher = vi.fn(async (options, watcherCallback) => {
      capturedOptions = options;
      callback = watcherCallback;
      return 'watcher-1';
    });
    vi.stubGlobal('window', {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: { BackgroundGeolocation: { addWatcher, removeWatcher } },
      },
    });
    const samples = [];
    const stop = await startLowPowerPositionStream((sample) => samples.push(sample), () => {}, { highAccuracy: true });
    expect(capturedOptions).toEqual(NATIVE_ACCURATE_OPTIONS);
    callback({ latitude: 47.435, longitude: -121.413, accuracy: 12, speed: 0, time: 1_000_000 }, null);
    callback({ latitude: 47.43501, longitude: -121.413, accuracy: 12, speed: 0, time: 1_002_000 }, null);
    callback({ latitude: 47.4352, longitude: -121.413, accuracy: 12, speed: 0, time: 1_004_000 }, null);
    expect(samples).toHaveLength(2);
    expect(samples[0]).toMatchObject({ lat: 47.435, lng: -121.413, accuracy: 12, timestamp: 1_000_000 });
    stop();
    expect(removeWatcher).toHaveBeenCalledWith({ id: 'watcher-1' });
  });

  it('uses coarse options for the browser watcher outside resorts and passes the sample up', async () => {
    let watchOptions = null;
    let success = null;
    let failure = null;
    const clearWatch = vi.fn();
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', {
      geolocation: {
        watchPosition: vi.fn((onSuccess, onError, options) => {
          success = onSuccess;
          failure = onError;
          watchOptions = options;
          return 7;
        }),
        clearWatch,
      },
    });
    const samples = [];
    const errors = [];
    const stop = await startLowPowerPositionStream((sample) => samples.push(sample), (error) => errors.push(error), { highAccuracy: false });
    expect(watchOptions).toEqual(BROWSER_LOW_POWER_OPTIONS);
    success({ coords: { latitude: 47.435, longitude: -121.413, altitude: 900, accuracy: 80, speed: null }, timestamp: 1_000_000 });
    expect(samples).toHaveLength(1);
    expect(samples[0]).toMatchObject({ lat: 47.435, lng: -121.413, altitude: 900, accuracy: 80 });
    failure({ code: 1, message: 'denied' });
    expect(errors[0].message).toMatch(/permission was denied/i);
    stop();
    expect(clearWatch).toHaveBeenCalledWith(7);
  });
});
