import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RoadMapData } from '../../types/map';
import {
  getProjectedSkyTrainNetwork,
  ProjectedSkyTrainLine,
  ProjectedSkyTrainStation,
  sampleSkyTrainLineAt,
  SKYTRAIN_LINES,
  SKYTRAIN_PLATFORM_HEIGHT,
  SkyTrainLineId,
} from '../data/vancouverSkytrain';
import { getTerrainHeight } from '../utils/terrain';
import { liveWorldRefs, useGameStore } from '../../store/useGameStore';

interface SkyTrain3DProps {
  mapData: RoadMapData;
}

const TRACK_STREAM_RADIUS = 680;
const STATION_STREAM_RADIUS = 540;

const stationSignCache = new Map<string, THREE.CanvasTexture>();

function getStationSignTexture(st: ProjectedSkyTrainStation): THREE.CanvasTexture {
  const cached = stationSignCache.get(st.id);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const primaryColor = SKYTRAIN_LINES[st.lines[0]].color;
  ctx.fillStyle = '#071324';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = primaryColor;
  ctx.fillRect(0, 0, 512, 16);

  // TransLink Iconic "T" Badge
  ctx.fillStyle = primaryColor;
  ctx.beginPath();
  ctx.arc(54, 72, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 38px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('T', 54, 74);

  ctx.textAlign = 'left';
  ctx.font = '900 30px system-ui, sans-serif';
  ctx.fillText(st.nameEn, 104, 58);

  ctx.fillStyle = '#bae6fd';
  ctx.font = '700 22px system-ui, sans-serif';
  const suffix = st.isVancouverTerminus ? ' · 終點站' : '';
  ctx.fillText(`${st.nameZh}${suffix}`, 104, 96);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  stationSignCache.set(st.id, tex);
  return tex;
}

/** Animated 3-Car Articulated Vancouver SkyTrain Set (Mark III / Canada Line Styling) */
const AnimatedSkyTrainSet: React.FC<{
  line: ProjectedSkyTrainLine;
  trainIndex: number;
  totalTrains: number;
  slopeMult: number;
  headwayMin: number;
}> = ({ line, trainIndex, totalTrains, slopeMult, headwayMin }) => {
  const groupRef = useRef<THREE.Group>(null);
  const trackOffset = trainIndex % 2 === 0 ? -1.45 : 1.45;
  const directionSign = trainIndex % 2 === 0 ? 1 : -1;

  useFrame((state) => {
    const grp = groupRef.current;
    if (!grp) return;
    // Ping-pong cleanly between the City of Vancouver termini on this line!
    // Speed scales gently with TransLink headway frequency (tighter peak headway -> brisker cadence!)
    const speedScale = Math.max(0.8, Math.min(1.45, 4.5 / Math.max(2, headwayMin)));
    const speed = line.meta.cruiseSpeedMs * speedScale;
    const totalLen = Math.max(100, line.totalLengthMeters);
    const loopLen = totalLen * 2;
    const phase = (trainIndex / Math.max(1, totalTrains)) * loopLen;
    const raw = (state.clock.elapsedTime * speed + phase) % loopLen;
    const dist = raw <= totalLen ? raw : loopLen - raw;
    const movingFwd = raw <= totalLen;

    const sample = sampleSkyTrainLineAt(line, dist);
    const dxPlayer = sample.x - liveWorldRefs.playerPos.x;
    const dzPlayer = sample.z - liveWorldRefs.playerPos.z;
    const isNear = dxPlayer * dxPlayer + dzPlayer * dzPlayer < 750 * 750;
    grp.visible = isNear;
    if (!isNear) return;

    const rotY = movingFwd ? sample.rotY : sample.rotY + Math.PI;
    const perpX = Math.cos(sample.rotY) * trackOffset * directionSign;
    const perpZ = -Math.sin(sample.rotY) * trackOffset * directionSign;
    const wx = sample.x + perpX;
    const wz = sample.z + perpZ;
    const wy = getTerrainHeight(wx, wz, slopeMult) + SKYTRAIN_PLATFORM_HEIGHT + 1.35;

    grp.position.set(wx, wy, wz);
    grp.rotation.set(0, rotY, 0);
  });

  const accent = line.meta.color;

  return (
    <group ref={groupRef}>
      {[-12.2, 0, 12.2].map((carZ, idx) => (
        <group key={idx} position={[0, 0, carZ]}>
          {/* Brushed Metallic Silver-White SkyTrain Car Body */}
          <mesh castShadow receiveShadow>
            <boxGeometry args={[2.55, 2.75, 11.4]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.55} roughness={0.28} />
          </mesh>
          {/* TransLink Line Accent Stripe */}
          <mesh position={[0, -0.58, 0]}>
            <boxGeometry args={[2.6, 0.34, 11.44]} />
            <meshStandardMaterial color={accent} roughness={0.35} />
          </mesh>
          {/* Illuminated Panoramic Passenger Windows */}
          <mesh position={[0, 0.25, 0]}>
            <boxGeometry args={[2.59, 1.05, 10.6]} />
            <meshStandardMaterial
              color="#0f172a"
              emissive="#fef3c7"
              emissiveIntensity={0.35}
              metalness={0.75}
              roughness={0.15}
            />
          </mesh>
          {/* Roof HVAC Pod */}
          <mesh position={[0, 1.5, 0]}>
            <boxGeometry args={[1.65, 0.28, 7.6]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.65} />
          </mesh>
          {/* Front Headlights (Car 0) & Tail Lights (Car 2) */}
          {idx === 0 && (
            <>
              <mesh position={[-0.75, -0.45, -5.73]}>
                <boxGeometry args={[0.42, 0.22, 0.06]} />
                <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={2.5} />
              </mesh>
              <mesh position={[0.75, -0.45, -5.73]}>
                <boxGeometry args={[0.42, 0.22, 0.06]} />
                <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={2.5} />
              </mesh>
            </>
          )}
          {idx === 2 && (
            <>
              <mesh position={[-0.75, -0.45, 5.73]}>
                <boxGeometry args={[0.42, 0.22, 0.06]} />
                <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={2.2} />
              </mesh>
              <mesh position={[0.75, -0.45, 5.73]}>
                <boxGeometry args={[0.42, 0.22, 0.06]} />
                <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={2.2} />
              </mesh>
            </>
          )}
        </group>
      ))}
    </group>
  );
};

/** Full Walkable 3D Vancouver SkyTrain Station: Ground Concourse + Compass CVM + Animated Fare Gates + Walkable Stairs + Elevated Platform */
const SkyTrainStationMesh: React.FC<{
  st: ProjectedSkyTrainStation;
  baseY: number;
  gateUnlocked: boolean;
}> = ({ st, baseY, gateUnlocked }) => {
  const signTex = useMemo(() => getStationSignTexture(st), [st]);
  const lineColor = SKYTRAIN_LINES[st.lines[0]].color;
  const stairSteps = 22;

  return (
    <group position={[st.x, baseY, st.z]} rotation={[0, st.yaw, 0]}>
      {/* ─── 1. GROUND CONCOURSE FLOOR (Walkable off sidewalk: lx 4.5..16.5, lz 6.2..18.5) ─── */}
      <mesh position={[10.5, 0.08, 12.2]} receiveShadow>
        <boxGeometry args={[12.4, 0.2, 12.8]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.82} />
      </mesh>

      {/* TransLink Ground Entrance Arch Portal */}
      <group position={[10.5, 0, 17.8]}>
        <mesh position={[-4.8, 2.2, 0]} castShadow>
          <boxGeometry args={[0.45, 4.4, 0.45]} />
          <meshStandardMaterial color="#1e293b" metalness={0.5} roughness={0.4} />
        </mesh>
        <mesh position={[4.8, 2.2, 0]} castShadow>
          <boxGeometry args={[0.45, 4.4, 0.45]} />
          <meshStandardMaterial color="#1e293b" metalness={0.5} roughness={0.4} />
        </mesh>
        <mesh position={[0, 4.4, 0]} castShadow>
          <boxGeometry args={[10.2, 1.5, 0.55]} />
          <meshStandardMaterial color="#0f172a" roughness={0.4} />
        </mesh>
        <mesh position={[0, 4.4, 0.3]}>
          <planeGeometry args={[8.8, 1.35]} />
          <meshBasicMaterial map={signTex} />
        </mesh>
        <mesh position={[0, 4.4, -0.3]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[8.8, 1.35]} />
          <meshBasicMaterial map={signTex} />
        </mesh>
      </group>

      {/* ─── 2. COMPASS CARD VENDING MACHINES (CVM / 售票機 at lx = 14.2, lz = 10.2 & 12.6) ─── */}
      {[10.2, 12.6].map((mz, idx) => (
        <group key={`cvm_${idx}`} position={[14.2, 0.16, mz]} rotation={[0, -Math.PI / 2, 0]}>
          {/* Iconic TransLink Blue CVM Cabinet */}
          <mesh position={[0, 1.05, 0]} castShadow>
            <boxGeometry args={[1.15, 2.1, 0.72]} />
            <meshStandardMaterial color="#005DAA" metalness={0.35} roughness={0.35} />
          </mesh>
          {/* Bright Cyan Interactive Touchscreen */}
          <mesh position={[0, 1.3, 0.37]}>
            <planeGeometry args={[0.72, 0.56]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#0ea5e9"
              emissiveIntensity={1.5}
              roughness={0.15}
            />
          </mesh>
          {/* Card Tap Reader & Cash Slot */}
          <mesh position={[0, 0.72, 0.37]}>
            <boxGeometry args={[0.78, 0.22, 0.06]} />
            <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.3} />
          </mesh>
          {/* Top White "COMPASS" Header Strip */}
          <mesh position={[0, 1.88, 0.37]}>
            <boxGeometry args={[1.05, 0.24, 0.04]} />
            <meshStandardMaterial color="#f8fafc" emissive="#e0f2fe" emissiveIntensity={0.4} />
          </mesh>
        </group>
      ))}

      {/* ─── 3. COMPASS FARE GATES (閘機 across lx = 5.4..11.8, lz = 6.2) ─── */}
      {[5.4, 7.6, 9.8, 12.0].map((gx, idx) => (
        <group key={`gate_${idx}`} position={[gx, 0.16, 6.2]}>
          {/* Metallic Gate Console */}
          <mesh position={[0, 0.54, 0]} castShadow>
            <boxGeometry args={[0.34, 1.08, 1.45]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.72} roughness={0.28} />
          </mesh>
          {/* Compass Tap Target Pad (Top Blue Glow) */}
          <mesh position={[0, 1.09, 0.45]}>
            <boxGeometry args={[0.24, 0.04, 0.24]} />
            <meshStandardMaterial
              color={gateUnlocked ? '#22c55e' : '#38bdf8'}
              emissive={gateUnlocked ? '#22c55e' : '#0284c7'}
              emissiveIntensity={1.8}
            />
          </mesh>
          {/* Front Gate LED Status Indicator */}
          <mesh position={[0, 0.92, 0.74]}>
            <boxGeometry args={[0.22, 0.12, 0.04]} />
            <meshStandardMaterial
              color={gateUnlocked ? '#22c55e' : '#ef4444'}
              emissive={gateUnlocked ? '#22c55e' : '#dc2626'}
              emissiveIntensity={2.2}
            />
          </mesh>
          {/* Sliding / Swinging Glass Barrier Paddles between consoles */}
          {idx < 3 && (
            <group position={[1.1, 0.56, 0]}>
              <mesh
                position={[gateUnlocked ? -0.78 : -0.44, 0, 0]}
                rotation={[0, gateUnlocked ? -1.15 : 0, 0]}
              >
                <boxGeometry args={[0.84, 0.76, 0.06]} />
                <meshStandardMaterial
                  color={gateUnlocked ? '#4ade80' : '#f87171'}
                  emissive={gateUnlocked ? '#16a34a' : '#dc2626'}
                  emissiveIntensity={0.45}
                  transparent
                  opacity={0.72}
                />
              </mesh>
              <mesh
                position={[gateUnlocked ? 0.78 : 0.44, 0, 0]}
                rotation={[0, gateUnlocked ? 1.15 : 0, 0]}
              >
                <boxGeometry args={[0.84, 0.76, 0.06]} />
                <meshStandardMaterial
                  color={gateUnlocked ? '#4ade80' : '#f87171'}
                  emissive={gateUnlocked ? '#16a34a' : '#dc2626'}
                  emissiveIntensity={0.45}
                  transparent
                  opacity={0.72}
                />
              </mesh>
            </group>
          )}
        </group>
      ))}

      {/* ─── 4. WALKABLE STAIRS CLIMBING FROM CONCOURSE (lz=+6.0) UP TO ELEVATED PLATFORM (lz=-9.5) ─── */}
      <group>
        {Array.from({ length: stairSteps }).map((_, i) => {
          const t = (i + 0.5) / stairSteps;
          const sz = 6.0 - t * 15.5;
          const sy = 0.16 + t * (SKYTRAIN_PLATFORM_HEIGHT - 0.16);
          return (
            <mesh key={`step_${i}`} position={[8.6, sy - 0.14, sz]} castShadow receiveShadow>
              <boxGeometry args={[7.4, 0.28, 0.85]} />
              <meshStandardMaterial color={i % 2 === 0 ? '#94a3b8' : '#cbd5e1'} roughness={0.85} />
            </mesh>
          );
        })}
        {/* Upper Stair Landing Bridge Connecting Seamlessly to Elevated Platform */}
        <mesh position={[6.8, SKYTRAIN_PLATFORM_HEIGHT - 0.16, -10.2]} receiveShadow castShadow>
          <boxGeometry args={[10.8, 0.34, 3.2]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.82} />
        </mesh>
        {/* Inclined Steel Stair Handrails */}
        {[5.0, 12.2].map((rx, idx) => (
          <mesh
            key={`rail_${idx}`}
            position={[rx, SKYTRAIN_PLATFORM_HEIGHT * 0.5 + 0.95, -1.75]}
            rotation={[Math.atan2(SKYTRAIN_PLATFORM_HEIGHT - 0.16, 15.5), 0, 0]}
          >
            <boxGeometry args={[0.12, 0.12, 16.6]} />
            <meshStandardMaterial color="#334155" metalness={0.75} roughness={0.28} />
          </mesh>
        ))}
      </group>

      {/* ─── 5. ELEVATED BOARDING PLATFORM (y = +6.0m, lx -4.5..4.5, lz -24..24) ─── */}
      <group position={[0, SKYTRAIN_PLATFORM_HEIGHT, 0]}>
        {/* Main Concrete Platform Deck */}
        <mesh position={[0, -0.25, 0]} receiveShadow castShadow>
          <boxGeometry args={[8.8, 0.5, 48]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.8} />
        </mesh>
        {/* Bright Yellow Tactile Platform Safety Strips */}
        {[-4.05, 4.05].map((ex, i) => (
          <mesh key={`edge_${i}`} position={[ex, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.45, 47.6]} />
            <meshBasicMaterial color="#facc15" />
          </mesh>
        ))}
        {/* Support Piers under Platform */}
        {[-16, 0, 16].map((pz, i) => (
          <mesh key={`pier_${i}`} position={[0, -SKYTRAIN_PLATFORM_HEIGHT / 2 - 0.25, pz]} castShadow>
            <cylinderGeometry args={[0.85, 1.0, SKYTRAIN_PLATFORM_HEIGHT, 10]} />
            <meshStandardMaterial color="#64748b" roughness={0.88} />
          </mesh>
        ))}

        {/* Modern Glass & Steel SkyTrain Canopy Roof */}
        <mesh position={[0, 4.35, 0]} castShadow>
          <boxGeometry args={[9.4, 0.22, 46]} />
          <meshStandardMaterial
            color="#e2e8f0"
            metalness={0.35}
            roughness={0.25}
            transparent
            opacity={0.86}
          />
        </mesh>
        {/* Line Color Canopy Fascia Trim */}
        {[-4.72, 4.72].map((fx, i) => (
          <mesh key={`trim_${i}`} position={[fx, 4.35, 0]}>
            <boxGeometry args={[0.1, 0.32, 46.2]} />
            <meshStandardMaterial color={lineColor} emissive={lineColor} emissiveIntensity={0.45} />
          </mesh>
        ))}
        {/* Canopy Support Columns */}
        {[-18, -6, 6, 18].map((cz, i) => (
          <mesh key={`col_${i}`} position={[0, 2.15, cz]} castShadow>
            <cylinderGeometry args={[0.2, 0.22, 4.3, 8]} />
            <meshStandardMaterial color="#475569" metalness={0.65} roughness={0.35} />
          </mesh>
        ))}

        {/* Overhead Illuminated Platform Station Sign & Next-Train Board */}
        <mesh position={[0, 3.25, 0]}>
          <boxGeometry args={[0.2, 1.15, 7.6]} />
          <meshStandardMaterial color="#0f172a" />
        </mesh>
        <mesh position={[0.12, 3.25, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[7.4, 1.05]} />
          <meshBasicMaterial map={signTex} />
        </mesh>
        <mesh position={[-0.12, 3.25, 0]} rotation={[0, -Math.PI / 2, 0]}>
          <planeGeometry args={[7.4, 1.05]} />
          <meshBasicMaterial map={signTex} />
        </mesh>
      </group>
    </group>
  );
};

/**
 * Streams 3D SkyTrain Elevated Guideway Tracks, Support Piers, Animated Multi-Car SkyTrain Sets,
 * and Walkable 3D Vancouver SkyTrain Stations (strictly within City of Vancouver!).
 */
export const SkyTrain3D: React.FC<SkyTrain3DProps> = ({ mapData }) => {
  const enableHills = useGameStore((s) => s.settings.enableHills);
  const slopeIntensity = useGameStore((s) => s.settings.slopeIntensity);
  const unlockedGateStationId = useGameStore((s) => s.unlockedGateStationId);
  const skytrainSchedule = useGameStore((s) => s.skytrainSchedule);
  const refreshTransLinkSchedule = useGameStore((s) => s.refreshTransLinkSchedule);
  const slopeMult = enableHills ? slopeIntensity : 0;

  const [center, setCenter] = useState(() => ({
    x: mapData.spawn.x,
    z: mapData.spawn.z,
  }));
  const centerRef = useRef(center);

  // Sync live TransLink GTFS-RT V3 frequency telemetry on mount & every 2 minutes
  useEffect(() => {
    refreshTransLinkSchedule();
    const timer = window.setInterval(() => refreshTransLinkSchedule(), 120000);
    return () => window.clearInterval(timer);
  }, [refreshTransLinkSchedule]);

  useFrame(() => {
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;
    if (Math.hypot(px - centerRef.current.x, pz - centerRef.current.z) > 155) {
      centerRef.current = { x: Math.round(px), z: Math.round(pz) };
      setCenter(centerRef.current);
    }
  });

  const network = useMemo(() => getProjectedSkyTrainNetwork(mapData.origin), [mapData.origin]);

  // Stream visible elevated guideway spans & support pillars near the player
  const trackSegments = useMemo(() => {
    const spans: Array<{
      key: string;
      mx: number;
      my: number;
      mz: number;
      len: number;
      yaw: number;
      pitch: number;
      color: string;
      pillars: Array<{ x: number; y: number; z: number; h: number }>;
    }> = [];

    for (const line of network.lines) {
      const pts = line.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const totalSegLen = Math.hypot(dx, dz);
        if (totalSegLen < 5) continue;

        // Subdivide long station-to-station spans into ~60m elevated viaduct sections that follow Vancouver's hills!
        const subCount = Math.max(1, Math.ceil(totalSegLen / 60));
        for (let s = 0; s < subCount; s++) {
          const t0 = s / subCount;
          const t1 = (s + 1) / subCount;
          const x0 = a.x + dx * t0;
          const z0 = a.z + dz * t0;
          const x1 = a.x + dx * t1;
          const z1 = a.z + dz * t1;
          const mx = (x0 + x1) * 0.5;
          const mz = (z0 + z1) * 0.5;

          if (Math.hypot(mx - center.x, mz - center.z) > TRACK_STREAM_RADIUS) continue;

          const y0 = getTerrainHeight(x0, z0, slopeMult) + SKYTRAIN_PLATFORM_HEIGHT - 0.15;
          const y1 = getTerrainHeight(x1, z1, slopeMult) + SKYTRAIN_PLATFORM_HEIGHT - 0.15;
          const sdx = x1 - x0;
          const sdz = z1 - z0;
          const horizLen = Math.hypot(sdx, sdz);
          const len3D = Math.hypot(horizLen, y1 - y0);
          const yaw = Math.atan2(sdx, sdz);
          const pitch = -Math.atan2(y1 - y0, horizLen);

          const gndM = getTerrainHeight(mx, mz, slopeMult);
          const my = (y0 + y1) * 0.5;
          const pillarH = Math.max(3.5, my - gndM + 1.2);

          spans.push({
            key: `tr_${line.id}_${i}_${s}`,
            mx,
            my,
            mz,
            len: len3D + 0.4,
            yaw,
            pitch,
            color: line.meta.color,
            pillars: [{ x: mx, y: gndM + pillarH * 0.5 - 0.8, z: mz, h: pillarH }],
          });
        }
      }
    }
    return spans;
  }, [network, center, slopeMult]);

  const visibleStations = useMemo(() => {
    return network.stations
      .filter((st) => Math.hypot(st.x - center.x, st.z - center.z) <= STATION_STREAM_RADIUS)
      .map((st) => ({
        st,
        baseY: getTerrainHeight(st.x, st.z, slopeMult),
      }));
  }, [network, center, slopeMult]);

  return (
    <group name="vancouver-skytrain-system">
      {/* 1. Elevated Concrete Guideways, Dual Steel Rails & Support Piers */}
      {trackSegments.map((seg) => (
        <group key={seg.key}>
          <group position={[seg.mx, seg.my, seg.mz]} rotation={[0, seg.yaw, 0]}>
            <group rotation={[seg.pitch, 0, 0]}>
              {/* Concrete Box Girder Viaduct */}
              <mesh position={[0, -0.35, 0]} castShadow receiveShadow>
                <boxGeometry args={[5.4, 0.72, seg.len]} />
                <meshStandardMaterial color="#94a3b8" roughness={0.86} />
              </mesh>
              {/* Line Color Side Fascia Stripe */}
              <mesh position={[2.73, -0.3, 0]}>
                <boxGeometry args={[0.08, 0.24, seg.len]} />
                <meshStandardMaterial color={seg.color} />
              </mesh>
              <mesh position={[-2.73, -0.3, 0]}>
                <boxGeometry args={[0.08, 0.24, seg.len]} />
                <meshStandardMaterial color={seg.color} />
              </mesh>
              {/* Dual Track Steel Rails (Inbound & Outbound) */}
              {[-2.05, -0.85, 0.85, 2.05].map((rx, ri) => (
                <mesh key={ri} position={[rx, 0.06, 0]}>
                  <boxGeometry args={[0.1, 0.1, seg.len]} />
                  <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.28} />
                </mesh>
              ))}
            </group>
          </group>

          {/* Concrete Support Pier */}
          {seg.pillars.map((p, pi) => (
            <mesh key={pi} position={[p.x, p.y, p.z]} castShadow>
              <cylinderGeometry args={[0.72, 0.86, p.h, 8]} />
              <meshStandardMaterial color="#64748b" roughness={0.9} />
            </mesh>
          ))}
        </group>
      ))}

      {/* 2. Walkable SkyTrain Stations (Concourse + Compass CVM + Fare Gates + Walkable Stairs + Elevated Platform) */}
      {visibleStations.map(({ st, baseY }) => (
        <SkyTrainStationMesh
          key={st.id}
          st={st}
          baseY={baseY}
          gateUnlocked={unlockedGateStationId === st.id}
        />
      ))}

      {/* 3. Live Animated Multi-Car SkyTrain Trains on all 3 Vancouver Lines (Termini strictly inside Vancouver!) */}
      {network.lines.map((line) => {
        const lineFreq = skytrainSchedule.lines[line.id as SkyTrainLineId];
        const count = lineFreq?.activeTrains ?? (line.id === 'millennium' ? 2 : 4);
        const hw = lineFreq?.headwayMin ?? line.meta.middayHeadwayMin;
        return Array.from({ length: count }).map((_, idx) => (
          <AnimatedSkyTrainSet
            key={`train_${line.id}_${idx}`}
            line={line}
            trainIndex={idx}
            totalTrains={count}
            slopeMult={slopeMult}
            headwayMin={hw}
          />
        ));
      })}
    </group>
  );
};
