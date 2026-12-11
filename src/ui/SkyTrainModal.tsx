import React, { useEffect, useState } from 'react';
import { Clock, MapPin, Radio, TrainFront, X } from 'lucide-react';
import { useGameStore } from '../store/useGameStore';
import {
  getProjectedSkyTrainNetwork,
  SKYTRAIN_LINES,
  SKYTRAIN_LINE_ROUTES,
  SkyTrainLineId,
} from '../world/data/vancouverSkytrain';
import { computeNextArrivalCountdown } from '../services/translinkSkytrain';

/**
 * SkyTrain Elevated Platform Boarding Modal.
 * Opened via [F] on any Vancouver SkyTrain platform to view live TransLink frequency countdowns
 * and ride to any other station strictly within the City of Vancouver!
 */
export const SkyTrainModal: React.FC = () => {
  const stationId = useGameStore((s) => s.activeSkyTrainStationId);
  const setStationId = useGameStore((s) => s.setActiveSkyTrainStationId);
  const activeMap = useGameStore((s) => s.activeMap);
  const schedule = useGameStore((s) => s.skytrainSchedule);
  const rideSkyTrainToStation = useGameStore((s) => s.rideSkyTrainToStation);

  const [selectedLine, setSelectedLine] = useState<SkyTrainLineId>('expo');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const net = getProjectedSkyTrainNetwork(activeMap.origin);
  const currentStation = stationId ? net.stationById.get(stationId) : null;

  useEffect(() => {
    if (currentStation) {
      setSelectedLine(currentStation.lines[0]);
    }
  }, [currentStation]);

  useEffect(() => {
    if (!stationId) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [stationId]);

  if (!stationId || !currentStation) return null;

  const lineMeta = SKYTRAIN_LINES[selectedLine];
  const lineFreq = schedule.lines[selectedLine];
  const lineStationIds = SKYTRAIN_LINE_ROUTES[selectedLine];
  const curIdx = Math.max(0, lineStationIds.indexOf(currentStation.id));
  const countdown = computeNextArrivalCountdown(
    selectedLine,
    curIdx,
    lineStationIds.length,
    lineFreq.headwayMin,
    nowMs
  );

  return (
    <div
      onClick={() => setStationId(null)}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl bg-[#090e18]/96 border border-white/15 shadow-[0_28px_80px_rgba(0,0,0,0.92)] overflow-hidden text-white flex flex-col max-h-[84vh]"
      >
        {/* Header with Line Accent Strip */}
        <div
          className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between"
          style={{ borderTop: `4px solid ${lineMeta.color}` }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-full border-2 border-white flex items-center justify-center font-black text-base shadow"
              style={{ backgroundColor: lineMeta.color }}
            >
              T
            </div>
            <div>
              <h2 className="text-sm font-black tracking-wide">{currentStation.nameZh}</h2>
              <p className="text-[11px] text-zinc-400">
                {currentStation.nameEn} · 溫哥華市天車月台（僅限溫哥華市內站點）
              </p>
            </div>
          </div>
          <button
            onClick={() => setStationId(null)}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interchange Line Switcher (e.g. Waterfront: Expo / Canada, Commercial-Broadway: Expo / Millennium) */}
        {currentStation.lines.length > 1 && (
          <div className="px-5 py-2 bg-black/45 border-b border-white/10 flex items-center gap-2 text-xs">
            <span className="text-zinc-400 text-[11px]">轉乘路線：</span>
            {currentStation.lines.map((lid) => {
              const m = SKYTRAIN_LINES[lid];
              const active = selectedLine === lid;
              return (
                <button
                  key={lid}
                  onClick={() => setSelectedLine(lid)}
                  className={`px-3 py-1 rounded font-bold border transition ${
                    active ? 'text-white border-white' : 'bg-white/5 border-white/15 text-zinc-300 hover:bg-white/10'
                  }`}
                  style={active ? { backgroundColor: m.color } : undefined}
                >
                  {m.nameZh}
                </button>
              );
            })}
          </div>
        )}

        {/* Live TransLink API Frequency & Next Arrival Banner */}
        <div className="px-5 py-3 bg-black/40 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-bold">
              <Radio
                className={`w-3.5 h-3.5 ${
                  schedule.source === 'translink_api_live' ? 'text-emerald-400' : 'text-sky-400'
                }`}
              />
              <span>{lineMeta.nameZh}</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-zinc-200">
                {lineMeta.terminusA} ↔ {lineMeta.terminusB}
              </span>
            </div>
            <div className="text-[10.5px] text-zinc-400">{schedule.messageZh}</div>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-[10px] text-zinc-400">班次頻率</div>
              <div className="text-xs font-mono font-bold text-amber-300">
                每 {lineFreq.headwayMin} 分鐘一班
              </div>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/15 text-center">
              <div className="text-[9.5px] text-zinc-400 flex items-center justify-center gap-1">
                <Clock className="w-2.5 h-2.5" /> 下班車進站
              </div>
              <div className="font-mono text-sm font-black text-emerald-400">
                {countdown.nextMinutes > 0
                  ? `${countdown.nextMinutes}分${String(countdown.nextSeconds).padStart(2, '0')}秒`
                  : `${countdown.nextSeconds}秒`}
              </div>
            </div>
          </div>
        </div>

        {/* Select Destination Station (City of Vancouver Only!) */}
        <div className="p-4 overflow-y-auto flex-1 space-y-1.5">
          <div className="text-[11px] font-bold text-zinc-400 px-1 mb-1">
            選擇目的地車站（點擊立即乘車）
          </div>
          {lineStationIds.map((sid) => {
            const st = net.stationById.get(sid);
            if (!st) return null;
            const isCurrent = st.id === currentStation.id;
            const distM = Math.hypot(st.x - currentStation.x, st.z - currentStation.z);
            const estMin = Math.max(2, Math.round(distM / 420));

            return (
              <div
                key={st.id}
                className={`px-3.5 py-2.5 rounded-lg border flex items-center justify-between gap-3 transition ${
                  isCurrent
                    ? 'bg-white/12 border-white/40'
                    : 'bg-white/[0.03] border-white/10 hover:bg-white/10 hover:border-white/30'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="w-3.5 h-3.5 rounded-full border-2 border-white shrink-0"
                    style={{ backgroundColor: lineMeta.color }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white flex items-center gap-1.5 truncate">
                      <span>{st.nameZh}</span>
                      {st.isVancouverTerminus && (
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300 font-bold shrink-0">
                          溫哥華終點站
                        </span>
                      )}
                      {st.lines.length > 1 && (
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 font-bold shrink-0">
                          轉乘站
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-zinc-400 truncate">{st.nameEn}</div>
                  </div>
                </div>

                {isCurrent ? (
                  <span className="text-[10.5px] font-bold text-emerald-400 flex items-center gap-1 shrink-0">
                    <MapPin className="w-3.5 h-3.5" /> 目前位置
                  </span>
                ) : (
                  <button
                    onClick={() => rideSkyTrainToStation(st.id, selectedLine)}
                    className="px-3 py-1.5 rounded font-black text-xs text-white flex items-center gap-1.5 shrink-0 shadow transition hover:brightness-110"
                    style={{ backgroundColor: lineMeta.color }}
                  >
                    <TrainFront className="w-3.5 h-3.5" />
                    <span>出發 ({estMin}分)</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
