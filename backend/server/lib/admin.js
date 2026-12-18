// Shared helpers for staff roles, mountain access, and admin checks.

import { all, get, parseJsonColumn, run, transaction } from './db.js';
import { generateRfidApiKey, hashApiKey, hashPassword } from './auth.js';
import { getLiftStateRow, hydrateLiftRow, recalculateLiftWaitState, recalculateResortWaitStates, insertObservation } from './forecast.js';
import { getLatestSnow, hydrateResortRow, serializeSnow, serializeWaitState } from './board.js';
import { QUEUE_MODES, normalizeQueueMode, serializeQueueLines } from './queue.js';
import { serializeLiftOperating, updateLiftOperatingState } from './liftStatus.js';
import { persistedPiiColumnsCheck } from './privacy.js';
import { validateGeoJsonPolygon, geometryContainsGeometry } from './geo.js';
import { clamp, getLocalParts, httpError, nowIso, slugify, uuid, normalizeStatus } from './util.js';
import { listConnections, normalizeLiftIdList, replaceLiftConnections } from './connections.js';
import { getResortRunsPayload, validateRunsFeedInput } from './runs.js';

export { httpError } from './util.js';

export const PASS_TIERS = ['independent', 'mid_tier', 'mega_pass'];
export const LIFT_TYPES = ['high_speed_quad', 'six_pack', 'fixed_grip', 'gondola', 'surface'];
export const LIFT_STATUSES = ['open', 'closed', 'hold', 'wind_hold'];
export const TERRAIN_DIFFICULTIES = ['green', 'blue', 'black', 'double_black'];
export const FEED_TYPES = ['manual', 'json_endpoint', 'html_scraper'];
export const DAY_TYPES = ['weekday', 'weekend', 'holiday'];
export const ROLES = ['super_admin', 'resort_operator'];
export const ACCESS_LEVELS = ['super_admin', 'manager', 'operator', 'viewer'];
export const RESORT_ACCESS_LEVELS = ['manager', 'operator', 'viewer'];
export const NEXT_LIFT_MODES = ['auto', 'custom'];

export const ACCESS_LEVEL_LABELS = {
  super_admin: 'Super admin',
  manager: 'Resort manager',
  operator: 'Lift operator',
  viewer: 'Viewer',
};

export const ACCESS_LEVEL_DESCRIPTIONS = {
  super_admin: 'All mountains, admin accounts, contact messages, and routing connections.',
  manager: 'Edit the assigned mountain, lifts, status, snow refresh, and routing connections.',
  operator: 'Change lift status for the assigned mountain and view its admin data.',
  viewer: 'View admin data for the assigned mountain only.',
};

/** Super admins always have full access. Other accounts use their access_level. */
export function effectiveAccessLevel(user) {
  if (!user) return null;
  if (user.role === 'super_admin') return 'super_admin';
  return RESORT_ACCESS_LEVELS.includes(user.access_level) ? user.access_level : 'manager';
}

export function accessCapabilities(user) {
  const level = effectiveAccessLevel(user);
  const isSuper = level === 'super_admin';
  const isManager = isSuper || level === 'manager';
  const isOperator = isManager || level === 'operator';
  return {
    access_level: level,
    view_admin: Boolean(level),
    manage_admins: isSuper,
    manage_contact_messages: isSuper,
    add_resorts: isSuper,
    delete_resorts: isSuper,
    edit_resort: isManager,
    edit_lifts: isManager,
    manage_connections: isManager,
    refresh_snow: isManager,
    set_lift_status: Boolean(isOperator),
  };
}

export function normalizeAccessLevel(value, fallback = 'manager') {
  const level = String(value || '').trim().toLowerCase();
  if (ACCESS_LEVELS.includes(level)) return level;
  if (!level) return fallback;
  throw httpError(400, `access_level must be one of: ${ACCESS_LEVELS.join(', ')}.`);
}

function asFiniteNumber(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asInt(value, fallback = null) {
  const parsed = asFiniteNumber(value, fallback);
  return parsed === null ? null : Math.round(parsed);
}

function parseMaybeJson(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    throw httpError(400, 'Invalid JSON value.');
  }
}

/**
 * Validate and normalize a GeoJSON Polygon (or Feature<Polygon>). Optional
 * auto-close is applied when at least three vertices are provided.
 */
export function validatePolygon(value, { allowMulti = false, label = 'polygon' } = {}) {
  return validateGeoJsonPolygon(value, { allowMulti, label });
}

function assertZoneInsidePerimeter(zone, perimeter, zoneLabel, liftLabel = 'Lift') {
  if (!geometryContainsGeometry(perimeter, zone)) {
    throw httpError(400, `${liftLabel} ${zoneLabel} must lie inside the resort perimeter polygon.`);
  }
}

const LIFT_ZONE_FIELDS = ['queue_entry_geofence', 'chair_load_geofence', 'top_unload_geofence'];

function assertLiftZonesInsidePerimeter(lift, perimeter, liftLabel) {
  for (const field of LIFT_ZONE_FIELDS) {
    const zone = parseMaybeJson(lift[field]);
    if (!zone) throw httpError(400, `${liftLabel} is missing ${field}.`);
    assertZoneInsidePerimeter(zone, perimeter, field, liftLabel);
  }
}

export function geometryCenter(geojson) {
  const geometry = parseMaybeJson(geojson);
  if (!geometry) return null;
  let ring = null;
  if (geometry.type === 'Polygon') ring = geometry.coordinates?.[0];
  else if (geometry.type === 'MultiPolygon') ring = geometry.coordinates?.[0]?.[0];
  else if (geometry.type === 'Feature') return geometryCenter(geometry.geometry);
  if (!Array.isArray(ring) || ring.length === 0) return null;
  const isClosed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const unique = isClosed ? ring.slice(0, -1) : ring;
  const sum = unique.reduce((acc, position) => [acc[0] + Number(position[0]), acc[1] + Number(position[1])], [0, 0]);
  return [sum[0] / unique.length, sum[1] / unique.length];
}

const HOUR_PROFILE = {
  0: 0.05, 1: 0.04, 2: 0.04, 3: 0.04, 4: 0.04, 5: 0.05, 6: 0.08, 7: 0.14,
  8: 0.3, 9: 0.56, 10: 0.76, 11: 0.92, 12: 1.0, 13: 0.96, 14: 0.84,
  15: 0.64, 16: 0.44, 17: 0.28, 18: 0.16, 19: 0.11, 20: 0.08, 21: 0.07, 22: 0.06, 23: 0.05,
};
const DAY_TYPE_PROFILE = { weekday: 1.0, weekend: 1.24, holiday: 1.44 };

export function generateDefaultCurves(lift, { peakWait = null } = {}) {
  const capacity = Math.max(100, Number(lift.uphill_capacity_per_hour) || 1200);
  const vertical = Math.max(0, Number(lift.vertical_feet) || 0);
  const computedPeak = clamp(3 + 12000 / capacity + vertical / 1500, 4, 20);
  const peak = peakWait !== null ? Number(peakWait) : computedPeak;
  const curves = [];
  for (const dayType of DAY_TYPES) {
    for (let hour = 0; hour < 24; hour += 1) {
      const baseline = Math.max(1, Math.round(peak * HOUR_PROFILE[hour] * DAY_TYPE_PROFILE[dayType]));
      curves.push({
        day_type: dayType,
        hour_local: hour,
        baseline_wait_minutes: baseline,
        powder_day_multiplier: 1,
      });
    }
  }
  return curves;
}

function defaultSnowRecord(resortId, snowInput, now) {
  const input = snowInput && typeof snowInput === 'object' ? snowInput : {};
  const localDate = getLocalParts(input.timezone || 'America/Los_Angeles', now).dateString;
  return {
    resort_id: resortId,
    recorded_date: input.recorded_date || localDate,
    new_snow_24h_inches: Math.max(0, asFiniteNumber(input.new_snow_24h_inches, 0)),
    base_depth_inches: Math.max(0, asInt(input.base_depth_inches, 0)),
    surface_condition: String(input.surface_condition || 'Packed powder').trim() || 'Packed powder',
    wind_mph: Math.max(0, asInt(input.wind_mph, 0)),
    demand_multiplier: clamp(asFiniteNumber(input.demand_multiplier, 1), 0.5, 3),
  };
}

async function upsertSnow(db, record, now) {
  const existing = await get(db, 'SELECT id FROM snow_conditions WHERE resort_id = ? AND recorded_date = ?', record.resort_id, record.recorded_date);
  if (existing) {
    await run(
      db,
      `UPDATE snow_conditions SET new_snow_24h_inches = ?, base_depth_inches = ?, surface_condition = ?, wind_mph = ?, demand_multiplier = ? WHERE id = ?`,
      record.new_snow_24h_inches,
      record.base_depth_inches,
      record.surface_condition,
      record.wind_mph,
      record.demand_multiplier,
      existing.id
    );
    return existing.id;
  }
  const id = uuid();
  await run(
    db,
    `INSERT INTO snow_conditions (id, resort_id, recorded_date, new_snow_24h_inches, base_depth_inches, surface_condition, wind_mph, demand_multiplier, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    record.resort_id,
    record.recorded_date,
    record.new_snow_24h_inches,
    record.base_depth_inches,
    record.surface_condition,
    record.wind_mph,
    record.demand_multiplier,
    nowIso(now)
  );
  return id;
}

function validateTimezone(timezone) {
  const tz = String(timezone || '').trim();
  if (!tz) throw httpError(400, 'Timezone is required.');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
  } catch {
    throw httpError(400, `Unknown timezone '${tz}'. Use an IANA timezone such as America/Los_Angeles.`);
  }
  return tz;
}

export async function createResortRecord(db, body, { now = new Date(), skipResortRecalc = false } = {}) {
  const input = body || {};
  const name = String(input.name || '').trim();
  if (!name) throw httpError(400, 'Resort name is required.');
  const id = slugify(input.id || name);
  if (!id) throw httpError(400, 'Resort slug is required.');
  if (await get(db, 'SELECT id FROM resorts WHERE id = ?', id)) throw httpError(409, `A resort with id '${id}' already exists.`);
  const timezone = validateTimezone(input.timezone || 'America/Los_Angeles');
  const passTier = String(input.pass_tier || 'independent');
  if (!PASS_TIERS.includes(passTier)) throw httpError(400, `pass_tier must be one of: ${PASS_TIERS.join(', ')}.`);
  const baseElevation = asInt(input.base_elevation_ft, 0);
  const summitElevation = asInt(input.summit_elevation_ft, 0);
  if (baseElevation === null || baseElevation < 0 || summitElevation === null || summitElevation < 0) {
    throw httpError(400, 'Base and summit elevations must be non-negative integers.');
  }
  if (summitElevation > 0 && summitElevation < baseElevation) throw httpError(400, 'Summit elevation must be at least the base elevation.');
  const perimeter = validatePolygon(input.perimeter_polygon, { allowMulti: true, label: 'perimeter_polygon' });
  const feedType = String(input.status_feed_type || 'manual');
  if (!FEED_TYPES.includes(feedType)) throw httpError(400, `status_feed_type must be one of: ${FEED_TYPES.join(', ')}.`);
  let feedMapping = parseMaybeJson(input.status_feed_mapping);
  if (feedMapping !== null && (typeof feedMapping !== 'object' || Array.isArray(feedMapping))) {
    throw httpError(400, 'status_feed_mapping must be a JSON object.');
  }
  const runsFeed = validateRunsFeedInput(input, null);
  const timestamp = nowIso(now);
  await run(
    db,
    `INSERT INTO resorts (id, name, region, timezone, pass_tier, base_elevation_ft, summit_elevation_ft, perimeter_polygon, status_feed_url, status_feed_type, status_feed_mapping, runs_feed_type, runs_feed_url, runs_feed_area, rfid_api_key_hash, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    id,
    name,
    String(input.region || '').trim(),
    timezone,
    passTier,
    baseElevation,
    summitElevation,
    JSON.stringify(perimeter),
    input.status_feed_url ? String(input.status_feed_url).trim() : null,
    feedType,
    feedMapping ? JSON.stringify(feedMapping) : null,
    runsFeed.runs_feed_type,
    runsFeed.runs_feed_url,
    runsFeed.runs_feed_area,
    input.is_active === false || input.is_active === 0 ? 0 : 1,
    timestamp,
    timestamp
  );
  const snowRecord = defaultSnowRecord(id, { ...(input.snow || {}), timezone }, now);
  await upsertSnow(db, snowRecord, now);
  return get(db, 'SELECT * FROM resorts WHERE id = ?', id);
}

export async function updateResortRecord(db, resortId, body, { now = new Date() } = {}) {
  const existing = await get(db, 'SELECT * FROM resorts WHERE id = ?', resortId);
  if (!existing) throw httpError(404, 'Resort not found.');
  const input = body || {};
  const merged = { ...existing, ...input };
  const name = String(merged.name || '').trim();
  if (!name) throw httpError(400, 'Resort name is required.');
  const timezone = validateTimezone(merged.timezone);
  const passTier = String(merged.pass_tier || 'independent');
  if (!PASS_TIERS.includes(passTier)) throw httpError(400, `pass_tier must be one of: ${PASS_TIERS.join(', ')}.`);
  const baseElevation = asInt(merged.base_elevation_ft, 0);
  const summitElevation = asInt(merged.summit_elevation_ft, 0);
  if (baseElevation === null || baseElevation < 0 || summitElevation === null || summitElevation < 0) {
    throw httpError(400, 'Base and summit elevations must be non-negative integers.');
  }
  if (summitElevation > 0 && summitElevation < baseElevation) throw httpError(400, 'Summit elevation must be at least the base elevation.');
  const perimeter = input.perimeter_polygon !== undefined
    ? validatePolygon(input.perimeter_polygon, { allowMulti: true, label: 'perimeter_polygon' })
    : parseMaybeJson(existing.perimeter_polygon);
  if (input.perimeter_polygon !== undefined) {
    const existingLifts = await all(db, 'SELECT * FROM lifts WHERE resort_id = ?', resortId);
    for (const lift of existingLifts) {
      assertLiftZonesInsidePerimeter(lift, perimeter, `Lift '${lift.name}'`);
    }
  }
  const feedType = String(merged.status_feed_type || 'manual');
  if (!FEED_TYPES.includes(feedType)) throw httpError(400, `status_feed_type must be one of: ${FEED_TYPES.join(', ')}.`);
  let feedMapping = input.status_feed_mapping !== undefined ? parseMaybeJson(input.status_feed_mapping) : parseJsonColumn(existing.status_feed_mapping, null);
  if (feedMapping !== null && (typeof feedMapping !== 'object' || Array.isArray(feedMapping))) {
    throw httpError(400, 'status_feed_mapping must be a JSON object.');
  }
  const rawActive = input.is_active !== undefined ? input.is_active : existing.is_active;
  const isActive = rawActive === true || rawActive === 1 || rawActive === 'true' || rawActive === '1' ? 1 : 0;
  const statusFeedUrl = merged.status_feed_url ? String(merged.status_feed_url).trim() : null;
  const runsFeed = validateRunsFeedInput(input, existing);
  const runsConfigChanged = runsFeed.runs_feed_type !== (existing.runs_feed_type || 'manual')
    || (runsFeed.runs_feed_url || null) !== (existing.runs_feed_url || null)
    || (runsFeed.runs_feed_area || null) !== (existing.runs_feed_area || null);

  await run(
    db,
    `UPDATE resorts SET name = ?, region = ?, timezone = ?, pass_tier = ?, base_elevation_ft = ?, summit_elevation_ft = ?, perimeter_polygon = ?, status_feed_url = ?, status_feed_type = ?, status_feed_mapping = ?, runs_feed_type = ?, runs_feed_url = ?, runs_feed_area = ?, is_active = ?, updated_at = ? WHERE id = ?`,
    name,
    String(merged.region || '').trim(),
    timezone,
    passTier,
    baseElevation,
    summitElevation,
    JSON.stringify(perimeter),
    statusFeedUrl,
    feedType,
    feedMapping ? JSON.stringify(feedMapping) : null,
    runsFeed.runs_feed_type,
    runsFeed.runs_feed_url,
    runsFeed.runs_feed_area,
    isActive,
    nowIso(now),
    resortId
  );

  if (runsConfigChanged) {
    // Remove runs from the old source so the board never mixes two reports.
    await run(db, 'DELETE FROM resort_runs WHERE resort_id = ?', resortId);
    await run(db, 'UPDATE resorts SET runs_synced_at = NULL, runs_sync_error = NULL WHERE id = ?', resortId);
  }

  if (input.snow && typeof input.snow === 'object') {
    const latest = await getLatestSnow(db, resortId);
    const record = defaultSnowRecord(resortId, { ...input.snow, recorded_date: input.snow.recorded_date || latest?.recorded_date, timezone }, now);
    await upsertSnow(db, record, now);
    await recalculateResortWaitStates(db, resortId, { now });
  }
  return get(db, 'SELECT * FROM resorts WHERE id = ?', resortId);
}

async function validateOverflowIds(db, resortId, liftId, ids) {
  if (!Array.isArray(ids)) throw httpError(400, 'adjacent_overflow_lift_ids must be an array of lift IDs.');
  const normalized = [...new Set(ids.map((value) => String(value).trim()).filter(Boolean))].filter((id) => id !== liftId);
  for (const otherId of normalized) {
    const other = await get(db, 'SELECT id, resort_id FROM lifts WHERE id = ?', otherId);
    if (!other || other.resort_id !== resortId) throw httpError(400, `Adjacent overflow lift '${otherId}' does not exist in this resort.`);
  }
  return normalized;
}

function normalizeLiftInput(db, input, existing = null) {
  const merged = existing ? { ...existing, ...input } : input;
  const name = String(merged.name || '').trim();
  if (!name) throw httpError(400, 'Lift name is required.');
  const liftType = String(merged.lift_type || 'fixed_grip');
  if (!LIFT_TYPES.includes(liftType)) throw httpError(400, `lift_type must be one of: ${LIFT_TYPES.join(', ')}.`);
  const status = normalizeStatus(merged.status || 'open');
  if (!status || !LIFT_STATUSES.includes(status)) throw httpError(400, `status must be one of: ${LIFT_STATUSES.join(', ')}.`);

  const activeRuns = asInt(merged.active_runs_count, 0);
  const totalRuns = asInt(merged.total_runs_count, Math.max(activeRuns || 0, 1));
  if (activeRuns === null || activeRuns < 0 || totalRuns === null || totalRuns < 0) throw httpError(400, 'Run counts must be non-negative integers.');
  if (activeRuns > totalRuns) throw httpError(400, 'active_runs_count cannot exceed total_runs_count.');

  let terrain = merged.terrain_difficulty;
  if (typeof terrain === 'string') {
    try { terrain = JSON.parse(terrain); } catch { terrain = terrain.split(',').map((item) => item.trim()).filter(Boolean); }
  }
  if (!Array.isArray(terrain)) terrain = [];
  terrain = [...new Set(terrain.map((item) => String(item).trim()).filter(Boolean))];
  const invalidTerrain = terrain.filter((item) => !TERRAIN_DIFFICULTIES.includes(item));
  if (invalidTerrain.length > 0) throw httpError(400, `Unsupported terrain difficulty: ${invalidTerrain.join(', ')}.`);

  const snowboardFriendly = merged.snowboard_friendly === true || merged.snowboard_friendly === 1 || merged.snowboard_friendly === 'true' || merged.snowboard_friendly === '1';
  const verticalFeet = asInt(merged.vertical_feet, 0);
  const rideTime = asFiniteNumber(merged.ride_time_minutes, 5);
  const capacity = asInt(merged.uphill_capacity_per_hour, 1200);
  if (verticalFeet === null || verticalFeet < 0) throw httpError(400, 'vertical_feet must be a non-negative integer.');
  if (rideTime === null || rideTime <= 0 || rideTime > 60) throw httpError(400, 'ride_time_minutes must be between 0 and 60.');
  if (capacity === null || capacity <= 0) throw httpError(400, 'uphill_capacity_per_hour must be a positive integer.');

  let overflowIds = merged.adjacent_overflow_lift_ids;
  if (typeof overflowIds === 'string') {
    try { overflowIds = JSON.parse(overflowIds); } catch { overflowIds = overflowIds.split(',').map((item) => item.trim()).filter(Boolean); }
  }
  if (overflowIds === undefined || overflowIds === null) overflowIds = [];

  const nextLiftMode = String(merged.next_lift_mode || 'auto').trim().toLowerCase();
  if (!NEXT_LIFT_MODES.includes(nextLiftMode)) {
    throw httpError(400, `next_lift_mode must be one of: ${NEXT_LIFT_MODES.join(', ')}.`);
  }

  const queueMode = String(merged.queue_mode || 'single').trim().toLowerCase();
  if (!QUEUE_MODES.includes(queueMode)) {
    throw httpError(400, `queue_mode must be one of: ${QUEUE_MODES.join(', ')}.`);
  }

  return {
    name,
    lift_type: liftType,
    status,
    queue_mode: normalizeQueueMode(queueMode),
    active_runs_count: activeRuns,
    total_runs_count: totalRuns,
    terrain_difficulty: terrain,
    snowboard_friendly: snowboardFriendly,
    traverse_warning: merged.traverse_warning ? String(merged.traverse_warning).trim() : null,
    vertical_feet: verticalFeet,
    ride_time_minutes: rideTime,
    uphill_capacity_per_hour: capacity,
    adjacent_overflow_lift_ids: overflowIds,
    next_lift_mode: nextLiftMode,
    queue_entry_geofence: merged.queue_entry_geofence,
    chair_load_geofence: merged.chair_load_geofence,
    top_unload_geofence: merged.top_unload_geofence,
  };
}

export async function createLiftRecord(db, resortId, body, { now = new Date(), skipValidation = false, skipRecalc = false } = {}) {
  const resort = await get(db, 'SELECT id, perimeter_polygon FROM resorts WHERE id = ?', resortId);
  if (!resort) throw httpError(404, 'Resort not found.');
  const perimeter = parseMaybeJson(resort.perimeter_polygon);
  const input = body || {};
  const normalized = normalizeLiftInput(db, input, null);
  const id = slugify(input.id || `${resortId}-${normalized.name}`);
  if (!id) throw httpError(400, 'Lift ID is required.');
  if (await get(db, 'SELECT id FROM lifts WHERE id = ?', id)) throw httpError(409, `A lift with id '${id}' already exists.`);
  const overflowIds = skipValidation ? (Array.isArray(normalized.adjacent_overflow_lift_ids) ? normalized.adjacent_overflow_lift_ids : []) : await validateOverflowIds(db, resortId, id, normalized.adjacent_overflow_lift_ids);
  const queueGeofence = validatePolygon(normalized.queue_entry_geofence, { label: 'queue_entry_geofence' });
  const loadGeofence = validatePolygon(normalized.chair_load_geofence, { label: 'chair_load_geofence' });
  const unloadGeofence = validatePolygon(normalized.top_unload_geofence, { label: 'top_unload_geofence' });
  assertZoneInsidePerimeter(queueGeofence, perimeter, 'queue_entry_geofence', `Lift '${normalized.name}'`);
  assertZoneInsidePerimeter(loadGeofence, perimeter, 'chair_load_geofence', `Lift '${normalized.name}'`);
  assertZoneInsidePerimeter(unloadGeofence, perimeter, 'top_unload_geofence', `Lift '${normalized.name}'`);
  const timestamp = nowIso(now);
  await run(
    db,
    `INSERT INTO lifts (id, resort_id, name, lift_type, status, declared_status, declared_at, status_reason, active_runs_count, total_runs_count, terrain_difficulty, snowboard_friendly, traverse_warning, vertical_feet, ride_time_minutes, uphill_capacity_per_hour, adjacent_overflow_lift_ids, next_lift_mode, queue_mode, queue_entry_geofence, chair_load_geofence, top_unload_geofence, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'declared', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    resortId,
    normalized.name,
    normalized.lift_type,
    normalized.status,
    normalized.status,
    timestamp,
    normalized.active_runs_count,
    normalized.total_runs_count,
    JSON.stringify(normalized.terrain_difficulty),
    normalized.snowboard_friendly ? 1 : 0,
    normalized.traverse_warning,
    normalized.vertical_feet,
    normalized.ride_time_minutes,
    normalized.uphill_capacity_per_hour,
    JSON.stringify(overflowIds),
    normalized.next_lift_mode,
    normalized.queue_mode,
    JSON.stringify(queueGeofence),
    JSON.stringify(loadGeofence),
    JSON.stringify(unloadGeofence),
    timestamp,
    timestamp
  );
  if (input.accessible_lift_ids !== undefined) {
    await replaceLiftConnections(db, id, normalizeLiftIdList(input.accessible_lift_ids), { now });
  }
  if (!skipRecalc) await recalculateResortWaitStates(db, resortId, { now });
  return get(db, 'SELECT * FROM lifts WHERE id = ?', id);
}

export async function updateLiftRecord(db, liftId, body, { now = new Date(), recalc = true } = {}) {
  const existing = await get(db, 'SELECT * FROM lifts WHERE id = ?', liftId);
  if (!existing) throw httpError(404, 'Lift not found.');
  const input = body || {};
  if (input.resort_id && input.resort_id !== existing.resort_id) throw httpError(400, 'A lift cannot be moved to another resort.');
  const declaredExisting = existing.declared_status || existing.status;
  const statusInputProvided = input.status !== undefined && input.status !== null && input.status !== '';
  const mergedExisting = hydrateLiftRow({ ...existing, status: declaredExisting });
  const normalized = normalizeLiftInput(db, input, mergedExisting);
  const overflowIds = input.adjacent_overflow_lift_ids !== undefined
    ? await validateOverflowIds(db, existing.resort_id, liftId, normalized.adjacent_overflow_lift_ids)
    : mergedExisting.adjacent_overflow_lift_ids;
  const queueGeofence = input.queue_entry_geofence !== undefined
    ? validatePolygon(input.queue_entry_geofence, { label: 'queue_entry_geofence' })
    : mergedExisting.queue_entry_geofence;
  const loadGeofence = input.chair_load_geofence !== undefined
    ? validatePolygon(input.chair_load_geofence, { label: 'chair_load_geofence' })
    : mergedExisting.chair_load_geofence;
  const unloadGeofence = input.top_unload_geofence !== undefined
    ? validatePolygon(input.top_unload_geofence, { label: 'top_unload_geofence' })
    : mergedExisting.top_unload_geofence;
  const resortRow = await get(db, 'SELECT perimeter_polygon FROM resorts WHERE id = ?', existing.resort_id);
  const perimeter = parseMaybeJson(resortRow?.perimeter_polygon);
  assertZoneInsidePerimeter(queueGeofence, perimeter, 'queue_entry_geofence', `Lift '${normalized.name}'`);
  assertZoneInsidePerimeter(loadGeofence, perimeter, 'chair_load_geofence', `Lift '${normalized.name}'`);
  assertZoneInsidePerimeter(unloadGeofence, perimeter, 'top_unload_geofence', `Lift '${normalized.name}'`);

  const timestamp = nowIso(now);
  // An operator status change resets the declared status and lets fresh phone
  // motion decide the shown status again. Other lift edits leave an automatic
  // motion status in place.
  const shownStatus = statusInputProvided ? normalized.status : existing.status;
  const declaredAt = statusInputProvided ? timestamp : (existing.declared_at || timestamp);
  const autoStatusAt = statusInputProvided ? null : (existing.auto_status_at || null);
  const statusReason = statusInputProvided ? 'declared' : (existing.status_reason || 'declared');
  await run(
    db,
    `UPDATE lifts SET name = ?, lift_type = ?, status = ?, declared_status = ?, declared_at = ?, auto_status_at = ?, status_reason = ?, active_runs_count = ?, total_runs_count = ?, terrain_difficulty = ?, snowboard_friendly = ?, traverse_warning = ?, vertical_feet = ?, ride_time_minutes = ?, uphill_capacity_per_hour = ?, adjacent_overflow_lift_ids = ?, next_lift_mode = ?, queue_mode = ?, queue_entry_geofence = ?, chair_load_geofence = ?, top_unload_geofence = ?, updated_at = ? WHERE id = ?`,
    normalized.name,
    normalized.lift_type,
    shownStatus,
    normalized.status,
    declaredAt,
    autoStatusAt,
    statusReason,
    normalized.active_runs_count,
    normalized.total_runs_count,
    JSON.stringify(normalized.terrain_difficulty),
    normalized.snowboard_friendly ? 1 : 0,
    normalized.traverse_warning,
    normalized.vertical_feet,
    normalized.ride_time_minutes,
    normalized.uphill_capacity_per_hour,
    JSON.stringify(overflowIds),
    normalized.next_lift_mode,
    normalized.queue_mode,
    JSON.stringify(queueGeofence),
    JSON.stringify(loadGeofence),
    JSON.stringify(unloadGeofence),
    timestamp,
    liftId
  );
  if (input.accessible_lift_ids !== undefined) {
    await replaceLiftConnections(db, liftId, normalizeLiftIdList(input.accessible_lift_ids), { now });
  }
  const operating = (statusInputProvided || recalc) ? await updateLiftOperatingState(db, liftId, { now }) : null;
  if (recalc || operating?.changed) await recalculateResortWaitStates(db, existing.resort_id, { now });
  return get(db, 'SELECT * FROM lifts WHERE id = ?', liftId);
}

export function validateCurveRows(rows, liftId, { defaultExisting = [] } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const existingByKey = new Map((defaultExisting || []).map((row) => [`${row.day_type}:${row.hour_local}`, row]));
  const normalized = [];
  for (const row of list) {
    const dayType = String(row.day_type || '');
    const hour = asInt(row.hour_local, null);
    if (!DAY_TYPES.includes(dayType)) throw httpError(400, `Curve day_type must be one of: ${DAY_TYPES.join(', ')}.`);
    if (hour === null || hour < 0 || hour > 23) throw httpError(400, 'Curve hour_local must be an integer from 0 to 23.');
    const baseline = asInt(row.baseline_wait_minutes, null);
    if (baseline === null || baseline < 0 || baseline > 180) throw httpError(400, 'baseline_wait_minutes must be an integer between 0 and 180.');
    const powder = asFiniteNumber(row.powder_day_multiplier, existingByKey.get(`${dayType}:${hour}`)?.powder_day_multiplier ?? 1);
    if (powder === null || powder < 0.5 || powder > 3) throw httpError(400, 'powder_day_multiplier must be between 0.5 and 3.0.');
    normalized.push({ lift_id: liftId, day_type: dayType, hour_local: hour, baseline_wait_minutes: baseline, powder_day_multiplier: powder });
  }
  return normalized;
}

export async function saveLiftCurves(db, liftId, rows, { generateDefault = false, now = new Date() } = {}) {
  const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', liftId);
  if (!lift) throw httpError(404, 'Lift not found.');
  const existingRows = await all(db, 'SELECT * FROM historical_wait_curves WHERE lift_id = ?', liftId);
  const sourceRows = generateDefault ? generateDefaultCurves(lift) : rows;
  const normalized = validateCurveRows(sourceRows, liftId, { defaultExisting: existingRows });
  if (normalized.length === 0) throw httpError(400, 'At least one historical wait curve row is required.');
  await transaction(db, async (txDb) => {
    for (const row of normalized) {
      const existing = await get(txDb, 'SELECT id FROM historical_wait_curves WHERE lift_id = ? AND day_type = ? AND hour_local = ?', liftId, row.day_type, row.hour_local);
      if (existing) {
        await run(txDb, 'UPDATE historical_wait_curves SET baseline_wait_minutes = ?, powder_day_multiplier = ? WHERE id = ?', row.baseline_wait_minutes, row.powder_day_multiplier, existing.id);
      } else {
        await run(txDb, 'INSERT INTO historical_wait_curves (id, lift_id, day_type, hour_local, baseline_wait_minutes, powder_day_multiplier) VALUES (?, ?, ?, ?, ?, ?)', uuid(), liftId, row.day_type, row.hour_local, row.baseline_wait_minutes, row.powder_day_multiplier);
      }
    }
  });
  await recalculateResortWaitStates(db, lift.resort_id, { now });
  return all(db, 'SELECT * FROM historical_wait_curves WHERE lift_id = ? ORDER BY day_type, hour_local', liftId);
}

export async function getAdminResortDetail(db, resortId) {
  const row = await get(db, 'SELECT * FROM resorts WHERE id = ?', resortId);
  if (!row) throw httpError(404, 'Resort not found.');
  const resort = hydrateResortRow(row);
  delete resort.rfid_api_key_hash;
  resort.has_rfid_key = Boolean(row.rfid_api_key_hash);
  const liftRows = await all(db, 'SELECT * FROM lifts WHERE resort_id = ? ORDER BY name ASC', resortId);
  const allLiftIds = await all(db, 'SELECT id, resort_id FROM lifts');
  const connections = await listConnections(db);
  const lifts = [];
  for (const raw of liftRows) {
    const lift = hydrateLiftRow(raw);
    let stateRow = await getLiftStateRow(db, lift.id);
    if (!stateRow) {
      await recalculateLiftWaitState(db, lift.id);
      stateRow = await getLiftStateRow(db, lift.id);
    }
    const openConnections = connections.filter((connection) => connection.from_lift_id === lift.id && connection.status === 'open');
    const accessibleIds = new Set(openConnections.map((connection) => connection.to_lift_id));
    if ((lift.next_lift_mode || 'auto') !== 'custom') {
      for (const other of allLiftIds) {
        if (other.resort_id === lift.resort_id && other.id !== lift.id) accessibleIds.add(other.id);
      }
    }
    accessibleIds.delete(lift.id);
    lifts.push({
      ...lift,
      ...serializeLiftOperating(lift),
      accessible_lift_ids: [...accessibleIds],
      cross_resort_connections: openConnections
        .filter((connection) => connection.to_resort_id !== lift.resort_id)
        .map((connection) => ({
          id: connection.id,
          to_lift_id: connection.to_lift_id,
          to_lift_name: connection.to_lift_name,
          to_resort_id: connection.to_resort_id,
          to_resort_name: connection.to_resort_name,
          label: connection.label,
          notes: connection.notes,
        })),
      curves: await all(db, 'SELECT * FROM historical_wait_curves WHERE lift_id = ? ORDER BY day_type, hour_local', lift.id),
      queue: serializeQueueLines(lift, stateRow),
      state: serializeWaitState(stateRow),
    });
  }
  const snow = await getLatestSnow(db, resortId);
  const snowHistory = await all(db, 'SELECT * FROM snow_conditions WHERE resort_id = ? ORDER BY recorded_date DESC, created_at DESC LIMIT 12', resortId);
  const runs = await getResortRunsPayload(db, resortId, { includeError: true });
  return {
    resort,
    snow: serializeSnow(snow),
    snow_history: snowHistory,
    lifts,
    runs,
  };
}

export async function rotateRfidKey(db, resortId) {
  const resort = await get(db, 'SELECT id FROM resorts WHERE id = ?', resortId);
  if (!resort) throw httpError(404, 'Resort not found.');
  const key = generateRfidApiKey();
  await run(db, 'UPDATE resorts SET rfid_api_key_hash = ?, updated_at = ? WHERE id = ?', hashApiKey(key), nowIso(), resortId);
  return key;
}

export async function importResortBundle(db, bundle, { now = new Date() } = {}) {
  if (!bundle || typeof bundle !== 'object') throw httpError(400, 'Import bundle must be a JSON object.');
  const resortInput = bundle.resort || {
    id: bundle.id,
    name: bundle.name,
    region: bundle.region,
    timezone: bundle.timezone,
    pass_tier: bundle.pass_tier,
    base_elevation_ft: bundle.base_elevation_ft,
    summit_elevation_ft: bundle.summit_elevation_ft,
    perimeter_polygon: bundle.perimeter_polygon,
    snow: bundle.snow_conditions || bundle.snow,
  };
  const liftInputs = Array.isArray(bundle.lifts) ? bundle.lifts : [];
  if (liftInputs.length === 0) throw httpError(400, 'Import bundle must include at least one lift with its three geofences.');
  const resortId = slugify(resortInput.id || resortInput.name);

  await transaction(db, async (txDb) => {
    const resort = await createResortRecord(txDb, { ...resortInput, id: resortId, snow: bundle.snow_conditions || bundle.snow || resortInput.snow }, { now });
    for (const liftInput of liftInputs) {
      const lift = await createLiftRecord(txDb, resort.id, liftInput, { now, skipValidation: true, skipRecalc: true });
      const curvesInput = liftInput.historical_wait_curves || liftInput.curves;
      if (Array.isArray(curvesInput) && curvesInput.length > 0) {
        const normalized = validateCurveRows(curvesInput, lift.id);
        for (const curve of normalized) {
          const existing = await get(txDb, 'SELECT id FROM historical_wait_curves WHERE lift_id = ? AND day_type = ? AND hour_local = ?', lift.id, curve.day_type, curve.hour_local);
          if (existing) await run(txDb, 'UPDATE historical_wait_curves SET baseline_wait_minutes = ?, powder_day_multiplier = ? WHERE id = ?', curve.baseline_wait_minutes, curve.powder_day_multiplier, existing.id);
          else await run(txDb, 'INSERT INTO historical_wait_curves (id, lift_id, day_type, hour_local, baseline_wait_minutes, powder_day_multiplier) VALUES (?, ?, ?, ?, ?, ?)', uuid(), lift.id, curve.day_type, curve.hour_local, curve.baseline_wait_minutes, curve.powder_day_multiplier);
        }
      } else {
        const defaults = generateDefaultCurves(lift, { peakWait: liftInput.peak_wait_minutes });
        for (const curve of defaults) {
          await run(txDb, 'INSERT INTO historical_wait_curves (id, lift_id, day_type, hour_local, baseline_wait_minutes, powder_day_multiplier) VALUES (?, ?, ?, ?, ?, ?)', uuid(), lift.id, curve.day_type, curve.hour_local, curve.baseline_wait_minutes, curve.powder_day_multiplier);
        }
      }
    }
    // Validate overflow references after every lift exists.
    for (const liftInput of liftInputs) {
      const lift = await get(txDb, 'SELECT * FROM lifts WHERE resort_id = ? AND name = ?', resort.id, String(liftInput.name || '').trim());
      if (!lift) continue;
      const refs = parseJsonColumn(lift.adjacent_overflow_lift_ids, []);
      if (refs.length > 0) await validateOverflowIds(txDb, resort.id, lift.id, refs);
    }
  });

  await recalculateResortWaitStates(db, resortId, { now });
  return getAdminResortDetail(db, resortId);
}

export async function buildTelemetryHealth(db, { resortId = null, now = new Date() } = {}) {
  const liftRows = resortId
    ? await all(db, 'SELECT l.id, l.name, l.status, l.resort_id FROM lifts l WHERE l.resort_id = ?', resortId)
    : await all(db, 'SELECT l.id, l.name, l.status, l.resort_id FROM lifts l');
  const liftIds = liftRows.map((lift) => lift.id);
  const liftIdSet = new Set(liftIds);

  const observations = (resortId
    ? await all(db, `SELECT o.* FROM anonymized_queue_observations o JOIN lifts l ON l.id = o.lift_id WHERE l.resort_id = ? ORDER BY o.observed_at_utc DESC`, resortId)
    : await all(db, 'SELECT * FROM anonymized_queue_observations ORDER BY observed_at_utc DESC'));
  const audits = (resortId
    ? await all(db, `SELECT a.* FROM telemetry_audit_log a LEFT JOIN lifts l ON l.id = a.lift_id WHERE l.resort_id = ? ORDER BY a.received_at_utc DESC`, resortId)
    : await all(db, 'SELECT * FROM telemetry_audit_log ORDER BY received_at_utc DESC'));
  const states = (resortId
    ? await all(db, 'SELECT s.* FROM lift_wait_states s JOIN lifts l ON l.id = s.lift_id WHERE l.resort_id = ?', resortId)
    : await all(db, 'SELECT * FROM lift_wait_states'));

  const bySource = {};
  for (const obs of observations) bySource[obs.source] = (bySource[obs.source] || 0) + 1;
  const nowMs = new Date(now).getTime();
  const countSince = (iso) => observations.filter((obs) => new Date(obs.observed_at_utc).getTime() >= new Date(iso).getTime()).length;
  const recent15Cutoff = new Date(nowMs - 15 * 60_000).toISOString();
  const recent24Cutoff = new Date(nowMs - 24 * 60 * 60_000).toISOString();

  const rejectedBelow = audits.filter((a) => a.rejection_reason === 'outlier_below_15s').length;
  const rejectedAbove = audits.filter((a) => a.rejection_reason === 'outlier_above_7200s').length;
  const strippedFieldCounts = {};
  for (const audit of audits) {
    for (const field of parseJsonColumn(audit.stripped_fields, [])) {
      strippedFieldCounts[field] = (strippedFieldCounts[field] || 0) + 1;
    }
  }

  const stateByLift = new Map(states.map((state) => [state.lift_id, state]));
  const staleLifts = liftRows
    .map((lift) => ({ lift, state: stateByLift.get(lift.id) || null }))
    .filter(({ state }) => !state || state.data_mode === 'predictive_forecast' || !state.last_live_reading_at || state.last_live_reading_at < recent15Cutoff)
    .map(({ lift, state }) => ({
      lift_id: lift.id,
      lift_name: lift.name,
      resort_id: lift.resort_id,
      data_mode: state?.data_mode || 'predictive_forecast',
      last_live_reading_at: state?.last_live_reading_at || null,
    }));

  const modeCounts = { live: 0, blended: 0, predictive_forecast: 0 };
  for (const state of states) modeCounts[state.data_mode] = (modeCounts[state.data_mode] || 0) + 1;

  const recentAudit = audits.slice(0, 25).map((audit) => ({
    id: audit.id,
    received_at_utc: audit.received_at_utc,
    lift_id: audit.lift_id,
    source: audit.source,
    accepted: Boolean(audit.accepted),
    rejection_reason: audit.rejection_reason,
    stripped_fields: parseJsonColumn(audit.stripped_fields, []),
    is_offline_backfill: Boolean(audit.is_offline_backfill),
    wait_seconds: audit.wait_seconds,
  }));

  const recentObservations = observations.slice(0, 12).map((obs) => ({
    observation_id: obs.observation_id,
    lift_id: obs.lift_id,
    observed_at_utc: obs.observed_at_utc,
    wait_seconds: obs.wait_seconds,
    source: obs.source,
    queue_side: obs.queue_side || null,
    is_offline_backfill: Boolean(obs.is_offline_backfill),
  }));

  const persistedPii = await persistedPiiColumnsCheck(db);
  const observationColumns = (await all(db, 'PRAGMA table_info(anonymized_queue_observations)')).map((column) => column.name);

  return {
    generated_at: nowIso(now),
    scope_resort_id: resortId,
    ingest: {
      total_observations: observations.length,
      last_15m: observations.filter((obs) => obs.observed_at_utc >= recent15Cutoff).length,
      last_24h: countSince(recent24Cutoff),
      offline_backfill_count: observations.filter((obs) => obs.is_offline_backfill).length,
      by_source: bySource,
    },
    rejections: {
      total_rejected: audits.filter((audit) => !audit.accepted).length,
      outlier_below_15s: rejectedBelow,
      outlier_above_7200s: rejectedAbove,
      other_rejected: audits.filter((audit) => !audit.accepted).length - rejectedBelow - rejectedAbove,
    },
    coverage: {
      lifts_total: liftRows.length,
      stale_lift_count: staleLifts.length,
      live_lift_count: modeCounts.live,
      blended_lift_count: modeCounts.blended,
      predictive_forecast_lift_count: modeCounts.predictive_forecast,
      stale_lifts: staleLifts,
    },
    anonymization_audit: {
      stripped_fields_by_name: strippedFieldCounts,
      forbidden_columns_persisted: persistedPii,
      observation_table_columns: observationColumns,
      verified_zero_pii: persistedPii.length === 0,
      policy: 'Whitelist ingest strips user IDs, device IDs, IP addresses, raw GPS coordinates, names, e-mails, and unknown fields before persistence.',
    },
    recent_audit: recentAudit,
    recent_observations: recentObservations,
  };
}

function publicUserRow(row) {
  if (!row) return null;
  const accessLevel = effectiveAccessLevel(row);
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    access_level: accessLevel,
    access_label: ACCESS_LEVEL_LABELS[accessLevel] || accessLevel,
    assigned_resort_id: row.assigned_resort_id || null,
    assigned_resort_name: row.assigned_resort_name || null,
    created_at: row.created_at || null,
    capabilities: accessCapabilities({ ...row, access_level: accessLevel }),
  };
}

export function safeUser(row) {
  const user = publicUserRow(row);
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    access_level: user.access_level,
    access_label: user.access_label,
    assigned_resort_id: user.assigned_resort_id,
    capabilities: user.capabilities,
  };
}

async function countSuperAdmins(db) {
  const row = await get(db, "SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin'");
  return Number(row?.count) || 0;
}

function normalizePassword(password) {
  if (!password || String(password).length < 8) throw httpError(400, 'Password must be at least 8 characters.');
  return String(password);
}

export async function createAdminUser(db, {
  email,
  password,
  role = 'resort_operator',
  accessLevel,
  access_level,
  assignedResortId = null,
  now = new Date(),
}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw httpError(400, 'A valid e-mail is required.');
  const cleanPassword = normalizePassword(password);
  let level;
  const requestedLevel = accessLevel ?? access_level;
  if (requestedLevel !== undefined && requestedLevel !== null && requestedLevel !== '') {
    level = normalizeAccessLevel(requestedLevel);
  } else if (role === 'super_admin') {
    level = 'super_admin';
  } else if (role === 'resort_operator' || role === undefined || role === null || role === '') {
    level = 'manager';
  } else {
    if (!ROLES.includes(role)) throw httpError(400, `role must be one of: ${ROLES.join(', ')}.`);
    level = 'manager';
  }
  const storedRole = level === 'super_admin' ? 'super_admin' : 'resort_operator';
  let resortId = assignedResortId ? String(assignedResortId) : null;
  if (level !== 'super_admin') {
    if (!resortId) throw httpError(400, 'Choose a mountain for this admin account.');
    if (!(await get(db, 'SELECT id FROM resorts WHERE id = ?', resortId))) throw httpError(400, 'Assigned mountain does not exist.');
  } else {
    resortId = null;
  }
  if (await get(db, 'SELECT id FROM users WHERE email = ?', normalizedEmail)) throw httpError(409, 'A user with that e-mail already exists.');
  const id = uuid();
  await run(
    db,
    'INSERT INTO users (id, email, password_hash, role, access_level, assigned_resort_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, normalizedEmail, hashPassword(cleanPassword), storedRole, level, resortId, nowIso(now)
  );
  const row = await get(
    db,
    'SELECT u.id, u.email, u.role, u.access_level, u.assigned_resort_id, u.created_at, r.name AS assigned_resort_name FROM users u LEFT JOIN resorts r ON r.id = u.assigned_resort_id WHERE u.id = ?',
    id
  );
  return publicUserRow(row);
}

export async function listAdminUsers(db) {
  const rows = await all(
    db,
    'SELECT u.id, u.email, u.role, u.access_level, u.assigned_resort_id, u.created_at, r.name AS assigned_resort_name FROM users u LEFT JOIN resorts r ON r.id = u.assigned_resort_id ORDER BY CASE WHEN u.role = \'super_admin\' THEN 0 ELSE 1 END, u.email ASC'
  );
  return rows.map(publicUserRow);
}

export async function updateAdminUser(db, userId, patch, { actingUserId = null, now = new Date() } = {}) {
  const existing = await get(db, 'SELECT * FROM users WHERE id = ?', userId);
  if (!existing) throw httpError(404, 'Admin account not found.');
  const currentLevel = effectiveAccessLevel(existing);
  let nextLevel = currentLevel;
  if (patch.access_level !== undefined || patch.accessLevel !== undefined) {
    nextLevel = normalizeAccessLevel(patch.access_level ?? patch.accessLevel, currentLevel);
  }
  let nextResortId = patch.assigned_resort_id !== undefined ? (patch.assigned_resort_id || null) : (existing.assigned_resort_id || null);
  if (patch.assignedResortId !== undefined) nextResortId = patch.assignedResortId || null;
  if (nextLevel !== 'super_admin') {
    if (!nextResortId) throw httpError(400, 'Choose a mountain for this admin account.');
    if (!(await get(db, 'SELECT id FROM resorts WHERE id = ?', nextResortId))) throw httpError(400, 'Assigned mountain does not exist.');
  } else {
    nextResortId = null;
  }
  if (currentLevel === 'super_admin' && nextLevel !== 'super_admin' && (await countSuperAdmins(db)) <= 1) {
    throw httpError(400, 'At least one super admin is required.');
  }
  if (actingUserId && actingUserId === userId && nextLevel !== 'super_admin') {
    throw httpError(400, 'You cannot remove your own super admin access.');
  }
  const storedRole = nextLevel === 'super_admin' ? 'super_admin' : 'resort_operator';
  let passwordHash = existing.password_hash;
  if (patch.password !== undefined && patch.password !== null && patch.password !== '') {
    passwordHash = hashPassword(normalizePassword(patch.password));
  }
  await run(
    db,
    'UPDATE users SET role = ?, access_level = ?, assigned_resort_id = ?, password_hash = ? WHERE id = ?',
    storedRole, nextLevel, nextResortId, passwordHash, userId
  );
  const row = await get(
    db,
    'SELECT u.id, u.email, u.role, u.access_level, u.assigned_resort_id, u.created_at, r.name AS assigned_resort_name FROM users u LEFT JOIN resorts r ON r.id = u.assigned_resort_id WHERE u.id = ?',
    userId
  );
  return publicUserRow(row);
}

export async function deleteAdminUser(db, userId, { actingUserId = null } = {}) {
  const existing = await get(db, 'SELECT * FROM users WHERE id = ?', userId);
  if (!existing) throw httpError(404, 'Admin account not found.');
  if (actingUserId && actingUserId === userId) throw httpError(400, 'You cannot delete your own account.');
  if (existing.role === 'super_admin' && (await countSuperAdmins(db)) <= 1) {
    throw httpError(400, 'At least one super admin is required.');
  }
  await run(db, 'DELETE FROM users WHERE id = ?', userId);
  return { ok: true, id: userId };
}
