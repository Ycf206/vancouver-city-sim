export type SimMode = 'vancouver' | 'freedrive' | 'tester' | 'parking';

export type RoadClass = 'primary' | 'secondary' | 'tertiary' | 'residential' | 'oneway';

export type CyclewayType = 'none' | 'lane' | 'protected' | 'shared';

export interface Vec2 {
  x: number;
  z: number;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface RoadSegment {
  id: string;
  name: string;
  highway: RoadClass;
  oneway: boolean;
  lanes: number;
  lanesForward: number;
  lanesBackward: number;
  laneWidth: number; // default 3.5m
  speedLimitKmh: number; // 50 arterial, 30 residential/bikeway
  cycleway: CyclewayType;
  /** Centerline waypoints in 3D Cartesian meters (x: East, z: South) */
  points: Vec2[];
  /** Optional start/end intersection IDs for automatic setback */
  startIntersectionId?: string;
  endIntersectionId?: string;
  /** Whether residential street has parked cars along curbs */
  streetParking?: boolean;
  /** Optional turn arrows to render before intersection */
  turnArrows?: ('left' | 'straight' | 'right')[];
  /** True if segment is a grade-separated bridge deck / viaduct / overpass elevated above surface streets */
  bridge?: boolean;
  /** True if bridge start endpoint connects to another elevated bridge deck (continuous flat span) */
  bridgeStartElev?: boolean;
  /** True if bridge end endpoint connects to another elevated bridge deck (continuous flat span) */
  bridgeEndElev?: boolean;
  /** Official City of Vancouver sidewalk condition rating matched spatially to left/right curb */
  leftSidewalkCondition?: 'good' | 'fair' | 'poor';
  rightSidewalkCondition?: 'good' | 'fair' | 'poor';
}

export type IntersectionControlType =
  | 'traffic_signal'
  | 'pedestrian_signal'
  | 'all_way_stop'
  | 'two_way_stop'
  | 'uncontrolled';

export interface IntersectionNode {
  id: string;
  name: string;
  x: number;
  z: number;
  /** Distance (m) each connecting road pulls back to prevent Z-fighting */
  setback: number;
  controlType: IntersectionControlType;
  /** For two-way stop: which axis has the stop sign ('ns' | 'ew') */
  stopAxis?: 'ns' | 'ew';
  /** Vancouver Open Data traffic-signals type description */
  signalTypeLabel?: string;
  /** Optional lat/lng for Open Data traceability */
  latLng?: LatLng;
  /** Cross street names for Vancouver green street signs */
  streetNames: [string, string];
  /** Exact rendered half-widths of E-W (Z extent) and N-S (X extent) roads meeting here */
  ewHalfW?: number;
  nsHalfW?: number;
  /** Dedicated turn bays & turn restrictions from TrafficTurnRestriction GeoJSON */
  leftTurnBays?: string[];
  rightTurnBays?: string[];
  leftRestrictions?: Record<string, string>;
  rightRestrictions?: Record<string, string>;
}

export type SignalAspect = 'green' | 'amber' | 'red' | 'flashing_green';

export interface SignalPhaseState {
  nsAspect: SignalAspect;
  ewAspect: SignalAspect;
  nsPedWalk: 'walk' | 'flashing_hand' | 'dont_walk';
  ewPedWalk: 'walk' | 'flashing_hand' | 'dont_walk';
  secondsRemaining: number;
}

export interface BuildingFootprint {
  id: string;
  name?: string;
  /** Polygon footprint in 3D meters */
  polygon: Vec2[];
  /** Optional oriented bounding box parameters for exact rotated Downtown/Vancouver footprints */
  center?: Vec2;
  width?: number;
  depth?: number;
  rotY?: number;
  height: number;
  style: 'glass' | 'brick' | 'concrete' | 'wood_vancouver';
  color: string;
}

export interface ParkedCarDef {
  id: string;
  x: number;
  z: number;
  rotationY: number;
  color: string;
  length?: number;
  width?: number;
}

export type RoadSignKind =
  | 'merge'
  | 'one_way'
  | 'school_zone'
  | 'pedestrian_crossing'
  | 'yield'
  | 'no_left_turn'
  | 'no_right_turn'
  | 'no_right_on_red';

export interface RoadSignDef {
  id: string;
  kind: RoadSignKind;
  x: number;
  z: number;
  rotY: number;
  label: string;
}

export interface SidewalkSegment {
  id: string;
  condition: 'good' | 'fair' | 'poor';
  width: number;
  points: Vec2[];
}

export interface CrosswalkDef {
  id: string;
  x: number;
  z: number;
  location: string;
}

export interface SchoolZoneDef {
  id: string;
  x: number;
  z: number;
  name: string;
}

export interface OfficialBikewayLine {
  type: 'local' | 'shared' | 'painted' | 'protected';
  points: Vec2[];
}

export interface ElevationGrid {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cols: number;
  rows: number;
  baseElevationMeters: number;
  /** Row-major elevation offsets (m) relative to baseElevationMeters */
  heights: number[];
}

export interface RoadMapData {
  id: string;
  title: string;
  description: string;
  origin: LatLng;
  spawn: {
    x: number;
    z: number;
    rotationY: number; // radians, 0 = -Z (North), +PI/2 = -X (West), -PI/2 = +X (East)
  };
  roads: RoadSegment[];
  intersections: IntersectionNode[];
  buildings: BuildingFootprint[];
  parkedCars: ParkedCarDef[];
  roadSigns?: RoadSignDef[];
  sidewalks?: SidewalkSegment[];
  crosswalks?: CrosswalkDef[];
  schools?: SchoolZoneDef[];
  /** Exact official City of Vancouver bikeways polylines from Open Data bikeways API */
  bikewayLines?: OfficialBikewayLine[];
  elevationGrid?: ElevationGrid | null;
  sourceMeta: {
    source: 'preset' | 'live_vancouver_osm' | 'json_tester';
    fetchedAt?: string;
    recordCounts?: {
      streets: number;
      signals: number;
      stops?: number;
      buildings: number;
      buildingTiles?: number;
      bikeways: number;
      signs?: number;
      sidewalks?: number;
      crosswalks?: number;
      schools?: number;
      turnRestrictions?: number;
    };
  };
}

export type ParkingType = 'parallel' | 'reverse' | 'l_shape' | 'hill';

export interface ParkingBayDef {
  id: string;
  type: ParkingType;
  title: string;
  subtitle: string;
  instructions: string[];
  /** Center of target parking box */
  center: Vec2;
  /** Orientation of the bay (radians) */
  rotationY: number;
  /** Bay dimensions in meters */
  width: number;
  length: number;
  /** Curb edge local X offset (for curb distance calculation) */
  curbSide?: 'right' | 'left' | 'rear';
  /** For hill park: 'uphill' or 'downhill' with curb */
  hillDirection?: 'uphill' | 'downhill';
  /** Player spawn position for this station */
  spawn: { x: number; z: number; rotationY: number };
  /** Neighbor parked cars / cones around the bay */
  obstacles: Array<{
    kind: 'car' | 'cone' | 'curb_block' | 'wall';
    x: number;
    z: number;
    rotationY: number;
    width: number;
    length: number;
    height: number;
    color?: string;
  }>;
}
