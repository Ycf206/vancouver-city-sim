import React, { useMemo } from 'react';
import * as THREE from 'three';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { PARKING_BAYS } from '../../data/parkingLotData';
import { useSimStore } from '../../store/useSimStore';
import { StaticCarMesh } from './RoadNetwork3D';
import { getIntersectionAsphaltTexture } from '../../utils/roadTextures';

export const ParkingArena3D: React.FC = () => {
  const activeBay = useSimStore((s) => s.activeParkingBay);
  const parkingEval = useSimStore((s) => s.parkingEval);
  const registerCollision = useSimStore((s) => s.registerCollision);

  const asphaltTex = useMemo(() => {
    const t = getIntersectionAsphaltTexture().clone();
    t.repeat.set(16, 16);
    t.needsUpdate = true;
    return t;
  }, []);

  return (
    <group name="icbc-parking-arena">
      {/* Large Asphalt Practice Lot Floor */}
      <RigidBody type="fixed" name="parking-floor">
        <CuboidCollider args={[70, 0.5, 70]} position={[0, -0.5, 5]} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 5]} receiveShadow>
          <planeGeometry args={[140, 140]} />
          <meshStandardMaterial map={asphaltTex} roughness={0.88} />
        </mesh>
      </RigidBody>

      {/* Perimeter Fence / Boundary Curbs */}
      {[
        { pos: [0, 0.5, -35] as [number, number, number], size: [96, 1, 1] as [number, number, number] },
        { pos: [0, 0.5, 45] as [number, number, number], size: [96, 1, 1] as [number, number, number] },
        { pos: [-48, 0.5, 5] as [number, number, number], size: [1, 1, 80] as [number, number, number] },
        { pos: [48, 0.5, 5] as [number, number, number], size: [1, 1, 80] as [number, number, number] },
      ].map((wall, idx) => (
        <RigidBody key={`fence_${idx}`} type="fixed" position={wall.pos}>
          <CuboidCollider args={[wall.size[0] / 2, wall.size[1] / 2, wall.size[2] / 2]} />
          <mesh castShadow receiveShadow>
            <boxGeometry args={wall.size} />
            <meshStandardMaterial color="#475569" roughness={0.85} />
          </mesh>
        </RigidBody>
      ))}

      {/* Render all 4 ICBC Parking Bays */}
      {PARKING_BAYS.map((bay) => {
        const isActive = bay.id === activeBay.id;
        const borderColor = !isActive
          ? '#94a3b8'
          : parkingEval?.status === 'passed'
            ? '#22c55e'
            : parkingEval?.status === 'failed'
              ? '#ef4444'
              : parkingEval?.isCrossingLine
                ? '#f59e0b'
                : '#38bdf8';

        return (
          <group key={bay.id}>
            {/* Target Parking Box Painted Lines + Translucent Glow Pad */}
            <group position={[bay.center.x, 0.015, bay.center.z]} rotation={[0, bay.rotationY, 0]}>
              <mesh rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[bay.width, bay.length]} />
                <meshStandardMaterial
                  color={borderColor}
                  transparent
                  opacity={isActive ? 0.24 : 0.08}
                  depthWrite={false}
                  polygonOffset
                  polygonOffsetFactor={-1}
                />
              </mesh>
              {/* Crisp Painted Border Strips */}
              {/* Left line */}
              <mesh position={[-bay.width / 2, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.14, bay.length + 0.14]} />
                <meshBasicMaterial color={borderColor} />
              </mesh>
              {/* Right line */}
              <mesh position={[bay.width / 2, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.14, bay.length + 0.14]} />
                <meshBasicMaterial color={borderColor} />
              </mesh>
              {/* Front line */}
              <mesh position={[0, 0.005, -bay.length / 2]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[bay.width + 0.14, 0.14]} />
                <meshBasicMaterial color={borderColor} />
              </mesh>
              {/* Rear line */}
              <mesh position={[0, 0.005, bay.length / 2]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[bay.width + 0.14, 0.14]} />
                <meshBasicMaterial color={borderColor} />
              </mesh>
            </group>

            {/* Bay Obstacles (Neighbor Cars, Curbs, Walls, Safety Cones) */}
            {bay.obstacles.map((obs, oIdx) => {
              if (obs.kind === 'car') {
                return (
                  <RigidBody
                    key={`${bay.id}_obs_${oIdx}`}
                    type="fixed"
                    position={[obs.x, 0.65, obs.z]}
                    rotation={[0, obs.rotationY, 0]}
                    onCollisionEnter={() => registerCollision('泊車鄰車')}
                  >
                    <CuboidCollider args={[obs.width / 2, obs.height / 2, obs.length / 2]} />
                    <StaticCarMesh color={obs.color || '#64748b'} />
                  </RigidBody>
                );
              }
              if (obs.kind === 'cone') {
                return (
                  <RigidBody
                    key={`${bay.id}_obs_${oIdx}`}
                    type="fixed"
                    position={[obs.x, obs.height / 2, obs.z]}
                    onCollisionEnter={() => registerCollision('泊車雪糕筒')}
                  >
                    <CuboidCollider args={[0.18, obs.height / 2, 0.18]} />
                    <group>
                      <mesh position={[0, -obs.height / 2 + 0.03, 0]}>
                        <boxGeometry args={[0.42, 0.06, 0.42]} />
                        <meshStandardMaterial color="#1e293b" />
                      </mesh>
                      <mesh castShadow>
                        <coneGeometry args={[0.17, obs.height, 10]} />
                        <meshStandardMaterial color="#f97316" roughness={0.4} />
                      </mesh>
                      <mesh position={[0, 0.08, 0]}>
                        <cylinderGeometry args={[0.09, 0.115, 0.12, 10]} />
                        <meshStandardMaterial color="#f8fafc" emissive="#ffffff" emissiveIntensity={0.25} />
                      </mesh>
                    </group>
                  </RigidBody>
                );
              }
              // Curb or Wall
              return (
                <RigidBody
                  key={`${bay.id}_obs_${oIdx}`}
                  type="fixed"
                  position={[obs.x, obs.height / 2, obs.z]}
                  rotation={[0, obs.rotationY, 0]}
                  onCollisionEnter={() =>
                    registerCollision(obs.kind === 'curb_block' ? '路邊石 (Curb)' : '泊車圍牆')
                  }
                >
                  <CuboidCollider args={[obs.width / 2, obs.height / 2, obs.length / 2]} />
                  <mesh castShadow receiveShadow>
                    <boxGeometry args={[obs.width, obs.height, obs.length]} />
                    <meshStandardMaterial
                      color={obs.color || '#94a3b8'}
                      roughness={0.85}
                    />
                  </mesh>
                </RigidBody>
              );
            })}
          </group>
        );
      })}
    </group>
  );
};
