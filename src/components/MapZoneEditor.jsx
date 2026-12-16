import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Polygon, Polyline, Marker, CircleMarker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { CheckCircle2, Eraser, MapPin, PencilRuler, Undo2, XCircle } from 'lucide-react';
import { pointInPolygon } from '@/lib/geofence';

const DEFAULT_CENTER = { lat: 47.4458, lng: -121.426 };

function useValueSignature(value) {
  return useMemo(() => {
    try { return JSON.stringify(value || null); } catch { return 'null'; }
  }, [value]);
}

function polygonsFromGeometry(geometry) {
  if (!geometry || typeof geometry !== 'object') return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function toLeafletPositions(rings) {
  return rings.map((ring) => ring.map(([lng, lat]) => [Number(lat), Number(lng)]));
}

function clientCross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function clientOnSegment(point, a, b) {
  if (Math.abs(clientCross(a, b, point)) > 1e-14) return false;
  return point[0] >= Math.min(a[0], b[0]) - 1e-14 && point[0] <= Math.max(a[0], b[0]) + 1e-14
    && point[1] >= Math.min(a[1], b[1]) - 1e-14 && point[1] <= Math.max(a[1], b[1]) + 1e-14;
}

function clientSegmentsIntersect(a, b, c, d) {
  const o1 = clientCross(a, b, c);
  const o2 = clientCross(a, b, d);
  const o3 = clientCross(c, d, a);
  const o4 = clientCross(c, d, b);
  const opposite = (x, y) => (x > 1e-14 && y < -1e-14) || (x < -1e-14 && y > 1e-14);
  if (opposite(o1, o2) && opposite(o3, o4)) return true;
  return (Math.abs(o1) <= 1e-14 && clientOnSegment(c, a, b))
    || (Math.abs(o2) <= 1e-14 && clientOnSegment(d, a, b))
    || (Math.abs(o3) <= 1e-14 && clientOnSegment(a, c, d))
    || (Math.abs(o4) <= 1e-14 && clientOnSegment(b, c, d));
}

function clientRingArea(ring) {
  const origin = ring[0];
  let twiceArea = 0;
  for (let index = 1; index < ring.length - 1; index += 1) {
    const b = ring[index];
    const c = ring[index + 1];
    twiceArea += (b[0] - origin[0]) * (c[1] - origin[1]) - (b[1] - origin[1]) * (c[0] - origin[0]);
  }
  return Math.abs(twiceArea) / 2;
}

function clientRingSelfIntersects(ring) {
  const segmentCount = ring.length - 1;
  for (let i = 0; i < segmentCount; i += 1) {
    for (let j = i + 1; j < segmentCount; j += 1) {
      if (j === i + 1 || (i === 0 && j === segmentCount - 1)) continue;
      if (clientSegmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

function clientRingsIntersect(ringA, ringB) {
  for (let i = 0; i < ringA.length - 1; i += 1) {
    for (let j = 0; j < ringB.length - 1; j += 1) {
      if (clientSegmentsIntersect(ringA[i], ringA[i + 1], ringB[j], ringB[j + 1])) return true;
    }
  }
  return false;
}

function clientPointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const point = [lng, lat];
    if (clientOnSegment(point, ring[i], ring[j])) return true;
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function validateCoordinateRing(ring, label) {
  if (!Array.isArray(ring) || ring.length < 3) return { valid: false, message: `${label} needs at least 3 [lng, lat] positions.` };
  const coords = [];
  for (const position of ring) {
    if (!Array.isArray(position) || position.length < 2) return { valid: false, message: `${label} has an invalid position.` };
    const lng = Number(position[0]);
    const lat = Number(position[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return { valid: false, message: `${label} coordinates must be numbers.` };
    if (Math.abs(lng) > 180 || Math.abs(lat) > 85) return { valid: false, message: `${label} coordinate is outside valid lng/lat range.` };
    coords.push([lng, lat]);
  }
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) coords.push([...first]);
  if (coords.length < 4) return { valid: false, message: `${label} needs at least 3 distinct vertices.` };
  for (let index = 1; index < coords.length; index += 1) {
    if (coords[index - 1][0] === coords[index][0] && coords[index - 1][1] === coords[index][1]) {
      return { valid: false, message: `${label} must not contain duplicate consecutive vertices.` };
    }
  }
  if (clientRingSelfIntersects(coords)) return { valid: false, message: `${label} must not self-intersect.` };
  if (clientRingArea(coords) <= 1e-16) return { valid: false, message: `${label} must enclose a non-zero area.` };
  return { valid: true, coords, closed: coords.length === ring.length };
}

function validateRingsCollection(rings) {
  if (rings.length < 2) return null;
  const outer = rings[0];
  for (let holeIndex = 1; holeIndex < rings.length; holeIndex += 1) {
    const hole = rings[holeIndex];
    if (clientRingsIntersect(outer, hole)) return 'Hole rings must not touch or cross the outer ring.';
    if (!clientPointInRing(hole[0][0], hole[0][1], outer)) return 'Hole rings must lie inside the outer ring.';
    for (let otherIndex = 1; otherIndex < holeIndex; otherIndex += 1) {
      const other = rings[otherIndex];
      if (clientRingsIntersect(hole, other) || clientPointInRing(hole[0][0], hole[0][1], other)) {
        return 'Hole rings must not overlap or nest.';
      }
    }
  }
  return null;
}

/**
 * Validate pasted GeoJSON in real time. Returns a normalized geometry on success.
 */
export function validateAndNormalizeZoneGeoJson(text, { allowMulti = false } = {}) {
  if (!text || !text.trim()) return { status: 'empty', message: 'Paste a GeoJSON Polygon to validate syntax.' };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { status: 'invalid', message: `Invalid JSON: ${error.message}` };
  }
  const geometry = parsed?.type === 'Feature' ? parsed.geometry : parsed;
  if (!geometry || typeof geometry !== 'object') return { status: 'invalid', message: 'GeoJSON geometry is missing.' };
  if (geometry.type === 'Polygon') {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) return { status: 'invalid', message: 'Polygon coordinates are missing.' };
    const rings = [];
    let autoClosed = false;
    for (let index = 0; index < geometry.coordinates.length; index += 1) {
      const result = validateCoordinateRing(geometry.coordinates[index], index === 0 ? 'Outer ring' : 'Hole ring');
      if (!result.valid) return { status: 'invalid', message: result.message };
      if (!result.closed) autoClosed = true;
      rings.push(result.coords);
    }
    const holeError = validateRingsCollection(rings);
    if (holeError) return { status: 'invalid', message: holeError };
    return {
      status: 'valid',
      message: `Valid Polygon · ${rings[0].length} positions${rings.length > 1 ? ` · ${rings.length - 1} hole${rings.length > 2 ? 's' : ''}` : ''}${autoClosed ? ' · ring auto-closed' : ''}`,
      geometry: { type: 'Polygon', coordinates: rings },
    };
  }
  if (geometry.type === 'MultiPolygon') {
    if (!allowMulti) return { status: 'invalid', message: 'This zone must be a single Polygon.' };
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) return { status: 'invalid', message: 'MultiPolygon coordinates are missing.' };
    const polygons = [];
    let autoClosed = false;
    for (const polygon of geometry.coordinates) {
      if (!Array.isArray(polygon) || polygon.length === 0) return { status: 'invalid', message: 'MultiPolygon contains an empty polygon.' };
      const rings = [];
      for (const ring of polygon) {
        const result = validateCoordinateRing(ring, 'Polygon ring');
        if (!result.valid) return { status: 'invalid', message: result.message };
        if (!result.closed) autoClosed = true;
        rings.push(result.coords);
      }
      const holeError = validateRingsCollection(rings);
      if (holeError) return { status: 'invalid', message: holeError };
      polygons.push(rings);
    }
    for (let i = 0; i < polygons.length; i += 1) {
      for (let j = i + 1; j < polygons.length; j += 1) {
        const a = polygons[i];
        const b = polygons[j];
        const aInsideB = clientPointInRing(a[0][0][0], a[0][0][1], b[0]);
        const bInsideA = clientPointInRing(b[0][0][0], b[0][0][1], a[0]);
        if (clientRingsIntersect(a[0], b[0]) || aInsideB || bInsideA) {
          return { status: 'invalid', message: 'MultiPolygon polygons must not overlap or touch.' };
        }
      }
    }
    return {
      status: 'valid',
      message: `Valid MultiPolygon · ${polygons.length} polygon${polygons.length === 1 ? '' : 's'}${autoClosed ? ' · rings auto-closed' : ''}`,
      geometry: { type: 'MultiPolygon', coordinates: polygons },
    };
  }
  return { status: 'invalid', message: `Unsupported geometry type '${geometry.type || 'unknown'}'. Use Polygon${allowMulti ? ' or MultiPolygon' : ''}.` };
}

function MapEvents({ onClick }) {
  const callbackRef = useRef(onClick);
  callbackRef.current = onClick;
  useMapEvents({
    click(event) {
      callbackRef.current?.(event.latlng);
    },
  });
  return null;
}

function MapViewSync({ center }) {
  const map = useMap();
  const latitude = center?.lat ?? DEFAULT_CENTER.lat;
  const longitude = center?.lng ?? DEFAULT_CENTER.lng;
  useEffect(() => {
    map.setView([latitude, longitude], map.getZoom(), { animate: false });
  }, [map, latitude, longitude]);
  return null;
}

export default function MapZoneEditor({
  zones = [],
  activeKey,
  onActiveKeyChange,
  onZoneChange,
  center,
  zoom = 14,
  height = 390,
  readOnly = false,
}) {
  const [drawing, setDrawing] = useState(false);
  const [vertices, setVertices] = useState([]);
  const [testMode, setTestMode] = useState(false);
  const [testPoint, setTestPoint] = useState(null);
  const [pasteText, setPasteText] = useState('');
  const [message, setMessage] = useState(null);

  const activeZone = zones.find((zone) => zone.key === activeKey) || zones[0] || null;
  const activeGeometry = activeZone?.value || null;
  const activeSignature = useValueSignature(activeGeometry);

  useEffect(() => {
    setDrawing(false);
    setVertices([]);
    setMessage(null);
    setPasteText(activeGeometry ? JSON.stringify(activeGeometry, null, 2) : '');
    // Only resync when the active zone or its geometry actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, activeSignature]);

  const validation = useMemo(() => validateAndNormalizeZoneGeoJson(pasteText, { allowMulti: Boolean(activeZone?.allowMulti) }), [pasteText, activeZone?.allowMulti]);

  const mapCenter = useMemo(() => {
    if (center && Number.isFinite(center.lat) && Number.isFinite(center.lng)) return center;
    for (const zone of zones) {
      if (zone.key === 'perimeter' && zone.value) {
        try {
          const geometry = zone.value;
          const ring = geometry.type === 'Polygon' ? geometry.coordinates[0] : geometry.coordinates?.[0]?.[0];
          if (ring?.length) {
            const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
            const unique = closed ? ring.slice(0, -1) : ring;
            const sum = unique.reduce((acc, position) => [acc[0] + Number(position[0]), acc[1] + Number(position[1])], [0, 0]);
            return { lat: sum[1] / unique.length, lng: sum[0] / unique.length };
          }
        } catch { /* fall through */ }
      }
    }
    return DEFAULT_CENTER;
  }, [center, zones]);

  const handleMapClick = (latlng) => {
    if (readOnly) return;
    if (drawing) {
      setVertices((previous) => [...previous, [latlng.lat, latlng.lng]]);
      return;
    }
    if (testMode) {
      setTestPoint({ lat: latlng.lat, lng: latlng.lng });
    }
  };

  const finishDrawing = () => {
    if (vertices.length < 3 || !activeZone) return;
    const ring = vertices.map(([lat, lng]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first]);
    const geometry = { type: 'Polygon', coordinates: [ring] };
    onZoneChange?.(activeZone.key, geometry);
    setDrawing(false);
    setVertices([]);
    setMessage({ type: 'success', text: `${activeZone.label} updated from ${vertices.length} drawn vertices.` });
  };

  const applyPaste = () => {
    if (validation.status !== 'valid' || !activeZone) return;
    onZoneChange?.(activeZone.key, validation.geometry);
    setMessage({ type: 'success', text: `${activeZone.label} updated from GeoJSON.` });
    if (testPoint) setTestPoint({ ...testPoint });
  };

  const editableRing = !drawing && activeZone && activeGeometry?.type === 'Polygon' ? activeGeometry.coordinates[0] : null;
  const editableVertices = editableRing && editableRing.length > 1 ? editableRing.slice(0, -1) : [];

  const handleVertexDrag = (index, event) => {
    if (!editableRing || !activeZone) return;
    const latlng = event.target.getLatLng();
    const nextRing = editableRing.map((position) => [position[0], position[1]]);
    nextRing[index] = [Number(latlng.lng.toFixed(6)), Number(latlng.lat.toFixed(6))];
    nextRing[nextRing.length - 1] = [...nextRing[0]];
    onZoneChange?.(activeZone.key, { type: 'Polygon', coordinates: [nextRing] });
  };

  const testResults = useMemo(() => {
    if (!testPoint) return [];
    return zones.map((zone) => ({
      key: zone.key,
      label: zone.label,
      color: zone.color,
      inside: zone.value ? pointInPolygon(testPoint.lng, testPoint.lat, zone.value) : false,
      hasGeometry: Boolean(zone.value),
    }));
  }, [testPoint, zones]);

  const markerIcon = (color) => L.divIcon({
    className: '',
    html: `<span style="display:block;width:16px;height:16px;border-radius:9999px;background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,.45);"></span>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });

  return (
    <div data-testid="map-editor">
      {/* Zone tabs */}
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {zones.map((zone) => {
          const isActive = zone.key === activeZone?.key;
          return (
            <button
              key={zone.key}
              type="button"
              data-testid={`map-zone-tab-${zone.key}`}
              onClick={() => onActiveKeyChange?.(zone.key)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                isActive ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-line hover:text-ink'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: zone.color }} />
              {zone.label}
              {zone.value ? <span className={`h-1.5 w-1.5 rounded-full ${isActive ? 'bg-emerald-300' : 'bg-walkontext'}`} /> : null}
            </button>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {!readOnly && (
          <>
            <button
              type="button"
              data-testid="map-draw-start"
              onClick={() => {
                setDrawing((previous) => !previous);
                setVertices([]);
                setTestMode(false);
                setMessage(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${
                drawing ? 'border-skyborder bg-skyfill text-skytext' : 'border-line bg-white text-ink hover:bg-canvas'
              }`}
            >
              <PencilRuler className="h-3.5 w-3.5" />
              {drawing ? 'Drawing… click map to add vertices' : activeGeometry ? 'Redraw on map' : 'Draw on map'}
            </button>
            {drawing && (
              <>
                <button
                  type="button"
                  data-testid="map-finish-polygon"
                  disabled={vertices.length < 3}
                  onClick={finishDrawing}
                  className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                >
                  Finish polygon ({vertices.length})
                </button>
                <button
                  type="button"
                  data-testid="map-undo-vertex"
                  disabled={vertices.length === 0}
                  onClick={() => setVertices((previous) => previous.slice(0, -1))}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink disabled:opacity-40"
                >
                  <Undo2 className="h-3.5 w-3.5" /> Undo vertex
                </button>
              </>
            )}
            <button
              type="button"
              data-testid="map-test-toggle"
              onClick={() => { setTestMode((previous) => !previous); setDrawing(false); setVertices([]); }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${
                testMode ? 'border-emerald-300 bg-walkon text-walkontext' : 'border-line bg-white text-ink hover:bg-canvas'
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
              {testMode ? 'Test point: click map' : 'Point-in-polygon test'}
            </button>
          </>
        )}
        <span className="ml-auto text-[11px] font-medium text-muted">
          {drawing ? 'Click map to place vertices, then finish.' : 'Drag colored vertices to reshape the active zone.'}
        </span>
      </div>

      {/* Map */}
      <div className="relative overflow-hidden rounded-2xl border border-line bg-slate-100" style={{ height }} data-testid="map-container">
        <MapContainer center={[mapCenter.lat, mapCenter.lng]} zoom={zoom} scrollWheelZoom className="h-full w-full" attributionControl>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <MapViewSync center={mapCenter} />
          <MapEvents onClick={handleMapClick} />

          {zones.map((zone) => (
            polygonsFromGeometry(zone.value).map((rings, index) => (
              <Polygon
                key={`${zone.key}-${index}`}
                positions={toLeafletPositions(rings)}
                interactive={false}
                pathOptions={{
                  color: zone.color,
                  weight: zone.key === activeZone?.key ? 3.5 : 2,
                  fillColor: zone.color,
                  fillOpacity: zone.key === activeZone?.key ? 0.16 : 0.08,
                  dashArray: zone.key === activeZone?.key ? null : '4 4',
                }}
              />
            ))
          ))}

          {drawing && vertices.length > 1 && (
            <Polyline positions={vertices} pathOptions={{ color: activeZone?.color || '#0F172A', weight: 3 }} />
          )}
          {drawing && vertices.map((position, index) => (
            <CircleMarker
              key={`draw-${index}`}
              center={position}
              radius={5}
              interactive={false}
              pathOptions={{ color: '#FFFFFF', weight: 2, fillColor: activeZone?.color || '#0F172A', fillOpacity: 1 }}
            />
          ))}

          {!drawing && editableVertices.map((position, index) => (
            <Marker
              key={`vertex-${activeZone.key}-${index}`}
              position={[Number(position[1]), Number(position[0])]}
              draggable={!readOnly}
              icon={markerIcon(activeZone.color)}
              eventHandlers={{ dragend: (event) => handleVertexDrag(index, event) }}
            />
          ))}

          {testPoint && (
            <CircleMarker
              center={[testPoint.lat, testPoint.lng]}
              radius={8}
              interactive={false}
              pathOptions={{ color: '#DC2626', weight: 3, fillColor: '#FEE2E2', fillOpacity: 1 }}
            />
          )}
        </MapContainer>
      </div>

      {message && (
        <div className={`mt-2 rounded-xl px-3 py-2 text-xs font-semibold ${message.type === 'success' ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'}`}>
          {message.text}
        </div>
      )}

      {/* Test point result */}
      {testPoint && testResults.length > 0 && (
        <div data-testid="map-test-result" className="mt-2 rounded-2xl border border-line bg-canvas/70 p-3">
          <div className="text-[11px] font-bold uppercase tracking-wide text-muted">
            Point-in-polygon test · {testPoint.lat.toFixed(5)}, {testPoint.lng.toFixed(5)}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {testResults.map((result) => (
              <div key={result.key} className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold ${
                result.inside ? 'border-emerald-200 bg-walkon text-walkontext' : 'border-line bg-white text-muted'
              }`}>
                {result.inside ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
                <span>{result.label}: {result.inside ? 'Inside' : 'Outside'}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* GeoJSON paste + live validation */}
      {!readOnly && (
        <div className="mt-3 rounded-2xl border border-line bg-canvas/60 p-3">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="geojson-zone-input" className="text-xs font-bold text-ink">
              Paste GeoJSON for {activeZone?.label || 'zone'}
            </label>
            <span
              data-testid="geojson-validation"
              className={`text-[11px] font-semibold ${
                validation.status === 'valid' ? 'text-walkontext' : validation.status === 'invalid' ? 'text-peaktext' : 'text-muted'
              }`}
            >
              {validation.message}
            </span>
          </div>
          <textarea
            id="geojson-zone-input"
            data-testid="geojson-input"
            value={pasteText}
            onChange={(event) => setPasteText(event.target.value)}
            rows={5}
            spellCheck={false}
            placeholder='{"type":"Polygon","coordinates":[[[-121.43,47.44],[-121.42,47.44],[-121.42,47.45],[-121.43,47.45],[-121.43,47.44]]]}'
            className="w-full rounded-xl border border-line bg-white p-2.5 font-mono text-[11px] leading-relaxed text-ink focus:border-skyborder focus:outline-none focus:ring-2 focus:ring-skyfill"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="map-apply-geojson"
              disabled={validation.status !== 'valid'}
              onClick={applyPaste}
              className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              Apply GeoJSON
            </button>
            <button
              type="button"
              onClick={() => { setPasteText(activeGeometry ? JSON.stringify(activeGeometry, null, 2) : ''); setMessage(null); }}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-xs font-semibold text-muted hover:text-ink"
            >
              <Eraser className="h-3.5 w-3.5" /> Reset text
            </button>
            <span className="text-[11px] text-muted">Drag vertices directly on the map after applying.</span>
          </div>
        </div>
      )}
    </div>
  );
}
