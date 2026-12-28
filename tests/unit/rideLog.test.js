import { beforeEach, describe, expect, it, vi } from 'vitest';

function makeLocalStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
    clear: () => { store.clear(); },
  };
}

describe('local ride log', () => {
  let log;

  beforeEach(async () => {
    vi.resetModules();
    vi.stubGlobal('localStorage', makeLocalStorage());
    log = await import('../../src/lib/rideLog.js');
  });

  it('creates a ride, completes it with auto wait and elevation, and keeps it newest first', () => {
    const first = log.createRide({
      resort_id: 'alpental', resort_name: 'Alpental', lift_id: 'armstrong-express', lift_name: 'Armstrong Express',
      queue_entry_utc: '2026-12-28T17:00:00.000Z', load_utc: '2026-12-28T17:06:00.000Z', wait_seconds: 360,
    });
    expect(first.status).toBe('riding');
    expect(first.wait_source).toBe('auto');
    const done = log.completeRide(first.id, {
      top_unload_utc: '2026-12-28T17:11:00.000Z', ride_seconds: 300, elevation_gain_m: 120,
    });
    expect(done).toMatchObject({ status: 'completed', wait_seconds: 360, ride_seconds: 300, elevation_gain_m: 120 });
    expect(done.detected_ride_seconds).toBe(300);

    const second = log.createRide({
      lift_id: 'chair-2', lift_name: 'Chair 2', source: 'manual', status: 'completed',
      load_utc: '2026-12-28T18:00:00.000Z', top_unload_utc: '2026-12-28T18:05:00.000Z', wait_seconds: 0,
    });
    expect(log.getRidesSnapshot().map((ride) => ride.id)).toEqual([second.id, first.id]);
    expect(log.getActiveRide()).toBeNull();
  });

  it('applies a rider dispute with wait and elevation estimates', () => {
    const ride = log.createRide({
      lift_id: 'armstrong-express', lift_name: 'Armstrong Express', status: 'completed',
      load_utc: '2026-12-28T17:00:00.000Z', wait_seconds: 600, wait_source: 'auto',
      detected_wait_seconds: 600, ride_seconds: 250, detected_ride_seconds: 250,
    });
    const fixed = log.correctRide(ride.id, {
      lift_id: 'chair-2', lift_name: 'Chair 2', wait_seconds: 180, ride_seconds: 420,
      estimated_base_elevation_ft: 3100, estimated_top_elevation_ft: 4340,
      estimate_basis: 'elevation', note: 'Watch showed 1,240 ft climb', source: 'manual',
    });
    expect(fixed).toMatchObject({
      lift_id: 'chair-2', lift_name: 'Chair 2', corrected: true, source: 'manual',
      detected_wait_seconds: 600, wait_seconds: 180, wait_source: 'user',
      detected_ride_seconds: 250, ride_seconds: 420, ride_source: 'user',
      estimated_base_elevation_ft: 3100, estimated_top_elevation_ft: 4340,
      estimated_vertical_feet: 1240, estimate_basis: 'elevation', note: 'Watch showed 1,240 ft climb',
    });
    expect(log.getRidesSnapshot()[0].wait_seconds).toBe(180);
  });

  it('keeps a user wait when the ride finishes and allows deletion', () => {
    const ride = log.createRide({
      lift_id: 'armstrong-express', lift_name: 'Armstrong Express',
      queue_entry_utc: '2026-12-28T17:00:00.000Z', load_utc: '2026-12-28T17:06:00.000Z', wait_seconds: 360,
    });
    log.correctRide(ride.id, { wait_seconds: 240 });
    const done = log.completeRide(ride.id, {
      top_unload_utc: '2026-12-28T17:11:00.000Z', ride_seconds: 300, detected_wait_seconds: 360,
    });
    expect(done.wait_seconds).toBe(240);
    expect(done.wait_source).toBe('user');
    expect(done.detected_wait_seconds).toBe(360);
    expect(log.deleteRide(ride.id)).toBe(true);
    expect(log.getRidesSnapshot()).toEqual([]);
  });

  it('settles an open ride when the page reloads', async () => {
    log.createRide({
      id: 'open-ride', lift_id: 'armstrong-express', lift_name: 'Armstrong Express',
      load_utc: '2026-12-28T17:00:00.000Z', status: 'riding',
    });
    vi.resetModules();
    const reloaded = await import('../../src/lib/rideLog.js');
    const rides = reloaded.getRidesSnapshot();
    expect(rides).toHaveLength(1);
    expect(rides[0]).toMatchObject({ id: 'open-ride', status: 'completed', ended_by: 'app_reload' });
  });

  it('formats waits, durations, clocks, and elevations', () => {
    expect(log.formatWaitSeconds(null)).toBe('Wait not recorded');
    expect(log.formatWaitSeconds(0)).toBe('Walk-on');
    expect(log.formatWaitSeconds(500)).toBe('Waited 8 min 20 sec');
    expect(log.formatDurationSeconds(0)).toBe('0 sec');
    expect(log.formatDurationSeconds(300)).toBe('5 min');
    expect(log.formatElapsedClock(125)).toBe('2:05');
    expect(log.metersToFeet(100)).toBe(328);
  });
});
