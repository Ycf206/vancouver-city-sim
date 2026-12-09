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

/** Scenic Snow-Capped North Shore Mountain Range (Grouse, Crown, The Lions, Seymour) across Burrard Inlet */
const NorthShoreMountains: React.FC = () => (
  <group position={[2200, -15, -9400]}>
    {[
      { x: -5600, z: 400, r: 1700, h: 980, base: '#49647a', snow: true },
      { x: -3400, z: -200, r: 1900, h: 1280, base: '#3f5a70', snow: true },
      { x: -1100, z: 150, r: 2100, h: 1460, base: '#446179', snow: true },
      { x: 1350, z: -150, r: 1850, h: 1320, base: '#4a6880', snow: true },
      { x: 3700, z: 250, r: 1950, h: 1180, base: '#516f87', snow: true },
      { x: 6100, z: 450, r: 1750, h: 960, base: '#58768e', snow: false },
    ].map((m, i) => (
      <group key={i} position={[m.x, 0, m.z]}>
        {/* Forested Coast Mountain lower slope */}
        <mesh position={[0, m.h / 2, 0]}>
          <coneGeometry args={[m.r, m.h, 7]} />
          <meshStandardMaterial color={m.base} roughness={0.95} flatShading fog={false} />
        </mesh>
        {/* Alpine snow-dusted upper ridge */}
        {m.snow && (
          <mesh position={[0, m.h * 0.835, 0]}>
            <coneGeometry args={[m.r * 0.34, m.h * 0.34, 7]} />
            <meshStandardMaterial color="#e6f0f8" roughness={0.85} flatShading fog={false} />
          </mesh>
        )}
      </group>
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
        intensity={1.55}
        color="#fffbeb"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-95}
        shadow-camera-right={95}
        shadow-camera-top={95}
        shadow-camera-bottom={-95}
        shadow-camera-near={10}
        shadow-camera-far={260}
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
        <color attach="background" args={['#b8d8ee']} />
        <fog attach="fog" args={['#cde3f4', 240, 860]} />

        <Sky
          distance={2400}
          sunPosition={[120, 74, -90]}
          inclination={0.48}
          azimuth={0.22}
          turbidity={3.4}
          rayleigh={1.05}
        />

        {/* Crisp Pacific Northwest natural daylight */}
        <ambientLight intensity={0.68} color="#e8f3fc" />
        <hemisphereLight args={['#c7e7ff', '#4b5e4c', 0.68]} />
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
