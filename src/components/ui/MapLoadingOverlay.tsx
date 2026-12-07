import React from 'react';
import { Loader2, Map as MapIcon, ShieldCheck } from 'lucide-react';
import { useSimStore } from '../../store/useSimStore';

/**
 * Full-screen Map Data Loading Overlay (Item #1).
 * Displayed on initial City of Vancouver load and whenever loading a new neighborhood dataset.
 */
export const MapLoadingOverlay: React.FC = () => {
  const mapLoading = useSimStore((s) => s.mapLoading);

  if (!mapLoading.active) return null;

  const pct = Math.max(0, Math.min(100, Math.round(mapLoading.progress)));

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/95 backdrop-blur-xl flex items-center justify-center p-6 text-slate-100">
      <div className="w-full max-w-md rounded-3xl bg-[#0d1628] border border-slate-700/90 shadow-2xl p-7 flex flex-col items-center text-center">
        <div className="relative w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center mb-5 shadow-[0_0_30px_rgba(16,185,129,0.2)]">
          <MapIcon className="w-8 h-8 text-emerald-400" />
          <Loader2 className="w-5 h-5 text-sky-400 animate-spin absolute -bottom-1.5 -right-1.5 bg-[#0d1628] rounded-full p-0.5" />
        </div>

        <h1 className="text-lg font-extrabold tracking-wide text-white">
          溫哥華 3D 駕駛練習系統
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          City of Vancouver 1:1 實景路網 · ICBC 路試評分系統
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
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-sky-400 to-fuchsia-400 transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* Verified Municipal Scope Badges */}
        <div className="mt-5 flex flex-wrap justify-center gap-1.5 text-[10px]">
          <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-emerald-300 flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" /> 僅限溫哥華市全境
          </span>
          <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300">
            官方街道 · 單車徑 · Crosswalk
          </span>
          <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-amber-300">
            TomTom 即時車流
          </span>
        </div>
      </div>
    </div>
  );
};
