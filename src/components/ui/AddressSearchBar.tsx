import React, { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Navigation, Search, X } from 'lucide-react';
import {
  AddressSuggestion,
  fetchLiveVancouverBlock,
  searchVancouverAddresses,
  VANCOUVER_LANDMARK_ADDRESSES,
} from '../../services/vancouverOpenData';
import { useSimStore } from '../../store/useSimStore';
import { latLngToMeters } from '../../utils/geoProjection';

interface AddressSearchBarProps {
  compact?: boolean;
  onJumpComplete?: () => void;
}

export const AddressSearchBar: React.FC<AddressSearchBarProps> = ({
  compact = false,
  onJumpComplete,
}) => {
  const activeMap = useSimStore((s) => s.activeMap);
  const setMode = useSimStore((s) => s.setMode);
  const setVancouverMap = useSimStore((s) => s.setVancouverMap);
  const setOpenDataLoading = useSimStore((s) => s.setOpenDataLoading);
  const teleportVehicle = useSimStore((s) => s.teleportVehicle);
  const setRouteDestination = useSimStore((s) => s.setRouteDestination);

  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>(
    VANCOUVER_LANDMARK_ADDRESSES.slice(0, 6)
  );
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [jumping, setJumping] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Debounced live Vancouver property-addresses autocomplete
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchVancouverAddresses(query);
        setSuggestions(res);
      } finally {
        setSearching(false);
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  const handleSelectAddress = async (item: AddressSuggestion, action: 'teleport' | 'route') => {
    setOpen(false);
    setQuery(item.fullAddress);
    setFeedback(null);

    const localPt = latLngToMeters(item.latLng, activeMap.origin);
    const inCurrentBounds = Math.hypot(localPt.x, localPt.z) <= 175;

    if (action === 'route' && inCurrentBounds) {
      setRouteDestination(localPt, item.fullAddress);
      setFeedback(`已設定導航至：${item.fullAddress}`);
      onJumpComplete?.();
      return;
    }

    if (inCurrentBounds) {
      // Snap cleanly to the nearest road in the currently loaded 3D map and teleport!
      let bestX = localPt.x;
      let bestZ = localPt.z;
      let bestRot = -Math.PI / 2;
      let minD = Infinity;

      for (const road of activeMap.roads) {
        for (let i = 0; i < road.points.length - 1; i++) {
          const a = road.points[i];
          const b = road.points[i + 1];
          const abx = b.x - a.x;
          const abz = b.z - a.z;
          const lenSq = abx * abx + abz * abz;
          if (lenSq < 1) continue;
          const t = Math.max(0.1, Math.min(0.9, ((localPt.x - a.x) * abx + (localPt.z - a.z) * abz) / lenSq));
          const px = a.x + abx * t;
          const pz = a.z + abz * t;
          const d = Math.hypot(localPt.x - px, localPt.z - pz);
          if (d < minD) {
            minD = d;
            const len = Math.sqrt(lenSq);
            const tx = abx / len;
            const tz = abz / len;
            const nx = -tz;
            const nz = tx;
            const laneOff = road.oneway ? 0 : 1.75;
            bestX = px + nx * laneOff;
            bestZ = pz + nz * laneOff;
            bestRot = Math.atan2(-tx, -tz);
          }
        }
      }

      if (useSimStore.getState().mode === 'parking') setMode('vancouver');
      teleportVehicle(bestX, bestZ, bestRot);
      setFeedback(`已跳轉至 ${item.fullAddress}`);
      onJumpComplete?.();
      return;
    }

    // Outside current block: dynamically fetch live Vancouver OpenData + OSM roads around searched address!
    setJumping(true);
    setOpenDataLoading(true, `正在載入「${item.fullAddress}」周邊溫哥華實景道路...`);
    try {
      const { map, summary } = await fetchLiveVancouverBlock({
        id: `addr_${item.latLng.lat.toFixed(4)}_${item.latLng.lng.toFixed(4)}`,
        label: item.fullAddress,
        origin: item.latLng,
        radiusMeters: 220,
      });
      setVancouverMap(map, `已跳轉至 ${item.fullAddress}（${summary}）`);
      setFeedback(`已載入並跳轉至 ${item.fullAddress}`);
      onJumpComplete?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '無法抓取該地址周邊道路';
      setOpenDataLoading(false, `地址載入失敗：${msg}`);
      setFeedback(`⚠️ ${msg}`);
    } finally {
      setJumping(false);
    }
  };

  return (
    <div ref={wrapperRef} className={`relative ${compact ? 'w-[210px] xl:w-[250px]' : 'w-full'}`}>
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder="搜尋溫哥華地址跳轉 (e.g. Broadway)..."
          className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
        />
        {(searching || jumping) ? (
          <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin absolute right-2.5" />
        ) : query ? (
          <button
            onClick={() => {
              setQuery('');
              setFeedback(null);
            }}
            className="absolute right-2 text-slate-500 hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {feedback && !open && (
        <div className="mt-1 text-[10px] text-emerald-300 truncate px-1">{feedback}</div>
      )}

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 z-50 rounded-xl bg-slate-950/98 border border-slate-700 shadow-2xl overflow-hidden max-h-72 overflow-y-auto">
          <div className="px-2.5 py-1.5 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between text-[10px] text-slate-400">
            <span>City of Vancouver Property Addresses 建議</span>
            <span className="text-sky-400">點擊跳轉或設導航</span>
          </div>
          {suggestions.length === 0 ? (
            <div className="p-3 text-xs text-slate-400 text-center">找不到相符地址，請嘗試輸入溫哥華街名</div>
          ) : (
            suggestions.map((item) => {
              const localPt = latLngToMeters(item.latLng, activeMap.origin);
              const inBounds = Math.hypot(localPt.x, localPt.z) <= 175;
              return (
                <div
                  key={item.id}
                  className="px-2.5 py-2 hover:bg-slate-800/80 border-b border-slate-800/60 last:border-b-0 flex items-center justify-between gap-2"
                >
                  <button
                    onClick={() => handleSelectAddress(item, 'teleport')}
                    className="flex-1 text-left min-w-0"
                  >
                    <div className="text-xs font-medium text-slate-100 truncate flex items-center gap-1.5">
                      <MapPin className="w-3 h-3 text-sky-400 shrink-0" />
                      <span className="truncate">{item.fullAddress}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 pl-4 flex items-center gap-2">
                      <span>{item.neighborhood}</span>
                      <span className="text-[9px] px-1 rounded bg-slate-800 text-slate-300">
                        {item.source === 'vancouver_opendata' ? 'OpenData' : '考區熱點'}
                      </span>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {inBounds && (
                      <button
                        onClick={() => handleSelectAddress(item, 'route')}
                        className="p-1.5 rounded-lg bg-fuchsia-500/20 hover:bg-fuchsia-500/35 border border-fuchsia-400/50 text-fuchsia-300"
                        title="設為 GTA 導航終點"
                      >
                        <Navigation className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      onClick={() => handleSelectAddress(item, 'teleport')}
                      className="px-2 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/50 text-sky-200 text-[10px] font-semibold"
                    >
                      跳轉
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
