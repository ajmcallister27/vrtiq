// Builders for the full board, resort list, and landing widget summary.

import { all, get, parseJsonColumn } from './db.js';
import { hydrateLiftRow, recalculateLiftWaitState } from './forecast.js';
import { serializeLiftOperating } from './liftStatus.js';
import { getDayType, getLocalParts, nowIso } from './util.js';
import { normalizeQueueMode, serializeQueueLines } from './queue.js';
import { getResortLiftsPayload, getResortRunsPayload, runServesLift, serializeLiftSchedule, serializeRunServed, terrainValuesForRuns } from './runs.js';
import { RIDE_TIME_WINDOW_DAYS, summarizeRideTimes } from './liftRideTimes.js';

export function hydrateResortRow(row) {
  if (!row) return null;
  return {
    ...row,
    perimeter_polygon: parseJsonColumn(row.perimeter_polygon, null),
    status_feed_mapping: parseJsonColumn(row.status_feed_mapping, null),
    is_active: Boolean(row.is_active),
  };
}

export async function getLatestSnow(db, resortId) {
  return (await get(
    db,
    'SELECT * FROM snow_conditions WHERE resort_id = ? ORDER BY recorded_date DESC, created_at DESC LIMIT 1',
    resortId
  )) || null;
}

export function serializeSnow(row) {
  if (!row) {
    return {
      recorded_date: null,
      new_snow_24h_inches: 0,
      base_depth_inches: 0,
      surface_condition: 'No report',
      wind_mph: 0,
      demand_multiplier: 1,
      temperature_f: null,
      weather_code: null,
      source: null,
      fetched_at: null,
      forecast: [],
    };
  }
  return {
    id: row.id,
    resort_id: row.resort_id,
    recorded_date: row.recorded_date,
    new_snow_24h_inches: Number(row.new_snow_24h_inches) || 0,
    base_depth_inches: Number(row.base_depth_inches) || 0,
    surface_condition: row.surface_condition || 'No report',
    wind_mph: Number(row.wind_mph) || 0,
    demand_multiplier: Number(row.demand_multiplier) || 1,
    temperature_f: row.temperature_f === null || row.temperature_f === undefined ? null : Number(row.temperature_f),
    weather_code: row.weather_code === null || row.weather_code === undefined ? null : Number(row.weather_code),
    source: row.source || 'seed',
    fetched_at: row.fetched_at || null,
    forecast: parseJsonColumn(row.forecast_json, []) || [],
  };
}

export function serializeWaitState(row) {
  if (!row) return null;
  const confidence = Number(row.confidence_score);
  let updatedAgoMinutes = 0;
  const updatedMs = new Date(row.updated_at).getTime();
  if (Number.isFinite(updatedMs)) updatedAgoMinutes = Math.max(0, Math.floor((Date.now() - updatedMs) / 60_000));
  const forecastWait = Number(row.forecast_wait_minutes ?? row.displayed_wait_minutes) || 0;
  const forecastWithoutSnow = Number(row.forecast_without_snow_minutes ?? forecastWait) || 0;
  return {
    lift_id: row.lift_id,
    displayed_wait_minutes: Number(row.displayed_wait_minutes),
    predicted_arrival_wait_minutes: Number(row.predicted_arrival_wait_minutes),
    data_mode: row.data_mode,
    last_live_reading_at: row.last_live_reading_at || null,
    confidence_score: confidence,
    provenance_label: row.provenance_label,
    updated_at: row.updated_at,
    updated_ago_minutes: updatedAgoMinutes,
    forecast: {
      wait_minutes: forecastWait,
      wait_without_snow_minutes: forecastWithoutSnow,
      snow_impact_minutes: Number(row.snow_impact_minutes ?? 0),
      snow_multiplier: Number(row.snow_multiplier ?? 1),
      snow_basis: row.snow_basis === 'measured' ? 'measured' : 'none',
      snow_samples: Number(row.snow_samples ?? 0) || 0,
    },
  };
}

export async function buildResortBoard(db, resortRow, { now = new Date() } = {}) {
  const resort = hydrateResortRow(resortRow);
  // Fetch lifts, snow, and all wait states for this resort together instead of
  // one wait-state query per lift. This keeps board refreshes fast on a remote
  // database and saves battery and data on the phone.
  const rideCutoffIso = new Date(now.getTime() - RIDE_TIME_WINDOW_DAYS * 24 * 3600_000).toISOString();
  const [lifts, snow, stateRows, runs, reportLifts, rideRows] = await Promise.all([
    Promise.resolve(all(db, 'SELECT * FROM lifts WHERE resort_id = ? ORDER BY name ASC', resort.id)).then((rows) => rows.map(hydrateLiftRow)),
    getLatestSnow(db, resort.id),
    all(db, 'SELECT ws.* FROM lift_wait_states ws JOIN lifts l ON l.id = ws.lift_id WHERE l.resort_id = ?', resort.id),
    getResortRunsPayload(db, resort.id),
    getResortLiftsPayload(db, resort.id),
    all(db, 'SELECT lift_id, ride_seconds, recorded_at_utc FROM lift_ride_observations WHERE resort_id = ? AND recorded_at_utc >= ? ORDER BY recorded_at_utc DESC', resort.id, rideCutoffIso),
  ]);
  const statesByLift = new Map(stateRows.map((row) => [row.lift_id, row]));
  const reportByLiftId = new Map((reportLifts?.items || []).filter((item) => item.lift_id).map((item) => [item.lift_id, item]));
  const rideRowsByLift = new Map();
  for (const row of rideRows) {
    const list = rideRowsByLift.get(row.lift_id);
    if (list) list.push(row);
    else rideRowsByLift.set(row.lift_id, [row]);
  }
  const runItems = Array.isArray(runs?.items) ? runs.items : [];
  const local = getLocalParts(resort.timezone, now);

  const liftCards = [];
  for (const lift of lifts) {
    let stateRow = statesByLift.get(lift.id) || null;
    if (!stateRow) {
      await recalculateLiftWaitState(db, lift.id, { now });
      stateRow = await get(db, 'SELECT * FROM lift_wait_states WHERE lift_id = ?', lift.id);
    }
    const reportLift = reportByLiftId.get(lift.id) || null;
    const liftKey = reportLift?.lift_key || null;
    const schedule = serializeLiftSchedule(parseJsonColumn(reportLift?.details, {}) || {});
    const servedRuns = runItems.filter((run) => runServesLift(run, { liftId: lift.id, liftKey }));
    const terrain = terrainValuesForRuns(servedRuns);
    liftCards.push({
      id: lift.id,
      resort_id: lift.resort_id,
      name: lift.name,
      lift_type: lift.lift_type,
      status: lift.status,
      queue_mode: normalizeQueueMode(lift.queue_mode),
      queue: serializeQueueLines(lift, stateRow),
      ...serializeLiftOperating(lift),
      active_runs_count: servedRuns.length > 0 ? servedRuns.filter((run) => run.status === 'open').length : lift.active_runs_count,
      total_runs_count: servedRuns.length > 0 ? servedRuns.length : lift.total_runs_count,
      terrain_difficulty: terrain.length > 0 ? terrain : lift.terrain_difficulty,
      snowboard_friendly: lift.snowboard_friendly,
      traverse_warning: lift.traverse_warning,
      vertical_feet: lift.vertical_feet,
      ride_time_minutes: lift.ride_time_minutes,
      ride_time: summarizeRideTimes(rideRowsByLift.get(lift.id) || [], {
        officialMinutes: lift.ride_time_minutes,
        now,
      }),
      uphill_capacity_per_hour: lift.uphill_capacity_per_hour,
      runs_served: servedRuns.map(serializeRunServed),
      schedule,
      report_lift: reportLift ? {
        lift_key: reportLift.lift_key,
        name: reportLift.name,
        lift_type: reportLift.lift_type,
        status: reportLift.status,
        capacity: reportLift.capacity,
        lift_icon: reportLift.lift_icon,
        features: reportLift.features,
        comment: reportLift.comment,
      } : null,
      state: serializeWaitState(stateRow),
    });
  }

  const openLifts = liftCards.filter((lift) => lift.status === 'open');
  // No open lifts means no average wait. Do not show 0 minutes when every
  // lift is closed or on hold.
  const avgWait = openLifts.length > 0
    ? Math.round(openLifts.reduce((sum, lift) => sum + lift.state.displayed_wait_minutes, 0) / openLifts.length)
    : null;
  const avgPredicted = openLifts.length > 0
    ? Math.round(openLifts.reduce((sum, lift) => sum + lift.state.predicted_arrival_wait_minutes, 0) / openLifts.length)
    : null;

  return {
    id: resort.id,
    name: resort.name,
    region: resort.region,
    timezone: resort.timezone,
    pass_tier: resort.pass_tier,
    base_elevation_ft: resort.base_elevation_ft,
    summit_elevation_ft: resort.summit_elevation_ft,
    is_active: resort.is_active,
    local_hour: local.hour,
    day_type: getDayType(local),
    snow: serializeSnow(snow),
    summary: {
      avg_wait_minutes: avgWait,
      avg_predicted_wait_minutes: avgPredicted,
      open_lifts_count: openLifts.length,
      total_lifts_count: liftCards.length,
      new_snow_24h_inches: snow ? Number(snow.new_snow_24h_inches) : 0,
      base_depth_inches: snow ? Number(snow.base_depth_inches) : 0,
      wind_mph: snow ? Number(snow.wind_mph) : 0,
      open_runs_count: runs?.summary?.open ?? 0,
      total_runs_count: runs?.summary?.total ?? 0,
      runs_updated_at: runs?.source_updated_at || runs?.synced_at || null,
    },
    runs: runs || {
      source_type: 'manual', source_name: null, source_url: null, area: null, status: 'not_configured',
      synced_at: null, source_updated_at: null, summary: { total: 0, open: 0, closed: 0, groomed: 0 }, items: [],
    },
    lifts: liftCards,
  };
}

export async function buildBoard(db, { resortIds = null, now = new Date(), includeInactive = false } = {}) {
  let rows;
  if (Array.isArray(resortIds) && resortIds.length > 0) {
    const placeholders = resortIds.map(() => '?').join(',');
    rows = await all(db, `SELECT * FROM resorts WHERE id IN (${placeholders})`, ...resortIds);
    if (!includeInactive) rows = rows.filter((row) => row.is_active);
    // Preserve caller order.
    const order = new Map(resortIds.map((id, index) => [id, index]));
    rows.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
  } else {
    rows = await all(db, 'SELECT * FROM resorts WHERE is_active = 1 ORDER BY name ASC');
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  // Resorts are independent, so build them in parallel and keep caller order.
  const resorts = await Promise.all(rows.map((row) => buildResortBoard(db, row, { now: nowDate })));

  const candidates = resorts.filter((resort) => resort.summary.open_lifts_count > 0);
  const sorted = [...candidates].sort((a, b) =>
    a.summary.avg_wait_minutes - b.summary.avg_wait_minutes
    || b.summary.open_lifts_count - a.summary.open_lifts_count
    || b.summary.new_snow_24h_inches - a.summary.new_snow_24h_inches
    || a.id.localeCompare(b.id)
  );
  const bestId = sorted[0]?.id || null;
  for (const resort of resorts) resort.is_best_pick = resort.id === bestId;

  return {
    generated_at: nowIso(nowDate),
    best_pick_resort_id: bestId,
    resorts,
  };
}

export async function buildResortList(db, { now = new Date() } = {}) {
  const board = await buildBoard(db, { now });
  return board.resorts.map((resort) => ({
    id: resort.id,
    name: resort.name,
    region: resort.region,
    timezone: resort.timezone,
    pass_tier: resort.pass_tier,
    base_elevation_ft: resort.base_elevation_ft,
    summit_elevation_ft: resort.summit_elevation_ft,
    summary: resort.summary,
    snow: resort.snow,
    is_best_pick: resort.is_best_pick,
  }));
}

export async function buildWidgetSummary(db, { resortIds = null, now = new Date() } = {}) {
  const board = await buildBoard(db, { resortIds, now });
  return {
    generated_at: board.generated_at,
    best_pick_resort_id: board.best_pick_resort_id,
    resorts: board.resorts.map((resort) => {
      const openLifts = resort.lifts
        .filter((lift) => lift.status === 'open')
        .sort((a, b) => a.state.predicted_arrival_wait_minutes - b.state.predicted_arrival_wait_minutes || a.name.localeCompare(b.name));
      const bestLift = openLifts[0] || null;
      return {
        id: resort.id,
        name: resort.name,
        avg_wait_minutes: resort.summary.avg_wait_minutes,
        open_lifts_count: resort.summary.open_lifts_count,
        total_lifts_count: resort.summary.total_lifts_count,
        new_snow_24h_inches: resort.summary.new_snow_24h_inches,
        best_lift: bestLift
          ? {
              id: bestLift.id,
              name: bestLift.name,
              wait_minutes: bestLift.state.predicted_arrival_wait_minutes,
              data_mode: bestLift.state.data_mode,
            }
          : null,
        updated_at: resort.lifts[0]?.state.updated_at || board.generated_at,
      };
    }),
  };
}
