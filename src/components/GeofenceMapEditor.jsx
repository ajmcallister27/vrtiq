// Admin map editor for drawing and moving resort and lift-zone geofences.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Minus, Plus, Trash2 } from 'lucide-react';
import {
  MAX_LAT,
  MAX_ZOOM,
  MIN_ZOOM,
  TILE_SIZE,
  boxPolygonAround,
  clamp,
  fitViewToPoints,
  midpoint,
  panViewByPixels,
  polygonCenter,
  polygonVertices,
  project,
  unproject,
  verticesToPolygon,
  zoomViewAt,
} from '@/lib/mapGeometry';

const DEFAULT_VIEW = { center: { lng: -121.42, lat: 47.44 }, zoom: 14 };

function formatBoxSize(size) {
  const formatMeters = (value) => (value >= 1000 ? `${Number((value / 1000).toFixed(2))} km` : `${value} m`);
  return `${formatMeters(size.width)} × ${formatMeters(size.height)}`;
}

/**
 * Type a center latitude and longitude and make a standard-size box around
 * it. The box replaces the active layer's outline; the admin can still drag
 * its points on the map.
 */
function CoordinateBoxForm({ layerLabel, value, boxSize, onCreate, testId }) {
  const [center] = useState(() => polygonCenter(value));
  const [lat, setLat] = useState(center ? String(center.lat) : '');
  const [lng, setLng] = useState(center ? String(center.lng) : '');
  const [error, setError] = useState(null);
  const sizeText = formatBoxSize(boxSize);

  const createBox = () => {
    setError(null);
    const latText = lat.trim();
    const lngText = lng.trim();
    const latNumber = Number(latText);
    const lngNumber = Number(lngText);
    if (!latText || !lngText || !Number.isFinite(latNumber) || !Number.isFinite(lngNumber)) {
      setError('Enter latitude and longitude as decimal numbers, for example 47.4417 and -121.4260.');
      return;
    }
    if (latNumber < -MAX_LAT || latNumber > MAX_LAT) {
      setError(`Latitude must be between ${-MAX_LAT} and ${MAX_LAT}.`);
      return;
    }
    if (lngNumber < -180 || lngNumber > 180) {
      setError('Longitude must be between -180 and 180.');
      return;
    }
    const polygon = boxPolygonAround(lngNumber, latNumber, boxSize.width, boxSize.height);
    if (!polygon) {
      setError('Could not make a box from those coordinates.');
      return;
    }
    onCreate(polygon);
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      createBox();
    }
  };

  return (
    <div data-testid={`${testId}-coord`} className="mb-2 rounded-2xl border border-line bg-canvas/60 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h4 className="font-display text-xs font-bold text-ink">Type a coordinate to make a box</h4>
        <span data-testid={`${testId}-coord-size`} className="text-[11px] font-semibold text-muted">Box size: {sizeText}</span>
      </div>
      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
        Type the center of the {layerLabel.toLowerCase()}. vrtIQ makes a {sizeText} box around it. Drag the points after if you need to change the shape.
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <label className="text-[11px] font-bold text-ink">
          Latitude
          <input
            data-testid={`${testId}-coord-lat`}
            value={lat}
            onChange={(event) => setLat(event.target.value)}
            onKeyDown={handleKeyDown}
            inputMode="decimal"
            autoComplete="off"
            placeholder="47.44170"
            className="field mt-1"
          />
        </label>
        <label className="text-[11px] font-bold text-ink">
          Longitude
          <input
            data-testid={`${testId}-coord-lng`}
            value={lng}
            onChange={(event) => setLng(event.target.value)}
            onKeyDown={handleKeyDown}
            inputMode="decimal"
            autoComplete="off"
            placeholder="-121.42600"
            className="field mt-1"
          />
        </label>
        <button
          type="button"
          data-testid={`${testId}-coord-create`}
          onClick={createBox}
          className="btn-secondary col-span-2 !min-h-[40px] !px-4 !py-2 sm:col-span-1"
        >
          Create box
        </button>
      </div>
      {error && (
        <p role="alert" data-testid={`${testId}-coord-error`} className="mt-2 text-[11px] font-semibold text-peaktext">{error}</p>
      )}
    </div>
  );
}

/**
 * Lightweight OpenStreetMap tile map with editable GeoJSON polygons.
 *
 * - Drag a vertex dot to move it.
 * - Tap the + dot on an edge to add a point there.
 * - Select a point and use "Remove point" (or Backspace/Delete) to delete it.
 * - Type a center latitude and longitude to make a standard-size box around it
 *   when the active layer has a `boxSize`.
 * - Drag the map to move around; use the zoom and fit buttons.
 *
 * `layers` is a list of { key, label, color, value, editable, dashed, boxSize }.
 * Only the layer whose key matches `activeKey` shows editing handles.
 */
export default function GeofenceMapEditor({
  layers = [],
  activeKey,
  onChange,
  fitKey = '',
  fitActiveOnly = false,
  testId = 'geofence-map',
  legend = [],
  heightClass = 'h-[300px] sm:h-[380px]',
}) {
  const containerRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState(DEFAULT_VIEW);
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [tileError, setTileError] = useState(false);
  const panRef = useRef(null);
  const pointersRef = useRef(new Map());
  const pinchRef = useRef(null);
  const viewRef = useRef(view);
  const wheelAccumRef = useRef(0);
  const vertexDragRef = useRef(null);
  const initializedRef = useRef(false);
  const fitKeyRef = useRef(null);

  const editableLayers = layers.filter((layer) => layer && layer.value && layer.editable !== false);
  const activeLayer = editableLayers.find((layer) => layer.key === activeKey) || editableLayers[0] || null;
  const activePoints = useMemo(() => polygonVertices(activeLayer?.value), [activeLayer]);

  const allPoints = useMemo(() => {
    const points = [];
    for (const layer of layers) {
      if (!layer?.value) continue;
      for (const point of polygonVertices(layer.value)) points.push(point);
    }
    return points;
  }, [layers]);

  useLayoutEffect(() => {
    viewRef.current = view;
  }, [view]);

  // Track the rendered map size so tiles and handles fill it cleanly.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize((previous) => (
          Math.abs(previous.width - rect.width) < 1 && Math.abs(previous.height - rect.height) < 1
            ? previous
            : { width: rect.width, height: rect.height }
        ));
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const pointsForFit = fitActiveOnly && activeLayer
    ? polygonVertices(activeLayer.value)
    : allPoints;

  // Fit once when the map opens and again when the edited target changes.
  useEffect(() => {
    if (size.width <= 0 || size.height <= 0) return;
    if (initializedRef.current && fitKeyRef.current === fitKey) return;
    initializedRef.current = true;
    fitKeyRef.current = fitKey;
    setView(fitViewToPoints(pointsForFit, size.width, size.height, { padding: 30 }));
    setSelectedIndex(null);
    // Shape points are intentionally omitted: vertex drags must not refit the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height, fitKey]);

  useEffect(() => {
    setSelectedIndex(null);
  }, [activeKey]);

  const origin = useMemo(() => {
    const centerPx = project(view.center.lng, view.center.lat, view.zoom);
    return { x: centerPx.x - size.width / 2, y: centerPx.y - size.height / 2 };
  }, [view.center.lng, view.center.lat, view.zoom, size.width, size.height]);

  const toScreen = useCallback((lng, lat) => {
    const point = project(lng, lat, view.zoom);
    return { x: point.x - origin.x, y: point.y - origin.y };
  }, [origin, view.zoom]);

  const fromScreen = useCallback((x, y) => unproject(origin.x + x, origin.y + y, view.zoom), [origin, view.zoom]);

  const tiles = useMemo(() => {
    const zoom = view.zoom;
    const count = 2 ** zoom;
    const minX = Math.max(0, Math.floor(origin.x / TILE_SIZE));
    const maxX = Math.min(count - 1, Math.floor((origin.x + size.width) / TILE_SIZE));
    const minY = Math.max(0, Math.floor(origin.y / TILE_SIZE));
    const maxY = Math.min(count - 1, Math.floor((origin.y + size.height) / TILE_SIZE));
    const list = [];
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        list.push({
          key: `${zoom}/${x}/${y}`,
          url: `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`,
          left: x * TILE_SIZE - origin.x,
          top: y * TILE_SIZE - origin.y,
        });
      }
    }
    return list.slice(0, 60);
  }, [origin, size.width, size.height, view.zoom]);

  // Wheel and trackpad zoom stay on the point under the pointer, like a
  // regular map. The listener is not passive so the page does not scroll.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;
    const handleWheel = (event) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      let accum = wheelAccumRef.current;
      if (accum !== 0 && Math.sign(accum) !== Math.sign(event.deltaY)) accum = 0;
      accum += event.deltaY;
      const threshold = event.ctrlKey ? 20 : 80;
      if (Math.abs(accum) < threshold) {
        wheelAccumRef.current = accum;
        return;
      }
      wheelAccumRef.current = 0;
      const direction = accum < 0 ? 1 : -1;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      setView((previous) => zoomViewAt(previous, previous.zoom + direction, x, y, rect.width, rect.height));
    };
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, []);

  const zoomBy = (delta) => {
    setView((previous) => {
      const zoom = clamp(previous.zoom + delta, MIN_ZOOM, MAX_ZOOM);
      return zoom === previous.zoom ? previous : { ...previous, zoom };
    });
  };

  const fitMap = () => {
    const points = fitActiveOnly && activeLayer ? polygonVertices(activeLayer.value) : allPoints;
    setView(fitViewToPoints(points, size.width, size.height, { padding: 30 }));
    setSelectedIndex(null);
  };

  const pointerDistance = (first, second) => Math.hypot(second.x - first.x, second.y - first.y);
  const pointerMidpoint = (first, second) => ({
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
  });

  const handlePanStart = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    if (pointersRef.current.size === 1) {
      pinchRef.current = null;
      panRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startView: view,
      };
    } else if (pointersRef.current.size === 2) {
      const [first, second] = [...pointersRef.current.values()];
      panRef.current = null;
      pinchRef.current = {
        startDistance: Math.max(1, pointerDistance(first, second)),
        startMidpoint: pointerMidpoint(first, second),
        startView: view,
      };
    }
  };

  const handlePanMove = (event) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;

    const pinch = pinchRef.current;
    if (pinch && pointersRef.current.size >= 2) {
      const [first, second] = [...pointersRef.current.values()];
      const midpointNow = pointerMidpoint(first, second);
      const distanceNow = Math.max(1, pointerDistance(first, second));
      let nextView = panViewByPixels(
        pinch.startView,
        midpointNow.x - pinch.startMidpoint.x,
        midpointNow.y - pinch.startMidpoint.y
      );
      const zoomDelta = Math.round(Math.log2(distanceNow / pinch.startDistance));
      const nextZoom = clamp(pinch.startView.zoom + zoomDelta, MIN_ZOOM, MAX_ZOOM);
      if (nextZoom !== nextView.zoom) {
        nextView = zoomViewAt(
          nextView,
          nextZoom,
          midpointNow.x - rect.left,
          midpointNow.y - rect.top,
          rect.width,
          rect.height
        );
      }
      setView(nextView);
      return;
    }

    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    setView(panViewByPixels(pan.startView, dx, dy));
  };

  const handlePanEnd = (event) => {
    pointersRef.current.delete(event.pointerId);
    if (panRef.current?.pointerId === event.pointerId) panRef.current = null;
    if (pinchRef.current && pointersRef.current.size < 2) {
      pinchRef.current = null;
      if (pointersRef.current.size === 1) {
        const [pointerId, pointer] = [...pointersRef.current.entries()][0];
        panRef.current = {
          pointerId,
          startX: pointer.x,
          startY: pointer.y,
          startView: viewRef.current,
        };
      }
    }
  };

  const updateActivePoints = (nextPoints) => {
    if (!activeLayer) return;
    onChange?.(activeLayer.key, verticesToPolygon(nextPoints));
  };

  const handleVertexPointerDown = (event, index) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    setSelectedIndex(index);
    vertexDragRef.current = { pointerId: event.pointerId, index, key: activeLayer?.key };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  };

  const handleVertexPointerMove = (event) => {
    const drag = vertexDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.key !== activeLayer?.key) return;
    event.stopPropagation();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const next = fromScreen(event.clientX - rect.left, event.clientY - rect.top);
    const points = polygonVertices(activeLayer.value);
    if (drag.index >= points.length) return;
    points[drag.index] = [clamp(next.lng, -180, 180), next.lat];
    updateActivePoints(points);
  };

  const handleVertexPointerUp = (event) => {
    if (vertexDragRef.current?.pointerId === event.pointerId) vertexDragRef.current = null;
    try { event.currentTarget.releasePointerCapture?.(event.pointerId); } catch { /* ignore */ }
  };

  const insertVertex = (layerKey, edgeIndex) => {
    const layer = editableLayers.find((item) => item.key === layerKey);
    const points = polygonVertices(layer?.value);
    if (!layer || points.length < 2) return;
    const next = [...points];
    const from = points[edgeIndex];
    const to = points[(edgeIndex + 1) % points.length];
    next.splice(edgeIndex + 1, 0, midpoint(from, to));
    onChange?.(layerKey, verticesToPolygon(next));
    setSelectedIndex(edgeIndex + 1);
  };

  const removeSelectedVertex = () => {
    if (!activeLayer || selectedIndex === null) return;
    const points = polygonVertices(activeLayer.value);
    if (points.length <= 3) return;
    points.splice(selectedIndex, 1);
    updateActivePoints(points);
    setSelectedIndex(null);
  };

  const handleCreateBox = (geometry) => {
    if (!activeLayer) return;
    onChange?.(activeLayer.key, geometry);
    if (size.width > 0 && size.height > 0) {
      setView(fitViewToPoints(polygonVertices(geometry), size.width, size.height, { padding: 30, fallbackZoom: 17 }));
    }
    setSelectedIndex(null);
  };

  const pathFor = (points) => points
    .map((point, index) => {
      const screen = toScreen(point[0], point[1]);
      return `${index === 0 ? 'M' : 'L'}${screen.x.toFixed(1)} ${screen.y.toFixed(1)}`;
    })
    .join(' ') + ' Z';

  const selectedPoint = activeLayer && selectedIndex !== null ? activePoints[selectedIndex] : null;
  const canRemove = Boolean(activeLayer && selectedIndex !== null && activePoints.length > 3);

  return (
    <div data-testid={testId}>
      {activeLayer && activeLayer.boxSize && (
        <CoordinateBoxForm
          key={`${activeLayer.key}-${fitKey}`}
          layerLabel={activeLayer.label || 'area'}
          value={activeLayer.value}
          boxSize={activeLayer.boxSize}
          onCreate={handleCreateBox}
          testId={testId}
        />
      )}
      <div
        ref={containerRef}
        className={`relative w-full cursor-grab touch-none select-none overflow-hidden rounded-2xl border border-line bg-canvas active:cursor-grabbing ${heightClass}`}
        onPointerDown={handlePanStart}
        onPointerMove={handlePanMove}
        onPointerUp={handlePanEnd}
        onPointerCancel={handlePanEnd}
      >
        {/* Map tiles */}
        <div className="pointer-events-none absolute inset-0">
          {tiles.map((tile) => (
            <img
              key={tile.key}
              src={tile.url}
              alt=""
              draggable={false}
              onError={() => setTileError(true)}
              className="absolute h-64 w-64 max-w-none select-none"
              style={{ left: `${tile.left}px`, top: `${tile.top}px` }}
            />
          ))}
        </div>
        {tileError && (
          <div className="pointer-events-none absolute bottom-2 left-2 z-10 rounded-lg bg-surface/90 px-2 py-1 text-[10px] font-medium text-muted shadow-sm">
            Map images did not load. You can still move the points.
          </div>
        )}

        {/* Legend */}
        {legend.length > 0 && (
          <div className="pointer-events-none absolute left-2 top-2 z-10 flex max-w-[70%] flex-wrap gap-1">
            {legend.map((item) => (
              <span
                key={item.label}
                className="inline-flex items-center gap-1 rounded-full border border-line bg-surface/95 px-2 py-1 text-[10px] font-semibold text-ink shadow-sm"
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                {item.label}
              </span>
            ))}
          </div>
        )}

        {/* Zoom and fit controls */}
        <div
          className="absolute right-2 top-2 z-10 flex flex-col overflow-hidden rounded-xl border border-line bg-surface/95 shadow-sm"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            data-testid={`${testId}-zoom-in`}
            aria-label="Zoom in"
            onClick={() => zoomBy(1)}
            className="flex h-9 w-9 items-center justify-center text-ink transition hover:bg-canvas"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-testid={`${testId}-zoom-out`}
            aria-label="Zoom out"
            onClick={() => zoomBy(-1)}
            className="flex h-9 w-9 items-center justify-center border-t border-line text-ink transition hover:bg-canvas"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-testid={`${testId}-fit`}
            aria-label="Fit shapes in view"
            onClick={fitMap}
            className="flex h-9 w-9 items-center justify-center border-t border-line text-ink transition hover:bg-canvas"
          >
            <Crosshair className="h-4 w-4" />
          </button>
        </div>

        {/* Shapes */}
        <svg className="absolute inset-0 h-full w-full" aria-label="Editable map shapes">
          {layers.map((layer) => {
            if (!layer?.value) return null;
            const points = polygonVertices(layer.value);
            if (points.length < 2) return null;
            const isActive = Boolean(activeLayer && layer.key === activeLayer.key);
            const color = layer.color || '#0EA5E9';
            return (
              <g key={layer.key} data-layer={layer.key} data-active={isActive ? 'true' : 'false'}>
                <path
                  d={pathFor(points)}
                  fill={color}
                  fillOpacity={isActive ? 0.2 : (layer.fillOpacity ?? 0.08)}
                  stroke={color}
                  strokeWidth={isActive ? 2.5 : 1.6}
                  strokeDasharray={layer.dashed ? '6 4' : undefined}
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
                {isActive && points.length >= 3 && points.map((point, index) => {
                  const next = points[(index + 1) % points.length];
                  const a = toScreen(point[0], point[1]);
                  const b = toScreen(next[0], next[1]);
                  const mx = (a.x + b.x) / 2;
                  const my = (a.y + b.y) / 2;
                  return (
                    <g
                      key={`edge-${index}`}
                      data-testid={`${testId}-add-${layer.key}-${index}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Add a point on line ${index + 1} of ${layer.label || layer.key}`}
                      className="cursor-copy"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        insertVertex(layer.key, index);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          event.stopPropagation();
                          insertVertex(layer.key, index);
                        }
                      }}
                    >
                      <circle cx={mx} cy={my} r="8" fill="#ffffff" stroke={color} strokeWidth="1.5" opacity="0.95" />
                      <path
                        d={`M ${mx - 3} ${my} H ${mx + 3} M ${mx} ${my - 3} V ${my + 3}`}
                        stroke={color}
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        pointerEvents="none"
                      />
                    </g>
                  );
                })}
                {isActive && points.map((point, index) => {
                  const screen = toScreen(point[0], point[1]);
                  const selected = selectedIndex === index;
                  return (
                    <circle
                      key={`vertex-${index}`}
                      data-testid={`${testId}-vertex-${layer.key}-${index}`}
                      cx={screen.x}
                      cy={screen.y}
                      r={selected ? 10.5 : 9}
                      fill={selected ? color : '#ffffff'}
                      stroke={selected ? '#ffffff' : color}
                      strokeWidth={selected ? 3 : 2.5}
                      className="cursor-grab active:cursor-grabbing"
                      onPointerDown={(event) => handleVertexPointerDown(event, index)}
                      onPointerMove={handleVertexPointerMove}
                      onPointerUp={handleVertexPointerUp}
                      onPointerCancel={handleVertexPointerUp}
                    />
                  );
                })}
              </g>
            );
          })}
        </svg>

        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-1 right-2 z-10 text-[10px] font-medium text-muted underline decoration-line"
          onPointerDown={(event) => event.stopPropagation()}
        >
          © OpenStreetMap
        </a>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted">
          {selectedPoint
            ? `Point ${selectedIndex + 1}: ${selectedPoint[1].toFixed(5)}, ${selectedPoint[0].toFixed(5)}`
            : `Drag a dot to move it. Tap + on a line to add a point. Or type a coordinate above to make a box. ${activePoints.length} points.`}
        </span>
        <button
          type="button"
          data-testid={`${testId}-remove-point`}
          onClick={removeSelectedVertex}
          disabled={!canRemove}
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Remove point
        </button>
      </div>
    </div>
  );
}
