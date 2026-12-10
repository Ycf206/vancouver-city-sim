import {
  BuildingFootprint,
  CyclewayType,
  IntersectionNode,
  LatLng,
  RoadClass,
  RoadMapData,
  RoadSegment,
  RoadSignDef,
  SidewalkSegment,
  Vec2,
} from '../types/map';
import { latLngToMeters, VANCOUVER_ORIGIN } from '../world/utils/geoProjection';
import { isInsideCityOfVancouver } from '../world/utils/vancouverBoundary';

/**
 * City of Vancouver Open Data v2.1 + Official BC Address Geocoder endpoints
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
  sidewalkConditionRating: 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/sidewalk-condition-rating/records',
  bcAddressGeocoder: 'https://geocoder.api.gov.bc.ca/addresses.json',
} as const;

interface CityTurnRestrictionEntry {
  loc: string;
  lat: number;
  lng: number;
  lt?: Record<string, string>;
  rt?: Record<string, string>;
}

let cachedCityTurnRestrictions: CityTurnRestrictionEntry[] | null = null;
async function loadCityTurnRestrictions(): Promise<CityTurnRestrictionEntry[]> {
  if (cachedCityTurnRestrictions) return cachedCityTurnRestrictions;
  const data = await fetchJsonSafe<CityTurnRestrictionEntry[]>(
    '/maps/roads/vancouver-turn-restrictions.json',
    5000
  );
  cachedCityTurnRestrictions = Array.isArray(data) ? data : [];
  return cachedCityTurnRestrictions;
}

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
  source: 'bc_geocoder' | 'preset_landmark';
}

export const VANCOUVER_SYNC_AREAS: VancouverAreaPreset[] = [
  {
    id: 'broadway_macdonald',
    label: 'W Broadway & Macdonald (Kitsilano)',
    origin: { lat: 49.2640, lng: -123.1680 },
    radiusMeters: 230,
  },
  {
    id: 'point_grey_hub',
    label: '4126 Macdonald St (Point Grey / Arbutus Ridge)',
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

/** Curated City of Vancouver landmarks spanning the ENTIRE City of Vancouver (NO North Van, Richmond, Burnaby) */
export const VANCOUVER_LANDMARK_ADDRESSES: AddressSuggestion[] = [
  {
    id: 'lm_point_grey',
    fullAddress: '4126 Macdonald St (Arbutus Ridge / Point Grey 起點)',
    neighborhood: 'Arbutus Ridge / Point Grey',
    latLng: { lat: 49.2485, lng: -123.1680 },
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
    fullAddress: '1055 Robson St (Downtown Vancouver / Burrard)',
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
  {
    id: 'lm_commercial',
    fullAddress: '1700 Commercial Dr (Commercial-Broadway)',
    neighborhood: 'Grandview-Woodland',
    latLng: { lat: 49.2696, lng: -123.0695 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_kerrisdale',
    fullAddress: '2100 W 41st Ave (Kerrisdale / West Blvd)',
    neighborhood: 'Kerrisdale',
    latLng: { lat: 49.2347, lng: -123.1558 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_oakridge',
    fullAddress: '650 W 41st Ave (Oakridge / Cambie St)',
    neighborhood: 'Oakridge',
    latLng: { lat: 49.2334, lng: -123.1162 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_kits_beach',
    fullAddress: '1499 Arbutus St (Kitsilano Beach / Cornwall)',
    neighborhood: 'Kitsilano',
    latLng: { lat: 49.2734, lng: -123.1530 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_stanley_park',
    fullAddress: '1900 W Georgia St (Coal Harbour / Stanley Park 入口)',
    neighborhood: 'West End / Downtown',
    latLng: { lat: 49.2932, lng: -123.1365 },
    source: 'preset_landmark',
  },
  {
    id: 'lm_marpole',
    fullAddress: '8400 Granville St (Marpole / W 68th Ave)',
    neighborhood: 'Marpole',
    latLng: { lat: 49.2098, lng: -123.1404 },
    source: 'preset_landmark',
  },
];

const CACHE_KEY_PREFIX = 'vcs_opendata_v2_';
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

interface BCGeocoderFeature {
  type?: string;
  geometry?: {
    type?: string;
    coordinates?: [number, number];
  };
  properties?: {
    fullAddress?: string;
    siteName?: string;
    civicNumber?: string | number;
    streetName?: string;
    localityName?: string;
    matchPrecision?: string;
    score?: number;
  };
}

interface BCGeocoderResponse {
  features?: BCGeocoderFeature[];
}

/**
 * Live autocomplete search backed by the official Province of BC Address Geocoder API
 * strictly scoped to City of Vancouver ONLY (`localities=Vancouver` + exact localityName & polygon guard),
 * excluding North Vancouver, West Vancouver, Burnaby, Richmond, and UBC/UEL.
 */
export async function searchVancouverAddresses(rawQuery: string): Promise<AddressSuggestion[]> {
  const q = rawQuery.trim();
  if (!q) return VANCOUVER_LANDMARK_ADDRESSES.slice(0, 7);

  const lower = q.toLowerCase();
  const localMatches = VANCOUVER_LANDMARK_ADDRESSES.filter(
    (item) =>
      item.fullAddress.toLowerCase().includes(lower) ||
      item.neighborhood.toLowerCase().includes(lower)
  );

  const safeQ = q.replace(/['"\\]/g, ' ').trim();
  const params = new URLSearchParams({
    addressString: safeQ,
    localities: 'Vancouver',
    autoComplete: 'true',
    maxResults: '10',
    echo: 'false',
    outputSRS: '4326',
  });
  const url = `${VANCOUVER_OPENDATA_ENDPOINTS.bcAddressGeocoder}?${params.toString()}`;
  const data = await fetchJsonSafe<BCGeocoderResponse>(url, 5500);

  const remoteMatches: AddressSuggestion[] = [];
  if (data?.features) {
    data.features.forEach((feat, idx) => {
      const coords = feat.geometry?.coordinates;
      const props = feat.properties;
      if (!coords || coords.length < 2 || !props) return;
      const [lng, lat] = coords;
      if (typeof lat !== 'number' || typeof lng !== 'number') return;

      // Double-guard: strictly City of Vancouver ONLY (reject Burnaby, Richmond, North Van, West Van, UEL)
      const locality = String(props.localityName || '').trim().toLowerCase();
      if (locality !== 'vancouver') return;
      if (!isInsideCityOfVancouver(lat, lng)) return;

      const rawFull = String(props.fullAddress || '').trim();
      const cleanedFull = rawFull.replace(/,\s*Vancouver,\s*BC$/i, '').replace(/,\s*BC$/i, '').trim();
      if (!cleanedFull) return;

      const site = String(props.siteName || '').trim();
      const displayAddress =
        site && !cleanedFull.toLowerCase().includes(site.toLowerCase())
          ? `${cleanedFull} (${site})`
          : cleanedFull;

      remoteMatches.push({
        id: `bc_geo_${idx}_${lat.toFixed(5)}_${lng.toFixed(5)}`,
        fullAddress: displayAddress,
        neighborhood: 'Vancouver, BC',
        latLng: { lat, lng },
        source: 'bc_geocoder',
      });
    });
  }

  // Deduplicate & merge (official BC Address Geocoder + curated Vancouver landmarks)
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

  const [signalsData, buildingsData, bikewaysData, oneWayData, sidewalksData, cityTurnRestrictions, osmData] =
    await Promise.all([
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
      fetchJsonSafe<OpenDataResponse>(
        `${VANCOUVER_OPENDATA_ENDPOINTS.sidewalkConditionRating}?where=${whereClause}&limit=80`
      ),
      loadCityTurnRestrictions(),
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
        let best: IntersectionNode | null = null;
        let bestD = 18;
        for (const inter of intersections) {
          const d = Math.hypot(p.x - inter.x, p.z - inter.z);
          if (d < bestD) {
            bestD = d;
            best = inter;
          }
        }
        return best;
      };

      const startInter = findInter(pts[0]);
      const endInter = findInter(pts[pts.length - 1]);
      // Snap road endpoints cleanly into intersection centers so zero gaps occur!
      if (startInter) pts[0] = { x: startInter.x, z: startInter.z };
      if (endInter) pts[pts.length - 1] = { x: endInter.x, z: endInter.z };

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
        startIntersectionId: startInter?.id,
        endIntersectionId: endInter?.id,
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

  // 4b. Attach real City of Vancouver Turn Restrictions & Generate 3D Turn Prohibition Signs
  const roadSigns: RoadSignDef[] = [];
  let turnRestrictionCount = 0;
  for (const tr of cityTurnRestrictions) {
    const pt = latLngToMeters({ lat: tr.lat, lng: tr.lng }, origin);
    if (Math.hypot(pt.x, pt.z) > r + 40) continue;
    let targetInter: IntersectionNode | null = null;
    let minD = 30;
    for (const inter of intersections) {
      const d = Math.hypot(inter.x - pt.x, inter.z - pt.z);
      if (d < minD) {
        minD = d;
        targetInter = inter;
      }
    }
    if (!targetInter) continue;
    if (tr.lt && Object.keys(tr.lt).length > 0) {
      targetInter.leftRestrictions = tr.lt;
      turnRestrictionCount++;
      for (const [dir, desc] of Object.entries(tr.lt)) {
        const off = targetInter.setback + 1.5;
        const pos =
          dir === 'NB'
            ? { x: targetInter.x + off, z: targetInter.z + off, rotY: 0 }
            : dir === 'SB'
              ? { x: targetInter.x - off, z: targetInter.z - off, rotY: Math.PI }
              : dir === 'EB'
                ? { x: targetInter.x - off, z: targetInter.z + off, rotY: -Math.PI / 2 }
                : { x: targetInter.x + off, z: targetInter.z - off, rotY: Math.PI / 2 };
        roadSigns.push({
          id: `tr_l_${targetInter.id}_${dir}`,
          kind: 'no_left_turn',
          x: pos.x,
          z: pos.z,
          rotY: pos.rotY,
          label: `${dir}: ${desc}`,
        });
      }
    }
    if (tr.rt && Object.keys(tr.rt).length > 0) {
      targetInter.rightRestrictions = tr.rt;
      turnRestrictionCount++;
      for (const [dir, desc] of Object.entries(tr.rt)) {
        const off = targetInter.setback + 1.5;
        const pos =
          dir === 'NB'
            ? { x: targetInter.x + off, z: targetInter.z + off, rotY: 0 }
            : dir === 'SB'
              ? { x: targetInter.x - off, z: targetInter.z - off, rotY: Math.PI }
              : dir === 'EB'
                ? { x: targetInter.x - off, z: targetInter.z + off, rotY: -Math.PI / 2 }
                : { x: targetInter.x + off, z: targetInter.z - off, rotY: Math.PI / 2 };
        roadSigns.push({
          id: `tr_r_${targetInter.id}_${dir}`,
          kind: desc.toUpperCase().includes('NRTOR') ? 'no_right_on_red' : 'no_right_turn',
          x: pos.x,
          z: pos.z,
          rotY: pos.rotY,
          label: `${dir}: ${desc}`,
        });
      }
    }
  }

  // 4c. Parse real City of Vancouver Sidewalks (sidewalk-condition-rating API)
  const sidewalks: SidewalkSegment[] = [];
  (sidewalksData?.results ?? []).forEach((rec, idx) => {
    const geom = rec.geom as {
      geometry?: { type?: string; coordinates?: number[][] | number[][][] };
    } | undefined;
    const rawCoords = geom?.geometry?.coordinates;
    if (!rawCoords) return;
    const lines: number[][][] =
      geom?.geometry?.type === 'MultiLineString'
        ? (rawCoords as number[][][])
        : geom?.geometry?.type === 'LineString'
          ? [rawCoords as number[][]]
          : [];
    const ratingStr = String(rec.condition_rating || rec.rating || 'good').toLowerCase();
    const condition: SidewalkSegment['condition'] =
      ratingStr.includes('poor') || ratingStr.includes('bad') || ratingStr.includes('1') || ratingStr.includes('2')
        ? 'poor'
        : ratingStr.includes('fair') || ratingStr.includes('moderate') || ratingStr.includes('3')
          ? 'fair'
          : 'good';
    lines.forEach((line, lIdx) => {
      if (!Array.isArray(line) || line.length < 2) return;
      const pts = line.map((c) => latLngToMeters({ lat: c[1], lng: c[0] }, origin));
      sidewalks.push({
        id: `cov_sw_${idx}_${lIdx}`,
        points: pts,
        width: 1.9,
        condition,
      });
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
    roadSigns,
    sidewalks,
    sourceMeta: {
      source: 'live_vancouver_osm',
      fetchedAt: new Date().toISOString(),
      recordCounts: {
        streets: roads.length,
        signals: intersections.length,
        buildings: buildings.length,
        bikeways: roads.filter((rd) => rd.cycleway !== 'none').length,
        sidewalks: sidewalks.length,
        turnRestrictions: turnRestrictionCount,
      },
    },
  };

  const summary = `成功載入 ${roads.length} 條 OSM 道路、${intersections.length} 組路口、${buildings.length} 棟建築、${sidewalks.length} 條人行道、${turnRestrictionCount} 組轉彎限制`;
  try {
    localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), map, summary }));
  } catch {
    // ignore storage quota errors
  }

  return { map, summary };
}
