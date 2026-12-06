import React from 'react';
import { CheckCircle2, Compass, ParkingSquare, RotateCcw, XCircle } from 'lucide-react';
import { PARKING_BAYS } from '../../data/parkingLotData';
import { useSimStore } from '../../store/useSimStore';

export const ParkingHUD: React.FC = () => {
  const mode = useSimStore((s) => s.mode);
  const activeBay = useSimStore((s) => s.activeParkingBay);
  const setActiveParkingBay = useSimStore((s) => s.setActiveParkingBay);
  const ev = useSimStore((s) => s.parkingEval);
  const resetVehicleToSpawn = useSimStore((s) => s.resetVehicleToSpawn);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const setCameraMode = useSimStore((s) => s.setCameraMode);

  if (mode !== 'parking') return null;

  return (
    <div className="fixed left-4 bottom-[140px] z-30 w-[336px] rounded-2xl bg-slate-950/95 border border-slate-700 shadow-2xl backdrop-blur-md p-3.5 text-slate-100">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-sky-300">
          <ParkingSquare className="w-4 h-4" />
          <span>ICBC 泊車練習場 (4 考題)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setCameraMode(cameraMode === 'topdown' ? 'cockpit' : 'topdown')}
            className="text-[11px] px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200"
          >
            {cameraMode === 'topdown' ? '返駕駛艙' : '俯視檢查'}
          </button>
          <button
            onClick={resetVehicleToSpawn}
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
            title="重試此泊車位 (R)"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 4 Parking Bay Station Tabs */}
      <div className="grid grid-cols-4 gap-1 mb-2.5">
        {PARKING_BAYS.map((bay) => {
          const shortLabel =
            bay.type === 'parallel'
              ? '平行'
              : bay.type === 'reverse'
                ? '倒車'
                : bay.type === 'l_shape'
                  ? 'L型'
                  : '斜坡';
          return (
            <button
              key={bay.id}
              onClick={() => setActiveParkingBay(bay.id)}
              className={`py-1.5 rounded-lg text-xs font-semibold border transition ${
                bay.id === activeBay.id
                  ? 'bg-sky-500/25 border-sky-400 text-sky-100'
                  : 'bg-slate-800/80 border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
            >
              {shortLabel}
            </button>
          );
        })}
      </div>

      <div className="text-xs font-semibold text-white">{activeBay.title}</div>
      <div className="text-[11px] text-slate-400 mt-0.5 mb-2.5">{activeBay.subtitle}</div>

      {/* Live 4-Corner Bounding Box Telemetry */}
      {ev && (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1.5 text-center">
            <div className="bg-slate-950/75 rounded-lg p-1.5 border border-slate-800">
              <div className="text-[10px] text-slate-400">車身角度</div>
              <div
                className={`text-sm font-mono font-bold ${
                  ev.headingErrorDeg <= 9 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {ev.headingErrorDeg}°
              </div>
            </div>
            <div className="bg-slate-950/75 rounded-lg p-1.5 border border-slate-800">
              <div className="text-[10px] text-slate-400">距路邊/線</div>
              <div
                className={`text-sm font-mono font-bold ${
                  ev.curbDistanceCm <= 30 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {ev.curbDistanceCm} cm
              </div>
            </div>
            <div className="bg-slate-950/75 rounded-lg p-1.5 border border-slate-800">
              <div className="text-[10px] text-slate-400">入格比例</div>
              <div
                className={`text-sm font-mono font-bold ${
                  ev.cornersInside === 4 ? 'text-emerald-400' : 'text-sky-300'
                }`}
              >
                {ev.coveragePct}%
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] px-1">
            <span className="flex items-center gap-1">
              <Compass className="w-3.5 h-3.5 text-sky-400" />
              四角入框: <b className="font-mono text-white">{ev.cornersInside}/4</b>
            </span>
            <span
              className={`font-semibold ${
                ev.isCrossingLine ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {ev.isCrossingLine ? '⚠️ 壓線中' : '✓ 未壓線'}
            </span>
          </div>

          {activeBay.type === 'hill' && (
            <div
              className={`text-[11px] px-2.5 py-1.5 rounded-lg border ${
                ev.wheelTurnCorrectForHill
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
              }`}
            >
              上斜前輪方向檢查：{ev.wheelTurnCorrectForHill ? '✓ 已向左扭離路邊 (正確)' : '請按住 A 向左扭軚 (Away from Curb)'}
            </div>
          )}

          {/* Status Banner */}
          <div
            className={`rounded-xl p-2 text-[11px] leading-relaxed flex items-start gap-2 border ${
              ev.status === 'passed'
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-100'
                : ev.status === 'failed'
                  ? 'bg-rose-500/20 border-rose-400/60 text-rose-100'
                  : 'bg-slate-800/80 border-slate-700 text-slate-200'
            }`}
          >
            {ev.status === 'passed' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />}
            {ev.status === 'failed' && <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />}
            <span>{ev.feedback}</span>
          </div>
        </div>
      )}

      {/* Step-by-step ICBC parking tips */}
      <details className="mt-2 text-[10.5px] text-slate-400">
        <summary className="cursor-pointer text-slate-300 hover:text-white">查看 ICBC 泊車步驟提示</summary>
        <ul className="mt-1.5 space-y-1 pl-1">
          {activeBay.instructions.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </details>
    </div>
  );
};
