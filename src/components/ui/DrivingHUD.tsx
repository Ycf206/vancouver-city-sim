import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  ClipboardCheck,
  Eye,
  Globe,
  HelpCircle,
  Map as MapIcon,
  ParkingSquare,
  RotateCcw,
  ShieldAlert,
  Sliders,
  TestTube2,
  X,
} from 'lucide-react';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { AutoGear, ManualGear } from '../../types/vehicle';
import { metersToLatLng } from '../../utils/geoProjection';

const AUTO_GEARS: AutoGear[] = ['P', 'R', 'N', 'D'];
const MANUAL_GEARS: ManualGear[] = ['R', 'N', '1', '2', '3', '4', '5'];

export const DrivingHUD: React.FC = () => {
  const mode = useSimStore((s) => s.mode);
  const setMode = useSimStore((s) => s.setMode);
  const activeMap = useSimStore((s) => s.activeMap);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const setCameraMode = useSimStore((s) => s.setCameraMode);
  const mirrors = useSimStore((s) => s.mirrors);
  const telemetry = useSimStore((s) => s.telemetry);
  const icbc = useSimStore((s) => s.icbc);
  const clearLatestToast = useSimStore((s) => s.clearLatestToast);
  const setShowICBCReport = useSimStore((s) => s.setShowICBCReport);
  const toggleSeatMirrorPanel = useSimStore((s) => s.toggleSeatMirrorPanel);
  const toggleTrafficDataPanel = useSimStore((s) => s.toggleTrafficDataPanel);
  const showSeatMirrorPanel = useSimStore((s) => s.showSeatMirrorPanel);
  const showTrafficDataPanel = useSimStore((s) => s.showTrafficDataPanel);
  const showControlsHelp = useSimStore((s) => s.showControlsHelp);
  const toggleControlsHelp = useSimStore((s) => s.toggleControlsHelp);
  const setGear = useSimStore((s) => s.setGear);
  const setTurnSignal = useSimStore((s) => s.setTurnSignal);
  const toggleHandbrake = useSimStore((s) => s.toggleHandbrake);
  const restartEngine = useSimStore((s) => s.restartEngine);
  const resetVehicleToSpawn = useSimStore((s) => s.resetVehicleToSpawn);

  const [viewportW, setViewportW] = useState(
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );

  useEffect(() => {
    const onResize = () => setViewportW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Auto-dismiss live ICBC violation toast after 5.2s
  useEffect(() => {
    if (!icbc.latestToast) return;
    const timer = window.setTimeout(() => clearLatestToast(), 5200);
    return () => window.clearTimeout(timer);
  }, [icbc.latestToast, clearLatestToast]);

  // Compute exact mirror frame positions matching PlayerVehicle.tsx WebGL PIP overlay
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

  return (
    <>
      {/* TOP BAR */}
      <header className="fixed top-0 left-0 right-0 z-30 h-[56px] px-3.5 bg-slate-950/95 backdrop-blur-md border-b border-slate-800 flex items-center justify-between gap-2">
        {/* Left: Title & Mode Switcher */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="hidden lg:flex items-center gap-2 pr-2 border-r border-slate-800">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            <span className="font-bold text-xs tracking-wide text-white whitespace-nowrap">
              溫哥華 3D 駕駛練習
            </span>
          </div>

          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setMode('vancouver')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                mode === 'vancouver'
                  ? 'bg-emerald-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>溫哥華實景</span>
            </button>
            <button
              onClick={() => setMode('tester')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                mode === 'tester'
                  ? 'bg-cyan-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <TestTube2 className="w-3.5 h-3.5" />
              <span>JSON 道路測試</span>
            </button>
            <button
              onClick={() => setMode('parking')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                mode === 'parking'
                  ? 'bg-sky-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <ParkingSquare className="w-3.5 h-3.5" />
              <span>泊車練習場</span>
            </button>
          </div>
        </div>

        {/* Center: Live ICBC Score Badge */}
        <button
          onClick={() => setShowICBCReport(true)}
          className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-2 transition hover:brightness-110 ${
            icbc.passed
              ? 'bg-emerald-950/80 border-emerald-500/50 text-emerald-200'
              : 'bg-rose-950/90 border-rose-500/70 text-rose-200 animate-pulse'
          }`}
          title="點擊檢視完整 ICBC 評分表"
        >
          <ClipboardCheck className="w-4 h-4" />
          <span>ICBC 扣分:</span>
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

        {/* Right: Quick Tools */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={toggleSeatMirrorPanel}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition ${
              showSeatMirrorPanel
                ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                : 'bg-slate-900 border-slate-700/80 text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">座椅/鏡面</span>
          </button>

          <button
            onClick={toggleTrafficDataPanel}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition ${
              showTrafficDataPanel
                ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                : 'bg-slate-900 border-slate-700/80 text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">車流/OpenData</span>
          </button>

          <button
            onClick={() => {
              const order: Array<'cockpit' | 'chase' | 'topdown'> = ['cockpit', 'chase', 'topdown'];
              setCameraMode(order[(order.indexOf(cameraMode) + 1) % order.length]);
            }}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 border border-slate-700/80 text-slate-200 hover:bg-slate-800 flex items-center gap-1"
            title="切換視角 (V)"
          >
            <Camera className="w-3.5 h-3.5" />
            <span className="hidden md:inline">
              {cameraMode === 'cockpit' ? '駕駛艙' : cameraMode === 'chase' ? '車尾' : '俯視'}
            </span>
          </button>

          <button
            onClick={resetVehicleToSpawn}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-700/80 text-slate-300 hover:text-white hover:bg-slate-800"
            title="重設車輛位置 (R)"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            onClick={toggleControlsHelp}
            className={`p-1.5 rounded-lg border transition ${
              showControlsHelp
                ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                : 'bg-slate-900 border-slate-700/80 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="按鍵操作指南"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* LIVE MIRROR GLASS FRAMES (Aligned precisely over WebGL PIP Mirror Quads) */}
      {showMirrorFrames && (
        <div className="pointer-events-none fixed inset-0 z-20">
          {/* Left Side Mirror Frame */}
          <div
            className="mirror-frame fixed rounded-xl border-2 border-slate-800/90 overflow-hidden"
            style={{ left: 16, top: 68, width: sideW, height: sideH }}
          >
            <div className="absolute bottom-1 left-1.5 px-1.5 py-0.5 rounded bg-slate-950/70 text-[10px] font-semibold text-slate-200">
              左側鏡 (L)
            </div>
          </div>

          {/* Center Rearview Mirror Frame */}
          <div
            className="mirror-frame fixed rounded-xl border-2 border-slate-800/90 overflow-hidden"
            style={{ left: (viewportW - centerW) / 2, top: 68, width: centerW, height: centerH }}
          >
            <div className="absolute bottom-1 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-slate-950/70 text-[10px] font-semibold text-slate-200 whitespace-nowrap">
              中央倒後鏡 (REARVIEW)
            </div>
          </div>

          {/* Right Side Mirror Frame */}
          <div
            className="mirror-frame fixed rounded-xl border-2 border-slate-800/90 overflow-hidden"
            style={{ right: 16, top: 68, width: sideW, height: sideH }}
          >
            <div className="absolute bottom-1 right-1.5 px-1.5 py-0.5 rounded bg-slate-950/70 text-[10px] font-semibold text-slate-200">
              右側鏡 (R)
            </div>
          </div>
        </div>
      )}

      {/* LIVE ICBC VIOLATION / WARNING TOAST */}
      {icbc.latestToast && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-40 max-w-md w-[90vw] animate-bounce-once"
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

      {/* LIVE CONTINUOUS WARNING PILLS (Double Yellow / Bike Lane / Wrong Way) */}
      {mode !== 'parking' &&
        (telemetry.isCrossingDoubleYellow || telemetry.isWrongWay || telemetry.isOnBikeLane) && (
          <div className="fixed left-1/2 -translate-x-1/2 bottom-[134px] z-30 flex items-center gap-2">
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

      {/* LIVE SVG RADAR MINI-MAP (Bottom-Left in Vancouver & Tester Modes) */}
      {mode !== 'parking' && (
        <div className="fixed left-4 bottom-[138px] z-25 hidden sm:block rounded-2xl bg-slate-950/95 border border-slate-700 p-2 shadow-xl backdrop-blur-md">
          <div className="flex items-center justify-between text-[10px] text-slate-400 px-1 mb-1">
            <span className="font-semibold text-emerald-300 truncate max-w-[125px]">
              {telemetry.currentRoadName}
            </span>
            <span className="font-mono">
              {gps.lat.toFixed(4)}, {gps.lng.toFixed(4)}
            </span>
          </div>
          <svg width="176" height="140" viewBox="-115 -100 230 270" className="rounded-lg bg-slate-900">
            {/* Roads */}
            {activeMap.roads.map((r) => (
              <polyline
                key={r.id}
                fill="none"
                stroke={
                  r.cycleway !== 'none'
                    ? '#22c55e'
                    : r.highway === 'secondary'
                      ? '#94a3b8'
                      : '#64748b'
                }
                strokeWidth={r.lanes >= 4 ? 7 : 4.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={r.points.map((p) => `${p.x},${p.z}`).join(' ')}
              />
            ))}
            {/* Intersection Signal Dots */}
            {activeMap.intersections.map((inter) => {
              const sig = liveWorldRefs.signals.get(inter.id);
              const dotColor =
                inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop'
                  ? '#ef4444'
                  : sig?.ewAspect === 'green' || sig?.ewAspect === 'flashing_green'
                    ? '#22c55e'
                    : sig?.ewAspect === 'amber'
                      ? '#f59e0b'
                      : '#f43f5e';
              return <circle key={inter.id} cx={inter.x} cy={inter.z} r={5} fill={dotColor} />;
            })}
            {/* AI Traffic dots */}
            {liveWorldRefs.aiCars.map((ai) => (
              <circle key={ai.id} cx={ai.x} cy={ai.z} r={3.2} fill="#facc15" />
            ))}
            {/* Player Arrow */}
            <g
              transform={`translate(${telemetry.x}, ${telemetry.z}) rotate(${
                (-telemetry.rotationY * 180) / Math.PI
              })`}
            >
              <polygon points="0,-9 6,7 0,3 -6,7" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.5" />
            </g>
          </svg>
        </div>
      )}

      {/* CONTROLS HELP MODAL */}
      {showControlsHelp && (
        <div className="fixed left-4 top-[72px] z-40 w-[330px] rounded-2xl bg-slate-900/95 border border-slate-700 shadow-2xl backdrop-blur-md p-4 text-xs text-slate-200">
          <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-slate-800">
            <span className="font-bold text-sky-300">鍵盤與滑鼠操作說明</span>
            <button onClick={toggleControlsHelp} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-y-1.5 gap-x-2 text-[11px]">
            <span className="text-slate-400">油門 / 煞車</span>
            <span className="font-mono text-white">W / S 或 ↑ / ↓</span>
            <span className="text-slate-400">左右轉向</span>
            <span className="font-mono text-white">A / D 或 ← / →</span>
            <span className="text-slate-400">滑鼠自由望四周</span>
            <span className="font-mono text-white">按住滑鼠拖曳 (鬆開回正)</span>
            <span className="text-slate-400">左右盲點 / 望車尾</span>
            <span className="font-mono text-emerald-300">按住 Q / E / X</span>
            <span className="text-slate-400">左 / 右指揮燈 / 死火燈</span>
            <span className="font-mono text-amber-300">Z / C / H</span>
            <span className="text-slate-400">自動波轉波 (P/R/N/D)</span>
            <span className="font-mono text-white">1 / 2 / 3 / 4 或 F / G</span>
            <span className="text-slate-400">手波離合 / 著車</span>
            <span className="font-mono text-white">Shift 離合 · K 重新著車</span>
            <span className="text-slate-400">手掣 (Handbrake)</span>
            <span className="font-mono text-white">Space</span>
            <span className="text-slate-400">切換視角 / 後視鏡</span>
            <span className="font-mono text-white">V (視角) · M (開關鏡)</span>
            <span className="text-slate-400">重設回起點</span>
            <span className="font-mono text-white">R</span>
          </div>
        </div>
      )}

      {/* BOTTOM INTERACTIVE DASHBOARD */}
      <footer className="fixed bottom-3 left-1/2 -translate-x-1/2 z-30 w-[min(96vw,900px)] rounded-2xl bg-slate-950/95 border border-slate-700 shadow-2xl backdrop-blur-md px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Turn Signals & Shoulder Check Observation Indicators */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTurnSignal('left')}
              className={`p-2 rounded-xl border transition ${
                telemetry.turnSignal === 'left' || telemetry.turnSignal === 'hazard'
                  ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 animate-pulse'
                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
              }`}
              title="左指揮燈 (Z)"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => setTurnSignal('right')}
              className={`p-2 rounded-xl border transition ${
                telemetry.turnSignal === 'right' || telemetry.turnSignal === 'hazard'
                  ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 animate-pulse'
                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
              }`}
              title="右指揮燈 (C)"
            >
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="hidden md:flex flex-col gap-1 pl-2 border-l border-slate-800">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Eye className="w-3 h-3 text-sky-400" /> 盲點觀察 (Shoulder Check):
              </div>
              <div className="flex items-center gap-1">
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                    leftCheckFresh
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900 border-slate-800 text-slate-500'
                  }`}
                >
                  左 Q {leftCheckFresh ? '✓' : ''}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                    rightCheckFresh
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900 border-slate-800 text-slate-500'
                  }`}
                >
                  右 E {rightCheckFresh ? '✓' : ''}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                    rearCheckFresh
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900 border-slate-800 text-slate-500'
                  }`}
                >
                  尾 X {rearCheckFresh ? '✓' : ''}
                </span>
              </div>
            </div>
          </div>

          {/* Center: Speedometer, BC Speed Limit Sign, RPM Bar */}
          <div className="flex items-center gap-3.5">
            {/* BC Speed Limit Sign */}
            <div className="w-11 h-12 rounded-md bg-white text-slate-950 border-2 border-slate-900 flex flex-col items-center justify-center leading-none shadow">
              <span className="text-[7px] font-extrabold tracking-tight">MAX</span>
              <span className="text-lg font-black font-mono">{telemetry.currentSpeedLimitKmh}</span>
            </div>

            {/* Digital Speed + RPM */}
            <div className="min-w-[116px]">
              <div className="flex items-baseline gap-1.5">
                <span
                  className={`text-3xl font-black font-mono leading-none ${
                    speeding ? 'text-rose-400' : 'text-white'
                  }`}
                >
                  {telemetry.speedKmh}
                </span>
                <span className="text-[11px] font-semibold text-slate-400">km/h</span>
              </div>
              <div className="mt-1.5 w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-75 ${
                    telemetry.rpm > 5200 ? 'bg-rose-500' : 'bg-sky-400'
                  }`}
                  style={{ width: `${Math.min(100, (telemetry.rpm / 6500) * 100)}%` }}
                />
              </div>
              <div className="flex justify-between text-[9px] font-mono text-slate-400 mt-0.5">
                <span>{telemetry.rpm} RPM</span>
                <span>{telemetry.transmission === 'auto' ? 'AUTO' : 'MANUAL'}</span>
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
                  onClick={() => setGear(g)}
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
              onClick={toggleHandbrake}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                telemetry.handbrake
                  ? 'bg-rose-600 border-rose-400 text-white shadow'
                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
              }`}
              title="手掣 (Space)"
            >
              (P) 手掣
            </button>
          </div>
        </div>
      </footer>
    </>
  );
};
