import {
  BuildingFootprint,
  CrosswalkDef,
  CyclewayType,
  ElevationGrid,
  IntersectionControlType,
  IntersectionNode,
  LatLng,
  RoadClass,
  RoadMapData,
  RoadSegment,
  SchoolZoneDef,
  Vec2,
} from '../types/map';

interface PackedCityMapV3 {
  v: 3;
  id: string;
  title: string;
  description: string;
  origin: LatLng;
  spawn: { x: number; z: number; rotationY: number };
  names: string[];
  roads: Array<
    [number, number, number, number, number, number, number, number, number, number[]]
  >;
  inters: Array<
    | [number, number, number, number, number, number, number, number, number]
    | [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        { l?: Record<string, string>; r?: Record<string, string> },
      ]
  >;
  crosswalks?: Array<[number, number, string]>;
  schools?: Array<[number, number, string]>;
  buildings?: Array<[number, number, number, number, number, number]>;
  elevationGrid?: ElevationGrid | null;
  meta?: {
    fetchedAt?: string;
    streets: number;
    signals: number;
    stops: number;
    bikeways: number;
    crosswalks: number;
    sidewalks: number;
    turnRestrictions: number;
    schools: number;
    buildings: number;
  };
}

const HW_DECODE: RoadClass[] = ['primary', 'secondary', 'tertiary', 'residential', 'oneway'];
const CW_DECODE: CyclewayType[] = ['none', 'shared', 'lane', 'protected'];
const SW_DECODE: Array<'good' | 'fair' | 'poor'> = ['good', 'fair', 'poor'];
const CTRL_DECODE: IntersectionControlType[] = [
  'traffic_signal',
  'pedestrian_signal',
  'all_way_stop',
  'two_way_stop',
  'uncontrolled',
];
const BLDG_STYLES: Array<{ style: BuildingFootprint['style']; color: string }> = [
  { style: 'wood_vancouver', color: '#7c6552' },
  { style: 'brick', color: '#8f4f3f' },
  { style: 'concrete', color: '#64748b' },
  { style: 'glass', color: '#4c758a' },
];

export function unpackCityMap(raw: unknown): RoadMapData {
  const packed = raw as PackedCityMapV3;
  if (!packed || packed.v !== 3 || !Array.isArray(packed.names)) {
    return raw as RoadMapData;
  }

  const names = packed.names;

  const intersections: IntersectionNode[] = packed.inters.map((it, idx) => {
    const ctrl = CTRL_DECODE[it[3]] ?? 'two_way_stop';
    const stopAxis = it[4] === 1 ? 'ns' : it[4] === 2 ? 'ew' : undefined;
    const nameA = names[it[5]] || 'VANCOUVER ST';
    const nameB = names[it[6]] || 'VANCOUVER AVE';
    const extra = it[9];
    return {
      id: `v_i_${idx}`,
      name: `${nameA} & ${nameB}`,
      x: it[0],
      z: it[1],
      setback: it[2],
      ewHalfW: it[7],
      nsHalfW: it[8],
      controlType: ctrl,
      stopAxis,
      signalTypeLabel:
        ctrl === 'traffic_signal'
          ? 'Traffic Signal'
          : ctrl === 'pedestrian_signal'
            ? 'Pedestrian Signal'
            : ctrl === 'all_way_stop'
              ? '4-Way Stop'
              : 'Two-Way Stop',
      streetNames: [nameA, nameB],
      leftRestrictions: extra?.l,
      rightRestrictions: extra?.r,
    };
  });

  const roads: RoadSegment[] = packed.roads.map((r, idx) => {
    const highway = HW_DECODE[r[1]] ?? 'residential';
    const oneway = r[2] === 1;
    const lanes = r[3];
    const lanesForward = oneway ? lanes : Math.ceil(lanes / 2);
    const lanesBackward = oneway ? 0 : Math.max(1, lanes - lanesForward);
    const laneWidth =
      highway === 'residential' ? 3.5 : highway === 'tertiary' ? 3.4 : 3.25;
    const flatPts = r[9];
    const points: Vec2[] = [];
    for (let k = 0; k < flatPts.length; k += 2) {
      points.push({ x: flatPts[k], z: flatPts[k + 1] });
    }
    const swPacked = r[8] ?? 0;
    const leftSw = SW_DECODE[Math.floor(swPacked / 3)] ?? 'good';
    const rightSw = SW_DECODE[swPacked % 3] ?? 'good';

    return {
      id: `v_r_${idx}`,
      name: names[r[0]] || 'Vancouver St',
      highway,
      oneway,
      lanes,
      lanesForward,
      lanesBackward,
      laneWidth,
      speedLimitKmh: r[4],
      cycleway: CW_DECODE[r[5]] ?? 'none',
      points,
      startIntersectionId: r[6] >= 0 ? `v_i_${r[6]}` : undefined,
      endIntersectionId: r[7] >= 0 ? `v_i_${r[7]}` : undefined,
      leftSidewalkCondition: leftSw,
      rightSidewalkCondition: rightSw,
      streetParking: highway === 'residential',
      turnArrows: lanes >= 4 ? ['left', 'straight'] : undefined,
    };
  });

  const crosswalks: CrosswalkDef[] = (packed.crosswalks || []).map((c, idx) => ({
    id: `v_cw_${idx}`,
    x: c[0],
    z: c[1],
    location: c[2],
  }));

  const schools: SchoolZoneDef[] = (packed.schools || []).map((s, idx) => ({
    id: `v_sc_${idx}`,
    x: s[0],
    z: s[1],
    name: s[2],
  }));

  const buildings: BuildingFootprint[] = (packed.buildings || []).map((b, idx) => {
    const look = BLDG_STYLES[b[5]] ?? BLDG_STYLES[0];
    return {
      id: `v_b_${idx}`,
      polygon: [
        { x: b[0], z: b[1] },
        { x: b[2], z: b[1] },
        { x: b[2], z: b[3] },
        { x: b[0], z: b[3] },
      ],
      height: b[4],
      style: look.style,
      color: look.color,
    };
  });

  return {
    id: packed.id,
    title: packed.title,
    description: packed.description,
    origin: packed.origin,
    spawn: packed.spawn,
    roads,
    intersections,
    buildings,
    parkedCars: [],
    crosswalks,
    schools,
    elevationGrid: packed.elevationGrid || undefined,
    sourceMeta: {
      source: 'live_vancouver_osm',
      fetchedAt: packed.meta?.fetchedAt,
      recordCounts: {
        streets: packed.meta?.streets ?? roads.length,
        signals: packed.meta?.signals ?? 0,
        stops: packed.meta?.stops ?? 0,
        buildings: packed.meta?.buildings ?? buildings.length,
        bikeways: packed.meta?.bikeways ?? 0,
        sidewalks: packed.meta?.sidewalks ?? 0,
        crosswalks: packed.meta?.crosswalks ?? crosswalks.length,
        schools: packed.meta?.schools ?? schools.length,
        turnRestrictions: packed.meta?.turnRestrictions ?? 0,
      },
    },
  };
}

/** Streams map JSON with real download byte progress for the full-screen Loading Overlay! */
export async function fetchCityMapWithProgress(
  url: string,
  onProgress: (percent: number, stage: string) => void
): Promise<RoadMapData> {
  onProgress(12, '連線載入溫哥華市 1:1 道路網與交通設施...');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const contentLength = Number(res.headers.get('content-length') || '0');
  let rawText = '';

  if (res.body && contentLength > 0) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      rawText += decoder.decode(value, { stream: true });
      const pct = Math.min(72, 14 + Math.round((received / contentLength) * 58));
      onProgress(
        pct,
        `下載全溫哥華路網資料 (${(received / 1024).toFixed(0)} / ${(contentLength / 1024).toFixed(0)} KB)...`
      );
    }
    rawText += decoder.decode();
  } else {
    onProgress(45, '下載溫哥華道路、單車徑與斑馬線資料...');
    rawText = await res.text();
  }

  onProgress(80, '解析全溫哥華街道、交通燈、斑馬線與等高線地形...');
  const parsed = JSON.parse(rawText);
  const map = unpackCityMap(parsed);
  onProgress(92, '建立空間索引與 3D 實景路段...');
  return map;
}
