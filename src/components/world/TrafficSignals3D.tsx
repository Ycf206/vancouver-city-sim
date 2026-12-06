import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { IntersectionNode, SignalAspect, SignalPhaseState } from '../../types/map';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { getStopSignTexture } from '../../utils/roadTextures';
import { getTerrainHeight } from '../../utils/terrain';

interface TrafficSignals3DProps {
  intersections: IntersectionNode[];
}

const CYCLE_TOTAL = 42; // 16s NS green + 3.5s amber + 1.5s all-red + 16s EW green + 3.5s amber + 1.5s all-red

function computeSignalState(inter: IntersectionNode, elapsed: number, phaseOffset: number): SignalPhaseState {
  if (inter.controlType === 'pedestrian_signal') {
    // Iconic Vancouver Pedestrian-Controlled Flashing Green on EW (Broadway)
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

  // Standard 4-way full-actuated Vancouver traffic signal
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

const SignalizedIntersection: React.FC<{
  inter: IntersectionNode;
  phaseOffset: number;
  baseY: number;
}> = ({ inter, phaseOffset, baseY }) => {
  const registerCollision = useSimStore((s) => s.registerCollision);
  const bulbsRef = useRef<SignalBulbRefs>({
    ewRed: [],
    ewAmber: [],
    ewGreen: [],
    nsRed: [],
    nsAmber: [],
    nsGreen: [],
  });

  // Reset arrays before render collects refs cleanly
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

  const off = inter.setback - 0.5;
  // 4 Vancouver mast-arm signal heads positioned on far-side corners facing oncoming drivers:
  // Eastbound traffic (+X) sees signal on SE corner facing West (-X) -> rotY = -PI/2
  // Westbound traffic (-X) sees signal on NW corner facing East (+X) -> rotY = +PI/2
  // Southbound traffic (+Z) sees signal on SW corner facing North (-Z) -> rotY = PI
  // Northbound traffic (-Z) sees signal on NE corner facing South (+Z) -> rotY = 0
  const heads: Array<{
    key: string;
    axis: 'ew' | 'ns';
    polePos: [number, number, number];
    rotY: number;
  }> = [
    { key: 'eb', axis: 'ew', polePos: [off, 0, off], rotY: -Math.PI / 2 },
    { key: 'wb', axis: 'ew', polePos: [-off, 0, -off], rotY: Math.PI / 2 },
    { key: 'nb', axis: 'ns', polePos: [off, 0, -off], rotY: 0 },
    { key: 'sb', axis: 'ns', polePos: [-off, 0, off], rotY: Math.PI },
  ];

  return (
    <group position={[inter.x, baseY, inter.z]}>
      {heads.map((h) => (
        <RigidBody
          key={h.key}
          type="fixed"
          position={h.polePos}
          rotation={[0, h.rotY, 0]}
          onCollisionEnter={() => registerCollision('交通燈柱')}
        >
          <CuboidCollider args={[0.18, 3.0, 0.18]} position={[0, 3.0, 0]} />
          {/* Vertical galvanized signal pole */}
          <mesh position={[0, 3.1, 0]} castShadow>
            <cylinderGeometry args={[0.1, 0.14, 6.2, 8]} />
            <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.35} />
          </mesh>
          {/* Overhead horizontal mast arm extending over travel lanes */}
          <mesh position={[-2.4, 5.95, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.07, 0.09, 4.9, 8]} />
            <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.35} />
          </mesh>

          {/* Overhead Primary Signal Head (Classic Vancouver Yellow Backboard!) */}
          <group position={[-3.3, 5.65, 0.08]}>
            {/* Yellow reflective backboard */}
            <mesh>
              <boxGeometry args={[0.72, 1.48, 0.08]} />
              <meshStandardMaterial color="#facc15" roughness={0.4} />
            </mesh>
            {/* Black housing */}
            <mesh position={[0, 0, 0.06]}>
              <boxGeometry args={[0.52, 1.32, 0.22]} />
              <meshStandardMaterial color="#18181b" roughness={0.6} />
            </mesh>
            {/* Red Lens */}
            <mesh position={[0, 0.4, 0.19]}>
              <sphereGeometry args={[0.15, 12, 12]} />
              <meshStandardMaterial
                ref={(mat) => {
                  if (mat) (h.axis === 'ew' ? bulbsRef.current.ewRed : bulbsRef.current.nsRed).push(mat);
                }}
                color="#7f1d1d"
                emissive="#ef4444"
                emissiveIntensity={0.08}
              />
            </mesh>
            {/* Amber Lens */}
            <mesh position={[0, 0, 0.19]}>
              <sphereGeometry args={[0.15, 12, 12]} />
              <meshStandardMaterial
                ref={(mat) => {
                  if (mat) (h.axis === 'ew' ? bulbsRef.current.ewAmber : bulbsRef.current.nsAmber).push(mat);
                }}
                color="#78350f"
                emissive="#f59e0b"
                emissiveIntensity={0.08}
              />
            </mesh>
            {/* Green Lens */}
            <mesh position={[0, -0.4, 0.19]}>
              <sphereGeometry args={[0.15, 12, 12]} />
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

          {/* Secondary Pole-Mounted Head at eye level */}
          <group position={[0.18, 3.2, 0.12]}>
            <mesh>
              <boxGeometry args={[0.42, 1.05, 0.18]} />
              <meshStandardMaterial color="#18181b" roughness={0.6} />
            </mesh>
            <mesh position={[0, 0.31, 0.11]}>
              <sphereGeometry args={[0.11, 10, 10]} />
              <meshStandardMaterial
                ref={(mat) => {
                  if (mat) (h.axis === 'ew' ? bulbsRef.current.ewRed : bulbsRef.current.nsRed).push(mat);
                }}
                color="#7f1d1d"
                emissive="#ef4444"
                emissiveIntensity={0.08}
              />
            </mesh>
            <mesh position={[0, 0, 0.11]}>
              <sphereGeometry args={[0.11, 10, 10]} />
              <meshStandardMaterial
                ref={(mat) => {
                  if (mat) (h.axis === 'ew' ? bulbsRef.current.ewAmber : bulbsRef.current.nsAmber).push(mat);
                }}
                color="#78350f"
                emissive="#f59e0b"
                emissiveIntensity={0.08}
              />
            </mesh>
            <mesh position={[0, -0.31, 0.11]}>
              <sphereGeometry args={[0.11, 10, 10]} />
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
      ))}
    </group>
  );
};

const StopSignIntersection: React.FC<{ inter: IntersectionNode; baseY: number }> = ({ inter, baseY }) => {
  const stopTex = useMemo(() => getStopSignTexture(), []);
  const registerCollision = useSimStore((s) => s.registerCollision);
  const off = inter.setback + 0.8;

  const corners: Array<{ key: string; pos: [number, number, number]; rotY: number }> = [];
  const hasEW = inter.controlType === 'all_way_stop' || inter.stopAxis === 'ew';
  const hasNS = inter.controlType === 'all_way_stop' || inter.stopAxis === 'ns';

  if (hasEW) {
    // Facing Eastbound approaches (placed on SW near corner facing West -X)
    corners.push({ key: 'ew_eb', pos: [-off, 0, off], rotY: -Math.PI / 2 });
    // Facing Westbound approaches (placed on NE near corner facing East +X)
    corners.push({ key: 'ew_wb', pos: [off, 0, -off], rotY: Math.PI / 2 });
  }
  if (hasNS) {
    // Facing Southbound approaches (NW corner facing North -Z)
    corners.push({ key: 'ns_sb', pos: [-off, 0, -off], rotY: Math.PI });
    // Facing Northbound approaches (SE corner facing South +Z)
    corners.push({ key: 'ns_nb', pos: [off, 0, off], rotY: 0 });
  }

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
          <mesh position={[0, 1.35, 0]} castShadow>
            <cylinderGeometry args={[0.04, 0.04, 2.7, 6]} />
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

export const TrafficSignals3D: React.FC<TrafficSignals3DProps> = ({ intersections }) => {
  const mode = useSimStore((s) => s.mode);
  const enableHills = useSimStore((s) => s.settings.enableHills);
  const slopeIntensity = useSimStore((s) => s.settings.slopeIntensity);
  const slopeMult = enableHills ? slopeIntensity : 0;

  return (
    <group name="vancouver-traffic-signals">
      {intersections.map((inter, idx) => {
        const baseY = getTerrainHeight(inter.x, inter.z, mode, slopeMult) + 0.15;
        if (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal') {
          const offset = inter.id === 'i_bway_mac' ? 2 : (idx * 7) % 24;
          return <SignalizedIntersection key={inter.id} inter={inter} phaseOffset={offset} baseY={baseY} />;
        }
        if (inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop') {
          return <StopSignIntersection key={inter.id} inter={inter} baseY={baseY} />;
        }
        return null;
      })}
    </group>
  );
};
