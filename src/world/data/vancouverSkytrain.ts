import { LatLng, Vec2 } from '../../types/map';
import { latLngToMeters } from '../utils/geoProjection';

export type SkyTrainLineId = 'expo' | 'millennium' | 'canada';

export interface SkyTrainLineMeta {
  id: SkyTrainLineId;
  nameEn: string;
  nameZh: string;
  color: string;
  terminusA: string;
  terminusB: string;
  /** Default official TransLink frequencies (minutes) by time period when offline */
  peakHeadwayMin: number;
  middayHeadwayMin: number;
  eveningHeadwayMin: number;
  cruiseSpeedMs: number;
}

export const SKYTRAIN_LINES: Record<SkyTrainLineId, SkyTrainLineMeta> = {
  expo: {
    id: 'expo',
    nameEn: 'Expo Line',
    nameZh: '博覽線 (Expo Line)',
    color: '#005DAA',
    terminusA: 'Waterfront',
    terminusB: 'Joyce–Collingwood',
    peakHeadwayMin: 3,
    middayHeadwayMin: 4,
    eveningHeadwayMin: 6,
    cruiseSpeedMs: 18,
  },
  millennium: {
    id: 'millennium',
    nameEn: 'Millennium Line',
    nameZh: '千禧線 (Millennium Line)',
    color: '#EAB308',
    terminusA: 'VCC–Clark',
    terminusB: 'Rupert',
    peakHeadwayMin: 4,
    middayHeadwayMin: 5,
    eveningHeadwayMin: 7,
    cruiseSpeedMs: 17,
  },
  canada: {
    id: 'canada',
    nameEn: 'Canada Line',
    nameZh: '加拿大線 (Canada Line)',
    color: '#009AC8',
    terminusA: 'Waterfront',
    terminusB: 'Marine Drive',
    peakHeadwayMin: 4,
    middayHeadwayMin: 5,
    eveningHeadwayMin: 7,
    cruiseSpeedMs: 18,
  },
};

export interface SkyTrainStationDef {
  id: string;
  nameEn: string;
  nameZh: string;
  lines: SkyTrainLineId[];
  lat: number;
  lng: number;
  /** True if this station is a City of Vancouver terminus (no stations rendered beyond city boundary) */
  isVancouverTerminus?: boolean;
  /** Visual guideway/station orientation in radians (computed automatically along track if omitted) */
  platformYaw?: number;
}

/**
 * Complete list of ALL 20 TransLink SkyTrain stations strictly inside the City of Vancouver.
 * Boundary stations (Joyce–Collingwood, Rupert, Marine Drive, Waterfront, VCC–Clark) act as termini.
 * Zero stations outside City of Vancouver (Burnaby / Richmond / New West / Surrey excluded).
 */
export const VANCOUVER_SKYTRAIN_STATIONS: SkyTrainStationDef[] = [
  // Shared Waterfront Hub (Expo + Canada Line Terminus)
  {
    id: 'st_waterfront',
    nameEn: 'Waterfront',
    nameZh: '濱海站 (Waterfront)',
    lines: ['expo', 'canada'],
    lat: 49.2858,
    lng: -123.1117,
    isVancouverTerminus: true,
  },
  // Expo Line (Waterfront -> Joyce-Collingwood)
  {
    id: 'st_burrard',
    nameEn: 'Burrard',
    nameZh: '布勒站 (Burrard)',
    lines: ['expo'],
    lat: 49.2856,
    lng: -123.1202,
  },
  {
    id: 'st_granville',
    nameEn: 'Granville',
    nameZh: '固蘭湖站 (Granville)',
    lines: ['expo'],
    lat: 49.2833,
    lng: -123.1161,
  },
  {
    id: 'st_stadium',
    nameEn: 'Stadium–Chinatown',
    nameZh: '體育館－華埠站',
    lines: ['expo'],
    lat: 49.2795,
    lng: -123.1095,
  },
  {
    id: 'st_main_science',
    nameEn: 'Main Street–Science World',
    nameZh: '緬街－科學世界站',
    lines: ['expo'],
    lat: 49.2731,
    lng: -123.1003,
  },
  // Shared Commercial-Broadway Interchange (Expo + Millennium)
  {
    id: 'st_commercial_broadway',
    nameEn: 'Commercial–Broadway',
    nameZh: '商業－百老匯站',
    lines: ['expo', 'millennium'],
    lat: 49.2625,
    lng: -123.06889,
  },
  {
    id: 'st_nanaimo',
    nameEn: 'Nanaimo',
    nameZh: '納奈莫站 (Nanaimo)',
    lines: ['expo'],
    lat: 49.2483,
    lng: -123.0559,
  },
  {
    id: 'st_29th_ave',
    nameEn: '29th Avenue',
    nameZh: '29街站 (29th Ave)',
    lines: ['expo'],
    lat: 49.2442,
    lng: -123.0460,
  },
  {
    id: 'st_joyce',
    nameEn: 'Joyce–Collingwood',
    nameZh: '喬伊斯－科靈伍德站',
    lines: ['expo'],
    lat: 49.2384,
    lng: -123.0318,
    isVancouverTerminus: true,
  },

  // Millennium Line (VCC–Clark -> Rupert within City of Vancouver)
  {
    id: 'st_vcc_clark',
    nameEn: 'VCC–Clark',
    nameZh: '溫哥華社區學院－克拉克站',
    lines: ['millennium'],
    lat: 49.2658,
    lng: -123.0789,
    isVancouverTerminus: true,
  },
  {
    id: 'st_renfrew',
    nameEn: 'Renfrew',
    nameZh: '倫弗魯站 (Renfrew)',
    lines: ['millennium'],
    lat: 49.25889,
    lng: -123.04528,
  },
  {
    id: 'st_rupert',
    nameEn: 'Rupert',
    nameZh: '魯珀特站 (Rupert)',
    lines: ['millennium'],
    lat: 49.26083,
    lng: -123.03278,
    isVancouverTerminus: true,
  },

  // Canada Line (Waterfront -> Marine Drive within City of Vancouver)
  {
    id: 'st_vancouver_city_centre',
    nameEn: 'Vancouver City Centre',
    nameZh: '溫哥華市中心站',
    lines: ['canada'],
    lat: 49.2820,
    lng: -123.1187,
  },
  {
    id: 'st_yaletown',
    nameEn: 'Yaletown–Roundhouse',
    nameZh: '耶魯鎮－圓屋站',
    lines: ['canada'],
    lat: 49.2745,
    lng: -123.1219,
  },
  {
    id: 'st_olympic_village',
    nameEn: 'Olympic Village',
    nameZh: '奧運村站 (Olympic Village)',
    lines: ['canada'],
    lat: 49.2663,
    lng: -123.1158,
  },
  {
    id: 'st_broadway_city_hall',
    nameEn: 'Broadway–City Hall',
    nameZh: '百老匯－市政廳站',
    lines: ['canada'],
    lat: 49.26278,
    lng: -123.11444,
  },
  {
    id: 'st_king_edward',
    nameEn: 'King Edward',
    nameZh: '愛德華國王站 (King Edward)',
    lines: ['canada'],
    lat: 49.2491,
    lng: -123.1157,
  },
  {
    id: 'st_oakridge_41st',
    nameEn: 'Oakridge–41st Avenue',
    nameZh: '橡樹嶺－41街站',
    lines: ['canada'],
    lat: 49.2335,
    lng: -123.1162,
  },
  {
    id: 'st_langara_49th',
    nameEn: 'Langara–49th Avenue',
    nameZh: '蘭加拉－49街站',
    lines: ['canada'],
    lat: 49.2263,
    lng: -123.1162,
  },
  {
    id: 'st_marine_drive',
    nameEn: 'Marine Drive',
    nameZh: '海旁大道站 (Marine Drive)',
    lines: ['canada'],
    lat: 49.20972,
    lng: -123.11694,
    isVancouverTerminus: true,
  },
];

/** Ordered station IDs per SkyTrain line strictly inside City of Vancouver */
export const SKYTRAIN_LINE_ROUTES: Record<SkyTrainLineId, string[]> = {
  expo: [
    'st_waterfront',
    'st_burrard',
    'st_granville',
    'st_stadium',
    'st_main_science',
    'st_commercial_broadway',
    'st_nanaimo',
    'st_29th_ave',
    'st_joyce',
  ],
  millennium: ['st_vcc_clark', 'st_commercial_broadway', 'st_renfrew', 'st_rupert'],
  canada: [
    'st_waterfront',
    'st_vancouver_city_centre',
    'st_yaletown',
    'st_olympic_village',
    'st_broadway_city_hall',
    'st_king_edward',
    'st_oakridge_41st',
    'st_langara_49th',
    'st_marine_drive',
  ],
};

export interface ProjectedSkyTrainStation extends SkyTrainStationDef {
  x: number;
  z: number;
  /** Orientation radians of the station platform & staircase aligned to the track corridor */
  yaw: number;
}

export interface ProjectedSkyTrainLine {
  id: SkyTrainLineId;
  meta: SkyTrainLineMeta;
  stations: ProjectedSkyTrainStation[];
  points: Vec2[];
  cumDist: number[];
  totalLengthMeters: number;
}

export interface ProjectedSkyTrainNetwork {
  stations: ProjectedSkyTrainStation[];
  stationById: Map<string, ProjectedSkyTrainStation>;
  lines: ProjectedSkyTrainLine[];
}

const networkCache = new Map<string, ProjectedSkyTrainNetwork>();

export function getProjectedSkyTrainNetwork(origin: LatLng): ProjectedSkyTrainNetwork {
  const key = `${origin.lat.toFixed(5)}_${origin.lng.toFixed(5)}`;
  const cached = networkCache.get(key);
  if (cached) return cached;

  const rawPts = new Map<string, Vec2>();
  for (const st of VANCOUVER_SKYTRAIN_STATIONS) {
    rawPts.set(st.id, latLngToMeters({ lat: st.lat, lng: st.lng }, origin));
  }

  // Derive natural track heading yaw for each station from its primary line corridor
  const yawByStation = new Map<string, number>();
  for (const lineId of ['expo', 'canada', 'millennium'] as SkyTrainLineId[]) {
    const ids = SKYTRAIN_LINE_ROUTES[lineId];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (yawByStation.has(id)) continue;
      const pPrev = rawPts.get(ids[Math.max(0, i - 1)])!;
      const pNext = rawPts.get(ids[Math.min(ids.length - 1, i + 1)])!;
      const dx = pNext.x - pPrev.x;
      const dz = pNext.z - pPrev.z;
      yawByStation.set(id, Math.atan2(dx, dz));
    }
  }

  const stations: ProjectedSkyTrainStation[] = VANCOUVER_SKYTRAIN_STATIONS.map((st) => {
    const pt = rawPts.get(st.id)!;
    return {
      ...st,
      x: pt.x,
      z: pt.z,
      yaw: st.platformYaw ?? yawByStation.get(st.id) ?? 0,
    };
  });

  const stationById = new Map<string, ProjectedSkyTrainStation>();
  stations.forEach((s) => stationById.set(s.id, s));

  const lines: ProjectedSkyTrainLine[] = (['expo', 'millennium', 'canada'] as SkyTrainLineId[]).map(
    (lineId) => {
      const ids = SKYTRAIN_LINE_ROUTES[lineId];
      const lineStations = ids.map((id) => stationById.get(id)!);
      const points: Vec2[] = lineStations.map((s) => ({ x: s.x, z: s.z }));
      const cumDist: number[] = [0];
      let total = 0;
      for (let i = 1; i < points.length; i++) {
        total += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
        cumDist.push(total);
      }
      return {
        id: lineId,
        meta: SKYTRAIN_LINES[lineId],
        stations: lineStations,
        points,
        cumDist,
        totalLengthMeters: total,
      };
    }
  );

  const built: ProjectedSkyTrainNetwork = { stations, stationById, lines };
  networkCache.set(key, built);
  return built;
}

/**
 * Samples a world point + tangent angle at arc-length distance `dist` along a SkyTrain line.
 */
export function sampleSkyTrainLineAt(
  line: ProjectedSkyTrainLine,
  dist: number
): { x: number; z: number; rotY: number } {
  const clamped = Math.max(0, Math.min(line.totalLengthMeters, dist));
  const pts = line.points;
  const cd = line.cumDist;
  for (let i = 0; i < pts.length - 1; i++) {
    if (clamped <= cd[i + 1] || i === pts.length - 2) {
      const segLen = Math.max(0.001, cd[i + 1] - cd[i]);
      const t = Math.max(0, Math.min(1, (clamped - cd[i]) / segLen));
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      return {
        x: a.x + dx * t,
        z: a.z + dz * t,
        rotY: Math.atan2(-dx, -dz),
      };
    }
  }
  const last = pts[pts.length - 1];
  return { x: last.x, z: last.z, rotY: 0 };
}

/**
 * Station Local Geometry Layout Constants (shared identically between SkyTrain3D meshes AND PlayerController walkable stairs/platform & F-key prompts!).
 * Local frame is centered at station (x, z) rotated by `station.yaw`:
 *  - Local Z = along track/platform axis (-24m .. +24m)
 *  - Local X = perpendicular to track (+X = Concourse / Entrance / Stairs / Fare Gates side)
 *  - Platform deck: local X in [-4.5, +4.5], local Z in [-24, +24], elevation = terrain + 6.0m
 *  - Walkable Stairs: local X in [+4.5, +12.5], local Z in [-10, +6] (climbs linearly from terrain+0.15 at Z=+6 up to terrain+6.0 at Z=-10!)
 *  - Ground Concourse: local X in [+4.5, +15.5], local Z in [+6, +18], elevation = terrain + 0.15m
 *  - Fare Gates line: local X in [+5.0, +12.5], local Z = +6.6m (blocks entry to stairs until Compass Card tapped!)
 *  - Compass Ticket Machines (CVM): local X = +13.5m, local Z = +11.5m (ground concourse)
 */
export const SKYTRAIN_PLATFORM_HEIGHT = 6.0;

export function worldToStationLocal(
  wx: number,
  wz: number,
  st: ProjectedSkyTrainStation
): { lx: number; lz: number } {
  const dx = wx - st.x;
  const dz = wz - st.z;
  const cosY = Math.cos(st.yaw);
  const sinY = Math.sin(st.yaw);
  // Inverse of Three.js rotateY(yaw): lx = dx*cosY - dz*sinY, lz = dx*sinY + dz*cosY
  return {
    lx: dx * cosY - dz * sinY,
    lz: dx * sinY + dz * cosY,
  };
}

export function stationLocalToWorld(
  lx: number,
  lz: number,
  st: ProjectedSkyTrainStation
): { x: number; z: number } {
  const cosY = Math.cos(st.yaw);
  const sinY = Math.sin(st.yaw);
  return {
    x: st.x + lx * cosY + lz * sinY,
    z: st.z - lx * sinY + lz * cosY,
  };
}

export interface SkyTrainSurfaceQuery {
  onSurface: boolean;
  zone: 'none' | 'concourse' | 'stairs' | 'platform';
  station: ProjectedSkyTrainStation | null;
  heightOffset: number;
  nearTicketMachine: boolean;
  nearFareGate: boolean;
  onBoardingZone: boolean;
  blockedByClosedGate: boolean;
}

/**
 * Queries whether an on-foot player at (wx, wz) is standing on a SkyTrain concourse,
 * climbing the walkable stairs, standing on the elevated platform, or near a Compass CVM / Fare Gate!
 */
export function querySkyTrainWalkSurface(
  wx: number,
  wz: number,
  origin: LatLng,
  unlockedStationId: string | null
): SkyTrainSurfaceQuery {
  const net = getProjectedSkyTrainNetwork(origin);
  for (let i = 0; i < net.stations.length; i++) {
    const st = net.stations[i];
    if (Math.abs(wx - st.x) > 36 || Math.abs(wz - st.z) > 36) continue;
    const { lx, lz } = worldToStationLocal(wx, wz, st);
    if (lx < -7 || lx > 18 || lz < -26 || lz > 22) continue;

    const gateOpen = unlockedStationId === st.id;
    const nearTicketMachine = lx >= 10.5 && lx <= 16.5 && lz >= 8.0 && lz <= 15.0;
    const nearFareGate = lx >= 4.5 && lx <= 12.8 && lz >= 4.8 && lz <= 9.2;

    // 1. Elevated Boarding Platform (-4.6 <= lx <= 5.2, -24 <= lz <= 24)
    if (lx >= -4.6 && lx <= 5.2 && lz >= -24 && lz <= 24) {
      return {
        onSurface: true,
        zone: 'platform',
        station: st,
        heightOffset: SKYTRAIN_PLATFORM_HEIGHT,
        nearTicketMachine: false,
        nearFareGate: false,
        onBoardingZone: true,
        blockedByClosedGate: false,
      };
    }

    // 2. Walkable Upper Landing + Inclined Staircase (lx in [4.5, 12.6], lz in [-11.5, +6.2])
    if (lx >= 4.5 && lx <= 12.6 && lz >= -11.5 && lz <= 6.2) {
      // Closed fare gate blocks climbing up from lz ~ 5.2..6.2 when not unlocked
      const blockedByClosedGate = !gateOpen && lz >= 4.6 && lz <= 6.2;
      // Linearly interpolate elevation from ground concourse (lz = +6.0 -> +0.16m) to platform (lz = -9.5 -> +6.0m)
      const climbT = Math.max(0, Math.min(1, (6.0 - lz) / 15.5));
      return {
        onSurface: true,
        zone: 'stairs',
        station: st,
        heightOffset: 0.16 + climbT * (SKYTRAIN_PLATFORM_HEIGHT - 0.16),
        nearTicketMachine: false,
        nearFareGate,
        onBoardingZone: false,
        blockedByClosedGate,
      };
    }

    // 3. Ground Concourse Plaza (lx in [4.5, 16.5], lz in [6.2, 18.5])
    if (lx >= 4.5 && lx <= 16.5 && lz > 6.2 && lz <= 18.5) {
      return {
        onSurface: true,
        zone: 'concourse',
        station: st,
        heightOffset: 0.16,
        nearTicketMachine,
        nearFareGate,
        onBoardingZone: false,
        blockedByClosedGate: false,
      };
    }

    if (nearTicketMachine || nearFareGate) {
      return {
        onSurface: false,
        zone: 'none',
        station: st,
        heightOffset: 0.14,
        nearTicketMachine,
        nearFareGate,
        onBoardingZone: false,
        blockedByClosedGate: false,
      };
    }
  }

  return {
    onSurface: false,
    zone: 'none',
    station: null,
    heightOffset: 0,
    nearTicketMachine: false,
    nearFareGate: false,
    onBoardingZone: false,
    blockedByClosedGate: false,
  };
}
