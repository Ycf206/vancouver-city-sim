import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RoadMapData, Vec2 } from '../../types/map';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { getTerrainHeight } from '../../utils/terrain';
import { getMapSpatialIndex } from '../../utils/spatialIndex';

interface PedestriansCyclists3DProps {
  mapData: RoadMapData;
}

interface PedAgent {
  id: string;
  intersectionId: string;
  axis: 'ns' | 'ew';
  fixedCoord: number;
  startCoord: number;
  endCoord: number;
  progress: number;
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

  const pedGroupRefs = useRef<Array<THREE.Group | null>>([]);
  const pedLegLRefs = useRef<Array<THREE.Mesh | null>>([]);
  const pedLegRRefs = useRef<Array<THREE.Mesh | null>>([]);
  const cycGroupRefs = useRef<Array<THREE.Group | null>>([]);

  // Spawn pedestrians right at nearby Vancouver crosswalks!
  const peds = useMemo<PedAgent[]>(() => {
    const out: PedAgent[] = [];
    const nearInters = isStreamingCity
      ? spatial
          .queryIntersectionsInRadius(chunkCenter.x, chunkCenter.z, 260)
          .sort(
            (a, b) =>
              Math.hypot(a.x - chunkCenter.x, a.z - chunkCenter.z) -
              Math.hypot(b.x - chunkCenter.x, b.z - chunkCenter.z)
          )
          .slice(0, 7)
      : mapData.intersections.slice(0, 7);

    nearInters.forEach((inter, idx) => {
      const spanX = Math.max(inter.nsHalfW ?? 5.5, 4.5) + 1.8;
      const spanZ = Math.max(inter.ewHalfW ?? 5.5, 4.5) + 1.8;
      out.push({
        id: `ped_${inter.id}_ns`,
        intersectionId: inter.id,
        axis: 'ns',
        fixedCoord: inter.x + inter.setback + 1.1,
        startCoord: inter.z - spanZ,
        endCoord: inter.z + spanZ,
        progress: (idx * 0.27) % 1,
        direction: idx % 2 === 0 ? 1 : -1,
        speed: 1.35 + (idx % 3) * 0.15,
        jacketColor: JACKET_COLORS[idx % JACKET_COLORS.length],
        pantsColor: '#1e293b',
        controlType: inter.controlType,
      });
      out.push({
        id: `ped_${inter.id}_ew`,
        intersectionId: inter.id,
        axis: 'ew',
        fixedCoord: inter.z + inter.setback + 1.1,
        startCoord: inter.x - spanX,
        endCoord: inter.x + spanX,
        progress: ((idx + 2) * 0.31) % 1,
        direction: idx % 2 === 0 ? -1 : 1,
        speed: 1.4,
        jacketColor: JACKET_COLORS[(idx + 3) % JACKET_COLORS.length],
        pantsColor: '#334155',
        controlType: inter.controlType,
      });
    });
    return out;
  }, [mapData, spatial, isStreamingCity, chunkCenter]);

  // Spawn cyclists strictly along REAL active Vancouver bikeways in the current neighborhood!
  const cyclists = useMemo<CyclistAgent[]>(() => {
    const out: CyclistAgent[] = [];
    if (mapData.id === 'vancouver-kitsilano-icbc') {
      out.push(
        { id: 'cyc_bway_e1', axis: 'ew', dir: 1, fixedCoord: 7.55, minRange: -88, maxRange: 88, pos: -36, speedMs: 5.2, jerseyColor: '#22c55e' },
        { id: 'cyc_bway_w1', axis: 'ew', dir: -1, fixedCoord: -7.55, minRange: -88, maxRange: 88, pos: 45, speedMs: 5.5, jerseyColor: '#38bdf8' },
        { id: 'cyc_10_e1', axis: 'ew', dir: 1, fixedCoord: 84.1, minRange: -88, maxRange: 88, pos: -50, speedMs: 5.4, jerseyColor: '#f43f5e' }
      );
    } else if (mapData.id === 'json-road-tester') {
      out.push({
        id: 'cyc_test_1',
        axis: 'ew',
        dir: 1,
        fixedCoord: 4.1,
        minRange: -72,
        maxRange: -14,
        pos: -48,
        speedMs: 4.6,
        jerseyColor: '#22c55e',
      });
    } else {
      const pool = isStreamingCity
        ? spatial.queryRoadsInRadius(chunkCenter.x, chunkCenter.z, 360)
        : mapData.roads;
      const bikeRoads = pool.filter(
        (r) => (r.cycleway === 'lane' || r.cycleway === 'protected') && r.points.length >= 2
      );
      const colors = ['#22c55e', '#eab308', '#38bdf8', '#f43f5e', '#a855f7', '#f97316'];
      for (let i = 0; i < bikeRoads.length && out.length < 6; i++) {
        const br = bikeRoads[i];
        const a = br.points[0];
        const b = br.points[br.points.length - 1];
        const dx = Math.abs(b.x - a.x);
        const dz = Math.abs(b.z - a.z);
        const hw = (spatial.roadHalfWidthById.get(br.id) ?? 5.5) - 0.65;
        if (dx > dz * 1.8 && dx > 30) {
          const zMid = (a.z + b.z) / 2;
          out.push({
            id: `cyc_v_${out.length}`,
            axis: 'ew',
            dir: out.length % 2 === 0 ? 1 : -1,
            fixedCoord: zMid + (out.length % 2 === 0 ? hw : -hw),
            minRange: Math.min(a.x, b.x),
            maxRange: Math.max(a.x, b.x),
            pos: (a.x + b.x) / 2,
            speedMs: 4.8 + (out.length % 3) * 0.4,
            jerseyColor: colors[out.length % colors.length],
          });
        } else if (dz > dx * 1.8 && dz > 30) {
          const xMid = (a.x + b.x) / 2;
          out.push({
            id: `cyc_v_${out.length}`,
            axis: 'ns',
            dir: out.length % 2 === 0 ? 1 : -1,
            fixedCoord: xMid + (out.length % 2 === 0 ? -hw : hw),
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
  }, [mapData, spatial, isStreamingCity, chunkCenter]);

  const pedStateRef = useRef<PedAgent[]>([]);
  const cycStateRef = useRef<CyclistAgent[]>([]);

  useEffect(() => {
    pedStateRef.current = peds.map((p) => ({ ...p }));
    cycStateRef.current = cyclists.map((c) => ({ ...c }));
  }, [peds, cyclists]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = clock.getElapsedTime();
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;

    if (isStreamingCity && Math.hypot(px - chunkRef.current.x, pz - chunkRef.current.z) > 220) {
      chunkRef.current = { x: Math.round(px), z: Math.round(pz) };
      setChunkCenter({ x: Math.round(px), z: Math.round(pz) });
    }

    const activePeds: typeof liveWorldRefs.activeCrosswalkPeds = [];
    pedStateRef.current.forEach((p, idx) => {
      const span = Math.max(4, Math.abs(p.endCoord - p.startCoord));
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
      activePeds.push({ id: p.id, x, z, intersectionId: p.intersectionId, isInCrosswalk });

      const grp = pedGroupRefs.current[idx];
      if (grp) {
        const h = getTerrainHeight(x, z, mode, slopeMult);
        grp.position.set(x, h + (isInCrosswalk ? 0.09 : 0.2), z);
        grp.rotation.set(0, rotY, 0);
      }
      const swing = canWalk ? Math.sin(t * 7 + idx) * 0.45 : 0;
      const legL = pedLegLRefs.current[idx];
      const legR = pedLegRRefs.current[idx];
      if (legL) legL.rotation.x = swing;
      if (legR) legR.rotation.x = -swing;
    });
    liveWorldRefs.activeCrosswalkPeds = activePeds;

    const activeCycs: typeof liveWorldRefs.cyclists = [];
    cycStateRef.current.forEach((c, idx) => {
      let spd = c.speedMs;
      const cx = c.axis === 'ew' ? c.pos : c.fixedCoord;
      const cz = c.axis === 'ew' ? c.fixedCoord : c.pos;

      // O(1) intersection signal check for cyclists!
      const nearInters = spatial.queryIntersectionsInRadius(cx, cz, 32);
      for (let k = 0; k < nearInters.length; k++) {
        const inter = nearInters[k];
        if (inter.controlType !== 'traffic_signal' && inter.controlType !== 'pedestrian_signal') continue;
        const lateral = c.axis === 'ew' ? Math.abs(c.fixedCoord - inter.z) : Math.abs(c.fixedCoord - inter.x);
        if (lateral > inter.setback + 1.5) continue;
        const along = c.axis === 'ew' ? inter.x : inter.z;
        const distAhead = (along - c.pos) * c.dir;
        const stopDist = inter.setback + 3.2;
        if (distAhead > stopDist - 1.5 && distAhead < stopDist + 7) {
          const sig = liveWorldRefs.signals.get(inter.id);
          const aspect = sig ? (c.axis === 'ew' ? sig.ewAspect : sig.nsAspect) : 'green';
          if (aspect === 'red' || aspect === 'amber') spd = 0;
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
        grp.position.set(x, h + 0.09, z);
        grp.rotation.set(0, rotY, 0);
      }
      activeCycs.push({ id: c.id, x, z, rotY });
    });
    liveWorldRefs.cyclists = activeCycs;
  });

  return (
    <group name="vancouver-pedestrians-cyclists">
      {peds.map((p, idx) => (
        <group
          key={p.id}
          ref={(el) => {
            pedGroupRefs.current[idx] = el;
          }}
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

      {cyclists.map((c, idx) => (
        <group
          key={c.id}
          ref={(el) => {
            cycGroupRefs.current[idx] = el;
          }}
        >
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
        </group>
      ))}
    </group>
  );
};
