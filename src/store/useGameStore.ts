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
  ActiveInteractionPrompt,
  ActiveTrainRideStatus,
  ActiveVehicleState,
  BackpackItem,
  CompassHistoryEntry,
  ControlMode,
  DataOverlayLayers,
  DeathRespawnState,
  DrivingCameraMode,
  GameSettings,
  GearValue,
  MirrorConfig,
  OnFootCameraMode,
  PlayerTelemetry,
  PlayerVitals,
  RideHistoryEntry,
  SeatConfig,
  SkyTrainRideState,
  StealableVehicleDef,
  TransmissionMode,
  TurnSignalState,
} from '../types/player';
import { fetchCityMapWithProgress } from '../world/utils/mapLoader';
import { computeRoadRoute, RouteResult } from '../world/utils/pathfinding';
import { getMapSpatialIndex } from '../world/utils/spatialIndex';
import { getTerrainHeight, setActiveElevationGrid } from '../world/utils/terrain';
import {
  advanceGtaClockHours,
  computeDayNightLighting,
  DayNightLighting,
} from '../world/utils/dayNightCycle';
import { findNearestRespawnHospital } from '../world/data/vancouverHospitals';
import {
  getProjectedSkyTrainNetwork,
  getSkyTrainStationElevations,
  SKYTRAIN_LINES,
  SKYTRAIN_PLATFORM_HEIGHT,
  SkyTrainLineId,
  stationLocalToWorld,
} from '../world/data/vancouverSkytrain';
import { LiveSkyTrainState } from '../world/data/skytrainSim';
import {
  fetchTransLinkSkyTrainSchedule,
  getDefaultTransLinkSchedule,
  TransLinkScheduleState,
} from '../services/translinkSkytrain';
import { playCarDoorSound, playCollisionThud } from '../audio/soundFx';

/** Fixed GPS navigation route color across 3D world, circular minimap, and full-screen map */
export const GPS_ROUTE_COLOR = '#d946ef' as const;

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
  steeringSensitivity: 0.95,
  mouseLookSensitivity: 1.0,
  cameraFov: 70,
  enableHills: true,
  slopeIntensity: 1.0,
  roadCondition: 'dry',
  soundEnabled: true,
  timeMode: 'gta_cycle',
  customHour: 14,
  touchControlsMode: 'auto',
};

const DEFAULT_VITALS: PlayerVitals = {
  health: 100,
  maxHealth: 100,
  stamina: 100,
  maxStamina: 100,
  staminaExhausted: false,
  money: 500, // Foundational starting cash ($500 CAD)
};

const DEFAULT_DATA_OVERLAY_LAYERS: DataOverlayLayers = {
  speedLimits: false,
  turnRestrictions: false,
  trafficSignals: false,
  stopSigns: false,
  oneway: false,
  bikeways: false,
  crosswalks: false,
  hospitals: false,
  skytrain: false,
  zoning: false,
  bridges: false,
};

export const SKYTRAIN_SINGLE_FARE_CAD = 3.2;

function loadCompassBalance(): number {
  try {
    const raw = localStorage.getItem('vcs_compass_balance_v1');
    if (raw) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) return Math.round(n * 100) / 100;
    }
  } catch {
    // ignore
  }
  return 10.0;
}

function saveCompassBalance(bal: number) {
  try {
    localStorage.setItem('vcs_compass_balance_v1', String(Math.round(bal * 100) / 100));
  } catch {
    // ignore
  }
}

const INITIAL_BACKPACK_ITEMS: BackpackItem[] = [
  {
    id: 'weapon_fists',
    nameZh: '徒手格鬥',
    category: 'weapon',
    quantity: 1,
    equipped: true,
    descriptionZh: '預設近身格鬥狀態（未來將於溫哥華武器系統擴充更多武器裝備）。',
  },
  {
    id: 'car_key_fob',
    nameZh: '個人座駕晶片鑰匙',
    category: 'key',
    quantity: 1,
    descriptionZh: '可隨時靠近載具按 [F] 駕駛，或透過手機／[G] 呼叫座駕。',
  },
  {
    id: 'compass_card',
    nameZh: 'TransLink Compass Card',
    category: 'card',
    quantity: 1,
    descriptionZh: '大溫哥華交通智慧卡（未來將開放搭乘 SkyTrain 與巴士）。',
  },
  {
    id: 'bc_id_card',
    nameZh: 'BC 省駕照與身分證',
    category: 'card',
    quantity: 1,
    descriptionZh: '溫哥華合法駕駛執照與居民證件。',
  },
  {
    id: 'medkit_small',
    nameZh: '隨身急救包',
    category: 'supply',
    quantity: 2,
    descriptionZh: '緊急醫療敷料，使用後立即恢復 +35 生命值。',
    usable: true,
    effectKind: 'heal',
    effectAmount: 35,
  },
  {
    id: 'energy_drink',
    nameZh: '溫哥華機能飲品',
    category: 'supply',
    quantity: 3,
    descriptionZh: '快速補充體力，使用後立即回滿 100 體力值。',
    usable: true,
    effectKind: 'stamina',
    effectAmount: 100,
  },
];

function loadSettings(): GameSettings {
  try {
    const rawV3 = localStorage.getItem('vcs_settings_v3');
    if (rawV3) {
      const parsed = JSON.parse(rawV3) as Partial<GameSettings>;
      return { ...DEFAULT_SETTINGS, ...parsed };
    }
    const rawOld =
      localStorage.getItem('vcs_settings_v2') ||
      localStorage.getItem('vcs_settings_v1') ||
      localStorage.getItem('vds_settings_v1');
    if (rawOld) {
      const parsed = JSON.parse(rawOld) as Partial<GameSettings>;
      // Migrate previous users smoothly onto GTA standard time speed
      return { ...DEFAULT_SETTINGS, ...parsed, timeMode: 'gta_cycle' };
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

function saveSettings(s: GameSettings) {
  try {
    localStorage.setItem('vcs_settings_v3', JSON.stringify(s));
  } catch {
    // ignore
  }
}

function loadVitals(): PlayerVitals {
  try {
    const raw = localStorage.getItem('vcs_player_vitals_v1');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PlayerVitals>;
      return {
        ...DEFAULT_VITALS,
        health:
          typeof parsed.health === 'number'
            ? Math.max(10, Math.min(100, parsed.health))
            : DEFAULT_VITALS.health,
        money: typeof parsed.money === 'number' && Number.isFinite(parsed.money) ? parsed.money : DEFAULT_VITALS.money,
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_VITALS;
}

function saveVitals(v: PlayerVitals) {
  try {
    localStorage.setItem(
      'vcs_player_vitals_v1',
      JSON.stringify({ health: Math.round(v.health), money: Math.round(v.money) })
    );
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
    headingYaw: map.spawn.rotationY,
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
    currentZoningDistrict: null,
    currentZoningNameZh: null,
  };
}

/** Shared high-frequency mutable state read inside Three.js useFrame & CircularMinimap without React re-renders */
export const liveWorldRefs = {
  /** Active player position (car when driving, character avatar when on foot) */
  playerPos: { x: VANCOUVER_FALLBACK_MAP.spawn.x, y: 4.5, z: VANCOUVER_FALLBACK_MAP.spawn.z },
  playerRotY: VANCOUVER_FALLBACK_MAP.spawn.rotationY,
  /** Smooth facing/camera yaw used for rotating the circular compass radar at 60 FPS */
  cameraYaw: VANCOUVER_FALLBACK_MAP.spawn.rotationY,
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

  /** Real-time lighting refs for 60 FPS lamp & headlight response */
  nightFactor: 0,
  headlightIntensity: 0,
  lampEmissiveIntensity: 0.45,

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
  /** Active stealable parked street cars & hospital BC ambulances registered by 3D scene */
  stealableVehicles: [] as StealableVehicleDef[],
  /** Leveled concrete hospital parking aprons + entry ramps so players & cars never sink on sloped hospital lots */
  hospitalAprons: [] as Array<{
    cx: number;
    cz: number;
    yaw: number;
    halfW: number;
    minZ: number;
    maxZ: number;
    topY: number;
  }>,
  /** Live 60 FPS positions, speeds, station stops & door states of all 3D SkyTrain trains */
  skytrainTrains: [] as LiveSkyTrainState[],
  skytrainSimTimeSec: 0,

  pendingVehicleReset: null as {
    x: number;
    z: number;
    rotationY: number;
    gear?: GearValue;
    alsoMovePlayer?: boolean;
  } | null,
  pendingOnFootSpawn: null as { x: number; z: number; rotationY: number; bridgeLift: number } | null,
  pendingStaminaRefill: false,
};

const initialSettings = loadSettings();
const initialLighting = computeDayNightLighting(initialSettings.timeMode, initialSettings.customHour);
liveWorldRefs.nightFactor = initialLighting.nightFactor;
liveWorldRefs.headlightIntensity = initialLighting.headlightIntensity;
liveWorldRefs.lampEmissiveIntensity = initialLighting.lampEmissiveIntensity;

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
  showPhoneModal: boolean;
  showBackpackModal: boolean;
  activeTicketStationId: string | null;
  activeSkyTrainStationId: string | null;
  dataOverlayLayers: DataOverlayLayers;

  settings: GameSettings;
  vitals: PlayerVitals;
  compassBalance: number;
  compassHistory: CompassHistoryEntry[];
  unlockedGateStationId: string | null;
  skytrainSchedule: TransLinkScheduleState;
  skytrainRideState: SkyTrainRideState;
  ridingTrainId: string | null;
  ridingTrainStatus: ActiveTrainRideStatus | null;
  activeVehicle: ActiveVehicleState;
  takenVehicleIds: string[];
  deathRespawn: DeathRespawnState;
  backpackItems: BackpackItem[];
  rideHistory: RideHistoryEntry[];
  dayNight: DayNightLighting;
  activeInteraction: ActiveInteractionPrompt | null;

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
  refreshDayNight: () => void;

  // Player Vitals (HP, Stamina, Cash)
  setStamina: (stamina: number, exhausted: boolean) => void;
  damagePlayer: (amount: number, reasonZh?: string) => void;
  healPlayer: (amount: number) => void;
  addMoney: (amount: number) => void;
  spendMoney: (amount: number) => boolean;

  // Unified F-Key Interaction System & GTA Vehicle Entry/Exit
  setActiveInteraction: (prompt: ActiveInteractionPrompt | null) => void;
  triggerInteraction: () => void;
  exitVehicle: () => void;
  enterVehicle: () => void;
  callVehicleNearby: () => void;
  setDrivingCameraMode: (cam: DrivingCameraMode) => void;
  setOnFootCameraMode: (cam: OnFootCameraMode) => void;
  cycleActiveCameraMode: () => void;

  // Settings, Phone, Backpack, Data Inspector & UI Panels
  updateSettings: (patch: Partial<GameSettings>) => void;
  resetSettings: () => void;
  toggleSemanticOverlay: () => void;
  toggleTrafficDataPanel: () => void;
  setShowTrafficDataPanel: (show: boolean) => void;
  setShowSettingsModal: (show: boolean) => void;
  setShowWorldMapModal: (show: boolean) => void;
  setShowPhoneModal: (show: boolean) => void;
  togglePhoneModal: () => void;
  setShowBackpackModal: (show: boolean) => void;
  toggleBackpackModal: () => void;
  closeAllModals: () => void;
  toggleDataOverlayLayer: (key: keyof DataOverlayLayers) => void;
  setAllDataOverlayLayers: (enabled: boolean) => void;
  useBackpackItem: (itemId: string) => void;
  equipBackpackItem: (itemId: string) => void;
  bookRideHail: (target: Vec2, destinationName: string, fareCad: number, distanceMeters: number) => boolean;
  triggerHospitalRespawn: (reasonZh?: string) => void;

  // Carjacking (搶車) & Multi-Vehicle Controls
  hijackVehicle: (vehicle: StealableVehicleDef) => void;
  toggleVehicleSiren: () => void;

  // SkyTrain & Compass Card System
  refreshTransLinkSchedule: () => Promise<void>;
  setActiveTicketStationId: (stationId: string | null) => void;
  setActiveSkyTrainStationId: (stationId: string | null) => void;
  topUpCompassCard: (amountCad: number) => boolean;
  tapCompassFareGate: (stationId: string, stationNameZh: string) => boolean;
  rideSkyTrainToStation: (destStationId: string, lineId: SkyTrainLineId) => void;
  boardLiveSkyTrain: (trainId: string) => void;
  exitLiveSkyTrain: () => void;
  updateRidingTrainStatus: (status: ActiveTrainRideStatus | null) => void;

  // GPS Navigation & Teleport
  setRouteDestination: (target: Vec2, destinationName?: string) => void;
  refreshRouteFromCurrentPos: () => void;
  clearRoute: () => void;
  teleportPlayer: (x: number, z: number, rotationY?: number, onFootExact?: boolean) => void;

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
  showPhoneModal: false,
  showBackpackModal: false,
  activeTicketStationId: null,
  activeSkyTrainStationId: null,
  dataOverlayLayers: { ...DEFAULT_DATA_OVERLAY_LAYERS },

  settings: initialSettings,
  vitals: loadVitals(),
  compassBalance: loadCompassBalance(),
  compassHistory: [],
  unlockedGateStationId: null,
  skytrainSchedule: getDefaultTransLinkSchedule(initialLighting.hoursFloat),
  skytrainRideState: { active: false, fromName: '', toName: '', lineNameZh: '', lineColor: '#005DAA' },
  ridingTrainId: null,
  ridingTrainStatus: null,
  activeVehicle: {
    kind: 'sedan',
    color: '#f8fafc',
    labelZh: '溫哥華白色轎車',
    sirenActive: false,
  },
  takenVehicleIds: [],
  deathRespawn: { active: false, hospitalName: '', hospitalAddress: '', feeCad: 0 },
  backpackItems: INITIAL_BACKPACK_ITEMS,
  rideHistory: [],
  dayNight: initialLighting,
  activeInteraction: {
    id: 'vehicle_exit',
    kind: 'vehicle_exit',
    keyHint: 'F',
    labelZh: '下車自由探索',
    detailZh: '將載具停放於原地並步行探索',
  },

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

  refreshDayNight: () => {
    const s = get().settings;
    const next = computeDayNightLighting(s.timeMode, s.customHour);
    liveWorldRefs.nightFactor = next.nightFactor;
    liveWorldRefs.headlightIntensity = next.headlightIntensity;
    liveWorldRefs.lampEmissiveIntensity = next.lampEmissiveIntensity;
    set({ dayNight: next });
  },

  setStamina: (stamina, staminaExhausted) =>
    set((s) => {
      const clamped = Math.max(0, Math.min(s.vitals.maxStamina, stamina));
      if (
        Math.abs(clamped - s.vitals.stamina) < 0.25 &&
        staminaExhausted === s.vitals.staminaExhausted
      ) {
        return s;
      }
      return {
        vitals: { ...s.vitals, stamina: clamped, staminaExhausted },
      };
    }),

  damagePlayer: (amount, reasonZh) => {
    if (amount <= 0) return;
    const cur = get();
    if (cur.deathRespawn.active) return;

    const nextHp = Math.max(0, cur.vitals.health - amount);
    if (nextHp <= 0) {
      cur.triggerHospitalRespawn(reasonZh);
      return;
    }

    const nextVitals: PlayerVitals = { ...cur.vitals, health: nextHp };
    saveVitals(nextVitals);
    set({
      vitals: nextVitals,
      worldToast: reasonZh ? `${reasonZh}（生命值 -${Math.round(amount)}）` : cur.worldToast,
    });
  },

  triggerHospitalRespawn: (reasonZh) => {
    const s = get();
    if (s.deathRespawn.active) return;

    const nearest = findNearestRespawnHospital(
      { x: liveWorldRefs.playerPos.x, z: liveWorldRefs.playerPos.z },
      s.activeMap.origin
    );
    const feeCad = Math.min(50, Math.max(0, Math.floor(s.vitals.money)));
    const deadVitals: PlayerVitals = { ...s.vitals, health: 0 };

    // Close modals and show GTA-style WASTED / Hospital Rescue screen
    set({
      vitals: deadVitals,
      ridingTrainId: null,
      ridingTrainStatus: null,
      showWorldMapModal: false,
      showPhoneModal: false,
      showBackpackModal: false,
      showSettingsModal: false,
      showTrafficDataPanel: false,
      deathRespawn: {
        active: true,
        hospitalName: nearest.chineseName,
        hospitalAddress: nearest.address,
        feeCad,
        reasonZh,
      },
    });

    // Complete discharge right outside the nearest Vancouver hospital after 2.4s
    window.setTimeout(() => {
      const latest = get();
      const snapped = snapToNearestRoadLane(nearest.x, nearest.z, latest.activeMap);
      const curbX = snapped.x + Math.cos(snapped.rotationY) * 2.35;
      const curbZ = snapped.z - Math.sin(snapped.rotationY) * 2.35;
      const gear: GearValue = latest.telemetry.transmission === 'manual' ? '1' : 'D';

      liveWorldRefs.lastTeleportAt = Date.now();
      liveWorldRefs.pendingStaminaRefill = true;
      liveWorldRefs.pendingVehicleReset = {
        x: snapped.x,
        z: snapped.z,
        rotationY: snapped.rotationY,
        gear,
        alsoMovePlayer: false,
      };
      liveWorldRefs.pendingOnFootSpawn = {
        x: curbX,
        z: curbZ,
        rotationY: snapped.rotationY,
        bridgeLift: 0,
      };

      // Advance GTA clock +4 hours upon hospital discharge
      if (latest.settings.timeMode === 'gta_cycle') {
        advanceGtaClockHours(4);
      }

      const nextVitals: PlayerVitals = {
        ...latest.vitals,
        health: latest.vitals.maxHealth,
        stamina: latest.vitals.maxStamina,
        staminaExhausted: false,
        money: Math.max(0, latest.vitals.money - feeCad),
      };
      saveVitals(nextVitals);

      set({
        controlMode: 'on_foot',
        activeRoute: null,
        vitals: nextVitals,
        deathRespawn: { active: false, hospitalName: '', hospitalAddress: '', feeCad: 0, reasonZh: undefined },
        worldToast:
          feeCad > 0
            ? `已於最近醫院「${nearest.chineseName}」出院（醫療費 -$${feeCad} CAD）`
            : `已於最近醫院「${nearest.chineseName}」免費急診出院`,
        telemetry: {
          ...latest.telemetry,
          x: curbX,
          z: curbZ,
          rotationY: snapped.rotationY,
          headingYaw: snapped.rotationY,
          vehicleX: snapped.x,
          vehicleZ: snapped.z,
          vehicleRotY: snapped.rotationY,
          speedKmh: 0,
          speedMs: 0,
          handbrake: true,
        },
      });
      get().refreshDayNight();
    }, 2400);
  },

  healPlayer: (amount) => {
    if (amount <= 0) return;
    set((s) => {
      const nextVitals: PlayerVitals = {
        ...s.vitals,
        health: Math.min(s.vitals.maxHealth, s.vitals.health + amount),
      };
      saveVitals(nextVitals);
      return { vitals: nextVitals };
    });
  },

  addMoney: (amount) =>
    set((s) => {
      const nextVitals: PlayerVitals = { ...s.vitals, money: Math.max(0, s.vitals.money + amount) };
      saveVitals(nextVitals);
      return { vitals: nextVitals };
    }),

  spendMoney: (amount) => {
    const s = get();
    if (amount < 0 || s.vitals.money < amount) return false;
    const nextVitals: PlayerVitals = { ...s.vitals, money: s.vitals.money - amount };
    saveVitals(nextVitals);
    set({ vitals: nextVitals });
    return true;
  },

  setActiveInteraction: (activeInteraction) => set({ activeInteraction }),

  /** Unified F-key handler (Enter/Exit vehicle now; extensible to ATM / Shop / Pharmacy / Pool / Police!) */
  triggerInteraction: () => {
    const s = get();
    if (s.controlMode === 'driving') {
      s.exitVehicle();
      return;
    }

    if (s.ridingTrainId) {
      s.exitLiveSkyTrain();
      return;
    }

    const prompt = s.activeInteraction;
    if (prompt?.kind === 'skytrain_board_live' && prompt.targetId) {
      s.boardLiveSkyTrain(prompt.targetId);
      return;
    }
    if (prompt?.kind === 'skytrain_exit_live') {
      s.exitLiveSkyTrain();
      return;
    }
    if (prompt?.kind === 'vehicle_hijack' && prompt.targetId) {
      const targetVeh = liveWorldRefs.stealableVehicles.find((v) => v.id === prompt.targetId);
      if (targetVeh) {
        s.hijackVehicle(targetVeh);
        return;
      }
    }
    if (prompt?.kind === 'skytrain_ticket_machine' && prompt.targetId) {
      set({
        activeTicketStationId: prompt.targetId,
        showPhoneModal: false,
        showBackpackModal: false,
      });
      return;
    }
    if (prompt?.kind === 'skytrain_fare_gate' && prompt.targetId) {
      s.tapCompassFareGate(prompt.targetId, prompt.detailZh || '天車站');
      return;
    }
    if (prompt?.kind === 'skytrain_board' && prompt.targetId) {
      set({
        activeSkyTrainStationId: prompt.targetId,
        showPhoneModal: false,
        showBackpackModal: false,
      });
      return;
    }
    if (prompt?.kind === 'vehicle_enter') {
      s.enterVehicle();
      return;
    }
    if (prompt?.kind === 'atm' || prompt?.kind === 'shop' || prompt?.kind === 'pharmacy') {
      set({ worldToast: `互動點「${prompt.labelZh}」功能將於後續版本開放！` });
      return;
    }

    // Fallback: attempt entering nearby vehicle or inform player of distance
    s.enterVehicle();
  },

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
      activeInteraction: {
        id: 'vehicle_enter',
        kind: 'vehicle_enter',
        keyHint: 'F',
        labelZh: '上車駕駛',
        detailZh: '進入已停泊的個人座駕',
      },
      worldToast: '🚶 已下車探索（WASD 步行 · Shift 跑步消耗體力 · Space 跳躍 · F 互動）',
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
    if (dist > 5.2) {
      set({
        worldToast: `座駕距離 ${Math.round(dist)}m（靠近至 5m 內按 F 上車，或按 G 呼叫座駕）`,
      });
      return;
    }

    playCarDoorSound(true, s.settings.soundEnabled);
    liveWorldRefs.playerPos.x = liveWorldRefs.vehiclePos.x;
    liveWorldRefs.playerPos.y = liveWorldRefs.vehiclePos.y;
    liveWorldRefs.playerPos.z = liveWorldRefs.vehiclePos.z;
    liveWorldRefs.playerRotY = liveWorldRefs.vehicleRotY;
    liveWorldRefs.cameraYaw = liveWorldRefs.vehicleRotY;
    liveWorldRefs.playerBridgeLift = liveWorldRefs.vehicleBridgeLift;

    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    set({
      controlMode: 'driving',
      activeInteraction: {
        id: 'vehicle_exit',
        kind: 'vehicle_exit',
        keyHint: 'F',
        labelZh: '下車自由探索',
      },
      worldToast: '🚗 已上車駕駛（Shift 油門 · Space 煞車 · A/D 轉向 · F 下車）',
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
      worldToast: `🚗 已將座駕送達附近路面（${snapped.roadName}），靠近按 F 上車`,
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
    liveWorldRefs.cameraYaw = map.spawn.rotationY;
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

    setLoad(10, '載入溫哥華市全區靜態道路網、公園與海岸地形...');
    try {
      const map = await fetchCityMapWithProgress('/maps/roads/vancouver-city.json', setLoad);
      if (map?.roads?.length) {
        setLoad(95, '建立 17,858 條溫哥華道路空間索引與 3D 環境...');
        getMapSpatialIndex(map);
        const rc = map.sourceMeta?.recordCounts;
        get().setVancouverMap(
          map,
          `已載入全溫哥華市 1:1 靜態地圖（${rc?.streets ?? map.roads.length} 條道路 · ${(rc?.buildings ?? 0).toLocaleString()} 建築 · 5 大海域）`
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
      const nextLighting = computeDayNightLighting(next.timeMode, next.customHour);
      liveWorldRefs.nightFactor = nextLighting.nightFactor;
      liveWorldRefs.headlightIntensity = nextLighting.headlightIntensity;
      liveWorldRefs.lampEmissiveIntensity = nextLighting.lampEmissiveIntensity;
      return { settings: next, dayNight: nextLighting };
    }),

  resetSettings: () => {
    saveSettings(DEFAULT_SETTINGS);
    const nextLighting = computeDayNightLighting(
      DEFAULT_SETTINGS.timeMode,
      DEFAULT_SETTINGS.customHour
    );
    liveWorldRefs.nightFactor = nextLighting.nightFactor;
    liveWorldRefs.headlightIntensity = nextLighting.headlightIntensity;
    liveWorldRefs.lampEmissiveIntensity = nextLighting.lampEmissiveIntensity;
    set({ settings: DEFAULT_SETTINGS, dayNight: nextLighting });
  },

  toggleSemanticOverlay: () => set((s) => ({ showSemanticOverlay: !s.showSemanticOverlay })),
  toggleTrafficDataPanel: () =>
    set((s) => ({
      showTrafficDataPanel: !s.showTrafficDataPanel,
      showSettingsModal: false,
    })),
  setShowTrafficDataPanel: (show) => set({ showTrafficDataPanel: show }),
  setShowSettingsModal: (show) =>
    set({
      showSettingsModal: show,
      showTrafficDataPanel: false,
      showPhoneModal: false,
      showBackpackModal: false,
    }),
  setShowWorldMapModal: (show) =>
    set((s) => ({
      showWorldMapModal: show,
      showPhoneModal: show ? false : s.showPhoneModal,
      showBackpackModal: show ? false : s.showBackpackModal,
    })),
  setShowPhoneModal: (show) =>
    set((s) => ({
      showPhoneModal: show,
      showBackpackModal: show ? false : s.showBackpackModal,
      showSettingsModal: show ? false : s.showSettingsModal,
    })),
  togglePhoneModal: () => {
    const cur = get().showPhoneModal;
    get().setShowPhoneModal(!cur);
  },
  setShowBackpackModal: (show) =>
    set((s) => ({
      showBackpackModal: show,
      showPhoneModal: show ? false : s.showPhoneModal,
      showSettingsModal: show ? false : s.showSettingsModal,
    })),
  toggleBackpackModal: () => {
    const cur = get().showBackpackModal;
    get().setShowBackpackModal(!cur);
  },
  closeAllModals: () =>
    set({
      showWorldMapModal: false,
      showPhoneModal: false,
      showBackpackModal: false,
      showSettingsModal: false,
      showTrafficDataPanel: false,
      activeTicketStationId: null,
      activeSkyTrainStationId: null,
    }),
  toggleDataOverlayLayer: (key) =>
    set((s) => ({
      dataOverlayLayers: {
        ...s.dataOverlayLayers,
        [key]: !s.dataOverlayLayers[key],
      },
    })),
  setAllDataOverlayLayers: (enabled) =>
    set({
      dataOverlayLayers: {
        speedLimits: enabled,
        turnRestrictions: enabled,
        trafficSignals: enabled,
        stopSigns: enabled,
        oneway: enabled,
        bikeways: enabled,
        crosswalks: enabled,
        hospitals: enabled,
        skytrain: enabled,
        zoning: enabled,
        bridges: enabled,
      },
    }),

  hijackVehicle: (vehicle) => {
    const s = get();
    playCarDoorSound(true, s.settings.soundEnabled);
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingVehicleReset = {
      x: vehicle.x,
      z: vehicle.z,
      rotationY: vehicle.rotationY,
      gear,
      alsoMovePlayer: true,
    };

    const taken = s.takenVehicleIds.includes(vehicle.id)
      ? s.takenVehicleIds
      : [...s.takenVehicleIds, vehicle.id];

    set({
      controlMode: 'driving',
      takenVehicleIds: taken,
      activeVehicle: {
        kind: vehicle.kind,
        color: vehicle.color,
        labelZh: vehicle.labelZh,
        sirenActive: vehicle.kind === 'ambulance',
      },
      activeInteraction: {
        id: 'vehicle_exit',
        kind: 'vehicle_exit',
        keyHint: 'F',
        labelZh: '下車探索',
      },
      worldToast:
        vehicle.kind === 'ambulance'
          ? `已搶奪「${vehicle.labelZh}」！（按 J 開關緊急警示燈）`
          : `已搶奪「${vehicle.labelZh}」！`,
      telemetry: {
        ...s.telemetry,
        x: vehicle.x,
        z: vehicle.z,
        rotationY: vehicle.rotationY,
        headingYaw: vehicle.rotationY,
        vehicleX: vehicle.x,
        vehicleZ: vehicle.z,
        vehicleRotY: vehicle.rotationY,
        gear,
        speedKmh: 0,
        speedMs: 0,
        handbrake: false,
        stalled: false,
      },
    });
  },

  toggleVehicleSiren: () =>
    set((s) => {
      if (s.activeVehicle.kind !== 'ambulance') return s;
      const next = !s.activeVehicle.sirenActive;
      return {
        activeVehicle: { ...s.activeVehicle, sirenActive: next },
        worldToast: next ? '救護車警示燈：已開啟' : '救護車警示燈：已關閉',
      };
    }),

  refreshTransLinkSchedule: async () => {
    const hours = get().dayNight.hoursFloat;
    const schedule = await fetchTransLinkSkyTrainSchedule(hours);
    set({ skytrainSchedule: schedule });
  },

  setActiveTicketStationId: (stationId) => set({ activeTicketStationId: stationId }),
  setActiveSkyTrainStationId: (stationId) => set({ activeSkyTrainStationId: stationId }),

  topUpCompassCard: (amountCad) => {
    const s = get();
    if (amountCad <= 0 || s.vitals.money < amountCad) {
      set({ worldToast: `現金不足，無法增值 $${amountCad} CAD` });
      return false;
    }
    const nextMoney = s.vitals.money - amountCad;
    const nextCompass = Math.round((s.compassBalance + amountCad) * 100) / 100;
    const nextVitals: PlayerVitals = { ...s.vitals, money: nextMoney };
    saveVitals(nextVitals);
    saveCompassBalance(nextCompass);
    const entry: CompassHistoryEntry = {
      id: `cmp_${Date.now()}`,
      labelZh: '售票機現金增值',
      deltaCad: amountCad,
      timestampText: s.dayNight.clockText,
    };
    set((prev) => ({
      vitals: nextVitals,
      compassBalance: nextCompass,
      compassHistory: [entry, ...prev.compassHistory].slice(0, 12),
      worldToast: `Compass Card 已增值 +$${amountCad.toFixed(2)}（餘額 $${nextCompass.toFixed(2)} CAD）`,
    }));
    return true;
  },

  tapCompassFareGate: (stationId, stationNameZh) => {
    const s = get();
    if (s.unlockedGateStationId === stationId) {
      set({ worldToast: `${stationNameZh} 閘機已開啟，請由樓梯上落月台` });
      return true;
    }
    if (s.compassBalance < SKYTRAIN_SINGLE_FARE_CAD) {
      set({
        worldToast: `Compass Card 餘額不足（需 $${SKYTRAIN_SINGLE_FARE_CAD.toFixed(2)}，目前 $${s.compassBalance.toFixed(2)}），請先至旁側售票機增值！`,
      });
      return false;
    }
    const nextCompass = Math.round((s.compassBalance - SKYTRAIN_SINGLE_FARE_CAD) * 100) / 100;
    saveCompassBalance(nextCompass);
    playCarDoorSound(true, s.settings.soundEnabled);
    const entry: CompassHistoryEntry = {
      id: `cmp_${Date.now()}`,
      labelZh: `${stationNameZh} 進閘扣款`,
      deltaCad: -SKYTRAIN_SINGLE_FARE_CAD,
      timestampText: s.dayNight.clockText,
    };
    set((prev) => ({
      compassBalance: nextCompass,
      unlockedGateStationId: stationId,
      compassHistory: [entry, ...prev.compassHistory].slice(0, 12),
      worldToast: `拍卡成功！已扣 $${SKYTRAIN_SINGLE_FARE_CAD.toFixed(2)}（餘額 $${nextCompass.toFixed(2)}），閘機已開啟，請上樓梯前往月台`,
    }));
    return true;
  },

  rideSkyTrainToStation: (destStationId, lineId) => {
    const s = get();
    const net = getProjectedSkyTrainNetwork(s.activeMap.origin);
    const dest = net.stationById.get(destStationId);
    const from = s.activeSkyTrainStationId ? net.stationById.get(s.activeSkyTrainStationId) : null;
    if (!dest) return;
    const lineMeta = SKYTRAIN_LINES[lineId];
    const distM = from ? Math.hypot(dest.x - from.x, dest.z - from.z) : 1600;
    const rideMinutes = Math.max(2, Math.round(distM / 420));

    set({
      activeSkyTrainStationId: null,
      skytrainRideState: {
        active: true,
        fromName: from?.nameZh || '目前車站',
        toName: dest.nameZh,
        lineNameZh: lineMeta.nameZh,
        lineColor: lineMeta.color,
      },
    });

    window.setTimeout(() => {
      const latest = get();
      // Place player cleanly on the destination station's exact slope-adaptive elevated island platform!
      const platPt = stationLocalToWorld(0, 0, dest);
      const slopeMult = latest.settings.enableHills ? latest.settings.slopeIntensity : 0;
      const stElev = getSkyTrainStationElevations(dest, slopeMult);
      const platLift = stElev.platformY - getTerrainHeight(platPt.x, platPt.z, slopeMult);
      liveWorldRefs.lastTeleportAt = Date.now();
      liveWorldRefs.pendingOnFootSpawn = {
        x: platPt.x,
        z: platPt.z,
        rotationY: dest.yaw,
        bridgeLift: platLift,
      };

      if (latest.settings.timeMode === 'gta_cycle') {
        advanceGtaClockHours(rideMinutes / 60);
      }

      set({
        controlMode: 'on_foot',
        unlockedGateStationId: dest.id, // Unlock exit gate at destination station!
        skytrainRideState: {
          active: false,
          fromName: '',
          toName: '',
          lineNameZh: '',
          lineColor: '#005DAA',
        },
        worldToast: `已乘搭 ${lineMeta.nameZh} 抵達「${dest.nameZh}」（車程約 ${rideMinutes} 分鐘）`,
        telemetry: {
          ...latest.telemetry,
          x: platPt.x,
          z: platPt.z,
          rotationY: dest.yaw,
          headingYaw: dest.yaw,
        },
      });
      get().refreshDayNight();
    }, 1700);
  },

  equipBackpackItem: (itemId) => {
    const s = get();
    const target = s.backpackItems.find((it) => it.id === itemId);
    if (!target || target.category !== 'weapon') return;
    set({
      backpackItems: s.backpackItems.map((it) =>
        it.category === 'weapon' ? { ...it, equipped: it.id === itemId } : it
      ),
      worldToast: `已裝備武器：${target.nameZh}`,
    });
  },

  useBackpackItem: (itemId) => {
    const s = get();
    const item = s.backpackItems.find((it) => it.id === itemId);
    if (!item || !item.usable || item.quantity <= 0) return;

    if (item.effectKind === 'heal') {
      if (s.vitals.health >= s.vitals.maxHealth) {
        set({ worldToast: '生命值已滿，無需使用急救包' });
        return;
      }
      s.healPlayer(item.effectAmount ?? 35);
      set((prev) => ({
        backpackItems: prev.backpackItems
          .map((it) => (it.id === itemId ? { ...it, quantity: it.quantity - 1 } : it))
          .filter((it) => it.quantity > 0),
        worldToast: `已使用「${item.nameZh}」，生命值恢復 +${item.effectAmount ?? 35}`,
      }));
    } else if (item.effectKind === 'stamina') {
      liveWorldRefs.pendingStaminaRefill = true;
      s.setStamina(s.vitals.maxStamina, false);
      set((prev) => ({
        backpackItems: prev.backpackItems
          .map((it) => (it.id === itemId ? { ...it, quantity: it.quantity - 1 } : it))
          .filter((it) => it.quantity > 0),
        worldToast: `已飲用「${item.nameZh}」，體力已完全恢復！`,
      }));
    }
  },

  bookRideHail: (target, destinationName, fareCad, distanceMeters) => {
    const s = get();
    if (!s.spendMoney(fareCad)) {
      set({ worldToast: `現金不足（需要 $${fareCad} CAD，目前餘額 $${s.vitals.money}）` });
      return false;
    }

    const snapped = snapToNearestRoadLane(target.x, target.z, s.activeMap);
    // Drop player cleanly onto the curb beside the destination road while leaving personal vehicle untouched!
    const curbX = snapped.x + Math.cos(snapped.rotationY) * 2.1;
    const curbZ = snapped.z - Math.sin(snapped.rotationY) * 2.1;
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingOnFootSpawn = {
      x: curbX,
      z: curbZ,
      rotationY: snapped.rotationY,
      bridgeLift: 0,
    };

    const entry: RideHistoryEntry = {
      id: `ride_${Date.now()}`,
      destinationName,
      distanceMeters: Math.round(distanceMeters),
      fareCad,
      timestampText: s.dayNight.clockText,
    };

    set((prev) => ({
      controlMode: 'on_foot',
      activeRoute: null,
      showPhoneModal: false,
      rideHistory: [entry, ...prev.rideHistory].slice(0, 12),
      worldToast: `專車已抵達「${destinationName}」（已扣除 $${fareCad} CAD）`,
      telemetry: {
        ...prev.telemetry,
        x: curbX,
        z: curbZ,
        rotationY: snapped.rotationY,
        headingYaw: snapped.rotationY,
        speedKmh: 0,
        speedMs: 0,
        handbrake: true,
      },
    }));
    return true;
  },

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
      set({
        activeRoute: null,
        worldToast: `📍 已抵達目的地：${s.activeRoute.destinationName || '導航終點'}`,
      });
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

  teleportPlayer: (x, z, rotationY, onFootExact = false) => {
    const s = get();
    const rot = rotationY ?? s.telemetry.rotationY;
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
    liveWorldRefs.lastTeleportAt = Date.now();

    if (onFootExact) {
      // Teleport player directly onto ANY ground coordinate (parks, beaches, plazas, streets) on foot!
      const nearestRoad = snapToNearestRoadLane(x, z, s.activeMap);
      liveWorldRefs.pendingVehicleReset = {
        x: nearestRoad.x,
        z: nearestRoad.z,
        rotationY: nearestRoad.rotationY,
        gear,
        alsoMovePlayer: false,
      };
      liveWorldRefs.pendingOnFootSpawn = {
        x,
        z,
        rotationY: rot,
        bridgeLift: 0,
      };
      set({
        controlMode: 'on_foot',
        worldToast: '🚶 已步行傳送至指定地面位置（座駕已停放於附近路面）',
        telemetry: {
          ...s.telemetry,
          x,
          z,
          rotationY: rot,
          headingYaw: rot,
          vehicleX: nearestRoad.x,
          vehicleZ: nearestRoad.z,
          vehicleRotY: nearestRoad.rotationY,
          speedKmh: 0,
          speedMs: 0,
          handbrake: true,
        },
      });
      return;
    }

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
        headingYaw: rot,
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

  boardLiveSkyTrain: (trainId) => {
    const s = get();
    const train = liveWorldRefs.skytrainTrains.find((t) => t.id === trainId);
    if (!train) return;
    if (train.doorOpenRatio < 0.35 || !train.stoppedStationId) {
      set({ worldToast: '請等候列車停穩並開啟車門後再上車！' });
      return;
    }
    playCarDoorSound(true, s.settings.soundEnabled);
    set({
      controlMode: 'on_foot',
      ridingTrainId: train.id,
      activeSkyTrainStationId: null,
      ridingTrainStatus: {
        trainId: train.id,
        lineNameZh: train.lineNameZh,
        lineColor: train.lineColor,
        terminusNameEn: train.terminusNameEn,
        nextStationNameZh: train.nextStationNameZh,
        stoppedStationNameZh: train.stoppedStationNameZh,
        doorsOpen: true,
        dwellRemainingSec: Math.ceil(train.dwellRemainingSec),
      },
      worldToast: `已登上 ${train.lineNameZh}（往 ${train.terminusNameEn}），到站開門時可走下車或按 [F] 下車`,
    });
  },

  exitLiveSkyTrain: () => {
    const s = get();
    if (!s.ridingTrainId) return;
    const train = liveWorldRefs.skytrainTrains.find((t) => t.id === s.ridingTrainId);
    if (!train) {
      set({ ridingTrainId: null, ridingTrainStatus: null });
      return;
    }
    if (!train.stoppedStationId || train.doorOpenRatio < 0.35) {
      set({ worldToast: '列車行駛中車門已關閉，請等候到達下一站並開門後下車！' });
      return;
    }
    const net = getProjectedSkyTrainNetwork(s.activeMap.origin);
    const st = net.stationById.get(train.stoppedStationId);
    const exitPt = st
      ? stationLocalToWorld(train.trackSide * 2.1, 0, st)
      : { x: train.x, z: train.z };
    const slopeMult = s.settings.enableHills ? s.settings.slopeIntensity : 0;
    const exitLift = st
      ? getSkyTrainStationElevations(st, slopeMult).platformY -
        getTerrainHeight(exitPt.x, exitPt.z, slopeMult)
      : SKYTRAIN_PLATFORM_HEIGHT;

    playCarDoorSound(false, s.settings.soundEnabled);
    liveWorldRefs.lastTeleportAt = Date.now();
    liveWorldRefs.pendingOnFootSpawn = {
      x: exitPt.x,
      z: exitPt.z,
      rotationY: st ? st.yaw : train.rotY,
      bridgeLift: exitLift,
    };
    set({
      ridingTrainId: null,
      ridingTrainStatus: null,
      unlockedGateStationId: train.stoppedStationId,
      worldToast: `已於「${train.stoppedStationNameZh}」下車，可走下樓梯出站`,
    });
  },

  updateRidingTrainStatus: (ridingTrainStatus) => set({ ridingTrainStatus }),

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
        headingYaw: spawn.rotationY,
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

  registerCollision: (otherLabel) => {
    const s = get();
    if (s.controlMode === 'on_foot') return;
    const speedKmh = Math.abs(liveWorldRefs.playerSpeedMs) * 3.6;
    const speedImpact = Math.max(0.35, Math.min(1.4, Math.abs(liveWorldRefs.playerSpeedMs) / 6));
    liveWorldRefs.impactShake = Math.max(liveWorldRefs.impactShake, 0.2 * speedImpact);
    liveWorldRefs.collisionKnockbackAt = Date.now();
    playCollisionThud(speedImpact, s.settings.soundEnabled);

    // High-speed crashes slightly reduce player HP for grounded GTA feel
    if (speedKmh > 30) {
      const dmg = Math.min(18, Math.round((speedKmh - 26) * 0.32));
      get().damagePlayer(dmg, `高速碰撞 ${otherLabel}`);
    }
  },
}));
