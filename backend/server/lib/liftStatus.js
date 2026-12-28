// Lift status rules combining operator state and phone motion reports.

import { all, get, run } from './db.js';
import { nowIso } from './util.js';

// How long a phone motion report counts as current.
export const MOTION_FRESH_SECONDS = 90;
// A chair stopped this long puts an open lift on hold.
export const HOLD_AFTER_STOPPED_SECONDS = 45;
// A chair stopped this long with no movement closes an open lift.
export const CLOSED_AFTER_STOPPED_SECONDS = 600;
// Keep an automatic decision this long after the last phone report, then go
// back to the operator status.
export const AUTO_STATUS_TTL_MINUTES = 15;
// Riders confirm a lift is open when two recent rides are recorded on it: two
// completed rides, two riders on the chair now, or a mix. Rides aged out after
// the window so the board returns to the operator status when activity stops.
export const RIDES_NEEDED_FOR_OPEN = 2;
export const RIDE_EVIDENCE_WINDOW_MINUTES = 30;
// A presence row must have a recent heartbeat to count as an active rider.
export const ACTIVE_RIDE_FRESH_MINUTES = 20;

export const MOTION_STATES = Object.freeze(['moving', 'stopped']);
export const MOTION_SOURCES = Object.freeze(['barometer', 'gps']);
export const LIFT_STATUS_VALUES = Object.freeze(['open', 'closed', 'hold', 'wind_hold']);

function toMs(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Combine fresh rider phone motion reports into one lift motion reading.
 * Moving reports win over stopped reports. Stale reports and reports older
 * than the last operator status change are ignored.
 */
export function aggregateMotionReports(reports = [], { now = new Date(), declaredAt = null } = {}) {
  const nowMs = new Date(now).getTime();
  const declaredMs = toMs(declaredAt);
  const fresh = [];
  for (const report of reports) {
    if (!report) continue;
    const state = String(report.motion_state || '').trim().toLowerCase();
    if (!MOTION_STATES.includes(state)) continue;
    const atMs = toMs(report.motion_at);
    if (atMs === null) continue;
    if (atMs > nowMs + 5000) continue;
    if (nowMs - atMs > MOTION_FRESH_SECONDS * 1000) continue;
    if (declaredMs !== null && atMs <= declaredMs) continue;
    fresh.push({ ...report, state, atMs });
  }
  if (fresh.length === 0) {
    return {
      fresh: false,
      motion_state: 'unknown',
      motion_source: null,
      motion_reported_at: null,
      stopped_seconds: null,
      last_moving_at: null,
    };
  }
  const moving = fresh.filter((row) => row.state === 'moving');
  if (moving.length > 0) {
    const latest = moving.reduce((best, row) => (row.atMs > best.atMs ? row : best));
    return {
      fresh: true,
      motion_state: 'moving',
      motion_source: latest.motion_source || null,
      motion_reported_at: new Date(latest.atMs).toISOString(),
      stopped_seconds: 0,
      last_moving_at: new Date(latest.atMs).toISOString(),
    };
  }
  let stoppedSeconds = 0;
  let latest = fresh[0];
  for (const row of fresh) {
    const measured = Math.max(0, Number(row.motion_seconds) || 0);
    const elapsed = Math.max(0, (nowMs - row.atMs) / 1000);
    stoppedSeconds = Math.max(stoppedSeconds, measured + elapsed);
    if (row.atMs >= latest.atMs) latest = row;
  }
  return {
    fresh: true,
    motion_state: 'stopped',
    motion_source: latest.motion_source || null,
    motion_reported_at: new Date(latest.atMs).toISOString(),
    stopped_seconds: stoppedSeconds,
    last_moving_at: null,
  };
}

/**
 * Combine recent ride evidence into one count. Completed rides and riders now
 * on the chair are separate ride events; queue-load observations are a backup
 * signal for the same rides, so use the larger count instead of adding both.
 */
export function summarizeRideEvidence({
  completedRides = 0, activeRiders = 0, loadObservations = 0,
  lastCompletedAt = null, lastActiveLoadedAt = null, lastLoadAt = null,
} = {}) {
  const completed = Math.max(0, Math.floor(Number(completedRides) || 0));
  const active = Math.max(0, Math.floor(Number(activeRiders) || 0));
  const loads = Math.max(0, Math.floor(Number(loadObservations) || 0));
  const rides = Math.max(loads, completed + active);
  const times = [lastCompletedAt, lastActiveLoadedAt, lastLoadAt]
    .map(toMs)
    .filter((value) => value !== null);
  const lastMs = times.length > 0 ? Math.max(...times) : null;
  return {
    rides,
    completed_rides: completed,
    active_riders: active,
    load_observations: loads,
    confirmed: rides >= RIDES_NEEDED_FOR_OPEN,
    last_ride_at: lastMs === null ? null : new Date(lastMs).toISOString(),
  };
}

/**
 * Decide the status shown on the board:
 * - Phone says the chair is moving: the lift is open.
 * - Open lift, chair stopped 45 s or more: on hold.
 * - Open lift, chair stopped 10 min or more: closed.
 * - Operator says closed (or another non-open status), but riders have
 *   recorded at least two recent rides on the lift: the lift is open.
 * - Otherwise: the operator status.
 */
export function deriveLiftOperatingState({ lift = {}, motion = null, rideEvidence = null, now = new Date() } = {}) {
  const nowMs = new Date(now).getTime();
  const declaredStatus = LIFT_STATUS_VALUES.includes(lift.declared_status)
    ? lift.declared_status
    : (LIFT_STATUS_VALUES.includes(lift.status) ? lift.status : 'open');
  const previousStatus = LIFT_STATUS_VALUES.includes(lift.status) ? lift.status : declaredStatus;
  const previousReportedMs = toMs(lift.motion_reported_at);
  const declaredAtMs = toMs(lift.declared_at);

  let status = declaredStatus;
  let statusReason = 'declared';
  let autoStatusAt = null;
  let motionState = 'unknown';
  let motionSource = null;
  let motionReportedAt = lift.motion_reported_at || null;
  let stoppedSince = lift.stopped_since || null;
  let lastMovingAt = lift.last_moving_at || null;

  if (motion?.fresh) {
    motionState = motion.motion_state;
    motionSource = motion.motion_source || null;
    motionReportedAt = motion.motion_reported_at;
    if (motion.motion_state === 'moving') {
      lastMovingAt = motion.last_moving_at || motion.motion_reported_at;
      stoppedSince = null;
      if (declaredStatus !== 'open') {
        status = 'open';
        statusReason = 'chair_moving';
        autoStatusAt = nowIso(now);
      }
    } else {
      const stoppedSeconds = Math.max(0, Number(motion.stopped_seconds) || 0);
      stoppedSince = new Date(nowMs - stoppedSeconds * 1000).toISOString();
      if (declaredStatus === 'open' && stoppedSeconds >= CLOSED_AFTER_STOPPED_SECONDS) {
        status = 'closed';
        statusReason = 'chair_stopped_long';
        autoStatusAt = nowIso(now);
      } else if (declaredStatus === 'open' && stoppedSeconds >= HOLD_AFTER_STOPPED_SECONDS) {
        status = 'hold';
        statusReason = 'chair_stopped';
        autoStatusAt = nowIso(now);
      }
    }
  } else {
    const operatorChangedAfterReport = declaredAtMs !== null && previousReportedMs !== null && declaredAtMs > previousReportedMs;
    const overrideActive = previousStatus !== declaredStatus
      && previousReportedMs !== null
      && !operatorChangedAfterReport
      && nowMs - previousReportedMs <= AUTO_STATUS_TTL_MINUTES * 60_000;
    if (overrideActive) {
      status = previousStatus;
      statusReason = lift.status_reason && lift.status_reason !== 'declared' ? lift.status_reason : 'chair_stopped';
      autoStatusAt = lift.auto_status_at || lift.motion_reported_at;
    } else {
      stoppedSince = null;
      autoStatusAt = null;
    }
  }

  // Riders can correct a stale operator "closed" status. Fresh phone motion
  // still has priority: an automatic hold or stop closure is never undone here.
  const ridesConfirmOpen = rideEvidence?.confirmed === true
    || Math.max(0, Math.floor(Number(rideEvidence?.rides) || 0)) >= RIDES_NEEDED_FOR_OPEN;
  if (ridesConfirmOpen && status !== 'open' && statusReason === 'declared') {
    status = 'open';
    statusReason = 'riders_riding';
    autoStatusAt = nowIso(now);
  }

  return {
    status,
    declared_status: declaredStatus,
    status_reason: statusReason,
    auto_status_at: status === declaredStatus ? null : (autoStatusAt || nowIso(now)),
    motion_state: motionState,
    motion_source: motionSource,
    motion_reported_at: motionReportedAt,
    last_moving_at: lastMovingAt,
    stopped_since: stoppedSince,
  };
}

export function serializeLiftMotion(row) {
  if (!row) return null;
  return {
    state: row.motion_state || 'unknown',
    source: row.motion_source || null,
    updated_at: row.motion_reported_at || null,
    last_moving_at: row.last_moving_at || null,
    stopped_since: row.stopped_since || null,
  };
}

export function serializeLiftOperating(row) {
  if (!row) return null;
  const declared = row.declared_status || row.status || 'open';
  const autoStatus = Boolean(row.auto_status_at && row.status !== declared);
  let statusSource = 'declared';
  if (autoStatus) statusSource = row.status_reason === 'riders_riding' ? 'riders' : 'motion';
  return {
    status: row.status,
    declared_status: declared,
    status_source: statusSource,
    status_reason: row.status_reason || 'declared',
    auto_status: autoStatus,
    motion: serializeLiftMotion(row),
  };
}

/** Recompute one lift's motion state and effective status, then save it. */
export async function updateLiftOperatingState(db, liftId, { now = new Date() } = {}) {
  const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', liftId);
  if (!lift) return null;
  const nowMs = new Date(now).getTime();
  const cutoff = new Date(nowMs - (MOTION_FRESH_SECONDS + 5) * 1000).toISOString();
  const reports = await all(
    db,
    `SELECT lift_id, state, motion_state, motion_source, motion_at, motion_seconds
     FROM app_presence
     WHERE lift_id = ? AND state = 'riding' AND motion_at IS NOT NULL AND motion_at >= ?
     ORDER BY motion_at DESC`,
    liftId,
    cutoff
  );
  const motion = aggregateMotionReports(reports, { now, declaredAt: lift.declared_at });
  // Count ride evidence only after the most recent operator status change and
  // inside the recent window. One query keeps the backup Worker cron below its
  // subrequest limit.
  const evidenceStartMs = Math.max(
    nowMs - RIDE_EVIDENCE_WINDOW_MINUTES * 60_000,
    toMs(lift.declared_at) ?? -Infinity
  );
  const evidenceStartIso = new Date(evidenceStartMs).toISOString();
  const evidenceEndIso = new Date(nowMs + 5 * 60_000).toISOString();
  const activeFreshIso = new Date(nowMs - ACTIVE_RIDE_FRESH_MINUTES * 60_000).toISOString();
  const rideRow = await get(
    db,
    `SELECT
       (SELECT COUNT(*) FROM lift_ride_observations
         WHERE lift_id = ? AND recorded_at_utc >= ? AND recorded_at_utc <= ?) AS completed_rides,
       (SELECT MAX(recorded_at_utc) FROM lift_ride_observations
         WHERE lift_id = ? AND recorded_at_utc >= ? AND recorded_at_utc <= ?) AS last_completed_at,
       (SELECT COUNT(*) FROM app_presence
         WHERE lift_id = ? AND state = 'riding' AND loaded_at IS NOT NULL
           AND loaded_at >= ? AND loaded_at <= ? AND updated_at >= ?) AS active_riders,
       (SELECT MAX(loaded_at) FROM app_presence
         WHERE lift_id = ? AND state = 'riding' AND loaded_at IS NOT NULL
           AND loaded_at >= ? AND loaded_at <= ? AND updated_at >= ?) AS last_active_loaded_at,
       (SELECT COUNT(*) FROM anonymized_queue_observations
         WHERE lift_id = ? AND source = 'passive_geofence'
           AND observed_at_utc >= ? AND observed_at_utc <= ?) AS load_observations,
       (SELECT MAX(observed_at_utc) FROM anonymized_queue_observations
         WHERE lift_id = ? AND source = 'passive_geofence'
           AND observed_at_utc >= ? AND observed_at_utc <= ?) AS last_load_at`,
    liftId, evidenceStartIso, evidenceEndIso,
    liftId, evidenceStartIso, evidenceEndIso,
    liftId, evidenceStartIso, evidenceEndIso, activeFreshIso,
    liftId, evidenceStartIso, evidenceEndIso, activeFreshIso,
    liftId, evidenceStartIso, evidenceEndIso,
    liftId, evidenceStartIso, evidenceEndIso
  );
  const rideEvidence = summarizeRideEvidence({
    completedRides: rideRow?.completed_rides,
    activeRiders: rideRow?.active_riders,
    loadObservations: rideRow?.load_observations,
    lastCompletedAt: rideRow?.last_completed_at,
    lastActiveLoadedAt: rideRow?.last_active_loaded_at,
    lastLoadAt: rideRow?.last_load_at,
  });
  const derived = deriveLiftOperatingState({ lift, motion, rideEvidence, now });
  const changed = derived.status !== lift.status;
  await run(
    db,
    `UPDATE lifts
     SET status = ?, declared_status = ?, motion_state = ?, motion_source = ?, motion_reported_at = ?,
         last_moving_at = ?, stopped_since = ?, auto_status_at = ?, status_reason = ?
     WHERE id = ?`,
    derived.status,
    derived.declared_status,
    derived.motion_state,
    derived.motion_source,
    derived.motion_reported_at,
    derived.last_moving_at,
    derived.stopped_since,
    derived.auto_status_at,
    derived.status_reason,
    lift.id
  );
  const updated = { ...lift, ...derived };
  return {
    changed,
    previous_status: lift.status,
    resort_id: lift.resort_id,
    lift: updated,
    operating: serializeLiftOperating(updated),
  };
}

/** Set the operator-declared status and recompute the status shown on the board. */
export async function setDeclaredLiftStatus(db, liftId, declaredStatus, { now = new Date() } = {}) {
  if (!LIFT_STATUS_VALUES.includes(declaredStatus)) throw new Error('Invalid lift status.');
  await run(
    db,
    'UPDATE lifts SET declared_status = ?, declared_at = ?, status = ?, auto_status_at = NULL, status_reason = ?, updated_at = ? WHERE id = ?',
    declaredStatus,
    nowIso(now),
    declaredStatus,
    'declared',
    nowIso(now),
    liftId
  );
  return updateLiftOperatingState(db, liftId, { now });
}

export async function recomputeResortOperatingStates(db, resortId, { now = new Date() } = {}) {
  const lifts = await all(db, 'SELECT id FROM lifts WHERE resort_id = ?', resortId);
  const results = [];
  for (const lift of lifts) {
    const result = await updateLiftOperatingState(db, lift.id, { now });
    if (result) results.push(result);
  }
  return results;
}

export async function recomputeAllOperatingStates(db, { now = new Date() } = {}) {
  const lifts = await all(db, 'SELECT id FROM lifts');
  const results = [];
  for (const lift of lifts) {
    const result = await updateLiftOperatingState(db, lift.id, { now });
    if (result) results.push(result);
  }
  return results;
}
