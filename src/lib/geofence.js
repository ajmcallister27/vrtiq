// Pure geospatial + 3-zone lift geofence state machine.
// Used by the PWA/native location bridge and unit tests.

export const STATES = Object.freeze({
  OUTSIDE_RESORT: 'OUTSIDE_RESORT',
  IN_RESORT: 'IN_RESORT',
  IN_QUEUE: 'IN_QUEUE',
  RIDING_LIFT: 'RIDING_LIFT',
  UNLOADING_TOP: 'UNLOADING_TOP',
  SKIING_DOWNHILL: 'SKIING_DOWNHILL',
});

export const MIN_WAIT_SECONDS = 15;
export const MAX_WAIT_SECONDS = 7200;
export const UPHILL_ALTITUDE_GAIN_METERS = 5;
export const UPHILL_SPEED_MPS = 1.5;
export const QUEUE_SIDE_MIN_LATERAL_METERS = 1.5;
// Queue timing uses a wider catch area around the mapped corral. Slow riders
// near the bottom of the lift count as in line even when the line stretches
// past the drawn queue polygon. A short grace period keeps GPS jumps from
// resetting the timer.
export const QUEUE_ENTRY_PROXIMITY_METERS = 80;
export const QUEUE_HOLD_PROXIMITY_METERS = 110;
export const QUEUE_SLOW_SPEED_MPS = 1.3;
export const QUEUE_OPEN_TIE_METERS = 10;
export const QUEUE_EXIT_GRACE_MS = 25_000;
export const QUEUE_BOTTOM_ALTITUDE_MARGIN_METERS = 25;
export const CORRIDOR_HALF_WIDTH_METERS = 40;
export const CORRIDOR_MIN_ALONG_METERS = 25;
export const CORRIDOR_MIN_STEP_METERS = 10;
export const CORRIDOR_MIN_SPEED_MPS = 1.2;
export const CORRIDOR_TOP_MARGIN_METERS = 80;
export const DIRECT_LOAD_MIN_SPEED_MPS = 2.0;

// Resort detection hysteresis. A session ends, or moves to another resort,
// only after reliable fixes stay outside the current mountain (or clearly
// closer to another resort's lifts) for the full grace period. This stops GPS
// jitter and overlapping mountain areas from flickering the resort.
export const RESORT_EXIT_GRACE_MS = 30_000;
export const RESORT_SWITCH_GRACE_MS = 30_000;
export const RESORT_SWITCH_MARGIN_METERS = 250;

// Network and cell fixes can be hundreds of metres off. A low-accuracy fix can
// ask for an accurate fix near a resort, but it never chooses the resort or
// ends a session.
export const RESORT_FIX_ACCURACY_METERS = 200;
export const RESORT_NEAR_MARGIN_METERS = 250;
export const RESORT_NEAR_MAX_MARGIN_METERS = 5000;

const LIFT_ZONE_KEYS = ['queue_entry_geofence', 'chair_load_geofence', 'top_unload_geofence'];

function parseGeometry(input) {
  if (!input) return null;
  if (typeof input === 'string') {
    try {
      return parseGeometry(JSON.parse(input));
    } catch {
      return null;
    }
  }
  if (input.type === 'Feature') return parseGeometry(input.geometry);
  if (!input.type || !Array.isArray(input.coordinates)) return null;
  return input;
}

export function extractPolygons(input) {
  const geometry = parseGeometry(input);
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function isFinitePosition(position) {
  return Array.isArray(position) && position.length >= 2
    && Number.isFinite(Number(position[0])) && Number.isFinite(Number(position[1]));
}

function pointOnSegment(px, py, ax, ay, bx, by, epsilon = 1e-10) {
  const cross = (py - ay) * (bx - ax) - (px - ax) * (by - ay);
  if (Math.abs(cross) > epsilon) return false;
  const minX = Math.min(ax, bx) - epsilon;
  const maxX = Math.max(ax, bx) + epsilon;
  const minY = Math.min(ay, by) - epsilon;
  const maxY = Math.max(ay, by) + epsilon;
  return px >= minX && px <= maxX && py >= minY && py <= maxY;
}

export function pointInRing(lng, lat, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  const x = Number(lng);
  const y = Number(lat);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    if (!isFinitePosition(ring[i]) || !isFinitePosition(ring[j])) continue;
    const xi = Number(ring[i][0]);
    const yi = Number(ring[i][1]);
    const xj = Number(ring[j][0]);
    const yj = Number(ring[j][1]);
    if (pointOnSegment(x, y, xi, yi, xj, yj)) return true;
    const intersects = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygonRings(lng, lat, rings) {
  if (!Array.isArray(rings) || rings.length === 0) return false;
  if (!pointInRing(lng, lat, rings[0])) return false;
  for (let i = 1; i < rings.length; i += 1) {
    if (pointInRing(lng, lat, rings[i])) return false;
  }
  return true;
}

/**
 * GeoJSON point-in-polygon. Accepts Polygon, MultiPolygon, Feature, or JSON string.
 * Coordinates follow GeoJSON order: [longitude, latitude]. Points on the outer
 * boundary count as inside; holes exclude points.
 */
export function pointInPolygon(lng, lat, geojson) {
  const polygons = extractPolygons(geojson);
  if (polygons.length === 0) return false;
  return polygons.some((rings) => pointInPolygonRings(lng, lat, rings));
}

/** Centroid of a GeoJSON polygon's outer ring, returned as { lat, lng }. */
export function geometryCentroid(geojson) {
  const polygons = extractPolygons(geojson);
  if (polygons.length === 0) return null;
  const ring = polygons[0]?.[0];
  if (!Array.isArray(ring) || ring.length === 0) return null;
  const closed = ring.length > 1 && Number(ring[0][0]) === Number(ring[ring.length - 1][0]) && Number(ring[0][1]) === Number(ring[ring.length - 1][1]);
  const vertices = closed ? ring.slice(0, -1) : ring;
  if (vertices.length === 0) return null;
  const sum = vertices.reduce((acc, position) => [acc[0] + Number(position[0]), acc[1] + Number(position[1])], [0, 0]);
  return { lng: sum[0] / vertices.length, lat: sum[1] / vertices.length };
}

export function geometryBounds(geojson) {
  const polygons = extractPolygons(geojson);
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const rings of polygons) {
    for (const ring of rings) {
      for (const position of ring || []) {
        const lng = Number(position[0]);
        const lat = Number(position[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        minLng = Math.min(minLng, lng);
        maxLng = Math.max(maxLng, lng);
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
      }
    }
  }
  if (!Number.isFinite(minLng)) return null;
  return { minLng, maxLng, minLat, maxLat };
}

export function squarePolygonAround(lng, lat, halfLng = 0.001, halfLat = 0.001) {
  const west = Number((lng - halfLng).toFixed(6));
  const east = Number((lng + halfLng).toFixed(6));
  const south = Number((lat - halfLat).toFixed(6));
  const north = Number((lat + halfLat).toFixed(6));
  return {
    type: 'Polygon',
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  };
}

export function distanceMeters(a, b) {
  const R = 6371000;
  const lat1 = (Number(a.lat) * Math.PI) / 180;
  const lat2 = (Number(b.lat) * Math.PI) / 180;
  const dLat = lat2 - lat1;
  const dLng = ((Number(b.lng) - Number(a.lng)) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function toLocalMeters(origin, point) {
  const latRad = (Number(origin.lat) * Math.PI) / 180;
  return {
    x: (Number(point.lng) - Number(origin.lng)) * 111320 * Math.cos(latRad),
    y: (Number(point.lat) - Number(origin.lat)) * 110540,
  };
}

function distanceToLocalSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Shortest distance in metres from a point to a polygon's edge (0 when inside). */
export function distanceToGeometryMeters(lng, lat, geojson) {
  const polygons = extractPolygons(geojson);
  if (polygons.length === 0) return Infinity;
  if (pointInPolygon(lng, lat, geojson)) return 0;
  const origin = { lng: Number(lng), lat: Number(lat) };
  if (!Number.isFinite(origin.lng) || !Number.isFinite(origin.lat)) return Infinity;
  let best = Infinity;
  for (const rings of polygons) {
    for (const ring of rings) {
      if (!Array.isArray(ring) || ring.length === 0) continue;
      for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        if (!isFinitePosition(a) || !isFinitePosition(b)) continue;
        const localA = toLocalMeters(origin, { lng: Number(a[0]), lat: Number(a[1]) });
        const localB = toLocalMeters(origin, { lng: Number(b[0]), lat: Number(b[1]) });
        best = Math.min(best, distanceToLocalSegment(0, 0, localA.x, localA.y, localB.x, localB.y));
      }
    }
  }
  return best;
}

/**
 * Which queue line a point is in for a lift with two lines. Left and right are
 * from the rider's view skiing down toward the bottom of the lift (facing
 * downhill). The lift axis runs from the top terminal to the chair-load
 * terminal for that view: a point left of the downhill axis is the left line
 * and a point right of it is the right line. Points within the center deadband
 * return null so a rider on the centerline is never sent to the wrong side.
 */
export function liftQueueSide(point, lift) {
  if (!point || !lift) return null;
  const lng = Number(point.lng ?? point.lon ?? point.longitude);
  const lat = Number(point.lat ?? point.latitude);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const base = geometryCentroid(lift.chair_load_geofence) || geometryCentroid(lift.queue_entry_geofence);
  const top = geometryCentroid(lift.top_unload_geofence);
  if (!base || !top) return null;
  const local = toLocalMeters(base, { lng, lat });
  const uphill = toLocalMeters(base, top);
  const axisLength = Math.hypot(uphill.x, uphill.y);
  if (!Number.isFinite(axisLength) || axisLength < 1) return null;
  // Use the downhill direction (top to base) so left and right match the
  // approaching skier's view.
  const downhill = { x: -uphill.x, y: -uphill.y };
  const lateralMeters = (downhill.x * local.y - downhill.y * local.x) / axisLength;
  if (Math.abs(lateralMeters) < QUEUE_SIDE_MIN_LATERAL_METERS) return null;
  return lateralMeters > 0 ? 'left' : 'right';
}

/** Uphill speed component (m/s) along the vector toward the upper terminal. */
export function uphillVectorSpeed(previous, current, topPoint) {
  if (!previous || !current || !topPoint) return 0;
  const dtSeconds = (current.timestampMs - previous.timestampMs) / 1000;
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return 0;
  const step = toLocalMeters(previous, current);
  const toTop = toLocalMeters(previous, topPoint);
  const length = Math.hypot(toTop.x, toTop.y);
  if (length < 0.001) return 0;
  const projected = (step.x * toTop.x + step.y * toTop.y) / length;
  return projected / dtSeconds;
}

function normalizeSample(sample) {
  if (!sample || typeof sample !== 'object') return null;
  const lat = Number(sample.lat ?? sample.latitude);
  const lng = Number(sample.lng ?? sample.lon ?? sample.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const rawTimestamp = sample.timestamp ?? sample.at ?? Date.now();
  const timestampMs = typeof rawTimestamp === 'number' ? rawTimestamp : new Date(rawTimestamp).getTime();
  if (!Number.isFinite(timestampMs)) return null;
  const rawAltitude = sample.altitude ?? sample.altitudeM ?? sample.elevationM;
  const altitude = rawAltitude === null || rawAltitude === undefined || rawAltitude === '' ? null : Number(rawAltitude);
  const rawAccuracy = sample.accuracy ?? sample.accuracyM;
  const accuracy = rawAccuracy === null || rawAccuracy === undefined || rawAccuracy === '' ? null : Number(rawAccuracy);
  const speed = Number(sample.speedMps ?? sample.speed);
  return {
    lat,
    lng,
    altitude: Number.isFinite(altitude) ? altitude : null,
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
    speedMps: Number.isFinite(speed) ? Math.max(0, speed) : null,
    timestampMs,
  };
}

function iso(timestampMs) {
  return new Date(timestampMs).toISOString();
}

/**
 * Passive 3-zone geofence state machine.
 * - Session auto-starts on resort perimeter entry.
 * - Queue timer starts in queue_entry_geofence.
 * - Walking away without load discards the timer (false-positive filter).
 * - Loading requires chair_load_geofence + uphill confirmation (+5 m altitude
 *   delta OR >1.5 m/s toward the top terminal).
 * - Observed waits outside 15s..7200s are rejected as outliers.
 * - Top unload emits top_unloaded, then downhill_started with arrival velocity.
 */
export class GeofenceEngine {
  constructor({ resorts = [], lifts = [] } = {}) {
    this.resorts = resorts || [];
    this.lifts = lifts || [];
    this.resortById = new Map(this.resorts.map((resort) => [resort.id, resort]));
    this.liftById = new Map(this.lifts.map((lift) => [lift.id, lift]));
    // Cache lift-zone centers and perimeter bounds for resort selection.
    this.resortLiftCentroids = new Map();
    this.resortBounds = new Map();
    this.liftCorridorCache = new Map();
    for (const resort of this.resorts) {
      this.resortBounds.set(resort.id, geometryBounds(resort.perimeter_polygon));
      const centroids = [];
      for (const lift of this.lifts) {
        if (lift.resort_id !== resort.id) continue;
        for (const key of LIFT_ZONE_KEYS) {
          const centroid = geometryCentroid(lift[key]);
          if (centroid) centroids.push(centroid);
        }
      }
      this.resortLiftCentroids.set(resort.id, centroids);
    }
    this.resetAll();
  }

  resetAll() {
    this.state = STATES.OUTSIDE_RESORT;
    this.currentResortId = null;
    this.currentLiftId = null;
    this.queueEntryAtMs = null;
    this.queueEntryUtc = null;
    this.queueEntryAltitude = null;
    this.queueLowAltitude = null;
    this.lastInQueueAtMs = null;
    this.pendingQueue = null;
    this.queueSide = null;
    this.loadAtMs = null;
    this.loadUtc = null;
    this.lastWaitSeconds = null;
    this.lastSample = null;
    this.pendingLeaveSinceMs = null;
    this.pendingSwitch = null;
    this.needsAccurateLocation = false;
    this.manual = false;
    this.rideStartAltitude = null;
    this.ridePeakAltitude = null;
    this.corridorSamples = new Map();
  }

  clearRideTimer() {
    this.currentLiftId = null;
    this.queueEntryAtMs = null;
    this.queueEntryUtc = null;
    this.queueEntryAltitude = null;
    this.queueLowAltitude = null;
    this.lastInQueueAtMs = null;
    this.pendingQueue = null;
    this.queueSide = null;
    this.loadAtMs = null;
    this.loadUtc = null;
    this.manual = false;
    this.rideStartAltitude = null;
    this.ridePeakAltitude = null;
    this.corridorSamples = new Map();
  }

  currentRideGainMeters() {
    if (this.state !== STATES.RIDING_LIFT) return null;
    if (this.rideStartAltitude === null || this.ridePeakAltitude === null) return null;
    return Math.max(0, this.ridePeakAltitude - this.rideStartAltitude);
  }

  getSnapshot() {
    return {
      state: this.state,
      resort_id: this.currentResortId,
      lift_id: this.currentLiftId,
      queue_entry_utc: this.queueEntryUtc,
      load_utc: this.loadUtc,
      queue_side: this.queueSide,
      last_wait_seconds: this.lastWaitSeconds,
      needs_accurate_location: this.needsAccurateLocation,
      manual: this.manual,
      ride_gain_m: this.currentRideGainMeters(),
    };
  }

  /** Straight line from the chair-load terminal to the top terminal. */
  getLiftCorridor(lift) {
    if (!lift) return null;
    if (this.liftCorridorCache.has(lift.id)) return this.liftCorridorCache.get(lift.id);
    const base = geometryCentroid(lift.chair_load_geofence) || geometryCentroid(lift.queue_entry_geofence);
    const top = geometryCentroid(lift.top_unload_geofence);
    let corridor = null;
    if (base && top) {
      const uphill = toLocalMeters(base, top);
      const length = Math.hypot(uphill.x, uphill.y);
      if (length >= 1) corridor = { base, top, length, ux: uphill.x / length, uy: uphill.y / length };
    }
    this.liftCorridorCache.set(lift.id, corridor);
    return corridor;
  }

  corridorProgress(lift, sample) {
    const corridor = this.getLiftCorridor(lift);
    if (!corridor) return null;
    const local = toLocalMeters(corridor.base, { lng: sample.lng, lat: sample.lat });
    const along = local.x * corridor.ux + local.y * corridor.uy;
    const lateral = Math.abs(local.x * corridor.uy - local.y * corridor.ux);
    return { along, lateral, progress: along / corridor.length, length: corridor.length };
  }

  /**
   * Track movement along each open lift line. Returns lifts where the rider
   * moved uphill along the line between two samples, even if a small terminal
   * geofence was missed.
   */
  updateCorridorTracker(resortLifts, sample) {
    const moving = [];
    const nowMs = sample.timestampMs;
    for (const lift of resortLifts) {
      // Personal ride detection does not depend on the board status. A stale
      // closed status or a short hold must not hide the lift a rider is on.
      const corridor = this.getLiftCorridor(lift);
      if (!corridor) continue;
      const p = this.corridorProgress(lift, sample);
      if (!p || p.lateral > CORRIDOR_HALF_WIDTH_METERS || p.along < 0 || p.along > corridor.length) continue;
      const previous = this.corridorSamples.get(lift.id);
      if (previous && nowMs > previous.timestampMs && nowMs - previous.timestampMs <= 90_000) {
        const dt = (nowMs - previous.timestampMs) / 1000;
        const deltaAlong = p.along - previous.along;
        const speed = deltaAlong / dt;
        const altGain = sample.altitude !== null && previous.altitude !== null
          ? sample.altitude - previous.altitude
          : -Infinity;
        if (deltaAlong >= CORRIDOR_MIN_STEP_METERS && (speed >= CORRIDOR_MIN_SPEED_MPS || altGain >= UPHILL_ALTITUDE_GAIN_METERS)) {
          moving.push({ lift, ...p, speed, deltaAlong, startAltitude: previous.altitude });
        }
      }
      this.corridorSamples.set(lift.id, { along: p.along, timestampMs: nowMs, altitude: sample.altitude });
    }
    for (const [liftId, entry] of this.corridorSamples) {
      if (nowMs - entry.timestampMs > 180_000) this.corridorSamples.delete(liftId);
    }
    return moving;
  }

  /** User correction: put the current session in line or on a chosen lift. */
  startManualState(liftId, { phase = 'riding', atMs = Date.now(), altitude = null, waitSeconds = null } = {}) {
    const lift = this.liftById.get(liftId);
    if (!lift) throw new Error('Unknown lift.');
    const events = [];
    const previousState = this.state;
    const at = iso(atMs);
    const transition = (to, extra = {}) => {
      if (this.state === to) return;
      events.push({ type: 'state_transition', from: this.state, to, at, ...extra });
      this.state = to;
    };
    const wasQueueSame = this.state === STATES.IN_QUEUE && this.currentLiftId === lift.id;
    const keptQueueAt = wasQueueSame ? this.queueEntryAtMs : null;
    const keptQueueUtc = wasQueueSame ? this.queueEntryUtc : null;
    const alt = altitude === null || altitude === undefined || !Number.isFinite(Number(altitude)) ? null : Number(altitude);
    this.currentResortId = lift.resort_id;
    this.pendingLeaveSinceMs = null;
    this.pendingSwitch = null;
    this.queueSide = null;
    this.manual = true;
    if (phase === 'queue') {
      transition(STATES.IN_QUEUE, { lift_id: lift.id, manual: true, resort_id: lift.resort_id });
      this.currentLiftId = lift.id;
      this.queueEntryAtMs = atMs;
      this.queueEntryUtc = at;
      this.queueEntryAltitude = alt;
      this.queueLowAltitude = alt;
      this.lastInQueueAtMs = atMs;
      this.pendingQueue = null;
      this.loadAtMs = null;
      this.loadUtc = null;
      this.lastWaitSeconds = null;
      this.rideStartAltitude = null;
      this.ridePeakAltitude = null;
      events.push({
        type: 'queue_entered', lift_id: lift.id, lift_name: lift.name, resort_id: lift.resort_id,
        queue_side: null, queue_entry_utc: at, manual: true, at,
      });
    } else {
      let waits = null;
      if (waitSeconds !== null && waitSeconds !== undefined && Number.isFinite(Number(waitSeconds))) {
        waits = Math.max(0, Math.round(Number(waitSeconds)));
      } else if (keptQueueAt !== null) {
        waits = Math.max(0, Math.round((atMs - keptQueueAt) / 1000));
      }
      transition(STATES.RIDING_LIFT, { lift_id: lift.id, manual: true, resort_id: lift.resort_id });
      this.currentLiftId = lift.id;
      this.queueEntryAtMs = keptQueueAt;
      this.queueEntryUtc = keptQueueUtc;
      this.queueEntryAltitude = null;
      this.loadAtMs = atMs;
      this.loadUtc = at;
      this.lastWaitSeconds = waits;
      this.rideStartAltitude = alt;
      this.ridePeakAltitude = alt;
      this.corridorSamples = new Map();
      events.push({
        type: 'ride_started', lift_id: lift.id, lift_name: lift.name, resort_id: lift.resort_id,
        resort_name: this.resortById.get(lift.resort_id)?.name || null,
        queue_entry_utc: keptQueueUtc, load_utc: at, wait_seconds: waits, queue_side: null,
        load_altitude: alt, elevation_gain_m: 0, manual: true, detected: 'manual', at,
      });
    }
    return { state: this.state, previousState, events, sample: null, snapshot: this.getSnapshot() };
  }

  /** End the current ride without waiting for the top geofence. */
  finishCurrentRide({ atMs = Date.now() } = {}) {
    const previousState = this.state;
    if (this.state !== STATES.RIDING_LIFT || !this.currentLiftId) {
      return { state: this.state, previousState, events: [], sample: null, snapshot: this.getSnapshot() };
    }
    const lift = this.liftById.get(this.currentLiftId);
    const at = iso(atMs);
    const events = [];
    const rideSeconds = this.loadAtMs !== null ? Math.max(0, Math.round((atMs - this.loadAtMs) / 1000)) : null;
    if (lift) {
      events.push({
        type: 'top_unloaded', lift_id: lift.id, lift_name: lift.name, resort_id: lift.resort_id,
        resort_name: this.resortById.get(lift.resort_id)?.name || null,
        queue_entry_utc: this.queueEntryUtc, load_utc: this.loadUtc,
        wait_seconds: this.lastWaitSeconds, ride_seconds: rideSeconds,
        load_altitude: this.rideStartAltitude, top_altitude: this.ridePeakAltitude,
        elevation_gain_m: this.currentRideGainMeters(), at, reason: 'user_finished',
      });
      events.push({ type: 'state_transition', from: previousState, to: STATES.IN_RESORT, at, lift_id: lift.id });
    }
    this.state = STATES.IN_RESORT;
    events.push({ type: 'ride_ended', lift_id: lift?.id || null, at, reason: 'user_finished' });
    this.clearRideTimer();
    return { state: this.state, previousState, events, sample: null, snapshot: this.getSnapshot() };
  }

  /** Clear a wrong queue/ride timer without logging a ride. */
  clearCurrentState({ atMs = Date.now() } = {}) {
    const previousState = this.state;
    const at = iso(atMs);
    const events = [];
    const lift = this.currentLiftId ? this.liftById.get(this.currentLiftId) : null;
    const hadRide = this.state === STATES.RIDING_LIFT && Boolean(lift);
    const nextState = this.currentResortId ? STATES.IN_RESORT : STATES.OUTSIDE_RESORT;
    if (previousState !== nextState) {
      events.push({ type: 'state_transition', from: previousState, to: nextState, at, lift_id: lift?.id });
    }
    if (hadRide) {
      events.push({ type: 'ride_cancelled', lift_id: lift.id, lift_name: lift.name, at });
    }
    this.state = nextState;
    events.push({ type: 'current_cleared', at });
    this.clearRideTimer();
    return { state: this.state, previousState, events, sample: null, snapshot: this.getSnapshot() };
  }

  /** Distance from a point to the nearest lift zone in a resort (metres). */
  resortEvidenceDistance(resort, lng, lat) {
    if (!resort) return Infinity;
    const centroids = this.resortLiftCentroids.get(resort.id) || [];
    const targets = centroids.length > 0 ? centroids : [geometryCentroid(resort.perimeter_polygon)].filter(Boolean);
    let nearest = Infinity;
    for (const target of targets) {
      nearest = Math.min(nearest, distanceMeters({ lat, lng }, target));
    }
    return nearest;
  }

  /** Among resorts whose perimeter holds the point, pick the one whose lifts are nearest. */
  pickBestResort(resorts, sample) {
    let best = null;
    let bestDistance = Infinity;
    for (const resort of resorts) {
      const distance = this.resortEvidenceDistance(resort, sample.lng, sample.lat);
      if (!best || distance < bestDistance) {
        best = resort;
        bestDistance = distance;
      }
    }
    return best;
  }

  /** True when the point or its accuracy circle is inside or near a resort area. */
  isNearResortBounds(sample) {
    const accuracy = Number.isFinite(sample.accuracy) ? sample.accuracy : 0;
    const margin = Math.max(RESORT_NEAR_MARGIN_METERS, Math.min(accuracy, RESORT_NEAR_MAX_MARGIN_METERS));
    const latMargin = margin / 110540;
    const lngMargin = margin / (111320 * Math.max(0.1, Math.cos((sample.lat * Math.PI) / 180)));
    for (const resort of this.resorts) {
      const bounds = this.resortBounds.get(resort.id);
      if (!bounds) continue;
      if (sample.lng >= bounds.minLng - lngMargin && sample.lng <= bounds.maxLng + lngMargin
        && sample.lat >= bounds.minLat - latMargin && sample.lat <= bounds.maxLat + latMargin) {
        return true;
      }
    }
    return false;
  }

  /** Speed for line detection: GPS speed when given, else movement since the last fix. */
  sampleSpeedMps(sample) {
    if (sample.speedMps !== null && Number.isFinite(sample.speedMps)) return sample.speedMps;
    const previous = this.lastSample;
    if (!previous) return null;
    const dt = (sample.timestampMs - previous.timestampMs) / 1000;
    if (!Number.isFinite(dt) || dt <= 0 || dt > 45) return null;
    return distanceMeters(previous, sample) / dt;
  }

  /** Geometry and load-zone facts for one lift against a GPS fix. */
  queueCandidate(lift, sample) {
    const point = { lat: sample.lat, lng: sample.lng };
    const insideQueue = pointInPolygon(sample.lng, sample.lat, lift.queue_entry_geofence);
    const inLoad = pointInPolygon(sample.lng, sample.lat, lift.chair_load_geofence);
    const center = geometryCentroid(lift.queue_entry_geofence);
    const centerDistance = center ? distanceMeters(point, center) : Infinity;
    const edgeDistance = insideQueue ? 0 : distanceToGeometryMeters(sample.lng, sample.lat, lift.queue_entry_geofence);
    return { lift, insideQueue, inLoad, centerDistance, edgeDistance };
  }

  /**
   * Find the lift whose queue area holds this fix. Inside a mapped queue
   * polygon always counts. Outside it, a rider must be within the wide catch
   * radius, out of the chair-load zone, and moving slowly (or stopped).
   * Mapped queue polygons win over the outer catch area. Open lifts only break
   * near-ties so stale board status cannot move a rider to another lift.
   */
  nearestQueueLift(resortLifts, sample, { speedMps = null, maxProximity = QUEUE_ENTRY_PROXIMITY_METERS } = {}) {
    const slow = speedMps !== null && Number.isFinite(speedMps) && speedMps <= QUEUE_SLOW_SPEED_MPS;
    const isBetter = (candidate, current) => {
      if (!current) return true;
      if (candidate.insideQueue !== current.insideQueue) return candidate.insideQueue;
      const diff = candidate.distance - current.distance;
      if (Math.abs(diff) > QUEUE_OPEN_TIE_METERS) return diff < 0;
      const candidateOpen = candidate.lift.status === 'open';
      const currentOpen = current.lift.status === 'open';
      if (candidateOpen !== currentOpen) return candidateOpen;
      return diff < 0;
    };
    let best = null;
    for (const lift of resortLifts) {
      const candidate = this.queueCandidate(lift, sample);
      if (!candidate.insideQueue) {
        if (candidate.inLoad) continue;
        if (candidate.edgeDistance > maxProximity) continue;
        if (!slow) continue;
      }
      candidate.distance = candidate.insideQueue ? candidate.centerDistance : candidate.edgeDistance;
      if (isBetter(candidate, best)) best = candidate;
    }
    return best;
  }

  process(rawSample) {
    const sample = normalizeSample(rawSample);
    if (!sample) throw new Error('Invalid geofence sample: lat and lng are required.');
    const events = [];
    const previousState = this.state;
    const timestampIso = iso(sample.timestampMs);
    const transition = (to, extra = {}) => {
      if (this.state === to) return;
      events.push({ type: 'state_transition', from: this.state, to, at: timestampIso, ...extra });
      this.state = to;
    };
    const nearResort = this.isNearResortBounds(sample);
    const finish = () => {
      this.lastSample = sample;
      this.needsAccurateLocation = this.state !== STATES.OUTSIDE_RESORT || nearResort;
      return {
        state: this.state,
        previousState,
        events,
        sample: { lat: sample.lat, lng: sample.lng, altitude: sample.altitude, timestamp: timestampIso },
        snapshot: this.getSnapshot(),
      };
    };

    // RIDING_LIFT watches for the current lift's top terminal or the upper end
    // of its lift line, and keeps the peak phone altitude for the ride log.
    if (this.state === STATES.RIDING_LIFT && this.currentLiftId) {
      const lift = this.liftById.get(this.currentLiftId);
      if (sample.altitude !== null) {
        if (this.rideStartAltitude === null) this.rideStartAltitude = sample.altitude;
        this.ridePeakAltitude = Math.max(this.ridePeakAltitude ?? sample.altitude, sample.altitude);
      }
      let atTop = lift && pointInPolygon(sample.lng, sample.lat, lift.top_unload_geofence);
      if (!atTop && lift) {
        const corridor = this.getLiftCorridor(lift);
        if (corridor && corridor.length > CORRIDOR_TOP_MARGIN_METERS * 2) {
          const p = this.corridorProgress(lift, sample);
          if (p && p.lateral <= CORRIDOR_HALF_WIDTH_METERS && p.along >= corridor.length - CORRIDOR_TOP_MARGIN_METERS) atTop = true;
        }
      }
      if (!atTop) {
        // Safety net: if the phone misses the top terminal completely, do not
        // leave the rider stuck on the same chair for the rest of the day.
        const rideMinutes = Number(lift?.ride_time_minutes) || 5;
        const maxRideMs = Math.max(5 * 60_000, rideMinutes * 2.5 * 60_000);
        if (lift && this.loadAtMs !== null && sample.timestampMs - this.loadAtMs > maxRideMs) {
          events.push({
            type: 'ride_ended', lift_id: lift.id, lift_name: lift.name, resort_id: lift.resort_id,
            ride_seconds: null, elevation_gain_m: this.currentRideGainMeters(), reason: 'timeout', at: timestampIso,
          });
          transition(STATES.IN_RESORT, { lift_id: lift.id });
          this.clearRideTimer();
        }
        return finish();
      }

      const waitSeconds = this.lastWaitSeconds;
      const rideSeconds = this.loadAtMs !== null ? Math.max(0, Math.round((sample.timestampMs - this.loadAtMs) / 1000)) : null;
      const topAltitude = sample.altitude !== null ? sample.altitude : this.ridePeakAltitude;
      if (topAltitude !== null && this.rideStartAltitude !== null) {
        this.ridePeakAltitude = Math.max(this.ridePeakAltitude ?? topAltitude, topAltitude);
      }
      const elevationGainMeters = this.currentRideGainMeters();
      transition(STATES.UNLOADING_TOP, { lift_id: lift.id });
      events.push({
        type: 'top_unloaded',
        lift_id: lift.id,
        lift_name: lift.name,
        resort_id: lift.resort_id,
        resort_name: this.resortById.get(lift.resort_id)?.name || null,
        queue_entry_utc: this.queueEntryUtc,
        load_utc: this.loadUtc,
        wait_seconds: waitSeconds,
        ride_seconds: rideSeconds,
        load_altitude: this.rideStartAltitude,
        top_altitude: topAltitude,
        elevation_gain_m: elevationGainMeters,
        manual: this.manual,
        at: timestampIso,
      });

      let velocity = sample.speedMps;
      if (velocity === null && this.lastSample) {
        const dt = (sample.timestampMs - this.lastSample.timestampMs) / 1000;
        velocity = dt > 0 ? distanceMeters(this.lastSample, sample) / dt : 0;
      }
      velocity = Math.max(0, Number.isFinite(velocity) ? velocity : 0);
      transition(STATES.SKIING_DOWNHILL, { lift_id: lift.id });
      events.push({
        type: 'downhill_started',
        lift_id: lift.id,
        lift_name: lift.name,
        resort_id: lift.resort_id,
        velocity_mps: Number(velocity.toFixed(2)),
        at: timestampIso,
      });
      this.clearRideTimer();
      return finish();
    }

    const insideResorts = this.resorts.filter((item) => pointInPolygon(sample.lng, sample.lat, item.perimeter_polygon));
    const reliableFix = sample.accuracy === null || sample.accuracy <= RESORT_FIX_ACCURACY_METERS;
    const currentResort = this.currentResortId ? this.resortById.get(this.currentResortId) || null : null;
    const currentInside = Boolean(currentResort && insideResorts.some((item) => item.id === currentResort.id));
    const enterResort = (nextResort) => {
      // Entering a resort perimeter auto-starts a new session.
      this.clearRideTimer();
      this.pendingLeaveSinceMs = null;
      this.pendingSwitch = null;
      this.currentResortId = nextResort.id;
      this.state = STATES.OUTSIDE_RESORT;
      transition(STATES.IN_RESORT, { resort_id: nextResort.id });
      events.push({
        type: 'session_started',
        resort_id: nextResort.id,
        resort_name: nextResort.name,
        at: timestampIso,
      });
    };
    const exitResort = () => {
      if (this.state === STATES.IN_QUEUE && this.currentLiftId) {
        const lift = this.liftById.get(this.currentLiftId);
        events.push({
          type: 'queue_exited_false_positive',
          lift_id: lift?.id || this.currentLiftId,
          lift_name: lift?.name || this.currentLiftId,
          resort_id: this.currentResortId,
          elapsed_seconds: this.queueEntryAtMs ? Math.round((sample.timestampMs - this.queueEntryAtMs) / 1000) : 0,
          queue_entry_utc: this.queueEntryUtc,
          reason: 'left_resort_without_loading',
          at: timestampIso,
        });
      }
      transition(STATES.OUTSIDE_RESORT, { resort_id: this.currentResortId });
      events.push({ type: 'resort_exited', resort_id: this.currentResortId, at: timestampIso });
      this.clearRideTimer();
      this.currentResortId = null;
      this.pendingLeaveSinceMs = null;
      this.pendingSwitch = null;
    };

    if (this.currentResortId) {
      // Low-accuracy fixes never move or end a session. Keep the current
      // mountain and wait for a reliable fix.
      if (!reliableFix) return finish();

      if (currentInside) {
        // Stay on the current resort while a sample is inside its perimeter.
        // In an overlap, move only when another resort's lifts are clearly
        // closer, and only after that stays true for the switch grace period.
        const nearest = this.pickBestResort(insideResorts, sample);
        const nearestDistance = nearest ? this.resortEvidenceDistance(nearest, sample.lng, sample.lat) : Infinity;
        const currentDistance = this.resortEvidenceDistance(currentResort, sample.lng, sample.lat);
        this.pendingLeaveSinceMs = null;
        if (nearest && nearest.id !== currentResort.id && nearestDistance + RESORT_SWITCH_MARGIN_METERS < currentDistance) {
          const sameTarget = this.pendingSwitch?.resortId === nearest.id;
          const sinceMs = sameTarget ? this.pendingSwitch.sinceMs : sample.timestampMs;
          if (sample.timestampMs - sinceMs < RESORT_SWITCH_GRACE_MS) {
            this.pendingSwitch = { resortId: nearest.id, sinceMs };
            return finish();
          }
          enterResort(nearest);
        } else {
          this.pendingSwitch = null;
        }
      } else {
        // The point is outside the current resort. One timer covers both a
        // gap between resorts and another resort's area, so alternating
        // samples cannot reset progress toward leaving or switching.
        this.pendingSwitch = null;
        const sinceMs = this.pendingLeaveSinceMs ?? sample.timestampMs;
        if (insideResorts.length > 0) {
          const target = this.pickBestResort(insideResorts, sample);
          if (sample.timestampMs - sinceMs >= RESORT_SWITCH_GRACE_MS) {
            enterResort(target);
          } else {
            this.pendingLeaveSinceMs = sinceMs;
            return finish();
          }
        } else {
          if (sample.timestampMs - sinceMs < RESORT_EXIT_GRACE_MS) {
            this.pendingLeaveSinceMs = sinceMs;
            return finish();
          }
          exitResort();
          return finish();
        }
      }
    } else {
      this.pendingLeaveSinceMs = null;
      this.pendingSwitch = null;
      if (insideResorts.length === 0 || !reliableFix) {
        // Outside all resorts, or only a coarse fix suggests a resort. A
        // coarse fix flags needs_accurate_location so the stream switches to
        // GPS; the next reliable fix chooses the resort.
        return finish();
      }
      enterResort(this.pickBestResort(insideResorts, sample));
    }

    const resort = this.resortById.get(this.currentResortId);
    const resortLifts = this.lifts.filter((lift) => lift.resort_id === resort.id);
    const corridorMoves = this.updateCorridorTracker(resortLifts, sample);
    const corridorMoveFor = (liftId) => corridorMoves.find((item) => item.lift.id === liftId) || null;
    const movementSpeed = this.sampleSpeedMps(sample);
    const isSlowAtBase = movementSpeed !== null && Number.isFinite(movementSpeed) && movementSpeed <= QUEUE_SLOW_SPEED_MPS;

    // The outer queue hold area can cover parts of a nearby lift. If the rider
    // clearly reaches another lift's mapped queue or load zone, release the
    // old line right away so the next blocks can pick the new lift.
    if (this.state === STATES.IN_QUEUE && this.currentLiftId && !this.manual) {
      const activeLift = this.liftById.get(this.currentLiftId);
      if (activeLift) {
        const activeFacts = this.queueCandidate(activeLift, sample);
        const otherLift = resortLifts.find((other) => {
          if (other.id === activeLift.id) return false;
          const facts = this.queueCandidate(other, sample);
          if (facts.inLoad) return true;
          return facts.insideQueue && !activeFacts.insideQueue;
        });
        if (otherLift) {
          events.push({
            type: 'queue_exited_false_positive',
            lift_id: activeLift.id,
            lift_name: activeLift.name,
            resort_id: resort.id,
            elapsed_seconds: this.queueEntryAtMs ? Math.round((sample.timestampMs - this.queueEntryAtMs) / 1000) : 0,
            queue_entry_utc: this.queueEntryUtc,
            reason: 'moved_to_other_lift',
            at: timestampIso,
          });
          this.clearRideTimer();
          transition(STATES.IN_RESORT, { resort_id: resort.id });
        }
      }
    }

    // Active queue timer: load, stay, or false-positive exit.
    if (this.state === STATES.IN_QUEUE && this.currentLiftId) {
      const lift = this.liftById.get(this.currentLiftId);
      if (!lift) {
        this.clearRideTimer();
        transition(STATES.IN_RESORT, { resort_id: resort.id });
      } else {
        const queueFacts = this.queueCandidate(lift, sample);
        const inLoad = queueFacts.inLoad;
        const corridorMove = corridorMoveFor(lift.id);
        const loadByCorridor = !inLoad && Boolean(corridorMove && corridorMove.along >= CORRIDOR_MIN_ALONG_METERS);
        // If the entry sample sat on the centerline, use the first clear
        // left/right sample while the rider is still in the queue. Once set,
        // keep the side so a winding corral does not flip it mid-line.
        if (this.queueSide === null && lift.queue_mode === 'dual'
          && (queueFacts.insideQueue || inLoad || queueFacts.edgeDistance <= QUEUE_HOLD_PROXIMITY_METERS)) {
          const detectedSide = liftQueueSide(sample, lift);
          if (detectedSide) this.queueSide = detectedSide;
        }

        if (inLoad || loadByCorridor) {
          const altitudeDelta = sample.altitude !== null && this.queueEntryAltitude !== null
            ? sample.altitude - this.queueEntryAltitude
            : null;
          const lastAltitudeDelta = sample.altitude !== null && this.lastSample?.altitude !== null && this.lastSample?.altitude !== undefined
            ? sample.altitude - this.lastSample.altitude
            : null;
          const altitudeGain = Math.max(altitudeDelta ?? -Infinity, lastAltitudeDelta ?? -Infinity);
          const topPoint = geometryCentroid(lift.top_unload_geofence);
          const vectorSpeed = uphillVectorSpeed(this.lastSample, sample, topPoint);
          const confirmed = loadByCorridor || altitudeGain >= UPHILL_ALTITUDE_GAIN_METERS || vectorSpeed > UPHILL_SPEED_MPS;

          if (confirmed) {
            // When the small load zone was missed, estimate when the rider
            // left the base from the uphill corridor speed instead of counting
            // the first 25 m of the chair ride as line time.
            let loadAtMs = sample.timestampMs;
            if (loadByCorridor && !inLoad && corridorMove && corridorMove.speed > 0) {
              const corridorSpeed = Math.max(corridorMove.speed, CORRIDOR_MIN_SPEED_MPS);
              const travelMs = Math.max(0, Math.round((corridorMove.along / corridorSpeed) * 1000));
              loadAtMs = sample.timestampMs - travelMs;
              if (this.queueEntryAtMs !== null) loadAtMs = Math.max(loadAtMs, this.queueEntryAtMs);
            }
            const loadUtcValue = iso(loadAtMs);
            const waitSeconds = this.queueEntryAtMs !== null ? Math.round((loadAtMs - this.queueEntryAtMs) / 1000) : null;
            const waitOutlier = waitSeconds !== null && (waitSeconds < MIN_WAIT_SECONDS || waitSeconds > MAX_WAIT_SECONDS);
            if (waitOutlier && this.manual) {
              // A rider-placed queue timer keeps the ride even when the load
              // came too fast or too late for an automatic wait observation.
              this.loadAtMs = loadAtMs;
              this.loadUtc = loadUtcValue;
              this.lastWaitSeconds = null;
              this.rideStartAltitude = sample.altitude ?? this.queueEntryAltitude ?? null;
              this.ridePeakAltitude = this.rideStartAltitude;
              this.pendingLeaveSinceMs = null;
              this.pendingSwitch = null;
              transition(STATES.RIDING_LIFT, { lift_id: lift.id });
              events.push({
                type: 'ride_started', lift_id: lift.id, lift_name: lift.name, resort_id: resort.id,
                resort_name: resort.name, queue_entry_utc: this.queueEntryUtc, load_utc: this.loadUtc,
                wait_seconds: null, queue_side: this.queueSide, load_altitude: this.rideStartAltitude,
                elevation_gain_m: 0, manual: true, detected: inLoad ? 'load' : 'corridor', at: timestampIso,
              });
              this.queueSide = null;
              return finish();
            }
            if (waitSeconds !== null && waitSeconds < MIN_WAIT_SECONDS) {
              // Too short for a public wait report, but still a real walk-on
              // ride. Log it with zero wait instead of dropping the ride.
              events.push({
                type: 'outlier_rejected',
                reason: 'below_15s',
                lift_id: lift.id,
                lift_name: lift.name,
                wait_seconds: waitSeconds,
                at: timestampIso,
              });
              this.loadAtMs = loadAtMs;
              this.loadUtc = loadUtcValue;
              this.lastWaitSeconds = 0;
              this.rideStartAltitude = sample.altitude ?? this.queueEntryAltitude ?? null;
              this.ridePeakAltitude = this.rideStartAltitude;
              this.pendingLeaveSinceMs = null;
              this.pendingSwitch = null;
              transition(STATES.RIDING_LIFT, { lift_id: lift.id });
              events.push({
                type: 'ride_started', lift_id: lift.id, lift_name: lift.name, resort_id: resort.id,
                resort_name: resort.name, queue_entry_utc: this.queueEntryUtc, load_utc: this.loadUtc,
                wait_seconds: 0, queue_side: this.queueSide, load_altitude: this.rideStartAltitude,
                elevation_gain_m: 0, manual: this.manual, detected: inLoad ? 'load' : 'corridor', at: timestampIso,
              });
              this.queueSide = null;
              return finish();
            }
            if (waitSeconds !== null && waitSeconds > MAX_WAIT_SECONDS) {
              events.push({
                type: 'outlier_rejected',
                reason: 'above_7200s',
                lift_id: lift.id,
                lift_name: lift.name,
                wait_seconds: waitSeconds,
                at: timestampIso,
              });
              this.clearRideTimer();
              transition(STATES.IN_RESORT, { resort_id: resort.id });
              return finish();
            }

            this.loadAtMs = loadAtMs;
            this.loadUtc = loadUtcValue;
            this.lastWaitSeconds = waitSeconds;
            this.rideStartAltitude = sample.altitude ?? this.queueEntryAltitude ?? null;
            this.ridePeakAltitude = this.rideStartAltitude;
            const observedSide = this.queueSide;
            this.pendingLeaveSinceMs = null;
            this.pendingSwitch = null;
            transition(STATES.RIDING_LIFT, { lift_id: lift.id });
            events.push({
              type: 'wait_observation',
              lift_id: lift.id,
              lift_name: lift.name,
              resort_id: resort.id,
              queue_side: observedSide,
              wait_seconds: waitSeconds,
              queue_entry_utc: this.queueEntryUtc,
              load_utc: this.loadUtc,
              load_altitude: this.rideStartAltitude,
              elevation_gain_m: 0,
              manual: this.manual,
              at: timestampIso,
            });
            this.queueSide = null;
            return finish();
          }
          // In load zone but no uphill confirmation yet: keep timer, wait for next sample.
          return finish();
        }

        // Hold the line timer near the bottom of this lift. Staying in the
        // mapped corral always counts. Just outside it, a slow rider close to
        // the base still counts so a long line does not shorten the wait.
        // Altitude checks that the rider has not risen toward the top.
        const anchorAltitude = this.queueLowAltitude ?? this.queueEntryAltitude;
        const nearBottomAltitude = sample.altitude === null || anchorAltitude === null
          || sample.altitude - anchorAltitude <= QUEUE_BOTTOM_ALTITUDE_MARGIN_METERS;
        const slowNearBase = !queueFacts.inLoad
          && queueFacts.edgeDistance <= QUEUE_HOLD_PROXIMITY_METERS
          && isSlowAtBase;
        if (nearBottomAltitude && sample.altitude !== null && (queueFacts.insideQueue || slowNearBase)) {
          this.queueLowAltitude = anchorAltitude === null ? sample.altitude : Math.min(anchorAltitude, sample.altitude);
        }
        const stillAtQueue = nearBottomAltitude && (queueFacts.insideQueue || slowNearBase);
        if (stillAtQueue || inLoad) {
          this.lastInQueueAtMs = sample.timestampMs;
          return finish();
        }
        // A rider-placed queue timer stays until loading or until the rider
        // says they are not at this lift. It does not drop on GPS drift.
        if (this.manual) return finish();
        // Keep the timer through brief GPS jumps outside the queue area, but
        // discard it after a real walk away from the lift.
        const lastSeenInQueueMs = this.lastInQueueAtMs ?? this.queueEntryAtMs ?? sample.timestampMs;
        if (sample.timestampMs - lastSeenInQueueMs < QUEUE_EXIT_GRACE_MS) return finish();

        // Left the queue area without entering the chair-load zone: discard timer.
        this.queueSide = null;
        events.push({
          type: 'queue_exited_false_positive',
          lift_id: lift.id,
          lift_name: lift.name,
          resort_id: resort.id,
          elapsed_seconds: this.queueEntryAtMs ? Math.round((sample.timestampMs - this.queueEntryAtMs) / 1000) : 0,
          queue_entry_utc: this.queueEntryUtc,
          reason: 'left_queue_without_uphill_load',
          at: timestampIso,
        });
        this.clearRideTimer();
        transition(STATES.IN_RESORT, { resort_id: resort.id });
        // Fall through: the point could be inside another open lift's queue.
      }
    }

    // Detect a ride even when the small load geofence was missed: either the
    // rider is moving uphill along a lift line, or the rider is in the chair
    // load zone with a clear uphill step.
    if (this.state !== STATES.IN_QUEUE && this.state !== STATES.RIDING_LIFT) {
      const corridorRide = corridorMoves
        .filter((item) => item.along >= CORRIDOR_MIN_ALONG_METERS && item.along <= item.length - 10)
        .sort((a, b) => b.speed - a.speed)[0];
      if (corridorRide) {
        const lift = corridorRide.lift;
        const rideStartMs = sample.timestampMs - Math.round((corridorRide.along / Math.max(corridorRide.speed || 0, 1)) * 1000);
        this.currentLiftId = lift.id;
        this.loadAtMs = rideStartMs;
        this.loadUtc = iso(rideStartMs);
        this.lastWaitSeconds = null;
        this.rideStartAltitude = corridorRide.startAltitude ?? sample.altitude ?? null;
        this.ridePeakAltitude = sample.altitude ?? this.rideStartAltitude;
        this.pendingLeaveSinceMs = null;
        this.pendingSwitch = null;
        this.manual = false;
        transition(STATES.RIDING_LIFT, { lift_id: lift.id });
        events.push({
          type: 'ride_started', lift_id: lift.id, lift_name: lift.name, resort_id: resort.id,
          resort_name: resort.name, queue_entry_utc: null, load_utc: this.loadUtc,
          wait_seconds: null, queue_side: null, load_altitude: this.rideStartAltitude,
          elevation_gain_m: this.currentRideGainMeters(), manual: false, detected: 'corridor', at: timestampIso,
        });
        return finish();
      }

      for (const lift of resortLifts) {
        if (!pointInPolygon(sample.lng, sample.lat, lift.chair_load_geofence)) continue;
        const lastAltitudeDelta = sample.altitude !== null && this.lastSample?.altitude !== null && this.lastSample?.altitude !== undefined
          ? sample.altitude - this.lastSample.altitude
          : null;
        const topPoint = geometryCentroid(lift.top_unload_geofence);
        const vectorSpeed = uphillVectorSpeed(this.lastSample, sample, topPoint);
        const dt = this.lastSample ? (sample.timestampMs - this.lastSample.timestampMs) / 1000 : Infinity;
        const moved = this.lastSample ? distanceMeters(this.lastSample, sample) : Infinity;
        const confirmed = (lastAltitudeDelta ?? -Infinity) >= UPHILL_ALTITUDE_GAIN_METERS
          || (vectorSpeed >= DIRECT_LOAD_MIN_SPEED_MPS && dt > 0 && dt <= 60 && moved <= 100);
        if (!confirmed) continue;
        this.currentLiftId = lift.id;
        this.loadAtMs = sample.timestampMs;
        this.loadUtc = timestampIso;
        this.lastWaitSeconds = null;
        this.rideStartAltitude = sample.altitude;
        this.ridePeakAltitude = sample.altitude;
        this.pendingLeaveSinceMs = null;
        this.pendingSwitch = null;
        this.manual = false;
        transition(STATES.RIDING_LIFT, { lift_id: lift.id });
        events.push({
          type: 'ride_started', lift_id: lift.id, lift_name: lift.name, resort_id: resort.id,
          resort_name: resort.name, queue_entry_utc: null, load_utc: this.loadUtc,
          wait_seconds: null, queue_side: null, load_altitude: sample.altitude,
          elevation_gain_m: 0, manual: false, detected: 'load', at: timestampIso,
        });
        return finish();
      }
    }

    // Entering a lift's queue area starts a timer. Inside the mapped corral
    // always counts. A slow fix just outside it near the bottom also counts,
    // because busy lines stretch beyond the drawn polygon. Lifts marked
    // closed or on hold still count: the rider's position is stronger evidence.
    if (this.state !== STATES.IN_QUEUE) {
      const queueCandidate = this.nearestQueueLift(resortLifts, sample, { speedMps: movementSpeed });
      if (queueCandidate) {
        const queueLift = queueCandidate.lift;
        let entryAtMs = sample.timestampMs;
        if (this.pendingQueue && this.pendingQueue.liftId === queueLift.id
          && this.pendingQueue.sinceMs <= sample.timestampMs
          && sample.timestampMs - this.pendingQueue.sinceMs <= 30_000) {
          entryAtMs = this.pendingQueue.sinceMs;
        }
        this.pendingQueue = null;
        this.currentLiftId = queueLift.id;
        this.queueEntryAtMs = entryAtMs;
        this.queueEntryUtc = iso(entryAtMs);
        this.queueEntryAltitude = sample.altitude;
        this.queueLowAltitude = sample.altitude;
        this.lastInQueueAtMs = sample.timestampMs;
        this.queueSide = queueLift.queue_mode === 'dual' ? liftQueueSide(sample, queueLift) : null;
        this.loadAtMs = null;
        this.loadUtc = null;
        this.manual = false;
        transition(STATES.IN_QUEUE, { lift_id: queueLift.id });
        events.push({
          type: 'queue_entered',
          lift_id: queueLift.id,
          lift_name: queueLift.name,
          resort_id: resort.id,
          queue_side: this.queueSide,
          queue_entry_utc: this.queueEntryUtc,
          detected: queueCandidate.insideQueue ? 'queue_zone' : 'slow_near_base',
          speed_mps: movementSpeed === null ? null : Number(movementSpeed.toFixed(2)),
          at: timestampIso,
        });
      } else if (movementSpeed === null) {
        // The first fix can lack speed. Remember a slow-looking bottom fix and
        // start the timer from that timestamp when the next fix confirms it.
        const pendingCandidate = this.nearestQueueLift(resortLifts, sample, { speedMps: 0 });
        if (pendingCandidate && !pendingCandidate.insideQueue) {
          if (!this.pendingQueue || this.pendingQueue.liftId !== pendingCandidate.lift.id
            || sample.timestampMs - this.pendingQueue.sinceMs > 30_000) {
            this.pendingQueue = { liftId: pendingCandidate.lift.id, sinceMs: sample.timestampMs };
          }
        } else {
          this.pendingQueue = null;
        }
      } else {
        this.pendingQueue = null;
      }
    }

    return finish();
  }
}

export function eventSummary(events = []) {
  return events.map((event) => {
    switch (event.type) {
      case 'state_transition': return `${event.from} → ${event.to}`;
      case 'session_started': return `Session started at ${event.resort_name}`;
      case 'queue_entered': return `Queue timer started at ${event.lift_name}`;
      case 'ride_started': return `Ride started at ${event.lift_name}`;
      case 'ride_cancelled': return `Ride cleared at ${event.lift_name}`;
      case 'ride_ended': return `Ride ended at ${event.lift_name || 'lift'}`;
      case 'queue_exited_false_positive': return `False positive discarded (${event.elapsed_seconds}s at ${event.lift_name})`;
      case 'outlier_rejected': return `Outlier rejected: ${event.wait_seconds}s (${event.reason})`;
      case 'wait_observation': return `Wait observed: ${event.wait_seconds}s (${Math.round(event.wait_seconds / 6) / 10} min) at ${event.lift_name}`;
      case 'top_unloaded': return `Top unload reached at ${event.lift_name}`;
      case 'downhill_started': return `Downhill started · ${event.velocity_mps} m/s`;
      case 'resort_exited': return 'Left resort perimeter';
      default: return event.type;
    }
  });
}
