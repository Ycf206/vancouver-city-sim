import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Backpack,
  Camera,
  Car,
  CornerUpRight,
  Database,
  Footprints,
  Hand,
  Map as MapIcon,
  Settings,
  Siren,
  Smartphone,
  TrainFront,
  Waves,
} from 'lucide-react';
import { useGameStore } from '../store/useGameStore';
import { AutoGear, ManualGear } from '../types/player';
import { CircularMinimap } from './CircularMinimap';
import { MobileTouchControls } from './MobileTouchControls';

const AUTO_GEARS: AutoGear[] = ['P', 'R', 'N', 'D'];
const MANUAL_GEARS: ManualGear[] = ['R', 'N', '1', '2', '3', '4', '5'];

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0
  );
}

function formatNavDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)}km`;
  return `${Math.max(10, Math.round(meters / 10) * 10)}m`;
}

/**
 * Pure GTA-Style Minimalist HUD:
 * - NO top title bar, NO bottom instructions bar!
 * - Top-Right: Crisp GTA Cash ($), real-time clock, and sleek translucent icon strip (NO wanted stars).
 * - Bottom-Left: Rotating circular radar minimap + sleek GPS distance pill right underneath.
 * - Bottom-Right: Stacked GTA rectangular Health (green) & Stamina (cyan) bars with numeric values + minimal driving telemetry when in car.
 */
export const GameHUD: React.FC = () => {
  const controlMode = useGameStore((s) => s.controlMode);
  const activeInteraction = useGameStore((s) => s.activeInteraction);
  const triggerInteraction = useGameStore((s) => s.triggerInteraction);
  const callVehicleNearby = useGameStore((s) => s.callVehicleNearby);
  const activeRoute = useGameStore((s) => s.activeRoute);
  const drivingCameraMode = useGameStore((s) => s.drivingCameraMode);
  const cycleActiveCameraMode = useGameStore((s) => s.cycleActiveCameraMode);
  const mirrors = useGameStore((s) => s.mirrors);
  const telemetry = useGameStore((s) => s.telemetry);
  const vitals = useGameStore((s) => s.vitals);
  const deathRespawn = useGameStore((s) => s.deathRespawn);
  const skytrainRideState = useGameStore((s) => s.skytrainRideState);
  const ridingTrainStatus = useGameStore((s) => s.ridingTrainStatus);
  const exitLiveSkyTrain = useGameStore((s) => s.exitLiveSkyTrain);
  const activeVehicle = useGameStore((s) => s.activeVehicle);
  const toggleVehicleSiren = useGameStore((s) => s.toggleVehicleSiren);
  const dayNight = useGameStore((s) => s.dayNight);
  const touchControlsMode = useGameStore((s) => s.settings.touchControlsMode);
  const worldToast = useGameStore((s) => s.worldToast);
  const showToast = useGameStore((s) => s.showToast);

  const showPhoneModal = useGameStore((s) => s.showPhoneModal);
  const togglePhoneModal = useGameStore((s) => s.togglePhoneModal);
  const showBackpackModal = useGameStore((s) => s.showBackpackModal);
  const toggleBackpackModal = useGameStore((s) => s.toggleBackpackModal);
  const showTrafficDataPanel = useGameStore((s) => s.showTrafficDataPanel);
  const toggleTrafficDataPanel = useGameStore((s) => s.toggleTrafficDataPanel);
  const setShowSettingsModal = useGameStore((s) => s.setShowSettingsModal);
  const setShowWorldMapModal = useGameStore((s) => s.setShowWorldMapModal);
  const dataOverlayLayers = useGameStore((s) => s.dataOverlayLayers);

  const setGear = useGameStore((s) => s.setGear);
  const setTurnSignal = useGameStore((s) => s.setTurnSignal);
  const toggleHandbrake = useGameStore((s) => s.toggleHandbrake);
  const restartEngine = useGameStore((s) => s.restartEngine);

  const [viewportW, setViewportW] = useState(
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [isTouchEnv, setIsTouchEnv] = useState(() => detectTouchDevice());

  useEffect(() => {
    const onResize = () => {
      setViewportW(window.innerWidth);
      setIsTouchEnv(detectTouchDevice());
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!worldToast) return;
    const timer = window.setTimeout(() => showToast(null), 3400);
    return () => window.clearTimeout(timer);
  }, [worldToast, showToast]);

  const showTouchControls =
    touchControlsMode === 'always' ||
    (touchControlsMode === 'auto' && (isTouchEnv || viewportW < 768));
  const isCompactLayout = viewportW < 768 || showTouchControls;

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
  const hpPct = Math.max(0, Math.min(100, (vitals.health / vitals.maxHealth) * 100));
  const staminaPct = Math.max(0, Math.min(100, (vitals.stamina / vitals.maxStamina) * 100));
  const activeLayerCount = Object.values(dataOverlayLayers).filter(Boolean).length;

  return (
    <>
      {/* TOP-RIGHT GTA MINIMAL STATUS CLUSTER (NO WANTED STARS, NO HEADER BAR!) */}
      <div className="fixed top-4 right-4 z-30 flex flex-col items-end gap-2 select-none">
        {/* Classic GTA Cash & Time Readout */}
        <div className="flex items-baseline gap-3 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
          <span className="text-xs font-mono font-bold text-white/80 tracking-wider">
            {dayNight.clockText}
          </span>
          <span className="text-2xl sm:text-[26px] font-black font-mono tracking-tight text-emerald-400 leading-none">
            ${vitals.money.toLocaleString()}
          </span>
        </div>

        {/* Sleek GTA Translucent Icon Strip (matching GTA corner action tiles) */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={togglePhoneModal}
            title="手機 / 召車 (M)"
            className={`h-8 px-2 rounded bg-black/60 hover:bg-black/85 border flex items-center gap-1 text-[11px] font-bold transition backdrop-blur-sm ${
              showPhoneModal
                ? 'border-amber-400 text-amber-300 bg-black/85'
                : 'border-white/15 text-white/90 hover:border-white/40'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span className="font-mono text-[10px] opacity-80">M</span>
          </button>

          <button
            onClick={toggleBackpackModal}
            title="個人背包 (B)"
            className={`h-8 px-2 rounded bg-black/60 hover:bg-black/85 border flex items-center gap-1 text-[11px] font-bold transition backdrop-blur-sm ${
              showBackpackModal
                ? 'border-emerald-400 text-emerald-300 bg-black/85'
                : 'border-white/15 text-white/90 hover:border-white/40'
            }`}
          >
            <Backpack className="w-3.5 h-3.5" />
            <span className="font-mono text-[10px] opacity-80">B</span>
          </button>

          <button
            onClick={() => setShowWorldMapModal(true)}
            title="全城地圖 (Tab)"
            className="h-8 w-8 rounded bg-black/60 hover:bg-black/85 border border-white/15 hover:border-white/40 text-white/90 flex items-center justify-center transition backdrop-blur-sm"
          >
            <MapIcon className="w-3.5 h-3.5" />
          </button>

          {/* Temporary Button: Show All Currently Loaded City Data (Speed limits, Turn restrictions, Signals, etc.) */}
          <button
            onClick={toggleTrafficDataPanel}
            title="暫時測試：檢視所有已載入資料（限速／禁止轉向／紅綠燈等）"
            className={`relative h-8 px-2 rounded bg-black/60 hover:bg-black/85 border flex items-center gap-1 text-[11px] font-bold transition backdrop-blur-sm ${
              showTrafficDataPanel || activeLayerCount > 0
                ? 'border-cyan-400 text-cyan-300 bg-black/85'
                : 'border-white/15 text-white/90 hover:border-white/40'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span className="hidden sm:inline text-[10.5px]">已載入資料</span>
            {activeLayerCount > 0 && (
              <span className="px-1 rounded bg-cyan-400 text-slate-950 font-mono text-[9.5px] font-black leading-tight">
                {activeLayerCount}
              </span>
            )}
          </button>

          <button
            onClick={cycleActiveCameraMode}
            title="切換視角 (V)"
            className="h-8 w-8 rounded bg-black/60 hover:bg-black/85 border border-white/15 hover:border-white/40 text-white/90 flex items-center justify-center transition backdrop-blur-sm"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setShowSettingsModal(true)}
            title="系統設定"
            className="h-8 w-8 rounded bg-black/60 hover:bg-black/85 border border-white/15 hover:border-white/40 text-white/90 flex items-center justify-center transition backdrop-blur-sm"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* LIVE MIRROR GLASS FRAMES (Desktop Driving only when enabled via [L]) */}
      {showMirrorFrames && (
        <div className="pointer-events-none fixed inset-0 z-20">
          <div
            className="mirror-frame fixed rounded-lg border-2 border-black/90 overflow-hidden"
            style={{ left: 16, top: 16, width: sideW, height: sideH }}
          />
          <div
            className="mirror-frame fixed rounded-lg border-2 border-black/90 overflow-hidden"
            style={{ left: (viewportW - centerW) / 2, top: 16, width: centerW, height: centerH }}
          />
          <div
            className="mirror-frame fixed rounded-lg border-2 border-black/90 overflow-hidden"
            style={{ right: 16, top: 16, width: sideW, height: sideH }}
          />
        </div>
      )}

      {/* GTA-STYLE DEATH / HOSPITAL RESPAWN OVERLAY */}
      {deathRespawn.active && (
        <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-[3px] flex flex-col items-center justify-center p-6 select-none animate-in fade-in duration-300">
          <div className="w-full max-w-lg py-6 px-6 bg-black/75 border-y border-rose-500/50 text-center space-y-2 shadow-[0_0_80px_rgba(244,63,94,0.35)]">
            <div className="text-4xl sm:text-5xl font-black tracking-[0.22em] text-rose-500 drop-shadow-[0_4px_20px_rgba(244,63,94,0.6)]">
              WASTED
            </div>
            <div className="text-sm font-bold text-white tracking-wide">
              {deathRespawn.reasonZh
                ? `${deathRespawn.reasonZh} · 正在送往最近醫院急救`
                : '生命值歸零 · 正在送往最近醫院急救'}
            </div>
            <div className="pt-1 text-xs font-semibold text-emerald-300">
              {deathRespawn.hospitalName}
            </div>
            <div className="text-[11px] text-zinc-400 font-mono">
              {deathRespawn.hospitalAddress}
              {deathRespawn.feeCad > 0 ? ` · 醫療費 $${deathRespawn.feeCad} CAD` : ''}
            </div>
          </div>
        </div>
      )}

      {/* SKYTRAIN IN-TRANSIT CINEMATIC OVERLAY */}
      {skytrainRideState.active && (
        <div className="fixed inset-0 z-[75] bg-black/82 backdrop-blur-sm flex flex-col items-center justify-center p-6 select-none animate-in fade-in duration-200">
          <div
            className="w-full max-w-md py-6 px-6 bg-[#07111f]/95 border border-white/15 rounded-xl text-center space-y-2.5 shadow-2xl"
            style={{ borderTop: `4px solid ${skytrainRideState.lineColor}` }}
          >
            <div className="flex items-center justify-center gap-2 text-xs font-black uppercase tracking-widest text-sky-300">
              <TrainFront className="w-4 h-4" />
              <span>{skytrainRideState.lineNameZh}</span>
            </div>
            <div className="text-lg font-black text-white">
              {skytrainRideState.fromName} → {skytrainRideState.toName}
            </div>
            <div className="text-xs text-zinc-400">天車行駛中，即將抵達目的地月台...</div>
          </div>
        </div>
      )}

      {/* GTA-STYLE TOP-CENTER NOTIFICATION TOAST */}
      {worldToast && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-40 pointer-events-none max-w-[90vw]"
          style={{ top: showMirrorFrames ? 24 + centerH : 18 }}
        >
          <div className="px-4 py-2 rounded bg-black/82 border-l-[3px] border-emerald-400 text-white text-xs font-semibold shadow-2xl backdrop-blur-md">
            {worldToast}
          </div>
        </div>
      )}

      {/* BOTTOM-LEFT GTA RADAR CORNER (Mobile: Top-Left so thumbs stay free) */}
      <div
        className={`fixed z-25 flex flex-col items-center gap-1.5 select-none ${
          isCompactLayout ? 'left-3 top-3' : 'left-5 bottom-5'
        }`}
      >
        <CircularMinimap compact={isCompactLayout} />

        {/* Sleek GTA GPS Distance Pill directly under Circular Radar (matching GTA style!) */}
        {activeRoute ? (
          <div className="px-3 py-1 rounded bg-black/80 border border-white/15 backdrop-blur-sm flex items-center gap-2 shadow-lg max-w-[190px]">
            <CornerUpRight className="w-4 h-4 text-fuchsia-400 shrink-0" />
            <span className="font-mono text-xs font-black text-white tracking-tight">
              {formatNavDistance(activeRoute.totalDistanceMeters)}
            </span>
          </div>
        ) : (
          <div className="text-[11px] font-bold tracking-wider uppercase text-white/85 drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)] truncate max-w-[180px]">
            {telemetry.currentRoadName}
          </div>
        )}
      </div>

      {/* LIVE SKYTRAIN IN-CABIN STATUS PILL (GTA minimal translucent bottom-center bar) */}
      {ridingTrainStatus && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-16 z-35 select-none">
          <div
            className="px-4 py-2 rounded-lg bg-black/84 border border-white/15 shadow-2xl backdrop-blur-md flex items-center gap-3 text-xs text-white"
            style={{ borderLeft: `4px solid ${ridingTrainStatus.lineColor}` }}
          >
            <TrainFront className="w-4 h-4 shrink-0" style={{ color: ridingTrainStatus.lineColor }} />
            <div className="leading-tight">
              <div className="font-black flex items-center gap-2">
                <span>{ridingTrainStatus.lineNameZh}</span>
                <span className="text-[11px] font-semibold text-sky-300">
                  往 {ridingTrainStatus.terminusNameEn}
                </span>
              </div>
              <div className="text-[11px] text-zinc-300 mt-0.5">
                {ridingTrainStatus.stoppedStationNameZh
                  ? `已停靠：${ridingTrainStatus.stoppedStationNameZh}`
                  : `下一站：${ridingTrainStatus.nextStationNameZh}`}
              </div>
            </div>
            {ridingTrainStatus.doorsOpen ? (
              <button
                onClick={exitLiveSkyTrain}
                className="ml-1 px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-black font-black text-[11px] transition animate-pulse"
              >
                開門中 · [F] 下車 ({ridingTrainStatus.dwellRemainingSec}s)
              </button>
            ) : (
              <span className="ml-1 px-2 py-1 rounded bg-white/10 text-zinc-300 font-mono text-[10.5px] font-bold">
                行駛中 · 車門鎖定
              </span>
            )}
          </div>
        </div>
      )}

      {/* CONTEXTUAL FLOATING INTERACTION PROMPT (NO BOTTOM FOOTER BAR!) */}
      {!showTouchControls && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-6 z-30 flex items-center gap-2">
          {controlMode === 'on_foot' && telemetry.nearShoreline && (
            <div className="px-3.5 py-1.5 rounded bg-black/78 border border-sky-400/50 text-sky-200 text-xs font-bold shadow-xl flex items-center gap-1.5 backdrop-blur-sm">
              <Waves className="w-3.5 h-3.5 text-sky-400" />
              <span>已抵達海岸線</span>
            </div>
          )}

          {controlMode === 'on_foot' && activeInteraction && (
            <button
              onClick={triggerInteraction}
              className="px-4 py-1.5 rounded bg-black/82 hover:bg-black border border-white/30 text-white text-xs font-bold shadow-2xl flex items-center gap-2 backdrop-blur-sm transition"
            >
              <span className="px-1.5 py-0.5 rounded bg-white text-black font-mono text-[11px] font-black leading-none">
                {activeInteraction.keyHint}
              </span>
              <span>{activeInteraction.labelZh}</span>
            </button>
          )}

          {controlMode === 'on_foot' && !ridingTrainStatus && !telemetry.canEnterVehicle && (
            <button
              onClick={callVehicleNearby}
              className="px-3.5 py-1.5 rounded bg-black/72 hover:bg-black/90 border border-white/20 text-zinc-200 text-xs font-semibold shadow-xl flex items-center gap-2 backdrop-blur-sm transition"
            >
              <Car className="w-3.5 h-3.5 text-sky-400" />
              <span>座駕 {Math.round(telemetry.distanceToVehicleMeters)}m</span>
              <span className="px-1.5 py-0.5 rounded bg-white/15 text-white font-mono text-[10px] font-bold">
                G
              </span>
            </button>
          )}
        </div>
      )}

      {/* BOTTOM-RIGHT GTA VITALS & MINIMAL DRIVING TELEMETRY (Desktop; Touch uses MobileTouchControls) */}
      {showTouchControls ? (
        <MobileTouchControls />
      ) : (
        <div className="fixed right-5 bottom-5 z-30 flex flex-col items-end gap-2.5 select-none">
          {/* Minimal Driving Speedometer & Compact Controls when Inside Vehicle */}
          {controlMode === 'driving' && (
            <div className="flex flex-col items-end gap-1.5">
              <div className="flex items-end gap-2.5 drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]">
                {/* Compact BC MAX Speed Limit Badge */}
                <div className="w-8 h-9 rounded-sm bg-white text-black border border-black flex flex-col items-center justify-center leading-none shadow-md">
                  <span className="text-[6px] font-black">MAX</span>
                  <span className="text-xs font-black font-mono">{telemetry.currentSpeedLimitKmh}</span>
                </div>

                {/* Crisp GTA Speed Readout */}
                <div className="flex items-baseline gap-1">
                  <span
                    className={`text-4xl font-black font-mono leading-none tracking-tight ${
                      speeding ? 'text-rose-400' : 'text-white'
                    }`}
                  >
                    {telemetry.speedKmh}
                  </span>
                  <span className="text-[11px] font-bold text-white/70 uppercase">km/h</span>
                </div>
              </div>

              {/* Compact Clickable Gear + Signals + Exit Pill */}
              <div className="flex items-center gap-1">
                {telemetry.stalled && (
                  <button
                    onClick={restartEngine}
                    className="px-2 py-1 rounded bg-rose-600 text-white text-[10px] font-black animate-pulse"
                  >
                    K 著車
                  </button>
                )}

                <button
                  onClick={() => setTurnSignal('left')}
                  title="左指揮燈 (Q)"
                  className={`w-6 h-6 rounded border flex items-center justify-center transition ${
                    telemetry.turnSignal === 'left' || telemetry.turnSignal === 'hazard'
                      ? 'bg-emerald-500/80 border-emerald-300 text-black'
                      : 'bg-black/55 border-white/15 text-zinc-400 hover:text-white'
                  }`}
                >
                  <ArrowLeft className="w-3 h-3" />
                </button>
                <button
                  onClick={() => setTurnSignal('right')}
                  title="右指揮燈 (E)"
                  className={`w-6 h-6 rounded border flex items-center justify-center transition ${
                    telemetry.turnSignal === 'right' || telemetry.turnSignal === 'hazard'
                      ? 'bg-emerald-500/80 border-emerald-300 text-black'
                      : 'bg-black/55 border-white/15 text-zinc-400 hover:text-white'
                  }`}
                >
                  <ArrowRight className="w-3 h-3" />
                </button>

                <div className="flex items-center gap-0.5 bg-black/60 p-0.5 rounded border border-white/15 backdrop-blur-sm">
                  {(telemetry.transmission === 'auto' ? AUTO_GEARS : MANUAL_GEARS).map((g) => (
                    <button
                      key={g}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        setGear(g);
                      }}
                      className={`w-5 h-5 rounded-sm font-mono text-[10.5px] font-black transition ${
                        telemetry.gear === g
                          ? g === 'R'
                            ? 'bg-rose-500 text-white'
                            : g === 'P'
                              ? 'bg-amber-400 text-black'
                              : 'bg-white text-black'
                          : 'text-zinc-400 hover:text-white'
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
                  title="手掣 (P)"
                  className={`px-1.5 h-6 rounded text-[10px] font-black border transition ${
                    telemetry.handbrake
                      ? 'bg-rose-600 border-rose-300 text-white'
                      : 'bg-black/55 border-white/15 text-zinc-400 hover:text-white'
                  }`}
                >
                  P
                </button>

                {activeVehicle.kind === 'ambulance' && (
                  <button
                    onClick={(e) => {
                      e.currentTarget.blur();
                      toggleVehicleSiren();
                    }}
                    title="開關救護車警示燈 (J)"
                    className={`px-2 h-6 rounded border text-[10px] font-black flex items-center gap-1 transition ${
                      activeVehicle.sirenActive
                        ? 'bg-rose-600 border-sky-300 text-white animate-pulse'
                        : 'bg-black/55 border-white/15 text-zinc-300 hover:text-white'
                    }`}
                  >
                    <Siren className="w-3 h-3" />
                    <span className="font-mono">J</span>
                  </button>
                )}

                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    triggerInteraction();
                  }}
                  title="下車 (F)"
                  className="px-2 h-6 rounded bg-black/60 hover:bg-black/85 border border-white/20 text-white text-[10px] font-bold flex items-center gap-1 transition"
                >
                  <Footprints className="w-3 h-3 text-emerald-400" />
                  <span className="font-mono">F</span>
                </button>
              </div>
            </div>
          )}

          {/* GTA-Style Bottom-Right Health & Stamina Stacked Bars (Matching Reference Style!) */}
          <div className="flex flex-col gap-1.5 w-[200px] drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
            {/* Health Bar */}
            <div className="flex items-center gap-2">
              <span className="w-8 text-right font-mono text-xs font-bold text-white/90 leading-none">
                {Math.round(vitals.health)}
              </span>
              <div className="flex-1 h-2.5 bg-black/65 border border-black/80 overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${
                    hpPct <= 30 ? 'bg-rose-500' : 'bg-[#2ee068]'
                  }`}
                  style={{ width: `${hpPct}%` }}
                />
              </div>
            </div>

            {/* Stamina Bar */}
            <div className="flex items-center gap-2">
              <span className="w-8 text-right font-mono text-xs font-bold text-white/90 leading-none">
                {Math.round(vitals.stamina)}
              </span>
              <div className="flex-1 h-2.5 bg-black/65 border border-black/80 overflow-hidden">
                <div
                  className={`h-full transition-all duration-100 ${
                    vitals.staminaExhausted
                      ? 'bg-amber-400'
                      : telemetry.isSprinting
                        ? 'bg-cyan-300'
                        : 'bg-[#2eb8f5]'
                  }`}
                  style={{ width: `${staminaPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Subtle On-Foot Quick Action Hints (NO box, crisp shadow only) */}
          {controlMode === 'on_foot' && (
            <div className="flex items-center gap-3 text-[10.5px] font-mono font-bold text-white/75 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
              <button onClick={togglePhoneModal} className="hover:text-white transition">
                [M] 手機
              </button>
              <button onClick={toggleBackpackModal} className="hover:text-white transition">
                [B] 背包
              </button>
              <button onClick={() => setShowWorldMapModal(true)} className="hover:text-white transition">
                [Tab] 地圖
              </button>
              {telemetry.canEnterVehicle && (
                <button
                  onClick={triggerInteraction}
                  className="text-emerald-300 hover:text-emerald-200 flex items-center gap-0.5 transition"
                >
                  <Hand className="w-3 h-3" /> [F] 上車
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
};
