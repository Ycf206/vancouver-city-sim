import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { GPS_ROUTE_COLOR, liveWorldRefs, useGameStore } from '../store/useGameStore';
import {
  projectGeoPolygons,
  VANCOUVER_BEACHES,
  VANCOUVER_PARKS,
  VANCOUVER_WATER_BODIES,
} from '../world/data/vancouverWaterParks';
import { getMapSpatialIndex } from '../world/utils/spatialIndex';
import { queryLoadedBuildingAABBs } from '../world/environment/Buildings3D';

interface CircularMinimapProps {
  compact?: boolean;
}

/**
 * GTA-Style Circular Rotating Compass Radar Minimap:
 * - Rotates smoothly at 60 FPS with player facing/camera heading (forward = UP).
 * - Dynamic N / S / W / E compass badges orbit the circular bezel accurately.
 * - Environment-true colors: Pacific Blue water, Lush Green parks, Warm Sand beaches, clean asphalt roads.
 * - Zero traffic clutter (no traffic lights, STOP signs, bikeways, or crosswalk dots).
 * - Fixed Neon Purple (#d946ef) GPS navigation route.
 */
export const CircularMinimap: React.FC<CircularMinimapProps> = ({ compact = false }) => {
  const activeMap = useGameStore((s) => s.activeMap);
  const activeRoute = useGameStore((s) => s.activeRoute);
  const controlMode = useGameStore((s) => s.controlMode);
  const setShowWorldMapModal = useGameStore((s) => s.setShowWorldMapModal);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [radiusMeters, setRadiusMeters] = useState(185);
  const radiusRef = useRef(radiusMeters);
  radiusRef.current = radiusMeters;

  const activeRouteRef = useRef(activeRoute);
  activeRouteRef.current = activeRoute;

  const controlModeRef = useRef(controlMode);
  controlModeRef.current = controlMode;

  const sizePx = compact ? 132 : 172;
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

  // Smooth 60 FPS requestAnimationFrame radar drawing (zero React re-renders as you turn!)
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
          const radarR = sizePx / 2 - 12; // Leave room for orbiting N / S / W / E compass rim
          const scale = radarR / spanR;

          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, sizePx, sizePx);

          // 1. Circular Radar Clip
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, radarR, 0, Math.PI * 2);
          ctx.clip();

          // Urban land background
          ctx.fillStyle = '#222c38';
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

          // Environment layers: Lush Green Parks -> Warm Sand Beaches -> Pacific Blue Water
          drawPolys(envPolygons.parks, '#238c52', '#34b56c', 1.1);
          drawPolys(envPolygons.beaches, '#caa876', '#dfbe8f', 0.9);
          drawPolys(envPolygons.water, '#1e78b8', '#3ea5e8', 1.2);

          // Nearby real buildings footprints (subtle architectural blocks when zoomed in)
          if (spanR <= 260) {
            const bldgs = queryLoadedBuildingAABBs(viewMinX, viewMinZ, viewMaxX, viewMaxZ);
            if (bldgs.length > 0) {
              ctx.fillStyle = '#334052';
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

          // Local Roads & Bridges (clean asphalt palette — NO bikeways, NO signals, NO STOP signs!)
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

          const resW = Math.max(1.5, Math.min(5.2, 4.4 * scale));
          const colW = Math.max(2.1, Math.min(6.8, 5.8 * scale));
          const artW = Math.max(2.8, Math.min(9.5, 8.6 * scale));

          strokeClass((r) => !r.bridge && r.highway === 'residential', '#475569', resW);
          strokeClass((r) => !r.bridge && (r.highway === 'tertiary' || r.highway === 'oneway'), '#64748b', colW);
          strokeClass((r) => !r.bridge && (r.highway === 'primary' || r.highway === 'secondary'), '#8496ad', artW);
          strokeClass((r) => Boolean(r.bridge), '#0f172a', artW + 2.2);
          strokeClass((r) => Boolean(r.bridge), '#cbd5e1', artW);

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
            ctx.lineWidth = 8;
            ctx.stroke();
            ctx.strokeStyle = GPS_ROUTE_COLOR;
            ctx.lineWidth = 3.4;
            ctx.stroke();

            const dx = (route.destination.x - px) * scale;
            const dy = (route.destination.z - pz) * scale;
            ctx.beginPath();
            ctx.arc(dx, dy, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = GPS_ROUTE_COLOR;
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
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
            ctx.fillRect(-3.6, -5.2, 7.2, 10.4);
            ctx.strokeRect(-3.6, -5.2, 7.2, 10.4);
            ctx.restore();
          }

          ctx.restore(); // End world rotation
          ctx.restore(); // End circular clip

          // 2. Outer Circular Compass Bezel Ring
          ctx.beginPath();
          ctx.arc(cx, cy, radarR, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
          ctx.lineWidth = 2.4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, radarR + 1.5, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
          ctx.lineWidth = 2;
          ctx.stroke();

          // 3. Center Player Arrow (always points UP in heading-up radar!)
          ctx.save();
          ctx.translate(cx, cy);
          ctx.beginPath();
          ctx.moveTo(0, -7.5);
          ctx.lineTo(5.2, 6);
          ctx.lineTo(0, 2.8);
          ctx.lineTo(-5.2, 6);
          ctx.closePath();
          ctx.fillStyle = controlModeRef.current === 'on_foot' ? '#2dd4bf' : '#38bdf8';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.restore();

          // 4. Orbiting N / E / S / W Compass Markers around the Circular Rim!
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
            ctx.arc(bx, by, c.isNorth ? 9.2 : 7.8, 0, Math.PI * 2);
            ctx.fillStyle = c.isNorth ? '#dc2626' : '#0f172a';
            ctx.fill();
            ctx.strokeStyle = c.isNorth ? '#fecaca' : '#64748b';
            ctx.lineWidth = 1.25;
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.font = c.isNorth
              ? '900 10px system-ui, sans-serif'
              : '700 9px system-ui, sans-serif';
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
  }, [activeMap, envPolygons, sizePx, spatial]);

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
      <div className="relative" style={{ width: sizePx, height: sizePx }}>
        <canvas
          ref={canvasRef}
          onClick={() => setShowWorldMapModal(true)}
          style={{ width: sizePx, height: sizePx }}
          className="block cursor-pointer drop-shadow-[0_10px_24px_rgba(0,0,0,0.65)]"
          title="點擊開啟全溫哥華大地圖 (Tab)"
        />

        {/* Compact Zoom & Expand Controls tucked neatly on the lower-right rim */}
        {!compact && (
          <div className="absolute -right-2 bottom-1 flex flex-col gap-1">
            <button
              onClick={(e) => {
                e.stopPropagation();
                setRadiusMeters((prev) => Math.max(85, Math.round(prev * 0.78)));
              }}
              className="w-6 h-6 rounded-full bg-slate-950/90 hover:bg-slate-800 border border-slate-600 text-slate-200 flex items-center justify-center shadow"
              title="放大雷達"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setRadiusMeters((prev) => Math.min(460, Math.round(prev * 1.28)));
              }}
              className="w-6 h-6 rounded-full bg-slate-950/90 hover:bg-slate-800 border border-slate-600 text-slate-200 flex items-center justify-center shadow"
              title="縮小雷達"
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              onClick={() => setShowWorldMapModal(true)}
              className="w-6 h-6 rounded-full bg-fuchsia-600/90 hover:bg-fuchsia-500 border border-fuchsia-300 text-white flex items-center justify-center shadow"
              title="展開大地圖 (Tab)"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
