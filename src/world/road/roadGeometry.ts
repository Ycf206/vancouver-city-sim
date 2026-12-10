import * as THREE from 'three';
import { IntersectionNode, RoadMapData, RoadSegment, Vec2 } from '../../types/map';
import { getMapSpatialIndex } from '../utils/spatialIndex';

export const TEXTURE_CYCLE_METERS = 18; // 2 cycles of (3m dash + 6m gap)

export function getRoadWidth(road: RoadSegment): number {
  const baseLanes = road.lanes * (road.laneWidth || 3.4);
  const bikeExtra =
    road.cycleway === 'lane' || road.cycleway === 'protected'
      ? road.oneway
        ? 1.5
        : 2.6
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
    // Dense 3.2m sampling so roads hug steep Point Grey elevation hills without grass poking through!
    const steps = Math.max(3, Math.ceil(len / 3.2));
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

  // Trim road cleanly right to intersection apron edge (-0.15m) so neighboring roads NEVER overlap & Z-fight,
  // while NEVER dropping short between-intersection connectors (eliminates broken road gaps in 3D!)
  const rawStartSetback = road.startIntersectionId
    ? Math.max(0, (intersections.get(road.startIntersectionId)?.setback ?? 0) - 0.15)
    : 0;
  const rawEndSetback = road.endIntersectionId
    ? Math.max(0, (intersections.get(road.endIntersectionId)?.setback ?? 0) - 0.15)
    : 0;

  let startTrim = Math.min(rawStartSetback, fullLen * 0.36);
  let endTrim = Math.min(rawEndSetback, fullLen * 0.36);
  if (startTrim + endTrim > fullLen - 1.2) {
    const avail = Math.max(0, fullLen - 1.2);
    const ratio = avail / Math.max(0.01, startTrim + endTrim);
    startTrim *= ratio;
    endTrim *= ratio;
  }

  const minD = startTrim;
  const maxD = Math.max(minD + 0.8, fullLen - endTrim);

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

export const BRIDGE_DECK_ELEV = 6.2;

/**
 * Smooth bridge/viaduct vertical lift profile (eliminates steep ski-jump ramps on Granville/Burrard/Cambie Bridges!).
 * - Connected on both ends (`bridgeStartElev && bridgeEndElev`) -> flat horizontal +6.2m viaduct deck
 * - Connected on one end -> smooth cubic S-curve approach ramp (0 <-> 6.2m)
 * - Standalone span -> gently arched span capped at ~8.5% max grade
 */
export function computeBridgeLiftAndSlope(
  t: number,
  totalLen: number,
  bridgeStartElev = false,
  bridgeEndElev = false
): { lift: number; dLiftDs: number } {
  const safeLen = Math.max(1, totalLen);
  if (bridgeStartElev && bridgeEndElev) {
    return { lift: BRIDGE_DECK_ELEV, dLiftDs: 0 };
  }
  if (!bridgeStartElev && bridgeEndElev) {
    const s = Math.max(0, Math.min(1, t));
    return {
      lift: BRIDGE_DECK_ELEV * (s * s * (3 - 2 * s)),
      dLiftDs: (BRIDGE_DECK_ELEV * 6 * s * (1 - s)) / safeLen,
    };
  }
  if (bridgeStartElev && !bridgeEndElev) {
    const s = Math.max(0, Math.min(1, 1 - t));
    return {
      lift: BRIDGE_DECK_ELEV * (s * s * (3 - 2 * s)),
      dLiftDs: (-BRIDGE_DECK_ELEV * 6 * s * (1 - s)) / safeLen,
    };
  }
  const maxH = Math.min(5.2, Math.max(1.0, safeLen * 0.085));
  const rampFrac = 0.28;
  if (t < rampFrac) {
    const s = Math.max(0, Math.min(1, t / rampFrac));
    return {
      lift: maxH * (s * s * (3 - 2 * s)),
      dLiftDs: (maxH * 6 * s * (1 - s)) / (rampFrac * safeLen),
    };
  }
  if (t > 1 - rampFrac) {
    const s = Math.max(0, Math.min(1, (1 - t) / rampFrac));
    return {
      lift: maxH * (s * s * (3 - 2 * s)),
      dLiftDs: (-maxH * 6 * s * (1 - s)) / (rampFrac * safeLen),
    };
  }
  return { lift: maxH, dLiftDs: 0 };
}

export function computeBridgeLift(
  t: number,
  totalLen: number,
  bridgeStartElev = false,
  bridgeEndElev = false
): number {
  return computeBridgeLiftAndSlope(t, totalLen, bridgeStartElev, bridgeEndElev).lift;
}

const bridgeDenseSamplesCache = new WeakMap<RoadSegment, SampledPoint[]>();
const emptyInterMap = new Map<string, IntersectionNode>();

/** Cached dense CatmullRom centerline samples for a bridge segment (exact 1:1 match with rendered 3D deck!) */
export function getBridgeDenseSamples(road: RoadSegment): SampledPoint[] {
  let cached = bridgeDenseSamplesCache.get(road);
  if (!cached) {
    cached = sampleRoadWithSetback(road, emptyInterMap);
    bridgeDenseSamplesCache.set(road, cached);
  }
  return cached;
}

export interface BridgePointProjection {
  dist: number;
  signed: number;
  t: number;
  totalLen: number;
  lift: number;
  dLiftDs: number;
  tx: number;
  tz: number;
  px: number;
  pz: number;
  halfW: number;
}

/** Projects world (x, z) onto a bridge segment's exact curved centerline and returns deck height & ramp grade */
export function sampleBridgeSegmentAt(road: RoadSegment, x: number, z: number): BridgePointProjection | null {
  const samples = getBridgeDenseSamples(road);
  if (samples.length < 2) return null;
  const totalLen = samples[samples.length - 1].dist || 1;
  const halfW = getRoadWidth(road) / 2;

  let bestDistSq = Infinity;
  let bestPx = samples[0].x;
  let bestPz = samples[0].z;
  let bestTx = samples[0].tx;
  let bestTz = samples[0].tz;
  let bestAlong = 0;

  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz;
    if (lenSq < 1e-4) continue;
    const localT = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lenSq));
    const px = a.x + abx * localT;
    const pz = a.z + abz * localT;
    const dx = x - px;
    const dz = z - pz;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestPx = px;
      bestPz = pz;
      const len = Math.sqrt(lenSq);
      bestTx = abx / len;
      bestTz = abz / len;
      bestAlong = a.dist + (b.dist - a.dist) * localT;
    }
  }

  const dist = Math.sqrt(bestDistSq);
  const nx = -bestTz;
  const nz = bestTx;
  const signed = (x - bestPx) * nx + (z - bestPz) * nz;
  const t = Math.max(0, Math.min(1, bestAlong / totalLen));
  const { lift, dLiftDs } = computeBridgeLiftAndSlope(
    t,
    totalLen,
    Boolean(road.bridgeStartElev),
    Boolean(road.bridgeEndElev)
  );
  return {
    dist,
    signed,
    t,
    totalLen,
    lift,
    dLiftDs,
    tx: bestTx,
    tz: bestTz,
    px: bestPx,
    pz: bestPz,
    halfW,
  };
}

export interface BridgeDeckQueryResult {
  onBridge: boolean;
  road: RoadSegment | null;
  lift: number;
  slopeX: number;
  slopeZ: number;
  distToCenter: number;
  halfW: number;
}

/**
 * Multi-layer elevation-aware bridge surface tracker:
 * - Driving from a ground street onto a bridge ramp (`lift ≈ 0`) smoothly engages the bridge!
 * - Driving along a ground street UNDER an overhead bridge (`|6.2 - 0| > 2.6m`) ignores the overhead deck!
 * - Driving ACROSS an elevated bridge (`currentLift ≈ 6.2m`) seamlessly transitions across connected bridge spans!
 */
export function queryBridgeDeckSurface(
  x: number,
  z: number,
  currentLift: number,
  mapData: RoadMapData
): BridgeDeckQueryResult {
  const spatial = getMapSpatialIndex(mapData);
  const nearRoads = spatial.queryRoadsInRadius(x, z, 46);
  let best: BridgeDeckQueryResult | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < nearRoads.length; i++) {
    const r = nearRoads[i];
    if (!r.bridge) continue;
    const proj = sampleBridgeSegmentAt(r, x, z);
    if (!proj) continue;
    const lateralMargin = currentLift > 1.8 ? 1.85 : 0.85;
    if (proj.dist > proj.halfW + lateralMargin) continue;

    const elevGap = Math.abs(proj.lift - currentLift);
    if (elevGap > 2.65) continue;

    const score = elevGap * 2.4 + Math.max(0, proj.dist - proj.halfW * 0.85) * 1.5;
    if (score < bestScore) {
      bestScore = score;
      best = {
        onBridge: true,
        road: r,
        lift: proj.lift,
        slopeX: proj.tx * proj.dLiftDs,
        slopeZ: proj.tz * proj.dLiftDs,
        distToCenter: proj.dist,
        halfW: proj.halfW,
      };
    }
  }

  return (
    best ?? {
      onBridge: false,
      road: null,
      lift: 0,
      slopeX: 0,
      slopeZ: 0,
      distToCenter: Infinity,
      halfW: 0,
    }
  );
}

/**
 * Extrudes a solid 3D roadbed ribbon draped smoothly over the terrain heightfield
 * with elevated asphalt surface (+0.082m) + deep downward edge skirts (-0.72m)
 * so terrain grass NEVER pokes through roads on steep Vancouver hills!
 * Bridges render ONLY the clean asphalt top deck here (their neutral grey concrete beams,
 * Jersey barriers, soffit & piers are rendered via `buildBridgeStructureGeometry` so green
 * bike-lane textures NEVER stretch into vertical bridge walls!).
 */
export function buildRoadMeshGeometry(
  samples: SampledPoint[],
  roadWidth: number,
  yOffset = 0.082,
  heightFn: (x: number, z: number) => number = () => 0,
  isBridge = false,
  bridgeStartElev = false,
  bridgeEndElev = false
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  if (samples.length < 2) return geom;

  const halfW = roadWidth / 2;
  const totalLen = samples[samples.length - 1].dist || 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  if (isBridge) {
    // 2 vertices per cross-section: 0=leftTop, 1=rightTop (clean asphalt deck ONLY!)
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const lx = s.x - s.nx * halfW;
      const lz = s.z - s.nz * halfW;
      const rx = s.x + s.nx * halfW;
      const rz = s.z + s.nz * halfW;
      const t = s.dist / totalLen;
      const lift = computeBridgeLift(t, totalLen, bridgeStartElev, bridgeEndElev);
      const ly = heightFn(lx, lz) + yOffset + lift;
      const ry = heightFn(rx, rz) + yOffset + lift;
      const v = s.dist / TEXTURE_CYCLE_METERS;

      positions.push(lx, ly, lz, rx, ry, rz);
      uvs.push(0, v, 1, v);

      if (i < samples.length - 1) {
        const b = i * 2;
        const n = (i + 1) * 2;
        indices.push(b + 0, b + 1, n + 0, b + 1, n + 1, n + 0);
      }
    }
  } else {
    // 4 vertices per cross-section: 0=leftSkirtBot, 1=leftTop, 2=rightTop, 3=rightSkirtBot
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const lx = s.x - s.nx * halfW;
      const lz = s.z - s.nz * halfW;
      const rx = s.x + s.nx * halfW;
      const rz = s.z + s.nz * halfW;

      const ly = heightFn(lx, lz) + yOffset;
      const ry = heightFn(rx, rz) + yOffset;
      const skirtDepth = 0.72;
      const v = s.dist / TEXTURE_CYCLE_METERS;

      positions.push(
        lx, ly - skirtDepth, lz, // 0: left skirt bottom
        lx, ly, lz,              // 1: left road top
        rx, ry, rz,              // 2: right road top
        rx, ry - skirtDepth, rz  // 3: right skirt bottom
      );
      uvs.push(0.22, v, 0, v, 1, v, 0.78, v);

      if (i < samples.length - 1) {
        const b = i * 4;
        const n = (i + 1) * 4;
        indices.push(b + 1, b + 2, n + 1, b + 2, n + 2, n + 1);
        indices.push(b + 0, b + 1, n + 0, b + 1, n + 1, n + 0);
        indices.push(b + 2, b + 3, n + 2, b + 3, n + 3, n + 2);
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
 * Builds neutral grey concrete bridge deck side-beams, Jersey safety barriers, concrete underside soffit,
 * and concrete ground support piers (placed strictly off underlying surface roads!).
 */
export function buildBridgeStructureGeometry(
  samples: SampledPoint[],
  roadWidth: number,
  yOffset = 0.088,
  heightFn: (x: number, z: number) => number = () => 0,
  bridgeStartElev = false,
  bridgeEndElev = false,
  isPierBlockedFn?: (x: number, z: number) => boolean
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  if (samples.length < 2) return geom;

  const halfW = roadWidth / 2;
  const parapetW = 0.42;
  const parapetH = 0.56;
  const deckDepth = 0.85;
  const totalLen = samples[samples.length - 1].dist || 1;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const t = s.dist / totalLen;
    const lift = computeBridgeLift(t, totalLen, bridgeStartElev, bridgeEndElev);

    const lox = s.x - s.nx * (halfW + parapetW);
    const loz = s.z - s.nz * (halfW + parapetW);
    const lix = s.x - s.nx * halfW;
    const liz = s.z - s.nz * halfW;
    const rix = s.x + s.nx * halfW;
    const riz = s.z + s.nz * halfW;
    const rox = s.x + s.nx * (halfW + parapetW);
    const roz = s.z + s.nz * (halfW + parapetW);

    const ly = heightFn(lix, liz) + yOffset + lift;
    const ry = heightFn(rix, riz) + yOffset + lift;
    const v = s.dist / 4;

    // 8 vertices per cross-section:
    // 0: left outer bottom, 1: left outer parapet top, 2: left inner parapet top, 3: left curb base
    // 4: right curb base,   5: right inner parapet top, 6: right outer parapet top, 7: right outer bottom
    positions.push(
      lox, ly - deckDepth, loz,
      lox, ly + parapetH, loz,
      lix, ly + parapetH, liz,
      lix, ly - 0.03, liz,
      rix, ry - 0.03, riz,
      rix, ry + parapetH, riz,
      rox, ry + parapetH, roz,
      rox, ry - deckDepth, roz
    );
    uvs.push(
      0, v, 0.15, v, 0.25, v, 0.35, v,
      0.65, v, 0.75, v, 0.85, v, 1, v
    );

    if (i < samples.length - 1) {
      const b = i * 8;
      const n = (i + 1) * 8;
      // Left outer beam (-X)
      indices.push(b + 0, b + 1, n + 0, b + 1, n + 1, n + 0);
      // Left parapet top (+Y)
      indices.push(b + 1, b + 2, n + 1, b + 2, n + 2, n + 1);
      // Left inner barrier (+X)
      indices.push(b + 2, b + 3, n + 2, b + 3, n + 3, n + 2);
      // Right inner barrier (-X)
      indices.push(b + 4, b + 5, n + 4, b + 5, n + 5, n + 4);
      // Right parapet top (+Y)
      indices.push(b + 5, b + 6, n + 5, b + 6, n + 6, n + 5);
      // Right outer beam (+X)
      indices.push(b + 6, b + 7, n + 6, b + 7, n + 7, n + 6);
      // Concrete underside soffit (-Y)
      indices.push(b + 7, b + 0, n + 7, b + 0, n + 0, n + 7);
    }
  }

  // Add concrete bridge support columns every ~34m where deck is elevated >= 2.2m and ground is clear of surface roads
  const pushColumn = (cx: number, cz: number, yBot: number, yTop: number, halfSize = 0.55) => {
    const base = positions.length / 3;
    const x0 = cx - halfSize;
    const x1 = cx + halfSize;
    const z0 = cz - halfSize;
    const z1 = cz + halfSize;
    positions.push(
      x0, yBot, z1, x1, yBot, z1, x1, yTop, z1, x0, yTop, z1, // +Z face
      x1, yBot, z0, x0, yBot, z0, x0, yTop, z0, x1, yTop, z0, // -Z face
      x0, yBot, z0, x0, yBot, z1, x0, yTop, z1, x0, yTop, z0, // -X face
      x1, yBot, z1, x1, yBot, z0, x1, yTop, z0, x1, yTop, z1  // +X face
    );
    for (let k = 0; k < 16; k++) uvs.push(0.5, 0.5);
    for (let f = 0; f < 4; f++) {
      const fb = base + f * 4;
      indices.push(fb, fb + 1, fb + 2, fb, fb + 2, fb + 3);
    }
  };

  let nextPierDist = 18;
  for (let i = 1; i < samples.length - 1; i++) {
    const s = samples[i];
    if (s.dist < nextPierDist || s.dist > totalLen - 12) continue;
    const t = s.dist / totalLen;
    const lift = computeBridgeLift(t, totalLen, bridgeStartElev, bridgeEndElev);
    if (lift >= 2.2) {
      const offsets = halfW > 5.5 ? [-halfW * 0.55, halfW * 0.55] : [0];
      for (const off of offsets) {
        const px = s.x + s.nx * off;
        const pz = s.z + s.nz * off;
        if (isPierBlockedFn && isPierBlockedFn(px, pz)) continue;
        const groundY = heightFn(px, pz);
        pushColumn(px, pz, groundY - 0.8, groundY + yOffset + lift - deckDepth + 0.12, 0.52);
      }
      nextPierDist = s.dist + 34;
    }
  }

  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds raised concrete sidewalk + curb strips strictly OUTSIDE the road curb,
 * automatically clipping/splitting wherever a neighboring/merging road crosses so sidewalks
 * NEVER slice across merge lanes or overpasses (fixes Screenshots 3 & 4)!
 */
export function buildSidewalkGeometry(
  samples: SampledPoint[],
  roadWidth: number,
  side: 'left' | 'right',
  sidewalkWidth = 2.0,
  curbHeight = 0.19,
  heightFn: (x: number, z: number) => number = () => 0,
  isBlockedFn?: (x: number, z: number) => boolean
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
  const blocked: boolean[] = new Array(samples.length);

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const ix = s.x + s.nx * innerOff;
    const iz = s.z + s.nz * innerOff;
    const ox = s.x + s.nx * outerOff;
    const oz = s.z + s.nz * outerOff;
    const mx = (ix + ox) * 0.5;
    const mz = (iz + oz) * 0.5;
    blocked[i] = isBlockedFn ? isBlockedFn(mx, mz) || isBlockedFn(ox, oz) : false;

    const ih = heightFn(ix, iz);
    const oh = heightFn(ox, oz);
    const v = s.dist / 4;

    positions.push(
      ix, ih - 0.6, iz,
      ix, ih + curbHeight, iz,
      ox, oh + curbHeight, oz,
      ox, oh - 0.6, oz
    );
    uvs.push(0, v, 0.15, v, 0.85, v, 1, v);

    if (i < samples.length - 1) {
      // Wait until next vertex is checked below
    }
  }

  for (let i = 0; i < samples.length - 1; i++) {
    if (blocked[i] || blocked[i + 1]) continue;
    const b = i * 4;
    const n = (i + 1) * 4;
    if (side === 'right') {
      // Outward normals: inner curb -> -X (facing road), top -> +Y (upward), outer skirt -> +X
      indices.push(b + 0, b + 1, n + 0, n + 0, b + 1, n + 1);
      indices.push(b + 1, b + 2, n + 1, n + 1, b + 2, n + 2);
      indices.push(b + 2, b + 3, n + 2, n + 2, b + 3, n + 3);
    } else {
      // Outward normals: inner curb -> +X (facing road), top -> +Y (upward), outer skirt -> -X
      indices.push(b + 0, n + 0, b + 1, n + 0, n + 1, b + 1);
      indices.push(b + 1, n + 1, b + 2, n + 1, n + 2, b + 2);
      indices.push(b + 2, n + 2, b + 3, n + 2, n + 3, b + 3);
    }
  }

  if (indices.length === 0) return geom;
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Extrudes an independent real City of Vancouver Sidewalk polyline (from sidewalk-condition-rating)
 * into a crisp raised 0.20m concrete ribbon with downward edge skirts.
 */
export function buildRealSidewalkRibbonGeometry(
  points: Vec2[],
  width = 2.0,
  heightFn: (x: number, z: number) => number = () => 0
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  if (points.length < 2) return geom;

  // Subdivide long segments every 5m so real sidewalks hug hills smoothly
  const dense: Vec2[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(len / 5));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      dense.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }

  const halfW = width / 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let acc = 0;

  for (let i = 0; i < dense.length; i++) {
    if (i > 0) acc += Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z);
    const prev = dense[Math.max(0, i - 1)];
    const next = dense[Math.min(dense.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const mag = Math.hypot(dx, dz) || 1;
    const nx = -dz / mag;
    const nz = dx / mag;

    const lx = dense[i].x - nx * halfW;
    const lz = dense[i].z - nz * halfW;
    const rx = dense[i].x + nx * halfW;
    const rz = dense[i].z + nz * halfW;
    const lh = heightFn(lx, lz);
    const rh = heightFn(rx, rz);
    const v = acc / 3;

    positions.push(
      lx, lh - 0.55, lz,
      lx, lh + 0.215, lz,
      rx, rh + 0.215, rz,
      rx, rh - 0.55, rz
    );
    uvs.push(0, v, 0.1, v, 0.9, v, 1, v);

    if (i < dense.length - 1) {
      const b = i * 4;
      const n = (i + 1) * 4;
      indices.push(b + 1, b + 2, n + 1, b + 2, n + 2, n + 1);
      indices.push(b + 0, b + 1, n + 0, b + 1, n + 1, n + 0);
      indices.push(b + 2, b + 3, n + 2, b + 3, n + 3, n + 2);
    }
  }

  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a seamless 2-ring concentric 16-sided hill-draped asphalt intersection apron
 * reaching past every incoming road corner (plus downward skirt!) so intersections NEVER
 * disconnect from roads and NEVER allow grass terrain to poke through!
 */
export function buildIntersectionPolygonGeometry(
  intersection: IntersectionNode,
  roadCornerPoints: Vec2[],
  heightFn: (x: number, z: number) => number = () => 0
): THREE.BufferGeometry {
  let maxCornerR = intersection.setback + 1.2;
  for (const p of roadCornerPoints) {
    const r = Math.hypot(p.x - intersection.x, p.z - intersection.z);
    if (r < 24 && r + 0.85 > maxCornerR) {
      maxCornerR = r + 0.85;
    }
  }

  const segs = 16;
  const rMid = maxCornerR * 0.52;
  const rOut = maxCornerR;
  const yOff = 0.068; // Sits 1.4cm under road ribbon (+0.082) for seamless overlap with zero Z-fighting!

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Vertex 0: Center
  const ch = heightFn(intersection.x, intersection.z) + yOff;
  positions.push(0, ch, 0);
  uvs.push(0, 0);

  // Ring 1: indices 1 .. segs (mid radius)
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const lx = Math.cos(a) * rMid;
    const lz = -Math.sin(a) * rMid;
    const h = heightFn(intersection.x + lx, intersection.z + lz) + yOff;
    positions.push(lx, h, lz);
    uvs.push(lx / 10, lz / 10);
  }

  // Ring 2: indices (segs+1) .. (2*segs) (outer radius top)
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const lx = Math.cos(a) * rOut;
    const lz = -Math.sin(a) * rOut;
    const h = heightFn(intersection.x + lx, intersection.z + lz) + yOff;
    positions.push(lx, h, lz);
    uvs.push(lx / 10, lz / 10);
  }

  // Ring 3: indices (2*segs+1) .. (3*segs) (outer downward roadbed skirt!)
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const lx = Math.cos(a) * rOut;
    const lz = -Math.sin(a) * rOut;
    const h = heightFn(intersection.x + lx, intersection.z + lz) + yOff - 0.72;
    positions.push(lx, h, lz);
    uvs.push(lx / 10, lz / 10);
  }

  for (let i = 0; i < segs; i++) {
    const ni = (i + 1) % segs;
    const m0 = 1 + i;
    const m1 = 1 + ni;
    const o0 = 1 + segs + i;
    const o1 = 1 + segs + ni;
    const s0 = 1 + 2 * segs + i;
    const s1 = 1 + 2 * segs + ni;

    // Inner fan (facing +Y)
    indices.push(0, m0, m1);
    // Outer ring (facing +Y)
    indices.push(m0, o0, m1, m1, o0, o1);
    // Outer downward skirt
    indices.push(o0, s0, o1, o1, s0, s1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a single terrain-draped 4-corner quad for a road decal (crosswalk, stop line,
 * "STOP" stencil, or turn arrow) so ALL 1,000+ decals can be merged into 5 draw calls at 60 FPS!
 */
export function buildDrapedDecalQuad(
  cx: number,
  cz: number,
  width: number,
  length: number,
  tx: number,
  tz: number,
  yOffset: number,
  heightFn: (x: number, z: number) => number
): THREE.BufferGeometry {
  // Right normal (-tz, tx) spans width; Forward tangent (tx, tz) spans length
  const nx = -tz;
  const nz = tx;
  const hw = width / 2;
  const hl = length / 2;

  const corners: Array<[number, number, number, number]> = [
    [cx - nx * hw - tx * hl, cz - nz * hw - tz * hl, 0, 0], // Back-Left
    [cx + nx * hw - tx * hl, cz + nz * hw - tz * hl, 1, 0], // Back-Right
    [cx + nx * hw + tx * hl, cz + nz * hw + tz * hl, 1, 1], // Front-Right
    [cx - nx * hw + tx * hl, cz - nz * hw + tz * hl, 0, 1], // Front-Left
  ];

  const positions = new Float32Array(12);
  const uvs = new Float32Array(8);
  for (let i = 0; i < 4; i++) {
    const [wx, wz, u, v] = corners[i];
    positions[i * 3] = wx;
    positions[i * 3 + 1] = heightFn(wx, wz) + yOffset;
    positions[i * 3 + 2] = wz;
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex([0, 1, 2, 0, 2, 3]);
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
  /** 0-indexed lane within travel direction (0 = inner lane next to yellow line, 1 = outer lane, -1 = unknown) */
  laneIndex: number;
  /** Lateral offset (m) within travel side (0 = yellow centerline, + = toward right curb) */
  travelSideOffset: number;
  nearestIntersection: IntersectionNode | null;
  distanceToIntersection: number;
  inIntersectionBox: boolean;
}

/**
 * Queries real-time semantic road context for ICBC rule enforcement using O(1) spatial hashing
 * (elevation-aware: matches elevated bridges when driving on bridges, surface streets when on ground!).
 */
export function queryRoadSemantics(
  x: number,
  z: number,
  headingY: number,
  mapData: RoadMapData,
  currentBridgeLift = 0
): RoadSemanticMatch {
  const spatial = getMapSpatialIndex(mapData);
  const onElevatedBridge = currentBridgeLift > 1.8;

  // Check nearest ground-level intersection via O(1) spatial hash (ignored when high up on a bridge!)
  let nearestIntersection: IntersectionNode | null = null;
  let minInterDist = Infinity;
  if (!onElevatedBridge) {
    const nearInters = spatial.queryIntersectionsInRadius(x, z, 90);
    for (let i = 0; i < nearInters.length; i++) {
      const inter = nearInters[i];
      const d = Math.hypot(x - inter.x, z - inter.z);
      if (d < minInterDist) {
        minInterDist = d;
        nearestIntersection = inter;
      }
    }
  }
  const inIntersectionBox =
    !onElevatedBridge &&
    nearestIntersection !== null &&
    minInterDist <= nearestIntersection.setback + 1.2;

  // Vehicle forward vector in XZ when rotationY=0 faces -Z:
  const vfx = -Math.sin(headingY);
  const vfz = -Math.cos(headingY);

  let bestRoad: RoadSegment | null = null;
  let bestAbsDist = Infinity;
  let bestSignedDist = 0;
  let bestDot = 1;

  const nearRoads = spatial.queryRoadsInRadius(x, z, 65);
  for (let rIdx = 0; rIdx < nearRoads.length; rIdx++) {
    const road = nearRoads[rIdx];
    if (road.bridge) {
      const proj = sampleBridgeSegmentAt(road, x, z);
      if (!proj || Math.abs(proj.lift - currentBridgeLift) > 2.65) continue;
      if (proj.dist < bestAbsDist) {
        bestAbsDist = proj.dist;
        bestRoad = road;
        bestSignedDist = proj.signed;
        bestDot = vfx * proj.tx + vfz * proj.tz;
      }
      continue;
    }
    if (onElevatedBridge) continue;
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
      laneIndex: -1,
      travelSideOffset: 0,
      nearestIntersection,
      distanceToIntersection: minInterDist,
      inIntersectionBox,
    };
  }

  const totalW = getRoadWidth(bestRoad);
  const halfW = totalW / 2;
  const hasBike = bestRoad.cycleway === 'lane' || bestRoad.cycleway === 'protected';
  const bikeW = hasBike ? (bestRoad.oneway ? 1.5 : 1.3) : 0;

  const isForwardDirection = bestDot >= 0;
  const nearJunctionMargin =
    nearestIntersection !== null && minInterDist <= nearestIntersection.setback + 4.5;

  // Compute exact double-yellow center line position (supports asymmetric 3+2 / 2+1 & 6-lane 3+3 roads!)
  const totalLanes = Math.max(1, bestRoad.lanes);
  const driveW = bestRoad.oneway ? totalW - bikeW : totalW - bikeW * 2;
  const effLaneW = driveW / totalLanes;
  const lanesBack = bestRoad.oneway ? 0 : Math.max(1, bestRoad.lanesBackward || Math.floor(totalLanes / 2));
  const yellowX = bestRoad.oneway ? -halfW : -halfW + bikeW + lanesBack * effLaneW;
  const isDoubleYellowRoad = !bestRoad.oneway && bestRoad.highway !== 'residential';

  // Distance relative to the actual painted double-yellow centerline
  const distFromYellow = bestSignedDist - yellowX;

  // Car half width ≈ 0.85m; add slight buffer so staying cleanly in inner lane never falsely triggers!
  const isCrossingDoubleYellow =
    !inIntersectionBox &&
    !nearJunctionMargin &&
    isDoubleYellowRoad &&
    Math.abs(distFromYellow) < 0.72;

  const isWrongWay =
    !inIntersectionBox &&
    !nearJunctionMargin &&
    ((bestRoad.oneway && bestDot < -0.55) ||
      (isDoubleYellowRoad &&
        ((isForwardDirection && distFromYellow < -1.15) ||
          (!isForwardDirection && distFromYellow > 1.15))));

  // Only flag bike lane encroachment when car center genuinely enters the green bike strip
  const isOnBikeLane =
    !inIntersectionBox &&
    !nearJunctionMargin &&
    hasBike &&
    (bestSignedDist > halfW - bikeW + 0.12 ||
      (!bestRoad.oneway && bestSignedDist < -(halfW - bikeW + 0.12)));

  // Exact 0-based travel-direction lane index & lane centering deviation
  const travelLanes = bestRoad.oneway
    ? totalLanes
    : isForwardDirection
      ? Math.max(1, bestRoad.lanesForward)
      : lanesBack;
  let travelSideOffset = 0;
  let laneIndex = -1;
  let laneDeviationMeters = 0;

  if (bestRoad.oneway) {
    travelSideOffset = bestSignedDist + halfW;
    if (travelLanes >= 1) {
      laneIndex = Math.max(0, Math.min(travelLanes - 1, Math.floor(travelSideOffset / effLaneW)));
    }
  } else {
    // Positive = driver's right-hand travel lanes measured outward from the double-yellow divider!
    travelSideOffset = isForwardDirection ? distFromYellow : -distFromYellow;
    if (travelLanes >= 1 && travelSideOffset >= -0.3) {
      laneIndex = Math.max(0, Math.min(travelLanes - 1, Math.floor(Math.max(0, travelSideOffset) / effLaneW)));
    }
  }

  if (!inIntersectionBox && !nearJunctionMargin && bestRoad.highway !== 'residential' && travelLanes >= 1) {
    let minDev = Infinity;
    for (let l = 0; l < travelLanes; l++) {
      const laneCenter = effLaneW * (l + 0.5);
      minDev = Math.min(minDev, Math.abs(travelSideOffset - laneCenter));
    }
    laneDeviationMeters = Number.isFinite(minDev) ? minDev : 0;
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
    laneIndex,
    travelSideOffset,
    nearestIntersection,
    distanceToIntersection: minInterDist,
    inIntersectionBox,
  };
}
