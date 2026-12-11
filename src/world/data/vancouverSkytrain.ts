import { LatLng, Vec2 } from '../../types/map';
import { latLngToMeters } from '../utils/geoProjection';
import { getTerrainHeight } from '../utils/terrain';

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
): { x: number; z: number; rotY: number; segIdx: number; segT: number } {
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
        segIdx: i,
        segT: t,
      };
    }
  }
  const last = pts[pts.length - 1];
  return { x: last.x, z: last.z, rotY: 0, segIdx: Math.max(0, pts.length - 2), segT: 1 };
}

/**
 * Unified Vancouver SkyTrain Station Geometry & Walkable Track Layout:
 * Local frame is centered at station (x, z) rotated by `station.yaw`:
 *  - Twin Elevated Tracks: lx = -4.85m (Track A, Dir +1) and lx = +4.85m (Track B, Dir -1)
 *  - Center Island Platform: lx in [-3.45, +3.45], lz in [-22, +22] at `elev.platformY`
 *  - Walkable Staircase: lx in [-3.45, +3.45], lz climbs from +37.5 (`elev.concourseY`) -> +22.0 (`elev.platformY`)
 *  - Compass Fare Gates: lx in [-3.45, +3.45], lz = +37.8m at `elev.concourseY`
 *  - Ground Concourse Plaza & Entrance Arch: lx in [-5.8, +5.8], lz in [+37.8, +48.5] at `elev.concourseY`
 *  - Sloped Pedestrian Entry Ramp: lx in [-5.8, +5.8], lz in [+48.5, +53.5] tapering smoothly to street/terrain!
 *  - Compass Card Vending Machines (CVM): lx = +4.6m, lz = +41.8m & +44.2m at `elev.concourseY`
 */
export const SKYTRAIN_PLATFORM_HEIGHT = 6.0;
export const SKYTRAIN_TRACK_OFFSET = 4.85;

export interface SkyTrainStationElevations {
  centerGroundY: number;
  concourseY: number;
  platformY: number;
  pierBottomY: number;
  rampEndGroundY: number;
}

/**
 * Slope-adaptive absolute elevation profile for ANY Vancouver SkyTrain station!
 * Samples terrain across the entire 71m footprint (platform + concourse + entrance arch) so:
 *  - Concourse, CVMs, fare gates & entrance arch NEVER sink underground on uphill slopes (e.g. Broadway–City Hall!)
 *  - Retaining foundations & support piers NEVER float above downhill embankments (e.g. Marine Drive / Langara!)
 *  - Elevated platform always clears uphill ground & concourse with comfortable staircase climb!
 */
export function getSkyTrainStationElevations(
  st: ProjectedSkyTrainStation,
  slopeMult: number
): SkyTrainStationElevations {
  const sampleLocal = (lx: number, lz: number) => {
    const pt = stationLocalToWorld(lx, lz, st);
    return getTerrainHeight(pt.x, pt.z, slopeMult);
  };

  const centerGroundY = getTerrainHeight(st.x, st.z, slopeMult);
  const platSamples = [
    centerGroundY,
    sampleLocal(0, -22),
    sampleLocal(0, 22),
    sampleLocal(-5, -14),
    sampleLocal(5, -14),
    sampleLocal(-5, 14),
    sampleLocal(5, 14),
  ];
  const concSamples = [
    sampleLocal(0, 37.8),
    sampleLocal(-4.5, 38.5),
    sampleLocal(4.5, 38.5),
    sampleLocal(0, 43.2),
    sampleLocal(-5.2, 43.2),
    sampleLocal(5.2, 43.2),
    sampleLocal(0, 48.5),
    sampleLocal(-5.2, 48.5),
    sampleLocal(5.2, 48.5),
  ];
  const rampEndGroundY = Math.min(
    sampleLocal(0, 53.5),
    sampleLocal(-4.5, 53.5),
    sampleLocal(4.5, 53.5)
  );

  const platGroundMaxY = Math.max(...platSamples);
  const platGroundMinY = Math.min(...platSamples);
  const concGroundMaxY = Math.max(...concSamples);
  const concGroundMinY = Math.min(...concSamples);

  // Concourse sits cleanly above the highest point of its hillside footprint (zero burial!)
  const concourseY = concGroundMaxY + 0.16;
  // Platform guarantees >= 6.0m above center, >= 5.2m above uphill ground under platform, and >= 4.4m above concourse
  const platformY = Math.max(
    centerGroundY + SKYTRAIN_PLATFORM_HEIGHT,
    platGroundMaxY + 5.2,
    concourseY + 4.4
  );
  const pierBottomY = Math.min(platGroundMinY, concGroundMinY, rampEndGroundY) - 4.0;

  return {
    centerGroundY,
    concourseY,
    platformY,
    pierBottomY,
    rampEndGroundY,
  };
}

/**
 * Computes the EXACT world Y of the elevated SkyTrain track deck at segment `(segIdx, t)`,
 * smoothly Hermite-blending each endpoint station's slope-adaptive `platformY` so guideways,
 * rails, walkable tracks, and live 3D trains connect to every station with 0.000m vertical seam!
 */
export function getSkyTrainTrackDeckY(
  line: ProjectedSkyTrainLine,
  segIdx: number,
  t: number,
  slopeMult: number,
  sampleX?: number,
  sampleZ?: number
): number {
  const safeIdx = Math.max(0, Math.min(line.stations.length - 2, segIdx));
  const stA = line.stations[safeIdx];
  const stB = line.stations[safeIdx + 1];
  const elevA = getSkyTrainStationElevations(stA, slopeMult);
  const elevB = getSkyTrainStationElevations(stB, slopeMult);

  const extraA = elevA.platformY - (elevA.centerGroundY + SKYTRAIN_PLATFORM_HEIGHT);
  const extraB = elevB.platformY - (elevB.centerGroundY + SKYTRAIN_PLATFORM_HEIGHT);

  const clampedT = Math.max(0, Math.min(1, t));
  const smoothT = clampedT * clampedT * (3 - 2 * clampedT);
  const extra = extraA + (extraB - extraA) * smoothT;

  const wx = sampleX ?? stA.x + (stB.x - stA.x) * clampedT;
  const wz = sampleZ ?? stA.z + (stB.z - stA.z) * clampedT;
  return getTerrainHeight(wx, wz, slopeMult) + SKYTRAIN_PLATFORM_HEIGHT - 0.15 + extra;
}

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
  zone: 'none' | 'ramp' | 'concourse' | 'stairs' | 'platform' | 'track';
  station: ProjectedSkyTrainStation | null;
  /** Exact absolute 3D world Y of the walkable SkyTrain surface (matching visuals to 0.00m on all slopes!) */
  surfaceWorldY: number;
  localZ: number;
  nearTicketMachine: boolean;
  nearFareGate: boolean;
  onBoardingZone: boolean;
  blockedByClosedGate: boolean;
}

/**
 * Elevation-aware query for ALL walkable SkyTrain surfaces using exact slope-adaptive world Y:
 * - Sloped Entry Ramps around Concourse (front + sides, bridging smoothly from street/terrain up to `concourseY`)
 * - Ground Concourse, Compass CVM & Fare Gates (`concourseY`)
 * - Walkable Staircase climbing smoothly from `concourseY` -> `platformY`
 * - Center Island Elevated Platform (`platformY`, only when elevated so walking underneath is 100% free!)
 * - Elevated Twin Concrete Guideway Tracks (`trackDeckY`, walkable along all 3 Vancouver lines!)
 */
export function querySkyTrainWalkSurface(
  wx: number,
  wz: number,
  currentWorldY: number,
  slopeMult: number,
  origin: LatLng,
  unlockedStationId: string | null
): SkyTrainSurfaceQuery {
  const net = getProjectedSkyTrainNetwork(origin);

  // 1. Check nearby SkyTrain stations (Entry Ramp -> Concourse -> Fare Gates -> Stairs -> Elevated Platform)
  for (let i = 0; i < net.stations.length; i++) {
    const st = net.stations[i];
    if (Math.abs(wx - st.x) > 64 || Math.abs(wz - st.z) > 64) continue;
    const { lx, lz } = worldToStationLocal(wx, wz, st);
    if (lx < -9.5 || lx > 9.5 || lz < -25 || lz > 56) continue;

    const elev = getSkyTrainStationElevations(st, slopeMult);
    const gateOpen = unlockedStationId === st.id;
    const nearConcourseHeight = currentWorldY <= elev.concourseY + 2.4;
    const nearElevatedHeight = currentWorldY >= elev.platformY - 2.8;
    const nearTicketMachine = nearConcourseHeight && lx >= 1.0 && lx <= 6.8 && lz >= 39.2 && lz <= 47.0;
    const nearFareGate = nearConcourseHeight && lx >= -4.8 && lx <= 4.8 && lz >= 35.5 && lz <= 41.2;

    // 1a. Ground Concourse Plaza (lx in [-6.0, +6.0], lz in [37.8, 48.8])
    if (nearConcourseHeight && lx >= -6.0 && lx <= 6.0 && lz >= 37.8 && lz <= 48.8) {
      return {
        onSurface: true,
        zone: 'concourse',
        station: st,
        surfaceWorldY: elev.concourseY,
        localZ: lz,
        nearTicketMachine,
        nearFareGate,
        onBoardingZone: false,
        blockedByClosedGate: false,
      };
    }

    // 1a-ramp. Smooth Pedestrian Transition Ramps on Front (lz 48.8..54.0) & Left/Right Sides of Concourse
    if (nearConcourseHeight && lz >= 37.8 && lz <= 54.0 && Math.abs(lx) <= 9.2) {
      const distFront = Math.max(0, lz - 48.8) / 5.2;
      const distSide = Math.max(0, Math.abs(lx) - 6.0) / 3.2;
      const rampT = Math.min(1, Math.max(distFront, distSide));
      if (rampT > 0 && rampT < 1) {
        const localTerrain = getTerrainHeight(wx, wz, slopeMult) - 0.15;
        const rampY = elev.concourseY * (1 - rampT) + Math.min(elev.concourseY, localTerrain) * rampT;
        return {
          onSurface: true,
          zone: 'ramp',
          station: st,
          surfaceWorldY: Math.max(localTerrain, rampY),
          localZ: lz,
          nearTicketMachine,
          nearFareGate,
          onBoardingZone: false,
          blockedByClosedGate: false,
        };
      }
    }

    // 1b. Walkable Staircase (lx in [-3.65, +3.65], lz in [21.6, 37.8]) climbing `concourseY` -> `platformY`
    if (lx >= -3.65 && lx <= 3.65 && lz >= 21.6 && lz < 37.8) {
      const climbT = Math.max(0, Math.min(1, (37.5 - lz) / 15.5));
      const stairY = elev.concourseY + climbT * (elev.platformY - elev.concourseY);
      // Only lock onto staircase if player's current height is near the step height (walking under stairs stays 100% free!)
      if (Math.abs(currentWorldY - stairY) <= 2.35 || (lz >= 35.0 && nearConcourseHeight)) {
        const blockedByClosedGate = !gateOpen && lz >= 35.8 && lz <= 37.8 && nearConcourseHeight;
        return {
          onSurface: true,
          zone: 'stairs',
          station: st,
          surfaceWorldY: stairY,
          localZ: lz,
          nearTicketMachine: false,
          nearFareGate,
          onBoardingZone: false,
          blockedByClosedGate,
        };
      }
    }

    // 1c. Elevated Center Island Platform (lx in [-3.7, +3.7], lz in [-22.6, +22.6], ONLY when elevated!)
    if (nearElevatedHeight && lx >= -3.7 && lx <= 3.7 && lz >= -22.6 && lz <= 22.6) {
      return {
        onSurface: true,
        zone: 'platform',
        station: st,
        surfaceWorldY: elev.platformY,
        localZ: lz,
        nearTicketMachine: false,
        nearFareGate: false,
        onBoardingZone: true,
        blockedByClosedGate: false,
      };
    }

    // 1d. Station Twin Track Guideways (covers full 46m platform length including terminus ends!)
    if (nearElevatedHeight && Math.abs(lx) <= SKYTRAIN_TRACK_OFFSET + 1.9 && lz >= -23.2 && lz <= 23.2) {
      return {
        onSurface: true,
        zone: 'track',
        station: st,
        surfaceWorldY: elev.platformY - 0.12,
        localZ: lz,
        nearTicketMachine: false,
        nearFareGate: false,
        onBoardingZone: false,
        blockedByClosedGate: false,
      };
    }

    // Nearby ground interaction fallback right next to concourse edge
    if (nearTicketMachine || nearFareGate) {
      return {
        onSurface: false,
        zone: 'none',
        station: st,
        surfaceWorldY: elev.concourseY,
        localZ: lz,
        nearTicketMachine,
        nearFareGate,
        onBoardingZone: false,
        blockedByClosedGate: false,
      };
    }
  }

  // 2. Walkable Elevated SkyTrain Track Guideways (permitted when player is up at elevated track height!)
  const localTerrainH = getTerrainHeight(wx, wz, slopeMult);
  if (currentWorldY >= localTerrainH + 3.0) {
    const trackDeckHalfW = SKYTRAIN_TRACK_OFFSET + 1.85;
    for (let li = 0; li < net.lines.length; li++) {
      const line = net.lines[li];
      const pts = line.points;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const minX = Math.min(a.x, b.x) - 10;
        const maxX = Math.max(a.x, b.x) + 10;
        const minZ = Math.min(a.z, b.z) - 10;
        const maxZ = Math.max(a.z, b.z) + 10;
        if (wx < minX || wx > maxX || wz < minZ || wz > maxZ) continue;

        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const lenSq = abx * abx + abz * abz;
        if (lenSq < 1) continue;
        const t = Math.max(0, Math.min(1, ((wx - a.x) * abx + (wz - a.z) * abz) / lenSq));
        const px = a.x + abx * t;
        const pz = a.z + abz * t;
        const dist = Math.hypot(wx - px, wz - pz);
        if (dist <= trackDeckHalfW) {
          const deckY = getSkyTrainTrackDeckY(line, k, t, slopeMult, px, pz);
          if (Math.abs(currentWorldY - deckY) <= 3.2) {
            return {
              onSurface: true,
              zone: 'track',
              station: null,
              surfaceWorldY: deckY + 0.03,
              localZ: 0,
              nearTicketMachine: false,
              nearFareGate: false,
              onBoardingZone: false,
              blockedByClosedGate: false,
            };
          }
        }
      }
    }
  }

  return {
    onSurface: false,
    zone: 'none',
    station: null,
    surfaceWorldY: localTerrainH,
    localZ: 0,
    nearTicketMachine: false,
    nearFareGate: false,
    onBoardingZone: false,
    blockedByClosedGate: false,
  };
}
