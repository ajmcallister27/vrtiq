// Default setup for newly added resorts and lifts.

import { all, get, parseJsonColumn } from './db.js';
import {
  LIFT_TYPES,
  createLiftRecord,
  createResortRecord,
  geometryCenter,
  getAdminResortDetail,
  httpError,
  saveLiftCurves,
} from './admin.js';
import { geometryContainsGeometry } from './geo.js';
import { refreshResortSnow } from './snow.js';
import { clamp, normalizeStatus, nowIso } from './util.js';

export const GEOCODING_API_BASE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const DEFAULT_PERIMETER_RADIUS_KM = 1.1;
const METERS_PER_FOOT = 0.3048;

// Creation returns as soon as the mountain, lift, and curves exist. Live snow
// loads in the background so a slow weather service never delays the reply.
const pendingSetupTasks = new Set();

export async function waitForResortSetupTasks() {
  while (pendingSetupTasks.size > 0) {
    await Promise.allSettled([...pendingSetupTasks]);
  }
}

// Heavy automation defaults for a new lift. Only a name is required.
export const AUTO_LIFT_DEFAULTS = Object.freeze({
  high_speed_quad: { capacity: 2400, rideMinutes: 6, verticalFeet: 1400, runs: 4 },
  six_pack: { capacity: 3000, rideMinutes: 6, verticalFeet: 1500, runs: 4 },
  fixed_grip: { capacity: 1200, rideMinutes: 8, verticalFeet: 1000, runs: 3 },
  gondola: { capacity: 2800, rideMinutes: 8, verticalFeet: 1600, runs: 2 },
  surface: { capacity: 700, rideMinutes: 2.5, verticalFeet: 300, runs: 2 },
});

export function inferLiftType(name) {
  const text = String(name || '').toLowerCase();
  if (/gondola|tram|aerial/.test(text)) return 'gondola';
  if (/\bsix\b|6[- ]?pack|hex/.test(text)) return 'six_pack';
  if (/express|quad|high[- ]?speed/.test(text)) return 'high_speed_quad';
  if (/surface|tow|platter|t[- ]?bar|magic carpet|beginner|pony/.test(text)) return 'surface';
  return 'fixed_grip';
}

function boxAround(lng, lat, halfLng, halfLat) {
  const west = Number((lng - halfLng).toFixed(6));
  const east = Number((lng + halfLng).toFixed(6));
  const south = Number((lat - halfLat).toFixed(6));
  const north = Number((lat + halfLat).toFixed(6));
  return {
    type: 'Polygon',
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  };
}

function ringOf(geometry) {
  const parsed = typeof geometry === 'string' ? parseJsonColumn(geometry, null) : geometry;
  if (!parsed) return null;
  const shape = parsed.type === 'Feature' ? parsed.geometry : parsed;
  if (shape?.type === 'Polygon') return shape.coordinates?.[0] || null;
  if (shape?.type === 'MultiPolygon') return shape.coordinates?.[0]?.[0] || null;
  return null;
}

/** Draw a mountain area around a point so an admin never has to type polygons. */
export function buildAutoPerimeter(latitude, longitude, { radiusKm = DEFAULT_PERIMETER_RADIUS_KM } = {}) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw httpError(400, 'Latitude and longitude are required.');
  const latDelta = radiusKm / 110.574;
  const lngDelta = radiusKm / (111.320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  const points = [];
  for (let i = 0; i < 8; i += 1) {
    const angle = (Math.PI * 2 * i) / 8 + Math.PI / 8;
    points.push([
      Number((lng + Math.cos(angle) * lngDelta).toFixed(6)),
      Number((lat + Math.sin(angle) * latDelta).toFixed(6)),
    ]);
  }
  points.push([...points[0]]);
  return { type: 'Polygon', coordinates: [points] };
}

/**
 * Place three lift zones inside any resort perimeter. The zones shrink and
 * shift until all three are inside the perimeter.
 */
export function buildAutoLiftGeofences(perimeter, { index = 0, name = 'Lift' } = {}) {
  const ring = ringOf(perimeter);
  const center = geometryCenter(typeof perimeter === 'string' ? parseJsonColumn(perimeter, null) : perimeter);
  if (!ring || ring.length < 3 || !center) {
    throw httpError(400, `Could not place map zones for lift '${name}'.`);
  }
  const lngs = ring.map((point) => Number(point[0]));
  const lats = ring.map((point) => Number(point[1]));
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const width = maxLng - minLng;
  const height = maxLat - minLat;
  const baseHalfLng = Math.max(0.0001, width * 0.05);
  const baseHalfLat = Math.max(0.00008, height * 0.04);
  const shifts = [0, 0.16, -0.16, 0.3, -0.3, 0.42, -0.42];
  const shrinkFactors = [1, 0.75, 0.55, 0.4, 0.28, 0.2, 0.12];
  for (const shrink of shrinkFactors) {
    for (let step = 0; step < shifts.length; step += 1) {
      const slot = index + step;
      const lateral = shifts[slot % shifts.length] * width * 0.55;
      const vertical = (slot % 2 === 0 ? -0.1 : 0.1) * height;
      const cx = center[0] + lateral;
      const cy = center[1] + vertical;
      const halfLng = Math.max(0.00004, baseHalfLng * shrink);
      const halfLat = Math.max(0.00003, baseHalfLat * shrink);
      const zones = {
        queue_entry_geofence: boxAround(cx, cy - halfLat * 2.2, halfLng, halfLat),
        chair_load_geofence: boxAround(cx, cy, halfLng, halfLat),
        top_unload_geofence: boxAround(cx, cy + halfLat * 3.4, halfLng, halfLat),
      };
      const allInside = Object.values(zones).every((zone) => geometryContainsGeometry(perimeter, zone));
      if (allInside) return zones;
    }
  }
  throw httpError(400, `Could not place map zones for lift '${name}' inside the resort area.`);
}

function parseCoordinateInput(body) {
  const latDirect = Number(body?.latitude);
  const lngDirect = Number(body?.longitude);
  if (body?.latitude !== undefined && body?.latitude !== '' && body?.longitude !== undefined && body?.longitude !== ''
    && Number.isFinite(latDirect) && Number.isFinite(lngDirect)) {
    return { latitude: latDirect, longitude: lngDirect };
  }
  const text = String(body?.coordinates || '').trim();
  if (text) {
    const parts = text.split(/[\s,]+/).map(Number).filter((value) => Number.isFinite(value));
    if (parts.length >= 2) return { latitude: parts[0], longitude: parts[1] };
    throw httpError(400, 'Coordinates must look like "47.44, -121.42".');
  }
  return null;
}

/** Look up a place name with Open-Meteo's free geocoding API. */
export async function geocodePlace(query, { fetchImpl = null, timeoutMs = 6000 } = {}) {
  const text = String(query || '').trim();
  if (!text) throw httpError(400, 'Enter a location or coordinates for the mountain.');
  const fetchFn = fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') throw httpError(502, 'Location lookup is not available right now.');
  const base = process.env.GEOCODING_API_BASE_URL || GEOCODING_API_BASE_URL;
  const url = new URL(base);
  url.searchParams.set('name', text);
  url.searchParams.set('count', '1');
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let data;
  try {
    const response = await fetchFn(url.toString(), { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!response.ok) throw new Error(`Location lookup returned HTTP ${response.status}.`);
    data = await response.json();
  } catch (error) {
    if (error?.name === 'AbortError') throw httpError(504, 'Location lookup timed out. Try again or enter latitude and longitude.');
    throw httpError(502, `Could not look up '${text}'. Check the spelling or enter latitude and longitude.`);
  } finally {
    clearTimeout(timer);
  }
  const result = Array.isArray(data?.results) ? data.results[0] : null;
  const latitude = Number(result?.latitude);
  const longitude = Number(result?.longitude);
  if (!result || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw httpError(400, `Could not find '${text}'. Check the spelling or enter latitude and longitude.`);
  }
  const elevationM = Number(result.elevation);
  return {
    latitude,
    longitude,
    elevation_m: Number.isFinite(elevationM) ? elevationM : null,
    timezone: result.timezone || null,
    name: result.name || text,
    admin1: result.admin1 || '',
    country_code: result.country_code || '',
    geocoded: true,
  };
}

function liftDefaultsFor(type) {
  return AUTO_LIFT_DEFAULTS[type] || AUTO_LIFT_DEFAULTS.fixed_grip;
}

/** Create a lift from just a name, with smart defaults and valid map zones. */
export async function autoCreateLift(db, resortId, body = {}, { now = new Date() } = {}) {
  const resortRow = await get(db, 'SELECT * FROM resorts WHERE id = ?', resortId);
  if (!resortRow) throw httpError(404, 'Resort not found.');
  const name = String(body.name || '').trim();
  if (!name) throw httpError(400, 'Lift name is required.');
  const liftType = body.lift_type && LIFT_TYPES.includes(body.lift_type) ? body.lift_type : inferLiftType(name);
  const defaults = liftDefaultsFor(liftType);
  const resortVertical = Math.max(0, (Number(resortRow.summit_elevation_ft) || 0) - (Number(resortRow.base_elevation_ft) || 0));
  const verticalFeet = body.vertical_feet !== undefined && body.vertical_feet !== ''
    ? Math.round(Number(body.vertical_feet))
    : clamp(resortVertical > 0 ? resortVertical : defaults.verticalFeet, 100, 2600);
  const rideDefault = clamp((defaults.rideMinutes * verticalFeet) / defaults.verticalFeet, 1.5, 20);
  const rideTime = body.ride_time_minutes !== undefined && body.ride_time_minutes !== ''
    ? Number(body.ride_time_minutes)
    : Number(Math.round(rideDefault * 2) / 2);
  const capacity = body.uphill_capacity_per_hour !== undefined && body.uphill_capacity_per_hour !== ''
    ? Math.round(Number(body.uphill_capacity_per_hour))
    : defaults.capacity;
  const status = normalizeStatus(body.status || 'closed') || 'closed';
  const totalRuns = body.total_runs_count !== undefined && body.total_runs_count !== ''
    ? Math.round(Number(body.total_runs_count))
    : defaults.runs;
  const activeRuns = status === 'open'
    ? Math.max(1, body.active_runs_count !== undefined && body.active_runs_count !== '' ? Math.round(Number(body.active_runs_count)) : totalRuns)
    : 0;
  const perimeter = parseJsonColumn(resortRow.perimeter_polygon, null);
  let zones;
  if (body.queue_entry_geofence && body.chair_load_geofence && body.top_unload_geofence) {
    zones = {
      queue_entry_geofence: body.queue_entry_geofence,
      chair_load_geofence: body.chair_load_geofence,
      top_unload_geofence: body.top_unload_geofence,
    };
  } else {
    const existing = await all(db, 'SELECT id FROM lifts WHERE resort_id = ?', resortId);
    zones = buildAutoLiftGeofences(perimeter, { index: existing.length, name });
  }
  const payload = {
    id: body.id,
    name,
    lift_type: liftType,
    status,
    active_runs_count: activeRuns,
    total_runs_count: Math.max(activeRuns, totalRuns),
    terrain_difficulty: Array.isArray(body.terrain_difficulty) ? body.terrain_difficulty : [],
    snowboard_friendly: body.snowboard_friendly === undefined ? true : body.snowboard_friendly,
    traverse_warning: body.traverse_warning || null,
    vertical_feet: verticalFeet,
    ride_time_minutes: rideTime,
    uphill_capacity_per_hour: capacity,
    adjacent_overflow_lift_ids: Array.isArray(body.adjacent_overflow_lift_ids) ? body.adjacent_overflow_lift_ids : [],
    queue_entry_geofence: zones.queue_entry_geofence,
    chair_load_geofence: zones.chair_load_geofence,
    top_unload_geofence: zones.top_unload_geofence,
    ...(body.accessible_lift_ids !== undefined ? { accessible_lift_ids: body.accessible_lift_ids } : {}),
  };
  // Insert first, then build curves and recalculate once so the first
  // prediction snapshot uses the real starter curve, not a zero baseline.
  const lift = await createLiftRecord(db, resortId, payload, { now, skipRecalc: true });
  await saveLiftCurves(db, lift.id, null, { generateDefault: true, now });
  const detail = await getAdminResortDetail(db, resortId);
  return detail.lifts.find((item) => item.id === lift.id);
}

/**
 * Create a mountain from a name and a place. The server finds the location,
 * draws the mountain area, sets elevation and timezone, adds a first lift with
 * starter wait curves, and pulls live snow data when the weather service is on.
 */
export async function autoCreateResort(db, body = {}, { fetchImpl = null, snowFetch = null, now = new Date() } = {}) {
  const name = String(body.name || '').trim();
  if (!name) throw httpError(400, 'Mountain name is required.');
  let coordinates = parseCoordinateInput(body);
  let place = { latitude: coordinates?.latitude, longitude: coordinates?.longitude, geocoded: false };
  if (!coordinates) {
    const query = String(body.location || body.region || name).trim();
    place = await geocodePlace(query, { fetchImpl });
    coordinates = { latitude: place.latitude, longitude: place.longitude };
  }
  const geocodedElevationFt = place.elevation_m !== null && place.elevation_m !== undefined && Number.isFinite(Number(place.elevation_m))
    ? Math.round(Number(place.elevation_m) / METERS_PER_FOOT)
    : null;
  const baseElevation = body.base_elevation_ft !== undefined && body.base_elevation_ft !== ''
    ? Math.round(Number(body.base_elevation_ft))
    : (geocodedElevationFt !== null ? Math.max(0, geocodedElevationFt) : 3000);
  const summitElevation = body.summit_elevation_ft !== undefined && body.summit_elevation_ft !== ''
    ? Math.round(Number(body.summit_elevation_ft))
    : baseElevation + 1400;
  const region = String(body.region || [place.admin1, place.country_code].filter(Boolean).join(', ') || place.name || '').trim();
  const timezone = String(body.timezone || place.timezone || 'America/Los_Angeles').trim();
  const perimeter = body.perimeter_polygon || buildAutoPerimeter(coordinates.latitude, coordinates.longitude);
  const resort = await createResortRecord(db, {
    id: body.id,
    name,
    region,
    timezone,
    pass_tier: body.pass_tier || 'independent',
    base_elevation_ft: baseElevation,
    summit_elevation_ft: summitElevation,
    perimeter_polygon: perimeter,
    is_active: true,
  }, { now });

  const starterName = String(body.starter_lift_name || `${name} Express`).trim() || `${name} Express`;
  const starterLift = await autoCreateLift(db, resort.id, {
    name: starterName,
    lift_type: body.starter_lift_type || 'high_speed_quad',
    status: body.starter_lift_status || 'closed',
  }, { now });

  let snowRefresh = 'disabled';
  const snowAllowed = process.env.SNOW_API_DISABLED !== 'true'
    && (snowFetch || process.env.NODE_ENV !== 'test');
  if (snowAllowed) {
    snowRefresh = 'started';
    const task = refreshResortSnow(db, resort, { fetchImpl: snowFetch || globalThis.fetch, force: true, now })
      .catch((error) => ({ updated: false, error: error?.message || 'Snow service unavailable.' }))
      .finally(() => { pendingSetupTasks.delete(task); });
    pendingSetupTasks.add(task);
  }
  const detail = await getAdminResortDetail(db, resort.id);
  return {
    ...detail,
    setup: {
      geocoded: Boolean(place.geocoded),
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      snow_refresh: snowRefresh,
      starter_lift_id: starterLift?.id || null,
      generated_at: nowIso(now),
    },
  };
}
