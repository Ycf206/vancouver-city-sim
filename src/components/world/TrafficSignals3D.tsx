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

/**
 * Computes exact sidewalk corner coordinates for an intersection pole (Signal or Stop Sign)
 * using road-width-aware ewHalfW/nsHalfW + spatial.pushOffRoads so ZERO poles EVER stand
 * on asphalt or green bike lanes!
 */
function placeCornerOnSidewalk(
  inter: IntersectionNode,
  signX: 1 | -1,
  signZ: 1 | -1,
  spatial: MapSpatialIndex,
  extraSetback = 1.2
): [number, number] {
  const offX = Math.max(inter.nsHalfW ?? inter.setback - 1.5, 4.5) + extraSetback;
  const offZ = Math.max(inter.ewHalfW ?? inter.setback - 1.5, 4.5) + extraSetback;
  const candX = inter.x + signX * offX;
  const candZ = inter.z + signZ * offZ;
  const pushed = spatial.pushOffRoads(candX, candZ, inter.x, inter.z, 0.85, 11);
  return [pushed.x - inter.x, pushed.z - inter.z];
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

  const heads = useMemo(() => {
    const specs: Array<{ key: string; dir: 'EB' | 'WB' | 'NB' | 'SB'; axis: 'ew' | 'ns'; sx: 1 | -1; sz: 1 | -1; rotY: number }> = [
      { key: 'eb', dir: 'EB', axis: 'ew', sx: 1, sz: 1, rotY: -Math.PI / 2 },
      { key: 'wb', dir: 'WB', axis: 'ew', sx: -1, sz: -1, rotY: Math.PI / 2 },
      { key: 'nb', dir: 'NB', axis: 'ns', sx: 1, sz: -1, rotY: 0 },
      { key: 'sb', dir: 'SB', axis: 'ns', sx: -1, sz: 1, rotY: Math.PI },
    ];
    return specs.map((s) => {
      const [lx, lz] = placeCornerOnSidewalk(inter, s.sx, s.sz, spatial, 1.15);
      return { ...s, polePos: [lx, 0, lz] as [number, number, number] };
    });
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
              <mesh position={[-1.55, 5.55, 0.12]}>
                <planeGeometry args={[0.92, 0.92]} />
                <meshStandardMaterial
                  map={getBCRoadSignTexture(signKind)}
                  transparent
                  side={THREE.DoubleSide}
                  roughness={0.35}
                />
              </mesh>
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

  // Every STOP sign pole is placed strictly ON THE CONCRETE SIDEWALK corner behind the curb!
  const corners = useMemo(() => {
    const out: Array<{ key: string; pos: [number, number, number]; rotY: number }> = [];
    const hasEW = inter.controlType === 'all_way_stop' || inter.stopAxis === 'ew';
    const hasNS = inter.controlType === 'all_way_stop' || inter.stopAxis === 'ns';

    if (hasEW) {
      const [lx1, lz1] = placeCornerOnSidewalk(inter, -1, 1, spatial, 1.35);
      const [lx2, lz2] = placeCornerOnSidewalk(inter, 1, -1, spatial, 1.35);
      out.push({ key: 'ew_eb', pos: [lx1, 0, lz1], rotY: -Math.PI / 2 });
      out.push({ key: 'ew_wb', pos: [lx2, 0, lz2], rotY: Math.PI / 2 });
    }
    if (hasNS) {
      const [lx3, lz3] = placeCornerOnSidewalk(inter, -1, -1, spatial, 1.35);
      const [lx4, lz4] = placeCornerOnSidewalk(inter, 1, 1, spatial, 1.35);
      out.push({ key: 'ns_sb', pos: [lx3, 0, lz3], rotY: Math.PI });
      out.push({ key: 'ns_nb', pos: [lx4, 0, lz4], rotY: 0 });
    }
    return out;
  }, [inter, spatial]);

  return (
    <group position={[inter.x, baseY, inter.z]}>
      {corners.map((c) => (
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
          <mesh position={[0, 2.45, 0.045]}>
            <planeGeometry args={[0.88, 0.88]} />
            <meshStandardMaterial map={stopTex} transparent side={THREE.DoubleSide} roughness={0.4} />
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

/**
 * Spatial-hashed Traffic Signals & STOP Signs:
 * O(1) lookup of closest 28 intersections within 270m of player across all 5,979 City of Vancouver intersections!
 */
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

    // Update signal phase states for all nearby intersections (for HUD mini-map, AI cars & ICBC evaluator!)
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
