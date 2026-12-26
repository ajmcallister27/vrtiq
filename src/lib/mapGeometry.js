// Map projection and polygon helpers for the admin geofence editors.
// Uses Web Mercator (the same projection as OpenStreetMap tiles) and GeoJSON
// [longitude, latitude] positions.

export const TILE_SIZE = 256;
export const MIN_ZOOM = 3;
export const MAX_ZOOM = 18;
export const MAX_LAT = 85.05112878;

const METERS_PER_DEGREE_LAT = 110540;
const METERS_PER_DEGREE_LNG_EQUATOR = 111320;

// Standard geofence box sizes in meters, used when an admin types a center
// coordinate. Lift zones match the starter zones in the seed data. The
// mountain area matches the 1.1 km radius used for auto-created mountains.
export const RESORT_BOX_SIZE_METERS = Object.freeze({ width: 2200, height: 2200 });
export const LIFT_ZONE_BOX_SIZES_METERS = Object.freeze({
  queue_entry_geofence: Object.freeze({ width: 70, height: 55 }),
  chair_load_geofence: Object.freeze({ width: 55, height: 50 }),
  top_unload_geofence: Object.freeze({ width: 150, height: 130 }),
});

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function roundCoord(value) {
  return Number(Number(value).toFixed(6));
}

/** Outer ring of a Polygon/MultiPolygon/Feature, without the closing point. */
export function polygonVertices(geometry) {
  let shape = geometry;
  if (typeof shape === 'string') {
    try { shape = JSON.parse(shape); } catch { return []; }
  }
  if (!shape || typeof shape !== 'object') return [];
  if (shape.type === 'Feature') return polygonVertices(shape.geometry);
  let ring = null;
  if (shape.type === 'Polygon') ring = shape.coordinates?.[0];
  else if (shape.type === 'MultiPolygon') ring = shape.coordinates?.[0]?.[0];
  if (!Array.isArray(ring)) return [];
  const points = ring
    .map((position) => [Number(position?.[0]), Number(position?.[1])])
    .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));
  if (points.length > 1) {
    const first = points[0];
    const last = points[points.length - 1];
    if (first[0] === last[0] && first[1] === last[1]) points.pop();
  }
  return points.map(([lng, lat]) => [roundCoord(lng), roundCoord(lat)]);
}

/** Build a closed GeoJSON Polygon from editable vertices. */
export function verticesToPolygon(vertices) {
  const points = (Array.isArray(vertices) ? vertices : [])
    .map(([lng, lat]) => [roundCoord(lng), roundCoord(lat)])
    .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));
  if (points.length === 0) return null;
  return { type: 'Polygon', coordinates: [[...points, [...points[0]]]] };
}

/** Build a closed GeoJSON box centered on lng, lat with a width and height in meters. */
export function boxPolygonAround(lng, lat, widthMeters, heightMeters) {
  if ([lng, lat, widthMeters, heightMeters].some((value) => value === '' || value === null || value === undefined)) return null;
  const x = Number(lng);
  const y = Number(lat);
  const width = Number(widthMeters);
  const height = Number(heightMeters);
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  if (x < -180 || x > 180 || y < -MAX_LAT || y > MAX_LAT) return null;
  const halfLat = (height / 2) / METERS_PER_DEGREE_LAT;
  const halfLng = (width / 2) / (METERS_PER_DEGREE_LNG_EQUATOR * Math.max(0.1, Math.cos((y * Math.PI) / 180)));
  const south = roundCoord(clamp(y - halfLat, -MAX_LAT, MAX_LAT));
  const north = roundCoord(clamp(y + halfLat, -MAX_LAT, MAX_LAT));
  const west = roundCoord(clamp(x - halfLng, -180, 180));
  const east = roundCoord(clamp(x + halfLng, -180, 180));
  if (south === north || west === east) return null;
  return verticesToPolygon([[west, south], [east, south], [east, north], [west, north]]);
}

/** Project lng/lat to world pixel coordinates at a zoom level. */
export function project(lng, lat, zoom = 0) {
  const scale = TILE_SIZE * (2 ** zoom);
  const x = ((Number(lng) + 180) / 360) * scale;
  const clampedLat = clamp(Number(lat), -MAX_LAT, MAX_LAT);
  const sin = Math.sin((clampedLat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return { x, y };
}

/** Convert world pixel coordinates at a zoom level back to lng/lat. */
export function unproject(x, y, zoom = 0) {
  const scale = TILE_SIZE * (2 ** zoom);
  const lng = (Number(x) / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * Number(y)) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lng, lat: clamp(lat, -MAX_LAT, MAX_LAT) };
}

/**
 * Move the map like a regular map: a drag of dx/dy pixels moves the map
 * content with the pointer, so the view center moves the other way.
 */
export function panViewByPixels(view, dx, dy) {
  const zoom = Number(view?.zoom) || 0;
  const centerPx = project(view.center.lng, view.center.lat, zoom);
  const center = unproject(centerPx.x - (Number(dx) || 0), centerPx.y - (Number(dy) || 0), zoom);
  return {
    ...view,
    center: { lng: clamp(center.lng, -180, 180), lat: center.lat },
  };
}

/** Change zoom and keep the map point under screenX/screenY in the same spot. */
export function zoomViewAt(view, nextZoom, screenX, screenY, width, height) {
  const zoom = clamp(Math.round(Number(nextZoom)), MIN_ZOOM, MAX_ZOOM);
  const currentZoom = Number(view?.zoom) || 0;
  if (zoom === currentZoom) return view;
  const safeWidth = Math.max(1, Number(width) || 1);
  const safeHeight = Math.max(1, Number(height) || 1);
  const centerPx = project(view.center.lng, view.center.lat, currentZoom);
  const originX = centerPx.x - safeWidth / 2;
  const originY = centerPx.y - safeHeight / 2;
  const x = clamp(Number(screenX) || 0, 0, safeWidth);
  const y = clamp(Number(screenY) || 0, 0, safeHeight);
  const anchor = unproject(originX + x, originY + y, currentZoom);
  const anchorPx = project(anchor.lng, anchor.lat, zoom);
  const center = unproject(anchorPx.x - (x - safeWidth / 2), anchorPx.y - (y - safeHeight / 2), zoom);
  return {
    center: { lng: clamp(center.lng, -180, 180), lat: center.lat },
    zoom,
  };
}

export function boundsOfPoints(points) {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const position of points || []) {
    const lng = Number(position?.[0]);
    const lat = Number(position?.[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  if (!Number.isFinite(minLng)) return null;
  return { minLng, maxLng, minLat, maxLat };
}

/**
 * Pick a center and integer zoom so every point fits inside the given pixel
 * viewport with padding.
 */
export function fitViewToPoints(points, width, height, { padding = 34, fallbackZoom = 15 } = {}) {
  const bounds = boundsOfPoints(points);
  const safeWidth = Math.max(160, Number(width) || 640);
  const safeHeight = Math.max(140, Number(height) || 340);
  if (!bounds) {
    return { center: { lng: -121.42, lat: 47.44 }, zoom: fallbackZoom };
  }
  const topLeft = project(bounds.minLng, bounds.maxLat, 0);
  const bottomRight = project(bounds.maxLng, bounds.minLat, 0);
  const centerPx = unproject((topLeft.x + bottomRight.x) / 2, (topLeft.y + bottomRight.y) / 2, 0);
  const spanX = Math.abs(bottomRight.x - topLeft.x);
  const spanY = Math.abs(bottomRight.y - topLeft.y);
  const availableWidth = Math.max(40, safeWidth - padding * 2);
  const availableHeight = Math.max(40, safeHeight - padding * 2);
  let zoom = MAX_ZOOM;
  while (zoom > MIN_ZOOM) {
    const scale = 2 ** zoom;
    if (spanX * scale <= availableWidth && spanY * scale <= availableHeight) break;
    zoom -= 1;
  }
  // A single small polygon should not zoom in so far that the area disappears.
  if (spanX * (2 ** zoom) < 18 && spanY * (2 ** zoom) < 18) {
    const largestSpan = Math.max(spanX, spanY, 1e-6);
    const ideal = Math.floor(Math.log2(Math.max(60, availableWidth * 0.45) / largestSpan));
    zoom = clamp(ideal, MIN_ZOOM, fallbackZoom);
  }
  return { center: centerPx, zoom };
}

export function midpoint(a, b) {
  return [roundCoord((Number(a[0]) + Number(b[0])) / 2), roundCoord((Number(a[1]) + Number(b[1])) / 2)];
}

export function vertexCount(geometry) {
  return polygonVertices(geometry).length;
}

/** Bounding-box center of a geometry, or null when it has no usable points. */
export function polygonCenter(geometry) {
  const bounds = boundsOfPoints(polygonVertices(geometry));
  if (!bounds) return null;
  return {
    lng: roundCoord((bounds.minLng + bounds.maxLng) / 2),
    lat: roundCoord((bounds.minLat + bounds.maxLat) / 2),
  };
}

/** True when a geometry has at least three usable outer vertices. */
export function hasMinimumVertices(geometry) {
  if (!geometry) return false;
  const vertices = polygonVertices(geometry);
  if (vertices.length < 3) return false;
  const unique = new Set(vertices.map(([lng, lat]) => `${lng},${lat}`));
  return unique.size >= 3;
}
