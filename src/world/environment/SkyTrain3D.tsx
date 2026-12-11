import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RoadMapData } from '../../types/map';
import {
  getProjectedSkyTrainNetwork,
  getSkyTrainStationElevations,
  getSkyTrainTrackDeckY,
  ProjectedSkyTrainNetwork,
  ProjectedSkyTrainStation,
  SKYTRAIN_LINES,
  SKYTRAIN_TRACK_OFFSET,
  SkyTrainLineId,
  SkyTrainStationElevations,
} from '../data/vancouverSkytrain';
import {
  computeLiveStationBoardRows,
  evaluateTrainAtTime,
  getLineTimeline,
  LiveSkyTrainState,
} from '../data/skytrainSim';
import { getTerrainHeight } from '../utils/terrain';
import { liveWorldRefs, useGameStore } from '../../store/useGameStore';

interface SkyTrain3DProps {
  mapData: RoadMapData;
}

const TRACK_STREAM_RADIUS = 680;
const STATION_STREAM_RADIUS = 560;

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
  const suffix = st.isVancouverTerminus ? ' · 溫哥華終點站' : '';
  ctx.fillText(`${st.nameZh}${suffix}`, 104, 96);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  stationSignCache.set(st.id, tex);
  return tex;
}

function formatEtaBadge(etaSec: number, boardingNow: boolean, doorsClosing: boolean): {
  text: string;
  color: string;
} {
  if (boardingNow) {
    return doorsClosing
      ? { text: '即將關門', color: '#fbbf24' }
      : { text: '開門上客', color: '#4ade80' };
  }
  if (etaSec <= 10) return { text: '進站中', color: '#38bdf8' };
  if (etaSec < 60) return { text: `${etaSec} 秒`, color: '#fde047' };
  const m = Math.floor(etaSec / 60);
  const s = etaSec % 60;
  return { text: `${m}分${String(s).padStart(2, '0')}秒`, color: '#f8fafc' };
}

/**
 * Live 3D TransLink Digital Arrival Information Display Board (天車站班次資料牌).
 * Updates its crisp LED CanvasTexture every 1 second synced 1:1 with the real moving 3D SkyTrain trains!
 */
const StationScheduleBoard3D: React.FC<{
  st: ProjectedSkyTrainStation;
  network: ProjectedSkyTrainNetwork;
  trainCounts: Record<SkyTrainLineId, number>;
  headways: Record<SkyTrainLineId, number>;
  position: [number, number, number];
  rotationY?: number;
  width?: number;
  height?: number;
  doubleSided?: boolean;
}> = ({
  st,
  network,
  trainCounts,
  headways,
  position,
  rotationY = 0,
  width = 4.6,
  height = 1.65,
  doubleSided = true,
}) => {
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 192;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return { canvas: c, texture: t };
  }, []);

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  useEffect(() => {
    const redraw = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const rows = computeLiveStationBoardRows(
        st.id,
        network,
        liveWorldRefs.skytrainSimTimeSec,
        trainCounts,
        headways
      );

      ctx.fillStyle = '#060c16';
      ctx.fillRect(0, 0, 512, 192);

      // Top TransLink LED Header Strip
      const accent = SKYTRAIN_LINES[st.lines[0]].color;
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, 512, 34);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 18px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`NEXT TRAINS · 列車班次  (${st.nameEn})`, 14, 18);

      // Live schedule rows
      if (rows.length === 0) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 20px system-ui, sans-serif';
        ctx.fillText('正在同步 TransLink 班次資訊...', 18, 96);
      } else {
        const rowH = Math.min(44, Math.floor(132 / Math.max(2, rows.length)));
        rows.forEach((row, idx) => {
          const y = 44 + idx * rowH;
          ctx.fillStyle = idx % 2 === 0 ? '#0d1726' : '#09111e';
          ctx.fillRect(8, y, 496, rowH - 4);

          // Line color vertical bar
          ctx.fillStyle = row.lineColor;
          ctx.fillRect(10, y + 3, 7, rowH - 10);

          // Destination text
          ctx.fillStyle = '#f8fafc';
          ctx.font = '800 18px system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(`往 ${row.destination}`, 26, y + (rowH - 4) / 2);

          // Frequency hint
          ctx.fillStyle = '#64748b';
          ctx.font = '600 13px ui-monospace, monospace';
          ctx.textAlign = 'right';
          ctx.fillText(`每${row.headwayMin}分`, 364, y + (rowH - 4) / 2);

          // Live ETA / Boarding badge
          const badge = formatEtaBadge(row.etaSec, row.boardingNow, row.doorsClosing);
          ctx.fillStyle = badge.color;
          ctx.font = '900 19px ui-monospace, monospace';
          ctx.textAlign = 'right';
          ctx.fillText(badge.text, 494, y + (rowH - 4) / 2);
        });
      }

      // Bottom TransLink Footer
      ctx.fillStyle = '#38bdf8';
      ctx.font = '700 12px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('TRANSLINK SKYTRAIN · VANCOUVER ONLY', 14, 181);

      texture.needsUpdate = true;
    };

    redraw();
    const timer = window.setInterval(redraw, 1000);
    return () => window.clearInterval(timer);
  }, [canvas, texture, st.id, st.nameEn, st.lines, network, trainCounts, headways]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Dark Metallic LED Board Casing */}
      <mesh castShadow>
        <boxGeometry args={[width + 0.16, height + 0.16, 0.2]} />
        <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0, 0.11]}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
      {doubleSided && (
        <mesh position={[0, 0, -0.11]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[width, height]} />
          <meshBasicMaterial map={texture} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
};

/**
 * Interactive 3-Car Articulated SkyTrain with Walk-In Illuminated Cabin Interior & Animated Sliding Doors!
 * Reads its live state every frame directly from `liveWorldRefs.skytrainTrains` (zero React re-renders!).
 */
const LiveSkyTrainMesh: React.FC<{
  trainId: string;
  accentColor: string;
}> = ({ trainId, accentColor }) => {
  const rootRef = useRef<THREE.Group>(null);
  const doorRefs = useRef<Array<THREE.Mesh | null>>([]);
  const ledRefs = useRef<Array<THREE.MeshStandardMaterial | null>>([]);

  useFrame(() => {
    const grp = rootRef.current;
    if (!grp) return;
    const tr = liveWorldRefs.skytrainTrains.find((t) => t.id === trainId);
    if (!tr) {
      grp.visible = false;
      return;
    }

    const dxP = tr.x - liveWorldRefs.playerPos.x;
    const dzP = tr.z - liveWorldRefs.playerPos.z;
    const near = dxP * dxP + dzP * dzP < 780 * 780;
    grp.visible = near;
    if (!near) return;

    grp.position.set(tr.x, tr.y, tr.z);
    grp.rotation.order = 'YXZ';
    grp.rotation.set(tr.pitch, tr.rotY, 0);

    // Slide all 12 double door leaves smoothly open (0 -> ±0.88m) along the car body!
    const slideOffset = tr.doorOpenRatio * 0.88;
    for (let i = 0; i < doorRefs.current.length; i++) {
      const m = doorRefs.current[i];
      if (!m) continue;
      const baseZ = Number(m.userData.baseZ || 0);
      const slideSign = Number(m.userData.slideSign || 1);
      m.position.z = baseZ + slideSign * slideOffset;
    }

    // Door indicator LED strip color: Green (open/boarding), Amber (opening/closing), Red (cruising locked)
    const ledColor =
      tr.phase === 'boarding'
        ? '#22c55e'
        : tr.phase === 'doors_opening' || tr.phase === 'doors_closing'
          ? '#f59e0b'
          : '#ef4444';
    for (let i = 0; i < ledRefs.current.length; i++) {
      const mat = ledRefs.current[i];
      if (!mat) continue;
      mat.color.set(ledColor);
      mat.emissive.set(ledColor);
    }
  });

  let doorIdx = 0;
  let ledIdx = 0;

  return (
    <group ref={rootRef}>
      {[-12.0, 0, 12.0].map((carZ, carIndex) => (
        <group key={carIndex} position={[0, 0, carZ]}>
          {/* Walkable Lit Cabin Floor */}
          <mesh position={[0, -1.25, 0]} receiveShadow>
            <boxGeometry args={[2.54, 0.24, 11.2]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.7} />
          </mesh>
          {/* Illuminated Cabin Roof + HVAC Pod */}
          <mesh position={[0, 1.32, 0]} castShadow>
            <boxGeometry args={[2.56, 0.22, 11.2]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.5} roughness={0.3} />
          </mesh>
          <mesh position={[0, 1.19, 0]}>
            <boxGeometry args={[1.1, 0.05, 9.6]} />
            <meshStandardMaterial color="#fffbeb" emissive="#fef3c7" emissiveIntensity={1.6} />
          </mesh>
          <mesh position={[0, 1.54, 0]}>
            <boxGeometry args={[1.55, 0.22, 6.8]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.65} />
          </mesh>

          {/* Interior Blue TransLink Passenger Seats (front & rear bays, leaving central doorway wide open!) */}
          {[-3.4, 3.4].map((seatZ, si) => (
            <React.Fragment key={`seats_${si}`}>
              <mesh position={[-0.95, -0.78, seatZ]}>
                <boxGeometry args={[0.45, 0.42, 3.2]} />
                <meshStandardMaterial color="#1d4ed8" roughness={0.6} />
              </mesh>
              <mesh position={[0.95, -0.78, seatZ]}>
                <boxGeometry args={[0.45, 0.42, 3.2]} />
                <meshStandardMaterial color="#1d4ed8" roughness={0.6} />
              </mesh>
            </React.Fragment>
          ))}

          {/* Left & Right Solid Wall Sections (Front & Rear of the wide 2.2m Central Sliding Doorway!) */}
          {[-1.25, 1.25].map((sideX, sxIdx) => {
            const dLeftIdx = doorIdx++;
            const dRightIdx = doorIdx++;
            const myLedIdx = ledIdx++;
            return (
              <React.Fragment key={`wall_${sxIdx}`}>
                {/* Front & Rear Wall Panels with Windows */}
                {[-3.35, 3.35].map((wz, wi) => (
                  <group key={`panel_${wi}`} position={[sideX, 0.02, wz]}>
                    <mesh castShadow>
                      <boxGeometry args={[0.08, 2.34, 4.4]} />
                      <meshStandardMaterial color="#e2e8f0" metalness={0.5} roughness={0.28} />
                    </mesh>
                    {/* Line Accent Stripe */}
                    <mesh position={[Math.sign(sideX) * 0.03, -0.62, 0]}>
                      <boxGeometry args={[0.05, 0.34, 4.42]} />
                      <meshStandardMaterial color={accentColor} roughness={0.35} />
                    </mesh>
                    {/* Panoramic Window Glass */}
                    <mesh position={[Math.sign(sideX) * 0.02, 0.24, 0]}>
                      <boxGeometry args={[0.06, 1.02, 3.7]} />
                      <meshStandardMaterial
                        color="#0f172a"
                        transparent
                        opacity={0.55}
                        metalness={0.8}
                        roughness={0.12}
                      />
                    </mesh>
                  </group>
                ))}

                {/* Overhead Door Status LED Strip */}
                <mesh position={[sideX + Math.sign(sideX) * 0.05, 1.15, 0]}>
                  <boxGeometry args={[0.06, 0.12, 2.3]} />
                  <meshStandardMaterial
                    ref={(el) => {
                      ledRefs.current[myLedIdx] = el;
                    }}
                    color="#ef4444"
                    emissive="#ef4444"
                    emissiveIntensity={2.0}
                  />
                </mesh>

                {/* Animated Double Sliding Doors (Slide Open ±0.88m at stations!) */}
                <mesh
                  ref={(el) => {
                    doorRefs.current[dLeftIdx] = el;
                  }}
                  userData={{ baseZ: -0.56, slideSign: -1 }}
                  position={[sideX + Math.sign(sideX) * 0.04, 0.0, -0.56]}
                >
                  <boxGeometry args={[0.07, 2.22, 1.08]} />
                  <meshStandardMaterial
                    color="#cbd5e1"
                    metalness={0.55}
                    roughness={0.25}
                    transparent
                    opacity={0.92}
                  />
                </mesh>
                <mesh
                  ref={(el) => {
                    doorRefs.current[dRightIdx] = el;
                  }}
                  userData={{ baseZ: 0.56, slideSign: 1 }}
                  position={[sideX + Math.sign(sideX) * 0.04, 0.0, 0.56]}
                >
                  <boxGeometry args={[0.07, 2.22, 1.08]} />
                  <meshStandardMaterial
                    color="#cbd5e1"
                    metalness={0.55}
                    roughness={0.25}
                    transparent
                    opacity={0.92}
                  />
                </mesh>
              </React.Fragment>
            );
          })}

          {/* Front Nose Cab (Car 0) & Rear Cab (Car 2) */}
          {carIndex === 0 && (
            <group position={[0, 0, -5.62]}>
              <mesh castShadow>
                <boxGeometry args={[2.56, 2.55, 0.14]} />
                <meshStandardMaterial color="#e2e8f0" metalness={0.5} roughness={0.3} />
              </mesh>
              <mesh position={[0, 0.3, -0.05]}>
                <boxGeometry args={[2.1, 1.1, 0.06]} />
                <meshStandardMaterial color="#0f172a" metalness={0.85} roughness={0.12} />
              </mesh>
              <mesh position={[-0.78, -0.55, -0.06]}>
                <boxGeometry args={[0.42, 0.22, 0.06]} />
                <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={2.6} />
              </mesh>
              <mesh position={[0.78, -0.55, -0.06]}>
                <boxGeometry args={[0.42, 0.22, 0.06]} />
                <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={2.6} />
              </mesh>
            </group>
          )}
          {carIndex === 2 && (
            <group position={[0, 0, 5.62]}>
              <mesh castShadow>
                <boxGeometry args={[2.56, 2.55, 0.14]} />
                <meshStandardMaterial color="#e2e8f0" metalness={0.5} roughness={0.3} />
              </mesh>
              <mesh position={[0, 0.3, 0.05]}>
                <boxGeometry args={[2.1, 1.1, 0.06]} />
                <meshStandardMaterial color="#0f172a" metalness={0.85} roughness={0.12} />
              </mesh>
              <mesh position={[-0.78, -0.55, 0.06]}>
                <boxGeometry args={[0.42, 0.22, 0.06]} />
                <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={2.4} />
              </mesh>
              <mesh position={[0.78, -0.55, 0.06]}>
                <boxGeometry args={[0.42, 0.22, 0.06]} />
                <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={2.4} />
              </mesh>
            </group>
          )}
        </group>
      ))}
    </group>
  );
};

/**
 * Full Walkable Center-Island 3D Vancouver SkyTrain Station:
 * - Ground Concourse (lz +37.8..+48.5) + Entrance Arch + Live Ground Arrival Board + 2 Compass Vending Machines
 * - Row of 4 Animated Compass Fare Gates (lz +37.8)
 * - Walkable 22-Step Staircase climbing cleanly between tracks (lz +37.5 -> +22.0)
 * - Elevated Center Island Platform (lx -3.45..+3.45, lz -22..+22, y = +6.0m) flush with BOTH track doors!
 * - Overhead Double-Sided Live 3D Arrival Info Display Boards!
 */
const SkyTrainStationMesh: React.FC<{
  st: ProjectedSkyTrainStation;
  network: ProjectedSkyTrainNetwork;
  trainCounts: Record<SkyTrainLineId, number>;
  headways: Record<SkyTrainLineId, number>;
  elev: SkyTrainStationElevations;
  gateUnlocked: boolean;
}> = ({ st, network, trainCounts, headways, elev, gateUnlocked }) => {
  const signTex = useMemo(() => getStationSignTexture(st), [st]);
  const lineColor = SKYTRAIN_LINES[st.lines[0]].color;
  const stairSteps = 22;
  const stairRise = Math.max(2.0, elev.platformY - elev.concourseY);
  const rampDrop = Math.max(0.35, elev.concourseY - (elev.rampEndGroundY - 0.55));
  const rampLen = Math.hypot(5.2, rampDrop);
  const rampPitch = Math.atan2(rampDrop, 5.2);
  const platPierH = Math.max(4.0, elev.platformY - elev.pierBottomY);

  return (
    <group position={[st.x, 0, st.z]} rotation={[0, st.yaw, 0]}>
      {/* ─── 1. SLOPE-ADAPTIVE GROUND CONCOURSE PLAZA (Anchored at `elev.concourseY` — NEVER sunk on hills!) ─── */}
      <group position={[0, elev.concourseY, 0]}>
        {/* Deep concrete retaining foundation plinth extending 4.8m down so downhill embankments never float */}
        <mesh position={[0, -2.4, 43.2]} receiveShadow castShadow>
          <boxGeometry args={[12.2, 4.8, 11.4]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.82} />
        </mesh>
        {/* Darker architectural retaining wall trim around foundation skirt */}
        <mesh position={[0, -2.6, 43.2]}>
          <boxGeometry args={[12.35, 4.2, 11.55]} />
          <meshStandardMaterial color="#64748b" roughness={0.9} />
        </mesh>

        {/* Smooth Concrete Pedestrian Entry Ramp tapering cleanly from `concourseY` (lz +48.8) down into street/terrain (lz +54.0)! */}
        <mesh
          position={[0, -rampDrop * 0.5 - 0.14, 51.4]}
          rotation={[rampPitch, 0, 0]}
          receiveShadow
        >
          <boxGeometry args={[11.8, 0.36, rampLen]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.85} />
        </mesh>

        {/* Entrance Arch Portal at lz = +48.2 */}
        <group position={[0, 0, 48.2]}>
          <mesh position={[-5.2, 2.2, 0]} castShadow>
            <boxGeometry args={[0.45, 4.4, 0.45]} />
            <meshStandardMaterial color="#1e293b" metalness={0.5} roughness={0.4} />
          </mesh>
          <mesh position={[5.2, 2.2, 0]} castShadow>
            <boxGeometry args={[0.45, 4.4, 0.45]} />
            <meshStandardMaterial color="#1e293b" metalness={0.5} roughness={0.4} />
          </mesh>
          <mesh position={[0, 4.4, 0]} castShadow>
            <boxGeometry args={[11.0, 1.5, 0.55]} />
            <meshStandardMaterial color="#0f172a" roughness={0.4} />
          </mesh>
          <mesh position={[0, 4.4, 0.3]}>
            <planeGeometry args={[9.4, 1.35]} />
            <meshBasicMaterial map={signTex} />
          </mesh>
          <mesh position={[0, 4.4, -0.3]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[9.4, 1.35]} />
            <meshBasicMaterial map={signTex} />
          </mesh>
        </group>

        {/* Live 3D Ground Arrival Info Display Board (left side of concourse!) */}
        <group position={[-4.8, 0, 43.0]} rotation={[0, Math.PI / 2, 0]}>
          <mesh position={[-1.6, 1.4, 0]}>
            <cylinderGeometry args={[0.08, 0.08, 2.8, 8]} />
            <meshStandardMaterial color="#334155" metalness={0.7} />
          </mesh>
          <mesh position={[1.6, 1.4, 0]}>
            <cylinderGeometry args={[0.08, 0.08, 2.8, 8]} />
            <meshStandardMaterial color="#334155" metalness={0.7} />
          </mesh>
          <StationScheduleBoard3D
            st={st}
            network={network}
            trainCounts={trainCounts}
            headways={headways}
            position={[0, 2.25, 0]}
            width={3.8}
            height={1.4}
            doubleSided={true}
          />
        </group>

        {/* ─── 2. TWO COMPASS CARD VENDING MACHINES (CVM / 售票機 at lx = +4.6, lz = +41.8 & +44.2) ─── */}
        {[41.8, 44.2].map((mz, idx) => (
          <group key={`cvm_${idx}`} position={[4.6, 0, mz]} rotation={[0, -Math.PI / 2, 0]}>
            <mesh position={[0, 1.05, 0]} castShadow>
              <boxGeometry args={[1.15, 2.1, 0.72]} />
              <meshStandardMaterial color="#005DAA" metalness={0.35} roughness={0.35} />
            </mesh>
            <mesh position={[0, 1.3, 0.37]}>
              <planeGeometry args={[0.72, 0.56]} />
              <meshStandardMaterial
                color="#38bdf8"
                emissive="#0ea5e9"
                emissiveIntensity={1.5}
                roughness={0.15}
              />
            </mesh>
            <mesh position={[0, 0.72, 0.37]}>
              <boxGeometry args={[0.78, 0.22, 0.06]} />
              <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.3} />
            </mesh>
            <mesh position={[0, 1.88, 0.37]}>
              <boxGeometry args={[1.05, 0.24, 0.04]} />
              <meshStandardMaterial color="#f8fafc" emissive="#e0f2fe" emissiveIntensity={0.4} />
            </mesh>
          </group>
        ))}

        {/* ─── 3. COMPASS FARE GATES (閘機 across lx = -3.15..+3.15, lz = +37.8) ─── */}
        {[-3.15, -1.05, 1.05, 3.15].map((gx, idx) => (
          <group key={`gate_${idx}`} position={[gx, 0, 37.8]}>
            <mesh position={[0, 0.54, 0]} castShadow>
              <boxGeometry args={[0.34, 1.08, 1.45]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.72} roughness={0.28} />
            </mesh>
            <mesh position={[0, 1.09, 0.45]}>
              <boxGeometry args={[0.24, 0.04, 0.24]} />
              <meshStandardMaterial
                color={gateUnlocked ? '#22c55e' : '#38bdf8'}
                emissive={gateUnlocked ? '#22c55e' : '#0284c7'}
                emissiveIntensity={1.8}
              />
            </mesh>
            <mesh position={[0, 0.92, 0.74]}>
              <boxGeometry args={[0.22, 0.12, 0.04]} />
              <meshStandardMaterial
                color={gateUnlocked ? '#22c55e' : '#ef4444'}
                emissive={gateUnlocked ? '#22c55e' : '#dc2626'}
                emissiveIntensity={2.2}
              />
            </mesh>
            {idx < 3 && (
              <group position={[1.05, 0.56, 0]}>
                <mesh
                  position={[gateUnlocked ? -0.74 : -0.42, 0, 0]}
                  rotation={[0, gateUnlocked ? -1.15 : 0, 0]}
                >
                  <boxGeometry args={[0.8, 0.76, 0.06]} />
                  <meshStandardMaterial
                    color={gateUnlocked ? '#4ade80' : '#f87171'}
                    emissive={gateUnlocked ? '#16a34a' : '#dc2626'}
                    emissiveIntensity={0.45}
                    transparent
                    opacity={0.74}
                  />
                </mesh>
                <mesh
                  position={[gateUnlocked ? 0.74 : 0.42, 0, 0]}
                  rotation={[0, gateUnlocked ? 1.15 : 0, 0]}
                >
                  <boxGeometry args={[0.8, 0.76, 0.06]} />
                  <meshStandardMaterial
                    color={gateUnlocked ? '#4ade80' : '#f87171'}
                    emissive={gateUnlocked ? '#16a34a' : '#dc2626'}
                    emissiveIntensity={0.45}
                    transparent
                    opacity={0.74}
                  />
                </mesh>
              </group>
            )}
          </group>
        ))}

        {/* ─── 4. WALKABLE 22-STEP STAIRCASE (climbs dynamically from `concourseY` -> `platformY`!) ─── */}
        <group>
          {Array.from({ length: stairSteps }).map((_, i) => {
            const t = (i + 0.5) / stairSteps;
            const sz = 37.5 - t * 15.5;
            const sy = t * stairRise;
            return (
              <mesh key={`step_${i}`} position={[0, sy - 0.14, sz]} castShadow receiveShadow>
                <boxGeometry args={[6.8, 0.28, 0.85]} />
                <meshStandardMaterial color={i % 2 === 0 ? '#94a3b8' : '#cbd5e1'} roughness={0.85} />
              </mesh>
            );
          })}
          {/* Inclined Steel Handrails dynamically matching exact staircase angle */}
          {[-3.35, 3.35].map((rx, idx) => (
            <mesh
              key={`rail_${idx}`}
              position={[rx, stairRise * 0.5 + 0.95, 29.75]}
              rotation={[Math.atan2(stairRise, 15.5), 0, 0]}
            >
              <boxGeometry args={[0.12, 0.12, Math.hypot(15.5, stairRise) + 0.4]} />
              <meshStandardMaterial color="#334155" metalness={0.75} roughness={0.28} />
            </mesh>
          ))}
        </group>
      </group>

      {/* ─── 5. CENTER ISLAND ELEVATED PLATFORM + FULL-LENGTH TWIN TRACK DECKS (Anchored at exact `elev.platformY`!) ─── */}
      <group position={[0, elev.platformY, 0]}>
        {/* Full-length twin station guideway beds & rails (ensures terminus & interchange trains sit cleanly on rails!) */}
        {[-SKYTRAIN_TRACK_OFFSET, SKYTRAIN_TRACK_OFFSET].map((tx, ti) => (
          <group key={`st_track_${ti}`} position={[tx, -0.15, 0]}>
            <mesh position={[0, -0.35, 0]} castShadow receiveShadow>
              <boxGeometry args={[3.5, 0.7, 46.0]} />
              <meshStandardMaterial color="#94a3b8" roughness={0.86} />
            </mesh>
            <mesh position={[Math.sign(tx) * 1.77, -0.3, 0]}>
              <boxGeometry args={[0.08, 0.24, 46.0]} />
              <meshStandardMaterial color={lineColor} />
            </mesh>
            <mesh position={[-0.74, 0.05, 0]}>
              <boxGeometry args={[0.1, 0.1, 46.0]} />
              <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.28} />
            </mesh>
            <mesh position={[0.74, 0.05, 0]}>
              <boxGeometry args={[0.1, 0.1, 46.0]} />
              <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.28} />
            </mesh>
            <mesh position={[0, 0.03, 0]}>
              <boxGeometry args={[0.32, 0.06, 46.0]} />
              <meshStandardMaterial color="#475569" metalness={0.75} roughness={0.35} />
            </mesh>
          </group>
        ))}

        <mesh position={[0, -0.25, 0]} receiveShadow castShadow>
          <boxGeometry args={[6.9, 0.5, 44.5]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.8} />
        </mesh>
        {/* Bright Yellow Tactile Platform Safety Edges (flush with BOTH Track A & Track B train doors!) */}
        {[-3.18, 3.18].map((ex, i) => (
          <mesh key={`edge_${i}`} position={[ex, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.42, 44.0]} />
            <meshBasicMaterial color="#facc15" />
          </mesh>
        ))}
        {/* Deep Support Piers under Island Platform reaching solidly into hillside ground */}
        {[-15, 0, 15].map((pz, i) => (
          <mesh key={`pier_${i}`} position={[0, -platPierH / 2 - 0.25, pz]} castShadow>
            <cylinderGeometry args={[0.78, 0.94, platPierH, 10]} />
            <meshStandardMaterial color="#64748b" roughness={0.88} />
          </mesh>
        ))}

        {/* Modern Glass & Steel Overhead Canopy Roof */}
        <mesh position={[0, 4.35, 0]} castShadow>
          <boxGeometry args={[7.8, 0.2, 43.5]} />
          <meshStandardMaterial
            color="#e2e8f0"
            metalness={0.35}
            roughness={0.25}
            transparent
            opacity={0.85}
          />
        </mesh>
        {[-3.92, 3.92].map((fx, i) => (
          <mesh key={`trim_${i}`} position={[fx, 4.35, 0]}>
            <boxGeometry args={[0.1, 0.3, 43.7]} />
            <meshStandardMaterial color={lineColor} emissive={lineColor} emissiveIntensity={0.45} />
          </mesh>
        ))}
        {[-17, -5, 5, 17].map((cz, i) => (
          <mesh key={`col_${i}`} position={[0, 2.15, cz]} castShadow>
            <cylinderGeometry args={[0.18, 0.2, 4.3, 8]} />
            <meshStandardMaterial color="#475569" metalness={0.65} roughness={0.35} />
          </mesh>
        ))}

        {/* LIVE 3D PLATFORM DIGITAL ARRIVAL DISPLAY BOARDS (Facing passengers at top of stairs & mid-platform!) */}
        <StationScheduleBoard3D
          st={st}
          network={network}
          trainCounts={trainCounts}
          headways={headways}
          position={[0, 3.25, 11.5]}
          width={4.6}
          height={1.65}
          doubleSided={true}
        />
        <StationScheduleBoard3D
          st={st}
          network={network}
          trainCounts={trainCounts}
          headways={headways}
          position={[0, 3.25, -8.5]}
          width={4.6}
          height={1.65}
          doubleSided={true}
        />
      </group>
    </group>
  );
};

/**
 * Streams Twin Elevated SkyTrain Tracks (walkable!), Island-Platform Walkable Stations with Live Arrival Boards,
 * and Live Synchronized Stopping 3D SkyTrain Trains with Animated Sliding Doors!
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

  useEffect(() => {
    refreshTransLinkSchedule();
    const timer = window.setInterval(() => refreshTransLinkSchedule(), 120000);
    return () => window.clearInterval(timer);
  }, [refreshTransLinkSchedule]);

  const network = useMemo(() => getProjectedSkyTrainNetwork(mapData.origin), [mapData.origin]);

  const { trainCounts, headways, trainSpecs } = useMemo(() => {
    const counts: Record<SkyTrainLineId, number> = {
      expo: Math.max(4, skytrainSchedule.lines.expo?.activeTrains ?? 5),
      millennium: Math.max(2, skytrainSchedule.lines.millennium?.activeTrains ?? 3),
      canada: Math.max(4, skytrainSchedule.lines.canada?.activeTrains ?? 5),
    };
    const hws: Record<SkyTrainLineId, number> = {
      expo: skytrainSchedule.lines.expo?.headwayMin ?? 4,
      millennium: skytrainSchedule.lines.millennium?.headwayMin ?? 5,
      canada: skytrainSchedule.lines.canada?.headwayMin ?? 5,
    };
    const specs: Array<{
      id: string;
      lineId: SkyTrainLineId;
      accentColor: string;
      trainIndex: number;
      totalTrains: number;
    }> = [];
    for (const line of network.lines) {
      const cnt = counts[line.id];
      for (let i = 0; i < cnt; i++) {
        specs.push({
          id: `${line.id}_t${i}`,
          lineId: line.id,
          accentColor: line.meta.color,
          trainIndex: i,
          totalTrains: cnt,
        });
      }
    }
    return { trainCounts: counts, headways: hws, trainSpecs: specs };
  }, [network, skytrainSchedule]);

  // Central 60 FPS SkyTrain Simulation Loop -> writes all live train states to liveWorldRefs.skytrainTrains!
  useFrame((state) => {
    const simTime = state.clock.elapsedTime;
    liveWorldRefs.skytrainSimTimeSec = simTime;

    const updated: LiveSkyTrainState[] = [];
    for (const line of network.lines) {
      const tl = getLineTimeline(line);
      const cnt = trainCounts[line.id];
      for (let i = 0; i < cnt; i++) {
        updated.push(evaluateTrainAtTime(tl, i, cnt, simTime, slopeMult));
      }
    }
    liveWorldRefs.skytrainTrains = updated;

    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;
    if (Math.hypot(px - centerRef.current.x, pz - centerRef.current.z) > 155) {
      centerRef.current = { x: Math.round(px), z: Math.round(pz) };
      setCenter(centerRef.current);
    }
  });

  // Stream Twin Walkable Elevated Guideway Spans (-4.85m & +4.85m) + Support Piers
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
      pillarY: number;
      pillarH: number;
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

          const y0 = getSkyTrainTrackDeckY(line, i, t0, slopeMult, x0, z0);
          const y1 = getSkyTrainTrackDeckY(line, i, t1, slopeMult, x1, z1);
          const sdx = x1 - x0;
          const sdz = z1 - z0;
          const horizLen = Math.hypot(sdx, sdz);
          const len3D = Math.hypot(horizLen, y1 - y0);
          const yaw = Math.atan2(sdx, sdz);
          const pitch = -Math.atan2(y1 - y0, horizLen);

          const gndM = getTerrainHeight(mx, mz, slopeMult);
          const my = (y0 + y1) * 0.5;
          const pillarH = Math.max(5.5, my - gndM + 4.2);

          spans.push({
            key: `tr_${line.id}_${i}_${s}`,
            mx,
            my,
            mz,
            len: len3D + 0.5,
            yaw,
            pitch,
            color: line.meta.color,
            pillarY: my - pillarH * 0.5 - 0.6,
            pillarH,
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
        elev: getSkyTrainStationElevations(st, slopeMult),
      }));
  }, [network, center, slopeMult]);

  return (
    <group name="vancouver-skytrain-system">
      {/* 1. Twin Parallel Walkable Elevated Guideways (lx = -4.85m & +4.85m) + Support Crossbeams & Piers */}
      {trackSegments.map((seg) => (
        <group key={seg.key}>
          <group position={[seg.mx, seg.my, seg.mz]} rotation={[0, seg.yaw, 0]}>
            <group rotation={[seg.pitch, 0, 0]}>
              {[-SKYTRAIN_TRACK_OFFSET, SKYTRAIN_TRACK_OFFSET].map((tx, ti) => (
                <group key={`beam_${ti}`} position={[tx, 0, 0]}>
                  {/* Concrete Guideway Bed */}
                  <mesh position={[0, -0.35, 0]} castShadow receiveShadow>
                    <boxGeometry args={[3.5, 0.7, seg.len]} />
                    <meshStandardMaterial color="#94a3b8" roughness={0.86} />
                  </mesh>
                  {/* Line Color Outer Fascia Stripe */}
                  <mesh position={[Math.sign(tx) * 1.77, -0.3, 0]}>
                    <boxGeometry args={[0.08, 0.24, seg.len]} />
                    <meshStandardMaterial color={seg.color} />
                  </mesh>
                  {/* Twin Steel Rails + Center Linear Induction Reaction Rail */}
                  <mesh position={[-0.74, 0.05, 0]}>
                    <boxGeometry args={[0.1, 0.1, seg.len]} />
                    <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.28} />
                  </mesh>
                  <mesh position={[0.74, 0.05, 0]}>
                    <boxGeometry args={[0.1, 0.1, seg.len]} />
                    <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.28} />
                  </mesh>
                  <mesh position={[0, 0.03, 0]}>
                    <boxGeometry args={[0.32, 0.06, seg.len]} />
                    <meshStandardMaterial color="#475569" metalness={0.75} roughness={0.35} />
                  </mesh>
                </group>
              ))}
              {/* Transverse Pier Cap Crossbeam connecting twin guideways */}
              <mesh position={[0, -0.9, 0]}>
                <boxGeometry args={[SKYTRAIN_TRACK_OFFSET * 2 + 2.2, 0.65, 1.8]} />
                <meshStandardMaterial color="#64748b" roughness={0.9} />
              </mesh>
            </group>
          </group>

          {/* Central Support Pier Column */}
          <mesh position={[seg.mx, seg.pillarY, seg.mz]} castShadow>
            <cylinderGeometry args={[0.78, 0.94, seg.pillarH, 8]} />
            <meshStandardMaterial color="#64748b" roughness={0.9} />
          </mesh>
        </group>
      ))}

      {/* 2. Walkable Island-Platform Stations with Live 3D Arrival Boards, Compass CVM, Gates & Stairs */}
      {visibleStations.map(({ st, elev }) => (
        <SkyTrainStationMesh
          key={st.id}
          st={st}
          network={network}
          trainCounts={trainCounts}
          headways={headways}
          elev={elev}
          gateUnlocked={unlockedGateStationId === st.id}
        />
      ))}

      {/* 3. Live Stopping 3-Car SkyTrain Sets with Animated Sliding Doors & Walkable Cabin Interior */}
      {trainSpecs.map((ts) => (
        <LiveSkyTrainMesh key={ts.id} trainId={ts.id} accentColor={ts.accentColor} />
      ))}
    </group>
  );
};
