import { create } from 'zustand';
import { VANCOUVER_FALLBACK_MAP } from '../world/data/vancouverFallback';
import {
  deriveTrafficFlow,
  getInitialTomTomTrafficFlow,
  getPresetTrafficFlow,
  TrafficFlowState,
  TrafficPresetId,
} from '../services/tomtomTraffic';
import { RoadMapData, SignalPhaseState, Vec2 } from '../types/map';
import {
  ControlMode,
  DrivingCameraMode,
  GameSettings,
  GearValue,
  MirrorConfig,
  OnFootCameraMode,
  PlayerTelemetry,
  SeatConfig,
  TransmissionMode,
  TurnSignalState,
} from '../types/player';
import { fetchCityMapWithProgress } from '../world/utils/mapLoader';
import { computeRoadRoute, RouteResult } from '../world/utils/pathfinding';
import { getMapSpatialIndex } from '../world/utils/spatialIndex';
import { getTerrainHeight, setActiveElevationGrid } from '../world/utils/terrain';
import { playCarDoorSound, playCollisionThud } from '../audio/soundFx';

/**
 * Snaps any arbitrary (x, z) coordinate onto the nearest road segment's right-hand travel lane
 * using O(1) spatial hashing (instant across all 17,858 City of Vancouver streets!).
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
    // Pass 0 prefers surface streets within 40m; Pass 1 allows snapping directly onto Vancouver bridges!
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

const DEFAULT_SETTINGS: GameSettings = {
  drivingControlScheme: 'real_pedals',
  steeringSensitivity: 0.95,
  mouseLookSensitivity: 1.0,
  cameraFov: 70,
  enableHills: true,
  slopeIntensity: 1.0,
  roadCondition: 'dry',
  soundEnabled: true,
  routeColor: '#d946ef', // GTA Neon Purple
};

function loadSettings(): GameSettings {
  try {
    const raw =
      localStorage.getItem('vcs_settings_v1') || localStorage.getItem('vds_settings_v1');
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<GameSettings>) };
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

function saveSettings(s: GameSettings) {
  try {
    localStorage.setItem('vcs_settings_v1', JSON.stringify(s));
  } catch {
    // ignore
  }
}

function createInitialTelemetry(map: RoadMapData): PlayerTelemetry {
  const elev = getTerrainHeight(map.spawn.x, map.spawn.z, 1.0);
  return {
    x: map.spawn.x,
    y: elev + 0.66,
    z: map.spawn.z,
    rotationY: map.spawn.rotationY,
    elevationMeters: Math.round(elev * 10) / 10,
    slopePercent: 0,

    vehicleX: map.spawn.x,
    vehicleY: elev + 0.66,
    vehicleZ: map.spawn.z,
    vehicleRotY: map.spawn.rotationY,
    speedMs: 0,
    speedKmh: 0,
    steeringAngle: 0,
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

    walkSpeedMs: 0,
    isSprinting: false,
    isGrounded: true,
    distanceToVehicleMeters: 0,
    canEnterVehicle: true,
    nearShoreline: false,

    currentRoadName: 'W Broadway',
    currentSpeedLimitKmh: 50,
    nearestIntersectionName: null,
    currentAreaName: null,
  };
}

/** Shared high-frequency mutable state read inside Three.js useFrame without React re-renders */
export const liveWorldRefs = {
  /** Active player position (car when driving, character avatar when on foot) — drives 3D world streaming & sunlight! */
  playerPos: { x: VANCOUVER_FALLBACK_MAP.spawn.x, y: 4.5, z: VANCOUVER_FALLBACK_MAP.spawn.z },
  playerRotY: VANCOUVER_FALLBACK_MAP.spawn.rotationY,
  playerSpeedMs: 0,
  playerSteering: 0,
  playerBridgeLift: 0,

  /** Persistent personal vehicle world transform (remains parked in 3D when player exits on foot!) */
  vehiclePos: { x: VANCOUVER_FALLBACK_MAP.spawn.x, y: 4.5, z: VANCOUVER_FALLBACK_MAP.spawn.z },
  vehicleRotY: VANCOUVER_FALLBACK_MAP.spawn.rotationY,
  vehicleBridgeLift: 0,
  vehiclePitch: 0,
  vehicleRoll: 0,

  /** Playable on-foot avatar animation state */
  avatarPos: { x: VANCOUVER_FALLBACK_MAP.spawn.x, y: 4.0, z: VANCOUVER_FALLBACK_MAP.spawn.z },
  avatarRotY: VANCOUVER_FALLBACK_MAP.spawn.rotationY,
  avatarWalkCycle: 0,
  avatarMoveSpeed: 0,
  avatarGrounded: true,

  headYaw: 0,
  headPitch: 0,
  impactShake: 0,
  lastTeleportAt: Date.now(),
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

  pendingVehicleReset: null as {
    x: number;
    z: number;
    rotationY: number;
    gear?: GearValue;
    alsoMovePlayer?: boolean;
  } | null,
  pendingOnFootSpawn: null as { x: number; z: number; rotationY: number; bridgeLift: number } | null,
};

export interface GameStore {
  controlMode: ControlMode;
  vancouverMap: RoadMapData;
  activeMap: RoadMapData;
  drivingCameraMode: DrivingCameraMode;
  onFootCameraMode: OnFootCameraMode;

  showSemanticOverlay: boolean;
  showTrafficDataPanel: boolean;
  showSettingsModal: boolean;
  showWorldMapModal: boolean;

  settings: GameSettings;
  seat: SeatConfig;
  mirrors: MirrorConfig;
  telemetry: PlayerTelemetry;
  trafficFlow: TrafficFlowState;
  openDataStatus: string;
  openDataLoading: boolean;
  mapLoading: { active: boolean; progress: number; stage: string };
  activeRoute: RouteResult | null;
  worldToast: string | null;

  // Map & World Actions
  loadVancouverCityMap: () => Promise<void>;
  setVancouverMap: (map: RoadMapData, statusText: string) => void;
  setOpenDataLoading: (loading: boolean, status?: string) => void;
  setMapLoading: (active: boolean, progress?: number, stage?: string) => void;
  showToast: (msg: string | null) => void;

  // GTA Driving <-> On-Foot Exploration Actions
  exitVehicle: () => void;
  enterVehicle: () => void;
  callVehicleNearby: () => void;
  setDrivingCameraMode: (cam: DrivingCameraMode) => void;
  setOnFootCameraMode: (cam: OnFootCameraMode) => void;
  cycleActiveCameraMode: () => void;

  // Settings & UI Panels
  updateSettings: (patch: Partial<GameSettings>) => void;
  resetSettings: () => void;
  toggleSemanticOverlay: () => void;
  toggleTrafficDataPanel: () => void;
  setShowSettingsModal: (show: boolean) => void;
  setShowWorldMapModal: (show: boolean) => void;

  // GPS Navigation & Teleport
  setRouteDestination: (target: Vec2, destinationName?: string) => void;
  refreshRouteFromCurrentPos: () => void;
  clearRoute: () => void;
  teleportPlayer: (x: number, z: number, rotationY?: number) => void;

  // Vehicle Interior / Controls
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
  resetToCitySpawn: () => void;
  updateTelemetry: (patch: Partial<PlayerTelemetry>) => void;

  // Traffic Flow
  setTrafficPreset: (presetId: Exclude<TrafficPresetId, 'tomtom_live'>) => void;
  setManualCongestion: (ratio: number) => void;
  setTrafficFlowState: (flow: TrafficFlowState) => void;

  // Physics Feedback
  registerCollision: (otherLabel: string) => void;
}

export const useGameStore = create<GameStore>((set, get) => ({
  controlMode: 'driving',
  vancouverMap: VANCOUVER_FALLBACK_MAP,
  activeMap: VANCOUVER_FALLBACK_MAP,
  drivingCameraMode: 'chase',
  onFootCameraMode: 'third_person',

  showSemanticOverlay: false,
  showTrafficDataPanel: false,
  showSettingsModal: false,
  showWorldMapModal: false,

  settings: loadSettings(),
  seat: { height: 0, foreAft: 0 },
  mirrors: {
    left: { yawDeg: 0, pitchDeg: 0 },
    center: { yawDeg: 0, pitchDeg: 0 },
    right: { yawDeg: 0, pitchDeg: 0 },
    enabled: false,
  },
  telemetry: createInitialTelemetry(VANCOUVER_FALLBACK_MAP),
  trafficFlow: getInitialTomTomTrafficFlow(),
  openDataStatus: '正在載入全溫哥華市 1:1 靜態道路與城市資料...',
  openDataLoading: true,
  mapLoading: { active: true, progress: 8, stage: '初始化溫哥華開放世界城市模擬...' },
  activeRoute: null,
  worldToast: null,

  showToast: (msg) => set({ worldToast: msg }),

  setDrivingCameraMode: (drivingCameraMode) => set({ drivingCameraMode }),
  setOnFootCameraMode: (onFootCameraMode) => set({ onFootCameraMode }),

  cycleActiveCameraMode: () => {
    const s = get();
    if (s.controlMode === 'driving') {
      const order: DrivingCameraMode[] = ['chase', 'cockpit', 'topdown'];
      const next = order[(order.indexOf(s.drivingCameraMode) + 1) % order.length];
      set({ drivingCameraMode: next });
    } else {
      set({
        onFootCameraMode: s.onFootCameraMode === 'third_person' ? 'first_person' : 'third_person',
      });
    }
  },

  exitVehicle: () => {
    const s = get();
    if (s.controlMode === 'on_foot') return;
    if (Math.abs(liveWorldRefs.playerSpeedMs) * 3.6 > 18) {
      set({ worldToast: '請先減速至 18 km/h 以下再按 F 下車！' });
      return;
    }

    const vx = liveWorldRefs.vehiclePos.x;
    const vz = liveWorldRefs.vehiclePos.z;
    const vRot = liveWorldRefs.vehicleRotY;
    // Spawn on driver's left side (~1.65m outward from vehicle left door)
    const leftX = -Math.cos(vRot);
    const leftZ = Math.sin(vRot);
    const exitX = vx + leftX * 1.68;
    const exitZ = vz + leftZ * 1.68;

    playCarDoorSound(false, s.settings.soundEnabled);
    liveWorldRefs.playerSpeedMs = 0;
    liveWorldRefs.pendingOnFootSpawn = {
      x: exitX,
      z: exitZ,
      rotationY: vRot,
      bridgeLift: liveWorldRefs.vehicleBridgeLift,
    };

    set({
      controlMode: 'on_foot',
      worldToast: '🚶 已下車進入自由探索模式（WASD 移動 · Shift 奔跑 · Space 跳躍 · F 上車）',
      telemetry: {
        ...s.telemetry,
        speedMs: 0,
        speedKmh: 0,
        throttle: 0,
        brake: 0,
        handbrake: true,
        turnSignal: 'off',
        distanceToVehicleMeters: 1.7,
        canEnterVehicle: true,
      },
    });
  },

  enterVehicle: () => {
    const s = get();
    if (s.controlMode === 'driving') return;
    const dist = Math.hypot(
      liveWorldRefs.playerPos.x - liveWorldRefs.vehiclePos.x,
      liveWorldRefs.playerPos.z - liveWorldRefs.vehiclePos.z
    );
    if (dist > 5.0) {
      set({
        worldToast: `車輛距離 ${Math.round(dist)}m（靠近至 5m 內按 F 上車，或按 G 呼叫車輛到身邊）`,
      });
      return;
    }

    playCarDoorSound(true, s.settings.soundEnabled);
    liveWorldRefs.playerPos.x = liveWorldRefs.vehiclePos.x;
    liveWorldRefs.playerPos.y = liveWorldRefs.vehiclePos.y;
    liveWorldRefs.playerPos.z = liveWorldRefs.vehiclePos.z;
    liveWorldRefs.playerRotY = liveWorldRefs.vehicleRotY;
    liveWorldRefs.playerBridgeLift = liveWorldRefs.vehicleBridgeLift;

    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    set({
      controlMode: 'driving',
      worldToast: '🚗 已上車駕駛（Shift 油門 / Space 煞車 / A·D 轉向 · F 下車）',
      telemetry: {
        ...s.telemetry,
        gear,
        handbrake: false,
        walkSpeedMs: 0,
        isSprinting: false,
        distanceToVehicleMeters: 0,
        canEnterVehicle: true,
      },
    });
  },

  callVehicleNearby: () => {
    const s = get();
    const snapped = snapToNearestRoadLane(
      liveWorldRefs.playerPos.x,
      liveWorldRefs.playerPos.z,
      s.activeMap
    );
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    liveWorldRefs.pendingVehicleReset = {
      x: snapped.x,
      z: snapped.z,
      rotationY: snapped.rotationY,
      gear,
      alsoMovePlayer: false,
    };
    playCarDoorSound(true, s.settings.soundEnabled);
    set({
      worldToast: `🚗 已將你的座駕送達附近路面（${snapped.roadName}），靠近後按 F 上車`,
    });
  },

  setVancouverMap: (map, statusText) => {
    const s = get();
    setActiveElevationGrid(map.elevationGrid ?? null);
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    const slopeMult = s.settings.enableHills ? s.settings.slopeIntensity : 0;
    const elev = getTerrainHeight(map.spawn.x, map.spawn.z, slopeMult);

    liveWorldRefs.playerPos.x = map.spawn.x;
    liveWorldRefs.playerPos.y = elev + 0.66;
    liveWorldRefs.playerPos.z = map.spawn.z;
    liveWorldRefs.playerRotY = map.spawn.rotationY;
    liveWorldRefs.vehiclePos.x = map.spawn.x;
    liveWorldRefs.vehiclePos.y = elev + 0.66;
    liveWorldRefs.vehiclePos.z = map.spawn.z;
    liveWorldRefs.vehicleRotY = map.spawn.rotationY;
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingVehicleReset = {
      x: map.spawn.x,
      z: map.spawn.z,
      rotationY: map.spawn.rotationY,
      gear,
      alsoMovePlayer: true,
    };

    set({
      controlMode: 'driving',
      vancouverMap: map,
      activeMap: map,
      activeRoute: null,
      openDataStatus: statusText,
      openDataLoading: false,
    });
  },

  loadVancouverCityMap: async () => {
    const setLoad = (progress: number, stage: string) =>
      set({ mapLoading: { active: true, progress, stage } });

    setLoad(10, '載入溫哥華市全區靜態道路網、橋樑與單車徑...');
    try {
      const map = await fetchCityMapWithProgress('/maps/roads/vancouver-city.json', setLoad);
      if (map?.roads?.length) {
        setLoad(95, '建立 17,858 條溫哥華道路空間索引與 3D 地形...');
        getMapSpatialIndex(map);
        const rc = map.sourceMeta?.recordCounts;
        get().setVancouverMap(
          map,
          `已載入全溫哥華市 1:1 靜態地圖（${rc?.streets ?? map.roads.length} 條道路 · ${rc?.signals ?? 0} 交通燈 · ${rc?.stops ?? 0} STOP · ${rc?.crosswalks ?? 0} 斑馬線 · ${rc?.bikeways ?? 0} 真實單車徑 · ${(rc?.buildings ?? 0).toLocaleString()} 建築）`
        );
        set({ mapLoading: { active: true, progress: 100, stage: '溫哥華開放世界就緒！' } });
        window.setTimeout(() => {
          set({ mapLoading: { active: false, progress: 100, stage: '' } });
        }, 360);
        return;
      }
    } catch {
      // Fallback to Point Grey sector if full city file unavailable
    }

    try {
      setLoad(55, '切換載入 Point Grey 分區備援資料...');
      const map = await fetchCityMapWithProgress('/maps/regions/point-grey-sector.json', setLoad);
      if (map?.roads?.length) {
        getMapSpatialIndex(map);
        const rc = map.sourceMeta?.recordCounts;
        get().setVancouverMap(
          map,
          `已載入 Point Grey 分區備援地圖（${rc?.streets ?? map.roads.length} 條道路 · ${rc?.buildings ?? map.buildings.length} 棟建築）`
        );
      }
    } catch {
      // Stay on Kitsilano offline fallback seamlessly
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
  toggleTrafficDataPanel: () =>
    set((s) => ({ showTrafficDataPanel: !s.showTrafficDataPanel })),
  setShowSettingsModal: (show) =>
    set({ showSettingsModal: show, showTrafficDataPanel: false }),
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
      set({ activeRoute: null, worldToast: `📍 已抵達目的地：${s.activeRoute.destinationName || '導航終點'}` });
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

  teleportPlayer: (x, z, rotationY) => {
    const s = get();
    const rot = rotationY ?? s.telemetry.rotationY;
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingVehicleReset = {
      x,
      z,
      rotationY: rot,
      gear,
      alsoMovePlayer: true,
    };

    if (s.controlMode === 'on_foot') {
      const leftX = -Math.cos(rot);
      const leftZ = Math.sin(rot);
      liveWorldRefs.pendingOnFootSpawn = {
        x: x + leftX * 1.8,
        z: z + leftZ * 1.8,
        rotationY: rot,
        bridgeLift: 0,
      };
    }

    set({
      telemetry: {
        ...s.telemetry,
        x,
        z,
        rotationY: rot,
        vehicleX: x,
        vehicleZ: z,
        vehicleRotY: rot,
        speedKmh: 0,
        speedMs: 0,
        gear,
        handbrake: s.controlMode === 'on_foot',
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

  resetToCitySpawn: () => {
    const s = get();
    const spawn = s.activeMap.spawn;
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingVehicleReset = {
      x: spawn.x,
      z: spawn.z,
      rotationY: spawn.rotationY,
      gear,
      alsoMovePlayer: true,
    };
    set({
      controlMode: 'driving',
      worldToast: '📍 已重設至溫哥華起點',
      telemetry: {
        ...s.telemetry,
        x: spawn.x,
        z: spawn.z,
        rotationY: spawn.rotationY,
        vehicleX: spawn.x,
        vehicleZ: spawn.z,
        vehicleRotY: spawn.rotationY,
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

  registerCollision: (_otherLabel) => {
    const s = get();
    if (s.controlMode === 'on_foot') return;
    const speedImpact = Math.max(0.35, Math.min(1.4, Math.abs(liveWorldRefs.playerSpeedMs) / 6));
    liveWorldRefs.impactShake = Math.max(liveWorldRefs.impactShake, 0.2 * speedImpact);
    liveWorldRefs.collisionKnockbackAt = Date.now();
    playCollisionThud(speedImpact, s.settings.soundEnabled);
  },
}));
