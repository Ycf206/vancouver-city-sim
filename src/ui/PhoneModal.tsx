import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Battery,
  Car,
  ChevronRight,
  Database,
  DollarSign,
  Loader2,
  Map as MapIcon,
  MapPin,
  Navigation,
  Search,
  Settings,
  Signal,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';
import { liveWorldRefs, useGameStore } from '../store/useGameStore';
import {
  AddressSuggestion,
  searchVancouverAddresses,
  VANCOUVER_LANDMARK_ADDRESSES,
} from '../services/vancouverOpenData';
import { latLngToMeters } from '../world/utils/geoProjection';
import { isInsideCityOfVancouver } from '../world/utils/vancouverBoundary';
import { computeRoadRoute } from '../world/utils/pathfinding';

type PhoneAppId = 'home' | 'ride' | 'bank';

function calculateRideFareCad(distanceMeters: number): number {
  const km = distanceMeters / 1000;
  return Math.max(5, Math.round(4 + km * 3.2));
}

/**
 * GTA-Style Smartphone Overlay (Opened via [M] key or top-right HUD icon).
 * Integrates BC Address Geocoder inside the VanRide 召車 app (spend CAD cash to ride to any Vancouver address!).
 */
export const PhoneModal: React.FC = () => {
  const show = useGameStore((s) => s.showPhoneModal);
  const setShow = useGameStore((s) => s.setShowPhoneModal);
  const dayNight = useGameStore((s) => s.dayNight);
  const vitals = useGameStore((s) => s.vitals);
  const telemetry = useGameStore((s) => s.telemetry);
  const activeMap = useGameStore((s) => s.activeMap);
  const rideHistory = useGameStore((s) => s.rideHistory);
  const bookRideHail = useGameStore((s) => s.bookRideHail);
  const setRouteDestination = useGameStore((s) => s.setRouteDestination);
  const callVehicleNearby = useGameStore((s) => s.callVehicleNearby);
  const setShowWorldMapModal = useGameStore((s) => s.setShowWorldMapModal);
  const setShowSettingsModal = useGameStore((s) => s.setShowSettingsModal);
  const toggleTrafficDataPanel = useGameStore((s) => s.toggleTrafficDataPanel);

  const [activeApp, setActiveApp] = useState<PhoneAppId>('home');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>(
    VANCOUVER_LANDMARK_ADDRESSES.slice(0, 7)
  );
  const [selectedQuote, setSelectedQuote] = useState<{
    item: AddressSuggestion;
    localPt: { x: number; z: number };
    distanceMeters: number;
    fareCad: number;
  } | null>(null);
  const [rideError, setRideError] = useState<string | null>(null);

  useEffect(() => {
    if (!show || activeApp !== 'ride') return;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchVancouverAddresses(query);
        setSuggestions(res);
      } finally {
        setSearching(false);
      }
    }, 240);
    return () => window.clearTimeout(timer);
  }, [query, show, activeApp]);

  if (!show) return null;

  const handleSelectRideTarget = (item: AddressSuggestion) => {
    setRideError(null);
    if (!isInsideCityOfVancouver(item.latLng.lat, item.latLng.lng)) {
      setRideError('僅支援溫哥華市內地址 (City of Vancouver)');
      return;
    }
    const localPt = latLngToMeters(item.latLng, activeMap.origin);
    const cur = { x: liveWorldRefs.playerPos.x, z: liveWorldRefs.playerPos.z };
    const route = computeRoadRoute(cur, localPt, activeMap, item.fullAddress);
    const distM = route
      ? route.totalDistanceMeters
      : Math.round(Math.hypot(localPt.x - cur.x, localPt.z - cur.z) * 1.18);
    const fareCad = calculateRideFareCad(distM);
    setSelectedQuote({ item, localPt, distanceMeters: distM, fareCad });
  };

  const handleConfirmRide = () => {
    if (!selectedQuote) return;
    const ok = bookRideHail(
      selectedQuote.localPt,
      selectedQuote.item.fullAddress,
      selectedQuote.fareCad,
      selectedQuote.distanceMeters
    );
    if (ok) {
      setSelectedQuote(null);
      setQuery('');
      setActiveApp('home');
    } else {
      setRideError(`餘額不足（需要 $${selectedQuote.fareCad} CAD）`);
    }
  };

  const handleSetGpsOnly = () => {
    if (!selectedQuote) return;
    setRouteDestination(selectedQuote.localPt, selectedQuote.item.fullAddress);
    setShow(false);
  };

  return (
    <div className="fixed right-4 bottom-24 sm:bottom-28 z-50 w-[308px] max-w-[calc(100vw-24px)] select-none animate-in fade-in slide-in-from-bottom-4 duration-150">
      {/* Sleek GTA Smartphone Hardware Frame */}
      <div className="rounded-[30px] p-[6px] bg-gradient-to-b from-zinc-700 via-zinc-900 to-black shadow-[0_24px_65px_rgba(0,0,0,0.88)] border border-white/15">
        <div className="rounded-[24px] bg-[#090d14] overflow-hidden flex flex-col h-[500px] max-h-[74vh] text-white">
          {/* Dynamic Island & Phone Status Bar */}
          <div className="px-4 pt-2.5 pb-2 bg-black/75 border-b border-white/10 flex items-center justify-between text-[10.5px] font-mono">
            <span className="font-bold text-white">{dayNight.clockText}</span>
            <div className="w-16 h-3.5 rounded-full bg-black border border-white/10" />
            <div className="flex items-center gap-1.5 text-zinc-300">
              <Signal className="w-3 h-3 text-emerald-400" />
              <span className="text-[9.5px] font-bold">5G</span>
              <Battery className="w-3.5 h-3.5 text-emerald-400" />
            </div>
          </div>

          {/* App Header when inside an app */}
          {activeApp !== 'home' && (
            <div className="px-3 py-2 bg-zinc-900/90 border-b border-white/10 flex items-center justify-between">
              <button
                onClick={() => {
                  setActiveApp('home');
                  setSelectedQuote(null);
                  setRideError(null);
                }}
                className="flex items-center gap-1 text-xs font-bold text-sky-400 hover:text-sky-300"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>返回</span>
              </button>
              <span className="text-xs font-extrabold tracking-wide">
                {activeApp === 'ride' ? 'VanRide 召車' : 'VanBank 錢包'}
              </span>
              <span className="text-[11px] font-mono font-bold text-emerald-400">
                ${vitals.money}
              </span>
            </div>
          )}

          {/* HOME SCREEN */}
          {activeApp === 'home' && (
            <div className="flex-1 p-4 flex flex-col justify-between bg-gradient-to-b from-[#0d1522] via-[#090e18] to-[#06090f]">
              <div className="space-y-3">
                {/* Wallpaper Header Card */}
                <div className="rounded-2xl p-3 bg-white/5 border border-white/10">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase tracking-widest text-zinc-400 font-bold">
                      Vancouver OS
                    </span>
                    <span className="text-xs font-mono font-black text-emerald-400">
                      ${vitals.money.toLocaleString()} CAD
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-bold text-white truncate flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    <span className="truncate">{telemetry.currentRoadName}</span>
                  </div>
                </div>

                {/* GTA App Grid */}
                <div className="grid grid-cols-3 gap-3 pt-1">
                  <button
                    onClick={() => setActiveApp('ride')}
                    className="flex flex-col items-center gap-1.5 group"
                  >
                    <div className="w-13 h-13 w-[52px] h-[52px] rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center shadow-lg group-hover:scale-105 transition">
                      <Car className="w-6 h-6 text-slate-950" />
                    </div>
                    <span className="text-[10.5px] font-semibold text-zinc-200">召車服務</span>
                  </button>

                  <button
                    onClick={() => setActiveApp('bank')}
                    className="flex flex-col items-center gap-1.5 group"
                  >
                    <div className="w-[52px] h-[52px] rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg group-hover:scale-105 transition">
                      <Wallet className="w-6 h-6 text-white" />
                    </div>
                    <span className="text-[10.5px] font-semibold text-zinc-200">銀行錢包</span>
                  </button>

                  <button
                    onClick={() => {
                      setShow(false);
                      setShowWorldMapModal(true);
                    }}
                    className="flex flex-col items-center gap-1.5 group"
                  >
                    <div className="w-[52px] h-[52px] rounded-2xl bg-gradient-to-br from-fuchsia-500 to-purple-700 flex items-center justify-center shadow-lg group-hover:scale-105 transition">
                      <MapIcon className="w-6 h-6 text-white" />
                    </div>
                    <span className="text-[10.5px] font-semibold text-zinc-200">全城地圖</span>
                  </button>

                  <button
                    onClick={() => {
                      callVehicleNearby();
                      setShow(false);
                    }}
                    className="flex flex-col items-center gap-1.5 group"
                  >
                    <div className="w-[52px] h-[52px] rounded-2xl bg-gradient-to-br from-sky-500 to-blue-700 flex items-center justify-center shadow-lg group-hover:scale-105 transition">
                      <Navigation className="w-6 h-6 text-white" />
                    </div>
                    <span className="text-[10.5px] font-semibold text-zinc-200">呼叫座駕</span>
                  </button>

                  <button
                    onClick={() => {
                      setShow(false);
                      toggleTrafficDataPanel();
                    }}
                    className="flex flex-col items-center gap-1.5 group"
                  >
                    <div className="w-[52px] h-[52px] rounded-2xl bg-gradient-to-br from-cyan-500 to-indigo-600 flex items-center justify-center shadow-lg group-hover:scale-105 transition">
                      <Database className="w-6 h-6 text-white" />
                    </div>
                    <span className="text-[10.5px] font-semibold text-zinc-200">已載入資料</span>
                  </button>

                  <button
                    onClick={() => {
                      setShow(false);
                      setShowSettingsModal(true);
                    }}
                    className="flex flex-col items-center gap-1.5 group"
                  >
                    <div className="w-[52px] h-[52px] rounded-2xl bg-gradient-to-br from-zinc-600 to-zinc-800 border border-white/15 flex items-center justify-center shadow-lg group-hover:scale-105 transition">
                      <Settings className="w-6 h-6 text-zinc-100" />
                    </div>
                    <span className="text-[10.5px] font-semibold text-zinc-200">系統設定</span>
                  </button>
                </div>

                {/* Featured Ride-Hailing Shortcut Banner */}
                <button
                  onClick={() => setActiveApp('ride')}
                  className="w-full mt-2 p-3 rounded-2xl bg-amber-400/12 hover:bg-amber-400/20 border border-amber-400/35 flex items-center justify-between text-left transition"
                >
                  <div>
                    <div className="text-xs font-extrabold text-amber-300">VanRide 即時召車</div>
                    <div className="text-[10px] text-zinc-300 mt-0.5">
                      BC Geocoder 地址搜尋 · 付費乘車直達
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-amber-300 shrink-0" />
                </button>
              </div>

              {/* Bottom Home Bar */}
              <div className="pt-2 border-t border-white/10 flex items-center justify-between text-[10px] text-zinc-400">
                <span className="flex items-center gap-1">
                  <Smartphone className="w-3 h-3" /> 按 [M] 收起手機
                </span>
                <button
                  onClick={() => setShow(false)}
                  className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white font-semibold"
                >
                  關閉
                </button>
              </div>
            </div>
          )}

          {/* VANRIDE 召車 APP (BC ADDRESS GEOCODER + CAD FARE) */}
          {activeApp === 'ride' && (
            <div className="flex-1 flex flex-col overflow-hidden bg-[#0a0f18]">
              <div className="p-3 border-b border-white/10 space-y-2">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setSelectedQuote(null);
                      setRideError(null);
                    }}
                    placeholder="搜尋目的地 (BC Geocoder)..."
                    className="w-full pl-8 pr-7 py-2 rounded-xl bg-black/70 border border-white/15 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                    autoFocus
                  />
                  {searching ? (
                    <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin absolute right-2.5" />
                  ) : query ? (
                    <button
                      onClick={() => {
                        setQuery('');
                        setSelectedQuote(null);
                      }}
                      className="absolute right-2 text-zinc-400 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>
                {rideError && (
                  <div className="text-[10.5px] text-rose-400 font-semibold px-1">{rideError}</div>
                )}
              </div>

              {selectedQuote ? (
                <div className="flex-1 p-3.5 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="p-3 rounded-2xl bg-white/5 border border-white/10 space-y-2">
                      <div className="text-[10px] uppercase tracking-wider text-amber-400 font-bold">
                        行程報價 · BC Geocoder
                      </div>
                      <div className="text-sm font-extrabold text-white leading-snug">
                        {selectedQuote.item.fullAddress}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        {selectedQuote.item.neighborhood}
                      </div>
                      <div className="pt-2 border-t border-white/10 grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <div className="text-[10px] text-zinc-400">預估路程</div>
                          <div className="font-mono font-bold text-white">
                            {selectedQuote.distanceMeters >= 1000
                              ? `${(selectedQuote.distanceMeters / 1000).toFixed(2)} km`
                              : `${selectedQuote.distanceMeters} m`}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-zinc-400">專車車資</div>
                          <div className="font-mono text-base font-black text-emerald-400">
                            ${selectedQuote.fareCad} CAD
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="text-[11px] text-zinc-400 flex items-center justify-between px-1">
                      <span>目前現金餘額</span>
                      <span
                        className={`font-mono font-bold ${
                          vitals.money >= selectedQuote.fareCad ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        ${vitals.money} CAD
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <button
                      onClick={handleConfirmRide}
                      disabled={vitals.money < selectedQuote.fareCad}
                      className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 shadow-lg transition"
                    >
                      <Car className="w-4 h-4" />
                      <span>確認召車並出發 (${selectedQuote.fareCad})</span>
                    </button>
                    <button
                      onClick={handleSetGpsOnly}
                      className="w-full py-2 rounded-xl bg-fuchsia-500/20 hover:bg-fuchsia-500/35 border border-fuchsia-400/50 text-fuchsia-200 font-bold text-xs flex items-center justify-center gap-1.5 transition"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      <span>僅設 GPS 導航（免費）</span>
                    </button>
                    <button
                      onClick={() => setSelectedQuote(null)}
                      className="w-full py-1.5 text-[11px] text-zinc-400 hover:text-white"
                    >
                      重新選擇目的地
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto divide-y divide-white/5">
                  {suggestions.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-500">
                      找不到相符的溫哥華地址
                    </div>
                  ) : (
                    suggestions.map((item) => (
                      <button
                        key={item.id}
                        onClick={() => handleSelectRideTarget(item)}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-white/5 transition flex items-start gap-2.5"
                      >
                        <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-white truncate">
                            {item.fullAddress}
                          </div>
                          <div className="text-[10px] text-zinc-400 flex items-center gap-1.5 mt-0.5">
                            <span className="truncate">{item.neighborhood}</span>
                            <span className="px-1 rounded bg-white/10 text-[9px] text-zinc-300 shrink-0">
                              {item.source === 'bc_geocoder' ? 'BC Geocoder' : '熱門地標'}
                            </span>
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* VANBANK WALLET APP */}
          {activeApp === 'bank' && (
            <div className="flex-1 p-3.5 overflow-y-auto space-y-3 bg-[#090e16]">
              <div className="p-4 rounded-2xl bg-gradient-to-br from-emerald-600/30 to-teal-900/40 border border-emerald-400/35">
                <div className="text-[10px] uppercase tracking-wider text-emerald-300 font-bold">
                  可用現金餘額
                </div>
                <div className="mt-1 text-2xl font-black font-mono text-white flex items-center gap-1">
                  <DollarSign className="w-5 h-5 text-emerald-400" />
                  <span>{vitals.money.toLocaleString()}</span>
                  <span className="text-xs text-emerald-300 font-sans ml-1">CAD</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[10.5px] font-bold text-zinc-400 uppercase tracking-wider px-1">
                  最近召車紀錄 ({rideHistory.length})
                </div>
                {rideHistory.length === 0 ? (
                  <div className="p-4 rounded-xl bg-white/5 text-center text-xs text-zinc-500">
                    尚無消費紀錄
                  </div>
                ) : (
                  rideHistory.map((r) => (
                    <div
                      key={r.id}
                      className="p-2.5 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">
                          {r.destinationName}
                        </div>
                        <div className="text-[10px] text-zinc-400 font-mono">
                          {r.timestampText} · {(r.distanceMeters / 1000).toFixed(1)} km
                        </div>
                      </div>
                      <span className="text-xs font-mono font-bold text-rose-400 shrink-0">
                        -${r.fareCad}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
