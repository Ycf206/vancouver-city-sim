import React, { useMemo } from 'react';
import * as THREE from 'three';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { PARKING_BAYS } from '../../data/parkingLotData';
import { useSimStore } from '../../store/useSimStore';
import { StaticCarMesh } from './RoadNetwork3D';
import { getIntersectionAsphaltTexture } from '../../utils/roadTextures';
import { getTerrainHeight, getTerrainSlope } from '../../utils/terrain';

export const ParkingArena3D: React.FC = () => {
  const activeBay = useSimStore((s) => s.activeParkingBay);
  const parkingEval = useSimStore((s) => s.parkingEval);
  const enableHills = useSimStore((s) => s.settings.enableHills);
  const slopeIntensity = useSimStore((s) => s.settings.slopeIntensity);
  const registerCollision = useSimStore((s) => s.registerCollision);

  const slopeMult = enableHills ? slopeIntensity : 0;

  const asphaltTex = useMemo(() => {
    const t = getIntersectionAsphaltTexture().clone();
    t.repeat.set(16, 16);
    t.needsUpdate = true;
    return t;
  }, []);

  // Subdivided parking lot floor featuring a real 7.5% uphill slope at the Hill Park bay!
  const floorGeom = useMemo(() => {
    const geom = new THREE.PlaneGeometry(140, 140, 70, 70);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i) + 5;
      pos.setY(i, getTerrainHeight(vx, vz, 'parking', slopeMult));
    }
    geom.computeVertexNormals();
    return geom;
  }, [slopeMult]);

  return (
    <group name="icbc-parking-arena">
      {/* Asphalt Practice Lot Floor (with real uphill ramp on Hill Park bay!) */}
      <mesh geometry={floorGeom} position={[0, 0, 5]} receiveShadow>
        <meshStandardMaterial map={asphaltTex} roughness={0.88} />
      </mesh>

      {/* Perimeter Fence / Boundary Curbs (Solid Rapier Walls) */}
      {[
        { pos: [0, 0.5, -35] as [number, number, number], size: [96, 1, 1] as [number, number, number] },
        { pos: [0, 0.5, 45] as [number, number, number], size: [96, 1, 1] as [number, number, number] },
        { pos: [-48, 0.5, 5] as [number, number, number], size: [1, 1, 80] as [number, number, number] },
        { pos: [48, 0.5, 5] as [number, number, number], size: [1, 1, 80] as [number, number, number] },
      ].map((wall, idx) => (
        <RigidBody
          key={`fence_${idx}`}
          type="fixed"
          position={wall.pos}
          onCollisionEnter={() => registerCollision('場地圍欄')}
        >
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

        const baySlope = getTerrainSlope(bay.center.x, bay.center.z, 'parking', slopeMult);
        const bayPitchX = Math.atan(-baySlope.dhdz); // Faces North (-Z), so uphill toward -Z pitches nose up!

        return (
          <group key={bay.id}>
            {/* Target Parking Box Painted Lines + Translucent Glow Pad */}
            <group
              position={[bay.center.x, baySlope.height + 0.025, bay.center.z]}
              rotation={[bayPitchX, bay.rotationY, 0]}
            >
              <mesh rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[bay.width, bay.length]} />
                <meshStandardMaterial
                  color={borderColor}
                  transparent
                  opacity={isActive ? 0.25 : 0.09}
                  depthWrite={false}
                  polygonOffset
                  polygonOffsetFactor={-1}
                />
              </mesh>
              <mesh position={[-bay.width / 2, 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.14, bay.length + 0.14]} />
                <meshBasicMaterial color={borderColor} />
              </mesh>
              <mesh position={[bay.width / 2, 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.14, bay.length + 0.14]} />
                <meshBasicMaterial color={borderColor} />
              </mesh>
              <mesh position={[0, 0.008, -bay.length / 2]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[bay.width + 0.14, 0.14]} />
                <meshBasicMaterial color={borderColor} />
              </mesh>
              <mesh position={[0, 0.008, bay.length / 2]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[bay.width + 0.14, 0.14]} />
                <meshBasicMaterial color={borderColor} />
              </mesh>
            </group>

            {/* Bay Obstacles (Solid Rapier Colliders perched on terrain height!) */}
            {bay.obstacles.map((obs, oIdx) => {
              const oh = getTerrainHeight(obs.x, obs.z, 'parking', slopeMult);
              const obsSlope = getTerrainSlope(obs.x, obs.z, 'parking', slopeMult);
              const obsPitch = bay.type === 'hill' ? Math.atan(-obsSlope.dhdz) : 0;

              if (obs.kind === 'car') {
                return (
                  <RigidBody
                    key={`${bay.id}_obs_${oIdx}`}
                    type="fixed"
                    position={[obs.x, oh + 0.65, obs.z]}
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
                    position={[obs.x, oh + obs.height / 2, obs.z]}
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
              return (
                <RigidBody
                  key={`${bay.id}_obs_${oIdx}`}
                  type="fixed"
                  position={[obs.x, oh + obs.height / 2, obs.z]}
                  rotation={[obsPitch, obs.rotationY, 0]}
                  onCollisionEnter={() =>
                    registerCollision(obs.kind === 'curb_block' ? '路邊石 (Curb)' : '泊車圍牆')
                  }
                >
                  <CuboidCollider args={[obs.width / 2, obs.height / 2 + 0.35, obs.length / 2]} />
                  <mesh castShadow receiveShadow>
                    <boxGeometry args={[obs.width, obs.height, obs.length]} />
                    <meshStandardMaterial color={obs.color || '#94a3b8'} roughness={0.85} />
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
