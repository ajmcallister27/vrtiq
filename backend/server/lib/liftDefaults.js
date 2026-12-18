// Lift defaults, type inference, starter wait curves, and automatic map zones.

import { all, parseJsonColumn } from './db.js';
import { geometryContainsGeometry } from './geo.js';
import { clamp } from './util.js';

export const DAY_TYPES = ['weekday', 'weekend', 'holiday'];

// Heavy automation defaults for a new lift. Only a name is required.
export const AUTO_LIFT_DEFAULTS = Object.freeze({
  high_speed_quad: { capacity: 2400, rideMinutes: 6, verticalFeet: 1400, runs: 4 },
  six_pack: { capacity: 3000, rideMinutes: 6, verticalFeet: 1500, runs: 4 },
  fixed_grip: { capacity: 1200, rideMinutes: 8, verticalFeet: 1000, runs: 3 },
  gondola: { capacity: 2800, rideMinutes: 8, verticalFeet: 1600, runs: 2 },
  surface: { capacity: 700, rideMinutes: 2.5, verticalFeet: 300, runs: 2 },
  magic_carpet: { capacity: 700, rideMinutes: 2, verticalFeet: 200, runs: 2 },
});

export function inferLiftType(name) {
  const text = String(name || '').toLowerCase();
  if (/magic\s*carpet|carpet|conveyor/.test(text)) return 'magic_carpet';
  if (/gondola|tram|aerial/.test(text)) return 'gondola';
  if (/\bsix\b|6[- ]?pack|hex/.test(text)) return 'six_pack';
  if (/express|quad|high[- ]?speed/.test(text)) return 'high_speed_quad';
  if (/surface|tow|platter|t[- ]?bar|beginner|pony/.test(text)) return 'surface';
  return 'fixed_grip';
}

export function geometryCenter(geojson) {
  const geometry = typeof geojson === 'string' ? parseJsonColumn(geojson, null) : geojson;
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

/**
 * Place three lift zones inside any resort perimeter. The zones shrink and
 * shift until all three are inside the perimeter.
 */
export function buildAutoLiftGeofences(perimeter, { index = 0, name = 'Lift' } = {}) {
  const ring = ringOf(perimeter);
  const center = geometryCenter(typeof perimeter === 'string' ? parseJsonColumn(perimeter, null) : perimeter);
  if (!ring || ring.length < 3 || !center) {
    throw new Error(`Could not place map zones for lift '${name}'.`);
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
  throw new Error(`Could not place map zones for lift '${name}' inside the resort area.`);
}

/** Small fallback zones around the perimeter center when auto placement fails. */
export function buildFallbackLiftGeofences(perimeter, { index = 0 } = {}) {
  const center = geometryCenter(typeof perimeter === 'string' ? parseJsonColumn(perimeter, null) : perimeter);
  if (!center) throw new Error('Resort area is missing.');
  const offset = (index % 5) * 0.00012;
  const cx = center[0] + offset;
  const cy = center[1] + offset;
  return {
    queue_entry_geofence: boxAround(cx, cy - 0.00012, 0.00008, 0.00006),
    chair_load_geofence: boxAround(cx, cy, 0.00008, 0.00006),
    top_unload_geofence: boxAround(cx, cy + 0.00018, 0.00008, 0.00006),
  };
}
