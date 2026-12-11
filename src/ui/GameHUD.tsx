import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Car,
  Compass,
  Footprints,
  Globe,
  Hand,
  Heart,
  MapPin,
  Moon,
  Mountain,
  Navigation,
  RotateCcw,
  Settings,
  Sun,
  Sunrise,
  Sunset,
  Trees,
  Waves,
  Zap,
} from 'lucide-react';
import { GPS_ROUTE_COLOR, useGameStore } from '../store/useGameStore';
import { AutoGear, ManualGear } from '../types/player';
import { metersToLatLng } from '../world/utils/geoProjection';
import { fetchTomTomLiveFlowAuto } from '../services/tomtomTraffic';
import { AddressSearchBar } from './AddressSearchBar';
import { CircularMinimap } from './CircularMinimap';
import { MobileTouchControls } from './MobileTouchControls';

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
        className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center transition ${tone}`}
      >
        {children}
      </button>
      <div className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 hidden sm:block absolute right-0 top-[calc(100%+6px)] z-50 whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#0b1220] border border-slate-600 text-[11px] font-semibold text-white shadow-xl">
        {label}
      </div>
    </div>
  );
};

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0
  );
}

export const GameHUD: React.FC = () => {
  const controlMode = useGameStore((s) => s.controlMode);
  const activeInteraction = useGameStore((s) => s.activeInteraction);
  const triggerInteraction = useGameStore((s) => s.triggerInteraction);
  const exitVehicle = useGameStore((s) => s.exitVehicle);
  const enterVehicle = useGameStore((s) => s.enterVehicle);
  const callVehicleNearby = useGameStore((s) => s.callVehicleNearby);
  const activeMap = useGameStore((s) => s.activeMap);
  const activeRoute = useGameStore((s) => s.activeRoute);
  const drivingCameraMode = useGameStore((s) => s.drivingCameraMode);
  const onFootCameraMode = useGameStore((s) => s.onFootCameraMode);
  const cycleActiveCameraMode = useGameStore((s) => s.cycleActiveCameraMode);
  const mirrors = useGameStore((s) => s.mirrors);
  const telemetry = useGameStore((s) => s.telemetry);
  const vitals = useGameStore((s) => s.vitals);
  const dayNight = useGameStore((s) => s.dayNight);
  const touchControlsMode = useGameStore((s) => s.settings.touchControlsMode);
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
  const [isTouchEnv, setIsTouchEnv] = useState(() => detectTouchDevice());
  const lastTomTomPosRef = useRef<{ x: number; z: number } | null>(null);

  useEffect(() => {
    const onResize = () => {
      setViewportW(window.innerWidth);
      setIsTouchEnv(detectTouchDevice());
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const showTouchControls =
    touchControlsMode === 'always' ||
    (touchControlsMode === 'auto' && (isTouchEnv || viewportW < 768));
  const isCompactLayout = viewportW < 768 || showTouchControls;

  // Live TomTom Vancouver Traffic auto-sync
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

  const sideW = Math.min(200, Math.round(viewportW * 0.155));
  const sideH = Math.round(sideW * 0.54);
  const centerW = Math.min(248, Math.round(viewportW * 0.19));
  const centerH = Math.round(centerW * 0.42);
  const showMirrorFrames =
    controlMode === 'driving' &&
    mirrors.enabled &&
    drivingCameraMode !== 'topdown' &&
    !showTouchControls &&
    viewportW > 640;

  const speeding = telemetry.speedKmh > telemetry.currentSpeedLimitKmh + 8;
  const steerNormPct = Math.max(-1, Math.min(1, -telemetry.steeringAngle / 0.62)) * 50;
  const hpPct = Math.max(0, Math.min(100, (vitals.health / vitals.maxHealth) * 100));
  const staminaPct = Math.max(0, Math.min(100, (vitals.stamina / vitals.maxStamina) * 100));

  const PhaseIcon =
    dayNight.phaseIcon === 'dawn'
      ? Sunrise
      : dayNight.phaseIcon === 'sunset'
        ? Sunset
        : dayNight.phaseIcon === 'night'
          ? Moon
          : Sun;

  const camLabel =
    controlMode === 'driving'
      ? drivingCameraMode === 'chase'
        ? '視角：GTA 跟車 (V)'
        : drivingCameraMode === 'cockpit'
          ? '視角：駕駛艙 (V)'
          : '視角：俯視 (V)'
      : onFootCameraMode === 'third_person'
        ? '步行視角：第三人稱 (V)'
        : '步行視角：第一人稱 (V)';

  return (
    <>
      {/* TOP BAR */}
      <header className="fixed top-0 left-0 right-0 z-30 h-[52px] sm:h-[56px] px-2.5 sm:px-3 bg-slate-950/92 backdrop-blur-md border-b border-slate-800 flex items-center justify-between gap-2">
        {/* Left: Brand & Mode Chips */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <div className="hidden md:flex items-center gap-2 pr-2 border-r border-slate-800">
            <span className="w-2.5 h-2.5 rounded-full bg-teal-400 shadow-[0_0_10px_#2dd4bf]" />
            <span className="font-extrabold text-xs tracking-wide text-white whitespace-nowrap">
              溫哥華城市模擬
            </span>
          </div>

          <div className="flex items-center gap-1 bg-slate-900 p-0.5 sm:p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => (controlMode === 'on_foot' ? enterVehicle() : undefined)}
              className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 transition ${
                controlMode === 'driving'
                  ? 'bg-sky-400 text-slate-950 shadow'
                  : telemetry.canEnterVehicle
                    ? 'text-sky-300 hover:bg-slate-800'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Car className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">駕駛</span>
            </button>
            <button
              onClick={() => (controlMode === 'driving' ? exitVehicle() : undefined)}
              className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 transition ${
                controlMode === 'on_foot'
                  ? 'bg-teal-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Footprints className="w-3.5 h-3.5" />
              <span>步行</span>
            </button>
          </div>

          {/* Current Street / Park Pill */}
          <div className="hidden sm:flex px-2.5 py-1 rounded-xl border bg-slate-900/90 border-slate-700 text-xs font-semibold items-center gap-1.5 max-w-[180px] xl:max-w-[220px]">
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

        {/* Center: Desktop Address Search */}
        <div className="hidden xl:block">
          <AddressSearchBar compact />
        </div>

        {/* Right: Real-Time Clock + GTA Cash + Action Icons */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Real-Time Clock & Day Phase */}
          <div
            className="px-2 sm:px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700/90 flex items-center gap-1.5 text-[11px] sm:text-xs font-mono font-bold text-slate-100"
            title={`真實時間光暗系統：${dayNight.phaseLabelZh} (${dayNight.clockText})`}
          >
            <PhaseIcon
              className={`w-3.5 h-3.5 shrink-0 ${
                dayNight.phaseIcon === 'night'
                  ? 'text-indigo-300'
                  : dayNight.phaseIcon === 'sunset' || dayNight.phaseIcon === 'dawn'
                    ? 'text-amber-300'
                    : 'text-yellow-300'
              }`}
            />
            <span>{dayNight.clockText}</span>
            <span className="hidden sm:inline text-[10px] font-sans text-slate-400">
              {dayNight.phaseLabelZh}
            </span>
          </div>

          {/* GTA Cash Balance Foundation */}
          <div
            className="px-2 sm:px-2.5 py-1 rounded-xl bg-emerald-950/85 border border-emerald-500/50 text-emerald-300 font-mono text-xs sm:text-sm font-black tracking-tight shadow-inner"
            title="現金餘額 (基礎金錢系統)"
          >
            ${vitals.money.toLocaleString()}
          </div>

          <HoverIconButton
            onClick={() => setShowWorldMapModal(true)}
            label="全溫哥華大地圖 (Tab)"
            accent="fuchsia"
          >
            <Navigation className="w-4 h-4" />
          </HoverIconButton>

          <HoverIconButton
            onClick={toggleTrafficDataPanel}
            label="車流 & 地圖資料清單"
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
            label="系統設定 & 時間 / 觸控"
            accent="sky"
          >
            <Settings className="w-4 h-4" />
          </HoverIconButton>

          {!isCompactLayout && (
            <HoverIconButton onClick={resetToCitySpawn} label="重設回城市起點 (R)">
              <RotateCcw className="w-4 h-4" />
            </HoverIconButton>
          )}
        </div>
      </header>

      {/* LIVE MIRROR GLASS FRAMES (Desktop Driving only when enabled) */}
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
          className="fixed left-1/2 -translate-x-1/2 z-40 pointer-events-none max-w-[92vw]"
          style={{ top: showMirrorFrames ? 68 + centerH + 14 : 64 }}
        >
          <div className="rounded-2xl px-4 py-2 bg-slate-950/95 border border-teal-400/60 text-teal-100 text-xs font-bold shadow-2xl backdrop-blur-md text-center">
            {worldToast}
          </div>
        </div>
      )}

      {/* CIRCULAR ROTATING COMPASS MINIMAP + GTA VITALS (HP & STAMINA)
          Desktop: Classic GTA Bottom-Left | Mobile/Touch: Top-Left so thumbs never cover radar! */}
      <div
        className={`fixed z-25 flex flex-col items-center gap-1.5 ${
          isCompactLayout ? 'left-2.5 top-[60px]' : 'left-4 bottom-4'
        }`}
      >
        <CircularMinimap compact={isCompactLayout} />

        {/* GTA Dual Bars: Health (HP) + Stamina */}
        <div
          className={`rounded-xl bg-slate-950/90 border border-slate-700/90 px-2.5 py-1.5 shadow-xl backdrop-blur-md space-y-1.5 ${
            isCompactLayout ? 'w-[132px]' : 'w-[174px]'
          }`}
        >
          {/* Health Bar */}
          <div className="flex items-center gap-1.5">
            <Heart
              className={`w-3 h-3 shrink-0 ${
                hpPct <= 30 ? 'text-rose-500 animate-pulse' : 'text-emerald-400'
              }`}
            />
            <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-150 ${
                  hpPct <= 30 ? 'bg-rose-500' : 'bg-emerald-400'
                }`}
                style={{ width: `${hpPct}%` }}
              />
            </div>
            <span className="text-[9.5px] font-mono font-bold text-slate-200 w-6 text-right">
              {Math.round(vitals.health)}
            </span>
          </div>

          {/* Stamina Bar */}
          <div className="flex items-center gap-1.5">
            <Zap
              className={`w-3 h-3 shrink-0 ${
                vitals.staminaExhausted
                  ? 'text-amber-400 animate-pulse'
                  : telemetry.isSprinting
                    ? 'text-cyan-300'
                    : 'text-sky-400'
              }`}
            />
            <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-100 ${
                  vitals.staminaExhausted
                    ? 'bg-amber-400'
                    : telemetry.isSprinting
                      ? 'bg-cyan-300'
                      : 'bg-sky-400'
                }`}
                style={{ width: `${staminaPct}%` }}
              />
            </div>
            <span className="text-[9.5px] font-mono font-bold text-slate-200 w-6 text-right">
              {Math.round(vitals.stamina)}
            </span>
          </div>

          {/* GPS Route Distance Hint (Fixed Neon Purple) */}
          {activeRoute && (
            <div className="pt-1 border-t border-slate-800 flex items-center justify-between gap-1 text-[9.5px]">
              <span className="truncate font-semibold" style={{ color: GPS_ROUTE_COLOR }}>
                {activeRoute.nextTurnHint}
              </span>
              <span className="font-mono text-white font-bold shrink-0">
                {activeRoute.totalDistanceMeters}m
              </span>
            </div>
          )}
        </div>
      </div>

      {/* CONTEXTUAL F-INTERACTION & SHORELINE PROMPTS (Desktop center-bottom above dashboard) */}
      {!showTouchControls && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[114px] z-30 flex items-center gap-2">
          {controlMode === 'on_foot' && telemetry.nearShoreline && (
            <div className="px-3.5 py-1.5 rounded-full bg-sky-950/95 border border-sky-400/60 text-sky-200 text-xs font-bold shadow-xl flex items-center gap-1.5">
              <Waves className="w-3.5 h-3.5 text-sky-400" />
              <span>已抵達海岸線（未來將開放泳池與水上系統）</span>
            </div>
          )}

          {controlMode === 'on_foot' && activeInteraction && (
            <button
              onClick={triggerInteraction}
              className="px-4 py-1.5 rounded-full bg-teal-400 hover:bg-teal-300 text-slate-950 text-xs font-black shadow-[0_0_24px_rgba(45,212,191,0.45)] flex items-center gap-1.5 transition"
            >
              <Hand className="w-4 h-4" />
              <span>
                按 [{activeInteraction.keyHint}] {activeInteraction.labelZh}
              </span>
            </button>
          )}

          {controlMode === 'on_foot' && !telemetry.canEnterVehicle && (
            <button
              onClick={callVehicleNearby}
              className="px-3.5 py-1.5 rounded-full bg-slate-950/92 hover:bg-slate-900 border border-sky-400/50 text-sky-200 text-xs font-bold shadow-xl flex items-center gap-1.5 transition"
            >
              <Car className="w-3.5 h-3.5 text-sky-400" />
              <span>座駕距離 {Math.round(telemetry.distanceToVehicleMeters)}m · 按 [G] 呼叫座駕</span>
            </button>
          )}
        </div>
      )}

      {/* MOBILE / TABLET VIRTUAL TOUCH CONTROLS vs DESKTOP BOTTOM DASHBOARD */}
      {showTouchControls ? (
        <MobileTouchControls />
      ) : (
        <footer className="fixed bottom-3 left-1/2 -translate-x-1/2 z-30 w-[min(64vw,760px)] ml-[86px] rounded-2xl bg-slate-950/92 border border-slate-700 shadow-2xl backdrop-blur-md px-4 py-2.5">
          {controlMode === 'driving' ? (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Left: Signals + F Interact (Exit Car) */}
              <div className="flex items-center gap-1.5">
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
                    triggerInteraction();
                  }}
                  className="ml-1 px-2.5 py-1.5 rounded-xl bg-teal-500/20 hover:bg-teal-500/35 border border-teal-400/60 text-teal-200 text-xs font-bold flex items-center gap-1.5 transition"
                  title="按 F 互動鍵下車步行探索"
                >
                  <Footprints className="w-3.5 h-3.5" />
                  <span>下車 [F]</span>
                </button>
              </div>

              {/* Center: Speedometer, Slope & Preserved Real-Pedal Indicators */}
              <div className="flex items-center gap-3">
                <div className="w-10 h-11 rounded-md bg-white text-slate-950 border-2 border-slate-900 flex flex-col items-center justify-center leading-none shadow">
                  <span className="text-[7px] font-extrabold tracking-tight">MAX</span>
                  <span className="text-base font-black font-mono">{telemetry.currentSpeedLimitKmh}</span>
                </div>

                <div className="min-w-[148px]">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="flex items-baseline gap-1">
                      <span
                        className={`text-2xl font-black font-mono leading-none ${
                          speeding ? 'text-rose-400' : 'text-white'
                        }`}
                      >
                        {telemetry.speedKmh}
                      </span>
                      <span className="text-[10.5px] font-semibold text-slate-400">km/h</span>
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
                      Space 煞車
                    </span>
                    <span className="text-slate-500">A/D 轉向</span>
                  </div>
                </div>
              </div>

              {/* Right: Gear Shifter + Handbrake */}
              <div className="flex items-center gap-1.5">
                {telemetry.stalled && (
                  <button
                    onClick={restartEngine}
                    className="px-2 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold animate-pulse"
                  >
                    K 著車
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
                      className={`w-6 h-6 rounded-lg font-mono text-xs font-extrabold transition ${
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
                  className={`px-2 py-1.5 rounded-xl text-xs font-bold border transition ${
                    telemetry.handbrake
                      ? 'bg-rose-600 border-rose-400 text-white shadow'
                      : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  手掣 [B]
                </button>
              </div>
            </div>
          ) : (
            /* DESKTOP ON-FOOT EXPLORATION BAR */
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-teal-500/20 border border-teal-400/50 flex items-center justify-center text-teal-300">
                  <Footprints className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold text-teal-200">自由步行探索</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                        vitals.staminaExhausted
                          ? 'bg-amber-500/20 text-amber-300'
                          : telemetry.isSprinting
                            ? 'bg-cyan-500/20 text-cyan-200'
                            : 'bg-slate-800 text-slate-200'
                      }`}
                    >
                      {vitals.staminaExhausted
                        ? '體力恢復中'
                        : !telemetry.isGrounded
                          ? '跳躍中'
                          : telemetry.isSprinting
                            ? '衝刺跑步'
                            : telemetry.walkSpeedMs > 0.3
                              ? '步行中'
                              : '站立'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                    <Compass className="w-3 h-3 text-sky-400" />
                    <span className="truncate max-w-[160px]">
                      {telemetry.currentAreaName || telemetry.currentRoadName}
                    </span>
                    <span>·</span>
                    <span className="font-mono text-slate-300">
                      海拔 {Math.round(telemetry.elevationMeters)}m
                    </span>
                  </div>
                </div>
              </div>

              <div className="hidden lg:flex items-center gap-1 text-[10px] text-slate-300 font-mono">
                <span className="px-1.5 py-1 rounded bg-slate-900 border border-slate-800">WASD 移動</span>
                <span className="px-1.5 py-1 rounded bg-slate-900 border border-slate-800">Shift 跑步</span>
                <span className="px-1.5 py-1 rounded bg-slate-900 border border-slate-800">Space 跳躍</span>
                <span className="px-1.5 py-1 rounded bg-slate-900 border border-slate-800 text-teal-300">
                  F 互動
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={cycleActiveCameraMode}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold"
                >
                  {onFootCameraMode === 'third_person' ? '第三人稱 [V]' : '第一人稱 [V]'}
                </button>
                {telemetry.canEnterVehicle ? (
                  <button
                    onClick={triggerInteraction}
                    className="px-3 py-1.5 rounded-xl bg-teal-400 hover:bg-teal-300 text-slate-950 text-xs font-extrabold flex items-center gap-1"
                  >
                    <Car className="w-3.5 h-3.5" /> 上車 [F]
                  </button>
                ) : (
                  <button
                    onClick={callVehicleNearby}
                    className="px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/60 text-sky-200 text-xs font-bold flex items-center gap-1"
                  >
                    <Car className="w-3.5 h-3.5" /> 呼叫座駕 [G]
                  </button>
                )}
              </div>
            </div>
          )}
        </footer>
      )}
    </>
  );
};
