import { create } from 'zustand';
import { JSON_ROAD_TESTER_MAP } from '../data/jsonRoadTester';
import { PARKING_BAYS } from '../data/parkingLotData';
import { VANCOUVER_PRESET_MAP } from '../data/vancouverPreset';
import {
  deriveTrafficFlow,
  getPresetTrafficFlow,
  loadSavedTomTomKey,
  saveTomTomKey,
  TrafficFlowState,
  TrafficPresetId,
} from '../services/tomtomTraffic';
import { ICBC_CRITERIA, ICBCIncident, ICBCItemKey, ICBCTestState } from '../types/icbc';
import { ParkingBayDef, RoadMapData, SignalPhaseState, SimMode } from '../types/map';
import {
  CameraMode,
  GearValue,
  MirrorConfig,
  ParkingEvaluation,
  SeatConfig,
  TransmissionMode,
  TurnSignalState,
  VehicleTelemetry,
} from '../types/vehicle';

const criteriaByKey = new Map(ICBC_CRITERIA.map((c) => [c.key, c]));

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
  return {
    x: map.spawn.x,
    y: 0.55,
    z: map.spawn.z,
    rotationY: map.spawn.rotationY,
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
  playerPos: { x: VANCOUVER_PRESET_MAP.spawn.x, y: 0.55, z: VANCOUVER_PRESET_MAP.spawn.z },
  playerRotY: VANCOUVER_PRESET_MAP.spawn.rotationY,
  playerSpeedMs: 0,
  playerSteering: 0,
  headYaw: 0,
  headPitch: 0,
  /** Live traffic signal aspects per intersectionId */
  signals: new Map<string, SignalPhaseState>(),
  /** Live AI car positions for player tailgating & collision awareness */
  aiCars: [] as Array<{ id: string; x: number; z: number; rotY: number; speedMs: number }>,
  /** Live pedestrians near/in crosswalks for yield checks */
  activeCrosswalkPeds: [] as Array<{
    id: string;
    x: number;
    z: number;
    intersectionId: string;
    isInCrosswalk: boolean;
  }>,
  /** Live cyclists in Vancouver bike lanes */
  cyclists: [] as Array<{ id: string; x: number; z: number; rotY: number }>,
  /** Signal to teleport/reset vehicle in PlayerVehicle */
  pendingReset: null as { x: number; z: number; rotationY: number; gear?: GearValue } | null,
  /** Mirror canvas elements painted directly from WebGLRenderTargets */
  mirrorCanvases: {
    left: null as HTMLCanvasElement | null,
    center: null as HTMLCanvasElement | null,
    right: null as HTMLCanvasElement | null,
  },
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

  seat: SeatConfig;
  mirrors: MirrorConfig;
  telemetry: VehicleTelemetry;
  trafficFlow: TrafficFlowState;
  tomtomApiKey: string;
  openDataStatus: string;
  openDataLoading: boolean;

  icbc: ICBCTestState;
  parkingEval: ParkingEvaluation | null;
  collisionCount: number;

  // Actions
  setMode: (mode: SimMode) => void;
  setActiveParkingBay: (bayId: string) => void;
  setCameraMode: (cam: CameraMode) => void;
  setVancouverMap: (map: RoadMapData, statusText: string) => void;
  setOpenDataLoading: (loading: boolean, status?: string) => void;

  toggleSemanticOverlay: () => void;
  toggleSeatMirrorPanel: () => void;
  toggleTrafficDataPanel: () => void;
  setShowICBCReport: (show: boolean) => void;
  toggleControlsHelp: () => void;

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
  setTomTomApiKey: (key: string) => void;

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

  seat: { height: 0, foreAft: 0 },
  mirrors: {
    left: { yawDeg: 0, pitchDeg: 0 },
    center: { yawDeg: 0, pitchDeg: 0 },
    right: { yawDeg: 0, pitchDeg: 0 },
    enabled: true,
  },
  telemetry: createInitialTelemetry(VANCOUVER_PRESET_MAP),
  trafficFlow: getPresetTrafficFlow('midday'),
  tomtomApiKey: loadSavedTomTomKey(),
  openDataStatus: '已載入溫哥華 Kitsilano / W Broadway 預置實景路網（可隨時同步官方 OpenData）',
  openDataLoading: false,

  icbc: createInitialICBCState(),
  parkingEval: null,
  collisionCount: 0,

  setMode: (mode) => {
    const state = get();
    const nextMap =
      mode === 'tester'
        ? JSON_ROAD_TESTER_MAP
        : mode === 'vancouver'
          ? state.vancouverMap
          : state.vancouverMap;

    const spawn =
      mode === 'parking'
        ? state.activeParkingBay.spawn
        : nextMap.spawn;

    const startGear: GearValue = state.telemetry.transmission === 'manual' ? '1' : 'D';
    liveWorldRefs.playerPos.x = spawn.x;
    liveWorldRefs.playerPos.y = 0.66;
    liveWorldRefs.playerPos.z = spawn.z;
    liveWorldRefs.playerRotY = spawn.rotationY;
    liveWorldRefs.playerSpeedMs = 0;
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
      showSemanticOverlay: mode === 'tester' ? true : false,
      telemetry: {
        ...state.telemetry,
        x: spawn.x,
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
    const bay = PARKING_BAYS.find((b) => b.id === bayId) || PARKING_BAYS[0];
    const gear: GearValue = get().telemetry.transmission === 'manual' ? '1' : 'D';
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
    const gear: GearValue = get().telemetry.transmission === 'manual' ? '1' : 'D';
    liveWorldRefs.pendingReset = {
      x: map.spawn.x,
      z: map.spawn.z,
      rotationY: map.spawn.rotationY,
      gear,
    };
    set((s) => ({
      vancouverMap: map,
      activeMap: s.mode === 'vancouver' ? map : s.activeMap,
      openDataStatus: statusText,
      openDataLoading: false,
    }));
  },

  setOpenDataLoading: (loading, status) =>
    set((s) => ({
      openDataLoading: loading,
      openDataStatus: status ?? s.openDataStatus,
    })),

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

  updateSeat: (patch) => set((s) => ({ seat: { ...s.seat, ...patch } })),
  resetSeat: () => set({ seat: { height: 0, foreAft: 0 } }),

  updateMirrorAngle: (which, yawDeg, pitchDeg) =>
    set((s) => ({
      mirrors: {
        ...s.mirrors,
        [which]: { yawDeg, pitchDeg },
      },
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
    const spawn =
      s.mode === 'parking'
        ? s.activeParkingBay.spawn
        : s.activeMap.spawn;
    const gear: GearValue = s.telemetry.transmission === 'manual' ? '1' : 'D';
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
  setTomTomApiKey: (key) => {
    saveTomTomKey(key);
    set({ tomtomApiKey: key });
  },

  recordICBCIncident: ({ itemKey, titleZh, titleEn, tipZh, severity, location }) => {
    const now = Date.now();
    const cooldownKey = `${itemKey}_${titleZh}`;
    const last = incidentCooldowns.get(cooldownKey) ?? 0;
    if (now - last < 4500) return; // Prevent spamming the exact same violation every frame
    incidentCooldowns.set(cooldownKey, now);

    const def = criteriaByKey.get(itemKey);
    if (!def) return;

    const resolvedSeverity =
      severity ?? (def.demeritPerMark === 10 ? 'major' : 'minor');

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
    set((s) => ({ collisionCount: s.collisionCount + 1 }));
    get().recordICBCIncident({
      itemKey: get().mode === 'parking' ? 'vh_parking' : 'rp_steering',
      titleZh: `發生碰撞 (${otherLabel})`,
      titleEn: `Collision / Contact (${otherLabel})`,
      tipZh: '任何碰撞或擦碰屬於 ICBC 危險行為 (DA)，路試會即時判定不合格！請減慢車速並多觀察鏡面。',
      severity: 'dangerous_action',
    });
  },
}));
