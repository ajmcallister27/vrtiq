import { describe, expect, it } from 'vitest';
import {
  GeofenceEngine, STATES, eventSummary, geometryBounds, geometryCentroid, liftQueueSide, pointInPolygon, squarePolygonAround,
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

function sample(point, offsetSeconds, altitude = BASE_ALT, speedMps = 0) {
  return { lng: point.lng, lat: point.lat, altitude, timestamp: T0 + offsetSeconds * 1000, speedMps };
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

  it('ignores queue corrals of closed and held lifts', () => {
    for (const status of ['closed', 'hold', 'wind_hold']) {
      const { resort, lift } = makeWorld();
      const engine = new GeofenceEngine({ resorts: [resort], lifts: [{ ...lift, status }] });
      engine.process(sample(ENTRY, 0));
      const result = engine.process(sample(QUEUE, 10));
      expect(result.snapshot.state).toBe(STATES.IN_RESORT);
      expect(result.snapshot.lift_id).toBeNull();
      expect(result.events.some((e) => e.type === 'queue_entered')).toBe(false);
    }
  });

  it('discards the timer when leaving the resort without loading', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(QUEUE, 5));
    const left = engine.process(sample({ lng: -121.5, lat: 47.5 }, 80));
    expect(left.snapshot.state).toBe(STATES.OUTSIDE_RESORT);
    const falsePositive = left.events.find((e) => e.type === 'queue_exited_false_positive');
    expect(falsePositive.reason).toBe('left_resort_without_loading');
    expect(falsePositive.elapsed_seconds).toBe(75);
    expect(left.events.some((e) => e.type === 'wait_observation')).toBe(false);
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

  it('rejects waits under 15 seconds as outliers and returns to IN_RESORT', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(QUEUE, 10));
    const result = engine.process(sample(LOAD, 20, BASE_ALT + 10));
    expect(result.snapshot.state).toBe(STATES.IN_RESORT);
    expect(result.events.find((e) => e.type === 'outlier_rejected')).toMatchObject({ reason: 'below_15s', wait_seconds: 10 });
    expect(result.events.some((e) => e.type === 'wait_observation')).toBe(false);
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
