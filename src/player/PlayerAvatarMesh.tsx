import React, { useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { liveWorldRefs, useGameStore } from '../store/useGameStore';

/**
 * 3D Playable Character Avatar for GTA-style on-foot exploration across Vancouver.
 * Automatically animates walking, sprinting, idle breathing, and jumping poses in 3rd-person view.
 */
export const PlayerAvatarMesh: React.FC = () => {
  const controlMode = useGameStore((s) => s.controlMode);
  const onFootCameraMode = useGameStore((s) => s.onFootCameraMode);

  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    const root = rootRef.current;
    if (!root) return;

    const visible = controlMode === 'on_foot' && onFootCameraMode === 'third_person';
    root.visible = visible;
    if (!visible) return;

    root.position.set(
      liveWorldRefs.avatarPos.x,
      liveWorldRefs.avatarPos.y,
      liveWorldRefs.avatarPos.z
    );
    root.rotation.set(0, liveWorldRefs.avatarRotY, 0);

    const speed = liveWorldRefs.avatarMoveSpeed;
    const grounded = liveWorldRefs.avatarGrounded;
    const cycle = liveWorldRefs.avatarWalkCycle;

    if (!grounded) {
      // Mid-air athletic jump pose
      if (leftLegRef.current) leftLegRef.current.rotation.x = 0.45;
      if (rightLegRef.current) rightLegRef.current.rotation.x = -0.35;
      if (leftArmRef.current) leftArmRef.current.rotation.x = -0.55;
      if (rightArmRef.current) rightArmRef.current.rotation.x = 0.45;
      if (bodyRef.current) bodyRef.current.position.y = 0.04;
      return;
    }

    const moveAmp = Math.min(1, speed / 5.5);
    const swing = Math.sin(cycle) * (0.28 + moveAmp * 0.48);
    const armSwing = Math.sin(cycle) * (0.22 + moveAmp * 0.46);
    const bob =
      speed > 0.15
        ? Math.abs(Math.cos(cycle)) * (0.03 + moveAmp * 0.045)
        : Math.sin(clock.getElapsedTime() * 2.2) * 0.012;

    if (leftLegRef.current) leftLegRef.current.rotation.x = speed > 0.15 ? swing : 0;
    if (rightLegRef.current) rightLegRef.current.rotation.x = speed > 0.15 ? -swing : 0;
    if (leftArmRef.current) leftArmRef.current.rotation.x = speed > 0.15 ? -armSwing : 0.04;
    if (rightArmRef.current) rightArmRef.current.rotation.x = speed > 0.15 ? armSwing : -0.04;
    if (bodyRef.current) bodyRef.current.position.y = bob;
  });

  return (
    <group ref={rootRef} name="player-avatar" visible={false}>
      {/* Ground contact shadow disc */}
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.38, 16]} />
        <meshBasicMaterial color="#090d16" transparent opacity={0.35} depthWrite={false} />
      </mesh>

      <group ref={bodyRef}>
        {/* Head */}
        <mesh position={[0, 1.59, 0]} castShadow>
          <sphereGeometry args={[0.145, 14, 14]} />
          <meshStandardMaterial color="#f2c9a0" roughness={0.68} />
        </mesh>
        {/* Hair / Vancouver Beanie Cap */}
        <mesh position={[0, 1.66, 0.01]} castShadow>
          <sphereGeometry args={[0.15, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.56]} />
          <meshStandardMaterial color="#1e293b" roughness={0.85} />
        </mesh>
        {/* Sunglasses */}
        <mesh position={[0, 1.6, -0.125]}>
          <boxGeometry args={[0.18, 0.045, 0.03]} />
          <meshStandardMaterial color="#0f172a" metalness={0.7} roughness={0.2} />
        </mesh>

        {/* Torso — Pacific Northwest Emerald/Teal Urban Shell Jacket */}
        <mesh position={[0, 1.15, 0]} castShadow>
          <boxGeometry args={[0.42, 0.62, 0.24]} />
          <meshStandardMaterial color="#0d9488" roughness={0.6} />
        </mesh>
        {/* Jacket Accent Collar */}
        <mesh position={[0, 1.43, 0]} castShadow>
          <boxGeometry args={[0.3, 0.09, 0.22]} />
          <meshStandardMaterial color="#134e4a" roughness={0.7} />
        </mesh>
        {/* Explorer Daypack */}
        <mesh position={[0, 1.18, 0.17]} castShadow>
          <boxGeometry args={[0.3, 0.42, 0.14]} />
          <meshStandardMaterial color="#334155" roughness={0.78} />
        </mesh>
        <mesh position={[0, 1.12, 0.245]}>
          <boxGeometry args={[0.2, 0.04, 0.02]} />
          <meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={0.45} />
        </mesh>

        {/* Left Arm */}
        <group ref={leftArmRef} position={[-0.27, 1.38, 0]}>
          <mesh position={[0, -0.26, 0]} castShadow>
            <boxGeometry args={[0.12, 0.54, 0.13]} />
            <meshStandardMaterial color="#0f766e" roughness={0.65} />
          </mesh>
          <mesh position={[0, -0.54, 0]}>
            <sphereGeometry args={[0.055, 8, 8]} />
            <meshStandardMaterial color="#f2c9a0" roughness={0.7} />
          </mesh>
        </group>

        {/* Right Arm */}
        <group ref={rightArmRef} position={[0.27, 1.38, 0]}>
          <mesh position={[0, -0.26, 0]} castShadow>
            <boxGeometry args={[0.12, 0.54, 0.13]} />
            <meshStandardMaterial color="#0f766e" roughness={0.65} />
          </mesh>
          <mesh position={[0, -0.54, 0]}>
            <sphereGeometry args={[0.055, 8, 8]} />
            <meshStandardMaterial color="#f2c9a0" roughness={0.7} />
          </mesh>
        </group>

        {/* Left Leg */}
        <group ref={leftLegRef} position={[-0.11, 0.84, 0]}>
          <mesh position={[0, -0.37, 0]} castShadow>
            <boxGeometry args={[0.145, 0.72, 0.16]} />
            <meshStandardMaterial color="#1e293b" roughness={0.85} />
          </mesh>
          <mesh position={[0, -0.76, -0.04]} castShadow>
            <boxGeometry args={[0.15, 0.1, 0.24]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.6} />
          </mesh>
        </group>

        {/* Right Leg */}
        <group ref={rightLegRef} position={[0.11, 0.84, 0]}>
          <mesh position={[0, -0.37, 0]} castShadow>
            <boxGeometry args={[0.145, 0.72, 0.16]} />
            <meshStandardMaterial color="#1e293b" roughness={0.85} />
          </mesh>
          <mesh position={[0, -0.76, -0.04]} castShadow>
            <boxGeometry args={[0.15, 0.1, 0.24]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.6} />
          </mesh>
        </group>
      </group>
    </group>
  );
};
