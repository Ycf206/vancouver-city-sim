import {
  BuildingFootprint,
  CrosswalkDef,
  IntersectionNode,
  RoadMapData,
  RoadSegment,
  SchoolZoneDef,
} from '../../types/map';
import { sampleBridgeSegmentAt } from '../road/roadGeometry';

function calcRoadHalfWidth(road: RoadSegment): number {
  const base = road.lanes * (road.laneWidth || 3.4);
  const bikeExtra =
    road.cycleway === 'lane' || road.cycleway === 'protected'
      ? road.oneway
        ? 1.5
        : 2.6
      : 0;
  return (base + bikeExtra) / 2;
}

export interface ConnectedRoadArm {
  road: RoadSegment;
  /** True if road starts at this intersection (points go outward from inter) */
  startsHere: boolean;
  /** Unit vector pointing OUTWARD from intersection along this road */
  outTx: number;
  outTz: number;
  /** Angle atan2(outTz, outTx) in [-PI, PI] */
  angle: number;
  halfW: number;
}

/**
 * Ultra-fast O(1) spatial hash index over a full City of Vancouver RoadMapData.
 * Provides instant road/intersection queries, sidewalk-only obstacle verification,
 * intersection arm geometry (for exact 45-degree Downtown corners!), and road graph traversal!
 */
export class MapSpatialIndex {
  private readonly cellSize = 120;
  private readonly roadCells = new Map<string, RoadSegment[]>();
  private readonly interCells = new Map<string, IntersectionNode[]>();
  private readonly cwCells = new Map<string, CrosswalkDef[]>();
  private readonly bldgCells = new Map<string, BuildingFootprint[]>();
  private readonly schoolCells = new Map<string, SchoolZoneDef[]>();
  public readonly interById = new Map<string, IntersectionNode>();
  public readonly roadHalfWidthById = new Map<string, number>();
  public readonly armsByInterId = new Map<string, ConnectedRoadArm[]>();

  constructor(mapData: RoadMapData) {
    for (const inter of mapData.intersections) {
      this.interById.set(inter.id, inter);
      this.armsByInterId.set(inter.id, []);
      this.insertPoint(this.interCells, inter.x, inter.z, inter);
    }

    for (const road of mapData.roads) {
      const hw = calcRoadHalfWidth(road);
      this.roadHalfWidthById.set(road.id, hw);
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of road.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      this.insertBbox(this.roadCells, minX, minZ, maxX, maxZ, road);

      // Register exact outgoing arm geometry at start & end intersections (non-bridge roads)
      if (!road.bridge && road.points.length >= 2) {
        if (road.startIntersectionId && this.armsByInterId.has(road.startIntersectionId)) {
          const p0 = road.points[0];
          const p1 = road.points[1];
          const dx = p1.x - p0.x;
          const dz = p1.z - p0.z;
          const len = Math.hypot(dx, dz) || 1;
          this.armsByInterId.get(road.startIntersectionId)!.push({
            road,
            startsHere: true,
            outTx: dx / len,
            outTz: dz / len,
            angle: Math.atan2(dz, dx),
            halfW: hw,
          });
        }
        if (road.endIntersectionId && this.armsByInterId.has(road.endIntersectionId)) {
          const pLast = road.points[road.points.length - 1];
          const pPrev = road.points[road.points.length - 2];
          const dx = pPrev.x - pLast.x;
          const dz = pPrev.z - pLast.z;
          const len = Math.hypot(dx, dz) || 1;
          this.armsByInterId.get(road.endIntersectionId)!.push({
            road,
            startsHere: false,
            outTx: dx / len,
            outTz: dz / len,
            angle: Math.atan2(dz, dx),
            halfW: hw,
          });
        }
      }
    }

    if (mapData.crosswalks) {
      for (const cw of mapData.crosswalks) this.insertPoint(this.cwCells, cw.x, cw.z, cw);
    }
    if (mapData.schools) {
      for (const sc of mapData.schools) this.insertPoint(this.schoolCells, sc.x, sc.z, sc);
    }
    for (const b of mapData.buildings) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of b.polygon) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      this.insertBbox(this.bldgCells, minX, minZ, maxX, maxZ, b);
    }
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  private insertPoint<T>(grid: Map<string, T[]>, x: number, z: number, item: T) {
    const k = this.key(Math.floor(x / this.cellSize), Math.floor(z / this.cellSize));
    let arr = grid.get(k);
    if (!arr) {
      arr = [];
      grid.set(k, arr);
    }
    arr.push(item);
  }

  private insertBbox<T>(
    grid: Map<string, T[]>,
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    item: T
  ) {
    const cMinX = Math.floor(minX / this.cellSize);
    const cMaxX = Math.floor(maxX / this.cellSize);
    const cMinZ = Math.floor(minZ / this.cellSize);
    const cMaxZ = Math.floor(maxZ / this.cellSize);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const k = this.key(cx, cz);
        let arr = grid.get(k);
        if (!arr) {
          arr = [];
          grid.set(k, arr);
        }
        arr.push(item);
      }
    }
  }

  private queryGrid<T>(grid: Map<string, T[]>, x: number, z: number, radius: number): T[] {
    const cMinX = Math.floor((x - radius) / this.cellSize);
    const cMaxX = Math.floor((x + radius) / this.cellSize);
    const cMinZ = Math.floor((z - radius) / this.cellSize);
    const cMaxZ = Math.floor((z + radius) / this.cellSize);
    const out: T[] = [];
    const seen = new Set<T>();
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const arr = grid.get(this.key(cx, cz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i];
          if (!seen.has(item)) {
            seen.add(item);
            out.push(item);
          }
        }
      }
    }
    return out;
  }

  public queryRoadsInRadius(x: number, z: number, radius: number): RoadSegment[] {
    return this.queryGrid(this.roadCells, x, z, radius);
  }

  public queryIntersectionsInRadius(x: number, z: number, radius: number): IntersectionNode[] {
    return this.queryGrid(this.interCells, x, z, radius);
  }

  public queryCrosswalksInRadius(x: number, z: number, radius: number): CrosswalkDef[] {
    return this.queryGrid(this.cwCells, x, z, radius);
  }

  public queryBuildingsInRadius(x: number, z: number, radius: number): BuildingFootprint[] {
    return this.queryGrid(this.bldgCells, x, z, radius);
  }

  public querySchoolsInRadius(x: number, z: number, radius: number): SchoolZoneDef[] {
    return this.queryGrid(this.schoolCells, x, z, radius);
  }

  public getConnectedArms(interId: string): ConnectedRoadArm[] {
    return this.armsByInterId.get(interId) || [];
  }

  /**
   * True if world point (x, z) overlaps ANY ground-level road surface, bike lane, OR intersection apron!
   * Ignores elevated bridge decks (bridge === true) so surface sidewalks underneath bridges work cleanly.
   */
  public isPointOnAnyRoad(x: number, z: number, extraMargin = 0.65, excludeRoadId?: string): boolean {
    // 1. Check all nearby ground-level intersection aprons
    if (!excludeRoadId) {
      const nearInters = this.queryIntersectionsInRadius(x, z, 32);
      for (let i = 0; i < nearInters.length; i++) {
        const it = nearInters[i];
        const r = it.setback + extraMargin;
        const dx = x - it.x;
        const dz = z - it.z;
        if (dx * dx + dz * dz < r * r) return true;
      }
    }

    // 2. Check all nearby ground-level road segments
    const nearRoads = this.queryRoadsInRadius(x, z, 28);
    for (let i = 0; i < nearRoads.length; i++) {
      const road = nearRoads[i];
      if (road.bridge) continue;
      if (excludeRoadId && road.id === excludeRoadId) continue;
      const hw = (this.roadHalfWidthById.get(road.id) ?? 5.0) + extraMargin;
      const pts = road.points;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const lenSq = abx * abx + abz * abz;
        if (lenSq < 0.01) continue;
        const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lenSq));
        const px = a.x + abx * t;
        const pz = a.z + abz * t;
        const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (dSq < hw * hw) return true;
      }
    }
    return false;
  }

  /**
   * Checks whether a vehicle center (x, z) is strictly on a drivable road surface, bridge ramp/deck, or intersection apron.
   * Elevation-aware:
   * - On ground (`currentBridgeLift <= 2.2m`): allows driving seamlessly from ground streets ONTO low bridge approach ramps (`lift <= 2.65m`)!
   * - Up on an elevated bridge (`currentBridgeLift > 2.2m`): enforces solid concrete Jersey guardrails along the bridge deck edges!
   */
  public findNearestDrivableSurface(
    x: number,
    z: number,
    carHalfMargin = 0.78,
    currentBridgeLift = 0
  ): { insideRoad: boolean; penetrationMeters: number; inwardX: number; inwardZ: number } {
    let bestPen = Infinity;
    let bestInX = 0;
    let bestInZ = 0;
    const onElevatedBridge = currentBridgeLift > 2.2;

    // 1. Check nearby ground-level intersection aprons (ONLY when at ground level!)
    if (!onElevatedBridge) {
      const nearInters = this.queryIntersectionsInRadius(x, z, 38);
      for (let i = 0; i < nearInters.length; i++) {
        const it = nearInters[i];
        const dx = it.x - x;
        const dz = it.z - z;
        const d = Math.hypot(dx, dz);
        const allowR = it.setback + 1.25;
        const pen = d - allowR;
        if (pen <= 0) {
          return { insideRoad: true, penetrationMeters: pen, inwardX: 0, inwardZ: 0 };
        }
        if (pen < bestPen) {
          bestPen = pen;
          bestInX = d > 1e-4 ? dx / d : 0;
          bestInZ = d > 1e-4 ? dz / d : 0;
        }
      }
    }

    // 2. Check nearby road segments (elevation-matched bridges + ground streets!)
    const nearRoads = this.queryRoadsInRadius(x, z, 48);
    for (let i = 0; i < nearRoads.length; i++) {
      const road = nearRoads[i];
      if (road.bridge) {
        const proj = sampleBridgeSegmentAt(road, x, z);
        if (!proj) continue;
        // Layer continuity: only allow entering/riding a bridge within ±2.8m of car's current height!
        if (Math.abs(proj.lift - currentBridgeLift) > 2.8) continue;
        const allowHW = Math.max(1.4, proj.halfW - carHalfMargin);
        const pen = proj.dist - allowHW;
        if (pen <= 0) {
          return { insideRoad: true, penetrationMeters: pen, inwardX: 0, inwardZ: 0 };
        }
        if (pen < bestPen) {
          bestPen = pen;
          const dx = proj.px - x;
          const dz = proj.pz - z;
          const d = proj.dist;
          bestInX = d > 1e-4 ? dx / d : 0;
          bestInZ = d > 1e-4 ? dz / d : 0;
        }
        continue;
      }

      if (onElevatedBridge) continue;
      const hw = this.roadHalfWidthById.get(road.id) ?? 5.0;
      const allowHW = Math.max(1.35, hw - carHalfMargin);
      const pts = road.points;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const lenSq = abx * abx + abz * abz;
        if (lenSq < 0.01) continue;
        const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lenSq));
        const px = a.x + abx * t;
        const pz = a.z + abz * t;
        const dx = px - x;
        const dz = pz - z;
        const d = Math.hypot(dx, dz);
        const pen = d - allowHW;
        if (pen <= 0) {
          return { insideRoad: true, penetrationMeters: pen, inwardX: 0, inwardZ: 0 };
        }
        if (pen < bestPen) {
          bestPen = pen;
          bestInX = d > 1e-4 ? dx / d : 0;
          bestInZ = d > 1e-4 ? dz / d : 0;
        }
      }
    }

    if (!Number.isFinite(bestPen)) {
      return { insideRoad: true, penetrationMeters: 0, inwardX: 0, inwardZ: 0 };
    }
    return {
      insideRoad: false,
      penetrationMeters: bestPen,
      inwardX: bestInX,
      inwardZ: bestInZ,
    };
  }

  /**
   * Pushes a candidate roadside pole/sign radially outward from anchor until strictly outside
   * ALL road surfaces, bike lanes, AND intersection aprons!
   */
  public pushOffRoads(
    x: number,
    z: number,
    anchorX: number,
    anchorZ: number,
    extraMargin = 0.85,
    maxPush = 14
  ): { x: number; z: number; clear: boolean } {
    if (!this.isPointOnAnyRoad(x, z, extraMargin)) return { x, z, clear: true };
    const dx = x - anchorX;
    const dz = z - anchorZ;
    const mag = Math.hypot(dx, dz) || 1;
    const ux = dx / mag;
    const uz = dz / mag;
    for (let step = 0.8; step <= maxPush; step += 0.8) {
      const nx = x + ux * step;
      const nz = z + uz * step;
      if (!this.isPointOnAnyRoad(nx, nz, extraMargin)) {
        return { x: nx, z: nz, clear: true };
      }
    }
    return { x: x + ux * 2.5, z: z + uz * 2.5, clear: false };
  }
}

const indexCache = new WeakMap<RoadMapData, MapSpatialIndex>();

export function getMapSpatialIndex(mapData: RoadMapData): MapSpatialIndex {
  let idx = indexCache.get(mapData);
  if (!idx) {
    idx = new MapSpatialIndex(mapData);
    indexCache.set(mapData, idx);
  }
  return idx;
}
