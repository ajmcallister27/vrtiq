import { describe, expect, it } from 'vitest';
import {
  AUTO_STATUS_TTL_MINUTES, CLOSED_AFTER_STOPPED_SECONDS, HOLD_AFTER_STOPPED_SECONDS, MOTION_FRESH_SECONDS,
  aggregateMotionReports, deriveLiftOperatingState, serializeLiftOperating, summarizeRideEvidence,
} from '../../backend/server/lib/liftStatus.js';

const NOW = new Date('2026-12-16T18:00:00.000Z');
const iso = (offsetSeconds = 0) => new Date(NOW.getTime() + offsetSeconds * 1000).toISOString();

describe('lift status from phone motion', () => {
  it('aggregates fresh reports: moving wins and stale or old reports are ignored', () => {
    const reports = [
      { motion_state: 'stopped', motion_source: 'gps', motion_at: iso(-10), motion_seconds: 60 },
      { motion_state: 'moving', motion_source: 'barometer', motion_at: iso(-5), motion_seconds: 3 },
      { motion_state: 'stopped', motion_source: 'barometer', motion_at: iso(-MOTION_FRESH_SECONDS - 10), motion_seconds: 100 },
    ];
    expect(aggregateMotionReports(reports, { now: NOW })).toMatchObject({
      fresh: true, motion_state: 'moving', motion_source: 'barometer', motion_reported_at: iso(-5),
    });
    expect(aggregateMotionReports([], { now: NOW })).toMatchObject({ fresh: false, motion_state: 'unknown', motion_source: null });

    // Reports at or before the last operator status change are ignored.
    const afterChange = aggregateMotionReports(reports, { now: NOW, declaredAt: iso(-4) });
    expect(afterChange).toMatchObject({ fresh: false, motion_state: 'unknown' });
    const withNewerStop = aggregateMotionReports(
      [...reports, { motion_state: 'stopped', motion_source: 'barometer', motion_at: iso(-2), motion_seconds: 15 }],
      { now: NOW, declaredAt: iso(-4) }
    );
    expect(withNewerStop).toMatchObject({ fresh: true, motion_state: 'stopped' });
    expect(withNewerStop.stopped_seconds).toBeCloseTo(17, 5);
  });

  it('puts an open lift on hold at 45 seconds stopped and closes it at 10 minutes', () => {
    const lift = { status: 'open', declared_status: 'open' };
    const motion = (stoppedSeconds) => ({
      fresh: true, motion_state: 'stopped', motion_source: 'barometer',
      motion_reported_at: iso(0), stopped_seconds: stoppedSeconds, last_moving_at: null,
    });
    expect(deriveLiftOperatingState({ lift, motion: motion(HOLD_AFTER_STOPPED_SECONDS - 1), now: NOW }))
      .toMatchObject({ status: 'open', auto_status_at: null, motion_state: 'stopped' });
    expect(deriveLiftOperatingState({ lift, motion: motion(HOLD_AFTER_STOPPED_SECONDS), now: NOW }))
      .toMatchObject({ status: 'hold', status_reason: 'chair_stopped', motion_state: 'stopped' });
    expect(deriveLiftOperatingState({ lift, motion: motion(CLOSED_AFTER_STOPPED_SECONDS - 1), now: NOW }).status).toBe('hold');
    expect(deriveLiftOperatingState({ lift, motion: motion(CLOSED_AFTER_STOPPED_SECONDS), now: NOW }))
      .toMatchObject({ status: 'closed', status_reason: 'chair_stopped_long' });

    // An operator-declared hold is never weakened by a stopped report.
    const declaredHold = { status: 'hold', declared_status: 'hold' };
    expect(deriveLiftOperatingState({ lift: declaredHold, motion: motion(700), now: NOW }))
      .toMatchObject({ status: 'hold', status_reason: 'declared', auto_status_at: null });
  });

  it('shows a lift as open when the chair moves, even if the operator marked it closed', () => {
    const lift = { status: 'closed', declared_status: 'closed' };
    const derived = deriveLiftOperatingState({
      lift,
      motion: {
        fresh: true, motion_state: 'moving', motion_source: 'barometer',
        motion_reported_at: iso(0), last_moving_at: iso(0), stopped_seconds: 0,
      },
      now: NOW,
    });
    expect(derived).toMatchObject({
      status: 'open', declared_status: 'closed', status_reason: 'chair_moving', motion_state: 'moving',
    });
    expect(serializeLiftOperating({ ...lift, ...derived })).toMatchObject({
      status: 'open', auto_status: true, status_source: 'motion', motion: { state: 'moving', source: 'barometer' },
    });
  });

  it('keeps an automatic decision for a short grace period, then returns to the operator status', () => {
    const held = {
      status: 'hold', declared_status: 'open', status_reason: 'chair_stopped',
      motion_reported_at: iso(0), auto_status_at: iso(0), declared_at: iso(-300),
    };
    const stillHeld = deriveLiftOperatingState({
      lift: held, motion: { fresh: false, motion_state: 'unknown' }, now: new Date(NOW.getTime() + 5 * 60_000),
    });
    expect(stillHeld).toMatchObject({ status: 'hold', motion_state: 'unknown', status_reason: 'chair_stopped' });

    const expired = deriveLiftOperatingState({
      lift: held, motion: { fresh: false, motion_state: 'unknown' },
      now: new Date(NOW.getTime() + (AUTO_STATUS_TTL_MINUTES + 1) * 60_000),
    });
    expect(expired).toMatchObject({ status: 'open', status_reason: 'declared', auto_status_at: null, motion_state: 'unknown' });

    // A later operator status change wins over the old automatic hold.
    const changed = deriveLiftOperatingState({
      lift: { ...held, declared_status: 'closed', declared_at: iso(30) },
      motion: { fresh: false, motion_state: 'unknown' },
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(changed).toMatchObject({ status: 'closed', status_reason: 'declared', auto_status_at: null });
  });
});

describe('lift status from recent rides', () => {
  it('counts completed rides, active riders, and queue-load observations without double counting one ride', () => {
    expect(summarizeRideEvidence({
      completedRides: 1, activeRiders: 1, loadObservations: 2,
      lastCompletedAt: iso(-60), lastActiveLoadedAt: iso(-10), lastLoadAt: iso(-15),
    })).toMatchObject({
      rides: 2, completed_rides: 1, active_riders: 1, load_observations: 2, confirmed: true, last_ride_at: iso(-10),
    });
    // One ride can produce one load observation and one completed ride, but it is still one ride.
    expect(summarizeRideEvidence({ completedRides: 1, loadObservations: 1 })).toMatchObject({ rides: 1, confirmed: false });
    expect(summarizeRideEvidence({ completedRides: 1, activeRiders: 0 })).toMatchObject({ rides: 1, confirmed: false });
    expect(summarizeRideEvidence({ completedRides: 2 })).toMatchObject({ rides: 2, confirmed: true });
    expect(summarizeRideEvidence({ activeRiders: 2 })).toMatchObject({ rides: 2, confirmed: true });
  });

  it('opens an operator-closed lift after two recent rides and reports rider confirmation', () => {
    const lift = { status: 'closed', declared_status: 'closed', declared_at: iso(-3600) };
    const oneRide = deriveLiftOperatingState({ lift, rideEvidence: { rides: 1 }, now: NOW });
    expect(oneRide).toMatchObject({ status: 'closed', declared_status: 'closed', status_reason: 'declared' });

    const twoRides = deriveLiftOperatingState({ lift, rideEvidence: { rides: 2, confirmed: true }, now: NOW });
    expect(twoRides).toMatchObject({
      status: 'open', declared_status: 'closed', status_reason: 'riders_riding', auto_status_at: iso(0),
    });
    expect(serializeLiftOperating({ ...lift, ...twoRides })).toMatchObject({
      status: 'open', declared_status: 'closed', auto_status: true, status_source: 'riders', status_reason: 'riders_riding',
    });
  });

  it('lets fresh motion holds and closures override ride confirmation', () => {
    const motion = {
      fresh: true, motion_state: 'stopped', motion_source: 'barometer',
      motion_reported_at: iso(0), stopped_seconds: CLOSED_AFTER_STOPPED_SECONDS, last_moving_at: null,
    };
    const openLift = { status: 'open', declared_status: 'open', declared_at: iso(-3600) };
    expect(deriveLiftOperatingState({ lift: openLift, motion, rideEvidence: { rides: 5, confirmed: true }, now: NOW }))
      .toMatchObject({ status: 'closed', status_reason: 'chair_stopped_long' });

    // A closed operator status still opens from rides even if a fresh phone reports a stop.
    const closedLift = { status: 'closed', declared_status: 'closed', declared_at: iso(-3600) };
    const stoppedShort = { ...motion, stopped_seconds: 10 };
    expect(deriveLiftOperatingState({ lift: closedLift, motion: stoppedShort, rideEvidence: { rides: 2, confirmed: true }, now: NOW }))
      .toMatchObject({ status: 'open', declared_status: 'closed', status_reason: 'riders_riding' });
  });
});
