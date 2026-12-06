import {
  BuildingFootprint,
  CyclewayType,
  IntersectionNode,
  LatLng,
  RoadClass,
  RoadMapData,
  RoadSegment,
  Vec2,
} from '../types/map';
import { latLngToMeters, VANCOUVER_ORIGIN } from '../utils/geoProjection';

/**
 * All 8 City of Vancouver Open Data v2.1 endpoints specified in the design doc,
 * plus property-addresses reserved for future address-search teleport.
 */
export const VANCOUVER_OPENDATA_ENDPOINTS = {
  publicStreets: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/public-streets/records',
  oneWayStreets: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/one-way-streets/records',
  lanes: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/lanes/records',
  bikeways: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/bikeways/records',
  trafficSignals: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/traffic-signals/records',
  buildingFootprints: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/building-footprints-2015/records',
  nonCityStreets: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/non-city-streets/records',
  rightOfWayWidths: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/right-of-way-widths/records',
  propertyAddresses: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/property-addresses/records',
} as const;

export interface VancouverAreaPreset {
  id: string;
  label: string;
  origin: LatLng;
  radiusMeters: number;
}

export const VANCOUVER_SYNC_AREAS: VancouverAreaPreset[] = [
  {
    id: 'broadway_macdonald',
    label: 'W Broadway & Macdonald (Point Grey ICBC)',
    origin: { lat: 49.2640, lng: -123.1680 },
    radiusMeters: 220,
  },
  {
    id: 'kingsway_knight',
    label: 'Kingsway & Knight St (East Van)',
    origin: { lat: 49.2508, lng: -123.0764 },
    radiusMeters: 220,
  },
  {
    id: 'robson_burrard',
    label: 'Robson & Burrard (Downtown Vancouver)',
    origin: { lat: 49.2834, lng: -123.1216 },
    radiusMeters: 200,
  },
];

const CACHE_KEY_PREFIX = 'vds_opendata_v1_';
const CACHE_TTL_MS = 1000 * 60 * 60 * 12; // 12h local cache to protect API quotas

function buildGeoDistanceWhere(origin: LatLng, radiusM: number): string {
  return encodeURIComponent(
    `within_distance(geom, geom'POINT(${origin.lng} ${origin.lat})', ${radiusM}m)`
  );
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 10000): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

interface OpenDataResponse {
  results?: Array<Record<string, unknown>>;
}

interface OverpassResponse {
  elements?: Array<{
    type: 'node' | 'way';
    id: number;
    lat?: number;
    lon?: number;
    nodes?: number[];
    tags?: Record<string, string>;
  }>;
}

function mapOsmHighway(hw?: string, oneway?: boolean): RoadClass {
  if (oneway) return 'oneway';
  if (hw === 'primary' || hw === 'trunk') return 'primary';
  if (hw === 'secondary') return 'secondary';
  if (hw === 'tertiary') return 'tertiary';
  return 'residential';
}

function mapOsmCycleway(tags: Record<string, string>): CyclewayType {
  const cw = tags['cycleway'] || tags['cycleway:right'] || tags['cycleway:both'] || '';
  if (cw === 'track' || cw === 'separate') return 'protected';
  if (cw === 'lane') return 'lane';
  if (cw === 'shared_lane') return 'shared';
  return 'none';
}

/**
 * Fetches live City of Vancouver Open Data (Traffic Signals, Building Footprints, Bikeways, Public Streets)
 * combined with OpenStreetMap Overpass API road geometry + lane semantics, converts WGS84 -> 3D meters,
 * and caches locally in localStorage.
 */
export async function fetchLiveVancouverBlock(
  area: VancouverAreaPreset = VANCOUVER_SYNC_AREAS[0],
  forceRefresh = false
): Promise<{ map: RoadMapData; summary: string }> {
  const cacheKey = `${CACHE_KEY_PREFIX}${area.id}`;
  if (!forceRefresh) {
    try {
      const cachedRaw = localStorage.getItem(cacheKey);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as { savedAt: number; map: RoadMapData; summary: string };
        if (Date.now() - parsed.savedAt < CACHE_TTL_MS && parsed.map.roads.length > 0) {
          return { map: parsed.map, summary: `${parsed.summary} (快取讀取)` };
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  const origin = area.origin || VANCOUVER_ORIGIN;
  const r = area.radiusMeters;
  const whereClause = buildGeoDistanceWhere(origin, r);

  // Bounding box for Overpass API
  const dLat = r / 110574;
  const dLng = r / (111320 * Math.cos((origin.lat * Math.PI) / 180));
  const bbox = `${(origin.lat - dLat).toFixed(5)},${(origin.lng - dLng).toFixed(5)},${(origin.lat + dLat).toFixed(5)},${(origin.lng + dLng).toFixed(5)}`;

  const overpassQuery = `[out:json][timeout:12];(way["highway"~"^(primary|secondary|tertiary|residential|unclassified)$"](${bbox}););out body;>;out skel qt;`;
  const overpassUrl = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(overpassQuery)}`;

  const [signalsData, buildingsData, bikewaysData, osmData] = await Promise.all([
    fetchJsonSafe<OpenDataResponse>(
      `${VANCOUVER_OPENDATA_ENDPOINTS.trafficSignals}?where=${whereClause}&limit=30`
    ),
    fetchJsonSafe<OpenDataResponse>(
      `${VANCOUVER_OPENDATA_ENDPOINTS.buildingFootprints}?where=${whereClause}&limit=45`
    ),
    fetchJsonSafe<OpenDataResponse>(
      `${VANCOUVER_OPENDATA_ENDPOINTS.bikeways}?where=${whereClause}&limit=25`
    ),
    fetchJsonSafe<OverpassResponse>(overpassUrl, 12000),
  ]);

  // 1. Parse Traffic Signals from Vancouver Open Data
  const intersections: IntersectionNode[] = [];
  const signalRecords = signalsData?.results ?? [];
  signalRecords.forEach((rec, idx) => {
    const gp = rec.geo_point_2d as { lat?: number; lon?: number } | undefined;
    if (!gp || typeof gp.lat !== 'number' || typeof gp.lon !== 'number') return;
    const pt = latLngToMeters({ lat: gp.lat, lng: gp.lon }, origin);
    const locName = String(rec.location || `Signal #${idx + 1}`);
    const typeStr = String(rec.type || 'Traffic Signal');
    const isPed = typeStr.toLowerCase().includes('pedestrian');
    const parts = locName.split(/&|and|\//i).map((s) => s.trim()).filter(Boolean);
    intersections.push({
      id: `cov_sig_${idx}`,
      name: locName,
      x: pt.x,
      z: pt.z,
      setback: 9.5,
      controlType: isPed ? 'pedestrian_signal' : 'traffic_signal',
      signalTypeLabel: typeStr,
      latLng: { lat: gp.lat, lng: gp.lon },
      streetNames: [parts[0] || locName, parts[1] || 'VANCOUVER ST'],
    });
  });

  // 2. Parse Bikeway names from Vancouver Open Data
  const bikewayNames = new Set<string>();
  (bikewaysData?.results ?? []).forEach((rec) => {
    const bn = String(rec.bikeway_name || rec.street_name || '').toLowerCase();
    if (bn) bikewayNames.add(bn);
  });

  // 3. Parse OSM roads with lane semantics
  const roads: RoadSegment[] = [];
  const nodeMap = new Map<number, LatLng>();
  if (osmData?.elements) {
    for (const el of osmData.elements) {
      if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
        nodeMap.set(el.id, { lat: el.lat, lng: el.lon });
      }
    }
    let roadIdx = 0;
    for (const el of osmData.elements) {
      if (el.type !== 'way' || !el.nodes || el.nodes.length < 2 || !el.tags) continue;
      const pts: Vec2[] = [];
      for (const nid of el.nodes) {
        const ll = nodeMap.get(nid);
        if (ll) pts.push(latLngToMeters(ll, origin));
      }
      if (pts.length < 2) continue;

      const name = el.tags.name || `Vancouver St #${roadIdx + 1}`;
      const oneway = el.tags.oneway === 'yes' || el.tags.oneway === '1';
      const highway = mapOsmHighway(el.tags.highway, oneway);
      const parsedLanes = parseInt(el.tags.lanes || '', 10);
      const defaultLanes = highway === 'primary' || highway === 'secondary' ? 4 : 2;
      const lanes = Number.isFinite(parsedLanes) && parsedLanes >= 1 ? Math.min(6, parsedLanes) : defaultLanes;
      const lf = parseInt(el.tags['lanes:forward'] || '', 10);
      const lb = parseInt(el.tags['lanes:backward'] || '', 10);
      const lanesForward = oneway
        ? lanes
        : Number.isFinite(lf)
          ? lf
          : Math.ceil(lanes / 2);
      const lanesBackward = oneway
        ? 0
        : Number.isFinite(lb)
          ? lb
          : Math.max(1, lanes - lanesForward);

      let cycleway = mapOsmCycleway(el.tags);
      if (cycleway === 'none') {
        const lower = name.toLowerCase();
        for (const bn of bikewayNames) {
          if (lower.includes(bn) || bn.includes(lower)) {
            cycleway = 'lane';
            break;
          }
        }
      }

      const maxspeedNum = parseInt(el.tags.maxspeed || '', 10);
      const speedLimitKmh = Number.isFinite(maxspeedNum)
        ? maxspeedNum
        : highway === 'residential' || cycleway !== 'none'
          ? 30
          : 50;

      // Match endpoints to nearest Vancouver signal intersection within 18m
      const findInter = (p: Vec2) => {
        for (const inter of intersections) {
          if (Math.hypot(p.x - inter.x, p.z - inter.z) < 18) return inter.id;
        }
        return undefined;
      };

      roads.push({
        id: `osm_way_${el.id}_${roadIdx++}`,
        name,
        highway,
        oneway,
        lanes,
        lanesForward,
        lanesBackward,
        laneWidth: 3.4,
        speedLimitKmh,
        cycleway,
        points: pts,
        startIntersectionId: findInter(pts[0]),
        endIntersectionId: findInter(pts[pts.length - 1]),
        streetParking: highway === 'residential',
      });
    }
  }

  // 4. Parse Building Footprints (with height data!) from Vancouver Open Data
  const buildings: BuildingFootprint[] = [];
  const palette: Array<{ style: BuildingFootprint['style']; color: string }> = [
    { style: 'glass', color: '#4c758a' },
    { style: 'brick', color: '#8f4f3f' },
    { style: 'concrete', color: '#64748b' },
    { style: 'wood_vancouver', color: '#7c624c' },
  ];
  (buildingsData?.results ?? []).forEach((rec, idx) => {
    const geom = rec.geom as {
      geometry?: { type?: string; coordinates?: number[][][] | number[][][][] };
    } | undefined;
    const rawCoords = geom?.geometry?.coordinates;
    if (!rawCoords) return;

    const ring =
      geom?.geometry?.type === 'MultiPolygon'
        ? (rawCoords as number[][][][])[0]?.[0]
        : (rawCoords as number[][][])[0];
    if (!ring || ring.length < 3) return;

    const polygon: Vec2[] = ring
      .slice(0, -1)
      .map((c) => latLngToMeters({ lat: c[1], lng: c[0] }, origin));
    if (polygon.length < 3) return;

    const rawH = Number(rec.hgt_agl || rec.height || 0);
    const height = rawH > 3 && rawH < 120 ? rawH : 8 + (idx % 4) * 5;
    const look = palette[idx % palette.length];
    buildings.push({
      id: `cov_bldg_${idx}`,
      polygon,
      height,
      style: height > 18 ? 'glass' : look.style,
      color: look.color,
    });
  });

  if (roads.length < 2) {
    throw new Error('未能從 Overpass / Vancouver Open Data 取得足夠道路資料（可能網路受限或限流）');
  }

  // Pick a safe road spawn point near the origin
  const bestSpawnRoad = roads.reduce((best, rItem) => {
    const mid = rItem.points[Math.floor(rItem.points.length / 2)];
    const d = Math.hypot(mid.x, mid.z);
    const bestMid = best.points[Math.floor(best.points.length / 2)];
    return d < Math.hypot(bestMid.x, bestMid.z) ? rItem : best;
  }, roads[0]);

  const p0 = bestSpawnRoad.points[0];
  const p1 = bestSpawnRoad.points[1];
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const len = Math.hypot(dx, dz) || 1;
  const tx = dx / len;
  const tz = dz / len;
  const nx = -tz;
  const nz = tx;
  const spawnRotY = Math.atan2(-tx, -tz);

  const map: RoadMapData = {
    id: `live_${area.id}`,
    title: `實時溫哥華街區: ${area.label}`,
    description: `由 City of Vancouver Open Data v2.1 與 OpenStreetMap Overpass API 即時合併生成的 3D 實景路段。`,
    origin,
    spawn: {
      x: (p0.x + p1.x) / 2 + nx * 1.75,
      z: (p0.z + p1.z) / 2 + nz * 1.75,
      rotationY: spawnRotY,
    },
    roads,
    intersections,
    buildings,
    parkedCars: [],
    sourceMeta: {
      source: 'live_vancouver_osm',
      fetchedAt: new Date().toISOString(),
      recordCounts: {
        streets: roads.length,
        signals: intersections.length,
        buildings: buildings.length,
        bikeways: roads.filter((rd) => rd.cycleway !== 'none').length,
      },
    },
  };

  const summary = `成功載入 ${roads.length} 條 OSM 道路、${intersections.length} 組溫哥華交通燈、${buildings.length} 棟建築物`;
  try {
    localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), map, summary }));
  } catch {
    // ignore storage quota errors
  }

  return { map, summary };
}
