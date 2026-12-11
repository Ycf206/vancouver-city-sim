import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { RoadMapData } from '../../types/map';
import { StealableVehicleDef, VehicleKind } from '../../types/player';
import { getMapSpatialIndex } from '../utils/spatialIndex';
import { getTerrainSlope } from '../utils/terrain';
import { liveWorldRefs, useGameStore } from '../../store/useGameStore';
import { StaticVehicleWheels, VehicleBodyMesh } from './VehicleModels3D';

interface StealableVehicles3DProps {
  mapData: RoadMapData;
}

const STREAM_RADIUS = 310;

const STREET_CAR_PRESETS: Array<{ kind: VehicleKind; color: string; labelZh: string }> = [
  { kind: 'taxi', color: '#facc15', labelZh: '溫哥華黃色計程車' },
  { kind: 'sports', color: '#dc2626', labelZh: '烈焰紅跑車' },
  { kind: 'suv', color: '#1e293b', labelZh: '黑色城市 SUV' },
  { kind: 'sedan', color: '#38bdf8', labelZh: '冰川藍轎車' },
  { kind: 'sports', color: '#1d4ed8', labelZh: '午夜藍雙門跑車' },
  { kind: 'suv', color: '#14532d', labelZh: '墨綠越野 SUV' },
  { kind: 'sedan', color: '#e2e8f0', labelZh: '銀白都會房車' },
];

/**
 * Deterministic ambient curb-parked Vancouver vehicles around the player's current block
 * so the player can walk up to nearby street cars (Taxi / Sports / SUV / Sedan) and press [F] to carjack (搶車)!
 * (Hospital parking-lot BC Ambulances are rendered & registered separately by Hospitals3D.tsx.)
 */
export const StealableVehicles3D: React.FC<StealableVehicles3DProps> = ({ mapData }) => {
  const enableHills = useGameStore((s) => s.settings.enableHills);
  const slopeIntensity = useGameStore((s) => s.settings.slopeIntensity);
  const takenVehicleIds = useGameStore((s) => s.takenVehicleIds);
  const slopeMult = enableHills ? slopeIntensity : 0;

  const [center, setCenter] = useState(() => ({
    x: Math.round(mapData.spawn.x / 120) * 120,
    z: Math.round(mapData.spawn.z / 120) * 120,
  }));
  const centerRef = useRef(center);

  useFrame(() => {
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;
    if (Math.hypot(px - centerRef.current.x, pz - centerRef.current.z) > 130) {
      const next = { x: Math.round(px / 120) * 120, z: Math.round(pz / 120) * 120 };
      centerRef.current = next;
      setCenter(next);
    }
  });

  const streetCars = useMemo<StealableVehicleDef[]>(() => {
    if (mapData.roads.length === 0) return [];
    const spatial = getMapSpatialIndex(mapData);
    const roads = spatial.queryRoadsInRadius(center.x, center.z, STREAM_RADIUS);
    const out: StealableVehicleDef[] = [];

    for (let i = 0; i < roads.length && out.length < 18; i++) {
      const r = roads[i];
      if (r.bridge || r.points.length < 2) continue;
      // Deterministic sparse selection (~1 parked car every 5 street segments)
      let hash = 0;
      for (let c = 0; c < r.id.length; c++) hash = (hash * 31 + r.id.charCodeAt(c)) | 0;
      if (Math.abs(hash) % 5 !== 0) continue;

      const a = r.points[0];
      const b = r.points[r.points.length - 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (segLen < 32) continue;

      // Park neatly midway along the curb, clear of intersections
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const tx = (b.x - a.x) / segLen;
      const tz = (b.z - a.z) / segLen;
      const nx = -tz;
      const nz = tx;
      const hw = spatial.roadHalfWidthById.get(r.id) ?? 4.8;
      const curbOff = Math.max(1.8, hw - 1.15);
      const px = mx + nx * curbOff;
      const pz = mz + nz * curbOff;

      // Avoid crowding near player spawn or another parked car
      if (out.some((other) => Math.hypot(other.x - px, other.z - pz) < 22)) continue;

      const preset = STREET_CAR_PRESETS[Math.abs(hash) % STREET_CAR_PRESETS.length];
      out.push({
        id: `stcar_${r.id}`,
        kind: preset.kind,
        labelZh: preset.labelZh,
        color: preset.color,
        x: px,
        z: pz,
        rotationY: Math.atan2(-tx, -tz),
      });
    }
    return out;
  }, [mapData, center]);

  // Sync untaken street cars into liveWorldRefs.stealableVehicles (preserving hospital ambulances!)
  useEffect(() => {
    const takenSet = new Set(takenVehicleIds);
    const activeStreet = streetCars.filter((c) => !takenSet.has(c.id));
    const hospitalAmbs = liveWorldRefs.stealableVehicles.filter((v) => v.id.startsWith('amb_'));
    liveWorldRefs.stealableVehicles = [...hospitalAmbs, ...activeStreet];
  }, [streetCars, takenVehicleIds]);

  const takenSet = useMemo(() => new Set(takenVehicleIds), [takenVehicleIds]);

  return (
    <group name="vancouver-stealable-street-cars">
      {streetCars
        .filter((c) => !takenSet.has(c.id))
        .map((c) => {
          const sl = getTerrainSlope(c.x, c.z, slopeMult);
          const fx = -Math.sin(c.rotationY);
          const fz = -Math.cos(c.rotationY);
          const rx = Math.cos(c.rotationY);
          const rz = -Math.sin(c.rotationY);
          const pitch = Math.atan(fx * sl.dhdx + fz * sl.dhdz);
          const roll = -Math.atan(rx * sl.dhdx + rz * sl.dhdz) * 0.65;
          const y = sl.height + 0.66;
          return (
            <group key={c.id} position={[c.x, y, c.z]} rotation={[0, c.rotationY, 0]}>
              <group rotation={[pitch, 0, roll]}>
                <VehicleBodyMesh kind={c.kind} color={c.color} brakeGlow={0.35} />
                <StaticVehicleWheels />
              </group>
            </group>
          );
        })}
    </group>
  );
};
