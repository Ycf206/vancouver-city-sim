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
 * All 8 City of Vancouver Open Data v2.1 endpoints + property-addresses autocomplete API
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
  elevationContours: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/elevation-contour-lines-1-metre-contours/records',
  propertyAddresses: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/property-addresses/records',
} as const;

export interface VancouverAreaPreset {
  id: string;
  label: string;
  origin: LatLng;
  radiusMeters: number;
}

export interface AddressSuggestion {
  id: string;
  fullAddress: string;
  neighborhood: string;
  latLng: LatLng;
  source: 'vancouver_opendata' | 'preset_landmark';
}

export const VANCOUVER_SYNC_AREAS: VancouverAreaPreset[] = [
  {
    id: 'broadway_macdonald',
    label: 'W Broadway & Macdonald (Point Grey ICBC 考區)',
    origin: { lat: 49.2640, lng: -123.1680 },
    radiusMeters: 230,
  },
  {
    id: 'icbc_point_grey',
    label: '4126 Macdonald St (ICBC Point Grey 考場)',
    origin: { lat: 49.2485, lng: -123.1680 },
    radiusMeters: 230,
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
    radiusMeters: 210,
  },
  {
    id: 'cambie_broadway',
    label: 'Cambie St & W Broadway (City Hall)',
    origin: { lat: 49.2634, lng: -123.1152 },
    radiusMeters: 220,
  },
];

/** Curated local Vancouver address landmarks for instant autocomplete & offline fallback */
export const VANCOUVER_LANDMARK_ADDRESSES: AddressSuggestion[] = [
  {
    id: 'lm_icbc_pg',
    fullAddress: '4126 Macdonald St (ICBC Point Grey 考場起點)',
    neighborhood: 'Arbutus Ridge / Point Grey',
    latLng: { lat: 49.2485, lng: -123.1680 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_pg_kinged_dunbar',
    fullAddress: '4100 Dunbar St (Dunbar & W King Edward)',
    neighborhood: 'Dunbar-Southlands',
    latLng: { lat: 49.2495, lng: -123.1856 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_pg_16th_mac',
    fullAddress: '3200 Macdonald St (W 16th Ave & Macdonald)',
    neighborhood: 'Kitsilano / Point Grey',
    latLng: { lat: 49.2572, lng: -123.1680 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_pg_33rd_mac',
    fullAddress: '4900 Macdonald St (W 33rd Ave & Macdonald)',
    neighborhood: 'Mackenzie Heights',
    latLng: { lat: 49.2422, lng: -123.1680 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_pg_arbutus_kinged',
    fullAddress: '4100 Arbutus St (Arbutus & King Edward)',
    neighborhood: 'Arbutus Ridge',
    latLng: { lat: 49.2491, lng: -123.1534 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_pg_school_pw',
    fullAddress: '2250 Eddington Dr (Prince of Wales School Zone 30)',
    neighborhood: 'Arbutus Ridge',
    latLng: { lat: 49.2454, lng: -123.1575 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_bway_mac',
    fullAddress: '2800 W Broadway (W Broadway & Macdonald St)',
    neighborhood: 'Kitsilano',
    latLng: { lat: 49.2640, lng: -123.1680 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_robson',
    fullAddress: '1055 Robson St (Downtown Vancouver)',
    neighborhood: 'Downtown',
    latLng: { lat: 49.2841, lng: -123.1235 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_cambie',
    fullAddress: '453 W 12th Ave (Vancouver City Hall / Cambie)',
    neighborhood: 'Mount Pleasant',
    latLng: { lat: 49.2608, lng: -123.1139 },
    source: 'preset_landmark',
  },
];

const CACHE_KEY_PREFIX = 'vds_opendata_v2_';
const CACHE_TTL_MS = 1000 * 60 * 60 * 12;

function buildGeoDistanceWhere(origin: LatLng, radiusM: number): string {
  return encodeURIComponent(
    `within_distance(geom, geom'POINT(${origin.lng} ${origin.lat})', ${radiusM}m)`
  );
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 11000): Promise<T | null> {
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

/**
 * Live autocomplete search backed by City of Vancouver Open Data `property-addresses/records`
 * merged with curated Vancouver ICBC / Kitsilano / Downtown suggestions for instant feedback.
 */
export async function searchVancouverAddresses(rawQuery: string): Promise<AddressSuggestion[]> {
  const q = rawQuery.trim();
  if (!q) return VANCOUVER_LANDMARK_ADDRESSES.slice(0, 6);

  const lower = q.toLowerCase();
  const localMatches = VANCOUVER_LANDMARK_ADDRESSES.filter(
    (item) =>
      item.fullAddress.toLowerCase().includes(lower) ||
      item.neighborhood.toLowerCase().includes(lower)
  );

  // Query official City of Vancouver property-addresses v2.1 API
  const safeQ = q.replace(/['"\\]/g, ' ').trim();
  const where = encodeURIComponent(`search(full_address, '${safeQ}')`);
  const url = `${VANCOUVER_OPENDATA_ENDPOINTS.propertyAddresses}?where=${where}&limit=8`;
  const data = await fetchJsonSafe<OpenDataResponse>(url, 5500);

  const remoteMatches: AddressSuggestion[] = [];
  if (data?.results) {
    data.results.forEach((rec, idx) => {
      const gp = rec.geo_point_2d as { lat?: number; lon?: number } | undefined;
      if (!gp || typeof gp.lat !== 'number' || typeof gp.lon !== 'number') return;
      const civic = String(rec.civic_number || '').trim();
      const street = String(rec.std_street || rec.street_name || '').trim();
      const full = String(rec.full_address || `${civic} ${street}`).trim();
      if (!full) return;
      const area = String(rec.geo_local_area || 'Vancouver, BC');
      remoteMatches.push({
        id: `cov_addr_${idx}_${civic}_${street}`,
        fullAddress: full,
        neighborhood: area,
        latLng: { lat: gp.lat, lng: gp.lon },
        source: 'vancouver_opendata',
      });
    });
  }

  // Deduplicate & merge (remote official Vancouver OpenData + local landmarks)
  const combined = [...remoteMatches, ...localMatches];
  const seen = new Set<string>();
  return combined
    .filter((item) => {
      const key = item.fullAddress.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 8);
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
 * Fetches live City of Vancouver Open Data (Traffic Signals, Building Footprints, Bikeways,
 * One-Way Streets, Right-of-Way Widths) combined with OpenStreetMap Overpass API road geometry,
 * merges shared OSM road junctions with Vancouver signals, and caches in localStorage.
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

  const dLat = r / 110574;
  const dLng = r / (111320 * Math.cos((origin.lat * Math.PI) / 180));
  const bbox = `${(origin.lat - dLat).toFixed(5)},${(origin.lng - dLng).toFixed(5)},${(origin.lat + dLat).toFixed(5)},${(origin.lng + dLng).toFixed(5)}`;

  const overpassQuery = `[out:json][timeout:14];(way["highway"~"^(primary|secondary|tertiary|residential|unclassified)$"](${bbox}););out body;>;out skel qt;`;
  const overpassUrl = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(overpassQuery)}`;

  const [signalsData, buildingsData, bikewaysData, oneWayData, osmData] = await Promise.all([
    fetchJsonSafe<OpenDataResponse>(
      `${VANCOUVER_OPENDATA_ENDPOINTS.trafficSignals}?where=${whereClause}&limit=35`
    ),
    fetchJsonSafe<OpenDataResponse>(
      `${VANCOUVER_OPENDATA_ENDPOINTS.buildingFootprints}?where=${whereClause}&limit=55`
    ),
    fetchJsonSafe<OpenDataResponse>(
      `${VANCOUVER_OPENDATA_ENDPOINTS.bikeways}?where=${whereClause}&limit=30`
    ),
    fetchJsonSafe<OpenDataResponse>(
      `${VANCOUVER_OPENDATA_ENDPOINTS.oneWayStreets}?where=${whereClause}&limit=30`
    ),
    fetchJsonSafe<OverpassResponse>(overpassUrl, 13000),
  ]);

  // 1. Parse Traffic Signals from City of Vancouver Open Data
  const intersections: IntersectionNode[] = [];
  const signalRecords = signalsData?.results ?? [];
  signalRecords.forEach((rec, idx) => {
    const gp = rec.geo_point_2d as { lat?: number; lon?: number } | undefined;
    if (!gp || typeof gp.lat !== 'number' || typeof gp.lon !== 'number') return;
    const pt = latLngToMeters({ lat: gp.lat, lng: gp.lon }, origin);
    const locName = String(rec.location || `Signal #${idx + 1}`);
    const typeStr = String(rec.type || 'Traffic Signal');
    const isPed = typeStr.toLowerCase().includes('pedestrian');
    const parts = locName
      .split(/&|and|\//i)
      .map((s) => s.trim())
      .filter(Boolean);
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

  // 2. Collect Vancouver OpenData Bikeway & One-way Street names for semantic enrichment
  const bikewayNames = new Set<string>();
  (bikewaysData?.results ?? []).forEach((rec) => {
    const bn = String(rec.bikeway_name || rec.street_name || '').toLowerCase();
    if (bn) bikewayNames.add(bn);
  });
  const oneWayNames = new Set<string>();
  (oneWayData?.results ?? []).forEach((rec) => {
    const sn = String(rec.name || rec.hblock || '').toLowerCase();
    if (sn) oneWayNames.add(sn);
  });

  // 3. Parse OSM roads and detect shared junction nodes automatically!
  const roads: RoadSegment[] = [];
  const nodeMap = new Map<number, LatLng>();
  const nodeWayCount = new Map<number, { count: number; names: Set<string>; pt: Vec2 }>();

  if (osmData?.elements) {
    for (const el of osmData.elements) {
      if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
        nodeMap.set(el.id, { lat: el.lat, lng: el.lon });
      }
    }

    // Count shared nodes across different named ways to synthesize Stop-Sign / Uncontrolled intersections
    for (const el of osmData.elements) {
      if (el.type !== 'way' || !el.nodes || !el.tags) continue;
      const wName = el.tags.name || 'Vancouver St';
      for (const nid of el.nodes) {
        const ll = nodeMap.get(nid);
        if (!ll) continue;
        const cur = nodeWayCount.get(nid);
        if (cur) {
          cur.count++;
          cur.names.add(wName);
        } else {
          nodeWayCount.set(nid, { count: 1, names: new Set([wName]), pt: latLngToMeters(ll, origin) });
        }
      }
    }

    // Add shared OSM junction intersections (where no Vancouver Traffic Signal is already nearby)
    let osmInterIdx = 0;
    for (const info of nodeWayCount.values()) {
      if (info.count >= 2 && info.names.size >= 2) {
        const alreadyHasSignal = intersections.some(
          (i) => Math.hypot(i.x - info.pt.x, i.z - info.pt.z) < 20
        );
        if (!alreadyHasSignal && osmInterIdx < 16) {
          const arr = Array.from(info.names);
          intersections.push({
            id: `osm_int_${osmInterIdx++}`,
            name: `${arr[0]} & ${arr[1]}`,
            x: info.pt.x,
            z: info.pt.z,
            setback: 8.5,
            controlType: 'all_way_stop',
            signalTypeLabel: 'OSM Junction (Stop Controlled)',
            streetNames: [arr[0], arr[1]],
          });
        }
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
      const lower = name.toLowerCase();
      let oneway = el.tags.oneway === 'yes' || el.tags.oneway === '1';
      if (!oneway) {
        for (const ow of oneWayNames) {
          if (ow.length > 3 && lower.includes(ow)) {
            oneway = true;
            break;
          }
        }
      }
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
        for (const bn of bikewayNames) {
          if (bn.length > 3 && (lower.includes(bn) || bn.includes(lower))) {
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

  // Snap spawn cleanly onto the nearest road segment right next to the searched address origin (0,0)
  let bestSpawnPt: Vec2 = { x: 0, z: 0 };
  let bestSpawnRotY = -Math.PI / 2;
  let minOriginDist = Infinity;

  for (const rItem of roads) {
    for (let i = 0; i < rItem.points.length - 1; i++) {
      const a = rItem.points[i];
      const b = rItem.points[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      if (lenSq < 4) continue;
      const t = Math.max(0.15, Math.min(0.85, (-a.x * abx - a.z * abz) / lenSq));
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const d = Math.hypot(px, pz);
      if (d < minOriginDist) {
        minOriginDist = d;
        const len = Math.sqrt(lenSq);
        const tx = abx / len;
        const tz = abz / len;
        const nx = -tz;
        const nz = tx;
        const laneOff = rItem.oneway ? 0 : 1.75;
        bestSpawnPt = { x: px + nx * laneOff, z: pz + nz * laneOff };
        bestSpawnRotY = Math.atan2(-tx, -tz);
      }
    }
  }

  const map: RoadMapData = {
    id: `live_${area.id}`,
    title: `實時溫哥華街區: ${area.label}`,
    description: `由 City of Vancouver Open Data v2.1 與 OpenStreetMap Overpass API 即時合併生成的 3D 實景路段。`,
    origin,
    spawn: {
      x: bestSpawnPt.x,
      z: bestSpawnPt.z,
      rotationY: bestSpawnRotY,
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

  const summary = `成功載入 ${roads.length} 條 OSM 道路、${intersections.length} 組路口/交通燈、${buildings.length} 棟建築物`;
  try {
    localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), map, summary }));
  } catch {
    // ignore storage quota errors
  }

  return { map, summary };
}
