import React, { useMemo, useRef, useState } from 'react';
import { Crosshair, Map as MapIcon, Navigation, Trash2, X } from 'lucide-react';
import { liveWorldRefs, snapToNearestRoadLane, useSimStore } from '../../store/useSimStore';
import { Vec2 } from '../../types/map';
import { AddressSearchBar } from './AddressSearchBar';

const ROUTE_COLORS: Array<{ hex: '#d946ef' | '#22d3ee' | '#facc15'; label: string }> = [
  { hex: '#d946ef', label: 'GTA 霓虹紫' },
  { hex: '#22d3ee', label: '極光青藍' },
  { hex: '#facc15', label: '黃金路線' },
];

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
  const [clickedPin, setClickedPin] = useState<Vec2 | null>(null);

  // Compute dynamic SVG viewBox fitting all roads & buildings cleanly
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
      minX -= 32;
      maxX += 32;
      minZ -= 32;
      maxZ += 32;
    }
    return { minX, minZ, w: Math.max(120, maxX - minX), h: Math.max(120, maxZ - minZ) };
  }, [activeMap]);

  if (!show) return null;

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const rx = (e.clientX - rect.left) / rect.width;
    const ry = (e.clientY - rect.top) / rect.height;

    // Account for SVG preserveAspectRatio="xMidYMid meet"
    const svgAspect = rect.width / rect.height;
    const vbAspect = bounds.w / bounds.h;
    let wx: number;
    let wz: number;
    if (svgAspect > vbAspect) {
      const renderedW = rect.height * vbAspect;
      const offsetX = (rect.width - renderedW) / 2;
      const normX = (e.clientX - rect.left - offsetX) / renderedW;
      wx = bounds.minX + normX * bounds.w;
      wz = bounds.minZ + ry * bounds.h;
    } else {
      const renderedH = rect.width / vbAspect;
      const offsetY = (rect.height - renderedH) / 2;
      const normY = (e.clientY - rect.top - offsetY) / renderedH;
      wx = bounds.minX + rx * bounds.w;
      wz = bounds.minZ + normY * bounds.h;
    }

    const pt = { x: wx, z: wz };
    setClickedPin(pt);
    setRouteDestination(pt, '自訂導航目標');
  };

  const handleTeleportToPin = () => {
    const target = activeRoute?.destination || clickedPin;
    if (!target) return;
    const snapped = snapToNearestRoadLane(target.x, target.z, activeMap);
    teleportVehicle(snapped.x, snapped.z, snapped.rotationY);
    setShow(false);
  };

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
                點擊地圖任意道路即可自動計算彩色導航路線，並同步顯示於右下角小地圖與 3D 路面！ (按 Tab 開關)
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

        {/* Interactive GTA Map Canvas */}
        <div className="relative flex-1 bg-[#0b1220] overflow-hidden">
          <svg
            ref={svgRef}
            onClick={handleSvgClick}
            viewBox={`${bounds.minX} ${bounds.minZ} ${bounds.w} ${bounds.h}`}
            preserveAspectRatio="xMidYMid meet"
            className="w-full h-full cursor-crosshair select-none"
          >
            {/* Subtle Map Grid */}
            <defs>
              <pattern id="gtaGrid" width="20" height="20" patternUnits="userSpaceOnUse">
                <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#1e293b" strokeWidth="0.4" />
              </pattern>
            </defs>
            <rect
              x={bounds.minX}
              y={bounds.minZ}
              width={bounds.w}
              height={bounds.h}
              fill="url(#gtaGrid)"
            />

            {/* Building Footprints */}
            {activeMap.buildings.map((b) => (
              <polygon
                key={b.id}
                points={b.polygon.map((p) => `${p.x},${p.z}`).join(' ')}
                fill="#1e293b"
                stroke="#334155"
                strokeWidth="0.6"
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
                  strokeWidth={r.lanes >= 4 ? 10 : 6.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={r.points.map((p) => `${p.x},${p.z}`).join(' ')}
                />
                {/* Double-yellow center hint on arterials */}
                {!r.oneway && r.highway !== 'residential' && (
                  <polyline
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="0.7"
                    strokeOpacity="0.55"
                    points={r.points.map((p) => `${p.x},${p.z}`).join(' ')}
                  />
                )}
              </g>
            ))}

            {/* Intersection Signals & Clean Street Labels (prioritize major signalized junctions on large maps) */}
            {activeMap.intersections.map((inter, idx) => {
              const sig = liveWorldRefs.signals.get(inter.id);
              const isSig =
                inter.controlType === 'traffic_signal' ||
                inter.controlType === 'pedestrian_signal';
              const showLabel = activeMap.intersections.length <= 25 || isSig || idx % 14 === 0;
              const dotColor =
                inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop'
                  ? '#ef4444'
                  : sig?.ewAspect === 'green' || sig?.ewAspect === 'flashing_green'
                    ? '#22c55e'
                    : sig?.ewAspect === 'amber'
                      ? '#f59e0b'
                      : '#f43f5e';
              const labelSize = bounds.w > 900 ? 22 : 5.5;
              const dotR = bounds.w > 900 ? (isSig ? 14 : 6) : 4.5;
              return (
                <g key={inter.id}>
                  <circle cx={inter.x} cy={inter.z} r={dotR} fill={dotColor} stroke="#0f172a" strokeWidth={bounds.w > 900 ? 2.5 : 1} />
                  {showLabel && (
                    <text
                      x={inter.x + dotR + 4}
                      y={inter.z - 4}
                      fontSize={labelSize}
                      fill="#e2e8f0"
                      fontWeight="700"
                      className="pointer-events-none"
                    >
                      {inter.streetNames[0]}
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
                  strokeWidth={bounds.w > 900 ? 28 : 8.5}
                  strokeOpacity="0.32"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={activeRoute.points.map((p) => `${p.x},${p.z}`).join(' ')}
                />
                <polyline
                  fill="none"
                  stroke={routeColor}
                  strokeWidth={bounds.w > 900 ? 12 : 3.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={activeRoute.points.map((p) => `${p.x},${p.z}`).join(' ')}
                />
                <circle
                  cx={activeRoute.destination.x}
                  cy={activeRoute.destination.z}
                  r={bounds.w > 900 ? 22 : 6.5}
                  fill={routeColor}
                  stroke="#ffffff"
                  strokeWidth={bounds.w > 900 ? 5 : 2}
                />
              </g>
            )}

            {/* Live AI Cars */}
            {liveWorldRefs.aiCars.map((ai) => (
              <circle key={ai.id} cx={ai.x} cy={ai.z} r={bounds.w > 900 ? 10 : 2.8} fill="#facc15" />
            ))}

            {/* Player Vehicle Arrow */}
            <g
              transform={`translate(${telemetry.x}, ${telemetry.z}) rotate(${
                (-telemetry.rotationY * 180) / Math.PI
              }) scale(${bounds.w > 900 ? 3.2 : 1})`}
            >
              <polygon points="0,-9 6.5,7 0,3 -6.5,7" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.6" />
            </g>
          </svg>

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
              <span className="text-slate-400">點擊上方地圖任意位置以建立彩色導航路線</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
