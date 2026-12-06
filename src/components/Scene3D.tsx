import React, { Suspense } from 'react';
import { Canvas } from '@react-three/fiber';
import { Sky } from '@react-three/drei';
import { Physics } from '@react-three/rapier';
import { useSimStore } from '../store/useSimStore';
import { RoadNetwork3D } from './world/RoadNetwork3D';
import { Buildings3D } from './world/Buildings3D';
import { TrafficSignals3D } from './world/TrafficSignals3D';
import { TrafficAI3D } from './world/TrafficAI3D';
import { PedestriansCyclists3D } from './world/PedestriansCyclists3D';
import { ParkingArena3D } from './world/ParkingArena3D';
import { PlayerVehicle } from './vehicle/PlayerVehicle';

/** Subtle North Shore Mountain range backdrop (Grouse / Crown / Seymour) on the far northern horizon */
const NorthShoreMountains: React.FC = () => (
  <group position={[0, -5, -1450]}>
    {[
      { x: -750, r: 340, h: 240, color: '#58718a' },
      { x: -240, r: 420, h: 310, color: '#4d6780' },
      { x: 260, r: 390, h: 280, color: '#56728c' },
      { x: 760, r: 350, h: 225, color: '#617a94' },
    ].map((m, i) => (
      <mesh key={i} position={[m.x, m.h / 2, 0]}>
        <coneGeometry args={[m.r, m.h, 6]} />
        <meshStandardMaterial color={m.color} roughness={0.95} flatShading />
      </mesh>
    ))}
  </group>
);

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
        <directionalLight
          position={[85, 110, -65]}
          intensity={1.35}
          color="#fffbeb"
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-left={-120}
          shadow-camera-right={120}
          shadow-camera-top={120}
          shadow-camera-bottom={-120}
          shadow-camera-near={10}
          shadow-camera-far={300}
          shadow-bias={-0.0005}
        />

        <NorthShoreMountains />

        <Suspense fallback={null}>
          <Physics
            key={`${mode}_${activeMap.id}_${enableHills}_${slopeIntensity}`}
            gravity={[0, -9.81, 0]}
          >
            {mode === 'parking' ? (
              <ParkingArena3D />
            ) : (
              <>
                <RoadNetwork3D mapData={activeMap} />
                <Buildings3D buildings={activeMap.buildings} />
                <TrafficSignals3D intersections={activeMap.intersections} />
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
