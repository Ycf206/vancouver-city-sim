import {
  BuildingFootprint,
  CrosswalkDef,
  CyclewayType,
  ElevationGrid,
  IntersectionControlType,
  IntersectionNode,
  LatLng,
  OfficialBikewayLine,
  RoadClass,
  RoadMapData,
  RoadSegment,
  SchoolZoneDef,
  Vec2,
} from '../../types/map';

interface PackedCityMap {
  v: 3 | 4 | 5;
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
  bikewayLines?: Array<number[]>;
  crosswalks?: Array<[number, number, string]>;
  schools?: Array<[number, number, string]>;
  buildings?: Array<number[]>;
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
    buildingTiles?: number;
  };
}

const HW_DECODE: RoadClass[] = ['primary', 'secondary', 'tertiary', 'residential', 'oneway'];
const CW_DECODE: CyclewayType[] = ['none', 'shared', 'lane', 'protected'];
const BIKE_LINE_DECODE: OfficialBikewayLine['type'][] = ['local', 'shared', 'painted', 'protected'];
const SW_DECODE: Array<'good' | 'fair' | 'poor'> = ['good', 'fair', 'poor'];
const CTRL_DECODE: IntersectionControlType[] = [
  'traffic_signal',
  'pedestrian_signal',
  'all_way_stop',
  'two_way_stop',
  'uncontrolled',
];
export const BLDG_STYLES: Array<{ style: BuildingFootprint['style']; color: string }> = [
  { style: 'wood_vancouver', color: '#7c6552' },
  { style: 'brick', color: '#8f4f3f' },
  { style: 'concrete', color: '#64748b' },
  { style: 'glass', color: '#4c758a' },
];

export function unpackBuildingTuples(
  tuples: Array<number[]>,
  prefix: string
): BuildingFootprint[] {
  return tuples.map((b, idx) => {
    if (b.length >= 7) {
      // Oriented 7-tuple: [cx, cz, width, depth, rotY, height, styleIdx]
      const cx = b[0];
      const cz = b[1];
      const w = b[2];
      const d = b[3];
      const rotY = b[4];
      const height = b[5];
      const look = BLDG_STYLES[b[6]] ?? BLDG_STYLES[0];
      const hw = w * 0.5;
      const hd = d * 0.5;
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      // Three.js rotateY(rotY): x' = lx*cosR + lz*sinR, z' = -lx*sinR + lz*cosR
      const corner = (lx: number, lz: number): Vec2 => ({
        x: cx + lx * cosR + lz * sinR,
        z: cz - lx * sinR + lz * cosR,
      });
      return {
        id: `${prefix}_${idx}`,
        polygon: [corner(-hw, -hd), corner(hw, -hd), corner(hw, hd), corner(-hw, hd)],
        center: { x: cx, z: cz },
        width: w,
        depth: d,
        rotY,
        height,
        style: look.style,
        color: look.color,
      };
    }

    // Legacy axis-aligned 6-tuple: [minX, minZ, maxX, maxZ, height, styleIdx]
    const look = BLDG_STYLES[b[5]] ?? BLDG_STYLES[0];
    const cx = (b[0] + b[2]) * 0.5;
    const cz = (b[1] + b[3]) * 0.5;
    const w = Math.max(2.6, b[2] - b[0]);
    const d = Math.max(2.6, b[3] - b[1]);
    return {
      id: `${prefix}_${idx}`,
      polygon: [
        { x: b[0], z: b[1] },
        { x: b[2], z: b[1] },
        { x: b[2], z: b[3] },
        { x: b[0], z: b[3] },
      ],
      center: { x: cx, z: cz },
      width: w,
      depth: d,
      rotY: 0,
      height: b[4],
      style: look.style,
      color: look.color,
    };
  });
}

export function unpackCityMap(raw: unknown): RoadMapData {
  const packed = raw as PackedCityMap;
  if (!packed || (packed.v !== 3 && packed.v !== 4 && packed.v !== 5) || !Array.isArray(packed.names)) {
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
              : ctrl === 'uncontrolled'
                ? 'Merge Junction'
                : 'Two-Way Stop',
      streetNames: [nameA, nameB],
      leftRestrictions: extra?.l,
      rightRestrictions: extra?.r,
    };
  });

  const roads: RoadSegment[] = packed.roads.map((r, idx) => {
    const highway = HW_DECODE[r[1]] ?? 'residential';
    const flags = r[2];
    const oneway = (flags & 1) !== 0;
    const bridge = (flags & 2) !== 0;
    const bridgeStartElev = (flags & 4) !== 0;
    const bridgeEndElev = (flags & 8) !== 0;
    let lanes: number;
    let lanesForward: number;
    let lanesBackward: number;
    if (packed.v >= 5) {
      lanesForward = Math.max(1, (r[3] >> 4) & 0x0f);
      lanesBackward = oneway ? 0 : Math.max(1, r[3] & 0x0f);
      lanes = oneway ? lanesForward : lanesForward + lanesBackward;
    } else {
      lanes = r[3];
      lanesForward = oneway ? lanes : Math.ceil(lanes / 2);
      lanesBackward = oneway ? 0 : Math.max(1, lanes - lanesForward);
    }
    const laneWidth =
      lanes >= 5 ? 3.15 : highway === 'residential' ? 3.5 : highway === 'tertiary' ? 3.4 : 3.25;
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
      bridge,
      bridgeStartElev,
      bridgeEndElev,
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
      streetParking: highway === 'residential' && !bridge,
      turnArrows: lanes >= 4 && !bridge ? ['left', 'straight'] : undefined,
    };
  });

  const bikewayLines: OfficialBikewayLine[] = (packed.bikewayLines || []).map((arr) => {
    const type = BIKE_LINE_DECODE[arr[0]] ?? 'local';
    const points: Vec2[] = [];
    for (let k = 1; k < arr.length; k += 2) {
      points.push({ x: arr[k], z: arr[k + 1] });
    }
    return { type, points };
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

  const buildings = unpackBuildingTuples(packed.buildings || [], 'v_b');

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
    bikewayLines,
    elevationGrid: packed.elevationGrid || undefined,
    sourceMeta: {
      source: 'live_vancouver_osm',
      fetchedAt: packed.meta?.fetchedAt,
      recordCounts: {
        streets: packed.meta?.streets ?? roads.length,
        signals: packed.meta?.signals ?? 0,
        stops: packed.meta?.stops ?? 0,
        buildings: packed.meta?.buildings ?? buildings.length,
        buildingTiles: packed.meta?.buildingTiles,
        bikeways: packed.meta?.bikeways ?? bikewayLines.length,
        sidewalks: packed.meta?.sidewalks ?? 0,
        crosswalks: packed.meta?.crosswalks ?? crosswalks.length,
        schools: packed.meta?.schools ?? schools.length,
        turnRestrictions: packed.meta?.turnRestrictions ?? 0,
      },
    },
  };
}

export async function fetchCityMapWithProgress(
  url: string,
  onProgress: (percent: number, stage: string) => void
): Promise<RoadMapData> {
  onProgress(12, '連線載入全溫哥華市 1:1 道路網、橋樑與單車徑...');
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
    onProgress(45, '下載溫哥華街道、單車徑、斑馬線與建築資料...');
    rawText = await res.text();
  }

  onProgress(80, '解析全溫哥華街道、交通燈、官方單車徑與等高線地形...');
  const parsed = JSON.parse(rawText);
  const map = unpackCityMap(parsed);
  onProgress(92, '建立空間索引與 3D 實景路段...');
  return map;
}
