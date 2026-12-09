import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import { RoadMapData, RoadSegment, Vec2 } from '../../types/map';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { getTerrainHeight } from '../../utils/terrain';
import { getMapSpatialIndex, MapSpatialIndex } from '../../utils/spatialIndex';
import { getRoadWidth } from '../../utils/roadGeometry';

interface PedestriansCyclists3DProps {
  mapData: RoadMapData;
}

interface PedAgent {
  id: string;
  active: boolean;
  mode: 'sidewalk' | 'crossing';
  // Sidewalk roaming state
  road: RoadSegment | null;
  forward: boolean;
  side: 1 | -1; // +1 right sidewalk, -1 left sidewalk relative to travel direction
  segIdx: number;
  segDist: number;
  pauseTimer: number;
  // Crosswalk crossing state (only occasional crossings between wandering blocks!)
  crossInterId: string;
  crossAxis: 'ew' | 'ns';
  crossStart: Vec2;
  crossEnd: Vec2;
  crossProg: number;
  crossControlType: string;
  nextRoadAfterCross: RoadSegment | null;
  nextForwardAfterCross: boolean;
  // Smooth world pose
  x: number;
  z: number;
  rotY: number;
  speed: number;
  isMoving: boolean;
  jacketColor: string;
  pantsColor: string;
}

interface CyclistAgent {
  id: string;
  active: boolean;
  road: RoadSegment | null;
  forward: boolean;
  segIdx: number;
  segDist: number;
  x: number;
  z: number;
  rotY: number;
  speedMs: number;
  baseSpeedMs: number;
  stopWaitTimer: number;
  lastStopId: string | null;
  jerseyColor: string;
}

const JACKET_COLORS = [
  '#0ea5e9',
  '#f43f5e',
  '#10b981',
  '#eab308',
  '#8b5cf6',
  '#f97316',
  '#14b8a6',
  '#ec4899',
];
const PANTS_COLORS = ['#1e293b', '#334155', '#0f172a', '#3f3f46'];
const CYCLIST_COLORS = ['#22c55e', '#eab308', '#38bdf8', '#f43f5e', '#a855f7', '#f97316', '#06b6d4', '#84cc16'];

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

function getPt(road: RoadSegment, forward: boolean, index: number): Vec2 {
  const pts = road.points;
  return forward ? pts[index] : pts[pts.length - 1 - index];
}

function getSidewalkSample(
  road: RoadSegment,
  forward: boolean,
  side: 1 | -1,
  segIdx: number,
  segDist: number
) {
  const a = getPt(road, forward, segIdx);
  const b = getPt(road, forward, segIdx + 1);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const segLen = Math.hypot(dx, dz) || 0.001;
  const tx = dx / segLen;
  const tz = dz / segLen;
  const nx = -tz;
  const nz = tx;
  const t = Math.max(0, Math.min(1, segDist / segLen));
  const swOffset = (getRoadWidth(road) / 2 + 1.15) * side;

  return {
    x: a.x + dx * t + nx * swOffset,
    z: a.z + dz * t + nz * swOffset,
    tx,
    tz,
    nx,
    nz,
    segLen,
    rotY: Math.atan2(-tx, -tz),
  };
}

function getCyclistSample(
  road: RoadSegment,
  forward: boolean,
  segIdx: number,
  segDist: number
) {
  const a = getPt(road, forward, segIdx);
  const b = getPt(road, forward, segIdx + 1);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const segLen = Math.hypot(dx, dz) || 0.001;
  const tx = dx / segLen;
  const tz = dz / segLen;
  const nx = -tz;
  const nz = tx;
  const t = Math.max(0, Math.min(1, segDist / segLen));

  const halfW = getRoadWidth(road) / 2;
  const hasDedicatedBike = road.cycleway === 'lane' || road.cycleway === 'protected';
  const bikeOff = hasDedicatedBike ? halfW - 0.72 : Math.max(1.2, halfW - 0.95);

  let remDist = Math.max(0, segLen - segDist);
  const segCount = road.points.length - 1;
  for (let s = segIdx + 1; s < segCount; s++) {
    const p0 = getPt(road, forward, s);
    const p1 = getPt(road, forward, s + 1);
    remDist += Math.hypot(p1.x - p0.x, p1.z - p0.z);
  }

  return {
    x: a.x + dx * t + nx * bikeOff,
    z: a.z + dz * t + nz * bikeOff,
    tx,
    tz,
    segLen,
    remDist,
    rotY: Math.atan2(-tx, -tz),
  };
}

function spawnPedestrianOnSidewalk(
  ped: PedAgent,
  px: number,
  pz: number,
  spatial: MapSpatialIndex,
  mapData: RoadMapData,
  isStreamingCity: boolean,
  initialScatter: boolean
): boolean {
  const minDist = initialScatter ? 16 : isStreamingCity ? 95 : 28;
  const maxDist = isStreamingCity ? 195 : 160;
  let pool = isStreamingCity
    ? spatial.queryRoadsInRadius(px, pz, maxDist + 20)
    : mapData.roads;
  if (pool.length === 0) pool = mapData.roads;

  const valid = pool.filter((r) => !r.bridge && r.points.length >= 2);
  if (valid.length === 0) return false;

  for (let attempt = 0; attempt < 24; attempt++) {
    const road = valid[Math.floor(Math.random() * valid.length)];
    const forward = Math.random() < 0.5;
    const side: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
    const segIdx = Math.floor(Math.random() * (road.points.length - 1));
    const a = getPt(road, forward, segIdx);
    const b = getPt(road, forward, segIdx + 1);
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 8) continue;
    const segDist = segLen * (0.2 + Math.random() * 0.6);
    const sample = getSidewalkSample(road, forward, side, segIdx, segDist);
    const d = Math.hypot(sample.x - px, sample.z - pz);
    if (d < minDist || d > maxDist) continue;
    if (spatial.isPointOnAnyRoad(sample.x, sample.z, 0.25)) continue;

    ped.active = true;
    ped.mode = 'sidewalk';
    ped.road = road;
    ped.forward = forward;
    ped.side = side;
    ped.segIdx = segIdx;
    ped.segDist = segDist;
    ped.pauseTimer = 0;
    ped.x = sample.x;
    ped.z = sample.z;
    ped.rotY = sample.rotY;
    ped.isMoving = true;
    return true;
  }

  // Soft fallback for tiny maps
  const fallback = valid[Math.floor(Math.random() * valid.length)];
  const sample = getSidewalkSample(fallback, true, 1, 0, 4);
  ped.active = true;
  ped.mode = 'sidewalk';
  ped.road = fallback;
  ped.forward = true;
  ped.side = 1;
  ped.segIdx = 0;
  ped.segDist = 4;
  ped.pauseTimer = 0;
  ped.x = sample.x;
  ped.z = sample.z;
  ped.rotY = sample.rotY;
  ped.isMoving = true;
  return true;
}

function spawnCyclistOnBikeway(
  cyc: CyclistAgent,
  px: number,
  pz: number,
  spatial: MapSpatialIndex,
  mapData: RoadMapData,
  others: CyclistAgent[],
  isStreamingCity: boolean,
  initialScatter: boolean
): boolean {
  const minDist = initialScatter ? (isStreamingCity ? 28 : 16) : isStreamingCity ? 115 : 35;
  const maxDist = isStreamingCity ? 235 : 190;

  let pool = isStreamingCity
    ? spatial.queryRoadsInRadius(px, pz, maxDist + 25)
    : mapData.roads;
  if (pool.length === 0) pool = mapData.roads;

  // Strongly prefer real official Vancouver bikeways (protected / lane / shared)
  const bikeRoads = pool.filter(
    (r) =>
      !r.bridge &&
      r.points.length >= 2 &&
      (r.cycleway === 'protected' || r.cycleway === 'lane' || r.cycleway === 'shared')
  );
  const candidates =
    bikeRoads.length > 0 ? bikeRoads : pool.filter((r) => !r.bridge && r.points.length >= 2);
  if (candidates.length === 0) return false;

  for (let attempt = 0; attempt < 26; attempt++) {
    const road = candidates[Math.floor(Math.random() * candidates.length)];
    // STRICT ONE-WAY COMPLIANCE for cyclists too!
    const forward = road.oneway ? true : Math.random() < 0.5;
    const segIdx = Math.floor(Math.random() * (road.points.length - 1));
    const a = getPt(road, forward, segIdx);
    const b = getPt(road, forward, segIdx + 1);
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 8) continue;
    const segDist = segLen * (0.2 + Math.random() * 0.6);
    const sample = getCyclistSample(road, forward, segIdx, segDist);
    const d = Math.hypot(sample.x - px, sample.z - pz);
    if (d < minDist || d > maxDist) continue;

    let tooClose = false;
    for (let j = 0; j < others.length; j++) {
      const o = others[j];
      if (!o.active || o.id === cyc.id) continue;
      if (Math.hypot(o.x - sample.x, o.z - sample.z) < 12) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    cyc.active = true;
    cyc.road = road;
    cyc.forward = forward;
    cyc.segIdx = segIdx;
    cyc.segDist = segDist;
    cyc.x = sample.x;
    cyc.z = sample.z;
    cyc.rotY = sample.rotY;
    cyc.speedMs = cyc.baseSpeedMs * 0.7;
    cyc.stopWaitTimer = 0;
    cyc.lastStopId = null;
    return true;
  }

  return false;
}

export const PedestriansCyclists3D: React.FC<PedestriansCyclists3DProps> = ({ mapData }) => {
  const mode = useSimStore((s) => s.mode);
  const enableHills = useSimStore((s) => s.settings.enableHills);
  const slopeIntensity = useSimStore((s) => s.settings.slopeIntensity);
  const registerCollision = useSimStore((s) => s.registerCollision);
  const slopeMult = enableHills ? slopeIntensity : 0;
  const isStreamingCity = mapData.roads.length > 260;
  const spatial = useMemo(() => getMapSpatialIndex(mapData), [mapData]);

  // Fixed persistent pools so pedestrians & cyclists NEVER disappear when player moves!
  const pedSlots = useMemo(
    () =>
      Array.from({ length: mapData.roads.length > 0 ? 14 : 0 }, (_, idx) => ({
        id: `ped_roam_${idx}`,
        jacketColor: JACKET_COLORS[idx % JACKET_COLORS.length],
        pantsColor: PANTS_COLORS[idx % PANTS_COLORS.length],
        speed: 1.25 + (idx % 4) * 0.12,
      })),
    [mapData.roads.length]
  );

  const cycSlots = useMemo(
    () =>
      Array.from({ length: mapData.roads.length > 0 ? 8 : 0 }, (_, idx) => ({
        id: `cyc_roam_${idx}`,
        jerseyColor: CYCLIST_COLORS[idx % CYCLIST_COLORS.length],
        baseSpeedMs: 4.5 + (idx % 4) * 0.45,
      })),
    [mapData.roads.length]
  );

  const pedGroupRefs = useRef<Array<THREE.Group | null>>([]);
  const pedLegLRefs = useRef<Array<THREE.Mesh | null>>([]);
  const pedLegRRefs = useRef<Array<THREE.Mesh | null>>([]);
  const cycRbRefs = useRef<Array<RapierRigidBody | null>>([]);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);

  const pedStateRef = useRef<PedAgent[]>([]);
  const cycStateRef = useRef<CyclistAgent[]>([]);

  useEffect(() => {
    const px = liveWorldRefs.playerPos.x || mapData.spawn.x;
    const pz = liveWorldRefs.playerPos.z || mapData.spawn.z;

    const pList: PedAgent[] = pedSlots.map((slot) => ({
      id: slot.id,
      active: false,
      mode: 'sidewalk',
      road: null,
      forward: true,
      side: 1,
      segIdx: 0,
      segDist: 0,
      pauseTimer: 0,
      crossInterId: '',
      crossAxis: 'ew',
      crossStart: { x: 0, z: 0 },
      crossEnd: { x: 0, z: 0 },
      crossProg: 0,
      crossControlType: 'uncontrolled',
      nextRoadAfterCross: null,
      nextForwardAfterCross: true,
      x: px + 600,
      z: pz + 600,
      rotY: 0,
      speed: slot.speed,
      isMoving: false,
      jacketColor: slot.jacketColor,
      pantsColor: slot.pantsColor,
    }));
    for (let i = 0; i < pList.length; i++) {
      spawnPedestrianOnSidewalk(pList[i], px, pz, spatial, mapData, isStreamingCity, true);
    }
    pedStateRef.current = pList;

    const cList: CyclistAgent[] = cycSlots.map((slot) => ({
      id: slot.id,
      active: false,
      road: null,
      forward: true,
      segIdx: 0,
      segDist: 0,
      x: px + 600,
      z: pz + 600,
      rotY: 0,
      speedMs: 0,
      baseSpeedMs: slot.baseSpeedMs,
      stopWaitTimer: 0,
      lastStopId: null,
      jerseyColor: slot.jerseyColor,
    }));
    for (let i = 0; i < cList.length; i++) {
      spawnCyclistOnBikeway(cList[i], px, pz, spatial, mapData, cList, isStreamingCity, true);
    }
    cycStateRef.current = cList;
  }, [pedSlots, cycSlots, mapData, spatial, isStreamingCity]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = clock.getElapsedTime();
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;

    // ─── 1. AUTONOMOUS RANDOM-WALKING PEDESTRIANS ───────────────────────────────────────
    const activePeds: typeof liveWorldRefs.activeCrosswalkPeds = [];
    const peds = pedStateRef.current;

    for (let idx = 0; idx < peds.length; idx++) {
      const p = peds[idx];
      const distPlayer = Math.hypot(p.x - px, p.z - pz);

      // Only recycle off-screen pedestrians (> 245m away)
      if (!p.active || distPlayer > 245) {
        spawnPedestrianOnSidewalk(p, px, pz, spatial, mapData, isStreamingCity, false);
      }

      if (!p.active) continue;

      if (p.mode === 'sidewalk' && p.road) {
        if (p.pauseTimer > 0) {
          p.pauseTimer -= dt;
          p.isMoving = false;
        } else {
          p.isMoving = true;
          const sample = getSidewalkSample(p.road, p.forward, p.side, p.segIdx, p.segDist);
          const arrivalInterId = p.forward ? p.road.endIntersectionId : p.road.startIntersectionId;
          const arrivalInter = arrivalInterId ? spatial.interById.get(arrivalInterId) : undefined;
          const endStopTrim = arrivalInter ? arrivalInter.setback + 1.4 : 2.0;

          p.segDist += p.speed * dt;
          const isLastSeg = p.segIdx >= p.road.points.length - 2;
          const segLimit = isLastSeg ? Math.max(1.5, sample.segLen - endStopTrim) : sample.segLen;

          if (p.segDist >= segLimit) {
            if (!isLastSeg) {
              p.segIdx += 1;
              p.segDist = 0;
            } else {
              // Reached street corner! Randomly pick: stroll onto a connected sidewalk OR cross the crosswalk!
              const arms = arrivalInterId ? spatial.getConnectedArms(arrivalInterId) : [];
              const otherArms = arms.filter(
                (a) => !a.road.bridge && a.road.id !== p.road!.id && a.road.points.length >= 2
              );

              const shouldCross =
                arrivalInter &&
                arrivalInter.controlType !== 'uncontrolled' &&
                otherArms.length > 0 &&
                Math.random() < 0.38;

              if (shouldCross && arrivalInter) {
                // Cross perpendicular across a chosen road arm's crosswalk from one curb to the opposite curb!
                const crossArm = otherArms[Math.floor(Math.random() * otherArms.length)];
                const roadHW = crossArm.halfW + 1.15;
                const setback = arrivalInter.setback + 1.25;
                const cx = arrivalInter.x + crossArm.outTx * setback;
                const cz = arrivalInter.z + crossArm.outTz * setback;
                const rnx = -crossArm.outTz;
                const rnz = crossArm.outTx;

                const sideA = { x: cx + rnx * roadHW, z: cz + rnz * roadHW };
                const sideB = { x: cx - rnx * roadHW, z: cz - rnz * roadHW };
                const dA = Math.hypot(p.x - sideA.x, p.z - sideA.z);
                const dB = Math.hypot(p.x - sideB.x, p.z - sideB.z);
                const startPt = dA <= dB ? sideA : sideB;
                const endPt = dA <= dB ? sideB : sideA;

                // Axis of crosswalk travel (for traffic light pedestrian walk signal)
                const crossDx = endPt.x - startPt.x;
                const crossDz = endPt.z - startPt.z;

                p.mode = 'crossing';
                p.crossInterId = arrivalInter.id;
                p.crossAxis = Math.abs(crossDx) >= Math.abs(crossDz) ? 'ew' : 'ns';
                p.crossStart = startPt;
                p.crossEnd = endPt;
                p.crossProg = 0;
                p.crossControlType = arrivalInter.controlType;
                p.nextRoadAfterCross = crossArm.road;
                p.nextForwardAfterCross = crossArm.startsHere;
                p.side = dA <= dB ? -1 : 1;
              } else if (otherArms.length > 0) {
                // Keep wandering naturally onto a random connected sidewalk!
                const nextArm = otherArms[Math.floor(Math.random() * otherArms.length)];
                p.road = nextArm.road;
                p.forward = nextArm.startsHere;
                p.segIdx = 0;
                const nextInter = arrivalInter;
                p.segDist = nextInter ? Math.min(nextInter.setback + 1.4, 14) : 2.0;
                // Choose whichever sidewalk side of nextArm is closest to current corner
                const sPos = getSidewalkSample(p.road, p.forward, 1, 0, p.segDist);
                const sNeg = getSidewalkSample(p.road, p.forward, -1, 0, p.segDist);
                p.side =
                  Math.hypot(p.x - sPos.x, p.z - sPos.z) <= Math.hypot(p.x - sNeg.x, p.z - sNeg.z)
                    ? 1
                    : -1;
                if (Math.random() < 0.16) p.pauseTimer = 0.8 + Math.random() * 1.4;
              } else {
                // Dead-end sidewalk: turn around and stroll back the other way
                p.forward = !p.forward;
                p.side = p.side === 1 ? -1 : 1;
                p.segIdx = 0;
                p.segDist = 2.0;
                p.pauseTimer = 0.6 + Math.random() * 1.2;
              }
            }
          }

          if (p.mode === 'sidewalk' && p.road) {
            const target = getSidewalkSample(p.road, p.forward, p.side, p.segIdx, p.segDist);
            const alpha = 1 - Math.exp(-7.5 * dt);
            if (Math.hypot(target.x - p.x, target.z - p.z) > 16) {
              p.x = target.x;
              p.z = target.z;
              p.rotY = target.rotY;
            } else {
              p.x = THREE.MathUtils.lerp(p.x, target.x, alpha);
              p.z = THREE.MathUtils.lerp(p.z, target.z, alpha);
              p.rotY = lerpAngle(p.rotY, target.rotY, alpha);
            }
          }
        }
      } else if (p.mode === 'crossing') {
        const span = Math.max(
          4,
          Math.hypot(p.crossEnd.x - p.crossStart.x, p.crossEnd.z - p.crossStart.z)
        );
        let canWalk = true;
        if (
          p.crossProg <= 0.06 &&
          (p.crossControlType === 'traffic_signal' || p.crossControlType === 'pedestrian_signal')
        ) {
          const sig = liveWorldRefs.signals.get(p.crossInterId);
          if (sig) {
            const walkSig = p.crossAxis === 'ns' ? sig.nsPedWalk : sig.ewPedWalk;
            canWalk = walkSig === 'walk';
          }
        }

        p.isMoving = canWalk;
        if (canWalk) {
          p.crossProg += ((p.speed * 1.1) / span) * dt;
        }

        const clamped = Math.min(1, p.crossProg);
        const tx = p.crossStart.x + (p.crossEnd.x - p.crossStart.x) * clamped;
        const tz = p.crossStart.z + (p.crossEnd.z - p.crossStart.z) * clamped;
        const heading = Math.atan2(
          -(p.crossEnd.x - p.crossStart.x),
          -(p.crossEnd.z - p.crossStart.z)
        );
        const alpha = 1 - Math.exp(-9.0 * dt);
        p.x = THREE.MathUtils.lerp(p.x, tx, alpha);
        p.z = THREE.MathUtils.lerp(p.z, tz, alpha);
        p.rotY = lerpAngle(p.rotY, heading, alpha);

        const isInCrosswalk = clamped > 0.12 && clamped < 0.88;
        if (isInCrosswalk) {
          activePeds.push({
            id: p.id,
            x: p.x,
            z: p.z,
            intersectionId: p.crossInterId,
            isInCrosswalk: true,
          });
        }

        if (p.crossProg >= 1) {
          // Finished crossing! Immediately resume wandering down the opposite sidewalk!
          p.mode = 'sidewalk';
          if (p.nextRoadAfterCross) {
            p.road = p.nextRoadAfterCross;
            p.forward = p.nextForwardAfterCross;
            p.segIdx = 0;
            const inter = spatial.interById.get(p.crossInterId);
            p.segDist = inter ? Math.min(inter.setback + 1.6, 14) : 2.5;
          }
          p.pauseTimer = 0.25;
        }
      }

      const grp = pedGroupRefs.current[idx];
      if (grp) {
        const h = getTerrainHeight(p.x, p.z, mode, slopeMult);
        const yOff = p.mode === 'crossing' ? 0.09 : 0.22;
        grp.position.set(p.x, h + yOff, p.z);
        grp.rotation.set(0, p.rotY, 0);
      }

      const swing = p.isMoving ? Math.sin(t * 7.2 + idx * 1.7) * 0.45 : 0;
      const legL = pedLegLRefs.current[idx];
      const legR = pedLegRRefs.current[idx];
      if (legL) legL.rotation.x = swing;
      if (legR) legR.rotation.x = -swing;
    }
    liveWorldRefs.activeCrosswalkPeds = activePeds;

    // ─── 2. PERSISTENT GRAPH-FOLLOWING CYCLISTS (NEVER VANISH!) ─────────────────────────
    const activeCycs: typeof liveWorldRefs.cyclists = [];
    const cycs = cycStateRef.current;

    for (let idx = 0; idx < cycs.length; idx++) {
      const c = cycs[idx];
      const distPlayer = Math.hypot(c.x - px, c.z - pz);

      if (!c.active || !c.road || distPlayer > 285) {
        const ok = spawnCyclistOnBikeway(
          c,
          px,
          pz,
          spatial,
          mapData,
          cycs,
          isStreamingCity,
          false
        );
        if (!ok) {
          const rb = cycRbRefs.current[idx];
          if (rb) rb.setNextKinematicTranslation({ x: px + 800, y: -40, z: pz + 800 });
          continue;
        }
      }

      const road = c.road!;
      const sample = getCyclistSample(road, c.forward, c.segIdx, c.segDist);
      let desiredSpd = c.baseSpeedMs;

      // Obey intersection signals & stop signs
      const arrivalInterId = c.forward ? road.endIntersectionId : road.startIntersectionId;
      if (arrivalInterId) {
        const inter = spatial.interById.get(arrivalInterId);
        if (inter) {
          const stopDist = inter.setback + 2.8;
          const gap = sample.remDist - stopDist;
          if (gap > -1.0 && gap < 10) {
            const axis: 'ew' | 'ns' = Math.abs(sample.tx) >= Math.abs(sample.tz) ? 'ew' : 'ns';
            if (
              inter.controlType === 'traffic_signal' ||
              inter.controlType === 'pedestrian_signal'
            ) {
              const sig = liveWorldRefs.signals.get(inter.id);
              const aspect = sig ? (axis === 'ew' ? sig.ewAspect : sig.nsAspect) : 'green';
              if (aspect === 'red' || aspect === 'amber') {
                desiredSpd = gap <= 1.0 ? 0 : Math.min(desiredSpd, Math.max(0, gap * 0.7));
              }
            } else if (
              inter.controlType === 'all_way_stop' ||
              (inter.controlType === 'two_way_stop' && inter.stopAxis === axis)
            ) {
              if (c.lastStopId !== inter.id) {
                if (gap <= 1.2) {
                  desiredSpd = 0;
                  c.stopWaitTimer += dt;
                  if (c.stopWaitTimer >= 1.0) {
                    c.lastStopId = inter.id;
                    c.stopWaitTimer = 0;
                  }
                } else {
                  desiredSpd = Math.min(desiredSpd, Math.max(0, gap * 0.7));
                }
              }
            }
          }
        }
      }

      // Yield / stop immediately if player car is right ahead or colliding with cyclist
      {
        const cfx = -Math.sin(c.rotY);
        const cfz = -Math.cos(c.rotY);
        const crx = -cfz;
        const crz = cfx;
        const dx = px - c.x;
        const dz = pz - c.z;
        const fwd = dx * cfx + dz * cfz;
        const lat = Math.abs(dx * crx + dz * crz);
        if ((fwd > 0 && fwd < 9 && lat < 1.8) || Math.hypot(dx, dz) < 3.0) {
          desiredSpd = 0;
        }
      }

      const rate = desiredSpd < c.speedMs ? 8.5 : 3.5;
      c.speedMs = THREE.MathUtils.lerp(c.speedMs, desiredSpd, Math.min(1, dt * rate));
      if (c.speedMs < 0.04 && desiredSpd === 0) c.speedMs = 0;

      // Advance along road polyline and seamlessly transition onto connected bikeways at junctions!
      let move = c.speedMs * dt;
      while (move > 0 && c.road) {
        const segCount = c.road.points.length - 1;
        const pA = getPt(c.road, c.forward, c.segIdx);
        const pB = getPt(c.road, c.forward, c.segIdx + 1);
        const segLen = Math.hypot(pB.x - pA.x, pB.z - pA.z) || 0.001;
        const rem = segLen - c.segDist;
        if (move < rem) {
          c.segDist += move;
          move = 0;
        } else {
          move -= rem;
          c.segIdx += 1;
          c.segDist = 0;
          if (c.segIdx >= segCount) {
            const endId = c.forward ? c.road.endIntersectionId : c.road.startIntersectionId;
            const arms = endId ? spatial.getConnectedArms(endId) : [];
            const validArms = arms.filter((a) => {
              if (a.road.bridge || a.road.id === c.road!.id) return false;
              if (a.road.oneway && !a.startsHere) return false;
              const dot = sample.tx * a.outTx + sample.tz * a.outTz;
              return dot > -0.45;
            });

            if (validArms.length > 0) {
              // Strongly prefer staying on Vancouver's bikeway network & continuing straight
              let best = validArms[0];
              let bestScore = -Infinity;
              for (let k = 0; k < validArms.length; k++) {
                const a = validArms[k];
                const dot = sample.tx * a.outTx + sample.tz * a.outTz;
                const bikeBonus =
                  a.road.cycleway === 'protected' || a.road.cycleway === 'lane'
                    ? 4.0
                    : a.road.cycleway === 'shared'
                      ? 2.2
                      : 0.6;
                const score = (dot + 1.2) * bikeBonus + Math.random() * 0.45;
                if (score > bestScore) {
                  bestScore = score;
                  best = a;
                }
              }
              c.road = best.road;
              c.forward = best.startsHere;
              c.segIdx = 0;
              c.segDist = 0;
              c.lastStopId = null;
              c.stopWaitTimer = 0;
            } else if (!c.road.oneway && distPlayer < 120) {
              c.forward = !c.forward;
              c.segIdx = 0;
              c.segDist = 0;
              c.lastStopId = null;
              move = 0;
            } else {
              c.active = false;
              move = 0;
            }
          }
        }
      }

      if (!c.active || !c.road) continue;

      const nextSample = getCyclistSample(c.road, c.forward, c.segIdx, c.segDist);
      const alpha = 1 - Math.exp(-9.5 * dt);
      if (Math.hypot(nextSample.x - c.x, nextSample.z - c.z) > 18) {
        c.x = nextSample.x;
        c.z = nextSample.z;
        c.rotY = nextSample.rotY;
      } else {
        c.x = THREE.MathUtils.lerp(c.x, nextSample.x, alpha);
        c.z = THREE.MathUtils.lerp(c.z, nextSample.z, alpha);
        c.rotY = lerpAngle(c.rotY, nextSample.rotY, alpha);
      }

      const rb = cycRbRefs.current[idx];
      if (rb) {
        const h = getTerrainHeight(c.x, c.z, mode, slopeMult);
        rb.setNextKinematicTranslation({ x: c.x, y: h + 0.09, z: c.z });
        tmpEuler.set(0, c.rotY, 0, 'YXZ');
        tmpQuat.setFromEuler(tmpEuler);
        rb.setNextKinematicRotation({
          x: tmpQuat.x,
          y: tmpQuat.y,
          z: tmpQuat.z,
          w: tmpQuat.w,
        });
      }
      activeCycs.push({ id: c.id, x: c.x, z: c.z, rotY: c.rotY });
    }
    liveWorldRefs.cyclists = activeCycs;
  });

  return (
    <group name="vancouver-pedestrians-cyclists">
      {pedSlots.map((p, idx) => (
        <group
          key={p.id}
          ref={(el) => {
            pedGroupRefs.current[idx] = el;
          }}
          position={[0, -40, 0]}
        >
          <mesh position={[0, 1.58, 0]} castShadow>
            <sphereGeometry args={[0.14, 10, 10]} />
            <meshStandardMaterial color="#f5cfa8" roughness={0.7} />
          </mesh>
          <mesh position={[0, 1.12, 0]} castShadow>
            <boxGeometry args={[0.38, 0.62, 0.22]} />
            <meshStandardMaterial color={p.jacketColor} roughness={0.65} />
          </mesh>
          <mesh
            ref={(el) => {
              pedLegLRefs.current[idx] = el;
            }}
            position={[-0.1, 0.42, 0]}
            castShadow
          >
            <boxGeometry args={[0.13, 0.78, 0.14]} />
            <meshStandardMaterial color={p.pantsColor} roughness={0.85} />
          </mesh>
          <mesh
            ref={(el) => {
              pedLegRRefs.current[idx] = el;
            }}
            position={[0.1, 0.42, 0]}
            castShadow
          >
            <boxGeometry args={[0.13, 0.78, 0.14]} />
            <meshStandardMaterial color={p.pantsColor} roughness={0.85} />
          </mesh>
        </group>
      ))}

      {cycSlots.map((c, idx) => (
        <RigidBody
          key={c.id}
          ref={(el) => {
            cycRbRefs.current[idx] = el;
          }}
          type="kinematicPosition"
          position={[0, -40, 0]}
          onCollisionEnter={() => registerCollision('單車騎士 (Cyclist)')}
        >
          <CuboidCollider args={[0.38, 0.82, 0.92]} position={[0, 0.85, 0]} />
          <mesh position={[0, 0.36, 0.55]} rotation={[0, Math.PI / 2, 0]} castShadow>
            <torusGeometry args={[0.34, 0.04, 8, 18]} />
            <meshStandardMaterial color="#18181b" roughness={0.8} />
          </mesh>
          <mesh position={[0, 0.36, -0.55]} rotation={[0, Math.PI / 2, 0]} castShadow>
            <torusGeometry args={[0.34, 0.04, 8, 18]} />
            <meshStandardMaterial color="#18181b" roughness={0.8} />
          </mesh>
          <mesh position={[0, 0.56, 0]} castShadow>
            <boxGeometry args={[0.08, 0.08, 1.15]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.6} roughness={0.3} />
          </mesh>
          <mesh position={[0, 0.88, -0.45]}>
            <boxGeometry args={[0.52, 0.05, 0.05]} />
            <meshStandardMaterial color="#334155" />
          </mesh>
          <mesh position={[0, 1.16, 0.05]} rotation={[0.3, 0, 0]} castShadow>
            <boxGeometry args={[0.36, 0.54, 0.22]} />
            <meshStandardMaterial color={c.jerseyColor} roughness={0.5} />
          </mesh>
          <mesh position={[0, 1.56, -0.05]} castShadow>
            <sphereGeometry args={[0.15, 10, 10]} />
            <meshStandardMaterial color="#facc15" roughness={0.35} />
          </mesh>
          <mesh position={[0, 0.86, -0.54]}>
            <sphereGeometry args={[0.05, 8, 8]} />
            <meshStandardMaterial color="#ffffff" emissive="#fef08a" emissiveIntensity={2.0} />
          </mesh>
        </RigidBody>
      ))}
    </group>
  );
};
