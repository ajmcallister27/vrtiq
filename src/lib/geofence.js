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
    this.queueSide = null;
    this.loadAtMs = null;
    this.loadUtc = null;
    this.lastWaitSeconds = null;
    this.lastSample = null;
    this.pendingOutsideSinceMs = null;
    this.pendingSwitch = null;
    this.needsAccurateLocation = false;
  }

  clearRideTimer() {
    this.currentLiftId = null;
    this.queueEntryAtMs = null;
    this.queueEntryUtc = null;
    this.queueEntryAltitude = null;
    this.queueSide = null;
    this.loadAtMs = null;
    this.loadUtc = null;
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
    };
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

  /** Pick the open lift whose queue zone is nearest when queue zones overlap. */
  nearestQueueLift(resortLifts, sample) {
    let best = null;
    let bestDistance = Infinity;
    const point = { lat: sample.lat, lng: sample.lng };
    for (const lift of resortLifts) {
      if (lift.status !== 'open' || !pointInPolygon(sample.lng, sample.lat, lift.queue_entry_geofence)) continue;
      const center = geometryCentroid(lift.queue_entry_geofence);
      const distance = center ? distanceMeters(point, center) : 0;
      if (!best || distance < bestDistance) {
        best = lift;
        bestDistance = distance;
      }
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

    // RIDING_LIFT only watches for the current lift's top terminal.
    if (this.state === STATES.RIDING_LIFT && this.currentLiftId) {
      const lift = this.liftById.get(this.currentLiftId);
      const atTop = lift && pointInPolygon(sample.lng, sample.lat, lift.top_unload_geofence);
      if (!atTop) return finish();

      const waitSeconds = this.lastWaitSeconds;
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
      this.pendingOutsideSinceMs = null;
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
      this.pendingOutsideSinceMs = null;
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
        this.pendingOutsideSinceMs = null;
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
      } else if (insideResorts.length > 0) {
        // The point is inside another resort's area. Switch only after
        // reliable fixes stay there for the full grace period.
        const target = this.pickBestResort(insideResorts, sample);
        const sameTarget = this.pendingSwitch?.resortId === target.id;
        const sinceMs = sameTarget ? this.pendingSwitch.sinceMs : sample.timestampMs;
        this.pendingOutsideSinceMs = null;
        if (sample.timestampMs - sinceMs < RESORT_SWITCH_GRACE_MS) {
          this.pendingSwitch = { resortId: target.id, sinceMs };
          return finish();
        }
        enterResort(target);
      } else {
        // The point is outside every resort. Keep the session during the
        // grace period so one bad fix does not turn the estimate off.
        const sinceMs = this.pendingOutsideSinceMs ?? sample.timestampMs;
        this.pendingSwitch = null;
        if (sample.timestampMs - sinceMs < RESORT_EXIT_GRACE_MS) {
          this.pendingOutsideSinceMs = sinceMs;
          return finish();
        }
        exitResort();
        return finish();
      }
    } else {
      this.pendingOutsideSinceMs = null;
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

    // Active queue timer: load, stay, or false-positive exit.
    if (this.state === STATES.IN_QUEUE && this.currentLiftId) {
      const lift = this.liftById.get(this.currentLiftId);
      if (!lift) {
        this.clearRideTimer();
        transition(STATES.IN_RESORT, { resort_id: resort.id });
      } else {
        const inLoad = pointInPolygon(sample.lng, sample.lat, lift.chair_load_geofence);
        const inQueue = pointInPolygon(sample.lng, sample.lat, lift.queue_entry_geofence);
        // If the entry sample sat on the centerline, use the first clear
        // left/right sample while the rider is still in the queue. Once set,
        // keep the side so a winding corral does not flip it mid-line.
        if (this.queueSide === null && lift.queue_mode === 'dual' && (inQueue || inLoad)) {
          const detectedSide = liftQueueSide(sample, lift);
          if (detectedSide) this.queueSide = detectedSide;
        }

        if (inLoad) {
          const altitudeDelta = sample.altitude !== null && this.queueEntryAltitude !== null
            ? sample.altitude - this.queueEntryAltitude
            : null;
          const lastAltitudeDelta = sample.altitude !== null && this.lastSample?.altitude !== null && this.lastSample?.altitude !== undefined
            ? sample.altitude - this.lastSample.altitude
            : null;
          const altitudeGain = Math.max(altitudeDelta ?? -Infinity, lastAltitudeDelta ?? -Infinity);
          const topPoint = geometryCentroid(lift.top_unload_geofence);
          const vectorSpeed = uphillVectorSpeed(this.lastSample, sample, topPoint);
          const confirmed = altitudeGain >= UPHILL_ALTITUDE_GAIN_METERS || vectorSpeed > UPHILL_SPEED_MPS;

          if (confirmed) {
            const waitSeconds = Math.round((sample.timestampMs - this.queueEntryAtMs) / 1000);
            if (waitSeconds < MIN_WAIT_SECONDS) {
              events.push({
                type: 'outlier_rejected',
                reason: 'below_15s',
                lift_id: lift.id,
                lift_name: lift.name,
                wait_seconds: waitSeconds,
                at: timestampIso,
              });
              this.clearRideTimer();
              transition(STATES.IN_RESORT, { resort_id: resort.id });
              return finish();
            }
            if (waitSeconds > MAX_WAIT_SECONDS) {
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

            this.loadAtMs = sample.timestampMs;
            this.loadUtc = timestampIso;
            this.lastWaitSeconds = waitSeconds;
            const observedSide = this.queueSide;
            this.pendingOutsideSinceMs = null;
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
              at: timestampIso,
            });
            this.queueSide = null;
            return finish();
          }
          // In load zone but no uphill confirmation yet: keep timer, wait for next sample.
          return finish();
        }

        if (inQueue) return finish();

        // Left the queue corral without entering the chair-load zone: discard timer.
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

    // Entering an open lift's queue corral starts a timer. Closed and held
    // lifts are ignored so their empty corrals never start queue timers.
    if (this.state !== STATES.IN_QUEUE) {
      const queueLift = this.nearestQueueLift(resortLifts, sample);
      if (queueLift) {
        this.currentLiftId = queueLift.id;
        this.queueEntryAtMs = sample.timestampMs;
        this.queueEntryUtc = timestampIso;
        this.queueEntryAltitude = sample.altitude;
        this.queueSide = queueLift.queue_mode === 'dual' ? liftQueueSide(sample, queueLift) : null;
        this.loadAtMs = null;
        this.loadUtc = null;
        transition(STATES.IN_QUEUE, { lift_id: queueLift.id });
        events.push({
          type: 'queue_entered',
          lift_id: queueLift.id,
          lift_name: queueLift.name,
          resort_id: resort.id,
          queue_side: this.queueSide,
          queue_entry_utc: timestampIso,
          at: timestampIso,
        });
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
