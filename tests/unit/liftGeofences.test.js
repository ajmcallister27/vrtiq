import { describe, expect, it } from 'vitest';
import {
  LIFT_ANCHORS, LIFT_GEOFENCES, RESORT_PERIMETERS, buildLiftGeofences, getLiftGeofences, resolveLiftGeofenceKey,
} from '../../backend/server/lib/liftGeofences.js';
import { geometryContainsGeometry, pointInGeometry, validateGeoJsonPolygon } from '../../backend/server/lib/geo.js';
import { GeofenceEngine, STATES, geometryCentroid, pointInPolygon } from '../../src/lib/geofence.js';

const RESORT_IDS = ['alpental', 'snoqualmie-west', 'snoqualmie-central'];
const ZONE_KEYS = ['queue_entry_geofence', 'chair_load_geofence', 'top_unload_geofence'];
const T0 = Date.UTC(2026, 11, 27, 18, 0, 0);

describe('verified resort perimeters', () => {
  it('defines valid, separate areas for Alpental, West, and Central', () => {
    expect(Object.keys(RESORT_PERIMETERS)).toEqual(RESORT_IDS);
    for (const resortId of RESORT_IDS) {
      const perimeter = RESORT_PERIMETERS[resortId];
      expect(validateGeoJsonPolygon(perimeter, { label: resortId }).type).toBe('Polygon');
      for (const otherId of RESORT_IDS) {
        if (otherId === resortId) continue;
        for (const [lng, lat] of perimeter.coordinates[0]) {
          expect(pointInGeometry(lng, lat, RESORT_PERIMETERS[otherId])).toBe(false);
        }
      }
    }
  });

  it('puts every lift zone inside its own resort and no other resort', () => {
    expect(Object.keys(LIFT_GEOFENCES)).toHaveLength(22);
    for (const [liftId, zones] of Object.entries(LIFT_GEOFENCES)) {
      const anchor = LIFT_ANCHORS[liftId];
      expect(anchor).toBeTruthy();
      for (const key of ZONE_KEYS) {
        const zone = validateGeoJsonPolygon(zones[key], { label: `${liftId} ${key}` });
        expect(geometryContainsGeometry(RESORT_PERIMETERS[anchor.resort_id], zone)).toBe(true);
        for (const otherId of RESORT_IDS) {
          if (otherId === anchor.resort_id) continue;
          expect(geometryContainsGeometry(RESORT_PERIMETERS[otherId], zone)).toBe(false);
        }
      }
      expect(pointInPolygon(anchor.bottom.lng, anchor.bottom.lat, zones.chair_load_geofence)).toBe(true);
      expect(pointInPolygon(anchor.top.lng, anchor.top.lat, zones.top_unload_geofence)).toBe(true);
      expect(pointInPolygon(anchor.top.lng, anchor.top.lat, zones.chair_load_geofence)).toBe(false);
      expect(pointInPolygon(anchor.bottom.lng, anchor.bottom.lat, zones.top_unload_geofence)).toBe(false);
    }
  });

  it('selects the right resort and lift at every queue entrance', () => {
    const resorts = RESORT_IDS.map((id) => ({ id, name: id, perimeter_polygon: RESORT_PERIMETERS[id] }));
    const lifts = Object.entries(LIFT_GEOFENCES).map(([id, zones]) => ({
      id, resort_id: LIFT_ANCHORS[id].resort_id, name: LIFT_ANCHORS[id].name, status: 'open', ...zones,
    }));
    const engine = new GeofenceEngine({ resorts, lifts });
    for (const [liftId, zones] of Object.entries(LIFT_GEOFENCES)) {
      engine.resetAll();
      const entry = geometryCentroid(zones.queue_entry_geofence);
      const result = engine.process({ lng: entry.lng, lat: entry.lat, accuracy: 10, altitude: 900, timestamp: T0 });
      expect(result.snapshot.resort_id).toBe(LIFT_ANCHORS[liftId].resort_id);
      expect(result.snapshot.lift_id).toBe(liftId);
      expect(result.snapshot.state).toBe(STATES.IN_QUEUE);
    }
  });
});

describe('verified lift geofence lookup', () => {
  it('resolves seeded and report names to the verified zones', () => {
    expect(resolveLiftGeofenceKey({ id: 'alpental-magic' })).toBe('alpental-magic');
    expect(resolveLiftGeofenceKey({ name: 'Alpental Magic' })).toBe('alpental-magic');
    expect(resolveLiftGeofenceKey({ name: 'Alpental Carpet' })).toBe('alpental-magic');
    expect(resolveLiftGeofenceKey({ name: 'Edelweiss Chair' })).toBe('chair-2');
    expect(resolveLiftGeofenceKey({ name: 'Saint Bernard' })).toBe('st-bernard');
    expect(resolveLiftGeofenceKey({ name: "Reggie's" })).toBe('reggies-chair');
    expect(resolveLiftGeofenceKey({ name: 'Silver Fir Express' })).toBe('silver-fir');
    expect(resolveLiftGeofenceKey({ name: 'Central Carpet' })).toBe('central-carpet');
    expect(getLiftGeofences({ name: 'Unknown Lift' })).toBeNull();
  });

  it('builds the same zones from anchor points', () => {
    expect(buildLiftGeofences(LIFT_ANCHORS['armstrong-express'])).toEqual(LIFT_GEOFENCES['armstrong-express']);
  });
});
