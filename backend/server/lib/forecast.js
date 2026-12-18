// Wait-state math: live medians, time decay, forecasts, snow, arrivals, and outliers.

import { all, get, parseJsonColumn, run } from './db.js';
import { clamp, getDayType, getLocalParts, nowIso, uuid } from './util.js';
import { recordPredictionSnapshot } from './analytics.js';
import { measureResortSnowResponse } from './snowResponse.js';
import {
  QUEUE_SIDES,
  normalizeQueueMode,
  normalizeQueueSide,
  summarizeQueueSideState,
} from './queue.js';

export const STALENESS_MINUTES = 15;
export const OUTLIER_MIN_SECONDS = 15;
export const OUTLIER_MAX_SECONDS = 7200;
export const DECAY_HALF_LIFE_MINUTES = 7.5;
export const POWDER_THRESHOLD_INCHES = 6;
export const OVERFLOW_WEIGHT = 0.65;
export const SURGE_WINDOW_MINUTES = 10;
export const SURGE_FACTOR = 6;
export const MAX_SURGE_MINUTES = 8;

function asNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function roundWait(value) {
  return clamp(Math.round(asNumber(value, 0)), 0, 180);
}

/**
 * Time-decayed weighted median. Recent observations weigh more, with an
 * exponential half-life of 7.5 minutes by default.
 */
export function timeDecayedWeightedMedian(observations, now = new Date(), halfLifeMinutes = DECAY_HALF_LIFE_MINUTES) {
  if (!observations || observations.length === 0) return null;
  const nowMs = new Date(now).getTime();
  const weighted = observations
    .map((obs) => {
      const observedMs = new Date(obs.observed_at_utc).getTime();
      const ageMinutes = Math.max(0, (nowMs - observedMs) / 60_000);
      return {
        waitMinutes: asNumber(obs.wait_seconds) / 60,
        weight: Math.pow(0.5, ageMinutes / halfLifeMinutes),
      };
    })
    .filter((entry) => Number.isFinite(entry.waitMinutes) && entry.weight > 0)
    .sort((a, b) => a.waitMinutes - b.waitMinutes);

  if (weighted.length === 0) return null;
  const totalWeight = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  let cumulative = 0;
  for (const entry of weighted) {
    cumulative += entry.weight;
    if (cumulative >= totalWeight / 2) return entry.waitMinutes;
  }
  return weighted[weighted.length - 1].waitMinutes;
}

export function selectCurve(curves, dayType, hourLocal) {
  if (!curves || curves.length === 0) return null;
  const exact = curves.find((curve) => curve.day_type === dayType && Number(curve.hour_local) === Number(hourLocal));
  if (exact) return exact;
  return curves.find((curve) => curve.day_type === dayType) || null;
}

export function selectBaselineWait(curves, dayType, hourLocal) {
  const curve = selectCurve(curves, dayType, hourLocal);
  return curve ? asNumber(curve.baseline_wait_minutes, 0) : 0;
}

/**
 * Snow-driven demand factor. The factor is measured from real rider wait
 * reports by snowResponse.js. With no real data the factor is 1.
 */
export function snowDemandMultiplier(snow) {
  if (!snow) return 1;
  return clamp(asNumber(snow.demand_multiplier, 1), 0.5, 2);
}

/**
 * Powder-day multiplier on 6+ inch days. A measured powder multiplier wins;
 * otherwise the lift curve can define one. Default curves use 1 (no effect).
 */
export function selectPowderMultiplier(curve, snow) {
  if (!snow || asNumber(snow.new_snow_24h_inches, 0) < POWDER_THRESHOLD_INCHES) return 1;
  if (snow.powder_multiplier !== null && snow.powder_multiplier !== undefined && snow.powder_multiplier !== '') {
    return clamp(asNumber(snow.powder_multiplier, 1), 0.5, 3);
  }
  const raw = curve?.powder_day_multiplier;
  const value = raw === null || raw === undefined || raw === '' ? 1 : asNumber(raw, 1);
  return clamp(value, 0.5, 3);
}

/** Combined snow + powder multiplier (used by callers without per-curve data). */
export function effectiveDemandMultiplier(snow) {
  if (!snow) return 1;
  return snowDemandMultiplier(snow) * selectPowderMultiplier(null, snow);
}

export function computePredictiveBase({ targetLift, allLifts = [], curvesByLift = new Map(), curves = [], snow, dayType, hourLocal }) {
  const curve = selectCurve(curves, dayType, hourLocal);
  const baseline = curve ? asNumber(curve.baseline_wait_minutes, 0) : 0;
  const snowMultiplier = snowDemandMultiplier(snow);
  const powderMultiplier = selectPowderMultiplier(curve, snow);
  const demandMultiplier = snowMultiplier * powderMultiplier;
  let overflowMinutes = 0;
  let overflowWithoutSnowMinutes = 0;
  const overflowSources = [];

  const targetCapacity = Math.max(1, asNumber(targetLift.uphill_capacity_per_hour, 1));
  for (const other of allLifts) {
    if (!other || other.id === targetLift.id) continue;
    if (other.resort_id !== targetLift.resort_id) continue;
    if (!['closed', 'hold', 'wind_hold'].includes(other.status)) continue;
    const overflowTargets = Array.isArray(other.adjacent_overflow_lift_ids)
      ? other.adjacent_overflow_lift_ids
      : parseJsonColumn(other.adjacent_overflow_lift_ids, []);
    if (!overflowTargets.includes(targetLift.id)) continue;

    const otherCurves = curvesByLift.get(other.id) || [];
    const otherCurve = selectCurve(otherCurves, dayType, hourLocal);
    const otherBaseline = otherCurve ? asNumber(otherCurve.baseline_wait_minutes, 0) : 0;
    const otherForecast = otherBaseline * snowMultiplier * selectPowderMultiplier(otherCurve, snow);
    const capacityRatio = asNumber(other.uphill_capacity_per_hour, 1) / targetCapacity;
    const contribution = otherForecast * capacityRatio * OVERFLOW_WEIGHT;
    const contributionWithoutSnow = otherBaseline * capacityRatio * OVERFLOW_WEIGHT;
    if (contribution > 0) {
      overflowMinutes += contribution;
      overflowWithoutSnowMinutes += contributionWithoutSnow;
      overflowSources.push({
        lift_id: other.id,
        lift_name: other.name,
        status: other.status,
        contribution_minutes: contribution,
        capacity_ratio: capacityRatio,
      });
    }
  }

  const baseWait = baseline * demandMultiplier + overflowMinutes;
  const baseWaitWithoutSnow = baseline + overflowWithoutSnowMinutes;
  return {
    baseline_wait_minutes: baseline,
    snow_multiplier: snowMultiplier,
    powder_multiplier: powderMultiplier,
    demand_multiplier: demandMultiplier,
    base_wait_minutes: baseWait,
    base_wait_without_snow_minutes: baseWaitWithoutSnow,
    snow_impact_minutes: baseWait - baseWaitWithoutSnow,
    overflow_minutes: overflowMinutes,
    overflow_sources: overflowSources,
  };
}

export function computeSurgeMinutes(arrivals, now = new Date()) {
  const nowMs = new Date(now).getTime();
  const windowStart = nowMs - SURGE_WINDOW_MINUTES * 60_000;
  const recent = (arrivals || []).filter((arrival) => {
    const time = new Date(arrival.arrived_at_utc).getTime();
    return Number.isFinite(time) && time >= windowStart && time <= nowMs;
  });
  const ratePerMinute = recent.length / SURGE_WINDOW_MINUTES;
  return {
    arrivals_count: recent.length,
    rate_per_minute: ratePerMinute,
    surge_minutes: Math.min(MAX_SURGE_MINUTES, Math.round(ratePerMinute * SURGE_FACTOR)),
  };
}

/**
 * Pure wait-state calculation used by the live engine and unit tests.
 */
export function calculateWaitState({ lift, curves = [], snow = null, allLifts = [], curvesByLift = new Map(), observations = [], arrivals = [], dayType, hourLocal, now = new Date() }) {
  const nowDate = new Date(now);
  const cutoffMs = nowDate.getTime() - STALENESS_MINUTES * 60_000;
  const recentObservations = (observations || [])
    .filter((obs) => {
      const t = new Date(obs.observed_at_utc).getTime();
      return Number.isFinite(t) && t >= cutoffMs && t <= nowDate.getTime();
    })
    .sort((a, b) => new Date(a.observed_at_utc) - new Date(b.observed_at_utc));

  const predictive = computePredictiveBase({
    targetLift: lift,
    allLifts,
    curvesByLift,
    curves,
    snow,
    dayType,
    hourLocal,
  });
  const predictiveBase = predictive.base_wait_minutes;
  const surge = computeSurgeMinutes(arrivals, nowDate);
  const count = recentObservations.length;
  let latestObservation = count > 0 ? recentObservations[count - 1] : null;
  const liveWait = count > 0 ? timeDecayedWeightedMedian(recentObservations, nowDate) : null;
  const recentRfid = recentObservations.filter((obs) => obs.source === 'rfid_scan');
  const latestRfid = recentRfid.length > 0 ? recentRfid[recentRfid.length - 1] : null;

  let dataMode;
  let displayedFloat;
  let confidence;
  let provenanceLabel;

  if (latestRfid) {
    // A fresh RFID gate throughput reading overrides passive checkpoint readings.
    dataMode = 'live';
    displayedFloat = asNumber(latestRfid.wait_seconds, 0) / 60;
    confidence = 0.96;
    provenanceLabel = 'Live · RFID gate throughput';
    latestObservation = latestRfid;
  } else if (count >= 2) {
    dataMode = 'live';
    displayedFloat = liveWait;
    confidence = Math.min(0.98, 0.82 + Math.min(count, 6) * 0.025);
    provenanceLabel = 'Live · Passive geofence checkpoints';
  } else if (count === 1) {
    dataMode = 'blended';
    displayedFloat = 0.6 * liveWait + 0.4 * predictiveBase;
    confidence = 0.72;
    provenanceLabel = 'Blended · Live checkpoint + forecast';
  } else {
    dataMode = 'predictive_forecast';
    displayedFloat = predictiveBase;
    const hasCurve = Boolean(curves && curves.some((curve) => curve.day_type === dayType && Number(curve.hour_local) === Number(hourLocal)));
    confidence = clamp(0.38 + (snow ? 0.14 : 0) + (hasCurve ? 0.12 : 0), 0.3, 0.68);
    provenanceLabel = 'Forecasted · Snow & historical trends';
  }

  const displayed = roundWait(displayedFloat);
  const predictedArrival = roundWait(displayedFloat + surge.surge_minutes);

  return {
    lift_id: lift.id,
    displayed_wait_minutes: displayed,
    predicted_arrival_wait_minutes: predictedArrival,
    data_mode: dataMode,
    last_live_reading_at: latestObservation ? nowIso(latestObservation.observed_at_utc) : null,
    confidence_score: Number(confidence.toFixed(3)),
    provenance_label: provenanceLabel,
    updated_at: nowIso(nowDate),
    forecast_wait_minutes: roundWait(predictiveBase),
    forecast_without_snow_minutes: roundWait(predictive.base_wait_without_snow_minutes),
    snow_impact_minutes: Math.round(predictive.snow_impact_minutes),
    snow_multiplier: Number(predictive.demand_multiplier.toFixed(4)),
    snow_basis: snow?.snow_basis === 'measured' ? 'measured' : 'none',
    snow_samples: Math.max(0, Math.round(asNumber(snow?.snow_samples, 0))),
    diagnostics: {
      recent_observation_count: count,
      staleness_cutoff_minutes: STALENESS_MINUTES,
      live_wait_minutes: liveWait === null ? null : Number(liveWait.toFixed(2)),
      predictive_base_wait_minutes: Number(predictiveBase.toFixed(2)),
      baseline_wait_minutes: predictive.baseline_wait_minutes,
      snow_impact_minutes: Number(predictive.snow_impact_minutes.toFixed(2)),
      snow_multiplier: Number(predictive.snow_multiplier.toFixed(4)),
      powder_multiplier: Number(predictive.powder_multiplier.toFixed(4)),
      demand_multiplier: Number(predictive.demand_multiplier.toFixed(4)),
      snow_basis: snow?.snow_basis === 'measured' ? 'measured' : 'none',
      snow_samples: Math.max(0, Math.round(asNumber(snow?.snow_samples, 0))),
      rfid_override: Boolean(latestRfid),
      rfid_wait_minutes: latestRfid ? Number((asNumber(latestRfid.wait_seconds, 0) / 60).toFixed(2)) : null,
      overflow_minutes: Number(predictive.overflow_minutes.toFixed(2)),
      overflow_sources: predictive.overflow_sources,
      downhill_arrivals_10m: surge.arrivals_count,
      surge_minutes: surge.surge_minutes,
      day_type: dayType,
      hour_local: hourLocal,
    },
  };
}

export function hydrateLiftRow(row) {
  if (!row) return null;
  return {
    ...row,
    queue_mode: normalizeQueueMode(row.queue_mode),
    snowboard_friendly: Boolean(row.snowboard_friendly),
    terrain_difficulty: parseJsonColumn(row.terrain_difficulty, []),
    adjacent_overflow_lift_ids: parseJsonColumn(row.adjacent_overflow_lift_ids, []),
    queue_entry_geofence: parseJsonColumn(row.queue_entry_geofence, null),
    chair_load_geofence: parseJsonColumn(row.chair_load_geofence, null),
    top_unload_geofence: parseJsonColumn(row.top_unload_geofence, null),
  };
}

export async function getLiftStateRow(db, liftId) {
  return (await get(db, 'SELECT * FROM lift_wait_states WHERE lift_id = ?', liftId)) || null;
}

/**
 * Pure side-by-side wait calculation for a lift with two queue lines. Each
 * side uses only its own fresh geofence waits, with the same forecast, snow,
 * staleness, and arrival surge rules as the lift overall. Whole-lift RFID
 * readings are not assigned to a side because they do not tell us the line.
 */
export function calculateQueueLineStates({
  lift,
  curves = [],
  snow = null,
  allLifts = [],
  curvesByLift = new Map(),
  observations = [],
  arrivals = [],
  dayType,
  hourLocal,
  now = new Date(),
}) {
  if (normalizeQueueMode(lift?.queue_mode) !== 'dual') return null;
  const sides = {};
  for (const side of QUEUE_SIDES) {
    const sideObservations = (observations || []).filter(
      (obs) => normalizeQueueSide(obs.queue_side) === side && obs.source !== 'rfid_scan'
    );
    const computed = calculateWaitState({
      lift,
      curves,
      snow,
      allLifts,
      curvesByLift,
      observations: sideObservations,
      arrivals,
      dayType,
      hourLocal,
      now,
    });
    sides[side] = summarizeQueueSideState(computed, side);
  }
  return { mode: 'dual', sides };
}

/**
 * Recalculate one lift state from live observations, snow, curves, closures,
 * downhill arrivals, and optional RFID readings. Persists to lift_wait_states.
 */
export async function recalculateLiftWaitState(db, liftId, { now = new Date() } = {}) {
  const rawLift = await get(db, 'SELECT * FROM lifts WHERE id = ?', liftId);
  if (!rawLift) return null;
  const lift = hydrateLiftRow(rawLift);
  const resort = await get(db, 'SELECT * FROM resorts WHERE id = ?', lift.resort_id);
  const timezone = resort?.timezone || 'America/Los_Angeles';
  const local = getLocalParts(timezone, now);
  const dayType = getDayType(local);
  const hourLocal = local.hour;

  const resortLifts = (await all(db, 'SELECT * FROM lifts WHERE resort_id = ?', lift.resort_id)).map(hydrateLiftRow);
  const curvesByLift = new Map();
  const curves = [];
  for (const item of resortLifts) {
    const itemCurves = await all(db, 'SELECT * FROM historical_wait_curves WHERE lift_id = ?', item.id);
    curvesByLift.set(item.id, itemCurves);
    if (item.id === lift.id) curves.push(...itemCurves);
  }

  const rawSnow = (await get(
    db,
    'SELECT * FROM snow_conditions WHERE resort_id = ? ORDER BY recorded_date DESC, created_at DESC LIMIT 1',
    lift.resort_id
  )) || null;
  // Snow only changes a forecast when real rider wait reports at this
  // mountain show how waits shift on snowy days compared with dry days.
  let snow = rawSnow;
  if (rawSnow) {
    const response = await measureResortSnowResponse(db, { id: lift.resort_id, timezone }, rawSnow, { now });
    snow = {
      ...rawSnow,
      demand_multiplier: response.demand_multiplier,
      powder_multiplier: response.powder_multiplier,
      snow_basis: response.current_basis,
      snow_samples: response.total_samples,
    };
  }

  const nowMs = new Date(now).getTime();
  const cutoffIso = new Date(nowMs - STALENESS_MINUTES * 60_000).toISOString();
  const observations = await all(
    db,
    'SELECT observation_id, lift_id, observed_at_utc, wait_seconds, source, is_offline_backfill, queue_side FROM anonymized_queue_observations WHERE lift_id = ? AND observed_at_utc >= ? AND observed_at_utc <= ? ORDER BY observed_at_utc ASC',
    lift.id,
    cutoffIso,
    nowIso(now)
  );
  const surgeCutoffIso = new Date(nowMs - SURGE_WINDOW_MINUTES * 60_000).toISOString();
  const arrivals = await all(
    db,
    'SELECT id, lift_id, arrived_at_utc, velocity_mps FROM downhill_arrivals WHERE lift_id = ? AND arrived_at_utc >= ? AND arrived_at_utc <= ?',
    lift.id,
    surgeCutoffIso,
    nowIso(now)
  );

  const computed = calculateWaitState({
    lift,
    curves,
    snow,
    allLifts: resortLifts,
    curvesByLift,
    observations,
    arrivals,
    dayType,
    hourLocal,
    now,
  });
  const queueLines = calculateQueueLineStates({
    lift,
    curves,
    snow,
    allLifts: resortLifts,
    curvesByLift,
    observations,
    arrivals,
    dayType,
    hourLocal,
    now,
  });
  const queueSidesJson = queueLines ? JSON.stringify(queueLines) : '{}';

  await run(
    db,
    `INSERT INTO lift_wait_states
      (lift_id, displayed_wait_minutes, predicted_arrival_wait_minutes, data_mode, last_live_reading_at, confidence_score, provenance_label, updated_at, forecast_wait_minutes, forecast_without_snow_minutes, snow_impact_minutes, snow_multiplier, snow_samples, snow_basis, queue_sides)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(lift_id) DO UPDATE SET
       displayed_wait_minutes = excluded.displayed_wait_minutes,
       predicted_arrival_wait_minutes = excluded.predicted_arrival_wait_minutes,
       data_mode = excluded.data_mode,
       last_live_reading_at = excluded.last_live_reading_at,
       confidence_score = excluded.confidence_score,
       provenance_label = excluded.provenance_label,
       updated_at = excluded.updated_at,
       forecast_wait_minutes = excluded.forecast_wait_minutes,
       forecast_without_snow_minutes = excluded.forecast_without_snow_minutes,
       snow_impact_minutes = excluded.snow_impact_minutes,
       snow_multiplier = excluded.snow_multiplier,
       snow_samples = excluded.snow_samples,
       snow_basis = excluded.snow_basis,
       queue_sides = excluded.queue_sides`,
    computed.lift_id,
    computed.displayed_wait_minutes,
    computed.predicted_arrival_wait_minutes,
    computed.data_mode,
    computed.last_live_reading_at,
    computed.confidence_score,
    computed.provenance_label,
    computed.updated_at,
    computed.forecast_wait_minutes,
    computed.forecast_without_snow_minutes,
    computed.snow_impact_minutes,
    computed.snow_multiplier,
    computed.snow_samples,
    computed.snow_basis,
    queueSidesJson
  );

  await recordPredictionSnapshot(db, { lift: rawLift, state: computed, now });

  return { ...computed, queue_sides: queueLines };
}

export async function recalculateResortWaitStates(db, resortId, { now = new Date() } = {}) {
  const lifts = await all(db, 'SELECT id FROM lifts WHERE resort_id = ?', resortId);
  const states = [];
  for (const lift of lifts) {
    const state = await recalculateLiftWaitState(db, lift.id, { now });
    if (state) states.push(state);
  }
  return states;
}

export async function recalculateAllWaitStates(db, { now = new Date() } = {}) {
  const lifts = await all(db, 'SELECT id FROM lifts');
  const states = [];
  for (const lift of lifts) {
    const state = await recalculateLiftWaitState(db, lift.id, { now });
    if (state) states.push(state);
  }
  return states;
}

export async function insertObservation(db, observation) {
  const clientId = observation.client_observation_id ? String(observation.client_observation_id) : null;
  if (clientId) {
    const existing = await get(db, 'SELECT observation_id FROM anonymized_queue_observations WHERE client_observation_id = ?', clientId);
    if (existing) return { id: existing.observation_id, duplicate: true };
  }
  const id = observation.observation_id || uuid();
  const queueSide = normalizeQueueSide(observation.queue_side);
  try {
    await run(
      db,
      `INSERT INTO anonymized_queue_observations
        (observation_id, client_observation_id, lift_id, observed_at_utc, wait_seconds, source, is_offline_backfill, queue_side)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      clientId,
      observation.lift_id,
      observation.observed_at_utc,
      Math.round(Number(observation.wait_seconds)),
      observation.source,
      observation.is_offline_backfill ? 1 : 0,
      queueSide
    );
  } catch (error) {
    if (clientId && /UNIQUE/i.test(String(error?.message || ''))) {
      const existing = await get(db, 'SELECT observation_id FROM anonymized_queue_observations WHERE client_observation_id = ?', clientId);
      if (existing) return { id: existing.observation_id, duplicate: true };
    }
    throw error;
  }
  return { id, duplicate: false };
}

export async function insertDownhillArrival(db, arrival) {
  const id = uuid();
  await run(
    db,
    'INSERT INTO downhill_arrivals (id, resort_id, lift_id, arrived_at_utc, velocity_mps) VALUES (?, ?, ?, ?, ?)',
    id,
    arrival.resort_id,
    arrival.lift_id,
    arrival.arrived_at_utc,
    Number(arrival.velocity_mps || 0)
  );
  return id;
}
