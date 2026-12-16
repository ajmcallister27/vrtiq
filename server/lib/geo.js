// GeoJSON Polygon/MultiPolygon validation and containment checks shared by the
// admin API. Geometry is planar in [lng, lat] degrees, which is precise enough
// for resort-scale geofences.

const EPSILON = 1e-14;
const MIN_RING_AREA = 1e-16;

function geoError(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function parseInput(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    throw geoError('Invalid JSON value.');
  }
}

function isFinitePosition(position) {
  return Array.isArray(position) && position.length >= 2
    && Number.isFinite(Number(position[0])) && Number.isFinite(Number(position[1]))
    && Math.abs(Number(position[0])) <= 180 && Math.abs(Number(position[1])) <= 85;
}

function samePoint(a, b) {
  return a[0] === b[0] && a[1] === b[1];
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function pointOnSegment(point, a, b) {
  if (Math.abs(cross(a, b, point)) > EPSILON) return false;
  const minX = Math.min(a[0], b[0]) - EPSILON;
  const maxX = Math.max(a[0], b[0]) + EPSILON;
  const minY = Math.min(a[1], b[1]) - EPSILON;
  const maxY = Math.max(a[1], b[1]) + EPSILON;
  return point[0] >= minX && point[0] <= maxX && point[1] >= minY && point[1] <= maxY;
}

function segmentsIntersect(a, b, c, d) {
  const o1 = cross(a, b, c);
  const o2 = cross(a, b, d);
  const o3 = cross(c, d, a);
  const o4 = cross(c, d, b);
  const opposite = (x, y) => (x > EPSILON && y < -EPSILON) || (x < -EPSILON && y > EPSILON);
  if (opposite(o1, o2) && opposite(o3, o4)) return true;
  if (Math.abs(o1) <= EPSILON && pointOnSegment(c, a, b)) return true;
  if (Math.abs(o2) <= EPSILON && pointOnSegment(d, a, b)) return true;
  if (Math.abs(o3) <= EPSILON && pointOnSegment(a, c, d)) return true;
  if (Math.abs(o4) <= EPSILON && pointOnSegment(b, c, d)) return true;
  return false;
}

export function ringArea(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return 0;
  const origin = ring[0];
  let twiceArea = 0;
  for (let index = 1; index < ring.length - 1; index += 1) {
    const b = ring[index];
    const c = ring[index + 1];
    twiceArea += (b[0] - origin[0]) * (c[1] - origin[1]) - (b[1] - origin[1]) * (c[0] - origin[0]);
  }
  return Math.abs(twiceArea) / 2;
}

function ringSelfIntersects(ring) {
  const segmentCount = ring.length - 1;
  for (let i = 0; i < segmentCount; i += 1) {
    for (let j = i + 1; j < segmentCount; j += 1) {
      if (j === i + 1) continue;
      if (i === 0 && j === segmentCount - 1) continue;
      if (segmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

function ringsIntersect(ringA, ringB) {
  for (let i = 0; i < ringA.length - 1; i += 1) {
    for (let j = 0; j < ringB.length - 1; j += 1) {
      if (segmentsIntersect(ringA[i], ringA[i + 1], ringB[j], ringB[j + 1])) return true;
    }
  }
  return false;
}

function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (pointOnSegment([lng, lat], ring[i], ring[j])) return true;
    if (((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function pointInPolygonRings(lng, lat, rings) {
  if (!pointInRing(lng, lat, rings[0])) return false;
  for (let index = 1; index < rings.length; index += 1) {
    if (pointInRing(lng, lat, rings[index])) return false;
  }
  return true;
}

function normalizeRing(ring, label) {
  if (!Array.isArray(ring)) throw geoError('Polygon ring must be an array of [lng, lat] positions.');
  if (ring.length < 3) throw geoError(`A polygon ring needs at least 3 vertices (${label}).`);
  const positions = ring.map((position) => {
    if (!isFinitePosition(position)) {
      throw geoError('Polygon coordinates must be finite [lng, lat] pairs within range.');
    }
    return [Number(position[0]), Number(position[1])];
  });
  const first = positions[0];
  const last = positions[positions.length - 1];
  const normalized = samePoint(first, last) ? positions : [...positions, [...first]];
  if (normalized.length < 4) throw geoError('A polygon ring needs at least 3 distinct vertices.');
  for (let index = 1; index < normalized.length; index += 1) {
    if (samePoint(normalized[index - 1], normalized[index])) {
      throw geoError('Polygon ring must not contain duplicate consecutive vertices.');
    }
  }
  if (ringSelfIntersects(normalized)) {
    throw geoError('Polygon ring must not self-intersect.');
  }
  if (ringArea(normalized) <= MIN_RING_AREA) {
    throw geoError('Polygon ring must enclose a non-zero area.');
  }
  return normalized;
}

function validatePolygonRings(coordinates, label) {
  if (!Array.isArray(coordinates) || coordinates.length === 0) {
    throw geoError(`GeoJSON ${label} must include coordinates.`);
  }
  const rings = coordinates.map((ring, index) => normalizeRing(ring, index === 0 ? 'outer ring' : 'hole ring'));
  const outer = rings[0];
  for (let holeIndex = 1; holeIndex < rings.length; holeIndex += 1) {
    const hole = rings[holeIndex];
    if (ringsIntersect(outer, hole)) throw geoError('Hole rings must not touch or cross the outer ring.');
    if (!pointInRing(hole[0][0], hole[0][1], outer)) throw geoError('Hole rings must lie inside the outer ring.');
    for (let otherIndex = 1; otherIndex < holeIndex; otherIndex += 1) {
      const other = rings[otherIndex];
      if (ringsIntersect(hole, other) || pointInRing(hole[0][0], hole[0][1], other)) {
        throw geoError('Hole rings must not overlap or nest.');
      }
    }
  }
  return rings;
}

/**
 * Validate and normalize a GeoJSON Polygon (or Feature<Polygon>). Rejects
 * zero-area, self-intersecting, and malformed hole rings.
 */
export function validateGeoJsonPolygon(value, { allowMulti = false, label = 'polygon' } = {}) {
  const input = parseInput(value);
  if (!input || typeof input !== 'object') throw geoError(`A valid GeoJSON ${label} is required.`);
  const geometry = input.type === 'Feature' ? input.geometry : input;
  if (!geometry || typeof geometry !== 'object') throw geoError(`Invalid GeoJSON ${label} geometry.`);

  if (geometry.type === 'Polygon') {
    return { type: 'Polygon', coordinates: validatePolygonRings(geometry.coordinates, label) };
  }
  if (allowMulti && geometry.type === 'MultiPolygon') {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
      throw geoError(`GeoJSON ${label} must include coordinates.`);
    }
    const polygons = geometry.coordinates.map((polygonRings) => {
      if (!Array.isArray(polygonRings) || polygonRings.length === 0) throw geoError('Invalid MultiPolygon coordinates.');
      return validatePolygonRings(polygonRings, label);
    });
    for (let i = 0; i < polygons.length; i += 1) {
      for (let j = i + 1; j < polygons.length; j += 1) {
        const a = polygons[i];
        const b = polygons[j];
        if (ringsIntersect(a[0], b[0])
          || pointInPolygonRings(a[0][0][0], a[0][0][1], b)
          || pointInPolygonRings(b[0][0][0], b[0][0][1], a)) {
          throw geoError('MultiPolygon parts must not overlap or touch.');
        }
      }
    }
    return { type: 'MultiPolygon', coordinates: polygons };
  }
  throw geoError(`GeoJSON ${label} must be a Polygon${allowMulti ? ' or MultiPolygon' : ''}.`);
}

/** True when the point lies inside the geometry (holes excluded; boundary counts as inside). */
export function pointInGeometry(lng, lat, geometry) {
  if (!geometry || typeof geometry !== 'object') return false;
  if (geometry.type === 'Feature') return pointInGeometry(lng, lat, geometry.geometry);
  if (geometry.type === 'Polygon') return pointInPolygonRings(lng, lat, geometry.coordinates);
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.some((rings) => pointInPolygonRings(lng, lat, rings));
  return false;
}

function polygonsOf(geometry) {
  if (!geometry || typeof geometry !== 'object') return [];
  if (geometry.type === 'Feature') return polygonsOf(geometry.geometry);
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

/**
 * True when every outer ring of `contained` lies inside `container` without
 * touching or crossing its boundary.
 */
export function geometryContainsGeometry(container, contained) {
  const containerPolygons = polygonsOf(container);
  const containedPolygons = polygonsOf(contained);
  if (containerPolygons.length === 0 || containedPolygons.length === 0) return false;
  for (const rings of containedPolygons) {
    const outer = rings[0];
    if (!Array.isArray(outer) || outer.length < 4) return false;
    for (let index = 0; index < outer.length - 1; index += 1) {
      const from = outer[index];
      const to = outer[index + 1];
      const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      if (!pointInGeometry(from[0], from[1], container) || !pointInGeometry(mid[0], mid[1], container)) return false;
    }
    for (const containerRings of containerPolygons) {
      for (const containerRing of containerRings) {
        if (ringsIntersect(outer, containerRing)) return false;
      }
    }
  }
  return true;
}

export { polygonsOf };
