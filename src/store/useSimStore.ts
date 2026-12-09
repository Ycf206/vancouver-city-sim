import { create } from 'zustand';
import { JSON_ROAD_TESTER_MAP } from '../data/jsonRoadTester';
import { PARKING_BAYS } from '../data/parkingLotData';
import { VANCOUVER_PRESET_MAP } from '../data/vancouverPreset';
import {
  deriveTrafficFlow,
  getInitialTomTomTrafficFlow,
  getPresetTrafficFlow,
  TrafficFlowState,
  TrafficPresetId,
} from '../services/tomtomTraffic';
import { ICBC_CRITERIA, ICBCIncident, ICBCItemKey, ICBCTestState } from '../types/icbc';
import { ParkingBayDef, RoadMapData, SignalPhaseState, SimMode, Vec2 } from '../types/map';
import {
  CameraMode,
  GearValue,
  MirrorConfig,
  ParkingEvaluation,
  SeatConfig,
  SimSettings,
  TransmissionMode,
  TurnSignalState,
  VehicleTelemetry,
} from '../types/vehicle';
import { fetchCityMapWithProgress } from '../utils/mapLoader';
import { computeRoadRoute, RouteResult } from '../utils/pathfinding';
import { getMapSpatialIndex } from '../utils/spatialIndex';
import { getTerrainHeight, setActiveElevationGrid } from '../utils/terrain';
import { playCollisionThud } from '../utils/soundFx';

/**
 * Snaps any arbitrary (x, z) coordinate onto the nearest road segment's right-hand travel lane
 * using O(1) spatial hashing (instant across all 16,671 City of Vancouver streets!).
 */
export function snapToNearestRoadLane(
  x: number,
  z: number,
  mapData: RoadMapData
): { x: number; z: number; rotationY: number; roadName: string } {
  const spatial = getMapSpatialIndex(mapData);
  let candidates = spatial.queryRoadsInRadius(x, z, 180);
  if (candidates.length === 0) candidates = spatial.queryRoadsInRadius(x, z, 650);
  if (candidates.length === 0) candidates = mapData.roads;

  let bestX = x;
  let bestZ = z;
  let bestRot = 0;
  let bestRoadName = 'Vancouver Rd';
  let minD = Infinity;

  for (let pass = 0; pass < 2; pass++) {
    // Pass 0 prefers surface streets within 40m; Pass 1 allows teleporting directly onto Vancouver bridges!
    for (let rIdx = 0; rIdx < candidates.length; rIdx++) {
      const road = candidates[rIdx];
      if (pass === 0 && road.bridge) continue;
      for (let i = 0; i < road.points.length - 1; i++) {
        const a = road.points[i];
        const b = road.points[i + 1];
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const lenSq = abx * abx + abz * abz;
        if (lenSq < 1) continue;
        const t = Math.max(0.14, Math.min(0.86, ((x - a.x) * abx + (z - a.z) * abz) / lenSq));
        const px = a.x + abx * t;
        const pz = a.z + abz * t;
        const d = Math.hypot(x - px, z - pz);
        if (d < minD) {
          minD = d;
          const len = Math.sqrt(lenSq);
          const tx = abx / len;
          const tz = abz / len;
          const nx = -tz;
          const nz = tx;
          const laneOff = road.oneway ? 0 : (road.laneWidth || 3.4) * 0.5;
          bestX = px + nx * laneOff;
          bestZ = pz + nz * laneOff;
          bestRot = Math.atan2(-tx, -tz);
          bestRoadName = road.name;
        }
      }
    }
    if (minD < 32) break;
  }
  return { x: bestX, z: bestZ, rotationY: bestRot, roadName: bestRoadName };
}

const criteriaByKey = new Map(ICBC_CRITERIA.map((c) => [c.key, c]));

const DEFAULT_SETTINGS: SimSettings = {
  steeringSensitivity: 0.95,
  mouseLookSensitivity: 1.0,
  cameraFov: 70,
  enableHills: true,
  slopeIntensity: 1.0,
  roadCondition: 'dry',
  soundEnabled: true,
  routeColor: '#d946ef', // GTA Neon Purple
};

function loadSettings(): SimSettings {
  try {
    const raw = localStorage.getItem('vds_settings_v1');
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<SimSettings>) };
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

function saveSettings(s: SimSettings) {
  try {
    localStorage.setItem('vds_settings_v1', JSON.stringify(s));
  } catch {
    // ignore
  }
}

function createInitialICBCState(): ICBCTestState {
  return {
    startedAt: Date.now(),
    totalDemerits: 0,
    maxDemeritsAllowed: 95,
    dangerousActions: 0,
    violations: 0,
    cutoffReached: false,
    passed: true,
    failReasons: {
      exceedsDemerits: false,
      dangerousAction: false,
      violation: false,
    },
    marksByItem: {},
    incidents: [],
    latestToast: null,
  };
}

function createInitialTelemetry(map: RoadMapData): VehicleTelemetry {
  const elev = getTerrainHeight(map.spawn.x, map.spawn.z, 'vancouver', 1.0);
  return {
    x: map.spawn.x,
    y: elev + 0.66,
    z: map.spawn.z,
    rotationY: map.spawn.rotationY,
    speedMs: 0,
    speedKmh: 0,
    steeringAngle: 0,
    slopePercent: 0,
    elevationMeters: Math.round(elev * 10) / 10,
    rpm: 850,
    gear: 'D',
    transmission: 'auto',
    throttle: 0,
    brake: 0,
    clutch: 0,
    handbrake: false,
    stalled: false,
    turnSignal: 'off',
    headYaw: 0,
    headPitch: 0,
    lastLeftShoulderCheckAt: 0,
    lastRightShoulderCheckAt: 0,
    lastRearCheckAt: 0,
    currentRoadName: 'W Broadway',
    currentSpeedLimitKmh: 50,
    laneOffsetMeters: 0,
    isCrossingDoubleYellow: false,
    isOnBikeLane: false,
    isWrongWay: false,
    nearestIntersectionName: null,
  };
}

/** Shared high-frequency mutable state read inside Three.js useFrame without React re-renders */
export const liveWorldRefs = {
  playerPos: { x: VANCOUVER_PRESET_MAP.spawn.x, y: 4.5, z: VANCOUVER_PRESET_MAP.spawn.z },
  playerRotY: VANCOUVER_PRESET_MAP.spawn.rotationY,
  playerSpeedMs: 0,
  playerSteering: 0,
  playerBridgeLift: 0,
  headYaw: 0,
  headPitch: 0,
  /** Camera impact shake magnitude (decays automatically) */
  impactShake: 0,
  /** Timestamp of latest spawn / teleport / map change (grants 3s ICBC grace period!) */
  lastTeleportAt: Date.now(),
  /** Set when a solid collision occurs so PlayerVehicle immediately knocks back speed */
  collisionKnockbackAt: 0,
  signals: new Map<string, SignalPhaseState>(),
  aiCars: [] as Array<{ id: string; x: number; z: number; rotY: number; speedMs: number }>,
  activeCrosswalkPeds: [] as Array<{
    id: string;
    x: number;
    z: number;
    intersectionId: string;
    isInCrosswalk: boolean;
  }>,
  cyclists: [] as Array<{ id: string; x: number; z: number; rotY: number }>,
  pendingReset: null as { x: number; z: number; rotationY: number; gear?: GearValue } | null,
};

export interface SimStore {
  mode: SimMode;
  vancouverMap: RoadMapData;
  activeMap: RoadMapData;
  activeParkingBay: ParkingBayDef;
  cameraMode: CameraMode;
  showSemanticOverlay: boolean;
  showSeatMirrorPanel: boolean;
  showTrafficDataPanel: boolean;
  showICBCReport: boolean;
  showControlsHelp: boolean;
  showSettingsModal: boolean;
  showWorldMapModal: boolean;

  settings: SimSettings;
  seat: SeatConfig;
  mirrors: MirrorConfig;
  telemetry: VehicleTelemetry;
  trafficFlow: TrafficFlowState;
  openDataStatus: string;
  openDataLoading: boolean;
  mapLoading: { active: boolean; progress: number; stage: string };
  activeRoute: RouteResult | null;

  icbc: ICBCTestState;
  icbcPositiveNotice: string | null;
  parkingEval: ParkingEvaluation | null;
  collisionCount: number;

  // Actions
  setMode: (mode: SimMode) => void;
  setActiveParkingBay: (bayId: string) => void;
  setCameraMode: (cam: CameraMode) => void;
  setVancouverMap: (map: RoadMapData, statusText: string) => void;
  loadPointGreyDefaultMap: () => Promise<void>;
  setOpenDataLoading: (loading: boolean, status?: string) => void;
  setMapLoading: (active: boolean, progress?: number, stage?: string) => void;
  showPositiveNotice: (msg: string | null) => void;

  updateSettings: (patch: Partial<SimSettings>) => void;
  resetSettings: () => void;

  toggleSemanticOverlay: () => void;
  toggleSeatMirrorPanel: () => void;
  toggleTrafficDataPanel: () => void;
  setShowICBCReport: (show: boolean) => void;
  toggleControlsHelp: () => void;
  setShowSettingsModal: (show: boolean) => void;
  setShowWorldMapModal: (show: boolean) => void;

  setRouteDestination: (target: Vec2, destinationName?: string) => void;
  refreshRouteFromCurrentPos: () => void;
  clearRoute: () => void;
  teleportVehicle: (x: number, z: number, rotationY?: number) => void;

  updateSeat: (patch: Partial<SeatConfig>) => void;
  resetSeat: () => void;
  updateMirrorAngle: (which: 'left' | 'center' | 'right', yawDeg: number, pitchDeg: number) => void;
  toggleMirrorsEnabled: () => void;
  resetMirrors: () => void;

  setGear: (gear: GearValue) => void;
  setTransmission: (mode: TransmissionMode) => void;
  setTurnSignal: (sig: TurnSignalState) => void;
  toggleHandbrake: () => void;
  restartEngine: () => void;
  resetVehicleToSpawn: () => void;
  updateTelemetry: (patch: Partial<VehicleTelemetry>) => void;

  setTrafficPreset: (presetId: Exclude<TrafficPresetId, 'tomtom_live'>) => void;
  setManualCongestion: (ratio: number) => void;
  setTrafficFlowState: (flow: TrafficFlowState) => void;

  recordICBCIncident: (params: {
    itemKey: ICBCItemKey;
    titleZh: string;
    titleEn?: string;
    tipZh: string;
    severity?: 'minor' | 'major' | 'dangerous_action' | 'violation';
    location?: string;
  }) => void;
  clearLatestToast: () => void;
  resetICBCTest: () => void;
  setParkingEval: (ev: ParkingEvaluation | null) => void;
  registerCollision: (otherLabel: string) => void;
}

const incidentCooldowns = new Map<string, number>();

export const useSimStore = create<SimStore>((set, get) => ({
  mode: 'vancouver',
  vancouverMap: VANCOUVER_PRESET_MAP,
  activeMap: VANCOUVER_PRESET_MAP,
  activeParkingBay: PARKING_BAYS[0],
  cameraMode: 'cockpit',
  showSemanticOverlay: false,
  showSeatMirrorPanel: false,
  showTrafficDataPanel: false,
  showICBCReport: false,
  showControlsHelp: false,
  showSettingsModal: false,
  showWorldMapModal: false,

  settings: loadSettings(),
  seat: { height: 0, foreAft: 0 },
  mirrors: {
    left: { yawDeg: 0, pitchDeg: 0 },
    center: { yawDeg: 0, pitchDeg: 0 },
    right: { yawDeg: 0, pitchDeg: 0 },
    enabled: true,
  },
  telemetry: createInitialTelemetry(VANCOUVER_PRESET_MAP),
  trafficFlow: getInitialTomTomTrafficFlow(),
  openDataStatus: '正在載入全溫哥華市 1:1 實景道路網與官方 OpenData...',
  openDataLoading: true,
  mapLoading: { active: true, progress: 8, stage: '初始化溫哥華 3D 駕駛系統...' },
  activeRoute: null,

  icbc: createInitialICBCState(),
  icbcPositiveNotice: null,
  parkingEval: null,
  collisionCount: 0,

  setMode: (mode) => {
    const state = get();
    const prevMode = state.mode;
    const nextMap = mode === 'tester' ? JSON_ROAD_TESTER_MAP : state.vancouverMap;

    // Activate real 1m contour elevation grid in Vancouver & Free Drive modes; analytical hills in Tester / Parking
    setActiveElevationGrid(
      mode === 'vancouver' || mode === 'freedrive' ? nextMap.elevationGrid : null
    );

    const stayingInCity =
      (prevMode === 'vancouver' && mode === 'freedrive') ||
      (prevMode === 'freedrive' && mode === 'vancouver');

    if (stayingInCity) {
      // Seamless mid-drive switch between ICBC Exam and Free Drive without losing location!
      set({
        mode,
        activeMap: nextMap,
        showSemanticOverlay: false,
        icbcPositiveNotice: null,
        icbc: mode === 'freedrive' ? { ...state.icbc, latestToast: null } : state.icbc,
      });
      return;
    }

    const spawn = mode === 'parking' ? state.activeParkingBay.spawn : nextMap.spawn;
    const startGear: GearValue = state.telemetry.transmission === 'manual' ? '1' : 'D';
    const slopeMult = state.settings.enableHills ? state.settings.slopeIntensity : 0;
    const elev = getTerrainHeight(spawn.x, spawn.z, mode, slopeMult);

    liveWorldRefs.playerPos.x = spawn.x;
    liveWorldRefs.playerPos.y = elev + 0.66;
    liveWorldRefs.playerPos.z = spawn.z;
    liveWorldRefs.playerRotY = spawn.rotationY;
    liveWorldRefs.playerSpeedMs = 0;
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingReset = {
      x: spawn.x,
      z: spawn.z,
      rotationY: spawn.rotationY,
      gear: startGear,
    };

    set({
      mode,
      activeMap: nextMap,
      parkingEval: null,
      collisionCount: 0,
      activeRoute: null,
      showSemanticOverlay: mode === 'tester',
      icbcPositiveNotice: null,
      icbc: mode === 'tester' || mode === 'freedrive' ? { ...state.icbc, latestToast: null } : state.icbc,
      telemetry: {
        ...state.telemetry,
        x: spawn.x,
        y: elev + 0.66,
        z: spawn.z,
        rotationY: spawn.rotationY,
        speedKmh: 0,
        speedMs: 0,
        gear: startGear,
        handbrake: false,
        stalled: false,
        turnSignal: 'off',
      },
    });
  },

  setActiveParkingBay: (bayId) => {
    const state = get();
    const bay = PARKING_BAYS.find((b) => b.id === bayId) || PARKING_BAYS[0];
    const gear: GearValue = state.telemetry.transmission === 'manual' ? '1' : 'D';
    const slopeMult = state.settings.enableHills ? state.settings.slopeIntensity : 0;
    const elev = getTerrainHeight(bay.spawn.x, bay.spawn.z, 'parking', slopeMult);

    liveWorldRefs.playerPos.x = bay.spawn.x;
    liveWorldRefs.playerPos.y = elev + 0.66;
    liveWorldRefs.playerPos.z = bay.spawn.z;
    liveWorldRefs.playerRotY = bay.spawn.rotationY;
    liveWorldRefs.pendingReset = {
      x: bay.spawn.x,
      z: bay.spawn.z,
      rotationY: bay.spawn.rotationY,
      gear,
    };
    set((s) => ({
      activeParkingBay: bay,
      parkingEval: null,
      collisionCount: 0,
      telemetry: {
        ...s.telemetry,
        x: bay.spawn.x,
        y: elev + 0.66,
        z: bay.spawn.z,
        rotationY: bay.spawn.rotationY,
        speedKmh: 0,
        speedMs: 0,
        gear,
        handbrake: false,
        turnSignal: 'off',
      },
    }));
  },

  setCameraMode: (cameraMode) => set({ cameraMode }),

  setVancouverMap: (map, statusText) => {
    const s = get();
    setActiveElevationGrid(map.elevationGrid ?? null);
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    const slopeMult = s.settings.enableHills ? s.settings.slopeIntensity : 0;
    const elev = getTerrainHeight(map.spawn.x, map.spawn.z, 'vancouver', slopeMult);
    liveWorldRefs.playerPos.x = map.spawn.x;
    liveWorldRefs.playerPos.y = elev + 0.66;
    liveWorldRefs.playerPos.z = map.spawn.z;
    liveWorldRefs.playerRotY = map.spawn.rotationY;
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingReset = {
      x: map.spawn.x,
      z: map.spawn.z,
      rotationY: map.spawn.rotationY,
      gear,
    };
    const nextMode = s.mode === 'freedrive' ? 'freedrive' : 'vancouver';
    set({
      mode: nextMode,
      vancouverMap: map,
      activeMap: map,
      activeRoute: null,
      openDataStatus: statusText,
      openDataLoading: false,
    });
  },

  loadPointGreyDefaultMap: async () => {
    const setLoad = (progress: number, stage: string) =>
      set({ mapLoading: { active: true, progress, stage } });

    setLoad(10, '載入溫哥華市全區路網、斑馬線與真實單車徑...');
    try {
      const map = await fetchCityMapWithProgress('/maps/vancouver-city.json', setLoad);
      if (map?.roads?.length) {
        setLoad(95, '預熱溫哥華 16,000+ 條道路空間索引與 3D 地形...');
        getMapSpatialIndex(map);
        const rc = map.sourceMeta?.recordCounts;
        get().setVancouverMap(
          map,
          `已載入全溫哥華市 1:1 實景地圖（${rc?.streets ?? map.roads.length} 條道路 · ${rc?.signals ?? 0} 交通燈 · ${rc?.stops ?? 0} STOP · ${rc?.crosswalks ?? 0} 斑馬線 · ${rc?.bikeways ?? 0} 真實單車徑）`
        );
        set({ mapLoading: { active: true, progress: 100, stage: '溫哥華市 3D 實景就緒！' } });
        window.setTimeout(() => {
          set({ mapLoading: { active: false, progress: 100, stage: '' } });
        }, 380);
        return;
      }
    } catch {
      // Fallback to Point Grey dataset if full city file unavailable
    }

    try {
      setLoad(55, '切換載入 Point Grey 考區資料...');
      const map = await fetchCityMapWithProgress('/maps/point-grey-icbc.json', setLoad);
      if (map?.roads?.length) {
        getMapSpatialIndex(map);
        const rc = map.sourceMeta?.recordCounts;
        get().setVancouverMap(
          map,
          `已載入 Point Grey ICBC 考區（${rc?.streets ?? map.roads.length} 條道路 · ${rc?.buildings ?? map.buildings.length} 棟建築）`
        );
      }
    } catch {
      // Keep Kitsilano preset seamlessly if offline
    } finally {
      set({ mapLoading: { active: false, progress: 100, stage: '' } });
    }
  },

  setOpenDataLoading: (loading, status) =>
    set((s) => ({
      openDataLoading: loading,
      openDataStatus: status ?? s.openDataStatus,
    })),

  setMapLoading: (active, progress = 50, stage = '載入地圖資料...') =>
    set({ mapLoading: { active, progress, stage } }),

  showPositiveNotice: (msg) => set({ icbcPositiveNotice: msg }),

  updateSettings: (patch) =>
    set((s) => {
      const next = { ...s.settings, ...patch };
      saveSettings(next);
      return { settings: next };
    }),

  resetSettings: () => {
    saveSettings(DEFAULT_SETTINGS);
    set({ settings: DEFAULT_SETTINGS });
  },

  toggleSemanticOverlay: () => set((s) => ({ showSemanticOverlay: !s.showSemanticOverlay })),
  toggleSeatMirrorPanel: () =>
    set((s) => ({
      showSeatMirrorPanel: !s.showSeatMirrorPanel,
      showTrafficDataPanel: false,
    })),
  toggleTrafficDataPanel: () =>
    set((s) => ({
      showTrafficDataPanel: !s.showTrafficDataPanel,
      showSeatMirrorPanel: false,
    })),
  setShowICBCReport: (show) => set({ showICBCReport: show }),
  toggleControlsHelp: () => set((s) => ({ showControlsHelp: !s.showControlsHelp })),
  setShowSettingsModal: (show) =>
    set({
      showSettingsModal: show,
      showSeatMirrorPanel: false,
      showTrafficDataPanel: false,
    }),
  setShowWorldMapModal: (show) => set({ showWorldMapModal: show }),

  setRouteDestination: (target, destinationName) => {
    const s = get();
    const route = computeRoadRoute(
      { x: liveWorldRefs.playerPos.x, z: liveWorldRefs.playerPos.z },
      target,
      s.activeMap,
      destinationName
    );
    set({ activeRoute: route });
  },

  refreshRouteFromCurrentPos: () => {
    const s = get();
    if (!s.activeRoute) return;
    const distToGoal = Math.hypot(
      liveWorldRefs.playerPos.x - s.activeRoute.destination.x,
      liveWorldRefs.playerPos.z - s.activeRoute.destination.z
    );
    if (distToGoal < 9) {
      // Arrived at GTA GPS destination!
      set({ activeRoute: null });
      return;
    }
    const updated = computeRoadRoute(
      { x: liveWorldRefs.playerPos.x, z: liveWorldRefs.playerPos.z },
      s.activeRoute.destination,
      s.activeMap,
      s.activeRoute.destinationName
    );
    set({ activeRoute: updated });
  },

  clearRoute: () => set({ activeRoute: null }),

  teleportVehicle: (x, z, rotationY) => {
    const s = get();
    const rot = rotationY ?? s.telemetry.rotationY;
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingReset = { x, z, rotationY: rot, gear };
    set({
      collisionCount: 0,
      telemetry: {
        ...s.telemetry,
        x,
        z,
        rotationY: rot,
        speedKmh: 0,
        speedMs: 0,
        gear,
        handbrake: false,
        stalled: false,
      },
    });
  },

  updateSeat: (patch) => set((s) => ({ seat: { ...s.seat, ...patch } })),
  resetSeat: () => set({ seat: { height: 0, foreAft: 0 } }),

  updateMirrorAngle: (which, yawDeg, pitchDeg) =>
    set((s) => ({
      mirrors: { ...s.mirrors, [which]: { yawDeg, pitchDeg } },
    })),
  toggleMirrorsEnabled: () =>
    set((s) => ({ mirrors: { ...s.mirrors, enabled: !s.mirrors.enabled } })),
  resetMirrors: () =>
    set((s) => ({
      mirrors: {
        enabled: s.mirrors.enabled,
        left: { yawDeg: 0, pitchDeg: 0 },
        center: { yawDeg: 0, pitchDeg: 0 },
        right: { yawDeg: 0, pitchDeg: 0 },
      },
    })),

  setGear: (gear) =>
    set((s) => ({
      telemetry: { ...s.telemetry, gear, stalled: false },
    })),

  setTransmission: (transmission) =>
    set((s) => ({
      telemetry: {
        ...s.telemetry,
        transmission,
        gear: transmission === 'auto' ? 'D' : '1',
        stalled: false,
      },
    })),

  setTurnSignal: (turnSignal) =>
    set((s) => ({
      telemetry: {
        ...s.telemetry,
        turnSignal: s.telemetry.turnSignal === turnSignal ? 'off' : turnSignal,
      },
    })),

  toggleHandbrake: () =>
    set((s) => ({
      telemetry: { ...s.telemetry, handbrake: !s.telemetry.handbrake },
    })),

  restartEngine: () =>
    set((s) => ({
      telemetry: { ...s.telemetry, stalled: false, rpm: 900 },
    })),

  resetVehicleToSpawn: () => {
    const s = get();
    const spawn = s.mode === 'parking' ? s.activeParkingBay.spawn : s.activeMap.spawn;
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingReset = {
      x: spawn.x,
      z: spawn.z,
      rotationY: spawn.rotationY,
      gear,
    };
    set({
      collisionCount: 0,
      telemetry: {
        ...s.telemetry,
        x: spawn.x,
        z: spawn.z,
        rotationY: spawn.rotationY,
        speedKmh: 0,
        speedMs: 0,
        gear,
        handbrake: false,
        stalled: false,
        turnSignal: 'off',
      },
    });
  },

  updateTelemetry: (patch) =>
    set((s) => ({
      telemetry: { ...s.telemetry, ...patch },
    })),

  setTrafficPreset: (presetId) => set({ trafficFlow: getPresetTrafficFlow(presetId) }),
  setManualCongestion: (ratio) =>
    set({
      trafficFlow: deriveTrafficFlow(
        ratio,
        50,
        'simulated',
        'midday',
        `手動調整交通擁擠度 ${Math.round(ratio * 100)}%`
      ),
    }),
  setTrafficFlowState: (trafficFlow) => set({ trafficFlow }),

  recordICBCIncident: ({ itemKey, titleZh, titleEn, tipZh, severity, location }) => {
    // Road Tester & Free Drive modes NEVER deduct ICBC demerits or pop up error alerts!
    const curMode = get().mode;
    if (curMode === 'tester' || curMode === 'freedrive') return;

    const now = Date.now();
    const cooldownKey = `${itemKey}_${titleZh}`;
    const last = incidentCooldowns.get(cooldownKey) ?? 0;
    if (now - last < 4500) return;
    incidentCooldowns.set(cooldownKey, now);

    const def = criteriaByKey.get(itemKey);
    if (!def) return;

    const resolvedSeverity = severity ?? (def.demeritPerMark === 10 ? 'major' : 'minor');

    set((s) => {
      const prevMarks = s.icbc.marksByItem[itemKey] ?? 0;
      const nextMarks = prevMarks + 1;
      const nextMarksByItem = { ...s.icbc.marksByItem, [itemKey]: nextMarks };
      const totalDemerits = s.icbc.totalDemerits + def.demeritPerMark;
      const dangerousActions =
        s.icbc.dangerousActions + (resolvedSeverity === 'dangerous_action' ? 1 : 0);
      const violations =
        s.icbc.violations + (resolvedSeverity === 'violation' ? 1 : 0);

      const cutoffReached =
        s.icbc.cutoffReached ||
        (def.maxMarksBeforeFail !== null && nextMarks >= def.maxMarksBeforeFail);

      const exceedsDemerits = totalDemerits > s.icbc.maxDemeritsAllowed || cutoffReached;
      const failReasons = {
        exceedsDemerits,
        dangerousAction: dangerousActions > 0,
        violation: violations > 0,
      };
      const passed = !(
        failReasons.exceedsDemerits ||
        failReasons.dangerousAction ||
        failReasons.violation
      );

      const incident: ICBCIncident = {
        id: `${now}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        itemKey,
        section: def.section,
        titleZh,
        titleEn: titleEn || def.labelEn,
        tipZh,
        demerits: def.demeritPerMark,
        severity: resolvedSeverity,
        location: location || s.telemetry.currentRoadName || 'Vancouver Road',
      };

      return {
        icbc: {
          ...s.icbc,
          totalDemerits,
          dangerousActions,
          violations,
          cutoffReached,
          passed,
          failReasons,
          marksByItem: nextMarksByItem,
          incidents: [incident, ...s.icbc.incidents].slice(0, 60),
          latestToast: incident,
        },
      };
    });
  },

  clearLatestToast: () =>
    set((s) => ({
      icbc: { ...s.icbc, latestToast: null },
    })),

  resetICBCTest: () => {
    incidentCooldowns.clear();
    set({ icbc: createInitialICBCState(), collisionCount: 0 });
  },

  setParkingEval: (parkingEval) => set({ parkingEval }),

  registerCollision: (otherLabel) => {
    const s = get();
    const speedImpact = Math.max(0.4, Math.min(1.5, Math.abs(liveWorldRefs.playerSpeedMs) / 6));
    liveWorldRefs.impactShake = Math.max(liveWorldRefs.impactShake, 0.22 * speedImpact);
    liveWorldRefs.collisionKnockbackAt = Date.now();
    playCollisionThud(speedImpact, s.settings.soundEnabled);

    set({ collisionCount: s.collisionCount + 1 });
    if (s.mode === 'tester' || s.mode === 'freedrive') return; // No ICBC scoring or error popups in Tester / Free Drive!
    get().recordICBCIncident({
      itemKey: s.mode === 'parking' ? 'vh_parking' : 'rp_steering',
      titleZh: `發生碰撞 (${otherLabel})`,
      titleEn: `Collision / Contact (${otherLabel})`,
      tipZh: '任何碰撞或擦碰屬於 ICBC 危險行為 (DA)，路試會即時判定不合格！請減慢車速並多觀察鏡面。',
      severity: 'dangerous_action',
    });
  },
}));
