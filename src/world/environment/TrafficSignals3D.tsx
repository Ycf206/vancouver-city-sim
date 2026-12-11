import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { IntersectionNode, RoadMapData, RoadSignKind, SignalAspect, SignalPhaseState } from '../../types/map';
import { liveWorldRefs, useGameStore } from '../../store/useGameStore';
import { getBCRoadSignTexture, getStopSignTexture } from '../road/roadTextures';
import { getTerrainHeight } from '../utils/terrain';
import { getMapSpatialIndex, MapSpatialIndex } from '../utils/spatialIndex';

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
  slopeMult: number;
  spatial: MapSpatialIndex;
}> = ({ inter, phaseOffset, baseY, slopeMult, spatial }) => {
  const registerCollision = useGameStore((s) => s.registerCollision);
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
   * AUTHENTIC BC / VANCOUVER FAR-RIGHT TRAFFIC SIGNAL PLACEMENT (Fixes Screenshot 3!):
   * For EVERY approaching road arm (skipping exit-only one-way arms), places its traffic signal
   * pole strictly on the FAR-RIGHT sidewalk corner ahead of the approaching driver, with the
   * cantilever mast arm extending LEFTWARD over the driver's travel lanes and the 3-color signal
   * head facing directly back toward the approaching lanes!
   */
  const heads = useMemo(() => {
    const arms = spatial.getConnectedArms(inter.id);
    const out: Array<{
      key: string;
      dir: 'EB' | 'WB' | 'NB' | 'SB';
      axis: 'ew' | 'ns';
      polePos: [number, number, number];
      rotY: number;
      armLen: number;
      shareShaft: boolean;
    }> = [];

    if (arms.length >= 2) {
      // Step 1: Collect all clear geometric sidewalk corners strictly between adjacent road arms
      const sorted = [...arms].sort((a, b) => a.angle - b.angle);
      const corners: Array<{ x: number; z: number; ux: number; uz: number }> = [];
      for (let i = 0; i < sorted.length; i++) {
        const a0 = sorted[i];
        const a1 = sorted[(i + 1) % sorted.length];
        let gap = a1.angle - a0.angle;
        if (gap <= 0) gap += Math.PI * 2;
        if (gap < 0.58) continue;

        const midA = a0.angle + gap * 0.5;
        const maxHW = Math.max(a0.halfW, a1.halfW, 4.5);
        const cornerR = Math.max(
          inter.setback + 1.45,
          maxHW / Math.sin(Math.min(Math.PI / 2, gap * 0.5)) + 1.45
        );
        const candX = inter.x + Math.cos(midA) * cornerR;
        const candZ = inter.z + Math.sin(midA) * cornerR;
        const placed = spatial.pushOffRoads(candX, candZ, inter.x, inter.z, 1.0, 16);
        if (!placed.clear) continue;
        const dx = placed.x - inter.x;
        const dz = placed.z - inter.z;
        const mag = Math.hypot(dx, dz) || 1;
        corners.push({ x: placed.x, z: placed.z, ux: dx / mag, uz: dz / mag });
      }

      // Step 2: For each approaching arm, place its signal on the FAR-RIGHT corner!
      for (let i = 0; i < arms.length && out.length < 4; i++) {
        const arm = arms[i];
        // Skip one-way outgoing arms (no traffic approaches the intersection from an exit-only street)
        if (arm.road.oneway && arm.startsHere) continue;

        // Approaching driver travels INWARD along (-outTx, -outTz); driver's RIGHT side is (outTz, -outTx)
        const inTx = -arm.outTx;
        const inTz = -arm.outTz;
        const rightX = arm.outTz;
        const rightZ = -arm.outTx;

        // Ideal FAR-RIGHT corner direction (across intersection + on driver's right-hand side!)
        const idealRawX = inTx * 0.72 + rightX * 0.69;
        const idealRawZ = inTz * 0.72 + rightZ * 0.69;
        const idealMag = Math.hypot(idealRawX, idealRawZ) || 1;
        const idealX = idealRawX / idealMag;
        const idealZ = idealRawZ / idealMag;

        let chosenX: number | null = null;
        let chosenZ: number | null = null;
        let bestDot = -Infinity;

        for (let c = 0; c < corners.length; c++) {
          const cn = corners[c];
          const rightDot = cn.ux * rightX + cn.uz * rightZ;
          const farDot = cn.ux * inTx + cn.uz * inTz;
          if (rightDot < 0.15 || farDot < 0.05) continue;
          const score = cn.ux * idealX + cn.uz * idealZ;
          if (score > bestDot) {
            bestDot = score;
            chosenX = cn.x;
            chosenZ = cn.z;
          }
        }

        // T-junction fallback: synthesize exact far-right curb corner and clear asphalt
        if (chosenX === null || chosenZ === null) {
          const candX = inter.x + inTx * (inter.setback + 1.6) + rightX * (arm.halfW + 1.45);
          const candZ = inter.z + inTz * (inter.setback + 1.6) + rightZ * (arm.halfW + 1.45);
          const placed = spatial.pushOffRoads(candX, candZ, inter.x, inter.z, 1.0, 16);
          if (!placed.clear) continue;
          chosenX = placed.x;
          chosenZ = placed.z;
        }

        const relX = chosenX - inter.x;
        const relZ = chosenZ - inter.z;
        const poleDy = getTerrainHeight(chosenX, chosenZ, slopeMult) + 0.19 - baseY;
        const shareShaft = out.some(
          (prev) => Math.hypot(prev.polePos[0] - relX, prev.polePos[2] - relZ) < 1.2
        );

        const axis: 'ew' | 'ns' = Math.abs(inTz) >= Math.abs(inTx) ? 'ns' : 'ew';
        const dir = compassFromIncoming(inTx, inTz);
        // Local +Z faces directly back toward approaching driver (along arm.outT),
        // and local -X mast arm extends LEFTWARD from the far-right pole right over the driver's lanes!
        const rotY = Math.atan2(arm.outTx, arm.outTz);
        const armLen = Math.min(6.8, Math.max(4.2, arm.halfW * 0.72 + 1.9));

        out.push({
          key: `far_right_${i}`,
          dir,
          axis,
          polePos: [relX, poleDy, relZ],
          rotY,
          armLen,
          shareShaft,
        });
      }
      return out;
    }

    // Fallback for tiny synthetic preset maps without arm links (each on exact FAR-RIGHT corner!)
    const offX = Math.max(inter.nsHalfW ?? inter.setback - 1, 5.0) + 1.4;
    const offZ = Math.max(inter.ewHalfW ?? inter.setback - 1, 5.0) + 1.4;
    const fallbacks: Array<{ key: string; dir: 'EB' | 'WB' | 'NB' | 'SB'; axis: 'ew' | 'ns'; sx: number; sz: number; rotY: number }> = [
      { key: 'eb', dir: 'EB', axis: 'ew', sx: 1, sz: 1, rotY: -Math.PI / 2 },  // Far-Right = SE, faces West (-X)
      { key: 'wb', dir: 'WB', axis: 'ew', sx: -1, sz: -1, rotY: Math.PI / 2 }, // Far-Right = NW, faces East (+X)
      { key: 'nb', dir: 'NB', axis: 'ns', sx: 1, sz: -1, rotY: 0 },            // Far-Right = NE, faces South (+Z)
      { key: 'sb', dir: 'SB', axis: 'ns', sx: -1, sz: 1, rotY: Math.PI },      // Far-Right = SW, faces North (-Z)
    ];
    for (const f of fallbacks) {
      const placed = spatial.pushOffRoads(inter.x + f.sx * offX, inter.z + f.sz * offZ, inter.x, inter.z, 1.0, 14);
      if (placed.clear) {
        const poleDy = getTerrainHeight(placed.x, placed.z, slopeMult) + 0.19 - baseY;
        out.push({
          key: f.key,
          dir: f.dir,
          axis: f.axis,
          polePos: [placed.x - inter.x, poleDy, placed.z - inter.z],
          rotY: f.rotY,
          armLen: 5.2,
          shareShaft: false,
        });
      }
    }
    return out;
  }, [inter, spatial, slopeMult, baseY]);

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
        const primaryHeadX = -(h.armLen * 0.68);
        const signX = -(h.armLen * 0.34);
        return (
          <RigidBody
            key={h.key}
            type="fixed"
            position={h.polePos}
            rotation={[0, h.rotY, 0]}
            onCollisionEnter={() => registerCollision('交通燈柱')}
          >
            {!h.shareShaft && (
              <>
                <CuboidCollider args={[0.18, 3.0, 0.18]} position={[0, 3.0, 0]} />
                <mesh position={[0, 2.9, 0]}>
                  <cylinderGeometry args={[0.1, 0.14, 6.8, 8]} />
                  <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.35} />
                </mesh>
              </>
            )}
            {/* Horizontal cantilever mast arm extending leftward over the approaching travel lanes */}
            <mesh position={[-h.armLen / 2, 5.95, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.07, 0.09, h.armLen, 6]} />
              <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.35} />
            </mesh>
            {signKind && (
              <group position={[signX, 5.55, 0.12]}>
                <mesh>
                  <planeGeometry args={[0.92, 0.92]} />
                  <meshStandardMaterial map={getBCRoadSignTexture(signKind)} transparent side={THREE.FrontSide} roughness={0.35} />
                </mesh>
                <mesh position={[0, 0, -0.02]}>
                  <boxGeometry args={[0.88, 0.88, 0.02]} />
                  <meshStandardMaterial color="#94a3b8" roughness={0.5} />
                </mesh>
              </group>
            )}
            {/* Primary Overhead 3-Light Signal Head (centered over driver's right-hand travel lanes) */}
            <group position={[primaryHeadX, 5.65, 0.08]}>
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
            {/* BC Secondary Far-Right Pole-Mounted Auxiliary Signal Head (clearly visible on right curb!) */}
            <group position={[-0.45, 4.15, 0.14]} scale={[0.72, 0.72, 0.72]}>
              <mesh>
                <boxGeometry args={[0.56, 1.32, 0.22]} />
                <meshStandardMaterial color="#18181b" roughness={0.6} />
              </mesh>
              <mesh position={[0, 0.4, 0.14]}>
                <sphereGeometry args={[0.14, 8, 8]} />
                <meshStandardMaterial
                  ref={(mat) => {
                    if (mat) (h.axis === 'ew' ? bulbsRef.current.ewRed : bulbsRef.current.nsRed).push(mat);
                  }}
                  color="#7f1d1d"
                  emissive="#ef4444"
                  emissiveIntensity={0.08}
                />
              </mesh>
              <mesh position={[0, 0, 0.14]}>
                <sphereGeometry args={[0.14, 8, 8]} />
                <meshStandardMaterial
                  ref={(mat) => {
                    if (mat) (h.axis === 'ew' ? bulbsRef.current.ewAmber : bulbsRef.current.nsAmber).push(mat);
                  }}
                  color="#78350f"
                  emissive="#f59e0b"
                  emissiveIntensity={0.08}
                />
              </mesh>
              <mesh position={[0, -0.4, 0.14]}>
                <sphereGeometry args={[0.14, 8, 8]} />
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
  slopeMult: number;
  spatial: MapSpatialIndex;
}> = ({ inter, baseY, slopeMult, spatial }) => {
  const stopTex = useMemo(() => getStopSignTexture(), []);
  const registerCollision = useGameStore((s) => s.registerCollision);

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
      const poleDy = getTerrainHeight(placed.x, placed.z, slopeMult) + 0.19 - baseY;
      out.push({
        key: `stop_${i}`,
        pos: [placed.x - inter.x, poleDy, placed.z - inter.z],
        rotY,
      });
    }
    return out;
  }, [inter, spatial, slopeMult, baseY]);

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
  const enableHills = useGameStore((s) => s.settings.enableHills);
  const slopeIntensity = useGameStore((s) => s.settings.slopeIntensity);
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
        const baseY = getTerrainHeight(inter.x, inter.z, slopeMult) + 0.19;
        if (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal') {
          const offset = inter.id === 'i_bway_mac' ? 2 : seed;
          return (
            <SignalizedIntersection
              key={inter.id}
              inter={inter}
              phaseOffset={offset}
              baseY={baseY}
              slopeMult={slopeMult}
              spatial={spatial}
            />
          );
        }
        if (inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop') {
          return (
            <StopSignIntersection
              key={inter.id}
              inter={inter}
              baseY={baseY}
              slopeMult={slopeMult}
              spatial={spatial}
            />
          );
        }
        return null;
      })}
    </group>
  );
};
