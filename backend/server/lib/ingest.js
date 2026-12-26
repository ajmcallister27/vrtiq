// Validate and store anonymous wait observations in batches.

import { get, transaction } from './db.js';
import { insertDownhillArrival, insertObservation, recalculateLiftWaitState } from './forecast.js';
import { sanitizeObservation, writeAuditLog, AUDIT_SOURCES } from './privacy.js';
import { OUTLIER_MAX_SECONDS, OUTLIER_MIN_SECONDS } from './forecast.js';
import { evaluateObservationForPrediction } from './analytics.js';
import { normalizeQueueMode, normalizeQueueSide } from './queue.js';
import { nowIso } from './util.js';

export const PUBLIC_OBSERVATION_SOURCES = ['passive_geofence'];
export const CLIENT_OBSERVATION_ID_PATTERN = /^[A-Za-z0-9._:-]{8,80}$/;

function reject(reason, clean, extra = {}) {
  return { ok: false, reason, clean, ...extra };
}

/**
 * Validate and persist one sanitized item. Every item produces one anonymized
 * audit row containing only enum-validated sources, known lift IDs (or fixed
 * sentinels), normalized stripped field names, and timestamps.
 */
async function processOne(db, raw, { now, allowRfid = false, preSanitized = false }) {
  const { clean, strippedFields } = preSanitized ? raw : sanitizeObservation(raw);
  const receivedAt = nowIso(now);
  const rawLiftId = typeof clean.lift_id === 'string' ? clean.lift_id.trim() : null;
  const rawSource = typeof clean.source === 'string' ? clean.source.trim() : null;
  const sourceInput = rawSource || 'passive_geofence';
  const auditSource = AUDIT_SOURCES.includes(sourceInput) ? sourceInput : 'invalid_source';
  const waitNumber = Number(clean.wait_seconds);
  const rawWait = Number.isFinite(waitNumber) && Math.abs(waitNumber) <= 86_400 ? waitNumber : null;
  const offlineFlag = Boolean(clean.is_offline_backfill);

  const finishReject = async (reason, auditLiftId) => {
    await writeAuditLog(db, {
      received_at_utc: receivedAt,
      lift_id: auditLiftId,
      source: auditSource,
      accepted: false,
      rejection_reason: reason,
      stripped_fields: strippedFields,
      is_offline_backfill: offlineFlag,
      wait_seconds: rawWait,
    });
    return { ...reject(reason, clean), strippedFields };
  };

  if (!rawLiftId) return finishReject('missing_lift_id', null);
  const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', rawLiftId);
  // Never persist an attacker-supplied unknown lift identifier verbatim.
  if (!lift) return finishReject('unknown_lift', 'unknown_lift');

  const kind = clean.kind === 'downhill_arrival' ? 'downhill_arrival' : 'queue_wait';
  const source = sourceInput;
  const allowedSources = allowRfid ? [...PUBLIC_OBSERVATION_SOURCES, 'rfid_scan'] : PUBLIC_OBSERVATION_SOURCES;
  if (!allowedSources.includes(source)) {
    return finishReject(source === 'rfid_scan' ? 'rfid_source_requires_signed_integration' : 'invalid_source', lift.id);
  }

  if (kind === 'downhill_arrival') {
    const arrivedMs = new Date(clean.arrived_at_utc || nowIso(now)).getTime();
    if (!Number.isFinite(arrivedMs)) return finishReject('invalid_arrival_timestamp', lift.id);
    if (arrivedMs > now.getTime() + 5 * 60_000) return finishReject('timestamp_in_future', lift.id);
    const velocity = Number(clean.velocity_mps ?? 0);
    if (!Number.isFinite(velocity) || velocity < 0 || velocity > 45) return finishReject('invalid_velocity', lift.id);

    await insertDownhillArrival(db, {
      resort_id: lift.resort_id,
      lift_id: lift.id,
      arrived_at_utc: new Date(arrivedMs).toISOString(),
      velocity_mps: velocity,
    });
    await writeAuditLog(db, {
      received_at_utc: receivedAt,
      lift_id: lift.id,
      source,
      accepted: true,
      rejection_reason: null,
      stripped_fields: strippedFields,
      is_offline_backfill: offlineFlag,
      wait_seconds: null,
    });
    return { ok: true, kind: 'downhill_arrival', lift_id: lift.id, clean, strippedFields };
  }

  // Queue wait observation.
  const observedMs = new Date(clean.observed_at_utc).getTime();
  if (!clean.observed_at_utc || !Number.isFinite(observedMs)) return finishReject('invalid_observed_at_utc', lift.id);
  if (observedMs > now.getTime() + 5 * 60_000) return finishReject('timestamp_in_future', lift.id);

  const waitSeconds = Number(clean.wait_seconds);
  if (!Number.isFinite(waitSeconds)) return finishReject('invalid_wait_seconds', lift.id);
  if (waitSeconds < OUTLIER_MIN_SECONDS) return finishReject('outlier_below_15s', lift.id);
  if (waitSeconds > OUTLIER_MAX_SECONDS) return finishReject('outlier_above_7200s', lift.id);

  // A queue side must be left or right, and only lifts marked with two lines
  // can store a side. Single-line lifts keep queue_side null.
  let queueSide = null;
  if (clean.queue_side !== undefined && clean.queue_side !== null && clean.queue_side !== '') {
    const rawSide = typeof clean.queue_side === 'string' ? clean.queue_side.trim().toLowerCase() : '';
    queueSide = normalizeQueueSide(rawSide);
    if (!queueSide) return finishReject('invalid_queue_side', lift.id);
    if (normalizeQueueMode(lift.queue_mode) !== 'dual') {
      return finishReject('queue_side_requires_dual_queue', lift.id);
    }
  }

  let clientObservationId = null;
  const rawClientId = clean.client_observation_id;
  if (rawClientId !== undefined && rawClientId !== null && rawClientId !== '') {
    const candidate = typeof rawClientId === 'string' ? rawClientId.trim() : '';
    if (!CLIENT_OBSERVATION_ID_PATTERN.test(candidate)) return finishReject('invalid_client_observation_id', lift.id);
    clientObservationId = candidate;
  }

  // Idempotent retry: a previously persisted client ID is an accepted no-op.
  if (clientObservationId) {
    const existing = await get(db, 'SELECT observation_id FROM anonymized_queue_observations WHERE client_observation_id = ?', clientObservationId);
    if (existing) {
      return { ok: true, duplicate: true, kind: 'queue_wait', lift_id: lift.id, clean, strippedFields };
    }
  }

  const inserted = await insertObservation(db, {
    lift_id: lift.id,
    observed_at_utc: new Date(observedMs).toISOString(),
    wait_seconds: waitSeconds,
    source,
    is_offline_backfill: offlineFlag,
    queue_side: queueSide,
    client_observation_id: clientObservationId,
  });
  if (inserted.duplicate) {
    return { ok: true, duplicate: true, kind: 'queue_wait', lift_id: lift.id, clean, strippedFields };
  }

  await evaluateObservationForPrediction(db, {
    observationId: inserted.id,
    liftId: lift.id,
    resortId: lift.resort_id,
    observedAtUtc: new Date(observedMs).toISOString(),
    waitSeconds,
    now,
  });

  await writeAuditLog(db, {
    received_at_utc: receivedAt,
    lift_id: lift.id,
    source,
    accepted: true,
    rejection_reason: null,
    stripped_fields: strippedFields,
    is_offline_backfill: offlineFlag,
    wait_seconds: waitSeconds,
  });

  return { ok: true, kind: 'queue_wait', lift_id: lift.id, queue_side: queueSide, clean, strippedFields };
}

export async function processObservationBatch(db, rawObservations, { now = new Date(), allowRfid = false, preSanitized = false, recalculate = true } = {}) {
  const list = Array.isArray(rawObservations) ? rawObservations : [];
  const summary = {
    received: list.length,
    accepted: 0,
    rejected: 0,
    queue_observations_accepted: 0,
    arrivals_accepted: 0,
    accepted_indexes: [],
    rejected_indexes: [],
    rejected_details: [],
    stripped_fields_total: 0,
    duplicates_skipped: 0,
    recalculated_lifts: [],
  };
  const affectedLifts = new Set();

  await transaction(db, async (txDb) => {
    for (let index = 0; index < list.length; index += 1) {
      const result = await processOne(txDb, list[index], { now, allowRfid, preSanitized });
      if (Array.isArray(result.strippedFields)) summary.stripped_fields_total += result.strippedFields.length;
      if (result.ok) {
        summary.accepted += 1;
        summary.accepted_indexes.push(index);
        if (result.duplicate) {
          summary.duplicates_skipped += 1;
          continue;
        }
        if (result.kind === 'downhill_arrival') summary.arrivals_accepted += 1;
        else summary.queue_observations_accepted += 1;
        affectedLifts.add(result.lift_id);
      } else {
        summary.rejected += 1;
        summary.rejected_indexes.push(index);
        summary.rejected_details.push({ index, reason: result.reason });
      }
    }
  });

  // Recalculate after the transaction commits so forecast reads the new rows.
  // The Cloudflare backup skips this inline work to stay inside its subrequest
  // limit; its scheduled refresh recalculates the states instead.
  if (recalculate) {
    for (const liftId of affectedLifts) {
      const state = await recalculateLiftWaitState(db, liftId, { now });
      if (state) summary.recalculated_lifts.push(liftId);
    }
  }

  return summary;
}
