import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import { RoadMapData, Vec2 } from '../../types/map';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { StaticCarMesh } from './RoadNetwork3D';
import { getTerrainSlope } from '../../utils/terrain';
import { getMapSpatialIndex } from '../../utils/spatialIndex';

interface TrafficAI3DProps {
  mapData: RoadMapData;
}

interface AILoopTrack {
  id: string;
  axis: 'ew' | 'ns';
  dir: 1 | -1;
  fixedCoord: number;
  minRange: number;
  maxRange: number;
  speedLimitMs: number;
}

interface AICarState {
  id: string;
  trackIdx: number;
  posOnTrack: number;
  speedMs: number;
  color: string;
  stopWaitTimer: number;
  lastStopId: string | null;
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
];

export const TrafficAI3D: React.FC<TrafficAI3DProps> = ({ mapData }) => {
  const mode = useSimStore((s) => s.mode);
  const enableHills = useSimStore((s) => s.settings.enableHills);
  const slopeIntensity = useSimStore((s) => s.settings.slopeIntensity);
  const targetCount = useSimStore((s) => s.trafficFlow.targetVehicleCount);
  const aiMaxSpeedKmh = useSimStore((s) => s.trafficFlow.aiMaxSpeedKmh);
  const registerCollision = useSimStore((s) => s.registerCollision);

  const slopeMult = enableHills ? slopeIntensity : 0;
  const isStreamingCity = mapData.roads.length > 260;

  const spatial = useMemo(() => getMapSpatialIndex(mapData), [mapData]);
  const [chunkCenter, setChunkCenter] = useState<Vec2>(() => ({
    x: mapData.spawn.x,
    z: mapData.spawn.z,
  }));
  const chunkRef = useRef<Vec2>({ x: mapData.spawn.x, z: mapData.spawn.z });

  useEffect(() => {
    const start = {
      x: liveWorldRefs.playerPos.x || mapData.spawn.x,
      z: liveWorldRefs.playerPos.z || mapData.spawn.z,
    };
    chunkRef.current = start;
    setChunkCenter(start);
  }, [mapData]);

  const rbRefs = useRef<Array<RapierRigidBody | null>>([]);
  const carsRef = useRef<AICarState[]>([]);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);

  // Derive local AI arterial corridors strictly inside player's current Vancouver neighborhood!
  const tracks = useMemo<AILoopTrack[]>(() => {
    if (mapData.id === 'vancouver-kitsilano-icbc') {
      return [
        { id: 'bway_eb_1', axis: 'ew', dir: 1, fixedCoord: 1.75, minRange: -96, maxRange: 96, speedLimitMs: 13.8 },
        { id: 'bway_eb_2', axis: 'ew', dir: 1, fixedCoord: 5.25, minRange: -96, maxRange: 96, speedLimitMs: 12.8 },
        { id: 'bway_wb_1', axis: 'ew', dir: -1, fixedCoord: -1.75, minRange: -96, maxRange: 96, speedLimitMs: 13.8 },
        { id: 'bway_wb_2', axis: 'ew', dir: -1, fixedCoord: -5.25, minRange: -96, maxRange: 96, speedLimitMs: 12.8 },
        { id: 'mac_sb_1', axis: 'ns', dir: 1, fixedCoord: -1.75, minRange: -86, maxRange: 152, speedLimitMs: 13.5 },
        { id: 'mac_sb_2', axis: 'ns', dir: 1, fixedCoord: -5.25, minRange: -86, maxRange: 152, speedLimitMs: 12.5 },
        { id: 'mac_nb_1', axis: 'ns', dir: -1, fixedCoord: 1.75, minRange: -86, maxRange: 152, speedLimitMs: 13.5 },
        { id: 'mac_nb_2', axis: 'ns', dir: -1, fixedCoord: 5.25, minRange: -86, maxRange: 152, speedLimitMs: 12.5 },
        { id: '8th_eb', axis: 'ew', dir: 1, fixedCoord: -80 + 1.75, minRange: -92, maxRange: 92, speedLimitMs: 12.5 },
        { id: '10th_eb', axis: 'ew', dir: 1, fixedCoord: 80 + 1.75, minRange: -92, maxRange: 92, speedLimitMs: 8.2 },
        { id: '10th_wb', axis: 'ew', dir: -1, fixedCoord: 80 - 1.75, minRange: -92, maxRange: 92, speedLimitMs: 8.2 },
      ];
    }

    const pool = isStreamingCity
      ? spatial.queryRoadsInRadius(chunkCenter.x, chunkCenter.z, 460)
      : mapData.roads;

    const corridorGroups = new Map<
      string,
      { axis: 'ew' | 'ns'; fixedVals: number[]; minV: number; maxV: number; spd: number }
    >();

    for (const r of pool) {
      if (r.points.length < 2) continue;
      if (pool.length > 45 && r.highway === 'residential') continue;
      const a = r.points[0];
      const b = r.points[r.points.length - 1];
      const dx = Math.abs(b.x - a.x);
      const dz = Math.abs(b.z - a.z);
      const spd = r.speedLimitKmh / 3.6;

      if (dx > dz * 2.2 && dx > 20) {
        const key = `ew_${r.name.toLowerCase()}`;
        const cur = corridorGroups.get(key) || {
          axis: 'ew' as const,
          fixedVals: [],
          minV: Infinity,
          maxV: -Infinity,
          spd,
        };
        cur.fixedVals.push((a.z + b.z) / 2);
        cur.minV = Math.min(cur.minV, a.x, b.x);
        cur.maxV = Math.max(cur.maxV, a.x, b.x);
        corridorGroups.set(key, cur);
      } else if (dz > dx * 2.2 && dz > 20) {
        const key = `ns_${r.name.toLowerCase()}`;
        const cur = corridorGroups.get(key) || {
          axis: 'ns' as const,
          fixedVals: [],
          minV: Infinity,
          maxV: -Infinity,
          spd,
        };
        cur.fixedVals.push((a.x + b.x) / 2);
        cur.minV = Math.min(cur.minV, a.z, b.z);
        cur.maxV = Math.max(cur.maxV, a.z, b.z);
        corridorGroups.set(key, cur);
      }
    }

    const derived: AILoopTrack[] = [];
    let idx = 0;
    for (const grp of corridorGroups.values()) {
      if (grp.maxV - grp.minV < 65) continue;
      grp.fixedVals.sort((x, y) => x - y);
      const medianFixed = grp.fixedVals[Math.floor(grp.fixedVals.length / 2)];
      if (grp.axis === 'ew') {
        derived.push({ id: `c_ew_f_${idx}`, axis: 'ew', dir: 1, fixedCoord: medianFixed + 1.65, minRange: grp.minV, maxRange: grp.maxV, speedLimitMs: grp.spd });
        derived.push({ id: `c_ew_b_${idx}`, axis: 'ew', dir: -1, fixedCoord: medianFixed - 1.65, minRange: grp.minV, maxRange: grp.maxV, speedLimitMs: grp.spd });
      } else {
        derived.push({ id: `c_ns_f_${idx}`, axis: 'ns', dir: 1, fixedCoord: medianFixed - 1.65, minRange: grp.minV, maxRange: grp.maxV, speedLimitMs: grp.spd });
        derived.push({ id: `c_ns_b_${idx}`, axis: 'ns', dir: -1, fixedCoord: medianFixed + 1.65, minRange: grp.minV, maxRange: grp.maxV, speedLimitMs: grp.spd });
      }
      idx++;
      if (derived.length >= 20) break;
    }
    return derived;
  }, [mapData, spatial, isStreamingCity, chunkCenter]);

  const activeCars = useMemo(() => {
    const count = tracks.length === 0 ? 0 : Math.min(18, Math.max(2, targetCount));
    const list: AICarState[] = [];
    for (let i = 0; i < count; i++) {
      const trackIdx = i % tracks.length;
      const tr = tracks[trackIdx];
      const span = tr.maxRange - tr.minRange;
      let startPos = tr.minRange + (((i * 47 + 23) % 100) / 100) * span;
      if (tr.axis === 'ew' && Math.abs(tr.fixedCoord - 5.25) < 2 && Math.abs(startPos - -56) < 20) {
        startPos = -22;
      }
      list.push({
        id: `ai_car_${i}`,
        trackIdx,
        posOnTrack: startPos,
        speedMs: 5,
        color: AI_COLORS[i % AI_COLORS.length],
        stopWaitTimer: 0,
        lastStopId: null,
      });
    }
    carsRef.current = list;
    return list;
  }, [tracks, targetCount]);

  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;

    if (isStreamingCity && Math.hypot(px - chunkRef.current.x, pz - chunkRef.current.z) > 260) {
      chunkRef.current = { x: Math.round(px), z: Math.round(pz) };
      setChunkCenter({ x: Math.round(px), z: Math.round(pz) });
    }

    const cars = carsRef.current;
    if (cars.length === 0 || tracks.length === 0) {
      liveWorldRefs.aiCars = [];
      return;
    }

    const flowCapMs = Math.max(4, aiMaxSpeedKmh / 3.6);
    const published: Array<{ id: string; x: number; z: number; rotY: number; speedMs: number }> = [];

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const tr = tracks[car.trackIdx];
      if (!tr) continue;

      const x = tr.axis === 'ew' ? car.posOnTrack : tr.fixedCoord;
      const z = tr.axis === 'ew' ? tr.fixedCoord : car.posOnTrack;
      const rotY =
        tr.axis === 'ew'
          ? tr.dir === 1
            ? -Math.PI / 2
            : Math.PI / 2
          : tr.dir === 1
            ? Math.PI
            : 0;

      let desiredSpeed = Math.min(tr.speedLimitMs, flowCapMs);

      // 1. O(1) Local Intersections (Traffic Lights & Stop Signs)
      const nearInters = spatial.queryIntersectionsInRadius(x, z, 36);
      for (let k = 0; k < nearInters.length; k++) {
        const inter = nearInters[k];
        const crossDist = tr.axis === 'ew' ? Math.abs(z - inter.z) : Math.abs(x - inter.x);
        if (crossDist > inter.setback + 1.5) continue;

        const alongCoord = tr.axis === 'ew' ? inter.x : inter.z;
        const distAhead = (alongCoord - car.posOnTrack) * tr.dir;
        const stopLineDist = inter.setback + 3.8;

        if (distAhead > stopLineDist - 1.5 && distAhead < stopLineDist + 14) {
          if (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal') {
            const sig = liveWorldRefs.signals.get(inter.id);
            const aspect = sig ? (tr.axis === 'ew' ? sig.ewAspect : sig.nsAspect) : 'green';
            if (aspect === 'red' || aspect === 'amber') {
              const gap = distAhead - stopLineDist;
              if (gap <= 1.2) desiredSpeed = 0;
              else desiredSpeed = Math.min(desiredSpeed, Math.max(0, gap * 0.9));
            }
          } else if (
            inter.controlType === 'all_way_stop' ||
            (inter.controlType === 'two_way_stop' && inter.stopAxis === tr.axis)
          ) {
            if (car.lastStopId !== inter.id) {
              const gap = distAhead - stopLineDist;
              if (gap <= 1.5) {
                desiredSpeed = 0;
                car.stopWaitTimer += dt;
                if (car.stopWaitTimer >= 1.4) {
                  car.lastStopId = inter.id;
                  car.stopWaitTimer = 0;
                }
              } else {
                desiredSpeed = Math.min(desiredSpeed, gap * 0.85);
              }
            }
          }
        } else if (car.lastStopId === inter.id && distAhead < -inter.setback) {
          car.lastStopId = null;
        }
      }

      // 2. Yield to active crossing pedestrians
      for (const ped of liveWorldRefs.activeCrosswalkPeds) {
        if (!ped.isInCrosswalk) continue;
        const dx = ped.x - x;
        const dz = ped.z - z;
        const forward = tr.axis === 'ew' ? dx * tr.dir : dz * tr.dir;
        const lateral = tr.axis === 'ew' ? Math.abs(dz) : Math.abs(dx);
        if (forward > 0 && forward < 10 && lateral < 3.0) {
          desiredSpeed = 0;
          break;
        }
      }

      // 3. Keep safe gap behind Player Car
      {
        const dx = px - x;
        const dz = pz - z;
        const forward = tr.axis === 'ew' ? dx * tr.dir : dz * tr.dir;
        const lateral = tr.axis === 'ew' ? Math.abs(dz) : Math.abs(dx);
        if (forward > 0 && forward < 14 && lateral < 2.3) {
          if (forward < 6.8) desiredSpeed = 0;
          else desiredSpeed = Math.min(desiredSpeed, (forward - 6.2) * 1.3);
        }
      }

      // 4. Keep safe gap behind other AI cars
      for (let j = 0; j < cars.length; j++) {
        if (i === j || cars[j].trackIdx !== car.trackIdx) continue;
        const gap = (cars[j].posOnTrack - car.posOnTrack) * tr.dir;
        if (gap > 0 && gap < 14) {
          if (gap < 7.2) desiredSpeed = 0;
          else desiredSpeed = Math.min(desiredSpeed, (gap - 6.5) * 1.4);
        }
      }

      const rate = desiredSpeed < car.speedMs ? 9.5 : 4.2;
      car.speedMs = THREE.MathUtils.lerp(car.speedMs, desiredSpeed, Math.min(1, dt * rate));
      if (car.speedMs < 0.05 && desiredSpeed === 0) car.speedMs = 0;

      car.posOnTrack += car.speedMs * tr.dir * dt;
      if (tr.dir === 1 && car.posOnTrack > tr.maxRange) {
        car.posOnTrack = tr.minRange;
        car.lastStopId = null;
      } else if (tr.dir === -1 && car.posOnTrack < tr.minRange) {
        car.posOnTrack = tr.maxRange;
        car.lastStopId = null;
      }

      const nx = tr.axis === 'ew' ? car.posOnTrack : tr.fixedCoord;
      const nz = tr.axis === 'ew' ? tr.fixedCoord : car.posOnTrack;
      const slope = getTerrainSlope(nx, nz, mode, slopeMult);
      const fx = -Math.sin(rotY);
      const fz = -Math.cos(rotY);
      const pitchX = Math.atan(fx * slope.dhdx + fz * slope.dhdz);

      const rb = rbRefs.current[i];
      if (rb) {
        rb.setNextKinematicTranslation({ x: nx, y: slope.height + 0.65, z: nz });
        tmpEuler.set(pitchX, rotY, 0, 'YXZ');
        tmpQuat.setFromEuler(tmpEuler);
        rb.setNextKinematicRotation({ x: tmpQuat.x, y: tmpQuat.y, z: tmpQuat.z, w: tmpQuat.w });
      }

      published.push({ id: car.id, x: nx, z: nz, rotY, speedMs: car.speedMs });
    }

    liveWorldRefs.aiCars = published;
  });

  return (
    <group name="tomtom-ai-traffic">
      {activeCars.map((car, idx) => (
        <RigidBody
          key={car.id}
          ref={(el) => {
            rbRefs.current[idx] = el;
          }}
          type="kinematicPosition"
          position={[0, -20, 0]}
          onCollisionEnter={() => registerCollision('路上 AI 車輛')}
        >
          <CuboidCollider args={[0.92, 0.62, 2.15]} />
          <StaticCarMesh color={car.color} />
        </RigidBody>
      ))}
    </group>
  );
};
