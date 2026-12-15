import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Maximize2, Satellite, Map as MapIcon } from 'lucide-react';
import type { AnalyzeResponse, Checkpoint, HeatmapMetric } from '../types';
import { RISK_META, formatEta } from '../utils/risk';

type MapStyleMode = 'dark' | 'satellite';

interface MapViewProps {
  analysis: AnalyzeResponse | null;
  selectedRouteId: string | null;
  hoveredRouteId: string | null;
  focusedCheckpoint: { cp: Checkpoint; seq: number } | null;
  onSelectRoute: (routeId: string) => void;
  forecastHour: number;
  showHeatmap: boolean;
  heatmapMetric: HeatmapMetric;
  drawerOpen: boolean;
}

const DARK_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';

interface RibbonAnchor {
  idx: number;
  weight: number;
}

interface RibbonNode {
  lat: number;
  lon: number;
  anchors: RibbonAnchor[];
}

interface SwathSegment {
  coords: [[number, number], [number, number]];
  anchors: RibbonAnchor[];
}

interface CorridorModel {
  points: RibbonNode[];
  segments: SwathSegment[];
}

function distSq(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dlat = lat1 - lat2;
  const dlon = (lon1 - lon2) * Math.cos((lat1 * Math.PI) / 180);
  return dlat * dlat + dlon * dlon;
}

function buildAnchorWeights(
  lat: number,
  lon: number,
  anchors: { lat: number; lon: number }[]
): RibbonAnchor[] {
  const ranked = anchors
    .map((a, idx) => ({ idx, d2: distSq(lat, lon, a.lat, a.lon) }))
    .sort((a, b) => a.d2 - b.d2)
    .slice(0, 3);

  if (ranked[0].d2 < 1e-8) {
    return [{ idx: ranked[0].idx, weight: 1 }];
  }
  const invs = ranked.map((r) => ({ idx: r.idx, inv: 1 / (r.d2 + 1e-5) }));
  const sumInv = invs.reduce((acc, r) => acc + r.inv, 0);
  return invs.map((r) => ({ idx: r.idx, weight: r.inv / sumInv }));
}

function buildCorridorModel(analysis: AnalyzeResponse | null): CorridorModel {
  const anchors = analysis?.heatmap?.points;
  const routes = analysis?.routes;
  if (!anchors?.length || !routes?.length) {
    return { points: [], segments: [] };
  }

  const points: RibbonNode[] = [];
  const seenPts = new Set<string>();
  const segments: SwathSegment[] = [];

  for (const route of routes) {
    const coords = route.geometry.coordinates;
    if (coords.length < 2) continue;
    const targetCount = 48;
    const step = Math.max(1, Math.floor(coords.length / targetCount));
    const sampled: [number, number][] = [];
    for (let i = 0; i < coords.length; i += step) {
      sampled.push(coords[i]);
    }
    const last = coords[coords.length - 1];
    if (
      sampled[sampled.length - 1][0] !== last[0] ||
      sampled[sampled.length - 1][1] !== last[1]
    ) {
      sampled.push(last);
    }

    for (let i = 0; i < sampled.length; i++) {
      const [lon, lat] = sampled[i];
      const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
      if (!seenPts.has(key)) {
        seenPts.add(key);
        points.push({ lat, lon, anchors: buildAnchorWeights(lat, lon, anchors) });
      }
      if (i > 0) {
        const [pLon, pLat] = sampled[i - 1];
        const midLat = (pLat + lat) / 2;
        const midLon = (pLon + lon) / 2;
        segments.push({
          coords: [
            [pLon, pLat],
            [lon, lat],
          ],
          anchors: buildAnchorWeights(midLat, midLon, anchors),
        });
      }
    }
  }

  return { points: points.slice(0, 170), segments };
}

function evalInterpolated(
  anchorsList: RibbonAnchor[],
  weatherPoints: { hourly: [number, number, number, number][] }[],
  h0: number,
  h1: number,
  alpha: number,
  metric: HeatmapMetric
): number {
  let riskScore = 0;
  let wind = 0;
  let rain = 0;
  let snow = 0;

  for (const a of anchorsList) {
    const pt = weatherPoints[a.idx];
    if (!pt) continue;
    const s0 = pt.hourly[h0] ?? [0, 0, 0, 0];
    const s1 = pt.hourly[h1] ?? s0;
    riskScore += (s0[0] + (s1[0] - s0[0]) * alpha) * a.weight;
    wind += (s0[1] + (s1[1] - s0[1]) * alpha) * a.weight;
    rain += (s0[2] + (s1[2] - s0[2]) * alpha) * a.weight;
    snow += (s0[3] + (s1[3] - s0[3]) * alpha) * a.weight;
  }

  if (metric === 'risk') {
    return Math.min(1, Math.max(0, riskScore / 4));
  }
  if (metric === 'wind') {
    return Math.min(1, Math.max(0, wind / 55));
  }
  return Math.min(1, Math.max(0, Math.max(rain / 1.0, snow / 3.0)));
}

interface RoutePolylineIndex {
  coords: [number, number][];
  cumMiles: number[];
  totalMiles: number;
}

function buildRoutePolylineIndex(
  coords: [number, number][] | undefined
): RoutePolylineIndex | null {
  if (!coords || coords.length < 2) return null;
  const cumMiles: number[] = [0];
  const R = 3958.7613;
  const toRad = Math.PI / 180;
  for (let i = 1; i < coords.length; i++) {
    const [lon1, lat1] = coords[i - 1];
    const [lon2, lat2] = coords[i];
    const dLat = (lat2 - lat1) * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
    const d = 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
    cumMiles.push(cumMiles[i - 1] + d);
  }
  return { coords, cumMiles, totalMiles: cumMiles[cumMiles.length - 1] };
}

function hourToRouteMile(
  checkpoints: Checkpoint[] | undefined,
  hourOffset: number
): number {
  if (!checkpoints?.length) return 0;
  if (hourOffset <= checkpoints[0].hours_from_departure) {
    return checkpoints[0].mile_marker;
  }
  const last = checkpoints[checkpoints.length - 1];
  if (hourOffset >= last.hours_from_departure) {
    return last.mile_marker;
  }
  for (let i = 1; i < checkpoints.length; i++) {
    const prev = checkpoints[i - 1];
    const curr = checkpoints[i];
    if (hourOffset <= curr.hours_from_departure) {
      const span = curr.hours_from_departure - prev.hours_from_departure;
      const t = span > 0 ? (hourOffset - prev.hours_from_departure) / span : 0;
      return prev.mile_marker + (curr.mile_marker - prev.mile_marker) * t;
    }
  }
  return last.mile_marker;
}

function interpolateAlongPolyline(
  poly: RoutePolylineIndex | null,
  checkpoints: Checkpoint[] | undefined,
  hourOffset: number
): [number, number] | null {
  if (!poly || !checkpoints?.length) return null;
  const targetMile = Math.max(
    0,
    Math.min(poly.totalMiles, hourToRouteMile(checkpoints, hourOffset))
  );
  const { coords, cumMiles } = poly;
  if (targetMile <= 0) return coords[0];
  if (targetMile >= poly.totalMiles) return coords[coords.length - 1];

  // Binary search for exact road segment
  let lo = 0;
  let hi = cumMiles.length - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cumMiles[mid + 1] < targetMile) {
      lo = mid + 1;
    } else if (cumMiles[mid] > targetMile) {
      hi = mid - 1;
    } else {
      lo = mid;
      break;
    }
  }
  const idx = Math.max(0, Math.min(cumMiles.length - 2, lo));
  const m0 = cumMiles[idx];
  const m1 = cumMiles[idx + 1];
  const t = m1 > m0 ? (targetMile - m0) / (m1 - m0) : 0;
  const [lon0, lat0] = coords[idx];
  const [lon1, lat1] = coords[idx + 1];
  return [lon0 + (lon1 - lon0) * t, lat0 + (lat1 - lat0) * t];
}

function buildHeatmapGeoJson(
  analysis: AnalyzeResponse | null,
  model: CorridorModel,
  hour: number,
  metric: HeatmapMetric
) {
  const weatherPoints = analysis?.heatmap?.points;
  if (!weatherPoints?.length || !model.points.length) {
    return {
      points: { type: 'FeatureCollection' as const, features: [] },
      swath: { type: 'FeatureCollection' as const, features: [] },
    };
  }
  const clamped = Math.max(0, Math.min(48, hour));
  const h0 = Math.floor(clamped);
  const h1 = Math.min(48, Math.ceil(clamped));
  const alpha = clamped - h0;

  return {
    points: {
      type: 'FeatureCollection' as const,
      features: model.points.map((node) => {
        const intensity = evalInterpolated(
          node.anchors,
          weatherPoints,
          h0,
          h1,
          alpha,
          metric
        );
        return {
          type: 'Feature' as const,
          geometry: {
            type: 'Point' as const,
            coordinates: [node.lon, node.lat],
          },
          properties: {
            weight: 0.14 + intensity * 0.86,
          },
        };
      }),
    },
    swath: {
      type: 'FeatureCollection' as const,
      features: model.segments.map((seg) => ({
        type: 'Feature' as const,
        geometry: {
          type: 'LineString' as const,
          coordinates: seg.coords,
        },
        properties: {
          intensity: evalInterpolated(
            seg.anchors,
            weatherPoints,
            h0,
            h1,
            alpha,
            metric
          ),
        },
      })),
    },
  };
}

/** Build checkpoint popup DOM safely without HTML string interpolation (XSS-safe). */
function buildPopupDom(cp: Checkpoint): HTMLElement {
  const meta = RISK_META[cp.risk_level];
  const root = document.createElement('div');
  root.className = 'cp-popup';

  const header = document.createElement('div');
  header.className = 'cp-popup-header';

  const mileEl = document.createElement('span');
  mileEl.className = 'cp-mile';
  mileEl.textContent = `Mile ${cp.mile_marker}`;

  const badgeEl = document.createElement('span');
  badgeEl.className = 'cp-badge';
  badgeEl.style.color = meta.textColor;
  badgeEl.style.background = meta.bg;
  badgeEl.style.border = `1px solid ${meta.border}`;
  badgeEl.textContent = cp.risk_level;

  header.append(mileEl, badgeEl);
  root.appendChild(header);

  const etaEl = document.createElement('div');
  etaEl.className = 'cp-eta';
  etaEl.textContent = `ETA: ${formatEta(cp.eta)} (+${cp.hours_from_departure}h)`;
  root.appendChild(etaEl);

  const grid = document.createElement('div');
  grid.className = 'cp-grid';

  const gustText =
    cp.weather.gust_mph && cp.weather.gust_mph > cp.weather.wind_mph
      ? `${cp.weather.wind_mph} (gust ${cp.weather.gust_mph}) mph`
      : `${cp.weather.wind_mph} mph`;

  const metrics: [string, string][] = [
    ['Wind', gustText],
    ['Rain', `${cp.weather.rain_in_hr} in/hr`],
    ['Snow', `${cp.weather.snow_in_hr} in/hr`],
    ['Temp', cp.weather.temp_f !== null ? `${cp.weather.temp_f}°F` : '—'],
  ];

  for (const [label, val] of metrics) {
    const cell = document.createElement('div');
    const lbl = document.createElement('span');
    lbl.textContent = label;
    const strong = document.createElement('strong');
    strong.textContent = val;
    cell.append(lbl, strong);
    grid.appendChild(cell);
  }
  root.appendChild(grid);

  if (cp.load_rule_triggered) {
    const rule = document.createElement('div');
    rule.className = 'popup-rule';
    rule.textContent = cp.load_rule_triggered;
    root.appendChild(rule);
  }
  if (cp.weather.ice_advisory) {
    const ice = document.createElement('div');
    ice.className = 'popup-advisory';
    ice.textContent = 'Black-ice advisory: freezing surface precipitation';
    root.appendChild(ice);
  }
  if (cp.hos_note) {
    const hos = document.createElement('div');
    hos.className = 'popup-hos';
    hos.textContent = cp.hos_note;
    root.appendChild(hos);
  }

  return root;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function MapView({
  analysis,
  selectedRouteId,
  hoveredRouteId,
  focusedCheckpoint,
  onSelectRoute,
  forecastHour,
  showHeatmap,
  heatmapMetric,
  drawerOpen,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapStyleMode, setMapStyleMode] = useState<MapStyleMode>('dark');
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const lastWeatherHourRef = useRef<number>(-999);
  const corridorModel = useMemo(() => buildCorridorModel(analysis), [analysis]);
  const activeRoute = useMemo(() => {
    if (!analysis?.routes?.length) return null;
    const activeId = hoveredRouteId ?? selectedRouteId ?? analysis.routes[0]?.id;
    return analysis.routes.find((r) => r.id === activeId) ?? analysis.routes[0];
  }, [analysis, selectedRouteId, hoveredRouteId]);
  const activePolyline = useMemo(
    () => buildRoutePolylineIndex(activeRoute?.geometry.coordinates),
    [activeRoute]
  );
  const onSelectRouteRef = useRef(onSelectRoute);
  onSelectRouteRef.current = onSelectRoute;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DARK_STYLE_URL,
      center: [-96.5, 39.5],
      zoom: 4,
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: false }),
      'top-right'
    );
    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      'bottom-right'
    );

    map.on('load', () => {
      setMapReady(true);

      map.addSource('esri-satellite', {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        attribution: 'Tiles &copy; Esri',
      });
      map.addLayer({
        id: 'esri-satellite-layer',
        type: 'raster',
        source: 'esri-satellite',
        layout: { visibility: 'none' },
        paint: { 'raster-brightness-max': 0.82, 'raster-contrast': 0.1 },
      });

      map.addSource('esri-labels', {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
      });
      map.addLayer({
        id: 'esri-labels-layer',
        type: 'raster',
        source: 'esri-labels',
        layout: { visibility: 'none' },
      });

      // Continuous zoom-invariant weather swath (stays seamless at zoom 8-18)
      map.addSource('corridor-swath', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'corridor-swath-layer',
        type: 'line',
        source: 'corridor-swath',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': [
            'interpolate',
            ['linear'],
            ['get', 'intensity'],
            0,
            '#10b981',
            0.25,
            '#f59e0b',
            0.55,
            '#f97316',
            0.8,
            '#ef4444',
            1,
            '#f43f5e',
          ],
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            3,
            18,
            6,
            34,
            9,
            78,
            12,
            195,
            15,
            380,
          ],
          'line-blur': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            3,
            12,
            6,
            22,
            9,
            46,
            12,
            115,
            15,
            210,
          ],
          'line-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3,
            0.3,
            7,
            0.42,
            12,
            0.45,
          ],
        },
      });

      // Soft WebGL heatmap bloom at country/state zoom, smoothly handing off to swath
      map.addSource('corridor-heatmap', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'corridor-heatmap-layer',
        type: 'heatmap',
        source: 'corridor-heatmap',
        maxzoom: 12,
        paint: {
          'heatmap-weight': ['get', 'weight'],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 3, 0.72, 8, 0.65],
          'heatmap-radius': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            3,
            22,
            6,
            38,
            9,
            72,
          ],
          'heatmap-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3,
            0.5,
            7,
            0.38,
            10,
            0.0,
          ],
          'heatmap-color': [
            'interpolate',
            ['linear'],
            ['heatmap-density'],
            0,
            'rgba(16, 185, 129, 0)',
            0.2,
            'rgba(16, 185, 129, 0.3)',
            0.44,
            'rgba(245, 158, 11, 0.56)',
            0.66,
            'rgba(249, 115, 22, 0.74)',
            0.85,
            'rgba(239, 68, 68, 0.85)',
            1,
            'rgba(190, 18, 60, 0.92)',
          ],
        },
      });

      map.addSource('routes-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'routes-alt-hit',
        type: 'line',
        source: 'routes-source',
        filter: ['==', ['get', 'selected'], false],
        paint: { 'line-color': '#000000', 'line-width': 16, 'line-opacity': 0 },
      });

      map.addLayer({
        id: 'routes-alt-layer',
        type: 'line',
        source: 'routes-source',
        filter: ['==', ['get', 'selected'], false],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#64748b',
          'line-width': 3.5,
          'line-opacity': 0.68,
          'line-dasharray': [2, 1.5],
        },
      });

      map.addLayer({
        id: 'routes-selected-glow',
        type: 'line',
        source: 'routes-source',
        filter: ['==', ['get', 'selected'], true],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#14b8a6',
          'line-width': 11,
          'line-opacity': 0.24,
        },
      });

      map.addLayer({
        id: 'routes-selected-layer',
        type: 'line',
        source: 'routes-source',
        filter: ['==', ['get', 'selected'], true],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#2dd4bf',
          'line-width': 4.5,
          'line-opacity': 0.96,
        },
      });

      map.addSource('checkpoints-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'checkpoints-layer',
        type: 'circle',
        source: 'checkpoints-source',
        paint: {
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            4,
            ['case', ['>=', ['get', 'riskScore'], 3], 6.5, 4.8],
            8,
            ['case', ['>=', ['get', 'riskScore'], 3], 9, 7],
          ],
          'circle-color': ['get', 'color'],
          'circle-stroke-width': ['case', ['>=', ['get', 'riskScore'], 3], 2.5, 2],
          'circle-stroke-color': '#0b1117',
        },
      });

      map.addLayer({
        id: 'checkpoints-hit',
        type: 'circle',
        source: 'checkpoints-source',
        paint: { 'circle-radius': 14, 'circle-opacity': 0 },
      });

      // Live truck position at current 0-48h forecast offset
      map.addSource('truck-position-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'truck-halo-layer',
        type: 'circle',
        source: 'truck-position-source',
        paint: {
          'circle-radius': 14,
          'circle-color': '#2dd4bf',
          'circle-opacity': 0.25,
        },
      });

      map.addLayer({
        id: 'truck-marker-layer',
        type: 'circle',
        source: 'truck-position-source',
        paint: {
          'circle-radius': 7,
          'circle-color': '#f8fafc',
          'circle-stroke-width': 3,
          'circle-stroke-color': '#0d9488',
        },
      });

      map.on('click', 'routes-alt-hit', (e) => {
        const routeId = e.features?.[0]?.properties?.routeId;
        if (routeId) onSelectRouteRef.current(String(routeId));
      });
      map.on('mouseenter', 'routes-alt-hit', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'routes-alt-hit', () => {
        map.getCanvas().style.cursor = '';
      });

      map.on('click', 'checkpoints-hit', (e) => {
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== 'Point') return;
        const cpJson = feat.properties?.cpJson;
        if (!cpJson) return;
        const cp: Checkpoint = JSON.parse(cpJson);
        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ offset: 12, closeButton: true })
          .setLngLat(feat.geometry.coordinates as [number, number])
          .setDOMContent(buildPopupDom(cp))
          .addTo(map);
      });

      map.on('mouseenter', 'checkpoints-hit', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'checkpoints-hit', () => {
        map.getCanvas().style.cursor = '';
      });
    });

    mapRef.current = map;
    return () => {
      popupRef.current?.remove();
      markersRef.current.forEach((m) => m.remove());
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Update routes & checkpoints when analysis or selectedRouteId changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const routesSource = map.getSource('routes-source') as
      | maplibregl.GeoJSONSource
      | undefined;
    const cpSource = map.getSource('checkpoints-source') as
      | maplibregl.GeoJSONSource
      | undefined;

    if (!analysis) {
      routesSource?.setData({ type: 'FeatureCollection', features: [] });
      cpSource?.setData({ type: 'FeatureCollection', features: [] });
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      return;
    }

    const activeId = hoveredRouteId ?? selectedRouteId ?? analysis.routes[0]?.id;

    routesSource?.setData({
      type: 'FeatureCollection',
      features: analysis.routes.map((r) => ({
        type: 'Feature',
        geometry: r.geometry,
        properties: {
          routeId: r.id,
          selected: r.id === activeId,
          rank: r.rank,
        },
      })),
    });

    const activeRoute =
      analysis.routes.find((r) => r.id === activeId) ?? analysis.routes[0];

    cpSource?.setData({
      type: 'FeatureCollection',
      features: (activeRoute?.checkpoints ?? []).map((cp) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [cp.lon, cp.lat] },
        properties: {
          color: RISK_META[cp.risk_level].color,
          riskScore: cp.risk_score,
          cpJson: JSON.stringify(cp),
        },
      })),
    });

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const makePin = (text: string, bg: string) => {
      const el = document.createElement('div');
      el.className = 'map-endpoint-pin';
      el.style.backgroundColor = bg;
      el.textContent = text;
      return el;
    };

    const originMarker = new maplibregl.Marker({
      element: makePin('A', '#14b8a6'),
    })
      .setLngLat([analysis.origin.lon, analysis.origin.lat])
      .addTo(map);

    const destMarker = new maplibregl.Marker({
      element: makePin('B', '#f97316'),
    })
      .setLngLat([analysis.destination.lon, analysis.destination.lat])
      .addTo(map);

    markersRef.current = [originMarker, destMarker];
  }, [analysis, selectedRouteId, hoveredRouteId, mapReady]);

  const fitCorridor = (durationMs = 550) => {
    const map = mapRef.current;
    if (!map || !analysis?.routes?.length) return;
    const bounds = new maplibregl.LngLatBounds();
    analysis.routes.forEach((r) => {
      r.geometry.coordinates.forEach((coord) => bounds.extend(coord));
    });
    if (!bounds.isEmpty()) {
      const compact = window.innerWidth <= 900;
      map.fitBounds(bounds, {
        padding: compact
          ? { top: 64, bottom: 195, left: 32, right: 32 }
          : { top: 68, bottom: 185, left: 64, right: 64 },
        duration: prefersReducedMotion() ? 0 : durationMs,
      });
    }
  };

  useEffect(() => {
    fitCorridor(650);
  }, [analysis]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusedCheckpoint) return;
    const { cp } = focusedCheckpoint;
    const reduced = prefersReducedMotion();
    map.flyTo({
      center: [cp.lon, cp.lat],
      zoom: Math.max(map.getZoom(), 7.5),
      duration: reduced ? 0 : 520,
      essential: true,
    });
    popupRef.current?.remove();
    popupRef.current = new maplibregl.Popup({ offset: 12, closeButton: true })
      .setLngLat([cp.lon, cp.lat])
      .setDOMContent(buildPopupDom(cp))
      .addTo(map);
  }, [focusedCheckpoint, mapReady]);

  // Reset weather quantization cache when analysis or metric changes
  useEffect(() => {
    lastWeatherHourRef.current = -999;
  }, [analysis, heatmapMetric]);

  // Update live truck blip at full 60fps along the exact road polyline
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const truckSource = map.getSource('truck-position-source') as
      | maplibregl.GeoJSONSource
      | undefined;
    const truckCoord = interpolateAlongPolyline(
      activePolyline,
      activeRoute?.checkpoints,
      forecastHour
    );
    truckSource?.setData(
      truckCoord
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: truckCoord },
                properties: {},
              },
            ],
          }
        : { type: 'FeatureCollection', features: [] }
    );
  }, [activePolyline, activeRoute, forecastHour, mapReady]);

  // Update swath & heatmap at ~15fps (0.08h steps) so the 60fps truck blip never stutters
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const quantized = Math.round(forecastHour * 12) / 12;
    if (
      Math.abs(quantized - lastWeatherHourRef.current) < 0.04 &&
      lastWeatherHourRef.current !== -999
    ) {
      return;
    }
    lastWeatherHourRef.current = quantized;

    const next = buildHeatmapGeoJson(
      analysis,
      corridorModel,
      quantized,
      heatmapMetric
    );
    const hmSource = map.getSource('corridor-heatmap') as
      | maplibregl.GeoJSONSource
      | undefined;
    const swathSource = map.getSource('corridor-swath') as
      | maplibregl.GeoJSONSource
      | undefined;
    hmSource?.setData(next.points);
    swathSource?.setData(next.swath);
  }, [analysis, corridorModel, forecastHour, heatmapMetric, mapReady]);

  // Toggle heatmap & swath layer visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const vis = showHeatmap ? 'visible' : 'none';
    if (map.getLayer('corridor-heatmap-layer')) {
      map.setLayoutProperty('corridor-heatmap-layer', 'visibility', vis);
    }
    if (map.getLayer('corridor-swath-layer')) {
      map.setLayoutProperty('corridor-swath-layer', 'visibility', vis);
    }
  }, [showHeatmap, mapReady]);

  // Resize MapLibre smoothly when the sidebar drawer or viewport size changes
  useEffect(() => {
    const map = mapRef.current;
    const el = containerRef.current;
    if (!map || !mapReady || !el) return;
    const t = window.setTimeout(() => map.resize(), 280);
    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(el);
    return () => {
      window.clearTimeout(t);
      ro.disconnect();
    };
  }, [drawerOpen, mapReady]);

  // Toggle between Dark Vector and Satellite Imagery basemap
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const vis = mapStyleMode === 'satellite' ? 'visible' : 'none';
    if (map.getLayer('esri-satellite-layer')) {
      map.setLayoutProperty('esri-satellite-layer', 'visibility', vis);
    }
    if (map.getLayer('esri-labels-layer')) {
      map.setLayoutProperty('esri-labels-layer', 'visibility', vis);
    }
  }, [mapStyleMode, mapReady]);

  return (
    <div className="map-canvas-wrap">
      <div ref={containerRef} className="map-canvas" />
      <div className="map-top-actions">
        <div className="basemap-switch" role="group" aria-label="Map style">
          <button
            type="button"
            aria-pressed={mapStyleMode === 'dark'}
            className={`basemap-btn ${mapStyleMode === 'dark' ? 'is-active' : ''}`}
            onClick={() => setMapStyleMode('dark')}
          >
            <MapIcon size={12} aria-hidden="true" />
            Map
          </button>
          <button
            type="button"
            aria-pressed={mapStyleMode === 'satellite'}
            className={`basemap-btn ${
              mapStyleMode === 'satellite' ? 'is-active' : ''
            }`}
            onClick={() => setMapStyleMode('satellite')}
          >
            <Satellite size={12} aria-hidden="true" />
            Satellite
          </button>
        </div>

        {analysis && (
          <button
            type="button"
            className="fit-corridor-btn"
            onClick={() => fitCorridor(500)}
            title="Recenter full route corridor"
          >
            <Maximize2 size={13} aria-hidden="true" />
            Fit Corridor
          </button>
        )}
      </div>
    </div>
  );
}
