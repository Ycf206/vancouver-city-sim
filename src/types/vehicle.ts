export type TransmissionMode = 'auto' | 'manual';

export type AutoGear = 'P' | 'R' | 'N' | 'D';
export type ManualGear = 'R' | 'N' | '1' | '2' | '3' | '4' | '5';
export type GearValue = AutoGear | ManualGear;

export type CameraMode = 'cockpit' | 'chase' | 'topdown';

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

export interface SimSettings {
  steeringSensitivity: number; // 0.5 .. 1.5
  mouseLookSensitivity: number; // 0.5 .. 1.8
  cameraFov: number; // 58 .. 82
  enableHills: boolean;
  slopeIntensity: number; // 0.5 .. 1.5
  roadCondition: 'dry' | 'wet_rain';
  soundEnabled: boolean;
  routeColor: '#d946ef' | '#22d3ee' | '#facc15';
}

export interface VehicleTelemetry {
  x: number;
  y: number;
  z: number;
  rotationY: number; // radians
  speedMs: number;
  speedKmh: number;
  steeringAngle: number; // radians, positive = left, negative = right
  slopePercent: number; // + uphill %, - downhill %
  elevationMeters: number;
  rpm: number;
  gear: GearValue;
  transmission: TransmissionMode;
  throttle: number; // 0..1
  brake: number; // 0..1
  clutch: number; // 0..1 (manual mode)
  handbrake: boolean;
  stalled: boolean;
  turnSignal: TurnSignalState;
  /** Current driver head look angles in radians */
  headYaw: number;
  headPitch: number;
  /** Timestamps (ms) of last valid shoulder checks & mirror glances */
  lastLeftShoulderCheckAt: number;
  lastRightShoulderCheckAt: number;
  lastRearCheckAt: number;
  /** Road context detected from semantic road geometry */
  currentRoadName: string;
  currentSpeedLimitKmh: number;
  laneOffsetMeters: number;
  isCrossingDoubleYellow: boolean;
  isOnBikeLane: boolean;
  isWrongWay: boolean;
  nearestIntersectionName: string | null;
}

export interface ParkingEvaluation {
  bayId: string;
  bayType: 'parallel' | 'reverse' | 'l_shape' | 'hill';
  headingErrorDeg: number;
  curbDistanceCm: number;
  coveragePct: number;
  cornersInside: number;
  isCrossingLine: boolean;
  hitObstacle: boolean;
  isStoppedInPark: boolean;
  wheelTurnCorrectForHill: boolean;
  status: 'approaching' | 'maneuvering' | 'passed' | 'failed';
  feedback: string;
  score: number; // 0..100
}
