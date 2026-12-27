// Verified resort perimeters and lift start/stop geofences for The Summit at
// Snoqualmie. Start and stop points were matched to the lift terminals and
// cleared lift lines in Google Maps satellite imagery (December 2026).
// Coordinates use GeoJSON [longitude, latitude] order.

import { slugify } from './util.js';
import { normalizeLiftName } from './liftRuns.js';

const METERS_PER_DEG_LAT = 111320;
const REFERENCE_LAT = 47.42;
const METERS_PER_DEG_LON = METERS_PER_DEG_LAT * Math.cos((REFERENCE_LAT * Math.PI) / 180);

function polygon(latLngPoints) {
  const ring = latLngPoints.map(([lat, lng]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first]);
  return { type: 'Polygon', coordinates: [ring] };
}

export const RESORT_PERIMETERS = Object.freeze({
  alpental: polygon([
    [47.4325, -121.4545], [47.4320, -121.4370], [47.4328, -121.4252], [47.4370, -121.4238],
    [47.4450, -121.4238], [47.4478, -121.4270], [47.4492, -121.4350], [47.4496, -121.4500],
    [47.4465, -121.4565], [47.4390, -121.4570],
  ]),
  'snoqualmie-west': polygon([
    [47.4138, -121.4240], [47.4136, -121.4170], [47.4146, -121.4137], [47.4180, -121.4132],
    [47.4235, -121.4136], [47.4262, -121.4152], [47.4265, -121.4205], [47.4255, -121.4255],
    [47.4230, -121.4280], [47.4190, -121.4283], [47.4160, -121.4268],
  ]),
  'snoqualmie-central': polygon([
    [47.3970, -121.4250], [47.3952, -121.4225], [47.3950, -121.4165], [47.3965, -121.4110],
    [47.3990, -121.4055], [47.4045, -121.4050], [47.4095, -121.4062], [47.4125, -121.4095],
    [47.4130, -121.4140], [47.4125, -121.4190], [47.4115, -121.4228], [47.4090, -121.4248],
    [47.4040, -121.4258], [47.4005, -121.4262],
  ]),
});

// Lift bottom (chair load) and top (unload) points.
export const LIFT_ANCHORS = Object.freeze({
  'alpental-magic': {
    resort_id: 'alpental', name: 'Alpental Magic', lift_type: 'magic_carpet', queue_mode: 'single',
    bottom: { lat: 47.446096, lng: -121.428914 }, top: { lat: 47.446099, lng: -121.429649 },
  },
  'armstrong-express': {
    resort_id: 'alpental', name: 'Armstrong Express', lift_type: 'high_speed_quad', queue_mode: 'single',
    bottom: { lat: 47.444876, lng: -121.426365 }, top: { lat: 47.435604, lng: -121.434324 },
  },
  'chair-2': {
    resort_id: 'alpental', name: 'Chair 2 (Edelweiss)', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.434070, lng: -121.434767 }, top: { lat: 47.438831, lng: -121.442772 },
  },
  international: {
    resort_id: 'alpental', name: 'International', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.443213, lng: -121.432339 }, top: { lat: 47.442418, lng: -121.445263 },
  },
  sessel: {
    resort_id: 'alpental', name: 'Sessel', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.445058, lng: -121.427166 }, top: { lat: 47.442608, lng: -121.433483 },
  },
  'st-bernard': {
    resort_id: 'alpental', name: 'St. Bernard', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.445789, lng: -121.427791 }, top: { lat: 47.444666, lng: -121.430568 },
  },

  'dodge-ridge': {
    resort_id: 'snoqualmie-west', name: 'Dodge Ridge', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.423503, lng: -121.416867 }, top: { lat: 47.420461, lng: -121.426097 },
  },
  julies: {
    resort_id: 'snoqualmie-west', name: "Julie's", lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.425250, lng: -121.417532 }, top: { lat: 47.423938, lng: -121.423070 },
  },
  'little-thunder': {
    resort_id: 'snoqualmie-west', name: 'Little Thunder', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.422523, lng: -121.416234 }, top: { lat: 47.419267, lng: -121.420168 },
  },
  'pacific-crest': {
    resort_id: 'snoqualmie-west', name: 'Pacific Crest', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.424227, lng: -121.416728 }, top: { lat: 47.421501, lng: -121.426821 },
  },
  'west-lower-carpet': {
    resort_id: 'snoqualmie-west', name: 'West Lower Carpet', lift_type: 'magic_carpet', queue_mode: 'single',
    bottom: { lat: 47.425030, lng: -121.417057 }, top: { lat: 47.424752, lng: -121.417558 },
  },
  'west-middle-carpet': {
    resort_id: 'snoqualmie-west', name: 'West Middle Carpet', lift_type: 'magic_carpet', queue_mode: 'single',
    bottom: { lat: 47.424521, lng: -121.417035 }, top: { lat: 47.424223, lng: -121.417716 },
  },
  'west-upper-carpet': {
    resort_id: 'snoqualmie-west', name: 'West Upper Carpet', lift_type: 'magic_carpet', queue_mode: 'single',
    bottom: { lat: 47.422990, lng: -121.416427 }, top: { lat: 47.422703, lng: -121.417132 },
  },
  wildside: {
    resort_id: 'snoqualmie-west', name: 'Wildside', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.419078, lng: -121.416962 }, top: { lat: 47.415763, lng: -121.423609 },
  },

  'central-carpet': {
    resort_id: 'snoqualmie-central', name: 'Central Carpet', lift_type: 'magic_carpet', queue_mode: 'single',
    bottom: { lat: 47.408492, lng: -121.412519 }, top: { lat: 47.409529, lng: -121.413271 },
  },
  'central-express': {
    resort_id: 'snoqualmie-central', name: 'Central Express', lift_type: 'high_speed_quad', queue_mode: 'dual',
    bottom: { lat: 47.407778, lng: -121.412316 }, top: { lat: 47.401859, lng: -121.424760 },
  },
  'easy-street-chair': {
    resort_id: 'snoqualmie-central', name: 'Easy Street Chair', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.402656, lng: -121.410775 }, top: { lat: 47.401700, lng: -121.417878 },
  },
  'gallery-chair': {
    resort_id: 'snoqualmie-central', name: 'Gallery Chair', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.409911, lng: -121.413948 }, top: { lat: 47.410763, lng: -121.419762 },
  },
  'holiday-chair': {
    resort_id: 'snoqualmie-central', name: 'Holiday Chair', lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.410708, lng: -121.413185 }, top: { lat: 47.411467, lng: -121.418288 },
  },
  'reggies-chair': {
    resort_id: 'snoqualmie-central', name: "Reggie's Chair", lift_type: 'fixed_grip', queue_mode: 'single',
    bottom: { lat: 47.404604, lng: -121.412264 }, top: { lat: 47.402700, lng: -121.416838 },
  },
  'silver-fir': {
    resort_id: 'snoqualmie-central', name: 'Silver Fir', lift_type: 'high_speed_quad', queue_mode: 'single',
    bottom: { lat: 47.401055, lng: -121.407933 }, top: { lat: 47.399162, lng: -121.423204 },
  },
  'triple-60': {
    resort_id: 'snoqualmie-central', name: 'Triple 60', lift_type: 'fixed_grip', queue_mode: 'dual',
    bottom: { lat: 47.409525, lng: -121.414064 }, top: { lat: 47.410538, lng: -121.422315 },
  },
});

function orientedRectangle(center, unit, halfAlong, halfAcross) {
  const centerX = center.lng * METERS_PER_DEG_LON;
  const centerY = center.lat * METERS_PER_DEG_LAT;
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1], [1, 1]];
  const ring = corners.map(([along, across]) => {
    const x = centerX + unit.x * halfAlong * along - unit.y * halfAcross * across;
    const y = centerY + unit.y * halfAlong * along + unit.x * halfAcross * across;
    return [Number((x / METERS_PER_DEG_LON).toFixed(7)), Number((y / METERS_PER_DEG_LAT).toFixed(7))];
  });
  return { type: 'Polygon', coordinates: [ring] };
}

/** Build the three measured zones around a lift's load and unload points. */
export function buildLiftGeofences(anchor) {
  const dx = (anchor.top.lng - anchor.bottom.lng) * METERS_PER_DEG_LON;
  const dy = (anchor.top.lat - anchor.bottom.lat) * METERS_PER_DEG_LAT;
  const length = Math.hypot(dx, dy);
  const unit = { x: dx / length, y: dy / length };
  const isCarpet = anchor.lift_type === 'magic_carpet';
  const loadAlong = isCarpet ? 4.5 : 12;
  const loadAcross = isCarpet ? 5 : 13;
  const topAlong = isCarpet ? 5 : 13;
  const topAcross = isCarpet ? 5.5 : 15;
  const queueAlong = isCarpet ? 4.5 : 14;
  const queueAcross = isCarpet ? 6 : (anchor.queue_mode === 'dual' ? 22 : 16);
  const overlap = isCarpet ? 1 : 3;
  const queueOffset = loadAlong + queueAlong - overlap;
  const queueCenter = {
    lat: anchor.bottom.lat - (unit.y * queueOffset) / METERS_PER_DEG_LAT,
    lng: anchor.bottom.lng - (unit.x * queueOffset) / METERS_PER_DEG_LON,
  };
  return {
    queue_entry_geofence: orientedRectangle(queueCenter, unit, queueAlong, queueAcross),
    chair_load_geofence: orientedRectangle(anchor.bottom, unit, loadAlong, loadAcross),
    top_unload_geofence: orientedRectangle(anchor.top, unit, topAlong, topAcross),
  };
}

export const LIFT_GEOFENCES = Object.freeze(Object.fromEntries(
  Object.entries(LIFT_ANCHORS).map(([id, anchor]) => [id, Object.freeze(buildLiftGeofences(anchor))])
));

// Names used by seeded data, resort reports, and older lift IDs.
const LIFT_GEOFENCE_ALIASES = Object.freeze({
  'alpental-magic': 'alpental-magic',
  'alpental-magic-carpet': 'alpental-magic',
  'alpental-carpet': 'alpental-magic',
  'armstrong-express': 'armstrong-express',
  'chair-2': 'chair-2',
  edelweiss: 'chair-2',
  'edelweiss-chair': 'chair-2',
  international: 'international',
  internationale: 'international',
  'internationale-chair': 'international',
  sessel: 'sessel',
  'sessel-chair': 'sessel',
  'st-bernard': 'st-bernard',
  'saint-bernard': 'st-bernard',
  'st-bernard-chair': 'st-bernard',
  'dodge-ridge': 'dodge-ridge',
  'dodge-ridge-chair': 'dodge-ridge',
  julies: 'julies',
  'julies-chair': 'julies',
  'little-thunder': 'little-thunder',
  'little-thunder-chair': 'little-thunder',
  'pacific-crest': 'pacific-crest',
  'pacific-crest-chair': 'pacific-crest',
  'west-lower-carpet': 'west-lower-carpet',
  'west-middle-carpet': 'west-middle-carpet',
  'west-upper-carpet': 'west-upper-carpet',
  wildside: 'wildside',
  'wildside-chair': 'wildside',
  'central-carpet': 'central-carpet',
  'central-magic-carpet': 'central-carpet',
  'central-express': 'central-express',
  central: 'central-express',
  'easy-street': 'easy-street-chair',
  'easy-street-chair': 'easy-street-chair',
  gallery: 'gallery-chair',
  'gallery-chair': 'gallery-chair',
  holiday: 'holiday-chair',
  'holiday-chair': 'holiday-chair',
  reggies: 'reggies-chair',
  'reggies-chair': 'reggies-chair',
  'silver-fir': 'silver-fir',
  'silver-fir-express': 'silver-fir',
  'triple-60': 'triple-60',
  'triple-60-chair': 'triple-60',
});

export function resolveLiftGeofenceKey({ id = null, name = null, liftKey = null } = {}) {
  const candidates = [];
  if (id) candidates.push(slugify(id));
  if (liftKey) candidates.push(slugify(liftKey));
  if (name) {
    candidates.push(slugify(name));
    candidates.push(slugify(normalizeLiftName(name)));
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (LIFT_GEOFENCES[candidate]) return candidate;
    const alias = LIFT_GEOFENCE_ALIASES[candidate];
    if (alias && LIFT_GEOFENCES[alias]) return alias;
  }
  return null;
}

/** Return verified zones for a known lift, or null for a different resort. */
export function getLiftGeofences(input = {}) {
  const key = resolveLiftGeofenceKey(input);
  return key ? LIFT_GEOFENCES[key] : null;
}
