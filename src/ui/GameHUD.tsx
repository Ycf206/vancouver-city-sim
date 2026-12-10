import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Car,
  Compass,
  Footprints,
  Globe,
  MapPin,
  Maximize2,
  Minus,
  Mountain,
  Navigation,
  Plus,
  RotateCcw,
  Settings,
  Trees,
  Waves,
} from 'lucide-react';
import { liveWorldRefs, useGameStore } from '../store/useGameStore';
import { AutoGear, ManualGear } from '../types/player';
import { metersToLatLng } from '../world/utils/geoProjection';
import { getMapSpatialIndex } from '../world/utils/spatialIndex';
import { fetchTomTomLiveFlowAuto } from '../services/tomtomTraffic';
import { AddressSearchBar } from './AddressSearchBar';

const AUTO_GEARS: AutoGear[] = ['P', 'R', 'N', 'D'];
const MANUAL_GEARS: ManualGear[] = ['R', 'N', '1', '2', '3', '4', '5'];

const HoverIconButton: React.FC<{
  onClick: () => void;
  label: string;
  active?: boolean;
  accent?: 'fuchsia' | 'amber' | 'sky' | 'default';
  children: React.ReactNode;
}> = ({ onClick, label, active = false, accent = 'default', children }) => {
  const tone =
    accent === 'fuchsia'
      ? 'bg-fuchsia-500/20 border-fuchsia-400/60 text-fuchsia-200 hover:bg-fuchsia-500/35'
      : accent === 'amber' && active
        ? 'bg-amber-500/25 border-amber-400 text-amber-200'
        : accent === 'sky'
          ? 'bg-slate-900 border-slate-700 text-sky-300 hover:bg-slate-800 hover:border-sky-400/60'
          : 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800 hover:text-white';

  return (
    <div className="relative group">
      <button
        onClick={onClick}
        aria-label={label}
        className={`w-9 h-9 rounded-xl border flex items-center justify-center transition ${tone}`}
      >
        {children}
      </button>
      <div className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute right-0 top-[calc(100%+6px)] z-50 whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#0b1220] border border-slate-600 text-[11px] font-semibold text-white shadow-xl">
        {label}
      </div>
    </div>
  );
};

export const GameHUD: React.FC = () => {
  const controlMode = useGameStore((s) => s.controlMode);
  const exitVehicle = useGameStore((s) => s.exitVehicle);
  const enterVehicle = useGameStore((s) => s.enterVehicle);
  const callVehicleNearby = useGameStore((s) => s.callVehicleNearby);
  const activeMap = useGameStore((s) => s.activeMap);
  const activeRoute = useGameStore((s) => s.activeRoute);
  const routeColor = useGameStore((s) => s.settings.routeColor);
  const controlScheme = useGameStore((s) => s.settings.drivingControlScheme);
  const drivingCameraMode = useGameStore((s) => s.drivingCameraMode);
  const onFootCameraMode = useGameStore((s) => s.onFootCameraMode);
  const cycleActiveCameraMode = useGameStore((s) => s.cycleActiveCameraMode);
  const mirrors = useGameStore((s) => s.mirrors);
  const telemetry = useGameStore((s) => s.telemetry);
  const worldToast = useGameStore((s) => s.worldToast);
  const showToast = useGameStore((s) => s.showToast);
  const trafficPresetId = useGameStore((s) => s.trafficFlow.presetId);
  const setShowSettingsModal = useGameStore((s) => s.setShowSettingsModal);
  const setShowWorldMapModal = useGameStore((s) => s.setShowWorldMapModal);
  const toggleTrafficDataPanel = useGameStore((s) => s.toggleTrafficDataPanel);
  const showTrafficDataPanel = useGameStore((s) => s.showTrafficDataPanel);
  const setGear = useGameStore((s) => s.setGear);
  const setTurnSignal = useGameStore((s) => s.setTurnSignal);
  const toggleHandbrake = useGameStore((s) => s.toggleHandbrake);
  const restartEngine = useGameStore((s) => s.restartEngine);
  const resetToCitySpawn = useGameStore((s) => s.resetToCitySpawn);
  const setTrafficFlowState = useGameStore((s) => s.setTrafficFlowState);

  const [viewportW, setViewportW] = useState(
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [miniMapSpan, setMiniMapSpan] = useState(310);
  const lastTomTomPosRef = useRef<{ x: number; z: number } | null>(null);

  useEffect(() => {
    const onResize = () => setViewportW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Live TomTom Vancouver Traffic auto-sync as you explore across the city
  useEffect(() => {
    if (trafficPresetId !== 'tomtom_live') return;
    const prev = lastTomTomPosRef.current;
    if (prev && Math.hypot(telemetry.x - prev.x, telemetry.z - prev.z) < 650) return;

    lastTomTomPosRef.current = { x: telemetry.x, z: telemetry.z };
    const currentGps = metersToLatLng({ x: telemetry.x, z: telemetry.z }, activeMap.origin);
    fetchTomTomLiveFlowAuto(currentGps)
      .then((flow) => setTrafficFlowState(flow))
      .catch(() => {
        // Stay on default Vancouver traffic model if running offline
      });
  }, [activeMap.origin, telemetry.x, telemetry.z, trafficPresetId, setTrafficFlowState]);

  useEffect(() => {
    if (!worldToast) return;
    const timer = window.setTimeout(() => showToast(null), 3600);
    return () => window.clearTimeout(timer);
  }, [worldToast, showToast]);

  const spatial = useMemo(() => getMapSpatialIndex(activeMap), [activeMap]);
  const miniMapLocal = useMemo(() => {
    const rad = Math.max(220, miniMapSpan * 0.85);
    const localBikeways = (activeMap.bikewayLines || []).filter((bw) => {
      const p0 = bw.points[0];
      return p0 && Math.abs(p0.x - telemetry.x) < rad + 120 && Math.abs(p0.z - telemetry.z) < rad + 120;
    });
    return {
      roads: spatial.queryRoadsInRadius(telemetry.x, telemetry.z, rad),
      inters: spatial.queryIntersectionsInRadius(telemetry.x, telemetry.z, rad),
      crosswalks: spatial.queryCrosswalksInRadius(telemetry.x, telemetry.z, rad),
      bikeways: localBikeways,
    };
  }, [
    activeMap.bikewayLines,
    spatial,
    Math.round(telemetry.x / 35),
    Math.round(telemetry.z / 35),
    miniMapSpan,
  ]);

  const sideW = Math.min(200, Math.round(viewportW * 0.155));
  const sideH = Math.round(sideW * 0.54);
  const centerW = Math.min(248, Math.round(viewportW * 0.19));
  const centerH = Math.round(centerW * 0.42);
  const showMirrorFrames =
    controlMode === 'driving' &&
    mirrors.enabled &&
    drivingCameraMode !== 'topdown' &&
    viewportW > 560;

  const gps = metersToLatLng({ x: telemetry.x, z: telemetry.z }, activeMap.origin);
  const speeding = telemetry.speedKmh > telemetry.currentSpeedLimitKmh + 8;
  const steerNormPct = Math.max(-1, Math.min(1, -telemetry.steeringAngle / 0.62)) * 50;

  const camLabel =
    controlMode === 'driving'
      ? drivingCameraMode === 'chase'
        ? '視角：GTA 第三人稱跟車 (V)'
        : drivingCameraMode === 'cockpit'
          ? '視角：駕駛艙第一人稱 (V)'
          : '視角：高空俯視 (V)'
      : onFootCameraMode === 'third_person'
        ? '步行視角：第三人稱跟隨 (V)'
        : '步行視角：第一人稱探索 (V)';

  return (
    <>
      {/* TOP BAR */}
      <header className="fixed top-0 left-0 right-0 z-30 h-[56px] px-3 bg-slate-950/95 backdrop-blur-md border-b border-slate-800 flex items-center justify-between gap-2">
        {/* Left: Brand & GTA Driving / On-Foot Switcher */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="hidden md:flex items-center gap-2 pr-2.5 border-r border-slate-800">
            <span className="w-2.5 h-2.5 rounded-full bg-teal-400 shadow-[0_0_10px_#2dd4bf]" />
            <span className="font-extrabold text-xs tracking-wide text-white whitespace-nowrap">
              溫哥華城市模擬
            </span>
            <span className="hidden xl:inline text-[10px] px-1.5 py-0.5 rounded bg-teal-500/15 border border-teal-400/40 text-teal-300 font-mono">
              OPEN WORLD
            </span>
          </div>

          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => (controlMode === 'on_foot' ? enterVehicle() : undefined)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                controlMode === 'driving'
                  ? 'bg-sky-400 text-slate-950 shadow'
                  : telemetry.canEnterVehicle
                    ? 'text-sky-300 hover:bg-slate-800'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
              title={
                controlMode === 'driving'
                  ? '目前正在駕駛載具'
                  : telemetry.canEnterVehicle
                    ? '靠近座駕，點擊或按 F 上車'
                    : `距離座駕 ${Math.round(telemetry.distanceToVehicleMeters)}m`
              }
            >
              <Car className="w-3.5 h-3.5" />
              <span>駕駛中</span>
            </button>
            <button
              onClick={() => (controlMode === 'driving' ? exitVehicle() : undefined)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                controlMode === 'on_foot'
                  ? 'bg-teal-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
              title="按 F 下車自由步行探索溫哥華街區與公園"
            >
              <Footprints className="w-3.5 h-3.5" />
              <span>下車探索 [F]</span>
            </button>
          </div>
        </div>

        {/* Center: Address Search & Current Location Pill */}
        <div className="flex items-center gap-2">
          <div className="hidden lg:block">
            <AddressSearchBar compact />
          </div>

          <div className="px-2.5 py-1.5 rounded-xl border bg-slate-900/95 border-slate-700 text-xs font-semibold flex items-center gap-1.5 max-w-[230px]">
            {telemetry.currentAreaName ? (
              <>
                <Trees className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="text-emerald-200 truncate">{telemetry.currentAreaName}</span>
              </>
            ) : (
              <>
                <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="text-slate-100 truncate">{telemetry.currentRoadName}</span>
              </>
            )}
          </div>
        </div>

        {/* Right: Quick Action Icon Buttons */}
        <div className="flex items-center gap-1.5">
          <HoverIconButton
            onClick={() => setShowWorldMapModal(true)}
            label="全溫哥華大地圖導航 (Tab)"
            accent="fuchsia"
          >
            <Navigation className="w-4 h-4" />
          </HoverIconButton>

          <HoverIconButton
            onClick={toggleTrafficDataPanel}
            label="即時車流 & 靜態地圖資料清單"
            active={showTrafficDataPanel}
            accent="amber"
          >
            <Globe className="w-4 h-4" />
          </HoverIconButton>

          <HoverIconButton onClick={cycleActiveCameraMode} label={camLabel}>
            <Camera className="w-4 h-4" />
          </HoverIconButton>

          <HoverIconButton
            onClick={() => setShowSettingsModal(true)}
            label="系統設定 & 快捷鍵"
            accent="sky"
          >
            <Settings className="w-4 h-4" />
          </HoverIconButton>

          <HoverIconButton onClick={resetToCitySpawn} label="重設回城市起點 (R)">
            <RotateCcw className="w-4 h-4" />
          </HoverIconButton>
        </div>
      </header>

      {/* LIVE MIRROR GLASS FRAMES (Only in Driving Mode when Mirrors Enabled) */}
      {showMirrorFrames && (
        <div className="pointer-events-none fixed inset-0 z-20">
          <div
            className="mirror-frame fixed rounded-xl border-2 border-slate-800/95 overflow-hidden"
            style={{ left: 16, top: 68, width: sideW, height: sideH }}
          >
            <div className="absolute bottom-1 left-1.5 px-1.5 py-0.5 rounded bg-slate-950/80 text-[10px] font-semibold text-slate-100">
              左側鏡 (L)
            </div>
          </div>

          <div
            className="mirror-frame fixed rounded-xl border-2 border-slate-800/95 overflow-hidden"
            style={{ left: (viewportW - centerW) / 2, top: 68, width: centerW, height: centerH }}
          >
            <div className="absolute bottom-1 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-slate-950/80 text-[10px] font-semibold text-slate-100 whitespace-nowrap">
              中央倒後鏡 (REARVIEW)
            </div>
          </div>

          <div
            className="mirror-frame fixed rounded-xl border-2 border-slate-800/95 overflow-hidden"
            style={{ right: 16, top: 68, width: sideW, height: sideH }}
          >
            <div className="absolute bottom-1 right-1.5 px-1.5 py-0.5 rounded bg-slate-950/80 text-[10px] font-semibold text-slate-100">
              右側鏡 (R)
            </div>
          </div>
        </div>
      )}

      {/* WORLD STATUS TOAST */}
      {worldToast && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-40 pointer-events-none"
          style={{ top: showMirrorFrames ? 68 + centerH + 14 : 70 }}
        >
          <div className="rounded-2xl px-4 py-2 bg-slate-950/95 border border-teal-400/60 text-teal-100 text-xs font-bold shadow-2xl backdrop-blur-md">
            {worldToast}
          </div>
        </div>
      )}

      {/* GTA CONTEXT INTERACTION PROMPT ABOVE BOTTOM HUD */}
      <div className="fixed left-1/2 -translate-x-1/2 bottom-[122px] z-30 flex items-center gap-2">
        {controlMode === 'on_foot' && telemetry.nearShoreline && (
          <div className="px-3.5 py-1.5 rounded-full bg-sky-950/95 border border-sky-400/60 text-sky-200 text-xs font-bold shadow-xl flex items-center gap-1.5">
            <Waves className="w-3.5 h-3.5 text-sky-400" />
            <span>已抵達海岸線（未來將開放泳池與水上互動系統）</span>
          </div>
        )}

        {controlMode === 'on_foot' && telemetry.canEnterVehicle && (
          <button
            onClick={enterVehicle}
            className="px-4 py-1.5 rounded-full bg-sky-500/95 hover:bg-sky-400 text-slate-950 text-xs font-extrabold shadow-[0_0_24px_rgba(56,189,248,0.45)] flex items-center gap-1.5 transition"
          >
            <Car className="w-4 h-4" />
            <span>按 [F] 上車駕駛</span>
          </button>
        )}

        {controlMode === 'on_foot' && !telemetry.canEnterVehicle && (
          <button
            onClick={callVehicleNearby}
            className="px-3.5 py-1.5 rounded-full bg-slate-950/92 hover:bg-slate-900 border border-sky-400/50 text-sky-200 text-xs font-bold shadow-xl flex items-center gap-1.5 transition"
          >
            <Car className="w-3.5 h-3.5 text-sky-400" />
            <span>座駕距離 {Math.round(telemetry.distanceToVehicleMeters)}m · 按 [G] 呼叫車輛</span>
          </button>
        )}
      </div>

      {/* BOTTOM-RIGHT GTA INTERACTIVE MINI-MAP */}
      <div
        onWheel={(e) => {
          e.stopPropagation();
          setMiniMapSpan((prev) =>
            Math.max(120, Math.min(840, Math.round(prev * (e.deltaY < 0 ? 0.8 : 1.25))))
          );
        }}
        className="fixed right-4 bottom-[122px] z-25 rounded-2xl bg-slate-950/95 border border-slate-700 p-2 shadow-2xl backdrop-blur-md w-[224px]"
      >
        <div className="flex items-center justify-between text-[10px] text-slate-300 px-0.5 mb-1 gap-1">
          <span className="font-bold text-teal-300 truncate max-w-[100px]">
            {telemetry.currentRoadName}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={(e) => {
                e.stopPropagation();
                setMiniMapSpan((prev) => Math.max(120, Math.round(prev * 0.76)));
              }}
              className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center"
              title="放大小地圖"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setMiniMapSpan((prev) => Math.min(840, Math.round(prev * 1.32)));
              }}
              className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center"
              title="縮小地圖範圍"
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              onClick={() => setShowWorldMapModal(true)}
              className="flex items-center gap-0.5 px-1.5 h-5 rounded bg-fuchsia-500/20 hover:bg-fuchsia-500/35 text-fuchsia-300 font-semibold"
              title="展開全城大地圖 (Tab)"
            >
              <Maximize2 className="w-2.5 h-2.5" /> 大圖
            </button>
          </div>
        </div>

        {(() => {
          const mmH = Math.round(miniMapSpan * 0.75);
          const mmScale = miniMapSpan / 310;
          return (
            <button
              onClick={() => setShowWorldMapModal(true)}
              className="block w-full rounded-xl overflow-hidden border border-slate-800 hover:border-fuchsia-400/70 transition relative group"
              title="滾輪縮放或點擊打開大地圖導航／傳送"
            >
              <svg
                width="206"
                height="150"
                viewBox={`${Math.round(telemetry.x - miniMapSpan / 2)} ${Math.round(
                  telemetry.z - mmH / 2
                )} ${miniMapSpan} ${mmH}`}
                className="bg-[#0b1220] w-full"
              >
                {/* Roads */}
                {miniMapLocal.roads.map((r) => (
                  <polyline
                    key={r.id}
                    fill="none"
                    stroke={
                      r.bridge
                        ? '#94a3b8'
                        : r.highway === 'secondary' || r.highway === 'primary'
                          ? '#64748b'
                          : '#3b4a62'
                    }
                    strokeWidth={(r.lanes >= 4 ? 7.2 : 4.2) * Math.max(0.75, mmScale)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={r.points.map((p) => `${p.x},${p.z}`).join(' ')}
                  />
                ))}

                {/* Bikeways */}
                {miniMapLocal.bikeways.map((bw, bi) => (
                  <polyline
                    key={`mm_bw_${bi}`}
                    fill="none"
                    stroke="#22c55e"
                    strokeWidth={3.0 * Math.max(0.75, mmScale)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={bw.points.map((p) => `${p.x},${p.z}`).join(' ')}
                  />
                ))}

                {/* Crosswalks */}
                {miniMapLocal.crosswalks.map((cw) => (
                  <circle
                    key={cw.id}
                    cx={cw.x}
                    cy={cw.z}
                    r={2.3 * mmScale}
                    fill="#ffffff"
                    stroke="#38bdf8"
                    strokeWidth={0.85 * mmScale}
                  />
                ))}

                {/* GPS Route */}
                {activeRoute && activeRoute.points.length >= 2 && (
                  <g>
                    <polyline
                      fill="none"
                      stroke={routeColor}
                      strokeWidth={10 * mmScale}
                      strokeOpacity="0.35"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={activeRoute.points.map((p) => `${p.x},${p.z}`).join(' ')}
                    />
                    <polyline
                      fill="none"
                      stroke={routeColor}
                      strokeWidth={5 * mmScale}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={activeRoute.points.map((p) => `${p.x},${p.z}`).join(' ')}
                    />
                    <circle
                      cx={activeRoute.destination.x}
                      cy={activeRoute.destination.z}
                      r={6.5 * mmScale}
                      fill={routeColor}
                      stroke="#ffffff"
                      strokeWidth={2 * mmScale}
                    />
                  </g>
                )}

                {/* Traffic Lights & STOP */}
                {miniMapLocal.inters.map((inter) => {
                  const isStop =
                    inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop';
                  if (isStop) {
                    const s = 3.6 * mmScale;
                    const o = s * 0.42;
                    const pts = [
                      `${inter.x - o},${inter.z - s}`,
                      `${inter.x + o},${inter.z - s}`,
                      `${inter.x + s},${inter.z - o}`,
                      `${inter.x + s},${inter.z + o}`,
                      `${inter.x + o},${inter.z + s}`,
                      `${inter.x - o},${inter.z + s}`,
                      `${inter.x - s},${inter.z + o}`,
                      `${inter.x - s},${inter.z - o}`,
                    ].join(' ');
                    return (
                      <polygon
                        key={inter.id}
                        points={pts}
                        fill="#dc2626"
                        stroke="#ffffff"
                        strokeWidth={0.65 * mmScale}
                      />
                    );
                  }
                  const sig = liveWorldRefs.signals.get(inter.id);
                  const dotColor =
                    sig?.ewAspect === 'green' || sig?.ewAspect === 'flashing_green'
                      ? '#22c55e'
                      : sig?.ewAspect === 'amber'
                        ? '#f59e0b'
                        : '#10b981';
                  return (
                    <circle
                      key={inter.id}
                      cx={inter.x}
                      cy={inter.z}
                      r={4.4 * mmScale}
                      fill={dotColor}
                      stroke="#0b1220"
                      strokeWidth={1.0 * mmScale}
                    />
                  );
                })}

                {/* AI Cars */}
                {liveWorldRefs.aiCars.map((ai) => (
                  <circle key={ai.id} cx={ai.x} cy={ai.z} r={2.8 * mmScale} fill="#facc15" />
                ))}

                {/* Parked Personal Vehicle Marker when On Foot */}
                {controlMode === 'on_foot' && (
                  <g transform={`translate(${telemetry.vehicleX}, ${telemetry.vehicleZ}) scale(${mmScale})`}>
                    <rect
                      x="-5.5"
                      y="-7.5"
                      width="11"
                      height="15"
                      rx="3"
                      fill="#0ea5e9"
                      stroke="#ffffff"
                      strokeWidth="1.6"
                    />
                  </g>
                )}

                {/* Active Player Arrow (Teal when walking, Sky Blue when driving) */}
                <g
                  transform={`translate(${telemetry.x}, ${telemetry.z}) rotate(${
                    (-telemetry.rotationY * 180) / Math.PI
                  }) scale(${mmScale})`}
                >
                  <polygon
                    points="0,-9 6,7 0,3 -6,7"
                    fill={controlMode === 'on_foot' ? '#2dd4bf' : '#38bdf8'}
                    stroke="#ffffff"
                    strokeWidth="1.6"
                  />
                </g>
              </svg>
              <div className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-slate-950/80 text-[9px] font-mono text-sky-300">
                {miniMapSpan}m
              </div>
              <div className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-slate-950/80 text-[9px] font-mono text-slate-300">
                {gps.lat.toFixed(4)}, {gps.lng.toFixed(4)}
              </div>
            </button>
          );
        })()}

        {activeRoute ? (
          <div className="mt-1.5 px-2 py-1 rounded-lg bg-slate-900 border border-fuchsia-500/40 text-[10.5px] flex items-center justify-between gap-1">
            <span className="truncate font-semibold" style={{ color: routeColor }}>
              {activeRoute.nextTurnHint}
            </span>
            <span className="font-mono text-white font-bold shrink-0">
              {activeRoute.totalDistanceMeters}m
            </span>
          </div>
        ) : (
          <div className="mt-1 text-[9.5px] text-slate-400 text-center">
            按 <kbd className="px-1 bg-slate-800 rounded text-slate-200">Tab</kbd> 展開全城地圖 ·{' '}
            <kbd className="px-1 bg-slate-800 rounded text-slate-200">F</kbd>{' '}
            {controlMode === 'driving' ? '下車' : '上車'}
          </div>
        )}
      </div>

      {/* BOTTOM CONTEXTUAL DASHBOARD (Driving Mode vs On-Foot Exploration Bar) */}
      <footer className="fixed bottom-3 left-1/2 -translate-x-1/2 z-30 w-[min(96vw,920px)] rounded-2xl bg-slate-950/95 border border-slate-700 shadow-2xl backdrop-blur-md px-4 py-2.5">
        {controlMode === 'driving' ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Left: Signals + Exit Vehicle Action */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => setTurnSignal('left')}
                className={`px-2 py-1.5 rounded-xl border flex items-center gap-1 transition ${
                  telemetry.turnSignal === 'left' || telemetry.turnSignal === 'hazard'
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 animate-pulse'
                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                }`}
                title="左指揮燈 (Q)"
              >
                <ArrowLeft className="w-4 h-4" />
                <span className="text-[10px] font-mono font-bold">Q</span>
              </button>
              <button
                onClick={() => setTurnSignal('right')}
                className={`px-2 py-1.5 rounded-xl border flex items-center gap-1 transition ${
                  telemetry.turnSignal === 'right' || telemetry.turnSignal === 'hazard'
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 animate-pulse'
                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                }`}
                title="右指揮燈 (E)"
              >
                <span className="text-[10px] font-mono font-bold">E</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                onClick={(e) => {
                  e.currentTarget.blur();
                  exitVehicle();
                }}
                className="ml-1 px-3 py-1.5 rounded-xl bg-teal-500/20 hover:bg-teal-500/35 border border-teal-400/60 text-teal-200 text-xs font-bold flex items-center gap-1.5 transition"
                title="停定或慢速時按 F 下車自由步行探索"
              >
                <Footprints className="w-3.5 h-3.5" />
                <span>下車探索 [F]</span>
              </button>
            </div>

            {/* Center: Speedometer, Speed Limit, Elevation & Controls */}
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-12 rounded-md bg-white text-slate-950 border-2 border-slate-900 flex flex-col items-center justify-center leading-none shadow">
                <span className="text-[7px] font-extrabold tracking-tight">MAX</span>
                <span className="text-lg font-black font-mono">{telemetry.currentSpeedLimitKmh}</span>
              </div>

              <div className="min-w-[155px]">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-1">
                    <span
                      className={`text-3xl font-black font-mono leading-none ${
                        speeding ? 'text-rose-400' : 'text-white'
                      }`}
                    >
                      {telemetry.speedKmh}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-400">km/h</span>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded flex items-center gap-1 ${
                      telemetry.slopePercent >= 1.5
                        ? 'bg-amber-500/20 text-amber-300'
                        : telemetry.slopePercent <= -1.5
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    <Mountain className="w-3 h-3" />
                    <span>
                      {telemetry.slopePercent > 0
                        ? `+${telemetry.slopePercent}%`
                        : `${telemetry.slopePercent}%`}
                    </span>
                    <span className="text-[9px] opacity-75">{Math.round(telemetry.elevationMeters)}m</span>
                  </span>
                </div>

                <div className="mt-1 w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-75 ${
                      telemetry.rpm > 5200 ? 'bg-rose-500' : 'bg-sky-400'
                    }`}
                    style={{ width: `${Math.min(100, (telemetry.rpm / 6500) * 100)}%` }}
                  />
                </div>

                <div className="mt-1 relative w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div className="absolute left-1/2 top-0 bottom-0 w-0.5 bg-slate-500 -translate-x-1/2" />
                  <div
                    className="absolute top-0 bottom-0 w-2.5 rounded-full bg-emerald-400 transition-all duration-75"
                    style={{ left: `calc(${50 + steerNormPct}% - 5px)` }}
                  />
                </div>

                <div className="mt-1 flex items-center justify-between gap-1 text-[9px] font-mono">
                  <span
                    className={`px-1 rounded ${
                      telemetry.throttle > 0.1
                        ? 'bg-emerald-500/30 text-emerald-300 font-bold'
                        : 'text-slate-500'
                    }`}
                  >
                    {controlScheme === 'wasd' ? 'W 油門' : 'Shift 油門'}
                  </span>
                  <span
                    className={`px-1 rounded ${
                      telemetry.brake > 0.1
                        ? 'bg-rose-500/35 text-rose-300 font-bold'
                        : 'text-slate-500'
                    }`}
                  >
                    {controlScheme === 'wasd' ? 'S 倒車/煞車' : 'Space 煞車'}
                  </span>
                  <span className="text-slate-500">A/D 轉向</span>
                </div>
              </div>
            </div>

            {/* Right: Gear Shifter + Handbrake */}
            <div className="flex items-center gap-2">
              {telemetry.stalled && (
                <button
                  onClick={restartEngine}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold animate-pulse"
                >
                  死火! 按 K 著車
                </button>
              )}

              <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
                {(telemetry.transmission === 'auto' ? AUTO_GEARS : MANUAL_GEARS).map((g) => (
                  <button
                    key={g}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setGear(g);
                    }}
                    className={`w-7 h-7 rounded-lg font-mono text-xs font-extrabold transition ${
                      telemetry.gear === g
                        ? g === 'R'
                          ? 'bg-rose-500 text-white shadow'
                          : g === 'P'
                            ? 'bg-amber-400 text-slate-950 shadow'
                            : 'bg-sky-400 text-slate-950 shadow'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>

              <button
                onClick={(e) => {
                  e.currentTarget.blur();
                  toggleHandbrake();
                }}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                  telemetry.handbrake
                    ? 'bg-rose-600 border-rose-400 text-white shadow'
                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                }`}
                title="手掣 (B)"
              >
                手掣 [B]
              </button>
            </div>
          </div>
        ) : (
          /* ON-FOOT GTA EXPLORATION BAR */
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-400/50 flex items-center justify-center text-teal-300">
                <Footprints className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-extrabold text-teal-200">
                    自由探索模式 (On-Foot)
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-200">
                    {!telemetry.isGrounded
                      ? '跳躍中'
                      : telemetry.isSprinting
                        ? '奔跑中'
                        : telemetry.walkSpeedMs > 0.3
                          ? '步行中'
                          : '站立觀察'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                  <span className="flex items-center gap-1">
                    <Compass className="w-3 h-3 text-sky-400" />
                    {telemetry.currentAreaName || telemetry.currentRoadName}
                  </span>
                  <span>·</span>
                  <span className="font-mono text-slate-300">
                    海拔 {Math.round(telemetry.elevationMeters)}m
                  </span>
                </div>
              </div>
            </div>

            {/* Key Hints */}
            <div className="hidden md:flex items-center gap-1.5 text-[10.5px] text-slate-300 font-mono">
              <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">WASD 移動</span>
              <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">Shift 奔跑</span>
              <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">Space 跳躍</span>
              <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">拖曳滑鼠 / Q·E 視角</span>
            </div>

            {/* Quick Vehicle Buttons */}
            <div className="flex items-center gap-2">
              <button
                onClick={cycleActiveCameraMode}
                className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold"
              >
                {onFootCameraMode === 'third_person' ? '第三人稱 [V]' : '第一人稱 [V]'}
              </button>
              {telemetry.canEnterVehicle ? (
                <button
                  onClick={enterVehicle}
                  className="px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5"
                >
                  <Car className="w-3.5 h-3.5" /> 上車 [F]
                </button>
              ) : (
                <button
                  onClick={callVehicleNearby}
                  className="px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/60 text-sky-200 text-xs font-bold flex items-center gap-1.5"
                >
                  <Car className="w-3.5 h-3.5" /> 呼叫座駕 [G]
                </button>
              )}
            </div>
          </div>
        )}
      </footer>
    </>
  );
};
