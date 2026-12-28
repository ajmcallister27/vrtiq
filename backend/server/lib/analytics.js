// App-use counts, presence hashing, prediction accuracy, and lift activity.

import crypto from 'node:crypto';
import { all, get, run } from './db.js';
import { clamp, getLocalParts, nowIso, uuid } from './util.js';
import { MOTION_SOURCES, MOTION_STATES, serializeLiftOperating, updateLiftOperatingState } from './liftStatus.js';
import { MAX_RIDE_SECONDS, MIN_RIDE_SECONDS } from './liftRideTimes.js';

export const PRESENCE_STATES = Object.freeze(['browsing', 'in_resort', 'in_queue', 'riding', 'skiing']);
export const PRESENCE_MODES = Object.freeze(['location', 'fallback', 'browser']);
export const PRESENCE_ACTIVE_MINUTES = 5;
export const ANALYTICS_WINDOW_DAYS = 7;
export const PREDICTION_SNAPSHOT_MINUTES = 5;
export const PREDICTION_SNAPSHOT_CHANGE_MINUTES = 4;
export const EVALUATION_WINDOW_MINUTES = 30;
export const ACCURACY_WITHIN_MINUTES = 3;
export const LARGE_OUTLIER_MINUTES = 45;
export const ABOVE_PREDICTION_FACTOR = 3;
export const ABOVE_PREDICTION_MIN_MINUTES = 30;
export const VISITOR_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

function badRequest(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function iso(value) {
  return new Date(value).toISOString();
}

export function addDaysDateString(dateString, days) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function localDateFor(timezone, date = new Date()) {
  return getLocalParts(timezone || 'America/Los_Angeles', date).dateString;
}

function weekdayLabel(dateString) {
  const date = new Date(`${dateString}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateString;
  return date.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

function parsePastIso(value, { now, maxPastMinutes = 24 * 60 } = {}) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) return null;
  const nowMs = now.getTime();
  if (ms > nowMs + 5 * 60_000) return null;
  if (ms < nowMs - maxPastMinutes * 60_000) return null;
  return new Date(ms).toISOString();
}

/** Daily rotating visitor hash. The raw client key is never stored. */
export function hashVisitorKey(visitorKey, { secret = '', activityDate } = {}) {
  return crypto
    .createHmac('sha256', String(secret || 'vrtiq-presence'))
    .update(`${activityDate}|${visitorKey}`)
    .digest('hex')
    .slice(0, 40);
}

/**
 * Validate and persist one anonymous presence heartbeat. Upserts a single row
 * per daily visitor hash with the resort, lift, and riding state.
 */
export async function recordPresence(db, payload = {}, { secret = '', now = new Date() } = {}) {
  const nowDate = new Date(now);
  const visitorKey = typeof payload.visitor_key === 'string' ? payload.visitor_key.trim() : '';
  if (!VISITOR_KEY_PATTERN.test(visitorKey)) throw badRequest('A valid visitor key is required.');

  const state = String(payload.state || 'browsing').trim().toLowerCase();
  if (!PRESENCE_STATES.includes(state)) {
    throw badRequest('state must be one of: browsing, in_resort, in_queue, riding, skiing.');
  }
  const rawMode = String(payload.mode || 'browser').trim().toLowerCase();
  const mode = PRESENCE_MODES.includes(rawMode) ? rawMode : 'browser';

  const rawMotionState = payload.motion_state === undefined || payload.motion_state === null
    ? ''
    : String(payload.motion_state).trim().toLowerCase();
  if (rawMotionState && !MOTION_STATES.includes(rawMotionState)) {
    throw badRequest('motion_state must be moving or stopped.');
  }
  const rawMotionSource = payload.motion_source === undefined || payload.motion_source === null
    ? ''
    : String(payload.motion_source).trim().toLowerCase();
  if (rawMotionSource && !MOTION_SOURCES.includes(rawMotionSource)) {
    throw badRequest('motion_source must be barometer or gps.');
  }
  let motionSeconds = null;
  if (payload.motion_seconds !== undefined && payload.motion_seconds !== null && payload.motion_seconds !== '') {
    const rawSeconds = Number(payload.motion_seconds);
    if (!Number.isFinite(rawSeconds) || rawSeconds < 0 || rawSeconds > 7200) {
      throw badRequest('motion_seconds must be a number from 0 to 7200.');
    }
    motionSeconds = Math.round(rawSeconds);
  }

  let lift = null;
  if (payload.lift_id !== undefined && payload.lift_id !== null && String(payload.lift_id).trim()) {
    lift = (await get(db, 'SELECT id, resort_id, name, status FROM lifts WHERE id = ?', String(payload.lift_id).trim())) || null;
    if (!lift) throw badRequest('Unknown lift.');
  }
  let resort = null;
  if (lift) {
    resort = (await get(db, 'SELECT id, name, timezone FROM resorts WHERE id = ?', lift.resort_id)) || null;
  } else if (payload.resort_id !== undefined && payload.resort_id !== null && String(payload.resort_id).trim()) {
    resort = (await get(db, 'SELECT id, name, timezone FROM resorts WHERE id = ?', String(payload.resort_id).trim())) || null;
    if (!resort) throw badRequest('Unknown resort.');
  }

  const needsLift = state === 'in_queue' || state === 'riding';
  if (needsLift && !lift) throw badRequest('lift_id is required when state is in_queue or riding.');

  const storedLiftId = needsLift ? lift.id : null;
  const timezone = resort?.timezone || 'America/Los_Angeles';
  const activityDate = localDateFor(timezone, nowDate);
  const queueEnteredAt = parsePastIso(payload.queue_entered_at, { now: nowDate });
  const loadedAt = parsePastIso(payload.loaded_at, { now: nowDate });

  let waitSeconds = null;
  if (state === 'riding') {
    const rawWait = Number(payload.wait_seconds);
    const hasWait = payload.wait_seconds !== null && payload.wait_seconds !== undefined && payload.wait_seconds !== ''
      && Number.isFinite(rawWait) && rawWait >= 0 && rawWait <= 7200;
    if (hasWait) {
      waitSeconds = Math.round(rawWait);
    } else if (queueEnteredAt && loadedAt) {
      const derived = Math.round((new Date(loadedAt).getTime() - new Date(queueEnteredAt).getTime()) / 1000);
      if (derived >= 0 && derived <= 7200) waitSeconds = derived;
    }
  }

  const visitorHash = hashVisitorKey(visitorKey, { secret, activityDate });
  const timestamp = nowIso(nowDate);
  const existing = await get(db, 'SELECT first_seen_at, lift_id, resort_id, state, loaded_at FROM app_presence WHERE visitor_hash = ?', visitorHash);
  // A ride ends when a rider who was on a chair leaves that chair: reports
  // skiing after unload, moves to another lift, or starts a new loaded_at.
  // Store only the duration, lift, and timestamps; no visitor key or hash.
  let recordedRide = null;
  const newLoadedMs = loadedAt ? new Date(loadedAt).getTime() : null;
  const existingLoadedMs = existing?.loaded_at ? new Date(existing.loaded_at).getTime() : null;
  const switchedRide = state === 'riding' && existing?.lift_id && storedLiftId !== existing.lift_id;
  const restartedRide = state === 'riding' && existing?.lift_id === storedLiftId
    && Number.isFinite(newLoadedMs) && Number.isFinite(existingLoadedMs)
    && Math.abs(newLoadedMs - existingLoadedMs) > 30_000;
  if (existing?.state === 'riding' && existing.lift_id && existing.resort_id && existing.loaded_at
    && (state !== 'riding' || switchedRide || restartedRide)) {
    const loadedMs = existingLoadedMs;
    const endedMs = (switchedRide || restartedRide) && Number.isFinite(newLoadedMs) ? newLoadedMs : nowDate.getTime();
    const rideSeconds = Math.round((endedMs - loadedMs) / 1000);
    if (Number.isFinite(loadedMs) && rideSeconds >= MIN_RIDE_SECONDS && rideSeconds <= MAX_RIDE_SECONDS) {
      recordedRide = {
        liftId: existing.lift_id,
        resortId: existing.resort_id,
        loadedAt: existing.loaded_at,
        rideSeconds,
      };
    }
  }
  // Motion comes only from a phone on the chair. Raw sensor values stay on the
  // phone; only the moving/stopped result is stored.
  const hasMotion = state === 'riding' && MOTION_STATES.includes(rawMotionState);
  const storedMotionState = hasMotion ? rawMotionState : null;
  const storedMotionSource = hasMotion && MOTION_SOURCES.includes(rawMotionSource) ? rawMotionSource : null;
  const storedMotionAt = hasMotion ? timestamp : null;
  const storedMotionSeconds = hasMotion ? (motionSeconds ?? 0) : null;
  await run(
    db,
    `INSERT INTO app_presence
      (visitor_hash, activity_date, resort_id, lift_id, state, queue_entered_at, loaded_at, wait_seconds, mode, first_seen_at, updated_at, motion_state, motion_source, motion_at, motion_seconds)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(visitor_hash) DO UPDATE SET
       activity_date = excluded.activity_date,
       resort_id = excluded.resort_id,
       lift_id = excluded.lift_id,
       state = excluded.state,
       queue_entered_at = excluded.queue_entered_at,
       loaded_at = excluded.loaded_at,
       wait_seconds = excluded.wait_seconds,
       mode = excluded.mode,
       updated_at = excluded.updated_at,
       motion_state = excluded.motion_state,
       motion_source = excluded.motion_source,
       motion_at = excluded.motion_at,
       motion_seconds = excluded.motion_seconds`,
    visitorHash,
    activityDate,
    resort?.id || null,
    storedLiftId,
    state,
    needsLift ? queueEnteredAt : null,
    state === 'riding' ? loadedAt : null,
    waitSeconds,
    mode,
    existing?.first_seen_at || timestamp,
    timestamp,
    storedMotionState,
    storedMotionSource,
    storedMotionAt,
    storedMotionSeconds
  );

  if (recordedRide) {
    await run(
      db,
      `INSERT INTO lift_ride_observations
        (id, lift_id, resort_id, ride_seconds, loaded_at_utc, recorded_at_utc, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      uuid(),
      recordedRide.liftId,
      recordedRide.resortId,
      recordedRide.rideSeconds,
      recordedRide.loadedAt,
      timestamp,
      timestamp
    );
  }

  let liftOperating = null;
  const changedResortIds = new Set();
  const liftsToRefresh = new Set();
  if (lift) liftsToRefresh.add(lift.id);
  // A rider who changes lift no longer counts as motion on the old lift.
  if (existing?.lift_id && existing.lift_id !== storedLiftId) liftsToRefresh.add(existing.lift_id);
  for (const refreshLiftId of liftsToRefresh) {
    const result = await updateLiftOperatingState(db, refreshLiftId, { now: nowDate });
    if (!result) continue;
    if (lift && refreshLiftId === lift.id) liftOperating = result.operating;
    if (result.changed) changedResortIds.add(result.resort_id);
  }

  return {
    ok: true,
    state,
    mode,
    resort_id: resort?.id || null,
    lift_id: storedLiftId,
    wait_seconds: waitSeconds,
    motion_state: storedMotionState,
    motion_source: storedMotionSource,
    motion_seconds: storedMotionSeconds,
    activity_date: activityDate,
    recorded_ride_seconds: recordedRide?.rideSeconds ?? null,
    lift_status: liftOperating,
    changed_resort_ids: [...changedResortIds],
  };
}

/**
 * Save a prediction snapshot when it is new enough to matter: first record,
 * every few minutes, or when the prediction or data mode changes clearly.
 */
export async function recordPredictionSnapshot(db, { lift, state, now = new Date() } = {}) {
  if (!lift?.id || !lift?.resort_id || !state) return null;
  // Prediction counts only cover open lifts. Closed, on-hold, and wind-hold
  // lifts do not get new snapshots, so real-world testing data stays clean.
  if (String(lift.status || '').trim().toLowerCase() !== 'open') return null;
  const nowDate = new Date(now);
  const last = await get(db, 'SELECT * FROM wait_predictions WHERE lift_id = ? ORDER BY predicted_at_utc DESC LIMIT 1', lift.id);
  if (last) {
    const ageMs = nowDate.getTime() - new Date(last.predicted_at_utc).getTime();
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 60_000) return null;
    const changed = last.data_mode !== state.data_mode
      || Math.abs(Number(last.displayed_wait_minutes) - Number(state.displayed_wait_minutes)) >= PREDICTION_SNAPSHOT_CHANGE_MINUTES
      || Math.abs(Number(last.forecast_wait_minutes) - Number(state.forecast_wait_minutes)) >= PREDICTION_SNAPSHOT_CHANGE_MINUTES;
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < PREDICTION_SNAPSHOT_MINUTES * 60_000 && !changed) return null;
  }
  const id = uuid();
  const timestamp = nowIso(nowDate);
  await run(
    db,
    `INSERT INTO wait_predictions
      (id, resort_id, lift_id, predicted_at_utc, displayed_wait_minutes, forecast_wait_minutes, predicted_arrival_wait_minutes, data_mode, confidence_score, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    lift.resort_id,
    lift.id,
    timestamp,
    Number(state.displayed_wait_minutes) || 0,
    Number(state.forecast_wait_minutes ?? state.displayed_wait_minutes) || 0,
    Number(state.predicted_arrival_wait_minutes ?? state.displayed_wait_minutes) || 0,
    state.data_mode,
    Number(state.confidence_score) || 0.4,
    timestamp
  );
  return id;
}

/**
 * Check one measured wait against the latest prediction issued before it
 * (within the evaluation window) and store the result once per observation.
 */
export async function evaluateObservationForPrediction(db, { observationId, liftId, resortId, observedAtUtc, waitSeconds, now = new Date() } = {}) {
  if (!observationId || !liftId || !resortId) return null;
  const observedMs = new Date(observedAtUtc).getTime();
  const wait = Number(waitSeconds);
  if (!Number.isFinite(observedMs) || !Number.isFinite(wait)) return null;
  const observedIso = new Date(observedMs).toISOString();
  const cutoffIso = new Date(observedMs - EVALUATION_WINDOW_MINUTES * 60_000).toISOString();
  const prediction = await get(
    db,
    'SELECT * FROM wait_predictions WHERE lift_id = ? AND predicted_at_utc <= ? AND predicted_at_utc >= ? ORDER BY predicted_at_utc DESC LIMIT 1',
    liftId,
    observedIso,
    cutoffIso
  );
  if (!prediction) return null;
  const existing = await get(db, 'SELECT id FROM prediction_evaluations WHERE observation_id = ?', observationId);
  if (existing) return { id: existing.id, duplicate: true };

  const actualMinutes = wait / 60;
  const predicted = Number(prediction.displayed_wait_minutes) || 0;
  const errorMinutes = round1(predicted - actualMinutes);
  const absErrorMinutes = round1(Math.abs(predicted - actualMinutes));
  const within3 = absErrorMinutes <= ACCURACY_WITHIN_MINUTES ? 1 : 0;
  const id = uuid();
  try {
    await run(
      db,
      `INSERT INTO prediction_evaluations
        (id, prediction_id, observation_id, resort_id, lift_id, predicted_at_utc, observed_at_utc, predicted_wait_minutes, actual_wait_minutes, error_minutes, abs_error_minutes, within_3_min, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      prediction.id,
      observationId,
      resortId,
      liftId,
      prediction.predicted_at_utc,
      observedIso,
      predicted,
      round1(actualMinutes),
      errorMinutes,
      absErrorMinutes,
      within3,
      nowIso(now)
    );
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message || ''))) return null;
    throw error;
  }
  return {
    id,
    predicted_wait_minutes: predicted,
    actual_wait_minutes: round1(actualMinutes),
    error_minutes: errorMinutes,
    abs_error_minutes: absErrorMinutes,
    within_3_min: Boolean(within3),
  };
}

/** Flag huge waits: 45+ minutes, or 30+ minutes and 3x the prediction. */
export function classifyWaitOutlier({ waitSeconds, expectedMinutes = null } = {}) {
  const seconds = Number(waitSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const minutes = seconds / 60;
  if (minutes >= LARGE_OUTLIER_MINUTES) return 'very_long_wait';
  if (expectedMinutes !== null && expectedMinutes !== undefined) {
    const expected = Number(expectedMinutes);
    if (Number.isFinite(expected) && expected > 0) {
      const threshold = Math.max(ABOVE_PREDICTION_MIN_MINUTES, expected * ABOVE_PREDICTION_FACTOR);
      if (minutes >= threshold) return 'far_above_prediction';
    }
  }
  return null;
}

export function outlierFlagLabel(flag) {
  if (flag === 'very_long_wait') return 'Very long wait';
  if (flag === 'far_above_prediction') return 'Much longer than predicted';
  if (flag === 'over_limit') return 'Reported wait over 2 hours';
  return 'Unusual wait';
}

export function summarizeAccuracy(evaluations = []) {
  const count = evaluations.length;
  if (count === 0) {
    return { evaluated: 0, avg_error_minutes: null, within_3_min_pct: null, bias_minutes: null };
  }
  let absSum = 0;
  let errorSum = 0;
  let within = 0;
  for (const item of evaluations) {
    const absError = Math.abs(Number(item.abs_error_minutes) || 0);
    absSum += absError;
    errorSum += Number(item.error_minutes) || 0;
    if (absError <= ACCURACY_WITHIN_MINUTES) within += 1;
  }
  return {
    evaluated: count,
    avg_error_minutes: round1(absSum / count),
    within_3_min_pct: Math.round((within / count) * 100),
    bias_minutes: round1(errorSum / count),
  };
}

function countBy(items, keyFn) {
  const counts = {};
  for (const item of items) {
    const key = keyFn(item);
    if (key === null || key === undefined) continue;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function groupBy(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (key === null || key === undefined) continue;
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}

/** Latest prediction at or before iso, within the evaluation window. Expects ascending order. */
function findPredictionBefore(predictions, isoString, windowMinutes = EVALUATION_WINDOW_MINUTES) {
  if (!Array.isArray(predictions) || predictions.length === 0) return null;
  const target = new Date(isoString).getTime();
  if (!Number.isFinite(target)) return null;
  const minimum = target - windowMinutes * 60_000;
  let found = null;
  for (const prediction of predictions) {
    const time = new Date(prediction.predicted_at_utc).getTime();
    if (!Number.isFinite(time)) continue;
    if (time > target) break;
    if (time >= minimum) found = prediction;
  }
  return found;
}

function makeWindow(nowDate, timezone) {
  const todayDate = localDateFor(timezone, nowDate);
  const dayDates = Array.from({ length: ANALYTICS_WINDOW_DAYS }, (_, index) => addDaysDateString(todayDate, index - (ANALYTICS_WINDOW_DAYS - 1)));
  return {
    todayDate,
    yesterdayDate: addDaysDateString(todayDate, -1),
    dayDates,
    dayDateSet: new Set(dayDates),
    windowStartDate: dayDates[0],
    windowStartIso: new Date(nowDate.getTime() - (ANALYTICS_WINDOW_DAYS + 1) * 24 * 3600_000).toISOString(),
    activeCutoffMs: nowDate.getTime() - PRESENCE_ACTIVE_MINUTES * 60_000,
  };
}

function serializeWaitOutlier({ obs, expected, flag, liftName }) {
  const waitSeconds = Number(obs.wait_seconds) || 0;
  const waitMinutes = round1(waitSeconds / 60);
  const predicted = expected === null || expected === undefined || !Number.isFinite(Number(expected)) ? null : Number(expected);
  return {
    kind: 'wait_report',
    id: obs.observation_id,
    lift_id: obs.lift_id,
    lift_name: liftName || obs.lift_id,
    observed_at_utc: obs.observed_at_utc,
    wait_seconds: waitSeconds,
    wait_minutes: waitMinutes,
    predicted_wait_minutes: predicted,
    error_minutes: predicted === null ? null : round1(predicted - waitMinutes),
    abs_error_minutes: predicted === null ? null : round1(Math.abs(predicted - waitMinutes)),
    flag,
    flag_label: outlierFlagLabel(flag),
  };
}

async function loadResortRows(db, resortId, window) {
  const presenceRows = await all(
    db,
    'SELECT * FROM app_presence WHERE resort_id = ? AND (activity_date >= ? OR updated_at >= ?)',
    resortId,
    window.windowStartDate,
    new Date(window.activeCutoffMs).toISOString()
  );
  const predictionRows = await all(
    db,
    'SELECT id, resort_id, lift_id, predicted_at_utc, displayed_wait_minutes, forecast_wait_minutes, predicted_arrival_wait_minutes, data_mode FROM wait_predictions WHERE resort_id = ? AND predicted_at_utc >= ? ORDER BY predicted_at_utc ASC',
    resortId,
    window.windowStartIso
  );
  const evaluationRows = await all(
    db,
    'SELECT * FROM prediction_evaluations WHERE resort_id = ? AND observed_at_utc >= ? ORDER BY observed_at_utc DESC',
    resortId,
    window.windowStartIso
  );
  const observationRows = await all(
    db,
    `SELECT o.observation_id, o.lift_id, o.observed_at_utc, o.wait_seconds, o.source, o.is_offline_backfill
     FROM anonymized_queue_observations o
     JOIN lifts l ON l.id = o.lift_id
     WHERE l.resort_id = ? AND o.observed_at_utc >= ?
     ORDER BY o.observed_at_utc DESC`,
    resortId,
    window.windowStartIso
  );
  const rejectedRows = await all(
    db,
    `SELECT a.id, a.received_at_utc, a.lift_id, a.wait_seconds
     FROM telemetry_audit_log a
     JOIN lifts l ON l.id = a.lift_id
     WHERE l.resort_id = ? AND a.accepted = 0 AND a.rejection_reason = 'outlier_above_7200s' AND a.received_at_utc >= ?
     ORDER BY a.received_at_utc DESC`,
    resortId,
    window.windowStartIso
  );
  return { presenceRows, predictionRows, evaluationRows, observationRows, rejectedRows };
}

/**
 * Admin analytics for one resort: app use, prediction volume, accuracy by
 * lift, live app riders per lift, and flagged large outliers.
 */
export async function buildAdminAnalytics(db, { resort, lifts = [], now = new Date() } = {}) {
  const nowDate = new Date(now);
  const timezone = resort?.timezone || 'America/Los_Angeles';
  const window = makeWindow(nowDate, timezone);
  const liftById = new Map(lifts.map((lift) => [lift.id, lift]));
  const { presenceRows, predictionRows, evaluationRows, observationRows, rejectedRows } = await loadResortRows(db, resort.id, window);

  const inLocalWindow = (value) => window.dayDateSet.has(localDateFor(timezone, value));
  const predictionsInWindow = predictionRows.filter((row) => inLocalWindow(row.predicted_at_utc));
  const evaluationsInWindow = evaluationRows.filter((row) => inLocalWindow(row.observed_at_utc));
  const observationsInWindow = observationRows.filter((row) => inLocalWindow(row.observed_at_utc));
  const presenceInWindow = presenceRows.filter((row) => row.activity_date >= window.windowStartDate && row.activity_date <= window.todayDate);
  const activePresence = presenceRows.filter((row) => row.resort_id === resort.id && new Date(row.updated_at).getTime() >= window.activeCutoffMs);

  const predictionsByLift = groupBy(predictionRows, (row) => row.lift_id);
  const evaluationsByObservation = new Map(evaluationRows.map((row) => [row.observation_id, row]));

  const outlierItems = [];
  for (const obs of observationsInWindow) {
    const evaluation = evaluationsByObservation.get(obs.observation_id) || null;
    const prediction = evaluation ? null : findPredictionBefore(predictionsByLift.get(obs.lift_id), obs.observed_at_utc);
    const expected = evaluation ? Number(evaluation.predicted_wait_minutes) : (prediction ? Number(prediction.displayed_wait_minutes) : null);
    const flag = classifyWaitOutlier({ waitSeconds: obs.wait_seconds, expectedMinutes: expected });
    if (!flag) continue;
    outlierItems.push(serializeWaitOutlier({ obs, expected, flag, liftName: liftById.get(obs.lift_id)?.name }));
  }
  for (const audit of rejectedRows) {
    if (!inLocalWindow(audit.received_at_utc)) continue;
    const rawWait = audit.wait_seconds === null || audit.wait_seconds === undefined ? null : Number(audit.wait_seconds);
    outlierItems.push({
      kind: 'rejected_report',
      id: audit.id,
      lift_id: audit.lift_id,
      lift_name: liftById.get(audit.lift_id)?.name || audit.lift_id,
      observed_at_utc: audit.received_at_utc,
      wait_seconds: rawWait,
      wait_minutes: rawWait !== null && Number.isFinite(rawWait) ? round1(rawWait / 60) : null,
      predicted_wait_minutes: null,
      error_minutes: null,
      abs_error_minutes: null,
      flag: 'over_limit',
      flag_label: outlierFlagLabel('over_limit'),
    });
  }
  outlierItems.sort((a, b) => new Date(b.observed_at_utc).getTime() - new Date(a.observed_at_utc).getTime());

  const liftStats = lifts.map((lift) => {
    const liftPredictions = predictionsInWindow.filter((row) => row.lift_id === lift.id);
    const liftEvaluations = evaluationsInWindow.filter((row) => row.lift_id === lift.id);
    const liftObservations = observationsInWindow.filter((row) => row.lift_id === lift.id);
    const liftActive = activePresence.filter((row) => row.lift_id === lift.id && (row.state === 'riding' || row.state === 'in_queue'));
    const liftOutliers = outlierItems.filter((item) => item.lift_id === lift.id);
    const operating = serializeLiftOperating(lift);
    return {
      id: lift.id,
      name: lift.name,
      ...operating,
      predictions_today: liftPredictions.filter((row) => localDateFor(timezone, row.predicted_at_utc) === window.todayDate).length,
      predictions_7d: liftPredictions.length,
      reports_7d: liftObservations.length,
      accuracy: summarizeAccuracy(liftEvaluations),
      active_users: {
        total: liftActive.length,
        riding: liftActive.filter((row) => row.state === 'riding').length,
        in_queue: liftActive.filter((row) => row.state === 'in_queue').length,
      },
      outliers_7d: liftOutliers.length,
    };
  });

  const usersByDate = countBy(presenceInWindow, (row) => row.activity_date);
  const predictionsByDate = countBy(predictionsInWindow, (row) => localDateFor(timezone, row.predicted_at_utc));
  const reportsByDate = countBy(observationsInWindow, (row) => localDateFor(timezone, row.observed_at_utc));
  const days = window.dayDates.map((date) => ({
    date,
    label: weekdayLabel(date),
    users: usersByDate[date] || 0,
    predictions: predictionsByDate[date] || 0,
    reports: reportsByDate[date] || 0,
  }));
  const accuracy = summarizeAccuracy(evaluationsInWindow);

  return {
    generated_at: nowIso(nowDate),
    resort: {
      id: resort.id,
      name: resort.name,
      region: resort.region || '',
      timezone,
    },
    usage: {
      active_now: activePresence.length,
      riding_now: activePresence.filter((row) => row.state === 'riding').length,
      in_queue_now: activePresence.filter((row) => row.state === 'in_queue').length,
      users_today: usersByDate[window.todayDate] || 0,
      users_yesterday: usersByDate[window.yesterdayDate] || 0,
      users_7d: days.reduce((sum, day) => sum + day.users, 0),
      days,
    },
    predictions: {
      today: predictionsByDate[window.todayDate] || 0,
      last_7d: days.reduce((sum, day) => sum + day.predictions, 0),
      ...accuracy,
    },
    reports: {
      today: reportsByDate[window.todayDate] || 0,
      last_7d: days.reduce((sum, day) => sum + day.reports, 0),
    },
    lifts: liftStats,
    outliers: {
      count: outlierItems.length,
      items: outlierItems.slice(0, 12),
    },
  };
}

/**
 * Detail for one lift: who is on it right now from the app (riding or in
 * line), how long each waited, accuracy, and recent waits.
 */
export async function getLiftActivity(db, { lift, resort, now = new Date() } = {}) {
  const nowDate = new Date(now);
  const timezone = resort?.timezone || 'America/Los_Angeles';
  const window = makeWindow(nowDate, timezone);
  const liftId = lift.id;
  const resortId = lift.resort_id;
  const inLocalWindow = (value) => window.dayDateSet.has(localDateFor(timezone, value));

  const presenceRows = await all(
    db,
    "SELECT * FROM app_presence WHERE resort_id = ? AND lift_id = ? AND state IN ('riding', 'in_queue') ORDER BY updated_at DESC",
    resortId,
    liftId
  );
  const activeRows = presenceRows.filter((row) => new Date(row.updated_at).getTime() >= window.activeCutoffMs);

  const predictionRows = await all(
    db,
    'SELECT * FROM wait_predictions WHERE lift_id = ? AND predicted_at_utc >= ? ORDER BY predicted_at_utc ASC',
    liftId,
    window.windowStartIso
  );
  const evaluationRows = await all(
    db,
    'SELECT * FROM prediction_evaluations WHERE lift_id = ? AND observed_at_utc >= ? ORDER BY observed_at_utc DESC',
    liftId,
    window.windowStartIso
  );
  const observationRows = await all(
    db,
    'SELECT observation_id, lift_id, observed_at_utc, wait_seconds, source FROM anonymized_queue_observations WHERE lift_id = ? AND observed_at_utc >= ? ORDER BY observed_at_utc DESC LIMIT 80',
    liftId,
    window.windowStartIso
  );
  const stateRow = await get(db, 'SELECT * FROM lift_wait_states WHERE lift_id = ?', liftId);

  const observationsInWindow = observationRows.filter((row) => inLocalWindow(row.observed_at_utc));
  const evaluationsInWindow = evaluationRows.filter((row) => inLocalWindow(row.observed_at_utc));
  const currentPredicted = stateRow ? Number(stateRow.displayed_wait_minutes) || 0 : null;
  const evaluationsByObservation = new Map(evaluationRows.map((row) => [row.observation_id, row]));

  const rankState = (state) => (state === 'riding' ? 0 : 1);
  const sortedActive = [...activeRows].sort((a, b) => rankState(a.state) - rankState(b.state) || new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
  const people = sortedActive.map((row, index) => {
    let waitMinutes = null;
    let waitedSoFarMinutes = null;
    let outlier = null;
    if (row.state === 'riding') {
      if (row.wait_seconds !== null && row.wait_seconds !== undefined && Number.isFinite(Number(row.wait_seconds))) {
        const prediction = findPredictionBefore(predictionRows, row.loaded_at || row.updated_at);
        const expected = prediction ? Number(prediction.displayed_wait_minutes) : currentPredicted;
        outlier = classifyWaitOutlier({ waitSeconds: row.wait_seconds, expectedMinutes: expected });
        waitMinutes = round1(Number(row.wait_seconds) / 60);
      }
    } else if (row.state === 'in_queue') {
      const enteredMs = new Date(row.queue_entered_at || row.first_seen_at || row.updated_at).getTime();
      const elapsedSeconds = Number.isFinite(enteredMs) ? (nowDate.getTime() - enteredMs) / 1000 : 0;
      waitedSoFarMinutes = round1(clamp(elapsedSeconds, 0, 7200) / 60);
    }
    return {
      key: `user-${index + 1}`,
      label: `App user ${index + 1}`,
      state: row.state,
      motion: row.state === 'riding' && row.motion_state
        ? { state: row.motion_state, source: row.motion_source || null, updated_at: row.motion_at || null }
        : null,
      wait_seconds: row.wait_seconds === null || row.wait_seconds === undefined ? null : Number(row.wait_seconds),
      wait_minutes: waitMinutes,
      waited_so_far_minutes: waitedSoFarMinutes,
      queue_entered_at: row.queue_entered_at || null,
      loaded_at: row.loaded_at || null,
      updated_at: row.updated_at,
      outlier: Boolean(outlier),
      outlier_reason: outlier,
      outlier_label: outlier ? outlierFlagLabel(outlier) : null,
    };
  });

  const recentWaits = observationsInWindow.slice(0, 6).map((obs) => {
    const evaluation = evaluationsByObservation.get(obs.observation_id) || null;
    const prediction = evaluation ? null : findPredictionBefore(predictionRows, obs.observed_at_utc);
    const expectedRaw = evaluation ? Number(evaluation.predicted_wait_minutes) : (prediction ? Number(prediction.displayed_wait_minutes) : null);
    const expected = expectedRaw !== null && Number.isFinite(expectedRaw) ? expectedRaw : null;
    const flag = classifyWaitOutlier({ waitSeconds: obs.wait_seconds, expectedMinutes: expected });
    const waitMinutes = round1(Number(obs.wait_seconds) / 60);
    return {
      observation_id: obs.observation_id,
      observed_at_utc: obs.observed_at_utc,
      wait_seconds: Number(obs.wait_seconds) || 0,
      wait_minutes: waitMinutes,
      predicted_wait_minutes: expected,
      abs_error_minutes: expected === null ? null : round1(Math.abs(expected - waitMinutes)),
      outlier: Boolean(flag),
      outlier_reason: flag,
      outlier_label: flag ? outlierFlagLabel(flag) : null,
    };
  });

  const predictionsInWindow = predictionRows.filter((row) => inLocalWindow(row.predicted_at_utc));

  return {
    generated_at: nowIso(nowDate),
    lift: {
      id: lift.id,
      name: lift.name,
      ...serializeLiftOperating(lift),
      resort_id: resortId,
      resort_name: resort?.name || '',
      displayed_wait_minutes: currentPredicted,
      forecast_wait_minutes: stateRow ? Number(stateRow.forecast_wait_minutes) || 0 : null,
      predicted_arrival_wait_minutes: stateRow ? Number(stateRow.predicted_arrival_wait_minutes) || 0 : null,
      data_mode: stateRow?.data_mode || null,
      updated_at: stateRow?.updated_at || null,
    },
    current_users: {
      total: people.length,
      riding: people.filter((person) => person.state === 'riding').length,
      in_queue: people.filter((person) => person.state === 'in_queue').length,
      people,
    },
    accuracy: {
      predictions_today: predictionsInWindow.filter((row) => localDateFor(timezone, row.predicted_at_utc) === window.todayDate).length,
      predictions_7d: predictionsInWindow.length,
      reports_7d: observationsInWindow.length,
      ...summarizeAccuracy(evaluationsInWindow),
    },
    recent_waits: recentWaits,
  };
}

export const WAIT_HISTORY_MAX_DAYS = 366;
export const WAIT_HISTORY_MAX_POINTS = 4000;

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_PATTERN = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const WAIT_SOURCE_LABELS = {
  passive_geofence: 'App riders',
  rfid_scan: 'RFID scans',
  instructor_seed: 'Staff sample',
  simulator: 'Test data',
};

function isValidDateOnly(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_ONLY_PATTERN.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseClockMinutes(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const match = CLOCK_PATTERN.exec(String(value).trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] ? Number(match[3]) : 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  return hour * 60 + minute;
}

function formatClockMinutes(minutes) {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function daysBetweenDates(fromDate, toDate) {
  const fromMs = Date.parse(`${fromDate}T12:00:00Z`);
  const toMs = Date.parse(`${toDate}T12:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

function timeZoneOffsetMs(timezone, ms) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone || 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  const asUtc = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), hour, Number(map.minute), Number(map.second));
  return asUtc - ms;
}

/** Convert a local date and minute of day at the resort into a UTC Date. */
export function localDateTimeToUtc(dateString, minutesOfDay, timezone) {
  const [year, month, day] = dateString.split('-').map(Number);
  const hour = Math.floor(minutesOfDay / 60);
  const minute = minutesOfDay % 60;
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const tz = timezone || 'America/Los_Angeles';
  let utcMs = naiveUtc - timeZoneOffsetMs(tz, naiveUtc);
  utcMs = naiveUtc - timeZoneOffsetMs(tz, utcMs);
  return new Date(utcMs);
}

function localDatePartsFor(timezone, value) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone || 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  const minute = Number(map.minute);
  return {
    dateString: `${map.year}-${map.month}-${map.day}`,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
    time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

function capHistoryPoints(items) {
  if (items.length <= WAIT_HISTORY_MAX_POINTS) return { items, sampled: false };
  const stride = Math.ceil(items.length / WAIT_HISTORY_MAX_POINTS);
  const sampled = [];
  for (let index = 0; index < items.length; index += stride) sampled.push(items[index]);
  if (sampled[sampled.length - 1] !== items[items.length - 1]) sampled.push(items[items.length - 1]);
  return { items: sampled, sampled: true };
}

/**
 * Historical waits for one lift. The admin picks a local date range and a local
 * time-of-day window. Returns measured waits from riders, forecasts, and hourly
 * buckets for a detailed graph.
 */
export async function getLiftWaitHistory(db, {
  lift,
  resort,
  from = null,
  to = null,
  startTime = null,
  endTime = null,
  now = new Date(),
} = {}) {
  if (!lift?.id) throw badRequest('A lift is required.');
  const nowDate = new Date(now);
  const timezone = resort?.timezone || 'America/Los_Angeles';
  const todayDate = localDateFor(timezone, nowDate);
  const fromDate = from === null || from === undefined || String(from).trim() === '' ? addDaysDateString(todayDate, -6) : String(from).trim();
  const toDate = to === null || to === undefined || String(to).trim() === '' ? todayDate : String(to).trim();
  if (!isValidDateOnly(fromDate)) throw badRequest('from must be a date in YYYY-MM-DD format.');
  if (!isValidDateOnly(toDate)) throw badRequest('to must be a date in YYYY-MM-DD format.');
  if (fromDate > toDate) throw badRequest('from must be on or before to.');
  const spanDays = daysBetweenDates(fromDate, toDate) + 1;
  if (spanDays > WAIT_HISTORY_MAX_DAYS) throw badRequest(`The date range can be at most ${WAIT_HISTORY_MAX_DAYS} days.`);
  const startMinutes = parseClockMinutes(startTime, 0);
  const endMinutes = parseClockMinutes(endTime, 23 * 60 + 59);
  if (startMinutes === null) throw badRequest('start_time must be a time like 08:00.');
  if (endMinutes === null) throw badRequest('end_time must be a time like 17:00.');
  if (endMinutes < startMinutes) throw badRequest('end_time must be at or after start_time.');

  const fromIso = localDateTimeToUtc(fromDate, startMinutes, timezone).toISOString();
  const toExclusiveIso = new Date(localDateTimeToUtc(toDate, endMinutes, timezone).getTime() + 60_000).toISOString();
  const lookbackIso = new Date(new Date(fromIso).getTime() - EVALUATION_WINDOW_MINUTES * 60_000).toISOString();

  const observationRows = await all(
    db,
    `SELECT observation_id, observed_at_utc, wait_seconds, source
       FROM anonymized_queue_observations
      WHERE lift_id = ? AND observed_at_utc >= ? AND observed_at_utc < ?
      ORDER BY observed_at_utc ASC`,
    lift.id,
    fromIso,
    toExclusiveIso
  );
  const predictionRows = await all(
    db,
    `SELECT predicted_at_utc, displayed_wait_minutes
       FROM wait_predictions
      WHERE lift_id = ? AND predicted_at_utc >= ? AND predicted_at_utc < ?
      ORDER BY predicted_at_utc ASC`,
    lift.id,
    lookbackIso,
    toExclusiveIso
  );
  const evaluationRows = await all(
    db,
    `SELECT observation_id, predicted_wait_minutes, error_minutes, abs_error_minutes
       FROM prediction_evaluations
      WHERE lift_id = ? AND observed_at_utc >= ? AND observed_at_utc < ?`,
    lift.id,
    fromIso,
    toExclusiveIso
  );

  const inWindow = (value) => {
    const local = localDatePartsFor(timezone, value);
    if (local.dateString < fromDate || local.dateString > toDate) return false;
    return local.minutesOfDay >= startMinutes && local.minutesOfDay <= endMinutes;
  };

  const evaluationByObservation = new Map(evaluationRows.map((row) => [row.observation_id, row]));
  const hourlyMap = new Map();
  const bucketFor = (local) => {
    const key = `${local.dateString}T${String(local.hour).padStart(2, '0')}`;
    let bucket = hourlyMap.get(key);
    if (!bucket) {
      bucket = {
        key,
        local_date: local.dateString,
        hour: local.hour,
        hour_start_utc: localDateTimeToUtc(local.dateString, local.hour * 60, timezone).toISOString(),
        obsSum: 0,
        obsCount: 0,
        obsMax: 0,
        predSum: 0,
        predCount: 0,
      };
      hourlyMap.set(key, bucket);
    }
    return bucket;
  };

  const observations = [];
  let outlierCount = 0;
  for (const obs of observationRows) {
    if (!inWindow(obs.observed_at_utc)) continue;
    const local = localDatePartsFor(timezone, obs.observed_at_utc);
    const evaluation = evaluationByObservation.get(obs.observation_id) || null;
    const previousPrediction = evaluation ? null : findPredictionBefore(predictionRows, obs.observed_at_utc);
    const predictedRaw = evaluation ? Number(evaluation.predicted_wait_minutes) : (previousPrediction ? Number(previousPrediction.displayed_wait_minutes) : null);
    const predicted = predictedRaw !== null && Number.isFinite(predictedRaw) ? round1(predictedRaw) : null;
    const waitMinutes = round1((Number(obs.wait_seconds) || 0) / 60);
    const errorMinutes = evaluation
      ? round1(Number(evaluation.error_minutes) || 0)
      : (predicted === null ? null : round1(predicted - waitMinutes));
    const absErrorMinutes = evaluation
      ? round1(Number(evaluation.abs_error_minutes) || 0)
      : (predicted === null ? null : round1(Math.abs(predicted - waitMinutes)));
    const flag = classifyWaitOutlier({ waitSeconds: obs.wait_seconds, expectedMinutes: predicted });
    if (flag) outlierCount += 1;
    observations.push({
      observed_at_utc: obs.observed_at_utc,
      local_date: local.dateString,
      local_time: local.time,
      hour: local.hour,
      wait_minutes: waitMinutes,
      predicted_wait_minutes: predicted,
      error_minutes: errorMinutes,
      abs_error_minutes: absErrorMinutes,
      outlier: Boolean(flag),
      outlier_label: flag ? outlierFlagLabel(flag) : null,
      source_label: WAIT_SOURCE_LABELS[obs.source] || 'App data',
    });
    const bucket = bucketFor(local);
    bucket.obsSum += waitMinutes;
    bucket.obsCount += 1;
    bucket.obsMax = Math.max(bucket.obsMax, waitMinutes);
  }

  const predictions = [];
  for (const row of predictionRows) {
    if (!inWindow(row.predicted_at_utc)) continue;
    const local = localDatePartsFor(timezone, row.predicted_at_utc);
    const waitMinutes = round1(Number(row.displayed_wait_minutes) || 0);
    predictions.push({
      predicted_at_utc: row.predicted_at_utc,
      local_date: local.dateString,
      local_time: local.time,
      hour: local.hour,
      wait_minutes: waitMinutes,
    });
    const bucket = bucketFor(local);
    bucket.predSum += waitMinutes;
    bucket.predCount += 1;
  }

  const hourly = [...hourlyMap.values()]
    .map((bucket) => ({
      key: bucket.key,
      local_date: bucket.local_date,
      hour: bucket.hour,
      hour_start_utc: bucket.hour_start_utc,
      observations: bucket.obsCount,
      avg_wait_minutes: bucket.obsCount > 0 ? round1(bucket.obsSum / bucket.obsCount) : null,
      max_wait_minutes: bucket.obsCount > 0 ? round1(bucket.obsMax) : null,
      predictions: bucket.predCount,
      avg_predicted_minutes: bucket.predCount > 0 ? round1(bucket.predSum / bucket.predCount) : null,
    }))
    .sort((a, b) => new Date(a.hour_start_utc).getTime() - new Date(b.hour_start_utc).getTime());

  let waitSum = 0;
  let waitMin = Number.POSITIVE_INFINITY;
  let waitMax = Number.NEGATIVE_INFINITY;
  let errorSum = 0;
  let errorCount = 0;
  let withinCount = 0;
  for (const item of observations) {
    waitSum += item.wait_minutes;
    waitMin = Math.min(waitMin, item.wait_minutes);
    waitMax = Math.max(waitMax, item.wait_minutes);
    if (item.abs_error_minutes !== null) {
      errorSum += item.abs_error_minutes;
      errorCount += 1;
      if (item.abs_error_minutes <= ACCURACY_WITHIN_MINUTES) withinCount += 1;
    }
  }
  const predictionSum = predictions.reduce((sum, item) => sum + item.wait_minutes, 0);
  const obsCapped = capHistoryPoints(observations);
  const predCapped = capHistoryPoints(predictions);
  const hourlyCapped = capHistoryPoints(hourly);

  return {
    generated_at: nowIso(nowDate),
    lift: {
      id: lift.id,
      name: lift.name,
      resort_id: lift.resort_id,
      resort_name: resort?.name || '',
      status: lift.status || 'unknown',
      timezone,
    },
    range: {
      from_date: fromDate,
      to_date: toDate,
      start_time: formatClockMinutes(startMinutes),
      end_time: formatClockMinutes(endMinutes),
      from_utc: fromIso,
      to_utc: toExclusiveIso,
      days: spanDays,
      timezone,
    },
    summary: {
      observations: observations.length,
      predictions: predictions.length,
      evaluated: errorCount,
      avg_wait_minutes: observations.length > 0 ? round1(waitSum / observations.length) : null,
      min_wait_minutes: observations.length > 0 ? round1(waitMin) : null,
      max_wait_minutes: observations.length > 0 ? round1(waitMax) : null,
      avg_predicted_minutes: predictions.length > 0 ? round1(predictionSum / predictions.length) : null,
      avg_abs_error_minutes: errorCount > 0 ? round1(errorSum / errorCount) : null,
      within_3_min_pct: errorCount > 0 ? Math.round((withinCount / errorCount) * 100) : null,
      outliers: outlierCount,
    },
    observations: obsCapped.items,
    hourly: hourlyCapped.items,
    predictions: predCapped.items,
    sampled: obsCapped.sampled || predCapped.sampled || hourlyCapped.sampled,
  };
}
