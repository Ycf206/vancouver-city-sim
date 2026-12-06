import * as THREE from 'three';
import { IntersectionNode, RoadMapData, RoadSegment, Vec2 } from '../types/map';

export const TEXTURE_CYCLE_METERS = 18; // 2 cycles of (3m dash + 6m gap)

export function getRoadWidth(road: RoadSegment): number {
  const baseLanes = road.lanes * (road.laneWidth || 3.5);
  const bikeExtra =
    road.cycleway === 'lane' || road.cycleway === 'protected'
      ? road.oneway
        ? 1.7
        : 3.0
      : 0;
  return baseLanes + bikeExtra;
}

export interface SampledPoint {
  x: number;
  z: number;
  tx: number; // unit tangent x
  tz: number; // unit tangent z
  nx: number; // unit right normal x (-tz)
  nz: number; // unit right normal z (+tx)
  dist: number;
}

/**
 * Samples a road polyline into smooth dense points (with CatmullRom spline for curved roads)
 * and trims both ends by the connecting intersections' setback distances to prevent Z-fighting.
 */
export function sampleRoadWithSetback(
  road: RoadSegment,
  intersections: Map<string, IntersectionNode>
): SampledPoint[] {
  const rawPts = road.points;
  if (rawPts.length < 2) return [];

  let dense: Vec2[] = [];
  if (rawPts.length >= 3) {
    const curve = new THREE.CatmullRomCurve3(
      rawPts.map((p) => new THREE.Vector3(p.x, 0, p.z)),
      false,
      'centripetal',
      0.5
    );
    const totalLen = curve.getLength();
    const steps = Math.max(16, Math.ceil(totalLen / 1.8));
    for (let i = 0; i <= steps; i++) {
      const v = curve.getPoint(i / steps);
      dense.push({ x: v.x, z: v.z });
    }
  } else {
    const p0 = rawPts[0];
    const p1 = rawPts[1];
    const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    const steps = Math.max(2, Math.ceil(len / 4));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      dense.push({
        x: p0.x + (p1.x - p0.x) * t,
        z: p0.z + (p1.z - p0.z) * t,
      });
    }
  }

  // Compute cumulative distance
  const cumDist: number[] = [0];
  for (let i = 1; i < dense.length; i++) {
    cumDist.push(
      cumDist[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z)
    );
  }
  const fullLen = cumDist[cumDist.length - 1];
  if (fullLen < 1) return [];

  const startSetback = road.startIntersectionId
    ? intersections.get(road.startIntersectionId)?.setback ?? 0
    : 0;
  const endSetback = road.endIntersectionId
    ? intersections.get(road.endIntersectionId)?.setback ?? 0
    : 0;

  const minD = Math.min(startSetback, fullLen * 0.35);
  const maxD = Math.max(minD + 2, fullLen - Math.min(endSetback, fullLen * 0.35));

  const interpolateAt = (targetD: number): Vec2 => {
    for (let i = 1; i < cumDist.length; i++) {
      if (cumDist[i] >= targetD) {
        const segLen = cumDist[i] - cumDist[i - 1] || 1;
        const t = (targetD - cumDist[i - 1]) / segLen;
        return {
          x: dense[i - 1].x + (dense[i].x - dense[i - 1].x) * t,
          z: dense[i - 1].z + (dense[i].z - dense[i - 1].z) * t,
        };
      }
    }
    return dense[dense.length - 1];
  };

  const trimmed: Vec2[] = [interpolateAt(minD)];
  for (let i = 0; i < dense.length; i++) {
    if (cumDist[i] > minD + 0.1 && cumDist[i] < maxD - 0.1) {
      trimmed.push(dense[i]);
    }
  }
  trimmed.push(interpolateAt(maxD));

  // Build SampledPoints with smooth normals
  const out: SampledPoint[] = [];
  let acc = 0;
  for (let i = 0; i < trimmed.length; i++) {
    if (i > 0) {
      acc += Math.hypot(trimmed[i].x - trimmed[i - 1].x, trimmed[i].z - trimmed[i - 1].z);
    }
    const prev = trimmed[Math.max(0, i - 1)];
    const next = trimmed[Math.min(trimmed.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const mag = Math.hypot(dx, dz) || 1;
    const tx = dx / mag;
    const tz = dz / mag;
    // Right normal when looking along (tx, tz) in XZ plane (Y up): (-tz, tx)
    const nx = -tz;
    const nz = tx;
    out.push({ x: trimmed[i].x, z: trimmed[i].z, tx, tz, nx, nz, dist: acc });
  }
  return out;
}

/**
 * Extrudes a 3D road ribbon mesh draped smoothly over the terrain heightfield
 * with U = [0..1] across width and V = cumulativeMeters / TEXTURE_CYCLE_METERS along length.
 */
export function buildRoadMeshGeometry(
  samples: SampledPoint[],
  roadWidth: number,
  yOffset = 0.012,
  heightFn: (x: number, z: number) => number = () => 0
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  if (samples.length < 2) return geom;

  const halfW = roadWidth / 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const lx = s.x - s.nx * halfW;
    const lz = s.z - s.nz * halfW;
    const rx = s.x + s.nx * halfW;
    const rz = s.z + s.nz * halfW;

    const ly = heightFn(lx, lz) + yOffset;
    const ry = heightFn(rx, rz) + yOffset;

    positions.push(lx, ly, lz, rx, ry, rz);
    const v = s.dist / TEXTURE_CYCLE_METERS;
    uvs.push(0, v, 1, v);

    if (i < samples.length - 1) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a raised 0.15m concrete sidewalk + curb strip following the 3D terrain heightfield
 */
export function buildSidewalkGeometry(
  samples: SampledPoint[],
  roadWidth: number,
  side: 'left' | 'right',
  sidewalkWidth = 2.4,
  curbHeight = 0.15,
  heightFn: (x: number, z: number) => number = () => 0
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  if (samples.length < 2) return geom;

  const halfW = roadWidth / 2;
  const sign = side === 'right' ? 1 : -1;
  const innerOff = sign * halfW;
  const outerOff = sign * (halfW + sidewalkWidth);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const ix = s.x + s.nx * innerOff;
    const iz = s.z + s.nz * innerOff;
    const ox = s.x + s.nx * outerOff;
    const oz = s.z + s.nz * outerOff;
    const ih = heightFn(ix, iz);
    const oh = heightFn(ox, oz);
    const v = s.dist / 4;

    positions.push(
      ix, ih - 0.04, iz,          // 0: curb skirt slightly into ground
      ix, ih + curbHeight, iz,    // 1: curb top
      ox, oh + curbHeight, oz     // 2: outer top
    );
    uvs.push(0, v, 0.15, v, 1, v);

    if (i < samples.length - 1) {
      const b = i * 3;
      const n = (i + 1) * 3;
      if (side === 'right') {
        indices.push(b + 0, n + 0, b + 1, n + 0, n + 1, b + 1);
        indices.push(b + 1, n + 1, b + 2, n + 1, n + 2, b + 2);
      } else {
        indices.push(b + 0, b + 1, n + 0, n + 0, b + 1, n + 1);
        indices.push(b + 1, b + 2, n + 1, n + 1, b + 2, n + 2);
      }
    }
  }

  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds an independent central intersection asphalt polygon draped over terrain heightfield
 * connecting all incoming setback road corners with zero overlap and zero Z-fighting.
 */
export function buildIntersectionPolygonGeometry(
  intersection: IntersectionNode,
  roadCornerPoints: Vec2[],
  heightFn: (x: number, z: number) => number = () => 0
): THREE.BufferGeometry {
  let pts: Vec2[];

  if (roadCornerPoints.length >= 4) {
    pts = [...roadCornerPoints].sort((a, b) => {
      const angA = Math.atan2(-(a.z - intersection.z), a.x - intersection.x);
      const angB = Math.atan2(-(b.z - intersection.z), b.x - intersection.x);
      return angA - angB;
    });
  } else {
    const r = intersection.setback + 0.2;
    const c = r * 0.88;
    pts = [
      { x: intersection.x + r, z: intersection.z - c },
      { x: intersection.x + c, z: intersection.z - r },
      { x: intersection.x - c, z: intersection.z - r },
      { x: intersection.x - r, z: intersection.z - c },
      { x: intersection.x - r, z: intersection.z + c },
      { x: intersection.x - c, z: intersection.z + r },
      { x: intersection.x + c, z: intersection.z + r },
      { x: intersection.x + r, z: intersection.z + c },
    ];
  }

  // Triangle fan from intersection center so terrain elevation conforms smoothly across the junction!
  const centerH = heightFn(intersection.x, intersection.z) + 0.008;
  const positions: number[] = [0, centerH, 0];
  const uvs: number[] = [0, 0];
  const indices: number[] = [];

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const lx = p.x - intersection.x;
    const lz = p.z - intersection.z;
    const py = heightFn(p.x, p.z) + 0.008;
    positions.push(lx, py, lz);
    uvs.push(lx / 10, lz / 10);
  }

  for (let i = 0; i < pts.length; i++) {
    const curr = i + 1;
    const next = ((i + 1) % pts.length) + 1;
    // Counter-clockwise when viewed from +Y
    indices.push(0, curr, next);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export interface RoadSemanticMatch {
  road: RoadSegment | null;
  distanceFromCenter: number; // signed: + right of road direction, - left
  absDistFromRoad: number;
  isForwardDirection: boolean;
  isCrossingDoubleYellow: boolean;
  isOnBikeLane: boolean;
  isWrongWay: boolean;
  laneDeviationMeters: number;
  nearestIntersection: IntersectionNode | null;
  distanceToIntersection: number;
  inIntersectionBox: boolean;
}

/**
 * Queries real-time semantic road context for ICBC rule enforcement
 * (double yellow line, lane centering, wrong-way, bike lane encroachment, stop line distance).
 */
export function queryRoadSemantics(
  x: number,
  z: number,
  headingY: number,
  mapData: RoadMapData
): RoadSemanticMatch {
  // Check nearest intersection first
  let nearestIntersection: IntersectionNode | null = null;
  let minInterDist = Infinity;
  for (const inter of mapData.intersections) {
    const d = Math.hypot(x - inter.x, z - inter.z);
    if (d < minInterDist) {
      minInterDist = d;
      nearestIntersection = inter;
    }
  }
  const inIntersectionBox =
    nearestIntersection !== null && minInterDist <= nearestIntersection.setback + 1.2;

  // Vehicle forward vector in XZ when rotationY=0 faces -Z:
  // forward = (-sin(rotY), -cos(rotY))
  const vfx = -Math.sin(headingY);
  const vfz = -Math.cos(headingY);

  let bestRoad: RoadSegment | null = null;
  let bestAbsDist = Infinity;
  let bestSignedDist = 0;
  let bestDot = 1;

  for (const road of mapData.roads) {
    const pts = road.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      if (lenSq < 0.01) continue;
      const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lenSq));
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const dx = x - px;
      const dz = z - pz;
      const dist = Math.hypot(dx, dz);
      if (dist < bestAbsDist) {
        bestAbsDist = dist;
        bestRoad = road;
        const len = Math.sqrt(lenSq);
        const tx = abx / len;
        const tz = abz / len;
        const nx = -tz;
        const nz = tx;
        bestSignedDist = dx * nx + dz * nz;
        bestDot = vfx * tx + vfz * tz;
      }
    }
  }

  if (!bestRoad || bestAbsDist > getRoadWidth(bestRoad) / 2 + 4) {
    return {
      road: bestRoad,
      distanceFromCenter: bestSignedDist,
      absDistFromRoad: bestAbsDist,
      isForwardDirection: true,
      isCrossingDoubleYellow: false,
      isOnBikeLane: false,
      isWrongWay: false,
      laneDeviationMeters: 0,
      nearestIntersection,
      distanceToIntersection: minInterDist,
      inIntersectionBox,
    };
  }

  const totalW = getRoadWidth(bestRoad);
  const halfW = totalW / 2;
  const hasBike = bestRoad.cycleway === 'lane' || bestRoad.cycleway === 'protected';
  const bikeW = hasBike ? (bestRoad.oneway ? 1.7 : 1.5) : 0;

  const isForwardDirection = bestDot >= 0;

  // Compute double-yellow center line position in road cross-section
  const driveHalf = halfW - (hasBike && !bestRoad.oneway ? bikeW : 0);
  const isDoubleYellowRoad = !bestRoad.oneway && bestRoad.highway !== 'residential';

  // Car half width ≈ 0.92m
  const carHalfW = 0.88;
  const isCrossingDoubleYellow =
    !inIntersectionBox &&
    isDoubleYellowRoad &&
    Math.abs(bestSignedDist) < carHalfW + 0.12;

  const isWrongWay =
    !inIntersectionBox &&
    ((bestRoad.oneway && bestDot < -0.45) ||
      (isDoubleYellowRoad &&
        ((isForwardDirection && bestSignedDist < -0.95) ||
          (!isForwardDirection && bestSignedDist > 0.95))));

  const isOnBikeLane =
    !inIntersectionBox &&
    hasBike &&
    (bestSignedDist > halfW - bikeW - 0.15 || (!bestRoad.oneway && bestSignedDist < -(halfW - bikeW - 0.15)));

  // Nearest valid lane center for lane drift evaluation
  let laneDeviationMeters = 0;
  if (!inIntersectionBox && bestRoad.highway !== 'residential') {
    const laneW = bestRoad.laneWidth || 3.5;
    const travelLanes = isForwardDirection ? bestRoad.lanesForward : bestRoad.lanesBackward;
    if (travelLanes >= 1) {
      const sideSign = bestRoad.oneway ? 0 : isForwardDirection ? 1 : -1;
      let minDev = Infinity;
      for (let l = 0; l < travelLanes; l++) {
        const laneCenter = bestRoad.oneway
          ? -driveHalf + laneW * (l + 0.5)
          : sideSign * (laneW * (l + 0.5));
        minDev = Math.min(minDev, Math.abs(bestSignedDist - laneCenter));
      }
      laneDeviationMeters = Number.isFinite(minDev) ? minDev : 0;
    }
  }

  return {
    road: bestRoad,
    distanceFromCenter: bestSignedDist,
    absDistFromRoad: bestAbsDist,
    isForwardDirection,
    isCrossingDoubleYellow,
    isOnBikeLane,
    isWrongWay,
    laneDeviationMeters,
    nearestIntersection,
    distanceToIntersection: minInterDist,
    inIntersectionBox,
  };
}
