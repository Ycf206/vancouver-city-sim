import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GPS_ROUTE_COLOR, liveWorldRefs, useGameStore } from '../store/useGameStore';
import {
  projectGeoPolygons,
  VANCOUVER_BEACHES,
  VANCOUVER_PARKS,
  VANCOUVER_WATER_BODIES,
} from '../world/data/vancouverWaterParks';
import { getProjectedHospitals } from '../world/data/vancouverHospitals';
import { getProjectedSkyTrainNetwork, SKYTRAIN_LINES } from '../world/data/vancouverSkytrain';
import { getMapSpatialIndex } from '../world/utils/spatialIndex';
import { queryLoadedBuildingAABBs } from '../world/environment/Buildings3D';

interface CircularMinimapProps {
  compact?: boolean;
}

/**
 * Pure GTA-Style Circular Rotating Compass Radar Minimap:
 * - Rotates smoothly at 60 FPS with player facing/camera heading (forward = UP).
 * - Dynamic N / E / S / W compass markers orbit the bezel accurately.
 * - Clean tactical dark GTA cartography (no button clutter; scroll wheel zooms radar, click opens full World Map).
 * - Fixed Neon Purple (#d946ef) GPS navigation route.
 */
export const CircularMinimap: React.FC<CircularMinimapProps> = ({ compact = false }) => {
  const activeMap = useGameStore((s) => s.activeMap);
  const activeRoute = useGameStore((s) => s.activeRoute);
  const controlMode = useGameStore((s) => s.controlMode);
  const setShowWorldMapModal = useGameStore((s) => s.setShowWorldMapModal);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [radiusMeters, setRadiusMeters] = useState(175);
  const radiusRef = useRef(radiusMeters);
  radiusRef.current = radiusMeters;

  const activeRouteRef = useRef(activeRoute);
  activeRouteRef.current = activeRoute;

  const controlModeRef = useRef(controlMode);
  controlModeRef.current = controlMode;

  const sizePx = compact ? 132 : 176;
  const spatial = useMemo(() => getMapSpatialIndex(activeMap), [activeMap]);

  const envPolygons = useMemo(() => {
    const withBbox = (defs: typeof VANCOUVER_WATER_BODIES) =>
      projectGeoPolygons(defs, activeMap.origin).map((poly) => {
        let minX = Infinity,
          maxX = -Infinity,
          minZ = Infinity,
          maxZ = -Infinity;
        for (const p of poly.points) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
        return { ...poly, minX, maxX, minZ, maxZ };
      });
    return {
      water: withBbox(VANCOUVER_WATER_BODIES),
      parks: withBbox(VANCOUVER_PARKS),
      beaches: withBbox(VANCOUVER_BEACHES),
    };
  }, [activeMap.origin]);

  const hospitals = useMemo(
    () => getProjectedHospitals(activeMap.origin).filter((h) => h.inCity),
    [activeMap.origin]
  );
  const skytrainNet = useMemo(
    () => getProjectedSkyTrainNetwork(activeMap.origin),
    [activeMap.origin]
  );

  useEffect(() => {
    let rafId = 0;

    const drawFrame = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.round(sizePx * dpr);
        if (canvas.width !== targetW || canvas.height !== targetW) {
          canvas.width = targetW;
          canvas.height = targetW;
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          const px = liveWorldRefs.playerPos.x;
          const pz = liveWorldRefs.playerPos.z;
          const yaw = liveWorldRefs.cameraYaw;
          const spanR = radiusRef.current;
          const cx = sizePx / 2;
          const cy = sizePx / 2;
          const radarR = sizePx / 2 - 11;
          const scale = radarR / spanR;

          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, sizePx, sizePx);

          // 1. Circular Radar Clip
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, radarR, 0, Math.PI * 2);
          ctx.clip();

          // Sleek GTA dark urban land tone
          ctx.fillStyle = '#181e27';
          ctx.fillRect(0, 0, sizePx, sizePx);

          // Rotate world around player so facing direction (yaw) is always UP!
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(yaw);

          const viewMinX = px - spanR * 1.45;
          const viewMaxX = px + spanR * 1.45;
          const viewMinZ = pz - spanR * 1.45;
          const viewMaxZ = pz + spanR * 1.45;

          const drawPolys = (
            polys: typeof envPolygons.water,
            fill: string,
            stroke: string,
            lw = 1
          ) => {
            if (polys.length === 0) return;
            ctx.fillStyle = fill;
            ctx.strokeStyle = stroke;
            ctx.lineWidth = lw;
            for (let i = 0; i < polys.length; i++) {
              const poly = polys[i];
              if (
                poly.maxX < viewMinX ||
                poly.minX > viewMaxX ||
                poly.maxZ < viewMinZ ||
                poly.minZ > viewMaxZ
              ) {
                continue;
              }
              if (poly.points.length < 3) continue;
              ctx.beginPath();
              for (let k = 0; k < poly.points.length; k++) {
                const sx = (poly.points[k].x - px) * scale;
                const sy = (poly.points[k].z - pz) * scale;
                if (k === 0) ctx.moveTo(sx, sy);
                else ctx.lineTo(sx, sy);
              }
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
            }
          };

          drawPolys(envPolygons.parks, '#1e5c3e', '#2d8a5e', 1.0);
          drawPolys(envPolygons.beaches, '#8f7d60', '#a89472', 0.8);
          drawPolys(envPolygons.water, '#0f4c75', '#2a7eb5', 1.25);

          // Subtle architectural building blocks
          if (spanR <= 260) {
            const bldgs = queryLoadedBuildingAABBs(
              viewMinX,
              viewMinZ,
              viewMaxX,
              viewMaxZ,
              activeMap.origin
            );
            if (bldgs.length > 0) {
              ctx.fillStyle = '#252f3d';
              for (let i = 0; i < bldgs.length; i++) {
                const b = bldgs[i];
                const bw = b.halfW * 2 * scale;
                const bh = b.halfD * 2 * scale;
                if (bw < 1.1 && bh < 1.1) continue;
                const bx = (b.cx - px) * scale;
                const by = (b.cz - pz) * scale;
                if (Math.abs(b.rotY) > 0.02) {
                  ctx.save();
                  ctx.translate(bx, by);
                  ctx.rotate(-b.rotY);
                  ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
                  ctx.restore();
                } else {
                  ctx.fillRect(bx - bw * 0.5, by - bh * 0.5, bw, bh);
                }
              }
            }
          }

          // Clean GTA Two-Pass Roads & Bridges (dark casing + crisp road fill)
          const localRoads = spatial.queryRoadsInRadius(px, pz, spanR * 1.45);
          const strokeClass = (
            filter: (r: (typeof localRoads)[0]) => boolean,
            color: string,
            widthPx: number
          ) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = widthPx;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            for (let i = 0; i < localRoads.length; i++) {
              const r = localRoads[i];
              if (!filter(r) || r.points.length < 2) continue;
              ctx.moveTo((r.points[0].x - px) * scale, (r.points[0].z - pz) * scale);
              for (let k = 1; k < r.points.length; k++) {
                ctx.lineTo((r.points[k].x - px) * scale, (r.points[k].z - pz) * scale);
              }
            }
            ctx.stroke();
          };

          const resW = Math.max(1.6, Math.min(5.0, 4.3 * scale));
          const colW = Math.max(2.3, Math.min(6.8, 5.8 * scale));
          const artW = Math.max(3.1, Math.min(9.6, 8.6 * scale));

          strokeClass((r) => !r.bridge && r.highway === 'residential', '#3e4a5c', resW);
          strokeClass((r) => !r.bridge && (r.highway === 'tertiary' || r.highway === 'oneway'), '#5d6d82', colW);
          strokeClass((r) => !r.bridge && (r.highway === 'primary' || r.highway === 'secondary'), '#0b0f17', artW + 1.8);
          strokeClass((r) => !r.bridge && (r.highway === 'primary' || r.highway === 'secondary'), '#8b9cb3', artW);
          strokeClass((r) => Boolean(r.bridge), '#090d14', artW + 2.4);
          strokeClass((r) => Boolean(r.bridge), '#d2dce8', artW);

          // Fixed Neon Purple GPS Navigation Route
          const route = activeRouteRef.current;
          if (route && route.points.length >= 2) {
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            for (let i = 0; i < route.points.length; i++) {
              const rx = (route.points[i].x - px) * scale;
              const ry = (route.points[i].z - pz) * scale;
              if (i === 0) ctx.moveTo(rx, ry);
              else ctx.lineTo(rx, ry);
            }
            ctx.strokeStyle = `${GPS_ROUTE_COLOR}55`;
            ctx.lineWidth = 8.5;
            ctx.stroke();
            ctx.strokeStyle = GPS_ROUTE_COLOR;
            ctx.lineWidth = 3.5;
            ctx.stroke();

            const dx = (route.destination.x - px) * scale;
            const dy = (route.destination.z - pz) * scale;
            ctx.beginPath();
            ctx.arc(dx, dy, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = GPS_ROUTE_COLOR;
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }

          // SkyTrain Tracks on Radar (Vancouver Only)
          for (const line of skytrainNet.lines) {
            if (line.points.length < 2) continue;
            ctx.beginPath();
            for (let k = 0; k < line.points.length; k++) {
              const tx = (line.points[k].x - px) * scale;
              const ty = (line.points[k].z - pz) * scale;
              if (k === 0) ctx.moveTo(tx, ty);
              else ctx.lineTo(tx, ty);
            }
            ctx.strokeStyle = `${line.meta.color}cc`;
            ctx.lineWidth = 2.2;
            ctx.stroke();
          }

          // Nearby SkyTrain Stations as Large Circular Icon Dots (kept upright!)
          for (let i = 0; i < skytrainNet.stations.length; i++) {
            const st = skytrainNet.stations[i];
            if (st.x < viewMinX || st.x > viewMaxX || st.z < viewMinZ || st.z > viewMaxZ) continue;
            const sx = (st.x - px) * scale;
            const sy = (st.z - pz) * scale;
            ctx.save();
            ctx.translate(sx, sy);
            ctx.rotate(-yaw);
            ctx.beginPath();
            ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
            ctx.fillStyle = SKYTRAIN_LINES[st.lines[0]].color;
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(-3.6, -3.5, 7.2, 2.0);
            ctx.fillRect(-1.0, -3.5, 2.0, 7.0);
            ctx.restore();
          }

          // Nearby Hospitals as Large Circular Red Cross Icon Dots (kept upright!)
          for (let i = 0; i < hospitals.length; i++) {
            const h = hospitals[i];
            if (h.x < viewMinX || h.x > viewMaxX || h.z < viewMinZ || h.z > viewMaxZ) continue;
            const hx = (h.x - px) * scale;
            const hy = (h.z - pz) * scale;
            ctx.save();
            ctx.translate(hx, hy);
            ctx.rotate(-yaw);
            ctx.beginPath();
            ctx.arc(0, 0, 7.8, 0, Math.PI * 2);
            ctx.fillStyle = '#dc2626';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(-1.4, -4.4, 2.8, 8.8);
            ctx.fillRect(-4.4, -1.4, 8.8, 2.8);
            ctx.restore();
          }

          // Parked Personal Vehicle Marker when On Foot
          if (controlModeRef.current === 'on_foot') {
            const vx = (liveWorldRefs.vehiclePos.x - px) * scale;
            const vz = (liveWorldRefs.vehiclePos.z - pz) * scale;
            ctx.save();
            ctx.translate(vx, vz);
            ctx.rotate(-liveWorldRefs.vehicleRotY);
            ctx.fillStyle = '#38bdf8';
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.4;
            ctx.fillRect(-3.5, -5, 7, 10);
            ctx.strokeRect(-3.5, -5, 7, 10);
            ctx.restore();
          }

          ctx.restore(); // End world rotation

          // Subtle GTA inner radar vignette
          const vig = ctx.createRadialGradient(cx, cy, radarR * 0.65, cx, cy, radarR);
          vig.addColorStop(0, 'rgba(0,0,0,0)');
          vig.addColorStop(1, 'rgba(0,0,0,0.42)');
          ctx.fillStyle = vig;
          ctx.fillRect(0, 0, sizePx, sizePx);

          ctx.restore(); // End circular clip

          // 2. Crisp GTA Outer Ring Bezel
          ctx.beginPath();
          ctx.arc(cx, cy, radarR, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, radarR + 1.8, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
          ctx.lineWidth = 2.2;
          ctx.stroke();

          // 3. Center GTA White Player Arrow (always points UP!)
          ctx.save();
          ctx.translate(cx, cy);
          ctx.beginPath();
          ctx.moveTo(0, -8);
          ctx.lineTo(5.6, 6.2);
          ctx.lineTo(0, 2.8);
          ctx.lineTo(-5.6, 6.2);
          ctx.closePath();
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#090d14';
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();

          // 4. Orbiting N / E / S / W Compass Markers
          const sinY = Math.sin(yaw);
          const cosY = Math.cos(yaw);
          const compassR = radarR + 1.5;
          const cardinals: Array<{ label: string; ux: number; uy: number; isNorth?: boolean }> = [
            { label: 'N', ux: sinY, uy: -cosY, isNorth: true },
            { label: 'E', ux: cosY, uy: sinY },
            { label: 'S', ux: -sinY, uy: cosY },
            { label: 'W', ux: -cosY, uy: -sinY },
          ];

          for (const c of cardinals) {
            const bx = cx + c.ux * compassR;
            const by = cy + c.uy * compassR;
            ctx.beginPath();
            ctx.arc(bx, by, c.isNorth ? 8.5 : 7.0, 0, Math.PI * 2);
            ctx.fillStyle = c.isNorth ? '#ef4444' : 'rgba(10, 14, 22, 0.92)';
            ctx.fill();
            ctx.strokeStyle = c.isNorth ? '#ffffff' : 'rgba(255, 255, 255, 0.45)';
            ctx.lineWidth = 1.1;
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.font = c.isNorth
              ? '900 9.5px system-ui, sans-serif'
              : '700 8.5px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(c.label, bx, by + 0.5);
          }

          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(drawFrame);
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeMap, envPolygons, hospitals, skytrainNet, sizePx, spatial]);

  return (
    <div
      onWheel={(e) => {
        e.stopPropagation();
        setRadiusMeters((prev) =>
          Math.max(85, Math.min(460, Math.round(prev * (e.deltaY < 0 ? 0.82 : 1.22))))
        );
      }}
      className="relative flex flex-col items-center select-none"
    >
      <canvas
        ref={canvasRef}
        onClick={() => setShowWorldMapModal(true)}
        style={{ width: sizePx, height: sizePx }}
        className="block cursor-pointer drop-shadow-[0_12px_28px_rgba(0,0,0,0.85)]"
        title="點擊開啟地圖 (Tab) · 滾輪縮放雷達"
      />
    </div>
  );
};
