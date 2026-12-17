// Classify snow conditions and demand bands for forecasts and reports.

import { all } from './db.js';
import { clamp, getLocalParts } from './util.js';

// Snow condition bands used for both wait forecasts and the admin graph.
export const SNOW_BAND_KEYS = Object.freeze(['powder', 'fresh', 'light', 'none', 'rain']);

// A snow band needs this many real wait reports, and the dry band needs this
// many too, before a measured multiplier is used.
export const MIN_SNOW_SAMPLES = 3;
export const SNOW_SAMPLE_WINDOW_DAYS = 120;

function round1(value) {
  return Number((Number(value) || 0).toFixed(1));
}

export function median(values) {
  const list = (Array.isArray(values) ? values : [])
    .map(Number)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  if (list.length === 0) return null;
  const middle = Math.floor(list.length / 2);
  return list.length % 2 === 1 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
}

export function getSnowScenarioKey(snow) {
  if (!snow) return 'none';
  const surface = String(snow.surface_condition || '').toLowerCase();
  if (surface.includes('rain') || surface.includes('wet') || surface.includes('ice')) return 'rain';
  const newSnow = Number(snow.new_snow_24h_inches) || 0;
  if (newSnow >= 6) return 'powder';
  if (newSnow >= 2) return 'fresh';
  if (newSnow >= 0.5) return 'light';
  return 'none';
}

/**
 * Measure how snow changes waits from real rider wait reports. The dry band
 * (under 0.5 in of new snow) is the baseline. A band only gets a multiplier
 * when both it and the dry baseline have at least minSamples reports. With
 * no real data, the multiplier is 1 and the snow effect is 0.
 */
export function summarizeSnowWaitSamples(samples = [], { currentKey = 'none', minSamples = MIN_SNOW_SAMPLES } = {}) {
  const byBand = Object.fromEntries(SNOW_BAND_KEYS.map((key) => [key, []]));
  for (const sample of Array.isArray(samples) ? samples : []) {
    const key = SNOW_BAND_KEYS.includes(sample?.scenario_key) ? sample.scenario_key : 'none';
    const wait = Number(sample?.wait_minutes);
    if (Number.isFinite(wait) && wait >= 0) byBand[key].push(wait);
  }
  const dryValues = byBand.none;
  const dryMedian = dryValues.length >= minSamples ? median(dryValues) : null;
  const bands = {};
  for (const key of SNOW_BAND_KEYS) {
    const values = byBand[key];
    const bandMedian = values.length > 0 ? median(values) : null;
    const avg = values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    let multiplier = null;
    let basis = 'none';
    // The dry band is the baseline. Only snow and rain bands get a measured multiplier.
    if (key !== 'none' && values.length >= minSamples && dryMedian !== null && dryMedian > 0 && bandMedian !== null) {
      multiplier = Number(clamp(bandMedian / dryMedian, 0.5, 2).toFixed(3));
      basis = 'measured';
    }
    bands[key] = {
      key,
      samples: values.length,
      avg_wait_minutes: avg === null ? null : round1(avg),
      median_wait_minutes: bandMedian === null ? null : round1(bandMedian),
      multiplier,
      basis,
    };
  }
  const key = SNOW_BAND_KEYS.includes(currentKey) ? currentKey : 'none';
  const current = bands[key];
  const totalSamples = Object.values(bands).reduce((sum, band) => sum + band.samples, 0);
  const anyMeasured = SNOW_BAND_KEYS.some((bandKey) => bandKey !== 'none' && bands[bandKey].basis === 'measured');
  // Powder days apply the powder multiplier once (demand stays at 1); other
  // bands apply the demand multiplier.
  const demandMultiplier = key !== 'powder' && current.basis === 'measured' ? current.multiplier : 1;
  const powderMultiplier = key === 'powder' && current.basis === 'measured' ? current.multiplier : 1;
  return {
    basis: anyMeasured ? 'measured' : 'none',
    current_basis: current.basis,
    min_samples: minSamples,
    total_samples: totalSamples,
    dry_median_wait_minutes: dryMedian === null ? null : round1(dryMedian),
    current_key: key,
    current,
    bands,
    demand_multiplier: demandMultiplier,
    powder_multiplier: powderMultiplier,
  };
}

/**
 * Load real wait reports at one resort, each matched to the saved snow
 * conditions for that local day.
 */
export async function loadResortSnowSamples(db, resort, { now = new Date(), days = SNOW_SAMPLE_WINDOW_DAYS } = {}) {
  if (!resort?.id) return [];
  const timezone = resort.timezone || 'America/Los_Angeles';
  const cutoffIso = new Date(new Date(now).getTime() - days * 24 * 3600_000).toISOString();
  const observationRows = await all(
    db,
    `SELECT o.lift_id, o.observed_at_utc, o.wait_seconds
     FROM anonymized_queue_observations o
     JOIN lifts l ON l.id = o.lift_id
     WHERE l.resort_id = ? AND o.observed_at_utc >= ?
     ORDER BY o.observed_at_utc DESC`,
    resort.id,
    cutoffIso
  );
  if (observationRows.length === 0) return [];
  const snowRows = await all(
    db,
    'SELECT recorded_date, new_snow_24h_inches, surface_condition FROM snow_conditions WHERE resort_id = ?',
    resort.id
  );
  if (snowRows.length === 0) return [];
  const snowByDate = new Map(snowRows.map((row) => [String(row.recorded_date), row]));
  const samples = [];
  for (const observation of observationRows) {
    const observedAt = new Date(observation.observed_at_utc);
    if (!Number.isFinite(observedAt.getTime())) continue;
    const local = getLocalParts(timezone, observedAt);
    const snowRow = snowByDate.get(local.dateString);
    if (!snowRow) continue;
    const waitMinutes = Number(observation.wait_seconds) / 60;
    if (!Number.isFinite(waitMinutes) || waitMinutes < 0) continue;
    samples.push({
      lift_id: observation.lift_id,
      local_date: local.dateString,
      weekday: local.weekday,
      wait_minutes: Number(waitMinutes.toFixed(2)),
      scenario_key: getSnowScenarioKey(snowRow),
      new_snow_24h_inches: Number(snowRow.new_snow_24h_inches) || 0,
    });
  }
  return samples;
}

export async function measureResortSnowResponse(db, resort, currentSnow, options = {}) {
  const currentKey = currentSnow ? getSnowScenarioKey(currentSnow) : 'none';
  const samples = await loadResortSnowSamples(db, resort, options);
  return summarizeSnowWaitSamples(samples, { currentKey, minSamples: options.minSamples });
}

export { round1 };
