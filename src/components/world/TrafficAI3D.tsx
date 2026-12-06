import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RoadMapData } from '../../types/map';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { StaticCarMesh } from './RoadNetwork3D';

interface TrafficAI3DProps {
  mapData: RoadMapData;
}

interface AILoopTrack {
  id: string;
  axis: 'ew' | 'ns';
  dir: 1 | -1; // +1 along +X or +Z, -1 along -X or -Z
  fixedCoord: number; // Z for EW tracks, X for NS tracks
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
  const targetCount = useSimStore((s) => s.trafficFlow.targetVehicleCount);
  const aiMaxSpeedKmh = useSimStore((s) => s.trafficFlow.aiMaxSpeedKmh);
  const registerCollision = useSimStore((s) => s.registerCollision);

  const meshRefs = useRef<Array<THREE.Group | null>>([]);
  const carsRef = useRef<AICarState[]>([]);
  const lastCollideAtRef = useRef(0);

  // Build straight-arterial lane tracks dynamically from the active map!
  const tracks = useMemo<AILoopTrack[]>(() => {
    if (mapData.id === 'vancouver-kitsilano-icbc') {
      return [
        // W Broadway Eastbound (+X) inner & outer lanes (right side = +Z)
        { id: 'bway_eb_1', axis: 'ew', dir: 1, fixedCoord: 1.75, minRange: -96, maxRange: 96, speedLimitMs: 13.8 },
        { id: 'bway_eb_2', axis: 'ew', dir: 1, fixedCoord: 5.25, minRange: -96, maxRange: 96, speedLimitMs: 12.8 },
        // W Broadway Westbound (-X) inner & outer lanes (right side = -Z)
        { id: 'bway_wb_1', axis: 'ew', dir: -1, fixedCoord: -1.75, minRange: -96, maxRange: 96, speedLimitMs: 13.8 },
        { id: 'bway_wb_2', axis: 'ew', dir: -1, fixedCoord: -5.25, minRange: -96, maxRange: 96, speedLimitMs: 12.8 },
        // Macdonald St Southbound (+Z -> right side = -X)
        { id: 'mac_sb_1', axis: 'ns', dir: 1, fixedCoord: -1.75, minRange: -86, maxRange: 152, speedLimitMs: 13.5 },
        { id: 'mac_sb_2', axis: 'ns', dir: 1, fixedCoord: -5.25, minRange: -86, maxRange: 152, speedLimitMs: 12.5 },
        // Macdonald St Northbound (-Z -> right side = +X)
        { id: 'mac_nb_1', axis: 'ns', dir: -1, fixedCoord: 1.75, minRange: -86, maxRange: 152, speedLimitMs: 13.5 },
        { id: 'mac_nb_2', axis: 'ns', dir: -1, fixedCoord: 5.25, minRange: -86, maxRange: 152, speedLimitMs: 12.5 },
        // W 8th Ave One-Way Eastbound
        { id: '8th_eb', axis: 'ew', dir: 1, fixedCoord: -80 + 1.75, minRange: -92, maxRange: 92, speedLimitMs: 12.5 },
        // W 10th Ave Bikeway 30 km/h
        { id: '10th_eb', axis: 'ew', dir: 1, fixedCoord: 80 + 1.75, minRange: -92, maxRange: 92, speedLimitMs: 8.2 },
        { id: '10th_wb', axis: 'ew', dir: -1, fixedCoord: 80 - 1.75, minRange: -92, maxRange: 92, speedLimitMs: 8.2 },
      ];
    }

    // Generic track extraction for JSON Tester or Live OSM Vancouver maps
    const derived: AILoopTrack[] = [];
    mapData.roads.forEach((r, idx) => {
      if (r.points.length !== 2) return;
      const a = r.points[0];
      const b = r.points[1];
      const dx = Math.abs(b.x - a.x);
      const dz = Math.abs(b.z - a.z);
      const spd = r.speedLimitKmh / 3.6;
      if (dx > dz * 3 && dx > 30) {
        const zMid = (a.z + b.z) / 2;
        const minX = Math.min(a.x, b.x);
        const maxX = Math.max(a.x, b.x);
        derived.push({ id: `t_ew_f_${idx}`, axis: 'ew', dir: 1, fixedCoord: zMid + 1.75, minRange: minX, maxRange: maxX, speedLimitMs: spd });
        if (!r.oneway) {
          derived.push({ id: `t_ew_b_${idx}`, axis: 'ew', dir: -1, fixedCoord: zMid - 1.75, minRange: minX, maxRange: maxX, speedLimitMs: spd });
        }
      } else if (dz > dx * 3 && dz > 30) {
        const xMid = (a.x + b.x) / 2;
        const minZ = Math.min(a.z, b.z);
        const maxZ = Math.max(a.z, b.z);
        derived.push({ id: `t_ns_f_${idx}`, axis: 'ns', dir: 1, fixedCoord: xMid - 1.75, minRange: minZ, maxRange: maxZ, speedLimitMs: spd });
        if (!r.oneway) {
          derived.push({ id: `t_ns_b_${idx}`, axis: 'ns', dir: -1, fixedCoord: xMid + 1.75, minRange: minZ, maxRange: maxZ, speedLimitMs: spd });
        }
      }
    });
    return derived;
  }, [mapData]);

  // Synchronize pool size to TomTom-derived targetCount (max 18)
  const activeCars = useMemo(() => {
    const count = tracks.length === 0 ? 0 : Math.min(18, Math.max(2, targetCount));
    const list: AICarState[] = [];
    for (let i = 0; i < count; i++) {
      const trackIdx = i % tracks.length;
      const tr = tracks[trackIdx];
      const span = tr.maxRange - tr.minRange;
      // Spread cars evenly and avoid spawning directly on top of player spawn (-56, 5.25)
      let startPos = tr.minRange + (((i * 47 + 23) % 100) / 100) * span;
      if (tr.axis === 'ew' && Math.abs(tr.fixedCoord - 5.25) < 2 && Math.abs(startPos - -56) < 18) {
        startPos = -24;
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
    const cars = carsRef.current;
    if (cars.length === 0 || tracks.length === 0) {
      liveWorldRefs.aiCars = [];
      return;
    }

    const flowCapMs = Math.max(4, aiMaxSpeedKmh / 3.6);
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;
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

      // 1. Check upcoming Intersections (Traffic Lights & Stop Signs)
      for (const inter of mapData.intersections) {
        const crossDist = tr.axis === 'ew' ? Math.abs(z - inter.z) : Math.abs(x - inter.x);
        if (crossDist > inter.setback + 1.5) continue;

        const alongCoord = tr.axis === 'ew' ? inter.x : inter.z;
        const distAhead = (alongCoord - car.posOnTrack) * tr.dir;
        const stopLineDist = inter.setback + 3.8; // Stop cleanly behind Stop Bar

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

      // 2. Yield to active crossing pedestrians ahead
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
        if (forward > 0 && forward < 14 && lateral < 2.2) {
          if (forward < 6.5) desiredSpeed = 0;
          else desiredSpeed = Math.min(desiredSpeed, (forward - 6.0) * 1.3);
        }
        // Check physical contact with Player Vehicle
        if (Math.abs(dx) < 1.85 && Math.abs(dz) < 4.1) {
          const dist = Math.hypot(dx, dz);
          if (dist < 2.35 && Date.now() - lastCollideAtRef.current > 3000) {
            lastCollideAtRef.current = Date.now();
            registerCollision('路上 AI 車輛');
          }
        }
      }

      // 4. Keep safe gap behind other AI cars on the same track
      for (let j = 0; j < cars.length; j++) {
        if (i === j || cars[j].trackIdx !== car.trackIdx) continue;
        const gap = (cars[j].posOnTrack - car.posOnTrack) * tr.dir;
        if (gap > 0 && gap < 14) {
          if (gap < 7.2) desiredSpeed = 0;
          else desiredSpeed = Math.min(desiredSpeed, (gap - 6.5) * 1.4);
        }
      }

      // Smooth acceleration / braking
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
      const grp = meshRefs.current[i];
      if (grp) {
        grp.position.set(nx, 0.65, nz);
        grp.rotation.set(0, rotY, 0);
      }

      published.push({ id: car.id, x: nx, z: nz, rotY, speedMs: car.speedMs });
    }

    liveWorldRefs.aiCars = published;
  });

  return (
    <group name="tomtom-ai-traffic">
      {activeCars.map((car, idx) => (
        <group
          key={car.id}
          ref={(el) => {
            meshRefs.current[idx] = el;
          }}
        >
          <StaticCarMesh color={car.color} />
        </group>
      ))}
    </group>
  );
};
