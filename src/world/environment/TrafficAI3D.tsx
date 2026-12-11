import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import { RoadMapData, RoadSegment, Vec2 } from '../../types/map';
import { liveWorldRefs, useGameStore } from '../../store/useGameStore';
import { getTerrainSlope } from '../utils/terrain';
import { getMapSpatialIndex, MapSpatialIndex } from '../utils/spatialIndex';
import { getRoadWidth } from '../road/roadGeometry';

const StaticCarMesh: React.FC<{ color: string }> = ({ color }) => (
  <group>
    <mesh position={[0, -0.08, 0]} castShadow receiveShadow>
      <boxGeometry args={[1.82, 0.62, 4.3]} />
      <meshStandardMaterial color={color} metalness={0.45} roughness={0.35} />
    </mesh>
    <mesh position={[0, 0.44, 0.15]} castShadow>
      <boxGeometry args={[1.54, 0.52, 2.25]} />
      <meshStandardMaterial color="#1e293b" metalness={0.55} roughness={0.2} />
    </mesh>
  </group>
);

interface TrafficAI3DProps {
  mapData: RoadMapData;
}

interface AICarAgent {
  id: string;
  color: string;
  active: boolean;
  road: RoadSegment | null;
  /** true = points[0]->points[n-1]; false = points[n-1]->points[0] (NEVER false on one-way roads) */
  forward: boolean;
  laneIdx: number;
  segIdx: number;
  segDist: number;
  x: number;
  z: number;
  rotY: number;
  speedMs: number;
  stopWaitTimer: number;
  lastStopId: string | null;
  stuckTimer: number;
}

const AI_COLORS = [
  '#2563eb',
  '#dc2626',
  '#475569',
  '#0f766e',
  '#d97706',
  '#cbd5e1',
  '#334155',
  '#1d4ed8',
  '#7c3aed',
  '#b91c1c',
  '#0284c7',
  '#059669',
];

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

/**
 * Caches exact CatmullRomCurve3 dense points for curved roads (3+ vertices) matching `RoadNetwork3D`
 * so AI vehicles follow curved avenues (Pacific Blvd, Cornwall, Kingsway) dead-center in their lane!
 */
const denseRoadPtsCache = new WeakMap<RoadSegment, Vec2[]>();

function getDenseRoadPoints(road: RoadSegment): Vec2[] {
  if (road.points.length < 3) return road.points;
  let cached = denseRoadPtsCache.get(road);
  if (!cached) {
    const curve = new THREE.CatmullRomCurve3(
      road.points.map((p) => new THREE.Vector3(p.x, 0, p.z)),
      false,
      'centripetal',
      0.5
    );
    const totalLen = curve.getLength();
    const steps = Math.max(10, Math.min(40, Math.ceil(totalLen / 3.5)));
    cached = [];
    for (let i = 0; i <= steps; i++) {
      const v = curve.getPoint(i / steps);
      cached.push({ x: v.x, z: v.z });
    }
    denseRoadPtsCache.set(road, cached);
  }
  return cached;
}

function getPointAlongTravel(road: RoadSegment, forward: boolean, index: number): Vec2 {
  const pts = getDenseRoadPoints(road);
  return forward ? pts[index] : pts[pts.length - 1 - index];
}

function getRoadSegCount(road: RoadSegment): number {
  return Math.max(1, getDenseRoadPoints(road).length - 1);
}

function getDirectionalLaneCount(road: RoadSegment, forward: boolean): number {
  if (road.oneway) return Math.max(1, road.lanes);
  return forward
    ? Math.max(1, road.lanesForward || Math.ceil(road.lanes / 2))
    : Math.max(1, road.lanesBackward || Math.max(1, Math.floor(road.lanes / 2)));
}

/**
 * Computes exact lateral offset along RIGHT-HAND normal (-tz, tx) of the car's travel direction
 * so AI vehicles always sit cleanly centered inside their legal BC right-hand travel lane,
 * including real Vancouver 6-lane (3+3), asymmetric (3+2, 2+1), and multi-lane one-way roads!
 */
function computeLaneOffset(road: RoadSegment, forward: boolean, laneIdx: number): number {
  const totalW = getRoadWidth(road);
  const halfW = totalW / 2;
  const hasBike = road.cycleway === 'lane' || road.cycleway === 'protected';
  const totalLanes = Math.max(1, road.lanes);

  if (road.oneway) {
    const bikeSideW = hasBike ? 1.5 : 0;
    const driveW = Math.max(3.2, totalW - bikeSideW);
    const clampedIdx = Math.max(0, Math.min(totalLanes - 1, laneIdx));
    const laneW = driveW / totalLanes;
    return -halfW + (clampedIdx + 0.5) * laneW;
  }

  const bikeSideW = hasBike ? 1.3 : 0;
  const driveW = Math.max(5.2, totalW - bikeSideW * 2);
  const laneW = driveW / totalLanes;
  const lanesBack = Math.max(1, road.lanesBackward || Math.floor(totalLanes / 2));
  const lanesFwd = Math.max(1, road.lanesForward || Math.max(1, totalLanes - lanesBack));
  // Double-yellow divider X coordinate along the road's canonical right normal
  const yellowX = -halfW + bikeSideW + lanesBack * laneW;

  if (forward) {
    const clampedIdx = Math.max(0, Math.min(lanesFwd - 1, laneIdx));
    return yellowX + (clampedIdx + 0.5) * laneW;
  } else {
    const clampedIdx = Math.max(0, Math.min(lanesBack - 1, laneIdx));
    // Travel right normal is opposite to canonical road right normal
    return (clampedIdx + 0.5) * laneW - yellowX;
  }
}

function getRoadSegInfo(
  road: RoadSegment,
  forward: boolean,
  segIdx: number,
  segDist: number,
  laneIdx: number
) {
  const a = getPointAlongTravel(road, forward, segIdx);
  const b = getPointAlongTravel(road, forward, segIdx + 1);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const segLen = Math.hypot(dx, dz) || 0.001;
  const tx = dx / segLen;
  const tz = dz / segLen;
  const nx = -tz; // Right-hand normal in Three.js XZ plane
  const nz = tx;
  const t = Math.max(0, Math.min(1, segDist / segLen));
  const laneOff = computeLaneOffset(road, forward, laneIdx);

  // Remaining distance from current position to the end of this road polyline
  let remDist = Math.max(0, segLen - segDist);
  const segCount = getRoadSegCount(road);
  for (let s = segIdx + 1; s < segCount; s++) {
    const p0 = getPointAlongTravel(road, forward, s);
    const p1 = getPointAlongTravel(road, forward, s + 1);
    remDist += Math.hypot(p1.x - p0.x, p1.z - p0.z);
  }

  return {
    x: a.x + dx * t + nx * laneOff,
    z: a.z + dz * t + nz * laneOff,
    tx,
    tz,
    nx,
    nz,
    segLen,
    remDist,
    rotY: Math.atan2(-tx, -tz),
  };
}

function roadClassWeight(road: RoadSegment): number {
  switch (road.highway) {
    case 'primary':
      return 4.0;
    case 'secondary':
      return 3.2;
    case 'oneway':
      return 3.0;
    case 'tertiary':
      return 2.2;
    default:
      return 0.7;
  }
}

/**
 * Picks a valid spawn road in [minDist, maxDist] around the player so cars NEVER pop in
 * right in front of the user, obey one-way streets, and stay off elevated bridges.
 */
function spawnAgentNearPlayer(
  agent: AICarAgent,
  px: number,
  pz: number,
  spatial: MapSpatialIndex,
  mapData: RoadMapData,
  others: AICarAgent[],
  isStreamingCity: boolean,
  initialScatter: boolean
): boolean {
  const minDist = initialScatter
    ? isStreamingCity
      ? 24
      : 18
    : isStreamingCity
      ? 105
      : 40;
  const maxDist = isStreamingCity ? 230 : 210;

  let pool = isStreamingCity
    ? spatial.queryRoadsInRadius(px, pz, maxDist + 30)
    : mapData.roads;
  if (pool.length === 0) pool = mapData.roads;

  // Prefer non-bridge, reasonably long streets with arterial priority
  const candidates: Array<{ road: RoadSegment; weight: number }> = [];
  for (let i = 0; i < pool.length; i++) {
    const r = pool[i];
    if (r.bridge || r.points.length < 2) continue;
    const mid = r.points[Math.floor(r.points.length / 2)];
    const d = Math.hypot(mid.x - px, mid.z - pz);
    if (d < minDist || d > maxDist) continue;
    const len = Math.hypot(
      r.points[r.points.length - 1].x - r.points[0].x,
      r.points[r.points.length - 1].z - r.points[0].z
    );
    if (len < 16) continue;
    candidates.push({ road: r, weight: roadClassWeight(r) });
  }

  // Fallback for very small maps (like road tester)
  if (candidates.length === 0) {
    for (let i = 0; i < pool.length; i++) {
      const r = pool[i];
      if (r.bridge || r.points.length < 2) continue;
      candidates.push({ road: r, weight: roadClassWeight(r) });
    }
  }
  if (candidates.length === 0) return false;

  for (let attempt = 0; attempt < 22; attempt++) {
    // Weighted random pick
    let totalW = 0;
    for (let i = 0; i < candidates.length; i++) totalW += candidates[i].weight;
    let pick = Math.random() * totalW;
    let chosen = candidates[0].road;
    for (let i = 0; i < candidates.length; i++) {
      pick -= candidates[i].weight;
      if (pick <= 0) {
        chosen = candidates[i].road;
        break;
      }
    }

    // STRICT ONE-WAY COMPLIANCE: one-way roads MUST ALWAYS travel forward!
    const forward = chosen.oneway ? true : Math.random() < 0.5;
    const dirLanes = getDirectionalLaneCount(chosen, forward);
    const laneIdx = Math.floor(Math.random() * dirLanes);
    const segCount = getRoadSegCount(chosen);
    const segIdx = Math.floor(Math.random() * segCount);
    const a = getPointAlongTravel(chosen, forward, segIdx);
    const b = getPointAlongTravel(chosen, forward, segIdx + 1);
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 6) continue;

    const segDist = segLen * (0.2 + Math.random() * 0.55);
    const info = getRoadSegInfo(chosen, forward, segIdx, segDist, laneIdx);

    // Ensure safe clearance from player & other AI cars
    if (Math.hypot(info.x - px, info.z - pz) < (initialScatter ? 20 : minDist * 0.8)) continue;
    let tooClose = false;
    for (let j = 0; j < others.length; j++) {
      const o = others[j];
      if (!o.active || o.id === agent.id) continue;
      if (Math.hypot(o.x - info.x, o.z - info.z) < 12.5) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    agent.active = true;
    agent.road = chosen;
    agent.forward = forward;
    agent.laneIdx = laneIdx;
    agent.segIdx = segIdx;
    agent.segDist = segDist;
    agent.x = info.x;
    agent.z = info.z;
    agent.rotY = info.rotY;
    agent.speedMs = Math.min(chosen.speedLimitKmh / 3.6, 11.5) * 0.65;
    agent.stopWaitTimer = 0;
    agent.lastStopId = null;
    agent.stuckTimer = 0;
    return true;
  }

  return false;
}

/**
 * Transitions an AI car seamlessly through an intersection onto a legal connected road arm!
 * Enforces one-way rules (never enters a one-way road backwards) and avoids bridges & U-turns.
 */
function pickNextConnectedRoad(
  agent: AICarAgent,
  inTx: number,
  inTz: number,
  spatial: MapSpatialIndex
): { road: RoadSegment; forward: boolean } | null {
  if (!agent.road) return null;
  const arrivalInterId = agent.forward
    ? agent.road.endIntersectionId
    : agent.road.startIntersectionId;
  if (!arrivalInterId) return null;

  const arms = spatial.getConnectedArms(arrivalInterId);
  if (arms.length === 0) return null;

  const valid: Array<{ road: RoadSegment; forward: boolean; score: number }> = [];
  for (let i = 0; i < arms.length; i++) {
    const arm = arms[i];
    if (arm.road.bridge) continue;
    if (arm.road.id === agent.road.id) continue;
    // STRICT ONE-WAY COMPLIANCE: can only enter a one-way arm if the road STARTS at this intersection!
    if (arm.road.oneway && !arm.startsHere) continue;

    const dot = inTx * arm.outTx + inTz * arm.outTz;
    if (dot < -0.42) continue; // Avoid sharp U-turns

    // Straight continuation gets strongest natural flow weight; clean turns get realistic weight
    const straightBonus = dot > 0.72 ? 4.5 : dot > 0.2 ? 1.8 : 1.0;
    const sameNameBonus = arm.road.name === agent.road.name ? 2.4 : 1.0;
    const score = straightBonus * sameNameBonus * roadClassWeight(arm.road);
    valid.push({ road: arm.road, forward: arm.startsHere, score });
  }

  if (valid.length === 0) return null;

  // Weighted selection so most cars continue straight while some make realistic turns
  let totalScore = 0;
  for (let i = 0; i < valid.length; i++) totalScore += valid[i].score;
  let r = Math.random() * totalScore;
  for (let i = 0; i < valid.length; i++) {
    r -= valid[i].score;
    if (r <= 0) {
      return { road: valid[i].road, forward: valid[i].forward };
    }
  }
  return { road: valid[0].road, forward: valid[0].forward };
}

export const TrafficAI3D: React.FC<TrafficAI3DProps> = ({ mapData }) => {
  const enableHills = useGameStore((s) => s.settings.enableHills);
  const slopeIntensity = useGameStore((s) => s.settings.slopeIntensity);
  const targetCount = useGameStore((s) => s.trafficFlow.targetVehicleCount);
  const aiMaxSpeedKmh = useGameStore((s) => s.trafficFlow.aiMaxSpeedKmh);
  const registerCollision = useGameStore((s) => s.registerCollision);

  const slopeMult = enableHills ? slopeIntensity : 0;
  const isStreamingCity = mapData.roads.length > 260;
  const spatial = useMemo(() => getMapSpatialIndex(mapData), [mapData]);

  const poolSize = useMemo(() => {
    if (mapData.roads.length === 0) return 0;
    return Math.min(48, Math.max(10, targetCount));
  }, [mapData.roads.length, targetCount]);

  // Persistent vehicle slot metadata — NEVER re-created when the player drives across chunks!
  const carSlots = useMemo(
    () =>
      Array.from({ length: poolSize }, (_, i) => ({
        id: `ai_car_${i}`,
        color: AI_COLORS[i % AI_COLORS.length],
      })),
    [poolSize]
  );

  const rbRefs = useRef<Array<RapierRigidBody | null>>([]);
  const agentsRef = useRef<AICarAgent[]>([]);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);

  // Initialize / resize persistent agent pool ONLY when mapData or targetCount changes
  useEffect(() => {
    const px = liveWorldRefs.playerPos.x || mapData.spawn.x;
    const pz = liveWorldRefs.playerPos.z || mapData.spawn.z;

    const list: AICarAgent[] = carSlots.map((slot) => ({
      id: slot.id,
      color: slot.color,
      active: false,
      road: null,
      forward: true,
      laneIdx: 0,
      segIdx: 0,
      segDist: 0,
      x: px + 500,
      z: pz + 500,
      rotY: 0,
      speedMs: 0,
      stopWaitTimer: 0,
      lastStopId: null,
      stuckTimer: 0,
    }));

    for (let i = 0; i < list.length; i++) {
      spawnAgentNearPlayer(list[i], px, pz, spatial, mapData, list, isStreamingCity, true);
    }
    agentsRef.current = list;
  }, [carSlots, mapData, spatial, isStreamingCity]);

  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;
    const agents = agentsRef.current;

    if (agents.length === 0) {
      liveWorldRefs.aiCars = [];
      return;
    }

    const flowCapMs = Math.max(4.5, aiMaxSpeedKmh / 3.6);
    const recycleDist = isStreamingCity ? 275 : 300;
    const published: Array<{ id: string; x: number; z: number; rotY: number; speedMs: number }> = [];

    for (let i = 0; i < agents.length; i++) {
      const car = agents[i];

      // Only recycle off-screen vehicles (> 335m away) or inactive slots — NEVER vanish near player!
      const distPlayer = Math.hypot(car.x - px, car.z - pz);
      if (!car.active || !car.road || distPlayer > recycleDist) {
        const ok = spawnAgentNearPlayer(
          car,
          px,
          pz,
          spatial,
          mapData,
          agents,
          isStreamingCity,
          false
        );
        if (!ok) {
          const rb = rbRefs.current[i];
          if (rb) rb.setNextKinematicTranslation({ x: px + 800, y: -40, z: pz + 800 });
          continue;
        }
      }

      const road = car.road!;
      const info = getRoadSegInfo(road, car.forward, car.segIdx, car.segDist, car.laneIdx);
      const fx = -Math.sin(car.rotY);
      const fz = -Math.cos(car.rotY);
      const rx = -fz;
      const rz = fx;

      let desiredSpeed = Math.min(road.speedLimitKmh / 3.6, flowCapMs);

      // 1. Obey upcoming intersection Traffic Lights & Stop Signs
      const arrivalInterId = car.forward ? road.endIntersectionId : road.startIntersectionId;
      if (arrivalInterId) {
        const inter = spatial.interById.get(arrivalInterId);
        if (inter) {
          const stopLineDist = inter.setback + 3.4;
          const gap = info.remDist - stopLineDist;
          if (gap > -1.2 && gap < 16) {
            const axis: 'ew' | 'ns' = Math.abs(info.tx) >= Math.abs(info.tz) ? 'ew' : 'ns';
            if (
              inter.controlType === 'traffic_signal' ||
              inter.controlType === 'pedestrian_signal'
            ) {
              const sig = liveWorldRefs.signals.get(inter.id);
              const aspect = sig ? (axis === 'ew' ? sig.ewAspect : sig.nsAspect) : 'green';
              if (aspect === 'red' || aspect === 'amber') {
                if (gap <= 1.2) desiredSpeed = 0;
                else desiredSpeed = Math.min(desiredSpeed, Math.max(0, gap * 0.92));
              }
            } else if (
              inter.controlType === 'all_way_stop' ||
              (inter.controlType === 'two_way_stop' && inter.stopAxis === axis)
            ) {
              if (car.lastStopId !== inter.id) {
                if (gap <= 1.5) {
                  desiredSpeed = 0;
                  car.stopWaitTimer += dt;
                  if (car.stopWaitTimer >= 1.3) {
                    car.lastStopId = inter.id;
                    car.stopWaitTimer = 0;
                  }
                } else {
                  desiredSpeed = Math.min(desiredSpeed, Math.max(0, gap * 0.85));
                }
              }
            }
          }
        }
      }

      // 2. Yield to active pedestrians in crosswalks
      for (let p = 0; p < liveWorldRefs.activeCrosswalkPeds.length; p++) {
        const ped = liveWorldRefs.activeCrosswalkPeds[p];
        if (!ped.isInCrosswalk) continue;
        const dx = ped.x - car.x;
        const dz = ped.z - car.z;
        const fwd = dx * fx + dz * fz;
        const lat = Math.abs(dx * rx + dz * rz);
        if (fwd > 0 && fwd < 10.5 && lat < 2.9) {
          desiredSpeed = 0;
          break;
        }
      }

      // 3. Keep safe gap behind Active Player (car or on-foot) AND Parked Player Vehicle
      {
        const targets = [
          { x: px, z: pz },
          { x: liveWorldRefs.vehiclePos.x, z: liveWorldRefs.vehiclePos.z },
        ];
        for (let tIdx = 0; tIdx < targets.length; tIdx++) {
          const dx = targets[tIdx].x - car.x;
          const dz = targets[tIdx].z - car.z;
          const fwd = dx * fx + dz * fz;
          const lat = Math.abs(dx * rx + dz * rz);
          if (fwd > 0 && fwd < 14.5 && lat < 2.35) {
            if (fwd < 6.8) desiredSpeed = 0;
            else desiredSpeed = Math.min(desiredSpeed, (fwd - 6.0) * 1.35);
          }
        }
      }

      // 4. Keep safe gap behind other AI Cars (same lane OR crossing traffic in junction)
      for (let j = 0; j < agents.length; j++) {
        if (i === j || !agents[j].active) continue;
        const other = agents[j];
        const dx = other.x - car.x;
        const dz = other.z - car.z;
        const distSq = dx * dx + dz * dz;
        if (distSq > 225) continue;

        const fwd = dx * fx + dz * fz;
        const lat = Math.abs(dx * rx + dz * rz);
        if (fwd <= 0) continue;

        const ofx = -Math.sin(other.rotY);
        const ofz = -Math.cos(other.rotY);
        const alignDot = fx * ofx + fz * ofz;

        if (alignDot > 0.55 && fwd < 14.5 && lat < 2.2) {
          if (fwd < 7.2) desiredSpeed = 0;
          else desiredSpeed = Math.min(desiredSpeed, (fwd - 6.4) * 1.4);
        } else if (Math.abs(alignDot) < 0.45 && fwd < 9.5 && lat < 3.0 && other.speedMs > 1.2) {
          desiredSpeed = Math.min(desiredSpeed, 0.5);
        }
      }

      // Smooth braking / acceleration
      const accelRate = desiredSpeed < car.speedMs ? 9.0 : 3.8;
      car.speedMs = THREE.MathUtils.lerp(car.speedMs, desiredSpeed, Math.min(1, dt * accelRate));
      if (car.speedMs < 0.04 && desiredSpeed === 0) car.speedMs = 0;

      // Advance smoothly along dense curved polyline segments
      let moveDist = car.speedMs * dt;
      while (moveDist > 0 && car.road) {
        const curSegCount = getRoadSegCount(car.road);
        const pA = getPointAlongTravel(car.road, car.forward, car.segIdx);
        const pB = getPointAlongTravel(car.road, car.forward, car.segIdx + 1);
        const curSegLen = Math.hypot(pB.x - pA.x, pB.z - pA.z) || 0.001;
        const remainOnSeg = curSegLen - car.segDist;

        if (moveDist < remainOnSeg) {
          car.segDist += moveDist;
          moveDist = 0;
        } else {
          moveDist -= remainOnSeg;
          car.segIdx += 1;
          car.segDist = 0;

          if (car.segIdx >= curSegCount) {
            // Reached end of road! Follow real Vancouver road graph seamlessly onto next arm!
            const next = pickNextConnectedRoad(car, info.tx, info.tz, spatial);
            if (next) {
              car.road = next.road;
              car.forward = next.forward;
              car.segIdx = 0;
              car.segDist = 0;
              car.lastStopId = null;
              car.stopWaitTimer = 0;
              const maxLanes = getDirectionalLaneCount(next.road, next.forward);
              car.laneIdx = Math.min(car.laneIdx, maxLanes - 1);
            } else if (!car.road.oneway && distPlayer < 130) {
              // Cul-de-sac near player on a two-way street: smoothly reverse back down the opposite lane instead of vanishing!
              car.forward = !car.forward;
              car.segIdx = 0;
              car.segDist = 0;
              car.lastStopId = null;
              moveDist = 0;
            } else {
              // Edge of city boundary far away -> cleanly recycle out of view
              car.active = false;
              moveDist = 0;
            }
          }
        }
      }

      if (!car.active || !car.road) continue;

      const nextInfo = getRoadSegInfo(car.road, car.forward, car.segIdx, car.segDist, car.laneIdx);

      // Tightly track exact lane center along curves & smoothly arc across intersections!
      const posAlpha = 1 - Math.exp(-15.5 * dt);
      const rotAlpha = 1 - Math.exp(-12.5 * dt);
      const jumpDist = Math.hypot(nextInfo.x - car.x, nextInfo.z - car.z);
      if (jumpDist > 22) {
        car.x = nextInfo.x;
        car.z = nextInfo.z;
        car.rotY = nextInfo.rotY;
      } else {
        car.x = THREE.MathUtils.lerp(car.x, nextInfo.x, posAlpha);
        car.z = THREE.MathUtils.lerp(car.z, nextInfo.z, posAlpha);
        car.rotY = lerpAngle(car.rotY, nextInfo.rotY, rotAlpha);
      }

      const slope = getTerrainSlope(car.x, car.z, slopeMult);
      const cfx = -Math.sin(car.rotY);
      const cfz = -Math.cos(car.rotY);
      const pitchX = Math.atan(cfx * slope.dhdx + cfz * slope.dhdz);

      const rb = rbRefs.current[i];
      if (rb) {
        rb.setNextKinematicTranslation({ x: car.x, y: slope.height + 0.65, z: car.z });
        tmpEuler.set(pitchX, car.rotY, 0, 'YXZ');
        tmpQuat.setFromEuler(tmpEuler);
        rb.setNextKinematicRotation({
          x: tmpQuat.x,
          y: tmpQuat.y,
          z: tmpQuat.z,
          w: tmpQuat.w,
        });
      }

      published.push({ id: car.id, x: car.x, z: car.z, rotY: car.rotY, speedMs: car.speedMs });
    }

    liveWorldRefs.aiCars = published;
  });

  return (
    <group name="tomtom-ai-traffic">
      {carSlots.map((slot, idx) => (
        <RigidBody
          key={slot.id}
          ref={(el) => {
            rbRefs.current[idx] = el;
          }}
          type="kinematicPosition"
          position={[0, -40, 0]}
          onCollisionEnter={() => registerCollision('路上 AI 車輛')}
        >
          <CuboidCollider args={[0.92, 0.62, 2.15]} />
          <StaticCarMesh color={slot.color} />
        </RigidBody>
      ))}
    </group>
  );
};
