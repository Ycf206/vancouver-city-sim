import React, { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Navigation, Search, X } from 'lucide-react';
import {
  AddressSuggestion,
  fetchLiveVancouverBlock,
  searchVancouverAddresses,
  VANCOUVER_LANDMARK_ADDRESSES,
} from '../../services/vancouverOpenData';
import { snapToNearestRoadLane, useSimStore } from '../../store/useSimStore';
import { latLngToMeters } from '../../utils/geoProjection';
import { isInsideCityOfVancouver } from '../../utils/vancouverBoundary';

interface AddressSearchBarProps {
  compact?: boolean;
  onJumpComplete?: () => void;
}

export const AddressSearchBar: React.FC<AddressSearchBarProps> = ({
  compact = false,
  onJumpComplete,
}) => {
  const vancouverMap = useSimStore((s) => s.vancouverMap);
  const setMode = useSimStore((s) => s.setMode);
  const setVancouverMap = useSimStore((s) => s.setVancouverMap);
  const setOpenDataLoading = useSimStore((s) => s.setOpenDataLoading);
  const setMapLoading = useSimStore((s) => s.setMapLoading);
  const teleportVehicle = useSimStore((s) => s.teleportVehicle);
  const setRouteDestination = useSimStore((s) => s.setRouteDestination);

  const isFullCityLoaded = vancouverMap.id === 'vancouver-city-full' || vancouverMap.roads.length > 5000;

  const mapBoundsRadius = React.useMemo(() => {
    if (isFullCityLoaded) return 15000;
    let maxR = 175;
    for (const r of vancouverMap.roads) {
      for (const p of r.points) {
        const d = Math.hypot(p.x, p.z);
        if (d > maxR) maxR = d;
      }
    }
    return maxR + 60;
  }, [vancouverMap, isFullCityLoaded]);

  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>(
    VANCOUVER_LANDMARK_ADDRESSES.slice(0, 7)
  );
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [jumping, setJumping] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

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
    }, 260);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  const handleSelectAddress = async (item: AddressSuggestion, action: 'teleport' | 'route') => {
    setOpen(false);
    setQuery(item.fullAddress);
    setFeedback(null);

    if (!isInsideCityOfVancouver(item.latLng.lat, item.latLng.lng)) {
      setFeedback('⚠️ 此地址不在溫哥華市範圍內（僅支援溫哥華市）');
      return;
    }

    const localPt = latLngToMeters(item.latLng, vancouverMap.origin);
    const inCurrentBounds = isFullCityLoaded || Math.hypot(localPt.x, localPt.z) <= mapBoundsRadius;

    const curMode = useSimStore.getState().mode;
    if (curMode !== 'vancouver' && curMode !== 'freedrive') {
      setMode('vancouver');
    }

    if (action === 'route' && inCurrentBounds) {
      setRouteDestination(localPt, item.fullAddress);
      setFeedback(`已設定導航至：${item.fullAddress}`);
      onJumpComplete?.();
      return;
    }

    if (inCurrentBounds) {
      const snapped = snapToNearestRoadLane(localPt.x, localPt.z, vancouverMap);
      teleportVehicle(snapped.x, snapped.z, snapped.rotationY);
      setFeedback(`已跳轉至 ${item.fullAddress} (${snapped.roadName})`);
      onJumpComplete?.();
      return;
    }

    setJumping(true);
    setMapLoading(true, 35, `正在載入「${item.fullAddress}」周邊溫哥華實景道路...`);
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
      setMapLoading(false, 100, '');
    }
  };

  return (
    <div ref={wrapperRef} className={`relative ${compact ? 'w-[220px] xl:w-[270px]' : 'w-full'}`}>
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
          placeholder="搜尋溫哥華市地址 (e.g. Robson / Broadway)..."
          className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-[#0f172a] border border-slate-600 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
        />
        {searching || jumping ? (
          <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin absolute right-2.5" />
        ) : query ? (
          <button
            onClick={() => {
              setQuery('');
              setFeedback(null);
            }}
            className="absolute right-2 text-slate-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {feedback && !open && !compact && (
        <div className="mt-1 text-[10px] text-emerald-300 truncate px-1">{feedback}</div>
      )}

      {/* 100% Solid Opaque Autocomplete Dropdown (Item #10: never transparent in HUD or World Map!) */}
      {open && (
        <div
          className="absolute left-0 right-0 mt-1.5 z-[90] rounded-xl border border-slate-600 shadow-[0_20px_50px_rgba(0,0,0,0.92)] overflow-hidden max-h-72 overflow-y-auto"
          style={{ backgroundColor: '#0b1220' }}
        >
          <div
            className="px-2.5 py-1.5 border-b border-slate-700 flex items-center justify-between text-[10px] text-slate-300 sticky top-0 z-10"
            style={{ backgroundColor: '#131f36' }}
          >
            <span>溫哥華市地址建議 (Property Addresses)</span>
            <span className="text-sky-400 font-semibold">點擊跳轉 / 設導航</span>
          </div>
          {suggestions.length === 0 ? (
            <div className="p-3 text-xs text-slate-300 text-center" style={{ backgroundColor: '#0b1220' }}>
              找不到溫哥華市內相符地址，請輸入溫哥華街名
            </div>
          ) : (
            suggestions.map((item) => {
              const localPt = latLngToMeters(item.latLng, vancouverMap.origin);
              const inBounds = isFullCityLoaded || Math.hypot(localPt.x, localPt.z) <= mapBoundsRadius;
              return (
                <div
                  key={item.id}
                  className="px-2.5 py-2 bg-[#0b1220] hover:bg-[#192844] border-b border-slate-800 last:border-b-0 flex items-center justify-between gap-2 transition-colors"
                >
                  <button
                    onClick={() => handleSelectAddress(item, 'teleport')}
                    className="flex-1 text-left min-w-0"
                  >
                    <div className="text-xs font-medium text-white truncate flex items-center gap-1.5">
                      <MapPin className="w-3 h-3 text-sky-400 shrink-0" />
                      <span className="truncate">{item.fullAddress}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 pl-4 flex items-center gap-2">
                      <span>{item.neighborhood}</span>
                      <span className="text-[9px] px-1.5 rounded bg-slate-800 text-slate-200">
                        {item.source === 'vancouver_opendata' ? 'OpenData' : '溫哥華熱點'}
                      </span>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {inBounds && (
                      <button
                        onClick={() => handleSelectAddress(item, 'route')}
                        className="p-1.5 rounded-lg bg-[#2e1065] hover:bg-[#4c1d95] border border-fuchsia-400/70 text-fuchsia-200"
                        title="設為導航終點"
                      >
                        <Navigation className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      onClick={() => handleSelectAddress(item, 'teleport')}
                      className="px-2 py-1 rounded-lg bg-[#0c4a6e] hover:bg-[#0369a1] border border-sky-400/70 text-sky-100 text-[10px] font-semibold"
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
