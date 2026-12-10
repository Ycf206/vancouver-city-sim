import React from 'react';
import { Compass, Loader2, ShieldCheck } from 'lucide-react';
import { useGameStore } from '../store/useGameStore';

/**
 * Full-screen Map Data Loading Overlay for Vancouver City Sim.
 */
export const MapLoadingOverlay: React.FC = () => {
  const mapLoading = useGameStore((s) => s.mapLoading);

  if (!mapLoading.active) return null;

  const pct = Math.max(0, Math.min(100, Math.round(mapLoading.progress)));

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/95 backdrop-blur-xl flex items-center justify-center p-6 text-slate-100">
      <div className="w-full max-w-md rounded-3xl bg-[#0d1628] border border-slate-700/90 shadow-2xl p-7 flex flex-col items-center text-center">
        <div className="relative w-16 h-16 rounded-2xl bg-teal-500/15 border border-teal-400/40 flex items-center justify-center mb-5 shadow-[0_0_30px_rgba(20,184,166,0.22)]">
          <Compass className="w-8 h-8 text-teal-400" />
          <Loader2 className="w-5 h-5 text-sky-400 animate-spin absolute -bottom-1.5 -right-1.5 bg-[#0d1628] rounded-full p-0.5" />
        </div>

        <h1 className="text-lg font-extrabold tracking-wide text-white">
          溫哥華城市模擬 (Vancouver City Sim)
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          City of Vancouver 1:1 開放世界 · 駕車巡航 ＆ 下車自由探索
        </p>

        {/* Progress Bar */}
        <div className="w-full mt-6">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="text-sky-300 font-medium truncate max-w-[82%]">
              {mapLoading.stage || '載入地圖資料中...'}
            </span>
            <span className="font-mono font-bold text-white">{pct}%</span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden border border-slate-700">
            <div
              className="h-full rounded-full bg-gradient-to-r from-teal-400 via-sky-400 to-fuchsia-400 transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* Verified Municipal Scope Badges */}
        <div className="mt-5 flex flex-wrap justify-center gap-1.5 text-[10px]">
          <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-teal-300 flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" /> 全溫哥華市 1:1 實景
          </span>
          <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300">
            17,858 道路 · 153k 真實建築
          </span>
          <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-amber-300">
            按 F 隨時下車探索
          </span>
        </div>
      </div>
    </div>
  );
};
