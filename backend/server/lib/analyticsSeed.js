import { all, batch, get, transaction } from './db.js';
import { addDaysDateString, localDateFor } from './analytics.js';
import { clamp, nowIso } from './util.js';

const ANALYTICS_DAY_OFFSETS = 7;

const PREDICTION_INSERT = `INSERT OR IGNORE INTO wait_predictions
  (id, resort_id, lift_id, predicted_at_utc, displayed_wait_minutes, forecast_wait_minutes, predicted_arrival_wait_minutes, data_mode, confidence_score, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const OBSERVATION_INSERT = `INSERT OR IGNORE INTO anonymized_queue_observations
  (observation_id, client_observation_id, lift_id, observed_at_utc, wait_seconds, source, is_offline_backfill)
  VALUES (?, NULL, ?, ?, ?, 'passive_geofence', 0)`;

const EVALUATION_INSERT = `INSERT OR IGNORE INTO prediction_evaluations
  (id, prediction_id, observation_id, resort_id, lift_id, predicted_at_utc, observed_at_utc, predicted_wait_minutes, actual_wait_minutes, error_minutes, abs_error_minutes, within_3_min, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const PRESENCE_INSERT = `INSERT OR IGNORE INTO app_presence
  (visitor_hash, activity_date, resort_id, lift_id, state, queue_entered_at, loaded_at, wait_seconds, mode, first_seen_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function stringSeed(text) {
  let hash = 7;
  for (const ch of String(text)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash;
}

function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function pushPredictionSample(statements, { resortId, lift, predictedAt, observedAt, predicted, actualMinutes, dataMode, createdAt, key }) {
  const predictionId = `seed-pred-${key}`;
  const observationId = `seed-obs-${key}`;
  const actualRounded = round1(actualMinutes);
  const waitSeconds = Math.max(15, Math.round(actualMinutes * 60));
  const errorMinutes = round1(predicted - actualRounded);
  const absErrorMinutes = round1(Math.abs(predicted - actualRounded));
  statements.push({
    sql: PREDICTION_INSERT,
    params: [
      predictionId, resortId, lift.id, predictedAt.toISOString(), predicted,
      clamp(predicted + ((stringSeed(lift.id) % 3) - 1), 0, 60), predicted + 1,
      dataMode, 0.55, createdAt,
    ],
  });
  statements.push({
    sql: OBSERVATION_INSERT,
    params: [observationId, lift.id, observedAt.toISOString(), waitSeconds],
  });
  statements.push({
    sql: EVALUATION_INSERT,
    params: [
      `seed-eval-${key}`, predictionId, observationId, resortId, lift.id, predictedAt.toISOString(), observedAt.toISOString(),
      predicted, actualRounded, errorMinutes, absErrorMinutes, absErrorMinutes <= 3 ? 1 : 0, createdAt,
    ],
  });
}

/**
 * Demo analytics rows for the seeded mountains: daily visitors, prediction
 * history with accuracy checks, active app riders on open lifts, and large
 * outliers. All rows use deterministic IDs and are written in one transaction,
 * so a retry after a failed start cannot duplicate data.
 */
export async function seedAdminAnalytics(db, { now = new Date() } = {}) {
  const existing = await get(db, "SELECT id FROM wait_predictions WHERE id LIKE 'seed-%' LIMIT 1");
  if (existing) return { seeded: false };

  const nowDate = new Date(now);
  const nowMs = nowDate.getTime();
  const createdAt = nowIso(nowDate);
  const resorts = await all(db, 'SELECT * FROM resorts ORDER BY name ASC');
  const statements = [];

  for (const resort of resorts) {
    const lifts = await all(db, 'SELECT * FROM lifts WHERE resort_id = ? ORDER BY name ASC', resort.id);
    if (lifts.length === 0) continue;
    const timezone = resort.timezone || 'America/Los_Angeles';
    const todayDate = localDateFor(timezone, nowDate);
    const snow = await get(db, 'SELECT demand_multiplier, new_snow_24h_inches FROM snow_conditions WHERE resort_id = ? ORDER BY recorded_date DESC, created_at DESC LIMIT 1', resort.id);
    const demand = clamp(Number(snow?.demand_multiplier) || 1, 0.7, 1.6);

    // Daily anonymous visitors for the last 7 days.
    for (let dayOffset = 0; dayOffset < ANALYTICS_DAY_OFFSETS; dayOffset += 1) {
      const date = addDaysDateString(todayDate, -dayOffset);
      const rng = makeRng(stringSeed(`${resort.id}-${date}`));
      const baseUsers = resort.id === 'alpental' ? 16 : 11;
      const users = Math.max(5, Math.round(baseUsers * (0.7 + rng() * 0.6) * (dayOffset === 0 ? 0.75 : 1)));
      for (let i = 0; i < users; i += 1) {
        const firstSeen = new Date(nowMs - dayOffset * 24 * 3600_000 - (35 + i * 7) * 60_000);
        const updatedAt = new Date(firstSeen.getTime() + (1 + (i % 3)) * 60_000);
        if (updatedAt.getTime() > nowMs) continue;
        statements.push({
          sql: PRESENCE_INSERT,
          params: [
            `seed-visitor-${resort.id}-${date}-${i}`, localDateFor(timezone, firstSeen), resort.id, null, 'browsing',
            null, null, null, i % 4 === 0 ? 'fallback' : 'location', firstSeen.toISOString(), updatedAt.toISOString(),
          ],
        });
      }
    }

    // Prediction history and rider checks for each lift.
    const slotMinutes = [480, 360, 240, 120, 24];
    const slotFactor = [0.7, 0.85, 1.0, 0.95, 0.8];
    const errorPattern = [1, -2, 0.5, 4, -1, 3, -4, 0.5];
    for (const lift of lifts) {
      const liftSeed = stringSeed(lift.id);
      const peak = clamp(3 + 12000 / Math.max(100, Number(lift.uphill_capacity_per_hour) || 1200) + (Number(lift.vertical_feet) || 0) / 1500, 4, 20);
      for (let dayOffset = 0; dayOffset < ANALYTICS_DAY_OFFSETS; dayOffset += 1) {
        for (let slot = 0; slot < slotMinutes.length; slot += 1) {
          const minutesAgo = dayOffset === 0 ? slotMinutes[slot] : dayOffset * 1440 + (slot === slotMinutes.length - 1 ? 38 : slotMinutes[slot]);
          const predictedAt = new Date(nowMs - minutesAgo * 60_000);
          const observedAt = new Date(predictedAt.getTime() + 3 * 60_000);
          if (observedAt.getTime() > nowMs) continue;
          const noise = ((liftSeed + dayOffset * 5 + slot * 3) % 5) - 2;
          const predicted = clamp(Math.round(peak * demand * slotFactor[slot] + noise), 2, 40);
          const error = errorPattern[(liftSeed + dayOffset + slot) % errorPattern.length];
          const actualMinutes = Math.max(1.5, predicted + error);
          const dataMode = slot % 3 === 0 ? 'predictive_forecast' : slot % 3 === 1 ? 'blended' : 'live';
          pushPredictionSample(statements, {
            resortId: resort.id, lift, predictedAt, observedAt, predicted, actualMinutes, dataMode, createdAt,
            key: `${resort.id}-${lift.id}-${dayOffset}-${slot}`,
          });
        }
      }
    }

    // Two clear large-wait examples to flag for review. The first observation
    // sits just outside the 15-minute live window so board waits stay stable.
    const outlierA = { predictedAt: new Date(nowMs - 21 * 60_000), observedAt: new Date(nowMs - 17 * 60_000), predicted: 14, actualMinutes: 52, dataMode: 'predictive_forecast' };
    pushPredictionSample(statements, { resortId: resort.id, lift: lifts[0], ...outlierA, createdAt, key: `${resort.id}-outlier-a` });
    if (lifts[1]) {
      const outlierB = { predictedAt: new Date(nowMs - (2 * 60 + 7) * 60_000), observedAt: new Date(nowMs - (2 * 60 + 2) * 60_000), predicted: 9, actualMinutes: 34, dataMode: 'blended' };
      pushPredictionSample(statements, { resortId: resort.id, lift: lifts[1], ...outlierB, createdAt, key: `${resort.id}-outlier-b` });
    }

    // A few app users on the mountain right now (riding or waiting in line).
    // Only open lifts get live riders so the dashboard never shows riders on a
    // closed lift.
    const openLifts = lifts.filter((lift) => lift.status === 'open');
    const activePlans = [
      openLifts[0] && { key: 'rider-0', lift: openLifts[0], state: 'riding', queueAgoMin: 11, loadedAgoMin: 3, updatedAgoSec: 25 },
      openLifts[1] && { key: 'queue-1', lift: openLifts[1], state: 'in_queue', queueAgoMin: 4, updatedAgoSec: 40 },
      openLifts[2] && { key: 'rider-2', lift: openLifts[2], state: 'riding', queueAgoMin: 13, loadedAgoMin: 2, updatedAgoSec: 55 },
      { key: 'skiing-0', lift: null, state: 'skiing', updatedAgoSec: 20 },
    ].filter(Boolean);
    for (const plan of activePlans) {
      const queueEnteredAt = plan.queueAgoMin ? new Date(nowMs - plan.queueAgoMin * 60_000) : null;
      const loadedAt = plan.loadedAgoMin ? new Date(nowMs - plan.loadedAgoMin * 60_000) : null;
      const waitSeconds = plan.state === 'riding' ? Math.round((plan.queueAgoMin - plan.loadedAgoMin) * 60) : null;
      const updatedAt = new Date(nowMs - plan.updatedAgoSec * 1000);
      const firstSeen = new Date(nowMs - ((plan.queueAgoMin || 25) + 35) * 60_000);
      statements.push({
        sql: PRESENCE_INSERT,
        params: [
          `seed-active-${resort.id}-${plan.key}`, todayDate, resort.id, plan.lift?.id || null, plan.state,
          queueEnteredAt ? queueEnteredAt.toISOString() : null,
          loadedAt ? loadedAt.toISOString() : null,
          waitSeconds,
          plan.lift ? 'location' : 'fallback',
          firstSeen.toISOString(),
          updatedAt.toISOString(),
        ],
      });
    }
  }

  if (statements.length > 0) {
    await transaction(db, async (txDb) => {
      for (let offset = 0; offset < statements.length; offset += 120) {
        await batch(txDb, statements.slice(offset, offset + 120));
      }
    });
  }
  return { seeded: statements.length > 0, statements: statements.length };
}
