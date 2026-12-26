import { describe, expect, it } from 'vitest';
import {
  LIFT_ZONE_BOX_SIZES_METERS,
  RESORT_BOX_SIZE_METERS,
  boxPolygonAround,
  fitViewToPoints,
  hasMinimumVertices,
  midpoint,
  panViewByPixels,
  polygonCenter,
  polygonVertices,
  project,
  unproject,
  verticesToPolygon,
  zoomViewAt,
} from '../../src/lib/mapGeometry.js';

const SQUARE = {
  type: 'Polygon',
  coordinates: [[[-121.43, 47.43], [-121.42, 47.43], [-121.42, 47.44], [-121.43, 47.44], [-121.43, 47.43]]],
};

describe('map geometry helpers', () => {
  it('reads outer vertices without the closing point and rebuilds a closed polygon', () => {
    const vertices = polygonVertices(SQUARE);
    expect(vertices).toHaveLength(4);
    expect(vertices[0]).toEqual([-121.43, 47.43]);
    const polygon = verticesToPolygon(vertices);
    expect(polygon.type).toBe('Polygon');
    expect(polygon.coordinates[0]).toHaveLength(5);
    expect(polygon.coordinates[0][0]).toEqual(polygon.coordinates[0][4]);
    expect(hasMinimumVertices(polygon)).toBe(true);
    expect(hasMinimumVertices(verticesToPolygon([[-121.43, 47.43], [-121.42, 47.43]]))).toBe(false);
  });

  it('projects and unprojects Web Mercator coordinates', () => {
    const point = project(-121.42, 47.44, 15);
    const back = unproject(point.x, point.y, 15);
    expect(back.lng).toBeCloseTo(-121.42, 6);
    expect(back.lat).toBeCloseTo(47.44, 6);
    expect(midpoint([-121.43, 47.43], [-121.42, 47.44])).toEqual([-121.425, 47.435]);
  });

  it('fits a view that centers the area and zooms in for smaller shapes', () => {
    const small = fitViewToPoints(polygonVertices(SQUARE), 800, 400);
    expect(small.center.lng).toBeCloseTo(-121.425, 4);
    expect(small.center.lat).toBeCloseTo(47.435, 3);
    expect(small.zoom).toBeGreaterThanOrEqual(14);

    const tiny = {
      type: 'Polygon',
      coordinates: [[[-121.425, 47.435], [-121.4249, 47.435], [-121.4249, 47.4351], [-121.425, 47.4351], [-121.425, 47.435]]],
    };
    const close = fitViewToPoints(polygonVertices(tiny), 800, 400);
    expect(close.zoom).toBeGreaterThan(small.zoom);
  });

  it('builds a closed box of a set meter size around a typed coordinate', () => {
    const box = boxPolygonAround(-121.426, 47.4417, 55, 50);
    const vertices = polygonVertices(box);
    expect(vertices).toHaveLength(4);
    expect(box.coordinates[0]).toHaveLength(5);
    expect(hasMinimumVertices(box)).toBe(true);

    const center = polygonCenter(box);
    expect(center.lng).toBeCloseTo(-121.426, 5);
    expect(center.lat).toBeCloseTo(47.4417, 5);

    const lats = vertices.map(([, lat]) => lat);
    const lngs = vertices.map(([lng]) => lng);
    const heightMeters = (Math.max(...lats) - Math.min(...lats)) * 110540;
    const widthMeters = (Math.max(...lngs) - Math.min(...lngs)) * 111320 * Math.cos((47.4417 * Math.PI) / 180);
    expect(heightMeters).toBeCloseTo(50, 0);
    expect(widthMeters).toBeCloseTo(55, 0);
  });

  it('uses standard lift-zone and mountain-area box sizes', () => {
    expect(RESORT_BOX_SIZE_METERS).toEqual({ width: 2200, height: 2200 });
    expect(LIFT_ZONE_BOX_SIZES_METERS.queue_entry_geofence).toEqual({ width: 70, height: 55 });
    expect(LIFT_ZONE_BOX_SIZES_METERS.chair_load_geofence).toEqual({ width: 55, height: 50 });
    expect(LIFT_ZONE_BOX_SIZES_METERS.top_unload_geofence).toEqual({ width: 150, height: 130 });
    const box = boxPolygonAround(-121.426, 47.4417, RESORT_BOX_SIZE_METERS.width, RESORT_BOX_SIZE_METERS.height);
    const lats = polygonVertices(box).map(([, lat]) => lat);
    expect((Math.max(...lats) - Math.min(...lats)) * 110540).toBeCloseTo(2200, -1);
  });

  it('pans the map with the pointer drag, like a regular map', () => {
    const view = { center: { lng: -121.42, lat: 47.44 }, zoom: 15 };
    const before = project(view.center.lng, view.center.lat, view.zoom);
    const moved = panViewByPixels(view, 120, 60);
    const after = project(moved.center.lng, moved.center.lat, moved.zoom);
    // A drag right and down moves the map content with the pointer, so the
    // view center moves left and up in world pixels.
    expect(before.x - after.x).toBeCloseTo(120, 3);
    expect(before.y - after.y).toBeCloseTo(60, 3);
    expect(moved.center.lng).toBeLessThan(view.center.lng);
    expect(moved.center.lat).toBeGreaterThan(view.center.lat);
    expect(moved.zoom).toBe(view.zoom);
  });

  it('zooms around the pointer position and keeps the limits', () => {
    const width = 800;
    const height = 400;
    const view = { center: { lng: -121.42, lat: 47.44 }, zoom: 14 };
    const screenPoint = { x: 650, y: 120 };
    const geoAt = (state, x, y) => {
      const center = project(state.center.lng, state.center.lat, state.zoom);
      return unproject(center.x - width / 2 + x, center.y - height / 2 + y, state.zoom);
    };
    const before = geoAt(view, screenPoint.x, screenPoint.y);
    const zoomed = zoomViewAt(view, 16, screenPoint.x, screenPoint.y, width, height);
    expect(zoomed.zoom).toBe(16);
    const after = geoAt(zoomed, screenPoint.x, screenPoint.y);
    expect(after.lng).toBeCloseTo(before.lng, 6);
    expect(after.lat).toBeCloseTo(before.lat, 6);
    expect(zoomViewAt(view, 99, screenPoint.x, screenPoint.y, width, height).zoom).toBe(18);
    expect(zoomViewAt(view, 1, screenPoint.x, screenPoint.y, width, height).zoom).toBe(3);
    expect(zoomViewAt(view, 14, screenPoint.x, screenPoint.y, width, height)).toBe(view);
  });

  it('rejects coordinates or sizes that cannot make a box', () => {
    expect(boxPolygonAround('', 47.44, 55, 50)).toBeNull();
    expect(boxPolygonAround(-121.42, 47.44, 0, 50)).toBeNull();
    expect(boxPolygonAround(-121.42, 47.44, 55, -1)).toBeNull();
    expect(boxPolygonAround(181, 47.44, 55, 50)).toBeNull();
    expect(boxPolygonAround(-121.42, 90, 55, 50)).toBeNull();
    expect(polygonCenter(null)).toBeNull();
  });
});
