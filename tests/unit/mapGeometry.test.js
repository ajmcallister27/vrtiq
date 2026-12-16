import { describe, expect, it } from 'vitest';
import {
  fitViewToPoints,
  hasMinimumVertices,
  midpoint,
  polygonVertices,
  project,
  unproject,
  verticesToPolygon,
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
});
