import { describe, expect, it } from 'vitest';
import {
  GeofenceEngine, STATES, distanceToGeometryMeters, eventSummary, geometryBounds, geometryCentroid, liftQueueSide, pointInPolygon, squarePolygonAround,
} from '../../src/lib/geofence.js';

function makeWorld() {
  const resort = {
    id: 'test-resort',
    name: 'Test Ridge',
    perimeter_polygon: squarePolygonAround(-121.43, 47.445, 0.02, 0.015),
  };
  const lift = {
    id: 'test-express',
    resort_id: 'test-resort',
    name: 'Test Express',
    status: 'open',
    queue_entry_geofence: squarePolygonAround(-121.43, 47.441, 0.0005, 0.0003),
    chair_load_geofence: squarePolygonAround(-121.429, 47.4415, 0.0004, 0.0002),
    top_unload_geofence: squarePolygonAround(-121.429, 47.455, 0.001, 0.0006),
  };
  const engine = new GeofenceEngine({ resorts: [resort], lifts: [lift] });
  return { resort, lift, engine };
}

const ENTRY = { lng: -121.445, lat: 47.45 };
const QUEUE = { lng: -121.43, lat: 47.441 };
const LOAD = { lng: -121.429, lat: 47.4415 };
const TOP = { lng: -121.429, lat: 47.455 };
const BASE_ALT = 950;
const T0 = Date.UTC(2026, 0, 10, 15, 0, 0);

function sample(point, offsetSeconds, altitude = BASE_ALT, speedMps = 0, accuracy = null) {
  return { lng: point.lng, lat: point.lat, altitude, timestamp: T0 + offsetSeconds * 1000, speedMps, accuracy };
}

function makeSplitWorld() {
  const resortA = {
    id: 'resort-a',
    name: 'Resort A',
    perimeter_polygon: squarePolygonAround(-121.43, 47.445, 0.005, 0.005),
  };
  const resortB = {
    id: 'resort-b',
    name: 'Resort B',
    perimeter_polygon: squarePolygonAround(-121.41, 47.445, 0.005, 0.005),
  };
  const liftA = {
    id: 'lift-a', resort_id: 'resort-a', name: 'Lift A', status: 'open',
    queue_entry_geofence: squarePolygonAround(-121.432, 47.446, 0.0005, 0.0003),
    chair_load_geofence: squarePolygonAround(-121.431, 47.4463, 0.0004, 0.0002),
    top_unload_geofence: squarePolygonAround(-121.431, 47.448, 0.001, 0.0006),
  };
  const liftB = {
    id: 'lift-b', resort_id: 'resort-b', name: 'Lift B', status: 'open',
    queue_entry_geofence: squarePolygonAround(-121.408, 47.446, 0.0005, 0.0003),
    chair_load_geofence: squarePolygonAround(-121.407, 47.4463, 0.0004, 0.0002),
    top_unload_geofence: squarePolygonAround(-121.407, 47.448, 0.001, 0.0006),
  };
  return {
    engine: new GeofenceEngine({ resorts: [resortA, resortB], lifts: [liftA, liftB] }),
    atA: { lng: -121.432, lat: 47.446 },
    atB: { lng: -121.408, lat: 47.446 },
    gap: { lng: -121.42, lat: 47.445 },
  };
}

function makeOverlappingWorld() {
  const alpha = {
    id: 'alpha',
    name: 'Alpha Peak',
    perimeter_polygon: squarePolygonAround(-121.43, 47.445, 0.02, 0.015),
  };
  const beta = {
    id: 'beta',
    name: 'Beta Basin',
    perimeter_polygon: squarePolygonAround(-121.425, 47.445, 0.02, 0.015),
  };
  const lifts = [
    {
      id: 'alpha-lift', resort_id: 'alpha', name: 'Alpha Lift', status: 'open',
      queue_entry_geofence: squarePolygonAround(-121.435, 47.45, 0.0005, 0.0003),
      chair_load_geofence: squarePolygonAround(-121.434, 47.45, 0.0004, 0.0002),
      top_unload_geofence: squarePolygonAround(-121.434, 47.455, 0.001, 0.0006),
    },
    {
      id: 'beta-lift', resort_id: 'beta', name: 'Beta Lift', status: 'open',
      queue_entry_geofence: squarePolygonAround(-121.42, 47.44, 0.0005, 0.0003),
      chair_load_geofence: squarePolygonAround(-121.419, 47.44, 0.0004, 0.0002),
      top_unload_geofence: squarePolygonAround(-121.419, 47.445, 0.001, 0.0006),
    },
  ];
  return { engine: new GeofenceEngine({ resorts: [alpha, beta], lifts }) };
}

describe('GeoJSON point-in-polygon helpers', () => {
  it('detects interior, exterior, boundary, and hole points', () => {
    const outer = [[-122, 47], [-121, 47], [-121, 48], [-122, 48], [-122, 47]];
    const hole = [[-121.6, 47.4], [-121.4, 47.4], [-121.4, 47.6], [-121.6, 47.6], [-121.6, 47.4]];
    const polygon = { type: 'Polygon', coordinates: [outer, hole] };
    expect(pointInPolygon(-121.8, 47.8, polygon)).toBe(true);
    expect(pointInPolygon(-120.5, 47.8, polygon)).toBe(false);
    expect(pointInPolygon(-121.5, 47.5, polygon)).toBe(false); // inside hole
    expect(pointInPolygon(-122, 47.5, polygon)).toBe(true); // boundary counts as inside
    expect(pointInPolygon(-121.2, 47.5, polygon)).toBe(true);
  });

  it('accepts Polygon, MultiPolygon, Feature, and JSON strings', () => {
    const a = squarePolygonAround(-121, 47, 1, 1);
    const b = squarePolygonAround(-118, 47, 1, 1);
    expect(pointInPolygon(-121, 47, a)).toBe(true);
    expect(pointInPolygon(-121, 47, JSON.stringify(a))).toBe(true);
    expect(pointInPolygon(-121, 47, { type: 'Feature', properties: {}, geometry: a })).toBe(true);
    const multi = { type: 'MultiPolygon', coordinates: [a.coordinates, b.coordinates] };
    expect(pointInPolygon(-118, 47, multi)).toBe(true);
    expect(pointInPolygon(-116, 47, multi)).toBe(false);
    expect(pointInPolygon(NaN, 47, a)).toBe(false);
  });

  it('measures distance to a polygon edge and returns zero inside', () => {
    const square = squarePolygonAround(-121.43, 47.441, 0.0005, 0.0003);
    expect(distanceToGeometryMeters(-121.43, 47.441, square)).toBe(0);
    // About 33 m south of the south edge.
    const distance = distanceToGeometryMeters(-121.43, 47.4404, square);
    expect(distance).toBeGreaterThan(30);
    expect(distance).toBeLessThan(36);
    expect(distanceToGeometryMeters(-121.43, 47.4404, null)).toBe(Infinity);
  });

  it('computes centroid and bounds for regions and starter squares', () => {
    const region = squarePolygonAround(-121.43, 47.445, 0.02, 0.015);
    const centroid = geometryCentroid(region);
    expect(centroid.lng).toBeCloseTo(-121.43, 6);
    expect(centroid.lat).toBeCloseTo(47.445, 6);
    const bounds = geometryBounds(region);
    expect(bounds).toEqual({ minLng: -121.45, maxLng: -121.41, minLat: 47.43, maxLat: 47.46 });
    expect(geometryCentroid(null)).toBeNull();
  });
});

describe('3-zone geofence state machine', () => {
  it('auto-starts a session at resort perimeter entry and runs queue → load → top → downhill', () => {
    const { engine, lift } = makeWorld();
    const outside = engine.process(sample({ lng: -121.5, lat: 47.5 }, 0));
    expect(outside.snapshot.state).toBe(STATES.OUTSIDE_RESORT);
    expect(outside.events).toHaveLength(0);

    const entered = engine.process(sample(ENTRY, 5));
    expect(entered.snapshot.state).toBe(STATES.IN_RESORT);
    expect(entered.snapshot.resort_id).toBe('test-resort');
    expect(entered.events.map((e) => e.type)).toEqual(expect.arrayContaining(['state_transition', 'session_started']));

    const queued = engine.process(sample(QUEUE, 10));
    expect(queued.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(queued.snapshot.lift_id).toBe(lift.id);
    expect(queued.events.find((e) => e.type === 'queue_entered')).toBeTruthy();

    const loaded = engine.process(sample(LOAD, 130, BASE_ALT + 12));
    expect(loaded.snapshot.state).toBe(STATES.RIDING_LIFT);
    const waitEvent = loaded.events.find((e) => e.type === 'wait_observation');
    expect(waitEvent).toMatchObject({ lift_id: 'test-express', wait_seconds: 120, queue_entry_utc: new Date(T0 + 10_000).toISOString() });
    expect(loaded.snapshot.load_utc).toBe(new Date(T0 + 130_000).toISOString());

    const unloaded = engine.process(sample(TOP, 470, 1700, 8.4));
    expect(unloaded.snapshot.state).toBe(STATES.SKIING_DOWNHILL);
    expect(unloaded.events.map((e) => e.type)).toEqual(expect.arrayContaining(['top_unloaded', 'downhill_started']));
    const topEvent = unloaded.events.find((e) => e.type === 'top_unloaded');
    expect(topEvent).toMatchObject({ lift_id: 'test-express', resort_id: 'test-resort', wait_seconds: 120 });
    const downhill = unloaded.events.find((e) => e.type === 'downhill_started');
    expect(downhill.velocity_mps).toBe(8.4);
    expect(unloaded.snapshot.lift_id).toBeNull();
    expect(eventSummary(unloaded.events).join(' | ')).toContain('Top unload reached at Test Express');
  });

  it('discards a walk-away as a false positive and restarts the timer on re-entry', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(QUEUE, 10));
    expect(engine.getSnapshot().state).toBe(STATES.IN_QUEUE);

    const walkedAway = engine.process(sample(ENTRY, 70));
    expect(walkedAway.snapshot.state).toBe(STATES.IN_RESORT);
    expect(walkedAway.snapshot.lift_id).toBeNull();
    expect(walkedAway.snapshot.queue_entry_utc).toBeNull();
    const falsePositive = walkedAway.events.find((e) => e.type === 'queue_exited_false_positive');
    expect(falsePositive).toMatchObject({ lift_id: 'test-express', elapsed_seconds: 60, reason: 'left_queue_without_uphill_load' });
    expect(walkedAway.events.some((e) => e.type === 'wait_observation')).toBe(false);

    // Re-enter the corral: timer must restart at the new timestamp.
    const again = engine.process(sample(QUEUE, 100));
    expect(again.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(again.snapshot.queue_entry_utc).toBe(new Date(T0 + 100_000).toISOString());
    const loaded = engine.process(sample(LOAD, 220, BASE_ALT + 10));
    expect(loaded.events.find((e) => e.type === 'wait_observation').wait_seconds).toBe(120);
  });

  it('tracks rider lift state even when the board marks the lift closed or on hold', () => {
    for (const status of ['closed', 'hold', 'wind_hold']) {
      const { resort, lift } = makeWorld();
      const engine = new GeofenceEngine({ resorts: [resort], lifts: [{ ...lift, status }] });
      engine.process(sample(ENTRY, 0));
      const queued = engine.process(sample(QUEUE, 10));
      expect(queued.snapshot.state).toBe(STATES.IN_QUEUE);
      expect(queued.snapshot.lift_id).toBe('test-express');
      const loaded = engine.process(sample(LOAD, 130, BASE_ALT + 12));
      expect(loaded.snapshot.state).toBe(STATES.RIDING_LIFT);
      expect(loaded.events.some((e) => e.type === 'wait_observation')).toBe(true);
    }
  });

  it('discards the timer after a steady exit from the resort without loading', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(QUEUE, 5));
    // One fix outside the perimeter is held as jitter during the grace period.
    const held = engine.process(sample({ lng: -121.5, lat: 47.5 }, 80));
    expect(held.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(held.snapshot.resort_id).toBe('test-resort');
    expect(held.events.some((e) => e.type === 'resort_exited')).toBe(false);
    // Still outside after the grace period: the session ends and the timer is discarded.
    const left = engine.process(sample({ lng: -121.5, lat: 47.5 }, 115));
    expect(left.snapshot.state).toBe(STATES.OUTSIDE_RESORT);
    expect(left.snapshot.resort_id).toBeNull();
    const falsePositive = left.events.find((e) => e.type === 'queue_exited_false_positive');
    expect(falsePositive.reason).toBe('left_resort_without_loading');
    expect(falsePositive.elapsed_seconds).toBe(110);
    expect(left.events.some((e) => e.type === 'wait_observation')).toBe(false);
  });

  it('holds the resort through brief exits and ignores low-accuracy fixes during a session', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0, BASE_ALT, 0, 15));
    const brief = engine.process(sample({ lng: -121.5, lat: 47.5 }, 10, BASE_ALT, 0, 15));
    expect(brief.snapshot.state).toBe(STATES.IN_RESORT);
    expect(brief.snapshot.resort_id).toBe('test-resort');
    expect(brief.events.some((e) => e.type === 'resort_exited')).toBe(false);
    // Back inside resets the exit timer.
    engine.process(sample(ENTRY, 20, BASE_ALT, 0, 15));
    const briefAgain = engine.process(sample({ lng: -121.5, lat: 47.5 }, 30, BASE_ALT, 0, 15));
    expect(briefAgain.snapshot.state).toBe(STATES.IN_RESORT);
    expect(briefAgain.snapshot.resort_id).toBe('test-resort');
    const backAgain = engine.process(sample(ENTRY, 40, BASE_ALT, 0, 15));
    expect(backAgain.snapshot.state).toBe(STATES.IN_RESORT);
    // A very coarse fix outside does not count toward the grace period.
    const noisy = engine.process(sample({ lng: -121.5, lat: 47.5 }, 80, BASE_ALT, 0, 1500));
    expect(noisy.snapshot.state).toBe(STATES.IN_RESORT);
    expect(noisy.snapshot.resort_id).toBe('test-resort');
    expect(noisy.snapshot.needs_accurate_location).toBe(true);
    const stillInside = engine.process(sample(ENTRY, 90, BASE_ALT, 0, 15));
    expect(stillInside.snapshot.state).toBe(STATES.IN_RESORT);
    expect(stillInside.events.some((e) => e.type === 'resort_exited')).toBe(false);
  });

  it('waits for an accurate fix before entering a resort and asks for GPS near a resort', () => {
    const { engine } = makeWorld();
    const coarse = engine.process(sample(ENTRY, 0, BASE_ALT, 0, 1200));
    expect(coarse.snapshot.state).toBe(STATES.OUTSIDE_RESORT);
    expect(coarse.snapshot.resort_id).toBeNull();
    expect(coarse.snapshot.needs_accurate_location).toBe(true);
    expect(coarse.events.some((e) => e.type === 'session_started')).toBe(false);
    const accurate = engine.process(sample(ENTRY, 10, BASE_ALT, 0, 12));
    expect(accurate.snapshot.state).toBe(STATES.IN_RESORT);
    expect(accurate.snapshot.resort_id).toBe('test-resort');
    expect(accurate.snapshot.needs_accurate_location).toBe(true);
  });

  it('asks for accurate location near a resort but not far away', () => {
    const { engine } = makeWorld();
    // The perimeter's north edge is at lat 47.46. This point is about 110 m north of it.
    const near = engine.process(sample({ lng: -121.43, lat: 47.461 }, 0, BASE_ALT, 0, 40));
    expect(near.snapshot.state).toBe(STATES.OUTSIDE_RESORT);
    expect(near.snapshot.resort_id).toBeNull();
    expect(near.snapshot.needs_accurate_location).toBe(true);
    const far = engine.process(sample({ lng: -121.5, lat: 47.5 }, 10, BASE_ALT, 0, 40));
    expect(far.snapshot.state).toBe(STATES.OUTSIDE_RESORT);
    expect(far.snapshot.needs_accurate_location).toBe(false);
  });

  it('picks the nearest lift when open lift queue zones overlap', () => {
    const { resort } = makeWorld();
    const first = {
      id: 'first-lift', resort_id: 'test-resort', name: 'First Lift', status: 'open',
      queue_entry_geofence: squarePolygonAround(-121.431, 47.441, 0.0025, 0.0005),
      chair_load_geofence: squarePolygonAround(-121.431, 47.4413, 0.0004, 0.0002),
      top_unload_geofence: squarePolygonAround(-121.431, 47.452, 0.001, 0.0006),
    };
    const second = {
      id: 'second-lift', resort_id: 'test-resort', name: 'Second Lift', status: 'open',
      queue_entry_geofence: squarePolygonAround(-121.429, 47.441, 0.0025, 0.0005),
      chair_load_geofence: squarePolygonAround(-121.429, 47.4413, 0.0004, 0.0002),
      top_unload_geofence: squarePolygonAround(-121.429, 47.452, 0.001, 0.0006),
    };
    // Inside both queue zones, but nearer the second lift's center.
    const point = { lng: -121.4292, lat: 47.4411 };
    expect(pointInPolygon(point.lng, point.lat, first.queue_entry_geofence)).toBe(true);
    expect(pointInPolygon(point.lng, point.lat, second.queue_entry_geofence)).toBe(true);
    const engine = new GeofenceEngine({ resorts: [resort], lifts: [first, second] });
    engine.process(sample(ENTRY, 0, BASE_ALT, 0, 15));
    const queued = engine.process(sample(point, 5, BASE_ALT, 0, 15));
    expect(queued.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(queued.snapshot.lift_id).toBe('second-lift');
  });

  it('requires uphill confirmation: stays in queue without altitude gain or uphill velocity, confirms later with altitude gain', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(QUEUE, 10));

    // Slow drift into the chair-load zone with no altitude gain: not confirmed.
    const unconfirmed = engine.process(sample(LOAD, 610, BASE_ALT));
    expect(unconfirmed.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(unconfirmed.events.some((e) => e.type === 'wait_observation')).toBe(false);

    // +5m altitude delta (well above the 5 m threshold over base) confirms loading.
    const confirmed = engine.process(sample(LOAD, 640, BASE_ALT + 10));
    expect(confirmed.snapshot.state).toBe(STATES.RIDING_LIFT);
    const waitEvent = confirmed.events.find((e) => e.type === 'wait_observation');
    expect(waitEvent.wait_seconds).toBe(630);
  });

  it('confirms loading from uphill vector speed alone (> 1.5 m/s toward top terminal)', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(QUEUE, 10));
    // 30 seconds from queue centroid to load centroid: about 1.96 m/s projected toward the top.
    const loaded = engine.process(sample(LOAD, 40, BASE_ALT));
    expect(loaded.snapshot.state).toBe(STATES.RIDING_LIFT);
    const waitEvent = loaded.events.find((e) => e.type === 'wait_observation');
    expect(waitEvent.wait_seconds).toBe(30);
  });

  it('logs a wait under 15 seconds as a walk-on ride without sending a wait report', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(QUEUE, 10));
    const result = engine.process(sample(LOAD, 20, BASE_ALT + 10));
    expect(result.snapshot.state).toBe(STATES.RIDING_LIFT);
    expect(result.events.find((e) => e.type === 'outlier_rejected')).toMatchObject({ reason: 'below_15s', wait_seconds: 10 });
    expect(result.events.some((e) => e.type === 'wait_observation')).toBe(false);
    expect(result.events.find((e) => e.type === 'ride_started')).toMatchObject({ lift_id: 'test-express', wait_seconds: 0 });
  });

  it('rejects waits over 7200 seconds as outliers and returns to IN_RESORT', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(QUEUE, 10));
    const result = engine.process(sample(LOAD, 10 + 7201, BASE_ALT + 50));
    expect(result.snapshot.state).toBe(STATES.IN_RESORT);
    expect(result.events.find((e) => e.type === 'outlier_rejected')).toMatchObject({ reason: 'above_7200s', wait_seconds: 7201 });
    expect(result.events.some((e) => e.type === 'wait_observation')).toBe(false);
  });

  it('accepts the 15s and 7200s boundary values', () => {
    for (const wait of [15, 7200]) {
      const { engine } = makeWorld();
      engine.process(sample(ENTRY, 0));
      engine.process(sample(QUEUE, 10));
      const result = engine.process(sample(LOAD, 10 + wait, BASE_ALT + 20));
      expect(result.snapshot.state).toBe(STATES.RIDING_LIFT);
      expect(result.events.find((e) => e.type === 'wait_observation').wait_seconds).toBe(wait);
    }
  });
});

describe('resort stability with overlapping areas', () => {
  const ALPHA_BASE = { lng: -121.4352, lat: 47.4501 };
  const BETA_BASE = { lng: -121.4202, lat: 47.4401 };

  it('chooses the resort whose lifts are nearest when resort areas overlap', () => {
    const { engine } = makeOverlappingWorld();
    const entered = engine.process(sample(BETA_BASE, 0, BASE_ALT, 0, 15));
    expect(entered.snapshot.resort_id).toBe('beta');
    expect(entered.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(entered.snapshot.lift_id).toBe('beta-lift');
    expect(entered.events.find((e) => e.type === 'session_started')).toMatchObject({ resort_id: 'beta' });
  });

  it('keeps the current resort when fixes briefly sit near the other resort', () => {
    const { engine } = makeOverlappingWorld();
    // Alpha's base is also inside Beta's larger perimeter.
    const entered = engine.process(sample(ALPHA_BASE, 0, BASE_ALT, 0, 15));
    expect(entered.snapshot.resort_id).toBe('alpha');
    const jitter = engine.process(sample(BETA_BASE, 10, BASE_ALT, 0, 15));
    expect(jitter.snapshot.resort_id).toBe('alpha');
    const back = engine.process(sample(ALPHA_BASE, 20, BASE_ALT, 0, 15));
    expect(back.snapshot.resort_id).toBe('alpha');
    expect(back.events.some((e) => e.type === 'session_started')).toBe(false);
  });

  it('switches to a clearly closer overlapping resort only after the grace period', () => {
    const { engine } = makeOverlappingWorld();
    engine.process(sample(ALPHA_BASE, 0, BASE_ALT, 0, 15));
    const first = engine.process(sample(BETA_BASE, 10, BASE_ALT, 0, 15));
    expect(first.snapshot.resort_id).toBe('alpha');
    const stillHeld = engine.process(sample(BETA_BASE, 35, BASE_ALT, 0, 15));
    expect(stillHeld.snapshot.resort_id).toBe('alpha');
    const switched = engine.process(sample(BETA_BASE, 45, BASE_ALT, 0, 15));
    expect(switched.snapshot.resort_id).toBe('beta');
    expect(switched.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(switched.snapshot.lift_id).toBe('beta-lift');
    expect(switched.events.find((e) => e.type === 'session_started')).toMatchObject({ resort_id: 'beta' });
  });
});

describe('resort switch and exit grace periods', () => {
  it('uses one leave timer when fixes alternate between another resort and the gap', () => {
    const { engine, atA, atB, gap } = makeSplitWorld();
    const entered = engine.process(sample(atA, 0, BASE_ALT, 0, 15));
    expect(entered.snapshot.resort_id).toBe('resort-a');
    expect(entered.snapshot.state).toBe(STATES.IN_QUEUE);
    // Alternating samples between resort B and the gap must accumulate toward
    // leaving resort A instead of resetting each other.
    const b1 = engine.process(sample(atB, 10, BASE_ALT, 0, 15));
    expect(b1.snapshot.resort_id).toBe('resort-a');
    const gap1 = engine.process(sample(gap, 20, BASE_ALT, 0, 15));
    expect(gap1.snapshot.resort_id).toBe('resort-a');
    const b2 = engine.process(sample(atB, 30, BASE_ALT, 0, 15));
    expect(b2.snapshot.resort_id).toBe('resort-a');
    // 35 s after first leaving A, in the gap: the session ends and stale lift state clears.
    const gap2 = engine.process(sample(gap, 45, BASE_ALT, 0, 15));
    expect(gap2.snapshot.state).toBe(STATES.OUTSIDE_RESORT);
    expect(gap2.snapshot.resort_id).toBeNull();
    expect(gap2.snapshot.lift_id).toBeNull();
    const falsePositive = gap2.events.find((e) => e.type === 'queue_exited_false_positive');
    expect(falsePositive?.reason).toBe('left_resort_without_loading');
    expect(falsePositive?.elapsed_seconds).toBe(45);
  });

  it('switches to a separate resort after a steady move through the gap', () => {
    const { engine, atA, atB, gap } = makeSplitWorld();
    engine.process(sample(atA, 0, BASE_ALT, 0, 15));
    // Inside B's perimeter but outside A's: held during the grace period.
    const b1 = engine.process(sample(atB, 10, BASE_ALT, 0, 15));
    expect(b1.snapshot.resort_id).toBe('resort-a');
    const gap1 = engine.process(sample(gap, 25, BASE_ALT, 0, 15));
    expect(gap1.snapshot.resort_id).toBe('resort-a');
    const b2 = engine.process(sample(atB, 35, BASE_ALT, 0, 15));
    expect(b2.snapshot.resort_id).toBe('resort-a');
    const b3 = engine.process(sample(atB, 45, BASE_ALT, 0, 15));
    expect(b3.snapshot.resort_id).toBe('resort-b');
    expect(b3.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(b3.snapshot.lift_id).toBe('lift-b');
    expect(b3.events.find((e) => e.type === 'session_started')).toMatchObject({ resort_id: 'resort-b' });
  });
});

describe('left and right queue line detection from the downhill view', () => {
  // The lift runs north from the base. A skier coming down faces south, so the
  // east side of the lift line is on the skier's left and the west side is on
  // the skier's right.
  const LEFT_QUEUE = { lng: -121.4282, lat: 47.441 };
  const RIGHT_QUEUE = { lng: -121.4298, lat: 47.441 };
  const CENTER_QUEUE = { lng: -121.429, lat: 47.441 };

  function makeDualWorld(queueMode = 'dual') {
    const world = makeWorld();
    const lift = {
      ...world.lift,
      queue_mode: queueMode,
      queue_entry_geofence: squarePolygonAround(-121.429, 47.441, 0.0015, 0.0004),
    };
    const engine = new GeofenceEngine({ resorts: [world.resort], lifts: [lift] });
    return { ...world, lift, engine };
  }

  it('classifies points from the skier view going down toward the lift base with a center deadband', () => {
    const { lift } = makeDualWorld();
    expect(liftQueueSide(LEFT_QUEUE, lift)).toBe('left');
    expect(liftQueueSide(RIGHT_QUEUE, lift)).toBe('right');
    expect(liftQueueSide(CENTER_QUEUE, lift)).toBeNull();
    expect(liftQueueSide({ lng: -121.429015, lat: 47.441 }, lift)).toBeNull(); // ~1.1 m from centerline
  });

  it('tags queue events and wait observations with the side for a dual-line lift', () => {
    for (const [point, expectedSide] of [[LEFT_QUEUE, 'left'], [RIGHT_QUEUE, 'right']]) {
      const { engine } = makeDualWorld();
      engine.process(sample(ENTRY, 0));
      const queued = engine.process(sample(point, 10));
      expect(queued.snapshot.queue_side).toBe(expectedSide);
      expect(queued.events.find((e) => e.type === 'queue_entered').queue_side).toBe(expectedSide);
      const loaded = engine.process(sample(LOAD, 130, BASE_ALT + 12));
      const waitEvent = loaded.events.find((e) => e.type === 'wait_observation');
      expect(waitEvent.queue_side).toBe(expectedSide);
      expect(waitEvent.wait_seconds).toBe(120);
      expect(loaded.snapshot.queue_side).toBeNull();
    }
  });

  it('keeps the first clear side while the rider walks a winding corral', () => {
    const { engine } = makeDualWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(LEFT_QUEUE, 10));
    const switched = engine.process(sample(RIGHT_QUEUE, 20));
    expect(switched.snapshot.queue_side).toBe('left');
    expect(switched.events.find((e) => e.type === 'queue_entered')).toBeFalsy();
    const loaded = engine.process(sample(LOAD, 130, BASE_ALT + 12));
    expect(loaded.events.find((e) => e.type === 'wait_observation').queue_side).toBe('left');
  });

  it('leaves the side empty on the centerline and on single-line lifts', () => {
    const center = makeDualWorld();
    center.engine.process(sample(ENTRY, 0));
    const queued = center.engine.process(sample(CENTER_QUEUE, 10));
    expect(queued.snapshot.queue_side).toBeNull();
    expect(queued.events.find((e) => e.type === 'queue_entered').queue_side).toBeNull();
    const loaded = center.engine.process(sample(LOAD, 130, BASE_ALT + 12));
    expect(loaded.events.find((e) => e.type === 'wait_observation').queue_side).toBeNull();

    const single = makeDualWorld('single');
    single.engine.process(sample(ENTRY, 0));
    const singleQueued = single.engine.process(sample(LEFT_QUEUE, 10));
    expect(singleQueued.snapshot.queue_side).toBeNull();
    const singleLoaded = single.engine.process(sample(LOAD, 130, BASE_ALT + 12));
    expect(singleLoaded.events.find((e) => e.type === 'wait_observation').queue_side).toBeNull();
  });
});
