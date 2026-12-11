import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { RoadMapData } from '../../types/map';
import { StealableVehicleDef } from '../../types/player';
import { getProjectedHospitals, ProjectedHospital } from '../data/vancouverHospitals';
import { getTerrainHeight } from '../utils/terrain';
import { liveWorldRefs, snapToNearestRoadLane, useGameStore } from '../../store/useGameStore';
import { StaticVehicleWheels, VehicleBodyMesh } from './VehicleModels3D';

interface Hospitals3DProps {
  mapData: RoadMapData;
}

const STREAM_RADIUS = 560;
const signTexCache = new Map<string, THREE.CanvasTexture>();

function getHospitalSignTexture(shortName: string, isMainHospital: boolean): THREE.CanvasTexture {
  const key = `${shortName}_${isMainHospital}`;
  const cached = signTexCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 504, 120);

  // Red cross badge on left
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(18, 18, 92, 92);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(54, 30, 20, 68);
  ctx.fillRect(30, 54, 68, 20);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(isMainHospital ? 'EMERGENCY · 急診醫院' : 'URGENT CARE · 急症中心', 128, 56);

  ctx.fillStyle = '#fca5a5';
  ctx.font = '700 26px system-ui, sans-serif';
  ctx.fillText(shortName, 128, 98);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  signTexCache.set(key, tex);
  return tex;
}

interface HospitalLayout {
  hospital: ProjectedHospital;
  /** Center of hospital complex shifted slightly off street edge so parking lot faces the street! */
  cx: number;
  cz: number;
  yaw: number;
  baseY: number;
  rampDrop: number;
  isMain: boolean;
  ambulances: StealableVehicleDef[];
}

/**
 * Renders authentic Vancouver Hospital Complexes (medical white-glass wings, glowing EMERGENCY sign,
 * red cross emblem, ambulance drop-off canopy, paved parking lot) + parked stealable BC Ambulances!
 */
export const Hospitals3D: React.FC<Hospitals3DProps> = ({ mapData }) => {
  const enableHills = useGameStore((s) => s.settings.enableHills);
  const slopeIntensity = useGameStore((s) => s.settings.slopeIntensity);
  const takenVehicleIds = useGameStore((s) => s.takenVehicleIds);
  const registerCollision = useGameStore((s) => s.registerCollision);
  const slopeMult = enableHills ? slopeIntensity : 0;

  const [center, setCenter] = useState(() => ({
    x: mapData.spawn.x,
    z: mapData.spawn.z,
  }));
  const centerRef = useRef(center);

  useFrame(() => {
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;
    if (Math.hypot(px - centerRef.current.x, pz - centerRef.current.z) > 150) {
      centerRef.current = { x: Math.round(px), z: Math.round(pz) };
      setCenter(centerRef.current);
    }
  });

  // Precompute oriented hospital complex & parking lot ambulance coordinates for all in-city Vancouver hospitals
  const allLayouts = useMemo<HospitalLayout[]>(() => {
    const hospitals = getProjectedHospitals(mapData.origin).filter((h) => h.inCity);
    return hospitals.map((h) => {
      const nearestRoad =
        mapData.roads.length > 0
          ? snapToNearestRoadLane(h.x, h.z, mapData)
          : { x: h.x, z: h.z + 18, rotationY: 0, roadName: 'Vancouver St' };
      const yaw = nearestRoad.rotationY;
      const isMain = h.medicalType === 'hospital';
      const mainW = isMain ? 26 : 18;
      const mainD = isMain ? 14 : 11;

      // Local-to-world helper rotated by yaw (Three.js rotateY(yaw))
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const toWorld = (lx: number, lz: number) => ({
        x: h.x + lx * cosY + lz * sinY,
        z: h.z - lx * sinY + lz * cosY,
      });

      // Sample terrain across the ENTIRE hospital complex & front parking apron so uphill doors/curbs NEVER sink!
      const halfLotW = (mainW + 4) * 0.5;
      const lotFrontZ = 6.2 + (mainD + 14.5) * 0.5;
      const lotBackZ = 6.2 - (mainD + 14.5) * 0.5;
      let maxLotH = getTerrainHeight(h.x, h.z, slopeMult);
      for (const lx of [-halfLotW, 0, halfLotW]) {
        for (const lz of [lotBackZ, 0, 8, lotFrontZ]) {
          const p = toWorld(lx, lz);
          const hh = getTerrainHeight(p.x, p.z, slopeMult);
          if (hh > maxLotH) maxLotH = hh;
        }
      }
      const baseY = maxLotH + 0.06;
      const rampEndPt = toWorld(0, lotFrontZ + 4.8);
      const rampEndH = getTerrainHeight(rampEndPt.x, rampEndPt.z, slopeMult);
      const rampDrop = Math.max(0.3, baseY + 0.2 - (rampEndH - 0.5));

      // Park 3 BC Ambulances outside main hospitals (2 at UPCCs) in the front parking apron!
      const ambSlots = isMain ? [-6.2, 0.0, 6.2] : [-3.4, 3.4];
      const ambulances: StealableVehicleDef[] = ambSlots.map((lx, idx) => {
        const pt = toWorld(lx, 12.2);
        return {
          id: `amb_${h.id}_${idx}`,
          kind: 'ambulance',
          labelZh: `BC 救護車 (${h.shortName})`,
          color: '#ffffff',
          x: pt.x,
          z: pt.z,
          rotationY: yaw,
        };
      });

      return {
        hospital: h,
        cx: h.x,
        cz: h.z,
        yaw,
        baseY,
        rampDrop,
        isMain,
        ambulances,
      };
    });
  }, [mapData, slopeMult]);

  // Register active hospital ambulances & leveled parking aprons into liveWorldRefs!
  useEffect(() => {
    const takenSet = new Set(takenVehicleIds);
    const hospitalAmbs = allLayouts.flatMap((l) => l.ambulances).filter((a) => !takenSet.has(a.id));
    const nonAmb = liveWorldRefs.stealableVehicles.filter((v) => !v.id.startsWith('amb_'));
    liveWorldRefs.stealableVehicles = [...nonAmb, ...hospitalAmbs];

    liveWorldRefs.hospitalAprons = allLayouts.map((l) => {
      const mainW = l.isMain ? 26 : 18;
      const mainD = l.isMain ? 14 : 11;
      return {
        cx: l.cx,
        cz: l.cz,
        yaw: l.yaw,
        halfW: (mainW + 4) * 0.5,
        minZ: 6.2 - (mainD + 14.5) * 0.5,
        maxZ: 6.2 + (mainD + 14.5) * 0.5,
        topY: l.baseY + 0.2,
      };
    });
  }, [allLayouts, takenVehicleIds]);

  const visibleLayouts = useMemo(() => {
    return allLayouts.filter(
      (l) => Math.hypot(l.cx - center.x, l.cz - center.z) <= STREAM_RADIUS
    );
  }, [allLayouts, center]);

  const takenSet = useMemo(() => new Set(takenVehicleIds), [takenVehicleIds]);

  return (
    <group name="vancouver-hospitals-3d">
      {visibleLayouts.map((layout) => {
        const { hospital, cx, cz, yaw, baseY, rampDrop, isMain, ambulances } = layout;
        const mainW = isMain ? 26 : 18;
        const mainH = isMain ? 22 : 12;
        const mainD = isMain ? 14 : 11;
        const signTex = getHospitalSignTexture(hospital.shortName, isMain);
        const lotFrontZ = 6.2 + (mainD + 14.5) * 0.5;
        const rampLen = Math.hypot(4.8, rampDrop);
        const rampPitch = Math.atan2(rampDrop, 4.8);

        return (
          <group key={hospital.id}>
            {/* Hospital Complex + Front Parking Apron + Deep Slope-Retaining Concrete Plinth */}
            <group position={[cx, baseY, cz]} rotation={[0, yaw, 0]}>
              {/* Deep 5.2m concrete retaining foundation + paved ambulance parking lot (top flush at y = +0.20, zero float!) */}
              <mesh position={[0, -2.4, 6.2]} receiveShadow castShadow>
                <boxGeometry args={[mainW + 4, 5.2, mainD + 14.5]} />
                <meshStandardMaterial color="#4b5563" roughness={0.9} />
              </mesh>
              {/* Smooth Front Driveway Entry Ramp tapering down cleanly into adjacent sloped street/terrain */}
              <mesh
                position={[0, 0.2 - rampDrop * 0.5 - 0.14, lotFrontZ + 2.4]}
                rotation={[rampPitch, 0, 0]}
                receiveShadow
              >
                <boxGeometry args={[mainW + 3.6, 0.36, rampLen]} />
                <meshStandardMaterial color="#64748b" roughness={0.88} />
              </mesh>
              {/* Parking Lot White Stall Lines */}
              {[-9.2, -3.1, 3.1, 9.2].map((sx, idx) => (
                <mesh key={idx} position={[sx, 0.21, 12.2]} rotation={[-Math.PI / 2, 0, 0]}>
                  <planeGeometry args={[0.16, 6.2]} />
                  <meshBasicMaterial color="#e2e8f0" />
                </mesh>
              ))}
              {/* Red Emergency Curb Strip */}
              <mesh position={[0, 0.22, 8.2]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[mainW + 2, 0.35]} />
                <meshBasicMaterial color="#dc2626" />
              </mesh>

              {/* Main Hospital Medical Building (Clean White & Clinical Glass Bands) */}
              <mesh position={[0, mainH / 2 + 0.15, -2.5]} castShadow receiveShadow>
                <boxGeometry args={[mainW, mainH, mainD]} />
                <meshStandardMaterial color="#f1f5f9" roughness={0.52} metalness={0.08} />
              </mesh>

              {/* Hospital Tinted Glass Floor Bands */}
              {Array.from({ length: isMain ? 4 : 2 }).map((_, floor) => (
                <mesh
                  key={floor}
                  position={[0, 4.4 + floor * 4.2, -2.5]}
                >
                  <boxGeometry args={[mainW + 0.16, 1.9, mainD + 0.16]} />
                  <meshStandardMaterial color="#3b82a6" metalness={0.62} roughness={0.18} />
                </mesh>
              ))}

              {/* Rooftop Mechanical Penthouse & Helipad (Main Hospitals) */}
              {isMain && (
                <group position={[0, mainH + 0.15, -2.5]}>
                  <mesh position={[-5.5, 1.4, -1.2]} castShadow>
                    <boxGeometry args={[8.5, 2.8, 7.5]} />
                    <meshStandardMaterial color="#cbd5e1" roughness={0.7} />
                  </mesh>
                  {/* Helipad Circle + Yellow H */}
                  <mesh position={[5.5, 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                    <circleGeometry args={[4.4, 24]} />
                    <meshStandardMaterial color="#334155" roughness={0.85} />
                  </mesh>
                  <mesh position={[5.5, 0.12, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                    <ringGeometry args={[3.7, 4.1, 24]} />
                    <meshBasicMaterial color="#facc15" />
                  </mesh>
                </group>
              )}

              {/* Illuminated Front Emergency Drop-Off Canopy */}
              <mesh position={[0, 4.2, mainD / 2 - 0.1]} castShadow>
                <boxGeometry args={[12.5, 0.45, 5.4]} />
                <meshStandardMaterial color="#e2e8f0" roughness={0.45} />
              </mesh>
              {/* Canopy Support Pillars */}
              {[-5.6, 5.6].map((px, i) => (
                <mesh key={i} position={[px, 2.1, mainD / 2 + 2.2]} castShadow>
                  <cylinderGeometry args={[0.24, 0.28, 4.2, 10]} />
                  <meshStandardMaterial color="#cbd5e1" metalness={0.4} roughness={0.4} />
                </mesh>
              ))}
              {/* Glowing Red Canopy Fascia Sign */}
              <mesh position={[0, 4.42, mainD / 2 + 2.65]}>
                <planeGeometry args={[9.2, 2.3]} />
                <meshBasicMaterial map={signTex} />
              </mesh>

              {/* Prominent Illuminated 3D Red Cross on Upper Front Facade */}
              <group position={[0, mainH - 3.0, mainD / 2 - 2.42]}>
                <mesh>
                  <boxGeometry args={[1.15, 3.8, 0.25]} />
                  <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={1.4} />
                </mesh>
                <mesh>
                  <boxGeometry args={[3.8, 1.15, 0.25]} />
                  <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={1.4} />
                </mesh>
              </group>

              {/* Automatic Glass Sliding Entrance Doors */}
              <mesh position={[0, 1.8, mainD / 2 - 2.42]}>
                <boxGeometry args={[5.4, 3.4, 0.15]} />
                <meshStandardMaterial
                  color="#bae6fd"
                  emissive="#7dd3fc"
                  emissiveIntensity={0.45}
                  roughness={0.15}
                  metalness={0.5}
                />
              </mesh>
            </group>

            {/* Solid Hospital Building Collider */}
            <RigidBody
              type="fixed"
              position={[
                cx - Math.sin(yaw) * 2.5,
                baseY + mainH / 2 + 0.15,
                cz - Math.cos(yaw) * 2.5,
              ]}
              rotation={[0, yaw, 0]}
              onCollisionEnter={() => registerCollision(hospital.chineseName)}
            >
              <CuboidCollider args={[mainW / 2, mainH / 2, mainD / 2]} />
            </RigidBody>

            {/* Parked Stealable BC Ambulances seated cleanly ON TOP of the leveled concrete parking apron! */}
            {ambulances
              .filter((amb) => !takenSet.has(amb.id))
              .map((amb) => {
                const ambY = baseY + 0.78;
                return (
                  <group
                    key={amb.id}
                    position={[amb.x, ambY, amb.z]}
                    rotation={[0, amb.rotationY, 0]}
                  >
                    <VehicleBodyMesh kind="ambulance" color="#ffffff" sirenActive={true} brakeGlow={0.45} />
                    <StaticVehicleWheels xOffset={0.96} zOffset={1.48} />
                  </group>
                );
              })}
          </group>
        );
      })}
    </group>
  );
};
