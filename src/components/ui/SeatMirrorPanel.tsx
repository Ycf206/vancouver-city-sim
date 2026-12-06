import React from 'react';
import { Eye, RotateCcw, Sliders, X } from 'lucide-react';
import { useSimStore } from '../../store/useSimStore';

export const SeatMirrorPanel: React.FC = () => {
  const show = useSimStore((s) => s.showSeatMirrorPanel);
  const toggle = useSimStore((s) => s.toggleSeatMirrorPanel);
  const seat = useSimStore((s) => s.seat);
  const updateSeat = useSimStore((s) => s.updateSeat);
  const resetSeat = useSimStore((s) => s.resetSeat);
  const mirrors = useSimStore((s) => s.mirrors);
  const updateMirrorAngle = useSimStore((s) => s.updateMirrorAngle);
  const toggleMirrorsEnabled = useSimStore((s) => s.toggleMirrorsEnabled);
  const resetMirrors = useSimStore((s) => s.resetMirrors);
  const transmission = useSimStore((s) => s.telemetry.transmission);
  const setTransmission = useSimStore((s) => s.setTransmission);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const setCameraMode = useSimStore((s) => s.setCameraMode);

  if (!show) return null;

  return (
    <div className="fixed right-4 top-[72px] z-40 w-[340px] max-h-[calc(100vh-180px)] overflow-y-auto rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-2xl backdrop-blur-md p-4 text-slate-100">
      <div className="flex items-center justify-between pb-3 border-b border-slate-700/70">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Sliders className="w-4 h-4 text-sky-400" />
          <span>座椅 / 鏡面 / 波箱調校</span>
        </div>
        <button
          onClick={toggle}
          className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Camera & Transmission Quick Selector */}
      <div className="mt-3 space-y-3">
        <div>
          <label className="text-xs font-medium text-slate-400 block mb-1.5">波箱模式 (Transmission)</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setTransmission('auto')}
              className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold border transition ${
                transmission === 'auto'
                  ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                  : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              自動波 (P/R/N/D)
            </button>
            <button
              onClick={() => setTransmission('manual')}
              className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold border transition ${
                transmission === 'manual'
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                  : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              手動波 (1-5 + Shift離合)
            </button>
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-slate-400 block mb-1.5">視角模式 (按 V 切換)</label>
          <div className="grid grid-cols-3 gap-1.5">
            {([
              ['cockpit', '駕駛艙'],
              ['chase', '車尾視角'],
              ['topdown', '俯視泊車'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setCameraMode(id)}
                className={`py-1.5 rounded-lg text-xs font-medium border transition ${
                  cameraMode === id
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Seat Adjustment */}
        <div className="pt-2 border-t border-slate-800">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-sky-300">駕駛座椅調校 (Seat)</span>
            <button
              onClick={resetSeat}
              className="text-[11px] text-slate-400 hover:text-white flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" /> 重設
            </button>
          </div>
          <div className="space-y-2.5">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">座椅高低 (Height)</span>
                <span className="font-mono text-sky-300">
                  {seat.height >= 0 ? '+' : ''}
                  {Math.round(seat.height * 100)} cm
                </span>
              </div>
              <input
                type="range"
                min={-0.14}
                max={0.2}
                step={0.01}
                value={seat.height}
                onChange={(e) => updateSeat({ height: parseFloat(e.target.value) })}
                className="w-full accent-sky-400"
              />
            </div>
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">座椅前後 (Fore / Aft)</span>
                <span className="font-mono text-sky-300">
                  {seat.foreAft >= 0 ? '前 +' : '後 '}
                  {Math.round(seat.foreAft * 100)} cm
                </span>
              </div>
              <input
                type="range"
                min={-0.25}
                max={0.25}
                step={0.01}
                value={seat.foreAft}
                onChange={(e) => updateSeat({ foreAft: parseFloat(e.target.value) })}
                className="w-full accent-sky-400"
              />
            </div>
          </div>
        </div>

        {/* Mirrors Adjustment */}
        <div className="pt-2 border-t border-slate-800">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5" /> 左/中/右後視鏡角度 (Mirrors)
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={toggleMirrorsEnabled}
                className={`text-[11px] px-2 py-0.5 rounded border ${
                  mirrors.enabled
                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                {mirrors.enabled ? '已開啟 (M)' : '已關閉'}
              </button>
              <button
                onClick={resetMirrors}
                className="text-[11px] text-slate-400 hover:text-white flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {([
              ['left', '左側鏡 (Left Mirror)'],
              ['center', '中央倒後鏡 (Rearview)'],
              ['right', '右側鏡 (Right Mirror - 泊車睇路邊)'],
            ] as const).map(([key, label]) => {
              const m = mirrors[key];
              return (
                <div key={key} className="bg-slate-800/60 rounded-xl p-2.5 border border-slate-700/60">
                  <div className="text-[11px] font-medium text-slate-200 mb-1.5">{label}</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400">
                        <span>左右偏角</span>
                        <span className="font-mono text-slate-200">{m.yawDeg}°</span>
                      </div>
                      <input
                        type="range"
                        min={-25}
                        max={25}
                        step={1}
                        value={m.yawDeg}
                        onChange={(e) => updateMirrorAngle(key, parseInt(e.target.value, 10), m.pitchDeg)}
                        className="w-full accent-emerald-400"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400">
                        <span>上下俯仰</span>
                        <span className="font-mono text-slate-200">{m.pitchDeg}°</span>
                      </div>
                      <input
                        type="range"
                        min={-15}
                        max={15}
                        step={1}
                        value={m.pitchDeg}
                        onChange={(e) => updateMirrorAngle(key, m.yawDeg, parseInt(e.target.value, 10))}
                        className="w-full accent-emerald-400"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
