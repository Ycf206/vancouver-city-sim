import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Eye,
  Globe,
  Map as MapIcon,
  Maximize2,
  Minus,
  Mountain,
  Navigation,
  ParkingSquare,
  Plus,
  RotateCcw,
  Settings,
  ShieldAlert,
  TestTube2,
  X,
} from 'lucide-react';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { AutoGear, ManualGear } from '../../types/vehicle';
import { metersToLatLng } from '../../utils/geoProjection';
import { getMapSpatialIndex } from '../../utils/spatialIndex';
import { fetchTomTomLiveFlowAuto } from '../../services/tomtomTraffic';
import { AddressSearchBar } from './AddressSearchBar';

const AUTO_GEARS: AutoGear[] = ['P', 'R', 'N', 'D'];
const MANUAL_GEARS: ManualGear[] = ['R', 'N', '1', '2', '3', '4', '5'];

/** Compact icon-only button that smoothly reveals its text label ONLY when hovered (Item #8) */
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

export const DrivingHUD: React.FC = () => {
  const mode = useSimStore((s) => s.mode);
  const setMode = useSimStore((s) => s.setMode);
  const activeMap = useSimStore((s) => s.activeMap);
  const activeRoute = useSimStore((s) => s.activeRoute);
  const routeColor = useSimStore((s) => s.settings.routeColor);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const setCameraMode = useSimStore((s) => s.setCameraMode);
  const mirrors = useSimStore((s) => s.mirrors);
  const telemetry = useSimStore((s) => s.telemetry);
  const icbc = useSimStore((s) => s.icbc);
  const icbcPositiveNotice = useSimStore((s) => s.icbcPositiveNotice);
  const showPositiveNotice = useSimStore((s) => s.showPositiveNotice);
  const trafficPresetId = useSimStore((s) => s.trafficFlow.presetId);
  const clearLatestToast = useSimStore((s) => s.clearLatestToast);
  const setShowICBCReport = useSimStore((s) => s.setShowICBCReport);
  const setShowSettingsModal = useSimStore((s) => s.setShowSettingsModal);
  const setShowWorldMapModal = useSimStore((s) => s.setShowWorldMapModal);
  const toggleTrafficDataPanel = useSimStore((s) => s.toggleTrafficDataPanel);
  const showTrafficDataPanel = useSimStore((s) => s.showTrafficDataPanel);
  const setGear = useSimStore((s) => s.setGear);
  const setTurnSignal = useSimStore((s) => s.setTurnSignal);
  const toggleHandbrake = useSimStore((s) => s.toggleHandbrake);
  const restartEngine = useSimStore((s) => s.restartEngine);
  const resetVehicleToSpawn = useSimStore((s) => s.resetVehicleToSpawn);
  const teleportVehicle = useSimStore((s) => s.teleportVehicle);
  const setTrafficFlowState = useSimStore((s) => s.setTrafficFlowState);

  const [viewportW, setViewportW] = useState(
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [miniMapSpan, setMiniMapSpan] = useState(330);
  const lastTomTomPosRef = useRef<{ x: number; z: number } | null>(null);

  useEffect(() => {
    const onResize = () => setViewportW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Default TomTom Live Vancouver Traffic auto-sync (on boot & whenever driving > 650m across Vancouver!)
  useEffect(() => {
    if (trafficPresetId !== 'tomtom_live') return;
    const prev = lastTomTomPosRef.current;
    if (prev && Math.hypot(telemetry.x - prev.x, telemetry.z - prev.z) < 650) return;

    lastTomTomPosRef.current = { x: telemetry.x, z: telemetry.z };
    const currentGps = metersToLatLng({ x: telemetry.x, z: telemetry.z }, activeMap.origin);
    fetchTomTomLiveFlowAuto(currentGps)
      .then((flow) => setTrafficFlowState(flow))
      .catch(() => {
        // Silently stay on default Vancouver model if running offline locally without Worker
      });
  }, [activeMap.origin, telemetry.x, telemetry.z, trafficPresetId, setTrafficFlowState]);

  useEffect(() => {
    if (!icbc.latestToast) return;
    const timer = window.setTimeout(() => clearLatestToast(), 5200);
    return () => window.clearTimeout(timer);
  }, [icbc.latestToast, clearLatestToast]);

  useEffect(() => {
    if (!icbcPositiveNotice) return;
    const timer = window.setTimeout(() => showPositiveNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [icbcPositiveNotice, showPositiveNotice]);

  // O(1) spatial culling for bottom-right mini-map (instant even across all 16,671 Vancouver streets!)
  const spatial = useMemo(() => getMapSpatialIndex(activeMap), [activeMap]);
  const miniMapLocal = useMemo(() => {
    const rad = Math.max(240, miniMapSpan * 0.85);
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
  }, [activeMap.bikewayLines, spatial, Math.round(telemetry.x / 35), Math.round(telemetry.z / 35), miniMapSpan]);

  const sideW = Math.min(200, Math.round(viewportW * 0.155));
  const sideH = Math.round(sideW * 0.54);
  const centerW = Math.min(248, Math.round(viewportW * 0.19));
  const centerH = Math.round(centerW * 0.42);
  const showMirrorFrames = mirrors.enabled && cameraMode !== 'topdown' && viewportW > 560;

  const now = Date.now();
  const leftCheckFresh = now - telemetry.lastLeftShoulderCheckAt < 5000;
  const rightCheckFresh = now - telemetry.lastRightShoulderCheckAt < 5000;
  const rearCheckFresh = now - telemetry.lastRearCheckAt < 5000;

  const gps = metersToLatLng({ x: telemetry.x, z: telemetry.z }, activeMap.origin);
  const speeding = telemetry.speedKmh > telemetry.currentSpeedLimitKmh + 5;
  const steerNormPct = Math.max(-1, Math.min(1, -telemetry.steeringAngle / 0.62)) * 50;

  const camLabel =
    cameraMode === 'cockpit'
      ? '切換視角：駕駛艙 (V)'
      : cameraMode === 'chase'
        ? '切換視角：車尾 (V)'
        : '切換視角：俯視 (V)';

  return (
    <>
      {/* TOP BAR */}
      <header className="fixed top-0 left-0 right-0 z-30 h-[56px] px-3 bg-slate-950/95 backdrop-blur-md border-b border-slate-800 flex items-center justify-between gap-2">
        {/* Left: Mode Switcher */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="hidden xl:flex items-center gap-2 pr-2 border-r border-slate-800">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            <span className="font-bold text-xs tracking-wide text-white whitespace-nowrap">
              溫哥華 3D 駕駛
            </span>
          </div>

          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setMode('vancouver')}
              className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
                mode === 'vancouver'
                  ? 'bg-emerald-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
              title="ICBC 路試評分模式"
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>ICBC 路試</span>
            </button>
            <button
              onClick={() => setMode('freedrive')}
              className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
                mode === 'freedrive'
                  ? 'bg-teal-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
              title="全溫哥華自由駕駛（免 ICBC 計分、無錯誤彈窗）"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>自由駕駛</span>
            </button>
            <button
              onClick={() => setMode('tester')}
              className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
                mode === 'tester'
                  ? 'bg-cyan-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <TestTube2 className="w-3.5 h-3.5" />
              <span>道路測試</span>
            </button>
            <button
              onClick={() => setMode('parking')}
              className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition ${
                mode === 'parking'
                  ? 'bg-sky-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <ParkingSquare className="w-3.5 h-3.5" />
              <span>泊車練習</span>
            </button>
          </div>
        </div>

        {/* Center: Opaque Address Search Bar + Live ICBC Score Badge */}
        <div className="flex items-center gap-2">
          <div className="hidden lg:block">
            <AddressSearchBar compact />
          </div>

          {mode === 'freedrive' ? (
            <div
              className="px-2.5 py-1.5 rounded-xl border bg-teal-950/90 border-teal-500/60 text-teal-200 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              title="自由駕駛模式：已關閉 ICBC 評分系統與所有錯誤提示，暢遊全溫哥華"
            >
              <Compass className="w-4 h-4 text-teal-300" />
              <span>自由駕駛（免計分）</span>
            </div>
          ) : mode === 'tester' ? (
            <div
              className="px-2.5 py-1.5 rounded-xl border bg-cyan-950/90 border-cyan-500/60 text-cyan-200 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              title="道路測試模式已關閉 ICBC 扣分系統，供自由測試操控與路網"
            >
              <TestTube2 className="w-4 h-4 text-cyan-300" />
              <span>道路測試（免計分）</span>
            </div>
          ) : (
            <button
              onClick={() => setShowICBCReport(true)}
              className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition hover:brightness-110 whitespace-nowrap ${
                icbc.passed
                  ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
                  : 'bg-rose-950/95 border-rose-500/70 text-rose-200 animate-pulse'
              }`}
              title="點擊檢視完整 ICBC 評分表"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span className="hidden sm:inline">ICBC:</span>
              <span className="font-mono text-sm text-white">
                {icbc.totalDemerits}/{icbc.maxDemeritsAllowed}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] ${
                  icbc.passed ? 'bg-emerald-500 text-slate-950' : 'bg-rose-600 text-white'
                }`}
              >
                {icbc.passed ? 'PASS' : 'FAIL'}
              </span>
            </button>
          )}
        </div>

        {/* Right: Sleek Icon-Only Buttons (Show Label ONLY on Hover — Item #8!) */}
        <div className="flex items-center gap-1.5">
          {mode !== 'parking' && (
            <HoverIconButton
              onClick={() => setShowWorldMapModal(true)}
              label="地圖導航 (Tab)"
              accent="fuchsia"
            >
              <Navigation className="w-4 h-4" />
            </HoverIconButton>
          )}

          <HoverIconButton
            onClick={toggleTrafficDataPanel}
            label="車流 / OpenData"
            active={showTrafficDataPanel}
            accent="amber"
          >
            <Globe className="w-4 h-4" />
          </HoverIconButton>

          <HoverIconButton
            onClick={() => {
              const order: Array<'cockpit' | 'chase' | 'topdown'> = ['cockpit', 'chase', 'topdown'];
              setCameraMode(order[(order.indexOf(cameraMode) + 1) % order.length]);
            }}
            label={camLabel}
          >
            <Camera className="w-4 h-4" />
          </HoverIconButton>

          <HoverIconButton
            onClick={() => setShowSettingsModal(true)}
            label="系統設定"
            accent="sky"
          >
            <Settings className="w-4 h-4" />
          </HoverIconButton>

          <HoverIconButton onClick={resetVehicleToSpawn} label="重設車輛 (R)">
            <RotateCcw className="w-4 h-4" />
          </HoverIconButton>
        </div>
      </header>

      {/* LIVE MIRROR GLASS FRAMES */}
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

      {/* ROAD TESTER QUICK JUMP BAR */}
      {mode === 'tester' && (
        <div
          className="fixed left-4 z-30 rounded-2xl bg-slate-950/95 border border-cyan-500/50 p-2.5 shadow-xl backdrop-blur-md max-w-[230px]"
          style={{ top: showMirrorFrames ? 68 + sideH + 12 : 72 }}
        >
          <div className="text-[11px] font-bold text-cyan-300 mb-1.5 flex items-center gap-1.5">
            <TestTube2 className="w-3.5 h-3.5" /> 道路測試快捷跳轉（免計分）
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            {[
              { label: '直路起點', x: -55, z: 1.75, rot: -Math.PI / 2 },
              { label: '紅綠燈路口', x: -24, z: 1.75, rot: -Math.PI / 2 },
              { label: '90° 彎道上坡', x: 38, z: 1.75, rot: -Math.PI / 2 },
              { label: '4-Way STOP', x: 24, z: 68.25, rot: Math.PI / 2 },
            ].map((spot) => (
              <button
                key={spot.label}
                onClick={() => teleportVehicle(spot.x, spot.z, spot.rot)}
                className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-cyan-500/20 border border-slate-700 hover:border-cyan-400 text-slate-200 font-medium transition"
              >
                {spot.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* POSITIVE ICBC DRIVING FEEDBACK BADGE (Suppressed in Road Tester & Free Drive!) */}
      {mode !== 'tester' && mode !== 'freedrive' && icbcPositiveNotice && !icbc.latestToast && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-40"
          style={{ top: showMirrorFrames ? 68 + centerH + 14 : 74 }}
        >
          <div className="rounded-2xl px-4 py-2 bg-emerald-950/95 border border-emerald-400 text-emerald-100 text-xs font-bold shadow-2xl flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{icbcPositiveNotice}</span>
          </div>
        </div>
      )}

      {/* LIVE ICBC VIOLATION TOAST (Suppressed in Road Tester & Free Drive!) */}
      {mode !== 'tester' && mode !== 'freedrive' && icbc.latestToast && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-40 max-w-md w-[90vw]"
          style={{ top: showMirrorFrames ? 68 + centerH + 14 : 74 }}
        >
          <div
            className={`rounded-2xl px-4 py-3 shadow-2xl border backdrop-blur-md flex items-start gap-3 ${
              icbc.latestToast.severity === 'dangerous_action' ||
              icbc.latestToast.severity === 'violation'
                ? 'bg-rose-950/95 border-rose-500 text-rose-50'
                : icbc.latestToast.severity === 'major'
                  ? 'bg-orange-950/95 border-orange-400 text-orange-50'
                  : 'bg-amber-950/95 border-amber-400 text-amber-50'
            }`}
          >
            {icbc.latestToast.severity === 'dangerous_action' ||
            icbc.latestToast.severity === 'violation' ? (
              <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-extrabold">{icbc.latestToast.titleZh}</span>
                <span className="px-1.5 py-0.5 rounded bg-black/40 font-mono text-[10px] font-bold">
                  {icbc.latestToast.severity === 'dangerous_action'
                    ? 'DA · 即時不合格'
                    : icbc.latestToast.severity === 'violation'
                      ? 'V · 違規'
                      : `-${icbc.latestToast.demerits} 分`}
                </span>
              </div>
              <p className="text-[11px] opacity-90 mt-0.5 leading-snug">
                {icbc.latestToast.tipZh}
              </p>
            </div>
            <button onClick={clearLatestToast} className="text-white/60 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* LIVE CONTINUOUS WARNING PILLS (Suppressed in Parking & Free Drive!) */}
      {mode !== 'parking' &&
        mode !== 'freedrive' &&
        (telemetry.isCrossingDoubleYellow || telemetry.isWrongWay || telemetry.isOnBikeLane) && (
          <div className="fixed left-1/2 -translate-x-1/2 bottom-[136px] z-30 flex items-center gap-2">
            {telemetry.isWrongWay && (
              <span className="px-3 py-1 rounded-full bg-rose-600/95 text-white text-xs font-bold shadow-lg animate-pulse">
                ⛔ 逆線行駛 (WRONG WAY)
              </span>
            )}
            {telemetry.isCrossingDoubleYellow && (
              <span className="px-3 py-1 rounded-full bg-amber-500/95 text-slate-950 text-xs font-bold shadow-lg">
                ⚠️ 壓過雙黃實線 (DOUBLE YELLOW)
              </span>
            )}
            {telemetry.isOnBikeLane && (
              <span className="px-3 py-1 rounded-full bg-emerald-600/95 text-white text-xs font-bold shadow-lg">
                🚲 駛入綠色單車徑 (BIKE LANE)
              </span>
            )}
          </div>
        )}

      {/* BOTTOM-RIGHT INTERACTIVE MINI-MAP (Spatial-culled O(1) + Separate Signal/STOP/Crosswalk Dots + Wheel & +/- Zoom!) */}
      {mode !== 'parking' && (
        <div
          onWheel={(e) => {
            e.stopPropagation();
            setMiniMapSpan((prev) =>
              Math.max(140, Math.min(840, Math.round(prev * (e.deltaY < 0 ? 0.8 : 1.25))))
            );
          }}
          className="fixed right-4 bottom-[132px] z-25 rounded-2xl bg-slate-950/95 border border-slate-700 p-2 shadow-2xl backdrop-blur-md w-[224px]"
        >
          <div className="flex items-center justify-between text-[10px] text-slate-300 px-0.5 mb-1 gap-1">
            <span className="font-bold text-emerald-300 truncate max-w-[100px]">
              {telemetry.currentRoadName}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setMiniMapSpan((prev) => Math.max(140, Math.round(prev * 0.76)));
                }}
                className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center"
                title="放大小地圖"
                aria-label="放大小地圖"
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
                aria-label="縮小地圖範圍"
              >
                <Minus className="w-3 h-3" />
              </button>
              <button
                onClick={() => setShowWorldMapModal(true)}
                className="flex items-center gap-0.5 px-1.5 h-5 rounded bg-fuchsia-500/20 hover:bg-fuchsia-500/35 text-fuchsia-300 font-semibold"
                title="展開互動大地圖設路線 (Tab)"
              >
                <Maximize2 className="w-2.5 h-2.5" /> 大圖
              </button>
            </div>
          </div>

          {(() => {
            const mmH = Math.round(miniMapSpan * 0.75);
            const mmScale = miniMapSpan / 330;
            return (
              <button
                onClick={() => setShowWorldMapModal(true)}
                className="block w-full rounded-xl overflow-hidden border border-slate-800 hover:border-fuchsia-400/70 transition relative group"
                title="滾輪縮放或點擊打開大地圖設定彩色導航路線"
              >
                <svg
                  width="206"
                  height="150"
                  viewBox={`${Math.round(telemetry.x - miniMapSpan / 2)} ${Math.round(
                    telemetry.z - mmH / 2
                  )} ${miniMapSpan} ${mmH}`}
                  className="bg-[#0b1220] w-full"
                >
                  {/* Local Spatial-Culled Roads */}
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

                  {/* Official Vancouver Bikeway Overlay */}
                  {miniMapLocal.bikeways.map((bw, bi) => (
                    <polyline
                      key={`mm_bw_${bi}`}
                      fill="none"
                      stroke={
                        bw.type === 'protected'
                          ? '#22c55e'
                          : bw.type === 'painted'
                            ? '#38bdf8'
                            : bw.type === 'shared'
                              ? '#fb7185'
                              : '#cbd5e1'
                      }
                      strokeWidth={3.2 * Math.max(0.75, mmScale)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={bw.points.map((p) => `${p.x},${p.z}`).join(' ')}
                    />
                  ))}

                  {/* Crosswalks as Crisp Circular Point Dots */}
                  {miniMapLocal.crosswalks.map((cw) => (
                    <circle
                      key={cw.id}
                      cx={cw.x}
                      cy={cw.z}
                      r={2.4 * mmScale}
                      fill="#ffffff"
                      stroke="#38bdf8"
                      strokeWidth={0.9 * mmScale}
                    />
                  ))}

                  {/* Colored GPS Navigation Route Line */}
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

                  {/* Separated Traffic Lights (circles) & STOP Signs (red octagons) */}
                  {miniMapLocal.inters.map((inter) => {
                    const isStop =
                      inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop';
                    if (isStop) {
                      const s = 3.8 * mmScale;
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
                          strokeWidth={0.7 * mmScale}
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
                        r={4.6 * mmScale}
                        fill={dotColor}
                        stroke="#0b1220"
                        strokeWidth={1.1 * mmScale}
                      />
                    );
                  })}

                  {/* AI Cars */}
                  {liveWorldRefs.aiCars.map((ai) => (
                    <circle key={ai.id} cx={ai.x} cy={ai.z} r={3 * mmScale} fill="#facc15" />
                  ))}

                  {/* Player Arrow */}
                  <g
                    transform={`translate(${telemetry.x}, ${telemetry.z}) rotate(${
                      (-telemetry.rotationY * 180) / Math.PI
                    }) scale(${mmScale})`}
                  >
                    <polygon points="0,-9 6,7 0,3 -6,7" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.6" />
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
              點擊小地圖或按 <kbd className="px-1 bg-slate-800 rounded text-slate-200">Tab</kbd> 設定導航路線
            </div>
          )}
        </div>
      )}

      {/* BOTTOM INTERACTIVE DASHBOARD */}
      <footer className="fixed bottom-3 left-1/2 -translate-x-1/2 z-30 w-[min(96vw,940px)] rounded-2xl bg-slate-950/95 border border-slate-700 shadow-2xl backdrop-blur-md px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Q/E Turn Signals & Z/X/C 3-Way Blind Spot Status */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTurnSignal('left')}
              className={`px-2 py-1.5 rounded-xl border flex items-center gap-1 transition ${
                telemetry.turnSignal === 'left' || telemetry.turnSignal === 'hazard'
                  ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 animate-pulse'
                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
              }`}
              title="左指揮燈 (按 Q)"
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
              title="右指揮燈 (按 E)"
            >
              <span className="text-[10px] font-mono font-bold">E</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="hidden md:flex flex-col gap-1 pl-2 border-l border-slate-800">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Eye className="w-3 h-3 text-sky-400" /> 三方盲點 (滑鼠拖曳 / Z·X·C):
              </div>
              <div className="flex items-center gap-1">
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                    leftCheckFresh
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  左 Z {leftCheckFresh ? '✓' : ''}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                    rearCheckFresh
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  尾 X {rearCheckFresh ? '✓' : ''}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                    rightCheckFresh
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  右 C {rightCheckFresh ? '✓' : ''}
                </span>
              </div>
            </div>
          </div>

          {/* Center: Speedometer, BC Speed Limit, Slope Grade & Steering Alignment */}
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-12 rounded-md bg-white text-slate-950 border-2 border-slate-900 flex flex-col items-center justify-center leading-none shadow">
              <span className="text-[7px] font-extrabold tracking-tight">MAX</span>
              <span className="text-lg font-black font-mono">{telemetry.currentSpeedLimitKmh}</span>
            </div>

            <div className="min-w-[146px]">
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
                  title={`溫哥華 1米等高線真實海拔 ${telemetry.elevationMeters}m`}
                >
                  <Mountain className="w-3 h-3" />
                  <span>{telemetry.slopePercent > 0 ? `+${telemetry.slopePercent}%` : `${telemetry.slopePercent}%`}</span>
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
                  Shift 油門
                </span>
                <span
                  className={`px-1 rounded ${
                    telemetry.brake > 0.1
                      ? 'bg-rose-500/35 text-rose-300 font-bold'
                      : 'text-slate-500'
                  }`}
                >
                  Space 剎車
                </span>
                <span className="text-slate-500">A/D 轉向</span>
              </div>
            </div>
          </div>

          {/* Right: Interactive Gear Shifter + Handbrake */}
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
              title="手掣 (按 B)"
            >
              (P) 手掣 [B]
            </button>
          </div>
        </div>
      </footer>
    </>
  );
};
