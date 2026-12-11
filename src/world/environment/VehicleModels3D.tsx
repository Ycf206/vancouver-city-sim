import React, { useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { VehicleKind } from '../../types/player';

interface VehicleBodyMeshProps {
  kind: VehicleKind;
  color: string;
  showRoof?: boolean;
  sirenActive?: boolean;
  brakeGlow?: number;
}

/**
 * Shared 3D Vehicle Exterior Mesh used by:
 * - Hospital parking-lot BC Ambulances
 * - Street-parked hijackable Vancouver vehicles (Taxis, Sports Coupes, SUVs, Sedans)
 * - Player's active drivable vehicle after carjacking!
 */
export const VehicleBodyMesh: React.FC<VehicleBodyMeshProps> = ({
  kind,
  color,
  showRoof = true,
  sirenActive = false,
  brakeGlow = 0.8,
}) => {
  const redBarRef = useRef<THREE.MeshStandardMaterial>(null);
  const blueBarRef = useRef<THREE.MeshStandardMaterial>(null);

  useFrame((state) => {
    if (kind !== 'ambulance') return;
    const t = state.clock.elapsedTime;
    const flash = sirenActive ? Math.floor(t * 7.5) % 2 === 0 : false;
    if (redBarRef.current) {
      redBarRef.current.emissiveIntensity = sirenActive ? (flash ? 4.2 : 0.25) : 0.45;
    }
    if (blueBarRef.current) {
      blueBarRef.current.emissiveIntensity = sirenActive ? (!flash ? 4.2 : 0.25) : 0.45;
    }
  });

  if (kind === 'ambulance') {
    return (
      <group>
        {/* Front Cab Hood & Bumper */}
        <mesh position={[0, -0.02, -1.65]} castShadow receiveShadow>
          <boxGeometry args={[1.92, 0.72, 1.45]} />
          <meshStandardMaterial color="#f8fafc" metalness={0.35} roughness={0.32} />
        </mesh>
        {showRoof && (
          <group>
            {/* Cab Roof & Windshield */}
            <mesh position={[0, 0.56, -1.25]} castShadow>
              <boxGeometry args={[1.86, 0.58, 1.05]} />
              <meshStandardMaterial color="#f8fafc" metalness={0.3} roughness={0.35} />
            </mesh>
            <mesh position={[0, 0.54, -1.35]}>
              <boxGeometry args={[1.88, 0.42, 0.88]} />
              <meshStandardMaterial color="#0f172a" metalness={0.85} roughness={0.14} />
            </mesh>
          </group>
        )}

        {/* Rear Patient Box Module (BCEHS White + High-Vis Yellow/Red/Blue Stripes) */}
        <mesh position={[0, 0.46, 0.72]} castShadow receiveShadow>
          <boxGeometry args={[2.06, 1.56, 3.35]} />
          <meshStandardMaterial color="#ffffff" metalness={0.25} roughness={0.35} />
        </mesh>
        {/* BCEHS High-Vis Yellow Safety Stripe */}
        <mesh position={[0, 0.14, 0.72]}>
          <boxGeometry args={[2.09, 0.22, 3.37]} />
          <meshStandardMaterial color="#facc15" roughness={0.35} />
        </mesh>
        {/* BCEHS Royal Blue & Red Accent Band */}
        <mesh position={[0, 0.32, 0.72]}>
          <boxGeometry args={[2.09, 0.12, 3.37]} />
          <meshStandardMaterial color="#1d4ed8" roughness={0.35} />
        </mesh>
        {/* Left & Right Red Medical Crosses */}
        {[-1.045, 1.045].map((sx, idx) => (
          <group key={idx} position={[sx, 0.78, 0.75]}>
            <mesh>
              <boxGeometry args={[0.02, 0.46, 0.14]} />
              <meshStandardMaterial color="#dc2626" emissive="#991b1b" emissiveIntensity={0.25} />
            </mesh>
            <mesh>
              <boxGeometry args={[0.02, 0.14, 0.46]} />
              <meshStandardMaterial color="#dc2626" emissive="#991b1b" emissiveIntensity={0.25} />
            </mesh>
          </group>
        ))}

        {/* Flashing Red & Blue Emergency Roof Lightbar */}
        <group position={[0, 1.32, -0.78]}>
          <mesh position={[-0.36, 0, 0]}>
            <boxGeometry args={[0.62, 0.14, 0.24]} />
            <meshStandardMaterial
              ref={redBarRef}
              color="#ef4444"
              emissive="#ef4444"
              emissiveIntensity={0.6}
            />
          </mesh>
          <mesh position={[0.36, 0, 0]}>
            <boxGeometry args={[0.62, 0.14, 0.24]} />
            <meshStandardMaterial
              ref={blueBarRef}
              color="#3b82f6"
              emissive="#2563eb"
              emissiveIntensity={0.6}
            />
          </mesh>
        </group>

        {/* Headlights & Rear Emergency Taillights */}
        <mesh position={[-0.68, 0.02, -2.38]}>
          <boxGeometry args={[0.36, 0.18, 0.05]} />
          <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={1.6} />
        </mesh>
        <mesh position={[0.68, 0.02, -2.38]}>
          <boxGeometry args={[0.36, 0.18, 0.05]} />
          <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={1.6} />
        </mesh>
        <mesh position={[-0.74, 0.05, 2.41]}>
          <boxGeometry args={[0.38, 0.2, 0.05]} />
          <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={brakeGlow} />
        </mesh>
        <mesh position={[0.74, 0.05, 2.41]}>
          <boxGeometry args={[0.38, 0.2, 0.05]} />
          <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={brakeGlow} />
        </mesh>
      </group>
    );
  }

  if (kind === 'sports') {
    return (
      <group>
        {/* Low Sleek Sports Coupe Chassis */}
        <mesh position={[0, -0.1, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.9, 0.46, 4.42]} />
          <meshStandardMaterial color={color} metalness={0.68} roughness={0.18} />
        </mesh>
        <mesh position={[0, 0.14, -1.42]} castShadow>
          <boxGeometry args={[1.76, 0.12, 1.48]} />
          <meshStandardMaterial color={color} metalness={0.68} roughness={0.18} />
        </mesh>
        {/* Rear Carbon Spoiler */}
        <mesh position={[0, 0.34, 2.02]} castShadow>
          <boxGeometry args={[1.78, 0.06, 0.28]} />
          <meshStandardMaterial color="#0f172a" metalness={0.5} roughness={0.3} />
        </mesh>
        {showRoof && (
          <group>
            <mesh position={[0, 0.38, 0.25]} castShadow>
              <boxGeometry args={[1.5, 0.44, 1.95]} />
              <meshStandardMaterial color={color} metalness={0.65} roughness={0.2} />
            </mesh>
            <mesh position={[0, 0.38, 0.25]}>
              <boxGeometry args={[1.53, 0.34, 1.65]} />
              <meshStandardMaterial color="#0f172a" metalness={0.9} roughness={0.1} />
            </mesh>
          </group>
        )}
        <mesh position={[-0.64, -0.02, -2.22]}>
          <boxGeometry args={[0.42, 0.12, 0.05]} />
          <meshStandardMaterial color="#e0f2fe" emissive="#bae6fd" emissiveIntensity={1.8} />
        </mesh>
        <mesh position={[0.64, -0.02, -2.22]}>
          <boxGeometry args={[0.42, 0.12, 0.05]} />
          <meshStandardMaterial color="#e0f2fe" emissive="#bae6fd" emissiveIntensity={1.8} />
        </mesh>
        <mesh position={[0, 0.0, 2.22]}>
          <boxGeometry args={[1.64, 0.11, 0.05]} />
          <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={brakeGlow} />
        </mesh>
      </group>
    );
  }

  if (kind === 'suv') {
    return (
      <group>
        <mesh position={[0, 0.02, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.94, 0.68, 4.55]} />
          <meshStandardMaterial color={color} metalness={0.48} roughness={0.32} />
        </mesh>
        {showRoof && (
          <group>
            <mesh position={[0, 0.68, 0.35]} castShadow>
              <boxGeometry args={[1.76, 0.68, 2.85]} />
              <meshStandardMaterial color={color} metalness={0.45} roughness={0.34} />
            </mesh>
            <mesh position={[0, 0.68, 0.35]}>
              <boxGeometry args={[1.79, 0.48, 2.52]} />
              <meshStandardMaterial color="#0f172a" metalness={0.85} roughness={0.14} />
            </mesh>
          </group>
        )}
        <mesh position={[-0.66, 0.08, -2.28]}>
          <boxGeometry args={[0.38, 0.18, 0.05]} />
          <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={1.6} />
        </mesh>
        <mesh position={[0.66, 0.08, -2.28]}>
          <boxGeometry args={[0.38, 0.18, 0.05]} />
          <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={1.6} />
        </mesh>
        <mesh position={[-0.68, 0.1, 2.28]}>
          <boxGeometry args={[0.42, 0.18, 0.05]} />
          <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={brakeGlow} />
        </mesh>
        <mesh position={[0.68, 0.1, 2.28]}>
          <boxGeometry args={[0.42, 0.18, 0.05]} />
          <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={brakeGlow} />
        </mesh>
      </group>
    );
  }

  // Default Sedan & Vancouver Yellow Cab Taxi
  const isTaxi = kind === 'taxi';
  const bodyColor = isTaxi ? '#facc15' : color;
  return (
    <group>
      <mesh position={[0, -0.05, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.82, 0.56, 4.35]} />
        <meshStandardMaterial color={bodyColor} metalness={0.5} roughness={0.28} />
      </mesh>
      <mesh position={[0, 0.25, -1.45]} castShadow>
        <boxGeometry args={[1.68, 0.14, 1.38]} />
        <meshStandardMaterial color={bodyColor} metalness={0.5} roughness={0.28} />
      </mesh>
      <mesh position={[0, -0.14, 0]}>
        <boxGeometry args={[1.84, 0.08, 4.28]} />
        <meshStandardMaterial color={isTaxi ? '#0f172a' : '#0ea5e9'} metalness={0.55} roughness={0.32} />
      </mesh>
      {showRoof && (
        <group>
          <mesh position={[0, 0.52, 0.2]} castShadow>
            <boxGeometry args={[1.56, 0.58, 2.2]} />
            <meshStandardMaterial color={bodyColor} metalness={0.46} roughness={0.3} />
          </mesh>
          <mesh position={[0, 0.52, 0.2]}>
            <boxGeometry args={[1.59, 0.44, 1.85]} />
            <meshStandardMaterial color="#0f172a" metalness={0.85} roughness={0.12} />
          </mesh>
          {isTaxi && (
            <mesh position={[0, 0.9, 0.1]}>
              <boxGeometry args={[0.62, 0.18, 0.24]} />
              <meshStandardMaterial color="#fef08a" emissive="#facc15" emissiveIntensity={1.8} />
            </mesh>
          )}
        </group>
      )}
      <mesh position={[-0.62, 0.04, -2.18]}>
        <boxGeometry args={[0.38, 0.16, 0.05]} />
        <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={1.6} />
      </mesh>
      <mesh position={[0.62, 0.04, -2.18]}>
        <boxGeometry args={[0.38, 0.16, 0.05]} />
        <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={1.6} />
      </mesh>
      <mesh position={[-0.62, 0.06, 2.18]}>
        <boxGeometry args={[0.44, 0.16, 0.05]} />
        <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={brakeGlow} />
      </mesh>
      <mesh position={[0.62, 0.06, 2.18]}>
        <boxGeometry args={[0.44, 0.16, 0.05]} />
        <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={brakeGlow} />
      </mesh>
    </group>
  );
};

/** Static 4-wheel assembly used on parked street vehicles & hospital ambulances */
export const StaticVehicleWheels: React.FC<{ zOffset?: number; xOffset?: number }> = ({
  zOffset = 1.34,
  xOffset = 0.9,
}) => (
  <>
    {[-xOffset, xOffset].map((wx, wi) =>
      [-zOffset, zOffset].map((wz, zi) => (
        <mesh key={`${wi}_${zi}`} position={[wx, -0.26, wz]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.32, 0.32, 0.24, 12]} />
          <meshStandardMaterial color="#0f172a" roughness={0.85} />
        </mesh>
      ))
    )}
  </>
);
