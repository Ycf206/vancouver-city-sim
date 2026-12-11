import React, { Suspense, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { Sky, Stars } from '@react-three/drei';
import { Physics } from '@react-three/rapier';
import { liveWorldRefs, useGameStore } from '../store/useGameStore';
import { RoadNetwork3D } from './road/RoadNetwork3D';
import { Buildings3D } from './environment/Buildings3D';
import { TrafficSignals3D } from './environment/TrafficSignals3D';
import { Hospitals3D } from './environment/Hospitals3D';
import { SkyTrain3D } from './environment/SkyTrain3D';
import { StealableVehicles3D } from './environment/StealableVehicles3D';
import { PlayerController } from '../player/PlayerController';

/** Scenic Snow-Capped North Shore Mountain Range (Grouse, Crown, The Lions, Seymour) across Burrard Inlet */
const NorthShoreMountains: React.FC<{ nightFactor: number }> = ({ nightFactor }) => {
  const baseTint = nightFactor > 0.65 ? '#26354a' : nightFactor > 0.3 ? '#5a6073' : '#58748b';
  const snowTint = nightFactor > 0.65 ? '#5b7294' : nightFactor > 0.3 ? '#e6c0aa' : '#edf5fc';
  return (
    <group position={[2200, -15, -9400]}>
      {[
        { x: -5600, z: 400, r: 1700, h: 980, snow: true },
        { x: -3400, z: -200, r: 1900, h: 1280, snow: true },
        { x: -1100, z: 150, r: 2100, h: 1460, snow: true },
        { x: 1350, z: -150, r: 1850, h: 1320, snow: true },
        { x: 3700, z: 250, r: 1950, h: 1180, snow: true },
        { x: 6100, z: 450, r: 1750, h: 960, snow: false },
      ].map((m, i) => (
        <group key={i} position={[m.x, 0, m.z]}>
          <mesh position={[0, m.h / 2, 0]}>
            <coneGeometry args={[m.r, m.h, 8]} />
            <meshStandardMaterial color={baseTint} roughness={0.95} flatShading fog={false} />
          </mesh>
          {m.snow && (
            <mesh position={[0, m.h * 0.835, 0]}>
              <coneGeometry args={[m.r * 0.34, m.h * 0.34, 8]} />
              <meshStandardMaterial color={snowTint} roughness={0.85} flatShading fog={false} />
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
};

/**
 * Dynamic sun/moon directional light that follows the player across City of Vancouver
 * and matches real-time lighting angles, colors, and intensity.
 */
const FollowSunLight: React.FC<{
  sunPosition: [number, number, number];
  color: string;
  intensity: number;
}> = ({ sunPosition, color, intensity }) => {
  const lightRef = useRef<THREE.DirectionalLight>(null);
  const targetRef = useRef<THREE.Object3D>(null);
  const lastSnap = useRef({ x: NaN, z: NaN, sx: NaN, sy: NaN });

  useFrame(() => {
    const light = lightRef.current;
    const target = targetRef.current;
    if (!light || !target) return;

    const sx = Math.round(liveWorldRefs.playerPos.x / 8) * 8;
    const sz = Math.round(liveWorldRefs.playerPos.z / 8) * 8;
    if (
      sx !== lastSnap.current.x ||
      sz !== lastSnap.current.z ||
      sunPosition[0] !== lastSnap.current.sx ||
      sunPosition[1] !== lastSnap.current.sy
    ) {
      lastSnap.current = { x: sx, z: sz, sx: sunPosition[0], sy: sunPosition[1] };
      const sy = liveWorldRefs.playerPos.y || 0;
      const len = Math.hypot(sunPosition[0], sunPosition[1], sunPosition[2]) || 1;
      const ox = (sunPosition[0] / len) * 125;
      const oy = Math.max(38, (sunPosition[1] / len) * 125);
      const oz = (sunPosition[2] / len) * 125;
      light.position.set(sx + ox, sy + oy, sz + oz);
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
        intensity={intensity}
        color={color}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-95}
        shadow-camera-right={95}
        shadow-camera-top={95}
        shadow-camera-bottom={-95}
        shadow-camera-near={10}
        shadow-camera-far={270}
        shadow-bias={-0.0005}
      />
    </>
  );
};

export const Scene3D: React.FC = () => {
  const activeMap = useGameStore((s) => s.activeMap);
  const enableHills = useGameStore((s) => s.settings.enableHills);
  const slopeIntensity = useGameStore((s) => s.settings.slopeIntensity);
  const cameraFov = useGameStore((s) => s.settings.cameraFov);
  const dayNight = useGameStore((s) => s.dayNight);
  const refreshDayNight = useGameStore((s) => s.refreshDayNight);

  // Tick GTA-speed day/night cycle every 1 second (2 real sec = 1 GTA min)
  useEffect(() => {
    refreshDayNight();
    const timer = window.setInterval(() => refreshDayNight(), 1000);
    return () => window.clearInterval(timer);
  }, [refreshDayNight]);

  return (
    <div className="fixed inset-0 w-full h-full touch-none">
      <Canvas
        shadows
        dpr={[1, 1.5]}
        camera={{ fov: cameraFov, near: 0.12, far: 2000 }}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.08,
        }}
      >
        <color attach="background" args={[dayNight.skyColor]} />
        <fog attach="fog" args={[dayNight.fogColor, 260, 920]} />

        {dayNight.showSkyDome && (
          <Sky
            distance={2400}
            sunPosition={dayNight.sunPosition}
            inclination={dayNight.skyInclination}
            azimuth={dayNight.skyAzimuth}
            turbidity={dayNight.skyTurbidity}
            rayleigh={dayNight.skyRayleigh}
          />
        )}

        {dayNight.starOpacity > 0.05 && (
          <Stars
            radius={620}
            depth={180}
            count={2400}
            factor={4.2}
            saturation={0.25}
            fade
            speed={0.4}
          />
        )}

        {/* Real-Time Pacific Northwest Lighting (Dawn / Day / Sunset / Night) */}
        <ambientLight intensity={dayNight.ambientIntensity} color={dayNight.ambientColor} />
        <hemisphereLight
          args={[dayNight.hemiSkyColor, dayNight.hemiGroundColor, dayNight.hemiIntensity]}
        />
        <FollowSunLight
          sunPosition={dayNight.sunPosition}
          color={dayNight.dirLightColor}
          intensity={dayNight.dirLightIntensity}
        />

        <NorthShoreMountains nightFactor={dayNight.nightFactor} />

        <Suspense fallback={null}>
          <Physics
            key={`vancouver_${activeMap.id}_${enableHills}_${slopeIntensity}`}
            gravity={[0, -9.81, 0]}
            timeStep="vary"
            updatePriority={0}
          >
            <RoadNetwork3D mapData={activeMap} />
            <Buildings3D mapData={activeMap} />
            <Hospitals3D mapData={activeMap} />
            <SkyTrain3D mapData={activeMap} />
            <StealableVehicles3D mapData={activeMap} />
            <TrafficSignals3D mapData={activeMap} />
            <PlayerController />
          </Physics>
        </Suspense>
      </Canvas>
    </div>
  );
};
