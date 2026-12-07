import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { IntersectionNode, RoadMapData, RoadSignKind, SignalAspect, SignalPhaseState } from '../../types/map';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { getBCRoadSignTexture, getStopSignTexture } from '../../utils/roadTextures';
import { getTerrainHeight } from '../../utils/terrain';
import { getMapSpatialIndex, MapSpatialIndex } from '../../utils/spatialIndex';

interface TrafficSignals3DProps {
  mapData: RoadMapData;
}

const CYCLE_TOTAL = 42;

function computeSignalState(
  inter: IntersectionNode,
  elapsed: number,
  phaseOffset: number
): SignalPhaseState {
  if (inter.controlType === 'pedestrian_signal') {
    const t = (elapsed + phaseOffset) % 30;
    if (t < 17) {
      return {
        ewAspect: 'flashing_green',
        nsAspect: 'red',
        ewPedWalk: 'dont_walk',
        nsPedWalk: 'dont_walk',
        secondsRemaining: 17 - t,
      };
    } else if (t < 20.5) {
      return {
        ewAspect: 'amber',
        nsAspect: 'red',
        ewPedWalk: 'dont_walk',
        nsPedWalk: 'dont_walk',
        secondsRemaining: 20.5 - t,
      };
    } else if (t < 28.5) {
      return {
        ewAspect: 'red',
        nsAspect: 'green',
        ewPedWalk: 'dont_walk',
        nsPedWalk: t < 25.5 ? 'walk' : 'flashing_hand',
        secondsRemaining: 28.5 - t,
      };
    } else {
      return {
        ewAspect: 'red',
        nsAspect: 'amber',
        ewPedWalk: 'dont_walk',
        nsPedWalk: 'dont_walk',
        secondsRemaining: 30 - t,
      };
    }
  }

  const t = (elapsed + phaseOffset) % CYCLE_TOTAL;
  if (t < 16) {
    return {
      ewAspect: 'green',
      nsAspect: 'red',
      ewPedWalk: t < 11 ? 'walk' : 'flashing_hand',
      nsPedWalk: 'dont_walk',
      secondsRemaining: 16 - t,
    };
  }
  if (t < 19.5) {
    return {
      ewAspect: 'amber',
      nsAspect: 'red',
      ewPedWalk: 'dont_walk',
      nsPedWalk: 'dont_walk',
      secondsRemaining: 19.5 - t,
    };
  }
  if (t < 21) {
    return {
      ewAspect: 'red',
      nsAspect: 'red',
      ewPedWalk: 'dont_walk',
      nsPedWalk: 'dont_walk',
      secondsRemaining: 21 - t,
    };
  }
  if (t < 37) {
    return {
      ewAspect: 'red',
      nsAspect: 'green',
      ewPedWalk: 'dont_walk',
      nsPedWalk: t < 32 ? 'walk' : 'flashing_hand',
      secondsRemaining: 37 - t,
    };
  }
  if (t < 40.5) {
    return {
      ewAspect: 'red',
      nsAspect: 'amber',
      ewPedWalk: 'dont_walk',
      nsPedWalk: 'dont_walk',
      secondsRemaining: 40.5 - t,
    };
  }
  return {
    ewAspect: 'red',
    nsAspect: 'red',
    ewPedWalk: 'dont_walk',
    nsPedWalk: 'dont_walk',
    secondsRemaining: CYCLE_TOTAL - t,
  };
}

interface SignalBulbRefs {
  ewRed: THREE.MeshStandardMaterial[];
  ewAmber: THREE.MeshStandardMaterial[];
  ewGreen: THREE.MeshStandardMaterial[];
  nsRed: THREE.MeshStandardMaterial[];
  nsAmber: THREE.MeshStandardMaterial[];
  nsGreen: THREE.MeshStandardMaterial[];
}

function compassFromIncoming(inTx: number, inTz: number): 'NB' | 'SB' | 'EB' | 'WB' {
  if (Math.abs(inTz) >= Math.abs(inTx)) return inTz < 0 ? 'NB' : 'SB';
  return inTx > 0 ? 'EB' : 'WB';
}

const SignalizedIntersection: React.FC<{
  inter: IntersectionNode;
  phaseOffset: number;
  baseY: number;
  spatial: MapSpatialIndex;
}> = ({ inter, phaseOffset, baseY, spatial }) => {
  const registerCollision = useSimStore((s) => s.registerCollision);
  const bulbsRef = useRef<SignalBulbRefs>({
    ewRed: [],
    ewAmber: [],
    ewGreen: [],
    nsRed: [],
    nsAmber: [],
    nsGreen: [],
  });

  bulbsRef.current.ewRed = [];
  bulbsRef.current.ewAmber = [];
  bulbsRef.current.ewGreen = [];
  bulbsRef.current.nsRed = [];
  bulbsRef.current.nsAmber = [];
  bulbsRef.current.nsGreen = [];

  useFrame(({ clock }) => {
    const elapsed = clock.getElapsedTime();
    const state = computeSignalState(inter, elapsed, phaseOffset);
    liveWorldRefs.signals.set(inter.id, state);

    const flashOn = Math.floor(elapsed * 3.5) % 2 === 0;
    const applyAspect = (
      aspect: SignalAspect,
      reds: THREE.MeshStandardMaterial[],
      ambers: THREE.MeshStandardMaterial[],
      greens: THREE.MeshStandardMaterial[]
    ) => {
      const rOn = aspect === 'red';
      const aOn = aspect === 'amber';
      const gOn = aspect === 'green' || (aspect === 'flashing_green' && flashOn);
      reds.forEach((m) => (m.emissiveIntensity = rOn ? 3.2 : 0.06));
      ambers.forEach((m) => (m.emissiveIntensity = aOn ? 3.2 : 0.06));
      greens.forEach((m) => (m.emissiveIntensity = gOn ? 3.2 : 0.06));
    };

    applyAspect(state.ewAspect, bulbsRef.current.ewRed, bulbsRef.current.ewAmber, bulbsRef.current.ewGreen);
    applyAspect(state.nsAspect, bulbsRef.current.nsRed, bulbsRef.current.nsAmber, bulbsRef.current.nsGreen);
  });

  /**
   * TRUE GEOMETRIC CORNER BISECTOR PLACEMENT (Fixes Screenshots 1 & 6 — Downtown 45° streets & angled junctions!):
   * Computes exact sidewalk corners strictly BETWEEN actual outgoing road arms, pushes clear of ALL roads
   * & intersection aprons via spatial.pushOffRoads, and SKIPS any corner that cannot clear asphalt!
   */
  const heads = useMemo(() => {
    const arms = spatial.getConnectedArms(inter.id);
    const out: Array<{
      key: string;
      dir: 'EB' | 'WB' | 'NB' | 'SB';
      axis: 'ew' | 'ns';
      polePos: [number, number, number];
      rotY: number;
    }> = [];

    if (arms.length >= 2) {
      const sorted = [...arms].sort((a, b) => a.angle - b.angle);
      for (let i = 0; i < sorted.length && out.length < 4; i++) {
        const a0 = sorted[i];
        const a1 = sorted[(i + 1) % sorted.length];
        let gap = a1.angle - a0.angle;
        if (gap <= 0) gap += Math.PI * 2;
        if (gap < 0.65) continue; // Tight acute gore — never squeeze a pole inside a narrow merge!

        const midA = a0.angle + gap * 0.5;
        const maxHW = Math.max(a0.halfW, a1.halfW, 4.5);
        const cornerR = Math.max(
          inter.setback + 1.55,
          maxHW / Math.sin(Math.min(Math.PI / 2, gap * 0.5)) + 1.5
        );
        const candX = inter.x + Math.cos(midA) * cornerR;
        const candZ = inter.z + Math.sin(midA) * cornerR;
        const placed = spatial.pushOffRoads(candX, candZ, inter.x, inter.z, 1.0, 16);
        if (!placed.clear) continue;

        // Orient mast arm facing oncoming traffic along arm a0 (approaching from -a0.outT -> faces +a0.outT!)
        const inTx = -a0.outTx;
        const inTz = -a0.outTz;
        const axis: 'ew' | 'ns' = Math.abs(inTz) >= Math.abs(inTx) ? 'ns' : 'ew';
        const dir = compassFromIncoming(inTx, inTz);
        // Mesh mast arm extends along local -X, bulbs face local +Z -> orient local +Z toward approaching drivers (along a0.outT)!
        const rotY = Math.atan2(a0.outTx, a0.outTz);

        out.push({
          key: `arm_${i}`,
          dir,
          axis,
          polePos: [placed.x - inter.x, 0, placed.z - inter.z],
          rotY,
        });
      }
      return out;
    }

    // Fallback for tiny synthetic preset maps without arm links
    const offX = Math.max(inter.nsHalfW ?? inter.setback - 1, 5.0) + 1.4;
    const offZ = Math.max(inter.ewHalfW ?? inter.setback - 1, 5.0) + 1.4;
    const fallbacks: Array<{ key: string; dir: 'EB' | 'WB' | 'NB' | 'SB'; axis: 'ew' | 'ns'; sx: number; sz: number; rotY: number }> = [
      { key: 'eb', dir: 'EB', axis: 'ew', sx: 1, sz: 1, rotY: -Math.PI / 2 },
      { key: 'wb', dir: 'WB', axis: 'ew', sx: -1, sz: -1, rotY: Math.PI / 2 },
      { key: 'nb', dir: 'NB', axis: 'ns', sx: 1, sz: -1, rotY: 0 },
      { key: 'sb', dir: 'SB', axis: 'ns', sx: -1, sz: 1, rotY: Math.PI },
    ];
    for (const f of fallbacks) {
      const placed = spatial.pushOffRoads(inter.x + f.sx * offX, inter.z + f.sz * offZ, inter.x, inter.z, 1.0, 14);
      if (placed.clear) {
        out.push({
          key: f.key,
          dir: f.dir,
          axis: f.axis,
          polePos: [placed.x - inter.x, 0, placed.z - inter.z],
          rotY: f.rotY,
        });
      }
    }
    return out;
  }, [inter, spatial]);

  const getRestrictionSignKind = (dir: 'EB' | 'WB' | 'NB' | 'SB'): RoadSignKind | null => {
    const lr = inter.leftRestrictions?.[dir];
    if (lr) return 'no_left_turn';
    const rr = inter.rightRestrictions?.[dir];
    if (rr) return rr.toUpperCase().includes('NRTOR') ? 'no_right_on_red' : 'no_right_turn';
    return null;
  };

  return (
    <group position={[inter.x, baseY, inter.z]}>
      {heads.map((h) => {
        const signKind = getRestrictionSignKind(h.dir);
        return (
          <RigidBody
            key={h.key}
            type="fixed"
            position={h.polePos}
            rotation={[0, h.rotY, 0]}
            onCollisionEnter={() => registerCollision('交通燈柱')}
          >
            <CuboidCollider args={[0.18, 3.0, 0.18]} position={[0, 3.0, 0]} />
            <mesh position={[0, 2.9, 0]}>
              <cylinderGeometry args={[0.1, 0.14, 6.8, 8]} />
              <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.35} />
            </mesh>
            <mesh position={[-2.6, 5.95, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.07, 0.09, 5.2, 6]} />
              <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.35} />
            </mesh>
            {signKind && (
              <group position={[-1.55, 5.55, 0.12]}>
                <mesh>
                  <planeGeometry args={[0.92, 0.92]} />
                  <meshStandardMaterial map={getBCRoadSignTexture(signKind)} transparent roughness={0.35} />
                </mesh>
                <mesh position={[0, 0, -0.02]}>
                  <boxGeometry args={[0.88, 0.88, 0.02]} />
                  <meshStandardMaterial color="#94a3b8" roughness={0.5} />
                </mesh>
              </group>
            )}
            <group position={[-3.5, 5.65, 0.08]}>
              <mesh>
                <boxGeometry args={[0.72, 1.48, 0.08]} />
                <meshStandardMaterial color="#facc15" roughness={0.4} />
              </mesh>
              <mesh position={[0, 0, 0.06]}>
                <boxGeometry args={[0.52, 1.32, 0.22]} />
                <meshStandardMaterial color="#18181b" roughness={0.6} />
              </mesh>
              <mesh position={[0, 0.4, 0.19]}>
                <sphereGeometry args={[0.15, 10, 10]} />
                <meshStandardMaterial
                  ref={(mat) => {
                    if (mat) (h.axis === 'ew' ? bulbsRef.current.ewRed : bulbsRef.current.nsRed).push(mat);
                  }}
                  color="#7f1d1d"
                  emissive="#ef4444"
                  emissiveIntensity={0.08}
                />
              </mesh>
              <mesh position={[0, 0, 0.19]}>
                <sphereGeometry args={[0.15, 10, 10]} />
                <meshStandardMaterial
                  ref={(mat) => {
                    if (mat) (h.axis === 'ew' ? bulbsRef.current.ewAmber : bulbsRef.current.nsAmber).push(mat);
                  }}
                  color="#78350f"
                  emissive="#f59e0b"
                  emissiveIntensity={0.08}
                />
              </mesh>
              <mesh position={[0, -0.4, 0.19]}>
                <sphereGeometry args={[0.15, 10, 10]} />
                <meshStandardMaterial
                  ref={(mat) => {
                    if (mat) (h.axis === 'ew' ? bulbsRef.current.ewGreen : bulbsRef.current.nsGreen).push(mat);
                  }}
                  color="#14532d"
                  emissive="#22c55e"
                  emissiveIntensity={0.08}
                />
              </mesh>
            </group>
          </RigidBody>
        );
      })}
    </group>
  );
};

const StopSignIntersection: React.FC<{
  inter: IntersectionNode;
  baseY: number;
  spatial: MapSpatialIndex;
}> = ({ inter, baseY, spatial }) => {
  const stopTex = useMemo(() => getStopSignTexture(), []);
  const registerCollision = useSimStore((s) => s.registerCollision);

  /**
   * Places each STOP sign strictly on the RIGHT-HAND SIDEWALK of each controlled approaching arm,
   * facing directly toward the approaching driver with a metallic backing plate (never backwards "POTS"!).
   */
  const posts = useMemo(() => {
    const out: Array<{ key: string; pos: [number, number, number]; rotY: number }> = [];
    const arms = spatial.getConnectedArms(inter.id);
    const hasEW = inter.controlType === 'all_way_stop' || inter.stopAxis === 'ew';
    const hasNS = inter.controlType === 'all_way_stop' || inter.stopAxis === 'ns';

    for (let i = 0; i < arms.length; i++) {
      const arm = arms[i];
      // Skip one-way outgoing arms (no traffic approaches the intersection from them!)
      if (arm.road.oneway && arm.startsHere) continue;

      const armAxis: 'ns' | 'ew' = Math.abs(arm.outTz) >= Math.abs(arm.outTx) ? 'ns' : 'ew';
      if (armAxis === 'ew' && !hasEW) continue;
      if (armAxis === 'ns' && !hasNS) continue;

      // Approaching driver travels INWARD along (-outTx, -outTz); driver's RIGHT side is (outTz, -outTx)
      const rightX = arm.outTz;
      const rightZ = -arm.outTx;
      const anchorX = inter.x + arm.outTx * (inter.setback + 3.4);
      const anchorZ = inter.z + arm.outTz * (inter.setback + 3.4);
      const candX = anchorX + rightX * (arm.halfW + 1.15);
      const candZ = anchorZ + rightZ * (arm.halfW + 1.15);
      const placed = spatial.pushOffRoads(candX, candZ, anchorX, anchorZ, 0.85, 12);
      if (!placed.clear) continue;

      // Plane front (+Z) faces outward along (arm.outTx, arm.outTz) directly toward oncoming driver!
      const rotY = Math.atan2(arm.outTx, arm.outTz);
      out.push({
        key: `stop_${i}`,
        pos: [placed.x - inter.x, 0, placed.z - inter.z],
        rotY,
      });
    }
    return out;
  }, [inter, spatial]);

  return (
    <group position={[inter.x, baseY, inter.z]}>
      {posts.map((c) => (
        <RigidBody
          key={c.key}
          type="fixed"
          position={c.pos}
          rotation={[0, c.rotY, 0]}
          onCollisionEnter={() => registerCollision('STOP 路牌柱')}
        >
          <CuboidCollider args={[0.14, 1.35, 0.14]} position={[0, 1.35, 0]} />
          <mesh position={[0, 1.25, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 3.0, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
          </mesh>
          {/* Front STOP face (FrontSide ONLY — never mirrored "POTS" from behind!) */}
          <mesh position={[0, 2.45, 0.05]}>
            <planeGeometry args={[0.88, 0.88]} />
            <meshStandardMaterial map={stopTex} transparent side={THREE.FrontSide} roughness={0.4} />
          </mesh>
          {/* Solid octagonal aluminum backing plate visible from behind */}
          <mesh position={[0, 2.45, 0.035]} rotation={[Math.PI / 2, Math.PI / 8, 0]}>
            <cylinderGeometry args={[0.42, 0.42, 0.02, 8]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.55} roughness={0.5} />
          </mesh>
          {inter.controlType === 'all_way_stop' && (
            <mesh position={[0, 1.88, 0.045]}>
              <boxGeometry args={[0.56, 0.2, 0.02]} />
              <meshStandardMaterial color="#dc2626" />
            </mesh>
          )}
        </RigidBody>
      ))}
    </group>
  );
};

export const TrafficSignals3D: React.FC<TrafficSignals3DProps> = ({ mapData }) => {
  const mode = useSimStore((s) => s.mode);
  const enableHills = useSimStore((s) => s.settings.enableHills);
  const slopeIntensity = useSimStore((s) => s.settings.slopeIntensity);
  const slopeMult = enableHills ? slopeIntensity : 0;

  const spatial = useMemo(() => getMapSpatialIndex(mapData), [mapData]);
  const lastSamplePos = useRef({ x: 999999, z: 999999 });
  const [visibleInters, setVisibleInters] = useState<Array<{ inter: IntersectionNode; seed: number }>>(() =>
    spatial
      .queryIntersectionsInRadius(mapData.spawn.x, mapData.spawn.z, 260)
      .slice(0, 28)
      .map((inter, i) => ({ inter, seed: i }))
  );

  useEffect(() => {
    lastSamplePos.current = { x: 999999, z: 999999 };
  }, [mapData]);

  useFrame(({ clock }) => {
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;
    const elapsed = clock.getElapsedTime();

    const nearSignals = spatial.queryIntersectionsInRadius(px, pz, 480);
    for (let i = 0; i < nearSignals.length; i++) {
      const inter = nearSignals[i];
      if (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal') {
        const hash = Math.abs(Math.round(inter.x * 0.13 + inter.z * 0.29)) % 24;
        const offset = inter.id === 'i_bway_mac' ? 2 : hash;
        liveWorldRefs.signals.set(inter.id, computeSignalState(inter, elapsed, offset));
      }
    }

    if (Math.hypot(px - lastSamplePos.current.x, pz - lastSamplePos.current.z) < 28) return;
    lastSamplePos.current.x = px;
    lastSamplePos.current.z = pz;

    const near = spatial
      .queryIntersectionsInRadius(px, pz, 270)
      .map((inter) => ({ inter, d: Math.hypot(inter.x - px, inter.z - pz) }))
      .filter((x) => x.d < 270);
    near.sort((a, b) => a.d - b.d);
    setVisibleInters(
      near.slice(0, 28).map((n) => ({
        inter: n.inter,
        seed: Math.abs(Math.round(n.inter.x * 0.13 + n.inter.z * 0.29)) % 24,
      }))
    );
  });

  return (
    <group name="vancouver-traffic-signals">
      {visibleInters.map(({ inter, seed }) => {
        const baseY = getTerrainHeight(inter.x, inter.z, mode, slopeMult) + 0.19;
        if (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal') {
          const offset = inter.id === 'i_bway_mac' ? 2 : seed;
          return (
            <SignalizedIntersection
              key={inter.id}
              inter={inter}
              phaseOffset={offset}
              baseY={baseY}
              spatial={spatial}
            />
          );
        }
        if (inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop') {
          return (
            <StopSignIntersection key={inter.id} inter={inter} baseY={baseY} spatial={spatial} />
          );
        }
        return null;
      })}
    </group>
  );
};
