import { TimeMode } from '../world/utils/dayNightCycle';

export type ControlMode = 'driving' | 'on_foot';

export type TransmissionMode = 'auto' | 'manual';
export type AutoGear = 'P' | 'R' | 'N' | 'D';
export type ManualGear = 'R' | 'N' | '1' | '2' | '3' | '4' | '5';
export type GearValue = AutoGear | ManualGear;

export type DrivingCameraMode = 'cockpit' | 'chase' | 'topdown';
export type OnFootCameraMode = 'third_person' | 'first_person';
export type TouchControlsMode = 'auto' | 'always' | 'off';

export type TurnSignalState = 'off' | 'left' | 'right' | 'hazard';

export type VehicleKind = 'sedan' | 'ambulance' | 'taxi' | 'sports' | 'suv';

export interface ActiveVehicleState {
  kind: VehicleKind;
  color: string;
  labelZh: string;
  sirenActive: boolean;
}

export interface StealableVehicleDef {
  id: string;
  kind: VehicleKind;
  labelZh: string;
  color: string;
  x: number;
  z: number;
  rotationY: number;
}

/**
 * Unified F-key interaction categories:
 * Vehicle entry/exit, carjacking (搶車), SkyTrain Compass ticket machine / fare gates / boarding,
 * and future ATM / shopping / pharmacy / landmarks.
 */
export type InteractionKind =
  | 'vehicle_enter'
  | 'vehicle_exit'
  | 'vehicle_hijack'
  | 'skytrain_ticket_machine'
  | 'skytrain_fare_gate'
  | 'skytrain_board'
  | 'skytrain_board_live'
  | 'skytrain_exit_live'
  | 'atm'
  | 'shop'
  | 'pharmacy'
  | 'park'
  | 'pool'
  | 'police'
  | 'landmark';

export interface ActiveTrainRideStatus {
  trainId: string;
  lineNameZh: string;
  lineColor: string;
  terminusNameEn: string;
  nextStationNameZh: string;
  stoppedStationNameZh: string | null;
  doorsOpen: boolean;
  dwellRemainingSec: number;
}

export interface ActiveInteractionPrompt {
  id: string;
  kind: InteractionKind;
  keyHint: 'F';
  labelZh: string;
  detailZh?: string;
  targetId?: string;
}

export interface SeatConfig {
  /** Vertical offset in meters (-0.15 to +0.20) */
  height: number;
  /** Fore/Aft offset in meters (-0.25 to +0.25, positive = forward toward wheel) */
  foreAft: number;
}

export interface MirrorAngle {
  /** Horizontal pan adjustment in degrees (-25 to +25) */
  yawDeg: number;
  /** Vertical tilt adjustment in degrees (-15 to +15) */
  pitchDeg: number;
}

export interface MirrorConfig {
  left: MirrorAngle;
  center: MirrorAngle;
  right: MirrorAngle;
  enabled: boolean;
}

export interface GameSettings {
  steeringSensitivity: number; // 0.5 .. 1.5
  mouseLookSensitivity: number; // 0.5 .. 1.8
  cameraFov: number; // 58 .. 82
  enableHills: boolean;
  slopeIntensity: number; // 0.5 .. 1.5
  roadCondition: 'dry' | 'wet_rain';
  soundEnabled: boolean;
  /** Real-time day/night cycle mode (defaults to local real-world clock) */
  timeMode: TimeMode;
  /** Optional preview hour (0..24) used only when timeMode === 'custom' */
  customHour: number;
  /** Virtual on-screen controls for mobile/tablet touchscreens */
  touchControlsMode: TouchControlsMode;
}

export interface PlayerVitals {
  health: number; // 0 .. maxHealth
  maxHealth: number;
  stamina: number; // 0 .. maxStamina
  maxStamina: number;
  staminaExhausted: boolean;
  money: number; // CAD cash foundation
}

export interface BackpackItem {
  id: string;
  nameZh: string;
  category: 'weapon' | 'key' | 'supply' | 'card' | 'tool';
  quantity: number;
  descriptionZh: string;
  usable?: boolean;
  equipped?: boolean;
  effectKind?: 'heal' | 'stamina';
  effectAmount?: number;
}

export interface DeathRespawnState {
  active: boolean;
  hospitalName: string;
  hospitalAddress: string;
  feeCad: number;
  reasonZh?: string;
}

export interface RideHistoryEntry {
  id: string;
  destinationName: string;
  distanceMeters: number;
  fareCad: number;
  timestampText: string;
}

export interface CompassHistoryEntry {
  id: string;
  labelZh: string;
  deltaCad: number;
  timestampText: string;
}

export interface SkyTrainRideState {
  active: boolean;
  fromName: string;
  toName: string;
  lineNameZh: string;
  lineColor: string;
}

export interface DataOverlayLayers {
  speedLimits: boolean;
  turnRestrictions: boolean;
  trafficSignals: boolean;
  stopSigns: boolean;
  oneway: boolean;
  bikeways: boolean;
  crosswalks: boolean;
  hospitals: boolean;
  skytrain: boolean;
  zoning: boolean;
  bridges: boolean;
}

export interface PlayerTelemetry {
  /** Active player position (vehicle when driving, character avatar when on foot) */
  x: number;
  y: number;
  z: number;
  rotationY: number; // radians
  /** Active facing/camera yaw used by rotating circular compass minimap */
  headingYaw: number;
  elevationMeters: number;
  slopePercent: number;

  /** Vehicle-specific live telemetry */
  vehicleX: number;
  vehicleY: number;
  vehicleZ: number;
  vehicleRotY: number;
  speedMs: number;
  speedKmh: number;
  steeringAngle: number;
  rpm: number;
  gear: GearValue;
  transmission: TransmissionMode;
  throttle: number;
  brake: number;
  clutch: number;
  handbrake: boolean;
  stalled: boolean;
  turnSignal: TurnSignalState;
  headYaw: number;
  headPitch: number;

  /** On-foot exploration state */
  walkSpeedMs: number;
  isSprinting: boolean;
  isGrounded: boolean;
  distanceToVehicleMeters: number;
  canEnterVehicle: boolean;
  nearShoreline: boolean;

  /** Open-world spatial context */
  currentRoadName: string;
  currentSpeedLimitKmh: number;
  nearestIntersectionName: string | null;
  currentAreaName: string | null;
  currentZoningDistrict: string | null;
  currentZoningNameZh: string | null;
}
