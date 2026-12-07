import React, { Suspense, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { Sky } from '@react-three/drei';
import { Physics } from '@react-three/rapier';
import { liveWorldRefs, useSimStore } from '../store/useSimStore';
import { RoadNetwork3D } from './world/RoadNetwork3D';
import { Buildings3D } from './world/Buildings3D';
import { TrafficSignals3D } from './world/TrafficSignals3D';
import { TrafficAI3D } from './world/TrafficAI3D';
import { PedestriansCyclists3D } from './world/PedestriansCyclists3D';
import { ParkingArena3D } from './world/ParkingArena3D';
import { PlayerVehicle } from './vehicle/PlayerVehicle';

/** Subtle North Shore Mountain range backdrop (Grouse / Crown / Seymour) far across Burrard Inlet */
const NorthShoreMountains: React.FC = () => (
  <group position={[1800, -10, -9600]}>
    {[
      { x: -3800, r: 1400, h: 860, color: '#58718a' },
      { x: -1200, r: 1700, h: 1120, color: '#4d6780' },
      { x: 1500, r: 1550, h: 980, color: '#56728c' },
      { x: 4200, r: 1450, h: 820, color: '#617a94' },
    ].map((m, i) => (
      <mesh key={i} position={[m.x, m.h / 2, 0]}>
        <coneGeometry args={[m.r, m.h, 6]} />
        <meshStandardMaterial color={m.color} roughness={0.95} flatShading />
      </mesh>
    ))}
  </group>
);

/**
 * Lightweight directional sunlight that follows the player across the full 15km City of Vancouver,
 * quantized to 8m steps to eliminate shadow shimmer while using a fast 1024x1024 shadow map.
 */
const FollowSunLight: React.FC = () => {
  const lightRef = useRef<THREE.DirectionalLight>(null);
  const targetRef = useRef<THREE.Object3D>(null);
  const lastSnap = useRef({ x: NaN, z: NaN });

  useFrame(() => {
    const light = lightRef.current;
    const target = targetRef.current;
    if (!light || !target) return;

    const sx = Math.round(liveWorldRefs.playerPos.x / 8) * 8;
    const sz = Math.round(liveWorldRefs.playerPos.z / 8) * 8;
    if (sx !== lastSnap.current.x || sz !== lastSnap.current.z) {
      lastSnap.current.x = sx;
      lastSnap.current.z = sz;
      const sy = liveWorldRefs.playerPos.y || 0;
      light.position.set(sx + 70, sy + 95, sz - 55);
      target.position.set(sx, sy, sz);
      target.updateMatrixWorld();
      light.target = target;
    }
  });

  return (
    <>
      <object3D ref={targetRef} />
      <directionalLight
        ref={lightRef}
        position={[70, 95, -55]}
        intensity={1.35}
        color="#fffbeb"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-85}
        shadow-camera-right={85}
        shadow-camera-top={85}
        shadow-camera-bottom={-85}
        shadow-camera-near={10}
        shadow-camera-far={240}
        shadow-bias={-0.0005}
      />
    </>
  );
};

export const Scene3D: React.FC = () => {
  const mode = useSimStore((s) => s.mode);
  const activeMap = useSimStore((s) => s.activeMap);
  const enableHills = useSimStore((s) => s.settings.enableHills);
  const slopeIntensity = useSimStore((s) => s.settings.slopeIntensity);
  const cameraFov = useSimStore((s) => s.settings.cameraFov);

  return (
    <div className="fixed inset-0 w-full h-full">
      <Canvas
        shadows
        dpr={[1, 1.5]}
        camera={{ fov: cameraFov, near: 0.12, far: 2000 }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
      >
        <color attach="background" args={['#b8d4ea']} />
        <fog attach="fog" args={['#c8dff0', 170, 620]} />

        <Sky
          distance={1800}
          sunPosition={[110, 68, -85]}
          inclination={0.48}
          azimuth={0.22}
          turbidity={4.2}
          rayleigh={1.15}
        />

        {/* Pacific Northwest natural daylight */}
        <ambientLight intensity={0.62} color="#e2effa" />
        <hemisphereLight args={['#bae6fd', '#334155', 0.55]} />
        <FollowSunLight />

        <NorthShoreMountains />

        <Suspense fallback={null}>
          {/* timeStep="vary" guarantees 1:1 synchronized physics & camera stepping every display frame (zero choppy stutter!) */}
          <Physics
            key={`${mode === 'freedrive' ? 'vancouver' : mode}_${activeMap.id}_${enableHills}_${slopeIntensity}`}
            gravity={[0, -9.81, 0]}
            timeStep="vary"
            updatePriority={0}
          >
            {mode === 'parking' ? (
              <ParkingArena3D />
            ) : (
              <>
                <RoadNetwork3D mapData={activeMap} />
                <Buildings3D mapData={activeMap} />
                <TrafficSignals3D mapData={activeMap} />
                <TrafficAI3D mapData={activeMap} />
                <PedestriansCyclists3D mapData={activeMap} />
              </>
            )}
            <PlayerVehicle />
          </Physics>
        </Suspense>
      </Canvas>
    </div>
  );
};
