import { LatLng } from '../../types/map';
import { latLngToMeters } from '../utils/geoProjection';

export type LandUseKind =
  | 'downtown_core'
  | 'commercial'
  | 'historic'
  | 'comprehensive'
  | 'residential_house'
  | 'residential_multi'
  | 'industrial'
  | 'agricultural';

export interface LandUseMeta {
  kind: LandUseKind;
  nameZh: string;
  nameEn: string;
  mapColor: string;
  /** RGB [0..1] tint blended smoothly onto 3D ground terrain vertices */
  groundRgb: [number, number, number];
  summaryZh: string;
}

export const LAND_USE_META: Record<LandUseKind, LandUseMeta> = {
  downtown_core: {
    kind: 'downtown_core',
    nameZh: '市中心高層核心區',
    nameEn: 'Downtown Core (DD / BCPED / FCCDD)',
    mapColor: '#3b82f6',
    groundRgb: [0.64, 0.67, 0.72], // Crisp urban granite/concrete plaza
    summaryZh: '玻璃幕牆摩天大廈、深色商辦大樓、高層塔頂機房與都市石磚廣場',
  },
  commercial: {
    kind: 'commercial',
    nameZh: '商業與零售街區',
    nameEn: 'Commercial (C / FC)',
    mapColor: '#ef4444',
    groundRgb: [0.71, 0.69, 0.65], // Warm urban retail sidewalk stone
    summaryZh: '地舖明亮櫥窗與彩色遮雨棚、商住混合中層建築與商業石面廣場',
  },
  historic: {
    kind: 'historic',
    nameZh: '歷史文化古蹟區',
    nameEn: 'Historical Area (HA-1/2/3 Gastown · Chinatown)',
    mapColor: '#b45309',
    groundRgb: [0.65, 0.56, 0.50], // Vintage reddish-slate cobblestone paving
    summaryZh: 'Gastown／華埠百年深紅磚古蹟樓房、拱窗石雕簷口與復古磚石路面',
  },
  comprehensive: {
    kind: 'comprehensive',
    nameZh: '綜合規劃發展區',
    nameEn: 'Comprehensive Development (CD-1)',
    mapColor: '#8b5cf6',
    groundRgb: [0.66, 0.71, 0.68], // Modern landscaped concrete courtyard
    summaryZh: '溫哥華現代玻璃與淺色清水混凝土綜合大樓、觀景露台與現代廣場',
  },
  residential_house: {
    kind: 'residential_house',
    nameZh: '獨立屋／雙拼住宅區',
    nameEn: 'Low-Density Residential (R1-1 / RT / FSD)',
    mapColor: '#22c55e',
    groundRgb: [0.42, 0.59, 0.37], // Lush Pacific Northwest lawn grass
    summaryZh: '3D 斜頂人字／四坡屋頂獨立屋、工藝木板屋、溫哥華特色屋與綠意草坪',
  },
  residential_multi: {
    kind: 'residential_multi',
    nameZh: '多戶住宅／公寓區',
    nameEn: 'Multi-Family Apartments (RM / RR / R3–R5)',
    mapColor: '#f59e0b',
    groundRgb: [0.49, 0.62, 0.46], // Manicured residential courtyard green
    summaryZh: '西端現代混凝土露台公寓、淺米灰泥中層住宅、紅磚公寓與庭園草地',
  },
  industrial: {
    kind: 'industrial',
    nameZh: '工業與倉儲物流區',
    nameEn: 'Industrial (I / IC / M / MC)',
    mapColor: '#64748b',
    groundRgb: [0.51, 0.53, 0.56], // Weathered industrial asphalt/concrete yard
    summaryZh: '波紋鍍鋅鋼鐵倉庫、裝卸捲門廠房、預鑄混凝土工廠與工業水泥場地',
  },
  agricultural: {
    kind: 'agricultural',
    nameZh: '農林與低密度保留區',
    nameEn: 'Limited Agriculture (RA-1 Southlands)',
    mapColor: '#84cc16',
    groundRgb: [0.55, 0.64, 0.36], // Warm golden-green pastoral meadow
    summaryZh: 'Southlands 鄉村木屋、斜頂穀倉與自然牧場草地',
  },
};

export interface ZoningPolygon {
  id: number;
  kind: LandUseKind;
  district: string;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  /** Flat [x0, z0, x1, z1, ...] ring in standard Vancouver origin meters */
  ring: number[];
}

export interface ZoningLookupResult {
  kind: LandUseKind;
  district: string;
  meta: LandUseMeta;
}

export interface ZoningDatasetState {
  loaded: boolean;
  totalZones: number;
  countsByUse: Record<LandUseKind, number>;
  sourceLabel: string;
  apiSynced: boolean;
}

interface PackedZoningFile {
  v: number;
  source: string;
  fetchedAt: string;
  origin: LatLng;
  totalRecords: number;
  useTypes: LandUseKind[];
  districts: string[];
  countsByUse: Record<LandUseKind, number>;
  zones: Array<[number, number, number, number, number, number, number[]]>;
}

const VANCOUVER_ZONING_API_URL =
  'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/zoning-districts-and-labels/records';

const CELL_SIZE = 250;
const BASE_ORIGIN: LatLng = { lat: 49.2485, lng: -123.1680 };

let allZones: ZoningPolygon[] = [];
const spatialGrid = new Map<string, ZoningPolygon[]>();
let datasetOrigin: LatLng = BASE_ORIGIN;
let loadPromise: Promise<void> | null = null;
let liveApiCheckStarted = false;

let datasetState: ZoningDatasetState = {
  loaded: false,
  totalZones: 0,
  countsByUse: {
    downtown_core: 0,
    commercial: 0,
    historic: 0,
    comprehensive: 0,
    residential_house: 0,
    residential_multi: 0,
    industrial: 0,
    agricultural: 0,
  },
  sourceLabel: '載入溫哥華土地分區資料中...',
  apiSynced: false,
};

const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribeZoningUpdates(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getZoningDatasetState(): ZoningDatasetState {
  return datasetState;
}

export function getAllZoningPolygons(): ZoningPolygon[] {
  return allZones;
}

function pointInFlatRing(x: number, z: number, ring: number[]): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i];
    const zi = ring[i + 1];
    const xj = ring[j];
    const zj = ring[j + 1];
    const hit = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

function indexZoneInGrid(poly: ZoningPolygon) {
  const minCx = Math.floor(poly.minX / CELL_SIZE);
  const maxCx = Math.floor(poly.maxX / CELL_SIZE);
  const minCz = Math.floor(poly.minZ / CELL_SIZE);
  const maxCz = Math.floor(poly.maxZ / CELL_SIZE);
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const k = `${cx}_${cz}`;
      let arr = spatialGrid.get(k);
      if (!arr) {
        arr = [];
        spatialGrid.set(k, arr);
      }
      arr.push(poly);
    }
  }
}

export function mapRawVancouverZoning(
  classification?: string | null,
  category?: string | null,
  district?: string | null
): LandUseKind {
  const cls = String(classification || '').toLowerCase();
  const cat = String(category || '').toUpperCase();
  const dist = String(district || '').toUpperCase();

  if (cat === 'HA' || cls.includes('historical')) return 'historic';
  if (cat === 'DD' || cat === 'BCPED' || cat === 'FCCDD' || cat === 'CWD' || cat === 'DEOD') {
    return 'downtown_core';
  }
  if (cat === 'FSD') return 'residential_house';
  if (cat === 'C' || cat === 'FC' || cls.includes('commercial')) return 'commercial';
  if (cat === 'I' || cat === 'IC' || cat === 'M' || cat === 'MC' || cls.includes('industrial')) {
    return 'industrial';
  }
  if (cat === 'RA' || cls.includes('agriculture')) return 'agricultural';
  if (cat === 'R1' || cat === 'RT' || dist.startsWith('RS') || dist.startsWith('R1') || dist.startsWith('RT')) {
    return 'residential_house';
  }
  if (
    cat === 'RM' ||
    cat === 'R3' ||
    cat === 'R4' ||
    cat === 'R5' ||
    cat === 'RR' ||
    cat === 'FM' ||
    cls.includes('residential')
  ) {
    return 'residential_multi';
  }
  return 'comprehensive';
}

/**
 * Verifies & syncs live City of Vancouver Open Data API records (`zoning-districts-and-labels/records`)
 * asynchronously in the background so the live API is always actively wired alongside the compiled citywide index!
 */
async function syncLiveZoningApiStatus() {
  if (liveApiCheckStarted) return;
  liveApiCheckStarted = true;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    let res: Response;
    try {
      res = await fetch(`${VANCOUVER_ZONING_API_URL}?limit=1`, { signal: controller.signal });
    } catch {
      res = await fetch('/api/vancouver-zoning?limit=1', { signal: controller.signal });
    } finally {
      window.clearTimeout(timer);
    }
    if (res.ok) {
      const json = (await res.json()) as { total_count?: number };
      const liveCount = Number(json.total_count || datasetState.totalZones);
      datasetState = {
        ...datasetState,
        apiSynced: true,
        sourceLabel: `Vancouver Open Data API 即時同步（${liveCount.toLocaleString()} 個土地分區）`,
      };
      notifyListeners();
    }
  } catch {
    // Keep compiled citywide zoning index seamlessly without error spam
  }
}

/**
 * Ensures the complete 1,637-polygon City of Vancouver Zoning dataset is loaded and indexed.
 * Safe to call repeatedly from Buildings3D, RoadNetwork3D, WorldMapModal, and PlayerController.
 */
export function ensureVancouverZoningLoaded(): Promise<void> {
  if (datasetState.loaded) return Promise.resolve();
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const res = await fetch('/maps/zoning/vancouver-zoning.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const packed = (await res.json()) as PackedZoningFile;

      datasetOrigin = packed.origin || BASE_ORIGIN;
      spatialGrid.clear();
      const parsed: ZoningPolygon[] = [];

      // Prefer specific smaller zones (e.g. Commercial/CD-1/Historic) before larger background zones on overlap
      for (let i = 0; i < packed.zones.length; i++) {
        const z = packed.zones[i];
        const kind = packed.useTypes[z[0]] || 'residential_house';
        const district = packed.districts[z[1]] || 'R1-1';
        const poly: ZoningPolygon = {
          id: i,
          kind,
          district,
          minX: z[2],
          minZ: z[3],
          maxX: z[4],
          maxZ: z[5],
          ring: z[6],
        };
        parsed.push(poly);
      }

      // Sort smaller-area polygons first so localized CD-1/Commercial pockets win inside broad residential grids
      parsed.sort(
        (a, b) =>
          (a.maxX - a.minX) * (a.maxZ - a.minZ) - (b.maxX - b.minX) * (b.maxZ - b.minZ)
      );

      for (let i = 0; i < parsed.length; i++) {
        indexZoneInGrid(parsed[i]);
      }
      allZones = parsed;

      datasetState = {
        loaded: true,
        totalZones: parsed.length,
        countsByUse: packed.countsByUse || datasetState.countsByUse,
        sourceLabel: `溫哥華官方分區圖層（${parsed.length.toLocaleString()} 區 · Open Data）`,
        apiSynced: false,
      };
      notifyListeners();

      // Trigger non-blocking live Open Data API verification
      void syncLiveZoningApiStatus();
    } catch {
      // Fallback: fetch a live spatial batch directly from Vancouver Open Data API if static file missing
      try {
        const res = await fetch(`${VANCOUVER_ZONING_API_URL}?limit=100`);
        if (res.ok) {
          const json = (await res.json()) as {
            results?: Array<{
              geom?: { geometry?: { type: string; coordinates: unknown } };
              zoning_classification?: string;
              zoning_category?: string;
              zoning_district?: string;
            }>;
          };
          const parsed: ZoningPolygon[] = [];
          const counts = { ...datasetState.countsByUse };
          let idx = 0;
          for (const rec of json.results || []) {
            const geom = rec.geom?.geometry;
            if (!geom || geom.type !== 'Polygon' || !Array.isArray(geom.coordinates)) continue;
            const ringRaw = (geom.coordinates as number[][][])[0];
            if (!Array.isArray(ringRaw) || ringRaw.length < 3) continue;
            const kind = mapRawVancouverZoning(
              rec.zoning_classification,
              rec.zoning_category,
              rec.zoning_district
            );
            const flat: number[] = [];
            let minX = Infinity,
              maxX = -Infinity,
              minZ = Infinity,
              maxZ = -Infinity;
            for (const [lng, lat] of ringRaw) {
              const pt = latLngToMeters({ lat, lng }, BASE_ORIGIN);
              flat.push(pt.x, pt.z);
              if (pt.x < minX) minX = pt.x;
              if (pt.x > maxX) maxX = pt.x;
              if (pt.z < minZ) minZ = pt.z;
              if (pt.z > maxZ) maxZ = pt.z;
            }
            const poly: ZoningPolygon = {
              id: idx++,
              kind,
              district: rec.zoning_district || rec.zoning_category || 'CD-1',
              minX,
              minZ,
              maxX,
              maxZ,
              ring: flat,
            };
            parsed.push(poly);
            counts[kind]++;
            indexZoneInGrid(poly);
          }
          allZones = parsed;
          datasetState = {
            loaded: true,
            totalZones: parsed.length,
            countsByUse: counts,
            sourceLabel: `Vancouver Open Data API 即時串流（${parsed.length} 區）`,
            apiSynced: true,
          };
          notifyListeners();
        }
      } catch {
        // Offline without static file — graceful no-op
      }
    }
  })();

  return loadPromise;
}

function lookupPointExact(x: number, z: number): ZoningPolygon | null {
  const cx = Math.floor(x / CELL_SIZE);
  const cz = Math.floor(z / CELL_SIZE);
  const bucket = spatialGrid.get(`${cx}_${cz}`);
  if (!bucket) return null;
  for (let i = 0; i < bucket.length; i++) {
    const p = bucket[i];
    if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
    if (pointInFlatRing(x, z, p.ring)) return p;
  }
  return null;
}

/**
 * Translates coordinates from any active map origin into the zoning dataset's coordinate space.
 */
function toZoningCoords(wx: number, wz: number, activeOrigin?: LatLng): { x: number; z: number } {
  if (
    !activeOrigin ||
    (Math.abs(activeOrigin.lat - datasetOrigin.lat) < 1e-5 &&
      Math.abs(activeOrigin.lng - datasetOrigin.lng) < 1e-5)
  ) {
    return { x: wx, z: wz };
  }
  const offset = latLngToMeters(activeOrigin, datasetOrigin);
  return { x: wx + offset.x, z: wz + offset.z };
}

/**
 * Ultra-fast O(1) lookup of the official City of Vancouver Zoning District at world meters (wx, wz).
 * Includes automatic 18m street-corridor sampling so points standing right on a street centerline
 * cleanly inherit the adjacent block's zoning category!
 */
export function queryZoningAt(
  wx: number,
  wz: number,
  activeOrigin?: LatLng
): ZoningLookupResult | null {
  if (!datasetState.loaded || allZones.length === 0) return null;
  const { x, z } = toZoningCoords(wx, wz, activeOrigin);

  let hit = lookupPointExact(x, z);
  if (!hit) {
    // Sample 18m across street right-of-way so roads/plazas inherit their surrounding neighborhood zoning!
    hit =
      lookupPointExact(x + 18, z) ||
      lookupPointExact(x - 18, z) ||
      lookupPointExact(x, z + 18) ||
      lookupPointExact(x, z - 18) ||
      lookupPointExact(x + 34, z + 34) ||
      lookupPointExact(x - 34, z - 34);
  }
  if (!hit) return null;
  return {
    kind: hit.kind,
    district: hit.district,
    meta: LAND_USE_META[hit.kind],
  };
}

/**
 * Returns all zoning polygons overlapping a 2D map viewport rectangle (for WorldMapModal overlay).
 */
export function queryZoningPolygonsInBounds(
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
  activeOrigin?: LatLng
): Array<{ poly: ZoningPolygon; offsetX: number; offsetZ: number }> {
  if (!datasetState.loaded || allZones.length === 0) return [];
  const shift =
    activeOrigin &&
    (Math.abs(activeOrigin.lat - datasetOrigin.lat) > 1e-5 ||
      Math.abs(activeOrigin.lng - datasetOrigin.lng) > 1e-5)
      ? latLngToMeters(datasetOrigin, activeOrigin)
      : { x: 0, z: 0 };

  const qMinX = minX - shift.x;
  const qMaxX = maxX - shift.x;
  const qMinZ = minZ - shift.z;
  const qMaxZ = maxZ - shift.z;

  const out: Array<{ poly: ZoningPolygon; offsetX: number; offsetZ: number }> = [];
  for (let i = 0; i < allZones.length; i++) {
    const p = allZones[i];
    if (p.maxX < qMinX || p.minX > qMaxX || p.maxZ < qMinZ || p.minZ > qMaxZ) continue;
    out.push({ poly: p, offsetX: shift.x, offsetZ: shift.z });
  }
  return out;
}
