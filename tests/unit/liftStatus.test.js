import { describe, expect, it } from 'vitest';
import {
  AUTO_STATUS_TTL_MINUTES, CLOSED_AFTER_STOPPED_SECONDS, HOLD_AFTER_STOPPED_SECONDS, MOTION_FRESH_SECONDS,
  aggregateMotionReports, deriveLiftOperatingState, serializeLiftOperating,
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
