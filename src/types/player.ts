export type ControlMode = 'driving' | 'on_foot';

export type TransmissionMode = 'auto' | 'manual';
export type AutoGear = 'P' | 'R' | 'N' | 'D';
export type ManualGear = 'R' | 'N' | '1' | '2' | '3' | '4' | '5';
export type GearValue = AutoGear | ManualGear;

export type DrivingCameraMode = 'cockpit' | 'chase' | 'topdown';
export type OnFootCameraMode = 'third_person' | 'first_person';
export type DrivingControlScheme = 'real_pedals' | 'wasd';

export type TurnSignalState = 'off' | 'left' | 'right' | 'hazard';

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
  drivingControlScheme: DrivingControlScheme;
  steeringSensitivity: number; // 0.5 .. 1.5
  mouseLookSensitivity: number; // 0.5 .. 1.8
  cameraFov: number; // 58 .. 82
  enableHills: boolean;
  slopeIntensity: number; // 0.5 .. 1.5
  roadCondition: 'dry' | 'wet_rain';
  soundEnabled: boolean;
  routeColor: '#d946ef' | '#22d3ee' | '#facc15';
}

export interface PlayerTelemetry {
  /** Active player position (vehicle when driving, character avatar when on foot) */
  x: number;
  y: number;
  z: number;
  rotationY: number; // radians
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
}
