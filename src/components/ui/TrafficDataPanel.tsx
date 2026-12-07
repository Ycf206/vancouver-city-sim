import React, { useState } from 'react';
import { Activity, Database, Globe, Layers, Radio, RefreshCw, X } from 'lucide-react';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import {
  fetchTomTomLiveFlowAuto,
  getInitialTomTomTrafficFlow,
  TrafficPresetId,
} from '../../services/tomtomTraffic';
import { VANCOUVER_OPENDATA_ENDPOINTS } from '../../services/vancouverOpenData';
import { metersToLatLng } from '../../utils/geoProjection';

export const TrafficDataPanel: React.FC = () => {
  const show = useSimStore((s) => s.showTrafficDataPanel);
  const toggle = useSimStore((s) => s.toggleTrafficDataPanel);
  const trafficFlow = useSimStore((s) => s.trafficFlow);
  const setTrafficPreset = useSimStore((s) => s.setTrafficPreset);
  const setManualCongestion = useSimStore((s) => s.setManualCongestion);
  const setTrafficFlowState = useSimStore((s) => s.setTrafficFlowState);
  const activeMap = useSimStore((s) => s.activeMap);
  const loadPointGreyDefaultMap = useSimStore((s) => s.loadPointGreyDefaultMap);
  const openDataStatus = useSimStore((s) => s.openDataStatus);
  const showSemanticOverlay = useSimStore((s) => s.showSemanticOverlay);
  const toggleSemanticOverlay = useSimStore((s) => s.toggleSemanticOverlay);

  const [tomtomLoading, setTomtomLoading] = useState(false);
  const [tomtomNotice, setTomtomNotice] = useState<string | null>(null);

  if (!show) return null;

  const handleRestoreTomTomLive = async () => {
    setTomtomNotice(null);
    setTomtomLoading(true);
    // Immediately switch presetId back to default 'tomtom_live' so auto-sync resumes as you drive!
    setTrafficFlowState(getInitialTomTomTrafficFlow());
    try {
      const gps = metersToLatLng(
        { x: liveWorldRefs.playerPos.x, z: liveWorldRefs.playerPos.z },
        activeMap.origin
      );
      const flow = await fetchTomTomLiveFlowAuto(gps);
      setTrafficFlowState(flow);
      setTomtomNotice('✓ 已切換並同步目前所在溫哥華街區之 TomTom 即時車流');
    } catch (err) {
      setTomtomNotice(err instanceof Error ? err.message : 'TomTom 連線失敗');
    } finally {
      setTomtomLoading(false);
    }
  };

  const rc = activeMap.sourceMeta?.recordCounts;
  const isTomTomMode = trafficFlow.presetId === 'tomtom_live';

  return (
    <div className="fixed right-4 top-[68px] z-40 w-[374px] max-h-[calc(100vh-170px)] overflow-y-auto rounded-2xl bg-[#0b1220] border border-slate-700 shadow-2xl p-4 text-slate-100">
      <div className="flex items-center justify-between pb-3 border-b border-slate-700/80">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Globe className="w-4 h-4 text-emerald-400" />
          <span>TomTom 即時車流 & 溫哥華 OpenData</span>
        </div>
        <button
          onClick={toggle}
          className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* SECTION 1: Default Live TomTom Traffic Flow (Strictly City of Vancouver ONLY!) */}
      <div className="mt-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5" /> TomTom 溫哥華市即時車流
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-amber-200">
              {trafficFlow.targetVehicleCount} 車 · {trafficFlow.aiMaxSpeedKmh} km/h
            </span>
            <button
              onClick={handleRestoreTomTomLive}
              disabled={tomtomLoading}
              className="p-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 transition"
              title="重新同步目前位置 TomTom 溫哥華市即時路況"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${tomtomLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-[11px] space-y-1">
          <div className="flex items-center justify-between">
            <span
              className={`font-semibold ${
                trafficFlow.source === 'tomtom_live'
                  ? 'text-emerald-400'
                  : isTomTomMode
                    ? 'text-amber-300'
                    : 'text-sky-300'
              }`}
            >
              {trafficFlow.source === 'tomtom_live'
                ? '● TomTom 即時串流中'
                : isTomTomMode
                  ? '● 預設即時模式（回退真實模擬）'
                  : '● 手動時段模擬模式'}
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-500/40 text-emerald-300">
              僅限溫哥華市
            </span>
          </div>
          <p className="text-slate-300 leading-snug">{trafficFlow.statusMessage}</p>
          {tomtomNotice && (
            <div className="text-[10px] text-sky-300 pt-0.5 leading-snug">{tomtomNotice}</div>
          )}
        </div>

        {/* One-Click Restore to Default Live TomTom Traffic Flow (Item #1!) */}
        <button
          onClick={handleRestoreTomTomLive}
          disabled={tomtomLoading}
          className={`w-full py-1.5 px-3 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 transition ${
            isTomTomMode
              ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
              : 'bg-slate-800 hover:bg-emerald-500/20 border-slate-600 hover:border-emerald-400 text-slate-100'
          }`}
        >
          <Radio className={`w-3.5 h-3.5 ${isTomTomMode ? 'text-emerald-400' : 'text-slate-300'}`} />
          <span>{isTomTomMode ? '目前：TomTom 即時路況（預設）' : '切回預設：TomTom 即時路況'}</span>
        </button>

        {/* Optional Time-of-Day Simulation Override Presets */}
        <div className="grid grid-cols-4 gap-1.5">
          {([
            ['morning_rush', '早高峰'],
            ['midday', '日間平峰'],
            ['evening_rush', '晚高峰'],
            ['night', '夜間離峰'],
          ] as Array<[Exclude<TrafficPresetId, 'tomtom_live'>, string]>).map(([id, label]) => (
            <button
              key={id}
              onClick={() => {
                setTomtomNotice(null);
                setTrafficPreset(id);
              }}
              className={`py-1.5 rounded-lg text-[11px] font-medium border transition ${
                trafficFlow.presetId === id
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                  : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div>
          <div className="flex justify-between text-[11px] text-slate-400 mb-1">
            <span>即時車流密度微調</span>
            <span className="font-mono text-slate-200">
              {Math.round(trafficFlow.congestionRatio * 100)}% ({trafficFlow.targetVehicleCount} 車)
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={trafficFlow.congestionRatio}
            onChange={(e) => {
              setTomtomNotice(null);
              setManualCongestion(parseFloat(e.target.value));
            }}
            className="w-full accent-amber-400"
          />
        </div>
      </div>

      {/* SECTION 2: City of Vancouver Municipal OpenData Coverage (Compact Mode Removed!) */}
      <div className="mt-4 pt-3 border-t border-slate-800 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5" /> 溫哥華市全境 OpenData 資料
          </span>
          <span className="text-[10px] text-slate-400">不含 North Van / Richmond / Burnaby</span>
        </div>

        <div className="text-[11px] text-slate-300 bg-slate-900 p-2.5 rounded-xl border border-slate-800 space-y-1.5">
          <div>{openDataStatus}</div>
          {rc && (
            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-slate-400">
              <span>街道 {rc.streets.toLocaleString()}</span>
              <span>· 交通燈 {rc.signals}</span>
              {rc.stops ? <span>· STOP {rc.stops}</span> : null}
              {rc.crosswalks ? <span className="text-sky-300">· 斑馬線 {rc.crosswalks}</span> : null}
              <span className="text-emerald-300">· 真實單車徑 {rc.bikeways}</span>
              {rc.sidewalks ? <span>· 人行道評級 {rc.sidewalks.toLocaleString()}</span> : null}
              {rc.turnRestrictions ? (
                <span className="text-amber-300">· 轉彎限制 {rc.turnRestrictions}</span>
              ) : null}
            </div>
          )}
        </div>

        <button
          onClick={() => loadPointGreyDefaultMap()}
          className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/60 text-emerald-200 text-xs font-semibold"
        >
          重新載入全溫哥華市 1:1 實景地圖
        </button>

        <button
          onClick={toggleSemanticOverlay}
          className={`w-full py-1.5 px-3 rounded-lg text-xs font-medium border flex items-center justify-between transition ${
            showSemanticOverlay
              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
              : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:bg-slate-800'
          }`}
        >
          <span className="flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5" /> 顯示道路語義線 (Spline & 路口退縮區)
          </span>
          <span className="font-mono text-[10px]">{showSemanticOverlay ? 'ON' : 'OFF'}</span>
        </button>

        <details className="text-[10px] text-slate-400 bg-slate-950/70 rounded-lg p-2 border border-slate-800">
          <summary className="cursor-pointer text-slate-300 font-medium">
            已整合 {Object.keys(VANCOUVER_OPENDATA_ENDPOINTS).length} 組官方 API + OSM 真實線道數 + Crosswalk / TurnRestriction / BuildingFootprint
          </summary>
          <ul className="mt-1.5 space-y-1 font-mono text-[9.5px] break-all text-slate-400">
            {Object.entries(VANCOUVER_OPENDATA_ENDPOINTS).map(([k, url]) => (
              <li key={k}>
                <span className="text-sky-400">{k}:</span>{' '}
                {url.replace('https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/', '.../')}
              </li>
            ))}
          </ul>
        </details>
      </div>
    </div>
  );
};
