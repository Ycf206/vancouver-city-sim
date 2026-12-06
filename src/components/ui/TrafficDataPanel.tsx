import React, { useState } from 'react';
import { Activity, CloudDownload, Database, Globe, Layers, RefreshCw, X } from 'lucide-react';
import { useSimStore } from '../../store/useSimStore';
import { fetchTomTomLiveFlow, TrafficPresetId } from '../../services/tomtomTraffic';
import {
  fetchLiveVancouverBlock,
  VANCOUVER_OPENDATA_ENDPOINTS,
  VANCOUVER_SYNC_AREAS,
} from '../../services/vancouverOpenData';
import { VANCOUVER_PRESET_MAP } from '../../data/vancouverPreset';

export const TrafficDataPanel: React.FC = () => {
  const show = useSimStore((s) => s.showTrafficDataPanel);
  const toggle = useSimStore((s) => s.toggleTrafficDataPanel);
  const trafficFlow = useSimStore((s) => s.trafficFlow);
  const setTrafficPreset = useSimStore((s) => s.setTrafficPreset);
  const setManualCongestion = useSimStore((s) => s.setManualCongestion);
  const setTrafficFlowState = useSimStore((s) => s.setTrafficFlowState);
  const tomtomApiKey = useSimStore((s) => s.tomtomApiKey);
  const setTomTomApiKey = useSimStore((s) => s.setTomTomApiKey);
  const activeMap = useSimStore((s) => s.activeMap);
  const setVancouverMap = useSimStore((s) => s.setVancouverMap);
  const openDataStatus = useSimStore((s) => s.openDataStatus);
  const openDataLoading = useSimStore((s) => s.openDataLoading);
  const setOpenDataLoading = useSimStore((s) => s.setOpenDataLoading);
  const showSemanticOverlay = useSimStore((s) => s.showSemanticOverlay);
  const toggleSemanticOverlay = useSimStore((s) => s.toggleSemanticOverlay);

  const [selectedAreaId, setSelectedAreaId] = useState(VANCOUVER_SYNC_AREAS[0].id);
  const [tomtomLoading, setTomtomLoading] = useState(false);
  const [tomtomError, setTomtomError] = useState<string | null>(null);

  if (!show) return null;

  const handleTomTomSync = async () => {
    setTomtomError(null);
    setTomtomLoading(true);
    try {
      const flow = await fetchTomTomLiveFlow(tomtomApiKey, activeMap.origin);
      setTrafficFlowState(flow);
    } catch (err) {
      setTomtomError(err instanceof Error ? err.message : 'TomTom 連線失敗');
    } finally {
      setTomtomLoading(false);
    }
  };

  const handleVancouverOpenDataSync = async (forceRefresh = false) => {
    const area = VANCOUVER_SYNC_AREAS.find((a) => a.id === selectedAreaId) || VANCOUVER_SYNC_AREAS[0];
    setOpenDataLoading(true, `正在向 City of Vancouver Open Data 與 OSM Overpass 抓取「${area.label}」...`);
    try {
      const { map, summary } = await fetchLiveVancouverBlock(area, forceRefresh);
      setVancouverMap(map, summary);
    } catch (err) {
      setOpenDataLoading(
        false,
        `同步失敗：${err instanceof Error ? err.message : '無法連線 API'}（已保留現有地圖）`
      );
    }
  };

  const handleRestorePreset = () => {
    setVancouverMap(
      VANCOUVER_PRESET_MAP,
      '已恢復溫哥華 Kitsilano / W Broadway & Macdonald 預置實景考區'
    );
  };

  return (
    <div className="fixed right-4 top-[72px] z-40 w-[370px] max-h-[calc(100vh-175px)] overflow-y-auto rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-2xl backdrop-blur-md p-4 text-slate-100">
      <div className="flex items-center justify-between pb-3 border-b border-slate-700/70">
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

      {/* SECTION 1: TomTom Live Traffic / Congestion Simulator */}
      <div className="mt-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5" /> TomTom 交通擁擠度 → AI 車流生成
          </span>
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-amber-200">
            {trafficFlow.targetVehicleCount} 車 · {trafficFlow.aiMaxSpeedKmh} km/h
          </span>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">{trafficFlow.statusMessage}</p>

        {/* Quick Time-of-Day Vancouver Traffic Presets */}
        <div className="grid grid-cols-4 gap-1.5">
          {([
            ['morning_rush', '早高峰'],
            ['midday', '日間平峰'],
            ['evening_rush', '晚高峰'],
            ['night', '夜間離峰'],
          ] as Array<[Exclude<TrafficPresetId, 'tomtom_live'>, string]>).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTrafficPreset(id)}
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

        {/* Manual Congestion Slider */}
        <div>
          <div className="flex justify-between text-[11px] text-slate-400 mb-1">
            <span>即時擁擠度微調</span>
            <span className="font-mono text-slate-200">
              {Math.round(trafficFlow.congestionRatio * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={trafficFlow.congestionRatio}
            onChange={(e) => setManualCongestion(parseFloat(e.target.value))}
            className="w-full accent-amber-400"
          />
        </div>

        {/* Optional Live TomTom API Key Input */}
        <div className="bg-slate-800/60 rounded-xl p-2.5 border border-slate-700/60 space-y-2">
          <div className="text-[11px] font-medium text-slate-300">
            串接真實 TomTom Traffic Flow API v4（選填，免費版每日 2,500 次）
          </div>
          <div className="flex gap-1.5">
            <input
              type="password"
              placeholder="輸入 TomTom API Key..."
              value={tomtomApiKey}
              onChange={(e) => setTomTomApiKey(e.target.value)}
              className="flex-1 px-2.5 py-1.5 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
            <button
              onClick={handleTomTomSync}
              disabled={tomtomLoading || !tomtomApiKey.trim()}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${tomtomLoading ? 'animate-spin' : ''}`} />
              同步
            </button>
          </div>
          {tomtomError && <div className="text-[11px] text-rose-400">{tomtomError}</div>}
        </div>
      </div>

      {/* SECTION 2: City of Vancouver Open Data + OSM Overpass */}
      <div className="mt-4 pt-3 border-t border-slate-800 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5" /> 溫哥華 OpenData v2.1 + OSM 道路網
          </span>
        </div>

        <div className="text-[11px] text-slate-300 bg-slate-800/60 p-2 rounded-lg border border-slate-700/50">
          {openDataStatus}
        </div>

        <div className="space-y-2">
          <select
            value={selectedAreaId}
            onChange={(e) => setSelectedAreaId(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
          >
            {VANCOUVER_SYNC_AREAS.map((area) => (
              <option key={area.id} value={area.id}>
                {area.label}
              </option>
            ))}
          </select>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => handleVancouverOpenDataSync(false)}
              disabled={openDataLoading}
              className="py-1.5 px-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5"
            >
              <CloudDownload className={`w-3.5 h-3.5 ${openDataLoading ? 'animate-bounce' : ''}`} />
              即時抓取實景街區
            </button>
            <button
              onClick={handleRestorePreset}
              className="py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium"
            >
              還原 Kitsilano 預置
            </button>
          </div>
        </div>

        {/* Road Semantics Debug Overlay Toggle */}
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

        {/* Connected Endpoints Manifest */}
        <details className="text-[10px] text-slate-400 bg-slate-950/60 rounded-lg p-2 border border-slate-800">
          <summary className="cursor-pointer text-slate-300 font-medium">
            已配置 8 組 City of Vancouver Open Data API 端點
          </summary>
          <ul className="mt-1.5 space-y-1 font-mono text-[9.5px] break-all text-slate-400">
            {Object.entries(VANCOUVER_OPENDATA_ENDPOINTS).map(([k, url]) => (
              <li key={k}>
                <span className="text-sky-400">{k}:</span> {url.replace('https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/', '.../')}
              </li>
            ))}
          </ul>
        </details>
      </div>
    </div>
  );
};
