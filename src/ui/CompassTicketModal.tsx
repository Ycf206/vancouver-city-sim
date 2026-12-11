import React from 'react';
import { CreditCard, PlusCircle, TrainFront, Wallet, X } from 'lucide-react';
import { SKYTRAIN_SINGLE_FARE_CAD, useGameStore } from '../store/useGameStore';
import { getProjectedSkyTrainNetwork } from '../world/data/vancouverSkytrain';

const TOPUP_AMOUNTS = [5, 10, 20, 50];

/**
 * TransLink Compass Vending Machine (售票機 / CVM) Modal.
 * Opened via [F] at any Vancouver SkyTrain station concourse to inspect Compass Card balance & top up with CAD cash!
 */
export const CompassTicketModal: React.FC = () => {
  const stationId = useGameStore((s) => s.activeTicketStationId);
  const setStationId = useGameStore((s) => s.setActiveTicketStationId);
  const activeMap = useGameStore((s) => s.activeMap);
  const compassBalance = useGameStore((s) => s.compassBalance);
  const compassHistory = useGameStore((s) => s.compassHistory);
  const money = useGameStore((s) => s.vitals.money);
  const topUpCompassCard = useGameStore((s) => s.topUpCompassCard);

  if (!stationId) return null;

  const net = getProjectedSkyTrainNetwork(activeMap.origin);
  const station = net.stationById.get(stationId);

  return (
    <div
      onClick={() => setStationId(null)}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl bg-[#071324]/95 border border-sky-400/40 shadow-[0_28px_80px_rgba(0,0,0,0.92)] overflow-hidden text-white"
      >
        {/* TransLink Blue Machine Header */}
        <div className="px-5 py-3.5 bg-[#005DAA] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <CreditCard className="w-5 h-5 text-sky-200" />
            <div>
              <h2 className="text-sm font-black tracking-wide">TransLink Compass 售票機</h2>
              <p className="text-[10.5px] text-sky-100/85">
                {station ? `${station.nameZh} · 查閱餘額與現金增值` : 'Compass Card 增值終端'}
              </p>
            </div>
          </div>
          <button
            onClick={() => setStationId(null)}
            className="p-1.5 rounded-lg bg-black/25 hover:bg-black/45 text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Compass Card Visual Card + Cash Balance */}
          <div className="rounded-xl p-4 bg-gradient-to-br from-[#0068b8] via-[#0284c7] to-[#0c4a6e] border border-sky-300/40 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-widest text-sky-100/90 flex items-center gap-1.5">
                <TrainFront className="w-3.5 h-3.5" /> Compass Card
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-black/30 text-sky-100">
                單程票價 ${SKYTRAIN_SINGLE_FARE_CAD.toFixed(2)}
              </span>
            </div>

            <div className="flex items-end justify-between">
              <div>
                <div className="text-[10px] text-sky-100/80">目前儲值餘額</div>
                <div className="text-3xl font-black font-mono tracking-tight text-white">
                  ${compassBalance.toFixed(2)}
                  <span className="text-xs font-sans font-bold text-sky-100 ml-1">CAD</span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-sky-100/80 flex items-center justify-end gap-1">
                  <Wallet className="w-3 h-3" /> 持有現金
                </div>
                <div className="text-sm font-mono font-black text-emerald-300">
                  ${money.toLocaleString()}
                </div>
              </div>
            </div>
          </div>

          {/* Quick Cash Top-Up Buttons */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-sky-200 flex items-center gap-1.5">
              <PlusCircle className="w-3.5 h-3.5 text-sky-400" />
              <span>選擇現金增值金額</span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {TOPUP_AMOUNTS.map((amt) => {
                const canAfford = money >= amt;
                return (
                  <button
                    key={amt}
                    disabled={!canAfford}
                    onClick={() => topUpCompassCard(amt)}
                    className="py-2.5 rounded-lg bg-white/10 hover:bg-sky-500 hover:text-slate-950 disabled:opacity-35 border border-white/15 hover:border-sky-300 font-mono text-sm font-black transition"
                  >
                    +${amt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Recent Compass Transactions */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-zinc-400">最近 Compass Card 紀錄</div>
            {compassHistory.length === 0 ? (
              <div className="p-3 rounded-lg bg-white/5 text-center text-[11px] text-zinc-400">
                尚無交易紀錄 · 增值後可前往旁側閘機按 [F] 拍卡進站
              </div>
            ) : (
              <div className="max-h-36 overflow-y-auto space-y-1">
                {compassHistory.map((h) => (
                  <div
                    key={h.id}
                    className="px-3 py-2 rounded-lg bg-white/5 border border-white/10 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-semibold text-white">{h.labelZh}</div>
                      <div className="text-[10px] font-mono text-zinc-400">{h.timestampText}</div>
                    </div>
                    <span
                      className={`font-mono font-black ${
                        h.deltaCad >= 0 ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {h.deltaCad >= 0 ? `+$${h.deltaCad.toFixed(2)}` : `-$${Math.abs(h.deltaCad).toFixed(2)}`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
