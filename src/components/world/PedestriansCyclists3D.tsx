import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RoadMapData } from '../../types/map';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { getTerrainHeight } from '../../utils/terrain';

interface PedestriansCyclists3DProps {
  mapData: RoadMapData;
}

interface PedAgent {
  id: string;
  intersectionId: string;
  /** Crossing axis: 'ns' crosses East-West road (moves along Z); 'ew' crosses North-South road (moves along X) */
  axis: 'ns' | 'ew';
  fixedCoord: number;
  startCoord: number;
  endCoord: number;
  progress: number; // 0..1
  direction: 1 | -1;
  speed: number;
  jacketColor: string;
  pantsColor: string;
  controlType: string;
}

interface CyclistAgent {
  id: string;
  axis: 'ew' | 'ns';
  dir: 1 | -1;
  fixedCoord: number;
  minRange: number;
  maxRange: number;
  pos: number;
  speedMs: number;
  jerseyColor: string;
}

const JACKET_COLORS = ['#0ea5e9', '#f43f5e', '#10b981', '#eab308', '#8b5cf6', '#f97316'];

export const PedestriansCyclists3D: React.FC<PedestriansCyclists3DProps> = ({ mapData }) => {
  const mode = useSimStore((s) => s.mode);
  const enableHills = useSimStore((s) => s.settings.enableHills);
  const slopeIntensity = useSimStore((s) => s.settings.slopeIntensity);
  const slopeMult = enableHills ? slopeIntensity : 0;

  const pedGroupRefs = useRef<Array<THREE.Group | null>>([]);
  const pedLegLRefs = useRef<Array<THREE.Mesh | null>>([]);
  const pedLegRRefs = useRef<Array<THREE.Mesh | null>>([]);
  const cycGroupRefs = useRef<Array<THREE.Group | null>>([]);

  // Spawn pedestrians at major Vancouver crosswalks
  const peds = useMemo<PedAgent[]>(() => {
    const out: PedAgent[] = [];
    mapData.intersections.slice(0, 7).forEach((inter, idx) => {
      const span = inter.setback + 1.5;
      // Pedestrian 1: crosses EW road along East crosswalk (walks North-South)
      out.push({
        id: `ped_${inter.id}_ns`,
        intersectionId: inter.id,
        axis: 'ns',
        fixedCoord: inter.x + inter.setback + 1.3,
        startCoord: inter.z - span,
        endCoord: inter.z + span,
        progress: (idx * 0.27) % 1,
        direction: idx % 2 === 0 ? 1 : -1,
        speed: 1.35 + (idx % 3) * 0.15,
        jacketColor: JACKET_COLORS[idx % JACKET_COLORS.length],
        pantsColor: '#1e293b',
        controlType: inter.controlType,
      });
      // Pedestrian 2: crosses NS road along South crosswalk (walks East-West)
      out.push({
        id: `ped_${inter.id}_ew`,
        intersectionId: inter.id,
        axis: 'ew',
        fixedCoord: inter.z + inter.setback + 1.3,
        startCoord: inter.x - span,
        endCoord: inter.x + span,
        progress: ((idx + 2) * 0.31) % 1,
        direction: idx % 2 === 0 ? -1 : 1,
        speed: 1.4,
        jacketColor: JACKET_COLORS[(idx + 3) % JACKET_COLORS.length],
        pantsColor: '#334155',
        controlType: inter.controlType,
      });
    });
    return out;
  }, [mapData]);

  // Spawn cyclists along Vancouver green bike lanes (both Kitsilano & Point Grey real bikeways!)
  const cyclists = useMemo<CyclistAgent[]>(() => {
    const out: CyclistAgent[] = [];
    if (mapData.id === 'vancouver-kitsilano-icbc') {
      out.push(
        { id: 'cyc_bway_e1', axis: 'ew', dir: 1, fixedCoord: 7.75, minRange: -88, maxRange: 88, pos: -36, speedMs: 5.2, jerseyColor: '#22c55e' },
        { id: 'cyc_bway_e2', axis: 'ew', dir: 1, fixedCoord: 7.75, minRange: -88, maxRange: 88, pos: 28, speedMs: 4.8, jerseyColor: '#eab308' },
        { id: 'cyc_bway_w1', axis: 'ew', dir: -1, fixedCoord: -7.75, minRange: -88, maxRange: 88, pos: 45, speedMs: 5.5, jerseyColor: '#38bdf8' },
        { id: 'cyc_10_e1', axis: 'ew', dir: 1, fixedCoord: 84.25, minRange: -88, maxRange: 88, pos: -50, speedMs: 5.4, jerseyColor: '#f43f5e' },
        { id: 'cyc_10_w1', axis: 'ew', dir: -1, fixedCoord: 75.75, minRange: -88, maxRange: 88, pos: 35, speedMs: 5.0, jerseyColor: '#a855f7' }
      );
    } else if (mapData.id === 'json-road-tester') {
      out.push({
        id: 'cyc_test_1',
        axis: 'ew',
        dir: 1,
        fixedCoord: 4.25,
        minRange: -72,
        maxRange: -14,
        pos: -48,
        speedMs: 4.6,
        jerseyColor: '#22c55e',
      });
    } else {
      // Derive cyclists automatically on real Point Grey bikeways!
      const bikeRoads = mapData.roads.filter((r) => r.cycleway !== 'none' && r.points.length >= 2);
      const colors = ['#22c55e', '#eab308', '#38bdf8', '#f43f5e', '#a855f7', '#f97316'];
      for (let i = 0; i < bikeRoads.length && out.length < 8; i++) {
        const br = bikeRoads[i];
        const a = br.points[0];
        const b = br.points[br.points.length - 1];
        const dx = Math.abs(b.x - a.x);
        const dz = Math.abs(b.z - a.z);
        if (dx > dz * 1.8 && dx > 35) {
          const zMid = (a.z + b.z) / 2;
          out.push({
            id: `cyc_pg_${out.length}`,
            axis: 'ew',
            dir: out.length % 2 === 0 ? 1 : -1,
            fixedCoord: zMid + (out.length % 2 === 0 ? 4.1 : -4.1),
            minRange: Math.min(a.x, b.x),
            maxRange: Math.max(a.x, b.x),
            pos: (a.x + b.x) / 2,
            speedMs: 4.8 + (out.length % 3) * 0.4,
            jerseyColor: colors[out.length % colors.length],
          });
        } else if (dz > dx * 1.8 && dz > 35) {
          const xMid = (a.x + b.x) / 2;
          out.push({
            id: `cyc_pg_${out.length}`,
            axis: 'ns',
            dir: out.length % 2 === 0 ? 1 : -1,
            fixedCoord: xMid + (out.length % 2 === 0 ? -4.1 : 4.1),
            minRange: Math.min(a.z, b.z),
            maxRange: Math.max(a.z, b.z),
            pos: (a.z + b.z) / 2,
            speedMs: 4.8 + (out.length % 3) * 0.4,
            jerseyColor: colors[out.length % colors.length],
          });
        }
      }
    }
    return out;
  }, [mapData]);

  const pedStateRef = useRef<PedAgent[]>([]);
  const cycStateRef = useRef<CyclistAgent[]>([]);

  // Reset mutable arrays when map changes
  useMemo(() => {
    pedStateRef.current = peds.map((p) => ({ ...p }));
    cycStateRef.current = cyclists.map((c) => ({ ...c }));
  }, [peds, cyclists]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = clock.getElapsedTime();

    // 1. Update Pedestrians & Publish active crosswalk occupancy
    const activePeds: typeof liveWorldRefs.activeCrosswalkPeds = [];
    pedStateRef.current.forEach((p, idx) => {
      const span = Math.abs(p.endCoord - p.startCoord);
      const isWaitingAtCurb = p.progress <= 0.06 || p.progress >= 0.94;
      let canWalk = true;

      if (isWaitingAtCurb && (p.controlType === 'traffic_signal' || p.controlType === 'pedestrian_signal')) {
        const sig = liveWorldRefs.signals.get(p.intersectionId);
        if (sig) {
          const walkSignal = p.axis === 'ns' ? sig.nsPedWalk : sig.ewPedWalk;
          canWalk = walkSignal === 'walk';
        }
      }

      if (canWalk) {
        p.progress += ((p.speed / span) * p.direction) * dt;
        if (p.progress >= 1) {
          p.progress = 1;
          p.direction = -1;
        } else if (p.progress <= 0) {
          p.progress = 0;
          p.direction = 1;
        }
      }

      const coord = p.startCoord + (p.endCoord - p.startCoord) * p.progress;
      const x = p.axis === 'ns' ? p.fixedCoord : coord;
      const z = p.axis === 'ns' ? coord : p.fixedCoord;
      const rotY =
        p.axis === 'ns'
          ? p.direction === 1
            ? Math.PI
            : 0
          : p.direction === 1
            ? -Math.PI / 2
            : Math.PI / 2;

      const isInCrosswalk = p.progress > 0.14 && p.progress < 0.86;
      activePeds.push({
        id: p.id,
        x,
        z,
        intersectionId: p.intersectionId,
        isInCrosswalk,
      });

      const grp = pedGroupRefs.current[idx];
      if (grp) {
        const h = getTerrainHeight(x, z, mode, slopeMult);
        grp.position.set(x, h + (isInCrosswalk ? 0.03 : 0.16), z);
        grp.rotation.set(0, rotY, 0);
      }
      const swing = canWalk ? Math.sin(t * 7 + idx) * 0.45 : 0;
      const legL = pedLegLRefs.current[idx];
      const legR = pedLegRRefs.current[idx];
      if (legL) legL.rotation.x = swing;
      if (legR) legR.rotation.x = -swing;
    });
    liveWorldRefs.activeCrosswalkPeds = activePeds;

    // 2. Update Cyclists in Vancouver Green Bike Lanes
    const activeCycs: typeof liveWorldRefs.cyclists = [];
    cycStateRef.current.forEach((c, idx) => {
      let spd = c.speedMs;

      // Obey traffic lights at intersections
      for (const inter of mapData.intersections) {
        if (inter.controlType !== 'traffic_signal' && inter.controlType !== 'pedestrian_signal') continue;
        const lateral = c.axis === 'ew' ? Math.abs(c.fixedCoord - inter.z) : Math.abs(c.fixedCoord - inter.x);
        if (lateral > inter.setback + 1.5) continue;
        const along = c.axis === 'ew' ? inter.x : inter.z;
        const distAhead = (along - c.pos) * c.dir;
        const stopDist = inter.setback + 3.2;
        if (distAhead > stopDist - 1.5 && distAhead < stopDist + 7) {
          const sig = liveWorldRefs.signals.get(inter.id);
          const aspect = sig ? (c.axis === 'ew' ? sig.ewAspect : sig.nsAspect) : 'green';
          if (aspect === 'red' || aspect === 'amber') {
            spd = 0;
          }
        }
      }

      c.pos += spd * c.dir * dt;
      if (c.dir === 1 && c.pos > c.maxRange) c.pos = c.minRange;
      if (c.dir === -1 && c.pos < c.minRange) c.pos = c.maxRange;

      const x = c.axis === 'ew' ? c.pos : c.fixedCoord;
      const z = c.axis === 'ew' ? c.fixedCoord : c.pos;
      const rotY = c.axis === 'ew' ? (c.dir === 1 ? -Math.PI / 2 : Math.PI / 2) : c.dir === 1 ? Math.PI : 0;

      const grp = cycGroupRefs.current[idx];
      if (grp) {
        const h = getTerrainHeight(x, z, mode, slopeMult);
        grp.position.set(x, h + 0.03, z);
        grp.rotation.set(0, rotY, 0);
      }
      activeCycs.push({ id: c.id, x, z, rotY });
    });
    liveWorldRefs.cyclists = activeCycs;
  });

  return (
    <group name="vancouver-pedestrians-cyclists">
      {/* Animated Pedestrians */}
      {peds.map((p, idx) => (
        <group
          key={p.id}
          ref={(el) => {
            pedGroupRefs.current[idx] = el;
          }}
        >
          {/* Head */}
          <mesh position={[0, 1.58, 0]} castShadow>
            <sphereGeometry args={[0.14, 10, 10]} />
            <meshStandardMaterial color="#f5cfa8" roughness={0.7} />
          </mesh>
          {/* Torso / Vancouver Rain Jacket */}
          <mesh position={[0, 1.12, 0]} castShadow>
            <boxGeometry args={[0.38, 0.62, 0.22]} />
            <meshStandardMaterial color={p.jacketColor} roughness={0.65} />
          </mesh>
          {/* Left Leg */}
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
          {/* Right Leg */}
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

      {/* Cyclists in Green Bike Lanes */}
      {cyclists.map((c, idx) => (
        <group
          key={c.id}
          ref={(el) => {
            cycGroupRefs.current[idx] = el;
          }}
        >
          {/* Rear & Front Bicycle Wheels */}
          <mesh position={[0, 0.36, 0.55]} rotation={[0, Math.PI / 2, 0]} castShadow>
            <torusGeometry args={[0.34, 0.04, 8, 18]} />
            <meshStandardMaterial color="#18181b" roughness={0.8} />
          </mesh>
          <mesh position={[0, 0.36, -0.55]} rotation={[0, Math.PI / 2, 0]} castShadow>
            <torusGeometry args={[0.34, 0.04, 8, 18]} />
            <meshStandardMaterial color="#18181b" roughness={0.8} />
          </mesh>
          {/* Frame */}
          <mesh position={[0, 0.56, 0]} castShadow>
            <boxGeometry args={[0.08, 0.08, 1.15]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.6} roughness={0.3} />
          </mesh>
          {/* Handlebar */}
          <mesh position={[0, 0.88, -0.45]}>
            <boxGeometry args={[0.52, 0.05, 0.05]} />
            <meshStandardMaterial color="#334155" />
          </mesh>
          {/* Rider Torso (Hi-Vis Jersey) */}
          <mesh position={[0, 1.16, 0.05]} rotation={[0.3, 0, 0]} castShadow>
            <boxGeometry args={[0.36, 0.54, 0.22]} />
            <meshStandardMaterial color={c.jerseyColor} roughness={0.5} />
          </mesh>
          {/* Rider Helmet */}
          <mesh position={[0, 1.56, -0.05]} castShadow>
            <sphereGeometry args={[0.15, 10, 10]} />
            <meshStandardMaterial color="#facc15" roughness={0.35} />
          </mesh>
          {/* Front LED bike light */}
          <mesh position={[0, 0.86, -0.54]}>
            <sphereGeometry args={[0.05, 8, 8]} />
            <meshStandardMaterial color="#ffffff" emissive="#fef08a" emissiveIntensity={2.0} />
          </mesh>
        </group>
      ))}
    </group>
  );
};
