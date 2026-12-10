import React, { useState } from 'react';
import {
  Activity,
  Compass,
  Database,
  Globe,
  Layers,
  Radio,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { liveWorldRefs, useGameStore } from '../store/useGameStore';
import {
  fetchTomTomLiveFlowAuto,
  getInitialTomTomTrafficFlow,
  TrafficPresetId,
} from '../services/tomtomTraffic';
import { VANCOUVER_OPENDATA_ENDPOINTS } from '../services/vancouverOpenData';
import { STATIC_MAP_CATALOG } from '../world/data/mapCatalog';
import { PLANNED_CITY_SYSTEMS } from '../types/worldSystems';
import { metersToLatLng } from '../world/utils/geoProjection';

type PanelTab = 'traffic' | 'datasets' | 'roadmap';

export const TrafficDataPanel: React.FC = () => {
  const show = useGameStore((s) => s.showTrafficDataPanel);
  const toggle = useGameStore((s) => s.toggleTrafficDataPanel);
  const trafficFlow = useGameStore((s) => s.trafficFlow);
  const setTrafficPreset = useGameStore((s) => s.setTrafficPreset);
  const setManualCongestion = useGameStore((s) => s.setManualCongestion);
  const setTrafficFlowState = useGameStore((s) => s.setTrafficFlowState);
  const activeMap = useGameStore((s) => s.activeMap);
  const loadVancouverCityMap = useGameStore((s) => s.loadVancouverCityMap);
  const openDataStatus = useGameStore((s) => s.openDataStatus);
  const showSemanticOverlay = useGameStore((s) => s.showSemanticOverlay);
  const toggleSemanticOverlay = useGameStore((s) => s.toggleSemanticOverlay);

  const [tab, setTab] = useState<PanelTab>('traffic');
  const [tomtomLoading, setTomtomLoading] = useState(false);
  const [tomtomNotice, setTomtomNotice] = useState<string | null>(null);

  if (!show) return null;

  const handleRestoreTomTomLive = async () => {
    setTomtomNotice(null);
    setTomtomLoading(true);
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
    <div className="fixed right-4 top-[68px] z-40 w-[392px] max-h-[calc(100vh-160px)] flex flex-col rounded-2xl bg-[#0b1220] border border-slate-700 shadow-2xl text-slate-100 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-700/80 flex items-center justify-between bg-slate-950/70">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Globe className="w-4 h-4 text-teal-400" />
          <span>城市資料與即時車流中心</span>
        </div>
        <button
          onClick={toggle}
          className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="px-3 pt-2 bg-slate-950/40 border-b border-slate-800 flex items-center gap-1.5 text-xs">
        {([
          ['traffic', '即時車流', Activity],
          ['datasets', '地圖資料清單', Database],
          ['roadmap', '未來城市系統', Sparkles],
        ] as const).map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-2.5 py-1.5 rounded-t-lg font-semibold border-b-2 flex items-center gap-1 transition ${
              tab === id
                ? 'border-teal-400 text-teal-300 bg-slate-900/70'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      <div className="p-4 overflow-y-auto flex-1 space-y-3">
        {tab === 'traffic' && (
          <>
            <div className="space-y-2.5">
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
                    title="重新同步 TomTom 即時路況"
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
                        ? '● 預設即時模式（回退城市模擬）'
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

            <div className="pt-3 border-t border-slate-800 space-y-2">
              <div className="text-[11px] text-slate-300 bg-slate-900 p-2.5 rounded-xl border border-slate-800 space-y-1.5">
                <div>{openDataStatus}</div>
                {rc && (
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-slate-400">
                    <span>街道 {rc.streets.toLocaleString()}</span>
                    <span>· 交通燈 {rc.signals}</span>
                    {rc.stops ? <span>· STOP {rc.stops}</span> : null}
                    {rc.crosswalks ? <span className="text-sky-300">· 斑馬線 {rc.crosswalks}</span> : null}
                    <span className="text-emerald-300">· 單車徑 {rc.bikeways}</span>
                    {rc.schools ? <span className="text-teal-300">· 學校 {rc.schools}</span> : null}
                  </div>
                )}
              </div>

              <button
                onClick={() => loadVancouverCityMap()}
                className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/60 text-emerald-200 text-xs font-semibold"
              >
                重新載入全溫哥華 1:1 靜態地圖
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
                  <Layers className="w-3.5 h-3.5" /> 顯示道路語義線 (Spline & 路口退縮)
                </span>
                <span className="font-mono text-[10px]">{showSemanticOverlay ? 'ON' : 'OFF'}</span>
              </button>
            </div>
          </>
        )}

        {tab === 'datasets' && (
          <div className="space-y-2.5">
            <div className="text-[11px] text-slate-300">
              共整理 <span className="font-bold text-teal-300">{STATIC_MAP_CATALOG.length}</span>{' '}
              組靜態地圖與原始地理資料（對應{' '}
              <code className="text-sky-300">/maps/manifest.json</code>）：
            </div>
            <div className="space-y-2">
              {STATIC_MAP_CATALOG.map((item) => (
                <div
                  key={item.id}
                  className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">{item.nameZh}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 shrink-0">
                      {item.sizeLabel}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-teal-300 break-all">{item.path}</div>
                  <div className="text-[10.5px] text-slate-400 leading-snug">{item.recordSummary}</div>
                </div>
              ))}
            </div>

            <details className="text-[10px] text-slate-400 bg-slate-950/70 rounded-lg p-2 border border-slate-800">
              <summary className="cursor-pointer text-slate-300 font-medium">
                動態串接 API 來源 ({Object.keys(VANCOUVER_OPENDATA_ENDPOINTS).length} 組)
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
        )}

        {tab === 'roadmap' && (
          <div className="space-y-2.5">
            <div className="text-[11px] text-slate-300 flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <span>已預留模組化擴充藍圖（概念階段，未來將一步步實作）：</span>
            </div>
            {PLANNED_CITY_SYSTEMS.map((sys) => (
              <div
                key={sys.category}
                className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">{sys.titleZh}</span>
                  <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-amber-300 font-semibold">
                    規劃中
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">{sys.summaryZh}</p>
                <div className="text-[10px] text-sky-300">
                  代表地點：{sys.exampleLocations.join(' · ')}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
