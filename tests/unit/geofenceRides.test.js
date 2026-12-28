import { describe, expect, it } from 'vitest';
import {
  GeofenceEngine, STATES, geometryCentroid, squarePolygonAround,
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

describe('improved lift ride detection and rider fixes', () => {
  it('starts a ride directly from the load zone without a queue-zone hit', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    expect(engine.getSnapshot().state).toBe(STATES.IN_RESORT);
    const loaded = engine.process(sample(LOAD, 30, BASE_ALT + 10));
    expect(loaded.snapshot.state).toBe(STATES.RIDING_LIFT);
    expect(loaded.snapshot.lift_id).toBe('test-express');
    const started = loaded.events.find((event) => event.type === 'ride_started');
    expect(started).toMatchObject({ lift_id: 'test-express', wait_seconds: null, detected: 'load' });
    const topped = engine.process(sample(TOP, 330, BASE_ALT + 300, 5));
    const unloaded = topped.events.find((event) => event.type === 'top_unloaded');
    expect(unloaded).toMatchObject({ lift_id: 'test-express', ride_seconds: 300, wait_seconds: null });
    expect(unloaded.elevation_gain_m).toBeGreaterThanOrEqual(290);
  });

  it('detects a ride mid-line from uphill movement along the lift corridor', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    // Two samples part-way up the line, outside both terminal zones.
    const mid1 = { lng: -121.4288, lat: 47.446 };
    const mid2 = { lng: -121.4288, lat: 47.4485 };
    const first = engine.process(sample(mid1, 60, BASE_ALT + 40));
    expect(first.snapshot.state).toBe(STATES.IN_RESORT);
    const second = engine.process(sample(mid2, 90, BASE_ALT + 120));
    expect(second.snapshot.state).toBe(STATES.RIDING_LIFT);
    const started = second.events.find((event) => event.type === 'ride_started');
    expect(started).toMatchObject({ lift_id: 'test-express', wait_seconds: null, detected: 'corridor' });
    // Near the top of the line, just outside the small top polygon, still unloads.
    const nearTop = { lng: -121.429, lat: 47.4543 };
    const topped = engine.process(sample(nearTop, 360, BASE_ALT + 600, 5));
    expect(topped.snapshot.state).not.toBe(STATES.RIDING_LIFT);
    expect(topped.events.some((event) => event.type === 'top_unloaded')).toBe(true);
  });

  it('keeps a rider-set queue timer through GPS drift and loads with the measured wait', () => {
    const { engine } = makeWorld();
    const queued = engine.startManualState('test-express', { phase: 'queue', atMs: T0, altitude: BASE_ALT });
    expect(queued.snapshot).toMatchObject({ state: STATES.IN_QUEUE, lift_id: 'test-express', manual: true });
    // Drift far outside the queue polygon must not drop the rider-set timer.
    const drift = engine.process(sample(ENTRY, 60, BASE_ALT));
    expect(drift.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(drift.snapshot.manual).toBe(true);
    const loaded = engine.process(sample(LOAD, 180, BASE_ALT + 12));
    expect(loaded.snapshot.state).toBe(STATES.RIDING_LIFT);
    const wait = loaded.events.find((event) => event.type === 'wait_observation');
    expect(wait).toMatchObject({ lift_id: 'test-express', wait_seconds: 180, manual: true });
  });

  it('lets a user put themselves on a chair, finish early, and clear a wrong detection', () => {
    const { engine } = makeWorld();
    const riding = engine.startManualState('test-express', { phase: 'riding', atMs: T0, altitude: BASE_ALT });
    expect(riding.snapshot).toMatchObject({ state: STATES.RIDING_LIFT, lift_id: 'test-express', manual: true });
    expect(riding.events.find((event) => event.type === 'ride_started')).toMatchObject({ manual: true, detected: 'manual' });
    engine.process(sample(LOAD, 60, BASE_ALT + 120));
    expect(engine.getSnapshot().ride_gain_m).toBe(120);
    const finished = engine.finishCurrentRide({ atMs: T0 + 240_000 });
    expect(finished.snapshot.state).toBe(STATES.IN_RESORT);
    const top = finished.events.find((event) => event.type === 'top_unloaded');
    expect(top).toMatchObject({ lift_id: 'test-express', ride_seconds: 240, reason: 'user_finished' });
    expect(top.elevation_gain_m).toBe(120);

    engine.startManualState('test-express', { phase: 'riding', atMs: T0 + 300_000 });
    const cleared = engine.clearCurrentState({ atMs: T0 + 310_000 });
    expect(cleared.snapshot).toMatchObject({ state: STATES.IN_RESORT, lift_id: null, manual: false });
    expect(cleared.events.some((event) => event.type === 'ride_cancelled')).toBe(true);
  });

  it('releases a ride that missed the top terminal after a generous timeout', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0));
    engine.process(sample(LOAD, 30, BASE_ALT + 10));
    expect(engine.getSnapshot().state).toBe(STATES.RIDING_LIFT);
    // More than 2.5x the default 5-minute ride time, with no top fix.
    const stillRiding = engine.process(sample({ lng: -121.429, lat: 47.448 }, 600, BASE_ALT + 200, 3));
    expect(stillRiding.snapshot.state).toBe(STATES.RIDING_LIFT);
    const timedOut = engine.process(sample({ lng: -121.429, lat: 47.448 }, 800, BASE_ALT + 200, 3));
    expect(timedOut.snapshot.state).toBe(STATES.IN_RESORT);
    expect(timedOut.events.find((event) => event.type === 'ride_ended')).toMatchObject({
      lift_id: 'test-express', reason: 'timeout', ride_seconds: null,
    });
  });

  it('starts a queue timer just outside the queue polygon, but not inside the load zone', () => {
    const { engine, resort, lift } = makeWorld();
    const extended = {
      ...lift,
      queue_entry_geofence: squarePolygonAround(-121.43, 47.441, 0.0002, 0.0001),
    };
    const engine2 = new GeofenceEngine({ resorts: [resort], lifts: [extended] });
    engine2.process(sample(ENTRY, 0));
    // ~28 m downhill of the queue center: outside the small polygon, inside the catch radius.
    const justOutside = { lng: -121.43, lat: 47.44075 };
    const queued = engine2.process(sample(justOutside, 10));
    expect(queued.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(queued.snapshot.lift_id).toBe('test-express');

    // A point in the load zone is not treated as a queue entry.
    const { engine: loadEngine } = makeWorld();
    loadEngine.process(sample(ENTRY, 0));
    const atLoad = loadEngine.process(sample(LOAD, 5));
    expect(atLoad.snapshot.state).not.toBe(STATES.IN_QUEUE);
    expect(engine).toBeTruthy();
    expect(geometryCentroid(extended.queue_entry_geofence).lng).toBeCloseTo(-121.43, 5);
  });

  it('starts the wait timer when a rider slows near the bottom outside the queue polygon', () => {
    const { engine: _unused, resort, lift } = makeWorld();
    const compact = { ...lift, queue_entry_geofence: squarePolygonAround(-121.43, 47.441, 0.0002, 0.0001) };
    const engine = new GeofenceEngine({ resorts: [resort], lifts: [compact] });
    engine.process(sample(ENTRY, 0, BASE_ALT, 0, 10));
    // About 61 m downhill of the queue edge, inside the 80 m catch area.
    const tail = { lng: -121.43, lat: 47.44035 };
    const queued = engine.process(sample(tail, 10, BASE_ALT, 0.6, 10));
    expect(queued.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(queued.snapshot.lift_id).toBe('test-express');
    expect(queued.events.find((event) => event.type === 'queue_entered')).toMatchObject({
      detected: 'slow_near_base',
      queue_entry_utc: new Date(T0 + 10_000).toISOString(),
    });
    // Shuffle toward the corral, then load. The wait counts from the first slow fix.
    engine.process(sample({ lng: -121.43, lat: 47.4408 }, 70, BASE_ALT, 0.7, 10));
    engine.process(sample({ lng: -121.43, lat: 47.441 }, 130, BASE_ALT, 0.6, 10));
    const loaded = engine.process(sample(LOAD, 200, BASE_ALT + 10, 2, 10));
    expect(loaded.snapshot.state).toBe(STATES.RIDING_LIFT);
    expect(loaded.events.find((event) => event.type === 'wait_observation')).toMatchObject({ wait_seconds: 190 });
  });

  it('does not start a queue timer for fast riders or slow riders far from the bottom', () => {
    const { resort, lift } = makeWorld();
    const compact = { ...lift, queue_entry_geofence: squarePolygonAround(-121.43, 47.441, 0.0002, 0.0001) };
    const engine = new GeofenceEngine({ resorts: [resort], lifts: [compact] });
    engine.process(sample(ENTRY, 0, BASE_ALT, 0, 10));
    const tail = { lng: -121.43, lat: 47.44035 };
    const fast = engine.process(sample(tail, 10, BASE_ALT, 4, 10));
    expect(fast.snapshot.state).toBe(STATES.IN_RESORT);
    expect(fast.events.some((event) => event.type === 'queue_entered')).toBe(false);
    // About 100 m downhill of the queue edge, outside the 80 m catch area.
    const far = { lng: -121.43, lat: 47.44 };
    const slowFar = engine.process(sample(far, 20, BASE_ALT, 0.4, 10));
    expect(slowFar.snapshot.state).toBe(STATES.IN_RESORT);
    expect(slowFar.events.some((event) => event.type === 'queue_entered')).toBe(false);
  });

  it('backs the wait start up to the first fix when speed is missing and the next fix is slow', () => {
    const { resort, lift } = makeWorld();
    const compact = { ...lift, queue_entry_geofence: squarePolygonAround(-121.43, 47.441, 0.0002, 0.0001) };
    const engine = new GeofenceEngine({ resorts: [resort], lifts: [compact] });
    const tail = { lng: -121.43, lat: 47.44035 };
    const first = engine.process(sample(tail, 0, BASE_ALT, null, 10));
    expect(first.snapshot.state).toBe(STATES.IN_RESORT);
    const queued = engine.process(sample({ lng: -121.43, lat: 47.4405 }, 10, BASE_ALT, 0.5, 10));
    expect(queued.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(queued.events.find((event) => event.type === 'queue_entered')).toMatchObject({
      detected: 'slow_near_base',
      queue_entry_utc: new Date(T0).toISOString(),
    });
    const loaded = engine.process(sample(LOAD, 100, BASE_ALT + 10, 0.5, 10));
    expect(loaded.snapshot.state).toBe(STATES.RIDING_LIFT);
    expect(loaded.events.find((event) => event.type === 'wait_observation').wait_seconds).toBe(100);
  });

  it('keeps the wait timer through a brief GPS jump outside the queue', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0, BASE_ALT, 0, 10));
    engine.process(sample(QUEUE, 10, BASE_ALT, 0.4, 10));
    const jump = engine.process(sample(ENTRY, 25, BASE_ALT, 0, 10));
    expect(jump.snapshot.state).toBe(STATES.IN_QUEUE);
    expect(jump.snapshot.queue_entry_utc).toBe(new Date(T0 + 10_000).toISOString());
    expect(jump.events.some((event) => event.type === 'queue_exited_false_positive')).toBe(false);
    engine.process(sample(QUEUE, 40, BASE_ALT, 0.4, 10));
    const loaded = engine.process(sample(LOAD, 130, BASE_ALT + 10, 2, 10));
    expect(loaded.snapshot.state).toBe(STATES.RIDING_LIFT);
    expect(loaded.events.find((event) => event.type === 'wait_observation')).toMatchObject({ wait_seconds: 120 });
  });

  it('drops the old queue timer when altitude rises above the lift base and stays there', () => {
    const { resort, lift } = makeWorld();
    const compact = { ...lift, queue_entry_geofence: squarePolygonAround(-121.43, 47.441, 0.0002, 0.0001) };
    const engine = new GeofenceEngine({ resorts: [resort], lifts: [compact] });
    const tail = { lng: -121.43, lat: 47.44035 };
    const queued = engine.process(sample(tail, 10, BASE_ALT, 0.5, 10));
    expect(queued.snapshot.state).toBe(STATES.IN_QUEUE);
    // 30 m higher: the rider is above the bottom, so slow speed no longer holds the queue.
    const risen = engine.process(sample(tail, 20, BASE_ALT + 30, 0.5, 10));
    expect(risen.snapshot.state).toBe(STATES.IN_QUEUE);
    const afterGrace = engine.process(sample(tail, 40, BASE_ALT + 35, 0.5, 10));
    expect(afterGrace.events.find((event) => event.type === 'queue_exited_false_positive')).toMatchObject({
      lift_id: 'test-express', elapsed_seconds: 30, reason: 'left_queue_without_uphill_load',
    });
    // A slow fix at that spot starts a fresh timer instead of keeping the stale wait.
    expect(afterGrace.snapshot.queue_entry_utc).toBe(new Date(T0 + 40_000).toISOString());
  });

  it('switches to another lift when the rider enters its mapped queue', () => {
    const { resort, lift } = makeWorld();
    const liftA = { ...lift, queue_entry_geofence: squarePolygonAround(-121.43, 47.441, 0.0002, 0.0001) };
    const liftB = {
      ...lift,
      id: 'second-express',
      name: 'Second Express',
      queue_entry_geofence: squarePolygonAround(-121.4284, 47.441, 0.0002, 0.0001),
      chair_load_geofence: squarePolygonAround(-121.4278, 47.4415, 0.0004, 0.0002),
      top_unload_geofence: squarePolygonAround(-121.4278, 47.455, 0.001, 0.0006),
    };
    const engine = new GeofenceEngine({ resorts: [resort], lifts: [liftA, liftB] });
    engine.process(sample(ENTRY, 0, BASE_ALT, 0, 10));
    const inA = engine.process(sample(QUEUE, 10, BASE_ALT, 0.5, 10));
    expect(inA.snapshot).toMatchObject({ state: STATES.IN_QUEUE, lift_id: 'test-express' });
    // Enter lift B's mapped queue, still inside lift A's wide hold radius.
    const switched = engine.process(sample({ lng: -121.4284, lat: 47.441 }, 25, BASE_ALT, 0.5, 10));
    expect(switched.snapshot).toMatchObject({ state: STATES.IN_QUEUE, lift_id: 'second-express' });
    expect(switched.events.find((event) => event.type === 'queue_exited_false_positive')).toMatchObject({
      lift_id: 'test-express', reason: 'moved_to_other_lift',
    });
    expect(switched.events.find((event) => event.type === 'queue_entered')).toMatchObject({
      lift_id: 'second-express', queue_entry_utc: new Date(T0 + 25_000).toISOString(),
    });
  });

  it('estimates load time from corridor speed when the load zone is missed', () => {
    const { engine } = makeWorld();
    engine.process(sample(ENTRY, 0, BASE_ALT, 0, 10));
    engine.process(sample(QUEUE, 10, BASE_ALT, 0, 10));
    // Reach the chair-load line at t=100 s with no uphill confirmation yet.
    const baseLine = { lng: -121.429, lat: 47.4415 };
    const atBase = engine.process(sample(baseLine, 100, BASE_ALT, 0, 10));
    expect(atBase.snapshot.state).toBe(STATES.IN_QUEUE);
    // Next fix is about 77 m up the line, 30 s later. The wait ends at load time, not here.
    const loaded = engine.process(sample({ lng: -121.429, lat: 47.4422 }, 130, BASE_ALT, 2.6, 10));
    expect(loaded.snapshot.state).toBe(STATES.RIDING_LIFT);
    const wait = loaded.events.find((event) => event.type === 'wait_observation');
    expect(wait).toBeTruthy();
    expect(wait.wait_seconds).toBe(90);
    const loadMs = new Date(wait.load_utc).getTime();
    expect(Math.abs(loadMs - (T0 + 100_000))).toBeLessThan(1000);
  });
});
