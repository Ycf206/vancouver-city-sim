import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Car,
  Footprints,
  LocateFixed,
  Map as MapIcon,
  Maximize,
  Navigation,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  GPS_ROUTE_COLOR,
  snapToNearestRoadLane,
  useGameStore,
} from '../store/useGameStore';
import { Vec2 } from '../types/map';
import {
  projectGeoPolygons,
  VANCOUVER_BEACHES,
  VANCOUVER_PARKS,
  VANCOUVER_WATER_BODIES,
} from '../world/data/vancouverWaterParks';
import { ensureBuildingTilesForBounds, queryLoadedBuildingAABBs } from '../world/environment/Buildings3D';
import { AddressSearchBar } from './AddressSearchBar';

const MIN_ZOOM = 1;
const MAX_ZOOM = 22;

/**
 * Clean GTA-Style Full-Screen Vancouver Open-World Map:
 * - Environment-true colors: Pacific Blue waterways, Lush Green parks, Warm Sand beaches, Urban Land & Roads.
 * - Zero traffic clutter (all traffic lights, STOP signs, bikeways, crosswalks & AI dots removed for clean exploration).
 * - Fixed Neon Purple (#d946ef) GPS navigation route (color selector removed).
 * - Supports both On-Foot Ground Teleport (anywhere in parks/beaches/streets) & Road Vehicle Teleport.
 */
export const WorldMapModal: React.FC = () => {
  const show = useGameStore((s) => s.showWorldMapModal);
  const setShow = useGameStore((s) => s.setShowWorldMapModal);
  const controlMode = useGameStore((s) => s.controlMode);
  const activeMap = useGameStore((s) => s.activeMap);
  const telemetry = useGameStore((s) => s.telemetry);
  const activeRoute = useGameStore((s) => s.activeRoute);
  const setRouteDestination = useGameStore((s) => s.setRouteDestination);
  const clearRoute = useGameStore((s) => s.clearRoute);
  const teleportPlayer = useGameStore((s) => s.teleportPlayer);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [clickedPin, setClickedPin] = useState<Vec2 | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 960, h: 600 });

  const bounds = useMemo(() => {
    let minX = -120,
      maxX = 120,
      minZ = -105,
      maxZ = 175;
    if (activeMap.roads.length > 0) {
      minX = Infinity;
      maxX = -Infinity;
      minZ = Infinity;
      maxZ = -Infinity;
      for (const r of activeMap.roads) {
        for (const p of r.points) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
      }
      const pad = Math.max(48, (maxX - minX) * 0.03);
      minX -= pad;
      maxX += pad;
      minZ -= pad;
      maxZ += pad;
    }
    const w = Math.max(120, maxX - minX);
    const h = Math.max(120, maxZ - minZ);
    return { minX, minZ, maxX, maxZ, w, h, cx: minX + w / 2, cz: minZ + h / 2 };
  }, [activeMap]);

  const [zoom, setZoom] = useState<number>(1);
  const [center, setCenter] = useState<Vec2>({ x: 0, z: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [bldgTileTick, setBldgTileTick] = useState(0);

  const dragRef = useRef({
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startCenter: { x: 0, z: 0 },
  });

  const clampCenter = useCallback(
    (c: Vec2, zLevel: number): Vec2 => {
      if (zLevel <= 1.01) return { x: bounds.cx, z: bounds.cz };
      const halfW = bounds.w / (2 * zLevel);
      const halfH = bounds.h / (2 * zLevel);
      const padX = bounds.w * 0.12;
      const padZ = bounds.h * 0.12;
      return {
        x: Math.max(bounds.minX + halfW - padX, Math.min(bounds.maxX - halfW + padX, c.x)),
        z: Math.max(bounds.minZ + halfH - padZ, Math.min(bounds.maxZ - halfH + padZ, c.z)),
      };
    },
    [bounds]
  );

  useEffect(() => {
    if (!show) return;
    const measure = () => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
      }
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [show]);

  useEffect(() => {
    if (!show) return;
    const initialZoom = bounds.w > 6000 ? 4.2 : 1.0;
    setZoom(initialZoom);
    setCenter(clampCenter({ x: telemetry.x, z: telemetry.z }, initialZoom));
  }, [show, bounds.w, clampCenter]);

  const baseScale = useMemo(() => {
    return Math.min(canvasSize.w / bounds.w, canvasSize.h / bounds.h) * 0.96;
  }, [canvasSize, bounds]);

  const pxPerMeter = baseScale * zoom;

  const worldToScreen = useCallback(
    (wx: number, wz: number): [number, number] => [
      canvasSize.w * 0.5 + (wx - center.x) * pxPerMeter,
      canvasSize.h * 0.5 + (wz - center.z) * pxPerMeter,
    ],
    [canvasSize, center, pxPerMeter]
  );

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Vec2 | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: center.x + (sx - canvasSize.w * 0.5) / pxPerMeter,
        z: center.z + (sy - canvasSize.h * 0.5) / pxPerMeter,
      };
    },
    [canvasSize, center, pxPerMeter]
  );

  const applyZoom = useCallback(
    (factor: number, focusWorld?: Vec2) => {
      setZoom((prevZoom) => {
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prevZoom * factor));
        if (Math.abs(nextZoom - prevZoom) < 1e-4) return prevZoom;
        if (focusWorld) {
          const ratio = prevZoom / nextZoom;
          setCenter((prevC) =>
            clampCenter(
              {
                x: focusWorld.x + (prevC.x - focusWorld.x) * ratio,
                z: focusWorld.z + (prevC.z - focusWorld.z) * ratio,
              },
              nextZoom
            )
          );
        } else {
          setCenter((prevC) => clampCenter(prevC, nextZoom));
        }
        return nextZoom;
      });
    },
    [clampCenter]
  );

  useEffect(() => {
    if (!show) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const focus = clientToWorld(e.clientX, e.clientY);
      const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
      applyZoom(factor, focus ?? undefined);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [show, clientToWorld, applyZoom]);

  const envPolygons = useMemo(() => {
    return {
      water: projectGeoPolygons(VANCOUVER_WATER_BODIES, activeMap.origin),
      parks: projectGeoPolygons(VANCOUVER_PARKS, activeMap.origin),
      beaches: projectGeoPolygons(VANCOUVER_BEACHES, activeMap.origin),
    };
  }, [activeMap.origin]);

  // High-FPS Environment-Colored Canvas Render (NO Traffic Clutter!)
  useEffect(() => {
    if (!show) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = canvasSize.w;
    const H = canvasSize.h;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Urban land base color
    ctx.fillStyle = '#1e2835';
    ctx.fillRect(0, 0, W, H);

    const viewMinX = center.x - (W * 0.55) / pxPerMeter;
    const viewMaxX = center.x + (W * 0.55) / pxPerMeter;
    const viewMinZ = center.z - (H * 0.55) / pxPerMeter;
    const viewMaxZ = center.z + (H * 0.55) / pxPerMeter;
    const viewMetersW = viewMaxX - viewMinX;

    // 1. Environment Layers: Parks (Green) -> Beaches (Warm Sand) -> Water (Pacific Blue)
    const drawPolys = (
      polys: typeof envPolygons.parks,
      fill: string,
      stroke: string,
      lineW: number,
      drawNames = false
    ) => {
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineW;
      for (const poly of polys) {
        if (poly.points.length < 3) continue;
        let sumX = 0,
          sumZ = 0;
        ctx.beginPath();
        poly.points.forEach((p, idx) => {
          sumX += p.x;
          sumZ += p.z;
          const [sx, sy] = worldToScreen(p.x, p.z);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        if (drawNames && viewMetersW < 9000) {
          const [lx, ly] = worldToScreen(sumX / poly.points.length, sumZ / poly.points.length);
          if (lx > -40 && lx < W + 40 && ly > -20 && ly < H + 20) {
            ctx.save();
            ctx.fillStyle = 'rgba(220, 252, 231, 0.88)';
            ctx.font = '700 10.5px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(poly.name, lx, ly);
            ctx.restore();
          }
        }
      }
    };

    drawPolys(envPolygons.parks, '#1f7a48', '#33b56c', 1.2, true);
    drawPolys(envPolygons.beaches, '#c9a774', '#e0be8b', 1.0, false);
    drawPolys(envPolygons.water, '#1c6ea8', '#3ea3e6', 1.4, false);

    // 2. Real Building Footprints (streamed cleanly when zoomed in < 3.4km)
    if (viewMetersW < 3400) {
      if (activeMap.id === 'vancouver-city-full') {
        ensureBuildingTilesForBounds(viewMinX, viewMinZ, viewMaxX, viewMaxZ).then((loadedNew) => {
          if (loadedNew) setBldgTileTick((t) => t + 1);
        });
        const tileBldgs = queryLoadedBuildingAABBs(viewMinX, viewMinZ, viewMaxX, viewMaxZ);
        if (tileBldgs.length > 0) {
          ctx.fillStyle = '#2d3a4b';
          ctx.strokeStyle = '#3f5168';
          ctx.lineWidth = 0.6;
          const strokeDetail = viewMetersW < 1200;
          for (let i = 0; i < tileBldgs.length; i++) {
            const b = tileBldgs[i];
            const bw = b.halfW * 2 * pxPerMeter;
            const bh = b.halfD * 2 * pxPerMeter;
            if (bw < 0.7 && bh < 0.7) continue;
            if (Math.abs(b.rotY) > 0.015) {
              const [scx, scy] = worldToScreen(b.cx, b.cz);
              ctx.save();
              ctx.translate(scx, scy);
              ctx.rotate(-b.rotY);
              ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
              if (strokeDetail) ctx.strokeRect(-bw * 0.5, -bh * 0.5, bw, bh);
              ctx.restore();
            } else {
              const [sx0, sy0] = worldToScreen(b.minX, b.minZ);
              ctx.fillRect(sx0, sy0, bw, bh);
              if (strokeDetail) ctx.strokeRect(sx0, sy0, bw, bh);
            }
          }
        }
      }
    }

    // 3. Clean Road & Bridge Network (NO bikeways, NO traffic signals, NO STOP signs, NO crosswalk dots!)
    const drawRoadLayer = (
      predicate: (r: (typeof activeMap.roads)[0]) => boolean,
      color: string,
      widthPx: number
    ) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = widthPx;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < activeMap.roads.length; i++) {
        const r = activeMap.roads[i];
        if (!predicate(r)) continue;
        const pts = r.points;
        if (pts.length < 2) continue;
        const p0 = pts[0];
        const pLast = pts[pts.length - 1];
        if (
          Math.max(p0.x, pLast.x) < viewMinX ||
          Math.min(p0.x, pLast.x) > viewMaxX ||
          Math.max(p0.z, pLast.z) < viewMinZ ||
          Math.min(p0.z, pLast.z) > viewMaxZ
        ) {
          continue;
        }
        const [sx0, sy0] = worldToScreen(pts[0].x, pts[0].z);
        ctx.moveTo(sx0, sy0);
        for (let k = 1; k < pts.length; k++) {
          const [sx, sy] = worldToScreen(pts[k].x, pts[k].z);
          ctx.lineTo(sx, sy);
        }
      }
      ctx.stroke();
    };

    const resW = Math.max(0.8, Math.min(5.2, 4.0 * pxPerMeter));
    const colW = Math.max(1.2, Math.min(6.8, 5.4 * pxPerMeter));
    const artW = Math.max(1.9, Math.min(10.5, 8.8 * pxPerMeter));

    drawRoadLayer((r) => !r.bridge && r.highway === 'residential', '#425166', resW);
    drawRoadLayer((r) => !r.bridge && (r.highway === 'tertiary' || r.highway === 'oneway'), '#5b6d85', colW);
    drawRoadLayer((r) => !r.bridge && (r.highway === 'primary' || r.highway === 'secondary'), '#8094ad', artW);
    drawRoadLayer((r) => Boolean(r.bridge), '#0f172a', artW + 2.4);
    drawRoadLayer((r) => Boolean(r.bridge), '#cbd5e1', artW);

    // Clean street name labels when zoomed in (no traffic icons)
    if (viewMetersW < 2800) {
      let drawn = 0;
      const seenNames = new Set<string>();
      ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
      ctx.font = '600 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (let i = 0; i < activeMap.intersections.length && drawn < 36; i += 2) {
        const inter = activeMap.intersections[i];
        if (inter.x < viewMinX || inter.x > viewMaxX || inter.z < viewMinZ || inter.z > viewMaxZ) continue;
        const label = inter.streetNames[0];
        if (!label || seenNames.has(label)) continue;
        seenNames.add(label);
        const [sx, sy] = worldToScreen(inter.x, inter.z);
        ctx.fillText(label, sx, sy - 4);
        drawn++;
      }
    }

    // 4. Fixed Neon Purple GPS Navigation Route
    if (activeRoute && activeRoute.points.length >= 2) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      activeRoute.points.forEach((p, idx) => {
        const [sx, sy] = worldToScreen(p.x, p.z);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.strokeStyle = `${GPS_ROUTE_COLOR}55`;
      ctx.lineWidth = 11;
      ctx.stroke();

      ctx.strokeStyle = GPS_ROUTE_COLOR;
      ctx.lineWidth = 4.5;
      ctx.stroke();

      const [dx, dy] = worldToScreen(activeRoute.destination.x, activeRoute.destination.z);
      ctx.beginPath();
      ctx.arc(dx, dy, 7, 0, Math.PI * 2);
      ctx.fillStyle = GPS_ROUTE_COLOR;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    } else if (clickedPin) {
      const [dx, dy] = worldToScreen(clickedPin.x, clickedPin.z);
      ctx.beginPath();
      ctx.arc(dx, dy, 7, 0, Math.PI * 2);
      ctx.fillStyle = GPS_ROUTE_COLOR;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    // 5. Parked Personal Vehicle Marker (when exploring on foot)
    if (controlMode === 'on_foot') {
      const [vx, vy] = worldToScreen(telemetry.vehicleX, telemetry.vehicleZ);
      ctx.save();
      ctx.translate(vx, vy);
      ctx.rotate(-telemetry.vehicleRotY);
      ctx.fillStyle = '#0ea5e9';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.fillRect(-5, -7, 10, 14);
      ctx.strokeRect(-5, -7, 10, 14);
      ctx.restore();
    }

    // 6. Active Player Arrow
    const [px, py] = worldToScreen(telemetry.x, telemetry.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-telemetry.headingYaw);
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 7.5);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-7, 7.5);
    ctx.closePath();
    ctx.fillStyle = controlMode === 'on_foot' ? '#2dd4bf' : '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }, [
    show,
    canvasSize,
    activeMap,
    center,
    pxPerMeter,
    worldToScreen,
    activeRoute,
    clickedPin,
    controlMode,
    telemetry.x,
    telemetry.z,
    telemetry.headingYaw,
    telemetry.vehicleX,
    telemetry.vehicleZ,
    telemetry.vehicleRotY,
    bldgTileTick,
    envPolygons,
  ]);

  if (!show) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCenter: { ...center },
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startClientX;
    const dy = e.clientY - dragRef.current.startClientY;
    if (Math.hypot(dx, dy) > 5) dragRef.current.moved = true;
    if (!dragRef.current.moved) return;

    const nx = dragRef.current.startCenter.x - dx / pxPerMeter;
    const nz = dragRef.current.startCenter.z - dy / pxPerMeter;
    setCenter(clampCenter({ x: nx, z: nz }, zoom));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (!wasMoved) {
      const hit = clientToWorld(e.clientX, e.clientY);
      if (!hit) return;
      setClickedPin(hit);
      setRouteDestination(hit, '導航目標');
    }
  };

  const handleCenterOnPlayer = () => {
    const targetZ = Math.max(zoom, bounds.w > 6000 ? 8 : 2.5);
    setZoom(targetZ);
    setCenter(clampCenter({ x: telemetry.x, z: telemetry.z }, targetZ));
  };

  const handleResetOverview = () => {
    setZoom(1);
    setCenter({ x: bounds.cx, z: bounds.cz });
  };

  const handleTeleportDrive = () => {
    const target = clickedPin || activeRoute?.destination;
    if (!target) return;
    const snapped = snapToNearestRoadLane(target.x, target.z, activeMap);
    teleportPlayer(snapped.x, snapped.z, snapped.rotationY, false);
    setShow(false);
  };

  const handleTeleportWalk = () => {
    const target = clickedPin || activeRoute?.destination;
    if (!target) return;
    teleportPlayer(target.x, target.z, undefined, true);
    setShow(false);
  };

  const activeTarget = clickedPin || activeRoute?.destination;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-5xl h-[90vh] sm:h-[88vh] rounded-2xl bg-[#0b1220] border border-slate-700 shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-3 sm:px-4 py-2.5 sm:py-3 bg-[#080e1a] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <MapIcon className="w-5 h-5 text-fuchsia-400" />
            <div>
              <h2 className="text-sm font-bold">全溫哥華開放世界地圖 (Vancouver City Sim)</h2>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                縮放／拖曳瀏覽全城 · 點擊任意地點設定霓虹紫導航路線，或直接步行／駕車傳送
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-1 max-w-sm">
            <AddressSearchBar onJumpComplete={() => setShow(false)} />
            <button
              onClick={() => setShow(false)}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Interactive 60 FPS Environment-Colored Canvas Map */}
        <div ref={containerRef} className="relative flex-1 bg-[#1e2835] overflow-hidden">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`w-full h-full block select-none touch-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-crosshair'
            }`}
          />

          {/* Floating Zoom & Pan Toolbar */}
          <div className="absolute right-3 top-3 z-20 flex flex-col items-center gap-1 rounded-xl bg-[#0b1220]/95 border border-slate-700 p-1.5 shadow-xl">
            <button
              onClick={() => applyZoom(1.42)}
              disabled={zoom >= MAX_ZOOM - 0.01}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white flex items-center justify-center transition"
              title="放大地圖"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <div className="text-[10px] font-mono font-bold text-sky-300 py-0.5 select-none">
              {zoom.toFixed(1)}x
            </div>
            <button
              onClick={() => applyZoom(1 / 1.42)}
              disabled={zoom <= MIN_ZOOM + 0.01}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white flex items-center justify-center transition"
              title="縮小地圖"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <div className="w-6 h-px bg-slate-700 my-0.5" />
            <button
              onClick={handleCenterOnPlayer}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-sky-500/30 text-sky-300 hover:text-white flex items-center justify-center transition"
              title="置中玩家位置"
            >
              <LocateFixed className="w-4 h-4" />
            </button>
            <button
              onClick={handleResetOverview}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition"
              title="全溫哥華總覽"
            >
              <Maximize className="w-4 h-4" />
            </button>
          </div>

          {/* Clean Environment-Only Legend (ZERO Traffic Data!) */}
          <div className="absolute left-3 bottom-3 rounded-xl bg-[#0b1220]/95 border border-slate-700 px-3 py-2 text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1.5 shadow-lg max-w-[92%]">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-teal-400 border border-white" /> 玩家位置
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded bg-sky-400 border border-white" /> 我的座駕
            </span>
            <span className="flex items-center gap-1.5 text-sky-300">
              <span className="w-3 h-2.5 rounded bg-[#1c6ea8] border border-[#3ea3e6]" /> 水域
            </span>
            <span className="flex items-center gap-1.5 text-emerald-300">
              <span className="w-3 h-2.5 rounded bg-[#1f7a48] border border-[#33b56c]" /> 公園綠地
            </span>
            <span className="flex items-center gap-1.5 text-amber-200">
              <span className="w-3 h-2.5 rounded bg-[#c9a774]" /> 沙灘
            </span>
            <span className="flex items-center gap-1.5 text-fuchsia-300">
              <span className="w-3.5 h-1.5 rounded bg-[#d946ef]" /> 導航路線
            </span>
          </div>
        </div>

        {/* Clean Footer Action Bar (Route Color Selector Removed — Fixed Neon Purple!) */}
        <div className="px-4 py-2.5 bg-[#080e1a] border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            {activeRoute ? (
              <span className="text-fuchsia-300 font-semibold flex items-center gap-1.5">
                <Navigation className="w-3.5 h-3.5" />
                {activeRoute.nextTurnHint}（約 {activeRoute.totalDistanceMeters}m）
              </span>
            ) : (
              <span className="text-slate-400">
                點擊地圖任意位置（公園、海灘或道路）建立導航路線或傳送
              </span>
            )}
          </div>

          {activeTarget && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={handleTeleportWalk}
                className="px-3 py-1.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold flex items-center gap-1"
              >
                <Footprints className="w-3.5 h-3.5" /> 步行傳送至此
              </button>
              <button
                onClick={handleTeleportDrive}
                className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold flex items-center gap-1"
              >
                <Car className="w-3.5 h-3.5" /> 駕車傳送至路面
              </button>
              <button
                onClick={() => {
                  clearRoute();
                  setClickedPin(null);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> 清除
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
