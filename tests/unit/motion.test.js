import { describe, expect, it } from 'vitest';
import {
  ChairMotionTracker, emptyMotionSnapshot, pressureHpaToAltitudeMeters, verticalSlopeMps,
} from '../../src/lib/motion.js';

function feedClimb(tracker, startMs, durationMs, startAlt = 0, speed = 2) {
  let snapshot = tracker.getSnapshot();
  for (let t = 0; t <= durationMs; t += 500) {
    snapshot = tracker.addSample({
      altitudeMeters: startAlt + (t / 1000) * speed,
      timestampMs: startMs + t,
      source: 'barometer',
    });
  }
  return snapshot;
}

describe('phone chair motion tracker', () => {
  it('converts barometric pressure to altitude', () => {
    expect(pressureHpaToAltitudeMeters(1013.25)).toBeCloseTo(0, 1);
    expect(pressureHpaToAltitudeMeters(1000)).toBeGreaterThan(100);
    // Lower pressure means higher altitude.
    expect(pressureHpaToAltitudeMeters(1000) - pressureHpaToAltitudeMeters(1003)).toBeGreaterThan(20);
    expect(pressureHpaToAltitudeMeters(0)).toBeNull();
    expect(pressureHpaToAltitudeMeters(null)).toBeNull();
  });

  it('computes vertical speed from altitude samples', () => {
    expect(verticalSlopeMps([
      { altitudeMeters: 0, timestampMs: 0 },
      { altitudeMeters: 10, timestampMs: 5000 },
    ])).toBeCloseTo(2, 5);
    expect(verticalSlopeMps([{ altitudeMeters: 0, timestampMs: 0 }])).toBeNull();
  });

  it('reports moving on a climb, stopped after a flat pause, and moving again', () => {
    const tracker = new ChairMotionTracker({ source: 'barometer' });
    let snapshot = feedClimb(tracker, 0, 6000, 0, 2);
    expect(snapshot).toMatchObject({ state: 'moving', source: 'barometer' });
    expect(snapshot.vertical_speed_mps).toBeCloseTo(2, 1);

    const stopStart = 6500;
    let last = snapshot;
    for (let t = 0; t <= 20000; t += 500) {
      last = tracker.addSample({ altitudeMeters: 12, timestampMs: stopStart + t, source: 'barometer' });
    }
    expect(last.state).toBe('stopped');
    expect(last.for_seconds).toBeGreaterThanOrEqual(12);
    expect(Math.abs(last.vertical_speed_mps)).toBeLessThan(0.4);

    last = feedClimb(tracker, stopStart + 20500, 6000, 12, 2);
    expect(last.state).toBe('moving');
    expect(last.vertical_speed_mps).toBeCloseTo(2, 1);
  });

  it('reports stopped when barometer pressure stays flat', () => {
    const tracker = new ChairMotionTracker({ source: 'barometer' });
    let last = tracker.getSnapshot();
    const pressureAt = (altitudeMeters) => 1013.25 * Math.pow(1 - altitudeMeters / 44330, 5.255);
    for (let t = 0; t <= 6000; t += 500) {
      last = tracker.addSample({ pressureHpa: pressureAt((t / 1000) * 2), timestampMs: t, source: 'barometer' });
    }
    expect(last.state).toBe('moving');

    const heldPressure = pressureAt(12);
    for (let t = 6500; t <= 26500; t += 500) {
      last = tracker.addSample({ pressureHpa: heldPressure, timestampMs: t, source: 'barometer' });
    }
    expect(last.state).toBe('stopped');
  });

  it('ignores samples from another source and starts unknown', () => {
    const tracker = new ChairMotionTracker({ source: 'barometer' });
    expect(emptyMotionSnapshot()).toEqual({ state: 'unknown', source: null, vertical_speed_mps: 0, for_seconds: 0, updated_at: null });
    const snapshot = tracker.addSample({ altitudeMeters: 100, timestampMs: 1000, source: 'gps' });
    expect(snapshot.state).toBe('unknown');
    expect(tracker.samples).toHaveLength(0);
  });
});
