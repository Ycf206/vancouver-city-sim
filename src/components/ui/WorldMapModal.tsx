import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  LocateFixed,
  Map as MapIcon,
  Maximize,
  Navigation,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { liveWorldRefs, snapToNearestRoadLane, useSimStore } from '../../store/useSimStore';
import { Vec2 } from '../../types/map';
import { AddressSearchBar } from './AddressSearchBar';

const ROUTE_COLORS: Array<{ hex: '#d946ef' | '#22d3ee' | '#facc15'; label: string }> = [
  { hex: '#d946ef', label: 'GTA 霓虹紫' },
  { hex: '#22d3ee', label: '極光青藍' },
  { hex: '#facc15', label: '黃金路線' },
];

const MIN_ZOOM = 1;
const MAX_ZOOM = 10;

export const WorldMapModal: React.FC = () => {
  const show = useSimStore((s) => s.showWorldMapModal);
  const setShow = useSimStore((s) => s.setShowWorldMapModal);
  const activeMap = useSimStore((s) => s.activeMap);
  const telemetry = useSimStore((s) => s.telemetry);
  const activeRoute = useSimStore((s) => s.activeRoute);
  const setRouteDestination = useSimStore((s) => s.setRouteDestination);
  const clearRoute = useSimStore((s) => s.clearRoute);
  const teleportVehicle = useSimStore((s) => s.teleportVehicle);
  const routeColor = useSimStore((s) => s.settings.routeColor);
  const updateSettings = useSimStore((s) => s.updateSettings);

  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [clickedPin, setClickedPin] = useState<Vec2 | null>(null);

  // Compute full map bounds
  const bounds = useMemo(() => {
    let minX = -120;
    let maxX = 120;
    let minZ = -105;
    let maxZ = 175;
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
      minX -= 48;
      maxX += 48;
      minZ -= 48;
      maxZ += 48;
    }
    const w = Math.max(120, maxX - minX);
    const h = Math.max(120, maxZ - minZ);
    return { minX, minZ, maxX, maxZ, w, h, cx: minX + w / 2, cz: minZ + h / 2 };
  }, [activeMap]);

  const [zoom, setZoom] = useState<number>(1);
  const [center, setCenter] = useState<Vec2>({ x: 0, z: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startClientX: number;
    startClientY: number;
    startCenter: Vec2;
  }>({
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

  // Initialize zoom & center cleanly whenever the modal opens or map changes
  useEffect(() => {
    if (!show) return;
    const defaultZ = bounds.w > 900 ? 2.2 : 1;
    setZoom(defaultZ);
    setCenter(
      defaultZ > 1
        ? clampCenter({ x: liveWorldRefs.playerPos.x, z: liveWorldRefs.playerPos.z }, defaultZ)
        : { x: bounds.cx, z: bounds.cz }
    );
  }, [show, activeMap.id, bounds, clampCenter]);

  const vbW = bounds.w / zoom;
  const vbH = bounds.h / zoom;
  const vbMinX = center.x - vbW / 2;
  const vbMinZ = center.z - vbH / 2;

  // Convert screen pointer coordinates into exact world (x, z) inside the zoomed SVG viewBox
  const clientToWorld = useCallback(
    (clientX: number, clientY: number): { wx: number; wz: number; metersPerPx: number } | null => {
      const svg = svgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      const svgAspect = rect.width / rect.height;
      const vbAspect = vbW / vbH;
      let renderedW = rect.width;
      let renderedH = rect.height;
      let offsetX = 0;
      let offsetY = 0;

      if (svgAspect > vbAspect) {
        renderedW = rect.height * vbAspect;
        offsetX = (rect.width - renderedW) / 2;
      } else {
        renderedH = rect.width / vbAspect;
        offsetY = (rect.height - renderedH) / 2;
      }

      const normX = (clientX - rect.left - offsetX) / renderedW;
      const normY = (clientY - rect.top - offsetY) / renderedH;
      return {
        wx: vbMinX + normX * vbW,
        wz: vbMinZ + normY * vbH,
        metersPerPx: vbW / renderedW,
      };
    },
    [vbMinX, vbMinZ, vbW, vbH]
  );

  const applyZoom = useCallback(
    (factor: number, focusWorld?: Vec2) => {
      setZoom((prevZoom) => {
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((prevZoom * factor).toFixed(3))));
        if (Math.abs(nextZoom - prevZoom) < 0.001) return prevZoom;
        setCenter((prevCenter) => {
          if (nextZoom <= 1.01) return { x: bounds.cx, z: bounds.cz };
          if (focusWorld) {
            const ratio = prevZoom / nextZoom;
            const nx = focusWorld.x + (prevCenter.x - focusWorld.x) * ratio;
            const nz = focusWorld.z + (prevCenter.z - focusWorld.z) * ratio;
            return clampCenter({ x: nx, z: nz }, nextZoom);
          }
          return clampCenter(prevCenter, nextZoom);
        });
        return nextZoom;
      });
    },
    [bounds.cx, bounds.cz, clampCenter]
  );

  // Non-passive wheel listener so mouse-wheel zooming is smooth and never scrolls the background page
  useEffect(() => {
    if (!show) return;
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const focus = clientToWorld(e.clientX, e.clientY);
      const factor = e.deltaY < 0 ? 1.24 : 1 / 1.24;
      applyZoom(factor, focus ? { x: focus.wx, z: focus.wz } : undefined);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [show, clientToWorld, applyZoom]);

  if (!show) return null;

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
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

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startClientX;
    const dy = e.clientY - dragRef.current.startClientY;
    if (Math.hypot(dx, dy) > 5) {
      dragRef.current.moved = true;
    }
    if (!dragRef.current.moved) return;

    const hit = clientToWorld(e.clientX, e.clientY);
    if (!hit) return;
    const nx = dragRef.current.startCenter.x - dx * hit.metersPerPx;
    const nz = dragRef.current.startCenter.z - dy * hit.metersPerPx;
    setCenter(clampCenter({ x: nx, z: nz }, zoom));
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current.active) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }

    if (!wasMoved) {
      const hit = clientToWorld(e.clientX, e.clientY);
      if (!hit) return;
      const pt = { x: hit.wx, z: hit.wz };
      setClickedPin(pt);
      setRouteDestination(pt, '自訂導航目標');
    }
  };

  const handleCenterOnPlayer = () => {
    const targetZ = Math.max(zoom, bounds.w > 900 ? 3.2 : 1.6);
    setZoom(targetZ);
    setCenter(clampCenter({ x: telemetry.x, z: telemetry.z }, targetZ));
  };

  const handleResetOverview = () => {
    setZoom(1);
    setCenter({ x: bounds.cx, z: bounds.cz });
  };

  const handleTeleportToPin = () => {
    const target = activeRoute?.destination || clickedPin;
    if (!target) return;
    const snapped = snapToNearestRoadLane(target.x, target.z, activeMap);
    teleportVehicle(snapped.x, snapped.z, snapped.rotationY);
    setShow(false);
  };

  // Smooth zoom-aware scaling so icons, labels & route lines stay crisp at both 1x and 10x!
  const uiScale = Math.max(0.45, vbW / 320);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-5xl h-[88vh] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MapIcon className="w-5 h-5 text-fuchsia-400" />
            <div>
              <h2 className="text-sm font-bold">溫哥華互動導航地圖 (GTA GPS 模式)</h2>
              <p className="text-[11px] text-slate-400">
                滾輪或右側 +/- 縮放、左鍵拖曳平移、單擊道路建立彩色導航路線 (按 Tab 開關)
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

        {/* Interactive Zoomable & Pannable GTA Map Canvas */}
        <div ref={containerRef} className="relative flex-1 bg-[#0b1220] overflow-hidden">
          <svg
            ref={svgRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            viewBox={`${vbMinX} ${vbMinZ} ${vbW} ${vbH}`}
            preserveAspectRatio="xMidYMid meet"
            className={`w-full h-full select-none touch-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-crosshair'
            }`}
          >
            {/* Subtle Map Grid */}
            <defs>
              <pattern id="gtaGrid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1e293b" strokeWidth={0.5 * uiScale} />
              </pattern>
            </defs>
            <rect
              x={bounds.minX - 400}
              y={bounds.minZ - 400}
              width={bounds.w + 800}
              height={bounds.h + 800}
              fill="url(#gtaGrid)"
            />

            {/* Building Footprints */}
            {activeMap.buildings.map((b) => (
              <polygon
                key={b.id}
                points={b.polygon.map((p) => `${p.x},${p.z}`).join(' ')}
                fill="#1e293b"
                stroke="#334155"
                strokeWidth={0.55 * uiScale}
              />
            ))}

            {/* Road Network */}
            {activeMap.roads.map((r) => (
              <g key={r.id}>
                <polyline
                  fill="none"
                  stroke={
                    r.cycleway !== 'none'
                      ? '#15803d'
                      : r.highway === 'secondary' || r.highway === 'primary'
                        ? '#64748b'
                        : '#475569'
                  }
                  strokeWidth={(r.lanes >= 4 ? 7.2 : 4.6) * Math.max(0.75, Math.min(2.4, uiScale))}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={r.points.map((p) => `${p.x},${p.z}`).join(' ')}
                />
                {/* Double-yellow center hint on arterials */}
                {!r.oneway && r.highway !== 'residential' && (
                  <polyline
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth={0.7 * Math.max(0.7, Math.min(2, uiScale))}
                    strokeOpacity="0.6"
                    points={r.points.map((p) => `${p.x},${p.z}`).join(' ')}
                  />
                )}
              </g>
            ))}

            {/* Intersection Signals, Turn Restrictions & Zoom-Adaptive Street Labels */}
            {activeMap.intersections.map((inter, idx) => {
              const sig = liveWorldRefs.signals.get(inter.id);
              const isSig =
                inter.controlType === 'traffic_signal' ||
                inter.controlType === 'pedestrian_signal';
              const hasRestriction = Boolean(
                (inter.leftRestrictions && Object.keys(inter.leftRestrictions).length > 0) ||
                  (inter.rightRestrictions && Object.keys(inter.rightRestrictions).length > 0)
              );
              const showLabel =
                vbW < 420 ||
                hasRestriction ||
                activeMap.intersections.length <= 25 ||
                isSig ||
                idx % 12 === 0;
              const dotColor =
                inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop'
                  ? '#ef4444'
                  : sig?.ewAspect === 'green' || sig?.ewAspect === 'flashing_green'
                    ? '#22c55e'
                    : sig?.ewAspect === 'amber'
                      ? '#f59e0b'
                      : '#f43f5e';
              const dotR = (isSig || hasRestriction ? 4.4 : 2.8) * uiScale;
              const labelSize = 6.0 * uiScale;
              return (
                <g key={inter.id}>
                  <circle
                    cx={inter.x}
                    cy={inter.z}
                    r={dotR}
                    fill={dotColor}
                    stroke={hasRestriction ? '#fbbf24' : '#0f172a'}
                    strokeWidth={(hasRestriction ? 1.8 : 0.9) * uiScale}
                  />
                  {hasRestriction && (
                    <text
                      x={inter.x}
                      y={inter.z + 2.2 * uiScale}
                      textAnchor="middle"
                      fontSize={5.8 * uiScale}
                      fill="#ffffff"
                      fontWeight="900"
                      className="pointer-events-none"
                    >
                      ⊘
                    </text>
                  )}
                  {showLabel && (
                    <text
                      x={inter.x + dotR + 2.5 * uiScale}
                      y={inter.z - 2 * uiScale}
                      fontSize={labelSize}
                      fill={hasRestriction ? '#fde047' : '#e2e8f0'}
                      fontWeight="700"
                      className="pointer-events-none"
                    >
                      {inter.streetNames[0]}
                      {hasRestriction ? ' (禁轉)' : ''}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Glowing GTA GPS Route Line */}
            {activeRoute && activeRoute.points.length >= 2 && (
              <g>
                <polyline
                  fill="none"
                  stroke={routeColor}
                  strokeWidth={9 * uiScale}
                  strokeOpacity="0.32"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={activeRoute.points.map((p) => `${p.x},${p.z}`).join(' ')}
                />
                <polyline
                  fill="none"
                  stroke={routeColor}
                  strokeWidth={4.2 * uiScale}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={activeRoute.points.map((p) => `${p.x},${p.z}`).join(' ')}
                />
                <circle
                  cx={activeRoute.destination.x}
                  cy={activeRoute.destination.z}
                  r={6.8 * uiScale}
                  fill={routeColor}
                  stroke="#ffffff"
                  strokeWidth={2 * uiScale}
                />
              </g>
            )}

            {/* Live AI Cars */}
            {liveWorldRefs.aiCars.map((ai) => (
              <circle key={ai.id} cx={ai.x} cy={ai.z} r={3.2 * uiScale} fill="#facc15" />
            ))}

            {/* Player Vehicle Arrow */}
            <g
              transform={`translate(${telemetry.x}, ${telemetry.z}) rotate(${
                (-telemetry.rotationY * 180) / Math.PI
              }) scale(${uiScale})`}
            >
              <polygon points="0,-10 7,7.5 0,3.2 -7,7.5" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.6" />
            </g>
          </svg>

          {/* Floating Zoom & Pan Toolbar (Top-Right of Map Canvas) */}
          <div className="absolute right-3 top-3 z-20 flex flex-col items-center gap-1 rounded-xl bg-slate-950/92 border border-slate-700/90 p-1.5 shadow-xl backdrop-blur-md">
            <button
              onClick={() => applyZoom(1.38)}
              disabled={zoom >= MAX_ZOOM - 0.01}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white flex items-center justify-center transition"
              title="放大地圖 (+)"
              aria-label="放大地圖"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <div className="text-[10px] font-mono font-bold text-sky-300 py-0.5 select-none">
              {zoom.toFixed(1)}x
            </div>
            <button
              onClick={() => applyZoom(1 / 1.38)}
              disabled={zoom <= MIN_ZOOM + 0.01}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white flex items-center justify-center transition"
              title="縮小地圖 (-)"
              aria-label="縮小地圖"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <div className="w-6 h-px bg-slate-700 my-0.5" />
            <button
              onClick={handleCenterOnPlayer}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-sky-500/30 text-sky-300 hover:text-white flex items-center justify-center transition"
              title="置中我的車輛"
              aria-label="置中我的車輛"
            >
              <LocateFixed className="w-4 h-4" />
            </button>
            <button
              onClick={handleResetOverview}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition"
              title="全區總覽 (1.0x)"
              aria-label="全區總覽"
            >
              <Maximize className="w-4 h-4" />
            </button>
          </div>

          {/* Map Legend */}
          <div className="absolute left-3 bottom-3 rounded-xl bg-slate-950/90 border border-slate-700/80 px-3 py-2 text-[11px] flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400" /> 我的車輛
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-yellow-400" /> AI 車流
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded bg-emerald-600" /> 綠色單車徑
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500" /> 交通燈 / STOP
            </span>
            <span className="flex items-center gap-1.5 text-yellow-300">
              <span className="font-bold">⊘</span> 禁止左/右轉
            </span>
          </div>
        </div>

        {/* Footer Action Bar */}
        <div className="px-4 py-2.5 bg-slate-950 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3">
            <span className="text-slate-400">導航線顏色：</span>
            <div className="flex items-center gap-1.5">
              {ROUTE_COLORS.map((c) => (
                <button
                  key={c.hex}
                  onClick={() => updateSettings({ routeColor: c.hex })}
                  className={`px-2 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 ${
                    routeColor === c.hex
                      ? 'bg-slate-800 border-white text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.hex }} />
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeRoute ? (
              <>
                <span className="text-fuchsia-300 font-semibold flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5" />
                  {activeRoute.nextTurnHint}（共 {activeRoute.totalDistanceMeters}m）
                </span>
                <button
                  onClick={handleTeleportToPin}
                  className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold flex items-center gap-1"
                >
                  <Crosshair className="w-3.5 h-3.5" /> 傳送至此點
                </button>
                <button
                  onClick={() => {
                    clearRoute();
                    setClickedPin(null);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> 清除路線
                </button>
              </>
            ) : (
              <span className="text-slate-400">滾輪縮放、拖曳瀏覽，單擊任意道路設定彩色導航路線</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
