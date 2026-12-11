import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Bike,
  Building2,
  Cross,
  Database,
  Eye,
  EyeOff,
  Gauge,
  Layers,
  Map as MapIcon,
  Navigation2,
  OctagonAlert,
  Route,
  Skull,
  TrafficCone,
  TrainFront,
  X,
} from 'lucide-react';
import { useGameStore } from '../store/useGameStore';
import { DataOverlayLayers } from '../types/player';
import { STATIC_MAP_CATALOG } from '../world/data/mapCatalog';
import { VANCOUVER_BEACHES, VANCOUVER_PARKS, VANCOUVER_WATER_BODIES } from '../world/data/vancouverWaterParks';
import { getProjectedHospitals, VANCOUVER_HOSPITALS } from '../world/data/vancouverHospitals';
import {
  getProjectedSkyTrainNetwork,
  stationLocalToWorld,
  VANCOUVER_SKYTRAIN_STATIONS,
} from '../world/data/vancouverSkytrain';
import {
  ensureVancouverZoningLoaded,
  getZoningDatasetState,
  subscribeZoningUpdates,
} from '../world/data/vancouverZoning';

type InspectorTab = 'layers' | 'nearby' | 'catalog';

/**
 * Temporary Developer/Testing Data Inspector:
 * Displays ALL currently loaded Vancouver open-data layers (speed limits, no left/right turn restrictions,
 * traffic signals, STOP signs, one-way streets, bikeways, crosswalks, schools, bridges, buildings, water, etc.)
 * with live toggleable map overlays and nearby real-time road/intersection attribute readout!
 */
export const TrafficDataPanel: React.FC = () => {
  const show = useGameStore((s) => s.showTrafficDataPanel);
  const toggle = useGameStore((s) => s.toggleTrafficDataPanel);
  const activeMap = useGameStore((s) => s.activeMap);
  const telemetry = useGameStore((s) => s.telemetry);
  const showSemanticOverlay = useGameStore((s) => s.showSemanticOverlay);
  const toggleSemanticOverlay = useGameStore((s) => s.toggleSemanticOverlay);
  const dataOverlayLayers = useGameStore((s) => s.dataOverlayLayers);
  const toggleDataOverlayLayer = useGameStore((s) => s.toggleDataOverlayLayer);
  const setAllDataOverlayLayers = useGameStore((s) => s.setAllDataOverlayLayers);
  const showWorldMapModal = useGameStore((s) => s.showWorldMapModal);
  const setShowWorldMapModal = useGameStore((s) => s.setShowWorldMapModal);
  const triggerHospitalRespawn = useGameStore((s) => s.triggerHospitalRespawn);
  const teleportPlayer = useGameStore((s) => s.teleportPlayer);
  const skytrainSchedule = useGameStore((s) => s.skytrainSchedule);

  const [tab, setTab] = useState<InspectorTab>('layers');
  const [zoningMeta, setZoningMeta] = useState(() => getZoningDatasetState());

  useEffect(() => {
    void ensureVancouverZoningLoaded();
    return subscribeZoningUpdates(() => setZoningMeta(getZoningDatasetState()));
  }, []);

  const stats = useMemo(() => {
    const speedBuckets = new Map<number, number>();
    let onewayCount = 0;
    let bridgeCount = 0;
    let swGood = 0;
    let swFair = 0;
    let swPoor = 0;

    for (const r of activeMap.roads) {
      speedBuckets.set(r.speedLimitKmh, (speedBuckets.get(r.speedLimitKmh) || 0) + 1);
      if (r.oneway) onewayCount++;
      if (r.bridge) bridgeCount++;
      if (r.leftSidewalkCondition === 'good') swGood++;
      else if (r.leftSidewalkCondition === 'fair') swFair++;
      else if (r.leftSidewalkCondition === 'poor') swPoor++;
    }

    let trafficSignals = 0;
    let pedSignals = 0;
    let allWayStops = 0;
    let twoWayStops = 0;
    let turnRestrictedInters = 0;
    let leftTurnRuleCount = 0;
    let rightTurnRuleCount = 0;

    for (const inter of activeMap.intersections) {
      if (inter.controlType === 'traffic_signal') trafficSignals++;
      else if (inter.controlType === 'pedestrian_signal') pedSignals++;
      else if (inter.controlType === 'all_way_stop') allWayStops++;
      else if (inter.controlType === 'two_way_stop') twoWayStops++;

      const lCnt = inter.leftRestrictions ? Object.keys(inter.leftRestrictions).length : 0;
      const rCnt = inter.rightRestrictions ? Object.keys(inter.rightRestrictions).length : 0;
      if (lCnt > 0 || rCnt > 0) {
        turnRestrictedInters++;
        leftTurnRuleCount += lCnt;
        rightTurnRuleCount += rCnt;
      }
    }

    const sortedSpeeds = Array.from(speedBuckets.entries()).sort((a, b) => a[0] - b[0]);

    return {
      totalRoads: activeMap.roads.length,
      sortedSpeeds,
      onewayCount,
      bridgeCount,
      swGood,
      swFair,
      swPoor,
      trafficSignals,
      pedSignals,
      allWayStops,
      twoWayStops,
      turnRestrictedInters,
      leftTurnRuleCount,
      rightTurnRuleCount,
      bikeways: activeMap.bikewayLines?.length ?? 0,
      crosswalks: activeMap.crosswalks?.length ?? 0,
      hospitals: VANCOUVER_HOSPITALS.length,
      skytrainStations: VANCOUVER_SKYTRAIN_STATIONS.length,
      buildings: activeMap.sourceMeta?.recordCounts?.buildings ?? activeMap.buildings.length,
      buildingTiles: activeMap.sourceMeta?.recordCounts?.buildingTiles ?? 0,
      elevationPts: activeMap.elevationGrid?.heights?.length ?? 0,
    };
  }, [activeMap]);

  // Nearby live attributes within 220m of player
  const nearbyInfo = useMemo(() => {
    if (!show || tab !== 'nearby') return null;
    const px = telemetry.x;
    const pz = telemetry.z;
    const radius = 220;

    const turnRestrictions: Array<{
      name: string;
      dist: number;
      left: string[];
      right: string[];
    }> = [];
    let nearSignals = 0;
    let nearStops = 0;

    for (const inter of activeMap.intersections) {
      const d = Math.hypot(inter.x - px, inter.z - pz);
      if (d > radius) continue;
      if (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal') {
        nearSignals++;
      } else if (inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop') {
        nearStops++;
      }
      const left = inter.leftRestrictions
        ? Object.entries(inter.leftRestrictions).map(([k, v]) => `${k}: ${v}`)
        : [];
      const right = inter.rightRestrictions
        ? Object.entries(inter.rightRestrictions).map(([k, v]) => `${k}: ${v}`)
        : [];
      if (left.length > 0 || right.length > 0) {
        turnRestrictions.push({ name: inter.name, dist: Math.round(d), left, right });
      }
    }
    turnRestrictions.sort((a, b) => a.dist - b.dist);

    // Find closest road for full attribute inspection
    let closestRoad = null as (typeof activeMap.roads)[0] | null;
    let minRoadDist = Infinity;
    for (const r of activeMap.roads) {
      if (r.points.length < 2) continue;
      const p0 = r.points[0];
      if (Math.abs(p0.x - px) > 140 && Math.abs(p0.z - pz) > 140) continue;
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i];
        const b = r.points[i + 1];
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const l2 = abx * abx + abz * abz;
        if (l2 < 0.1) continue;
        const t = Math.max(0, Math.min(1, ((px - a.x) * abx + (pz - a.z) * abz) / l2));
        const d = Math.hypot(px - (a.x + abx * t), pz - (a.z + abz * t));
        if (d < minRoadDist) {
          minRoadDist = d;
          closestRoad = r;
        }
      }
    }

    const nearCrosswalks = (activeMap.crosswalks || []).filter(
      (c) => Math.hypot(c.x - px, c.z - pz) <= radius
    ).length;
    const nearestHospitals = getProjectedHospitals(activeMap.origin)
      .map((h) => ({ ...h, dist: Math.round(Math.hypot(h.x - px, h.z - pz)) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3);

    return {
      closestRoad,
      turnRestrictions: turnRestrictions.slice(0, 12),
      nearSignals,
      nearStops,
      nearCrosswalks,
      nearestHospitals,
    };
  }, [show, tab, activeMap, telemetry.x, telemetry.z]);

  if (!show) return null;

  const layerItems: Array<{
    key: keyof DataOverlayLayers;
    label: string;
    countText: string;
    detail: string;
    dotColor: string;
    Icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      key: 'speedLimits',
      label: '道路限速 (Speed Limits)',
      countText: `${stats.totalRoads.toLocaleString()} 段`,
      detail: stats.sortedSpeeds.map(([spd, cnt]) => `${spd}km/h:${cnt}`).join(' · '),
      dotColor: '#f59e0b',
      Icon: Gauge,
    },
    {
      key: 'turnRestrictions',
      label: '禁止左轉／右轉 (Turn Restrictions)',
      countText: `${stats.turnRestrictedInters} 路口`,
      detail: `禁左 ${stats.leftTurnRuleCount} 條 · 禁右 ${stats.rightTurnRuleCount} 條`,
      dotColor: '#f43f5e',
      Icon: Ban,
    },
    {
      key: 'trafficSignals',
      label: '紅綠燈與行人燈 (Traffic Signals)',
      countText: `${(stats.trafficSignals + stats.pedSignals).toLocaleString()} 處`,
      detail: `車道燈 ${stats.trafficSignals} · 行人燈 ${stats.pedSignals}`,
      dotColor: '#22c55e',
      Icon: TrafficCone,
    },
    {
      key: 'stopSigns',
      label: 'STOP 停牌 (Stop Signs)',
      countText: `${(stats.allWayStops + stats.twoWayStops).toLocaleString()} 處`,
      detail: `四面停 ${stats.allWayStops} · 兩面停 ${stats.twoWayStops}`,
      dotColor: '#ef4444',
      Icon: OctagonAlert,
    },
    {
      key: 'oneway',
      label: '單向道 (One-Way Streets)',
      countText: `${stats.onewayCount.toLocaleString()} 段`,
      detail: '青色標示與方向箭頭',
      dotColor: '#22d3ee',
      Icon: Navigation2,
    },
    {
      key: 'bikeways',
      label: '官方單車徑 (Bikeways)',
      countText: `${stats.bikeways.toLocaleString()} 條`,
      detail: 'City of Vancouver 單車道線段',
      dotColor: '#34d399',
      Icon: Bike,
    },
    {
      key: 'crosswalks',
      label: '斑馬線／行人過路線 (Crosswalks)',
      countText: `${stats.crosswalks.toLocaleString()} 處`,
      detail: '官方標線行人穿越道座標',
      dotColor: '#38bdf8',
      Icon: Route,
    },
    {
      key: 'hospitals',
      label: '醫院與急症中心 (Hospitals)',
      countText: `${stats.hospitals} 處`,
      detail: '大紅十字圖示圓點（門外附救護車停車場＋死亡重生）',
      dotColor: '#dc2626',
      Icon: Cross,
    },
    {
      key: 'skytrain',
      label: '溫哥華天車站與路軌 (SkyTrain)',
      countText: `${stats.skytrainStations} 站`,
      detail: `Expo/Millennium/Canada（${skytrainSchedule.source === 'translink_api_live' ? 'TransLink API 即時' : 'TransLink 官方頻率'}）`,
      dotColor: '#005DAA',
      Icon: TrainFront,
    },
    {
      key: 'zoning',
      label: '土地用途分區 (Zoning Districts)',
      countText: `${(zoningMeta.totalZones || 1637).toLocaleString()} 區`,
      detail: zoningMeta.apiSynced
        ? 'Vancouver Open Data API 即時同步 · 驅動 3D 建築與地面環境'
        : '官方土地分區（市中心／商業／古蹟／獨立屋／公寓／工業／農林）',
      dotColor: '#8b5cf6',
      Icon: Building2,
    },
    {
      key: 'bridges',
      label: '橋樑與高架橋 (Bridges)',
      countText: `${stats.bridgeCount.toLocaleString()} 段`,
      detail: '立體跨海與高架路段',
      dotColor: '#a78bfa',
      Icon: Layers,
    },
  ];

  const activeCount = Object.values(dataOverlayLayers).filter(Boolean).length;

  return (
    <div className="fixed left-4 top-16 z-[60] w-[390px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-110px)] flex flex-col rounded-xl bg-[#0a0f18]/95 border border-white/15 shadow-[0_24px_70px_rgba(0,0,0,0.92)] text-white overflow-hidden backdrop-blur-md">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-black/60">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-cyan-400" />
          <div>
            <div className="text-xs font-black tracking-wide">已載入城市資料檢視器（測試用）</div>
            <div className="text-[10px] text-zinc-400 font-mono">
              道路 {stats.totalRoads.toLocaleString()} · 建築 {stats.buildings.toLocaleString()} · 高程點{' '}
              {stats.elevationPts.toLocaleString()}
            </div>
          </div>
        </div>
        <button
          onClick={toggle}
          className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-300 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="px-3 pt-2 bg-black/35 border-b border-white/10 flex items-center gap-1.5 text-xs">
        {([
          ['layers', `地圖圖層 (${activeCount}/11)`],
          ['nearby', '周邊即時資料'],
          ['catalog', '所有資料清單'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-2.5 py-1.5 rounded-t font-bold border-b-2 transition ${
              tab === id
                ? 'border-cyan-400 text-cyan-300 bg-white/5'
                : 'border-transparent text-zinc-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="p-3.5 overflow-y-auto flex-1 space-y-2.5">
        {tab === 'layers' && (
          <>
            {/* Quick Master Controls */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setAllDataOverlayLayers(true)}
                className="flex-1 py-1.5 rounded bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/50 text-cyan-200 text-[11px] font-bold flex items-center justify-center gap-1"
              >
                <Eye className="w-3.5 h-3.5" /> 全部開啟
              </button>
              <button
                onClick={() => setAllDataOverlayLayers(false)}
                className="flex-1 py-1.5 rounded bg-white/5 hover:bg-white/15 border border-white/15 text-zinc-300 text-[11px] font-bold flex items-center justify-center gap-1"
              >
                <EyeOff className="w-3.5 h-3.5" /> 全部關閉
              </button>
              {!showWorldMapModal && (
                <button
                  onClick={() => setShowWorldMapModal(true)}
                  className="px-3 py-1.5 rounded bg-white text-black hover:bg-zinc-200 text-[11px] font-black flex items-center gap-1"
                >
                  <MapIcon className="w-3.5 h-3.5" /> 開地圖查看
                </button>
              )}
            </div>

            {/* Individual Toggleable Map Data Layers */}
            <div className="space-y-1.5">
              {layerItems.map(({ key, label, countText, detail, dotColor, Icon }) => {
                const enabled = dataOverlayLayers[key];
                return (
                  <button
                    key={key}
                    onClick={() => toggleDataOverlayLayer(key)}
                    className={`w-full p-2.5 rounded-lg border text-left transition flex items-start gap-2.5 ${
                      enabled
                        ? 'bg-white/10 border-cyan-400/70'
                        : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.07]'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full mt-0.5 shrink-0 border border-white/60"
                      style={{ backgroundColor: dotColor, opacity: enabled ? 1 : 0.45 }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white flex items-center gap-1.5">
                          <Icon className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                          <span>{label}</span>
                        </span>
                        <span className="text-[10.5px] font-mono font-bold text-cyan-300 shrink-0">
                          {countText}
                        </span>
                      </div>
                      <div className="text-[10px] text-zinc-400 mt-0.5 truncate">{detail}</div>
                    </div>
                    <span
                      className={`text-[9.5px] font-mono font-black px-1.5 py-0.5 rounded shrink-0 ${
                        enabled ? 'bg-cyan-400 text-black' : 'bg-white/10 text-zinc-400'
                      }`}
                    >
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 3D World Semantic Spline Toggle */}
            <button
              onClick={toggleSemanticOverlay}
              className={`w-full py-2 px-3 rounded-lg text-xs font-bold border flex items-center justify-between transition ${
                showSemanticOverlay
                  ? 'bg-fuchsia-500/20 border-fuchsia-400 text-fuchsia-200'
                  : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" /> 3D 場景語義中心線與路口退縮環
              </span>
              <span className="font-mono text-[10px]">{showSemanticOverlay ? 'ON' : 'OFF'}</span>
            </button>

            {/* Temporary Quick Test Buttons: SkyTrain Station / Hospital Parking / Death Respawn */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => {
                  const net = getProjectedSkyTrainNetwork(activeMap.origin);
                  let best = net.stations[0];
                  let bestD = Infinity;
                  for (const st of net.stations) {
                    const d = Math.hypot(st.x - telemetry.x, st.z - telemetry.z);
                    if (d < bestD) {
                      bestD = d;
                      best = st;
                    }
                  }
                  const entrance = stationLocalToWorld(0, 44.5, best);
                  teleportPlayer(entrance.x, entrance.z, best.yaw + Math.PI, true);
                  setShowWorldMapModal(false);
                  toggle();
                }}
                className="py-2 px-2.5 rounded-lg bg-[#005DAA]/35 hover:bg-[#005DAA]/60 border border-sky-400/50 text-sky-100 text-[11px] font-bold flex items-center justify-center gap-1 transition"
              >
                <TrainFront className="w-3.5 h-3.5" /> 傳送至最近天車站
              </button>
              <button
                onClick={() => {
                  const hosps = getProjectedHospitals(activeMap.origin).filter((h) => h.inCity);
                  let best = hosps[0];
                  let bestD = Infinity;
                  for (const h of hosps) {
                    const d = Math.hypot(h.x - telemetry.x, h.z - telemetry.z);
                    if (d < bestD) {
                      bestD = d;
                      best = h;
                    }
                  }
                  teleportPlayer(best.x, best.z + 17, 0, true);
                  setShowWorldMapModal(false);
                  toggle();
                }}
                className="py-2 px-2.5 rounded-lg bg-red-500/20 hover:bg-red-500/35 border border-red-400/50 text-red-100 text-[11px] font-bold flex items-center justify-center gap-1 transition"
              >
                <Cross className="w-3.5 h-3.5" /> 傳送至最近醫院
              </button>
            </div>

            {/* Temporary Test Action: Trigger Death & Nearest Hospital Respawn */}
            <button
              onClick={() => triggerHospitalRespawn('測試死亡重生')}
              className="w-full py-2 px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/50 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 transition"
            >
              <Skull className="w-3.5 h-3.5" /> 測試死亡並於最近醫院重生
            </button>
          </>
        )}

        {tab === 'nearby' && nearbyInfo && (
          <div className="space-y-3 text-xs">
            {/* Current Road Full Loaded Attributes */}
            <div className="p-3 rounded-lg bg-white/5 border border-white/10 space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">
                目前所在道路資料
              </div>
              {nearbyInfo.closestRoad ? (
                <div className="grid grid-cols-2 gap-y-1 gap-x-2 text-[11px]">
                  <span className="text-zinc-400">街名</span>
                  <span className="font-bold text-white truncate">{nearbyInfo.closestRoad.name}</span>
                  <span className="text-zinc-400">土地用途分區</span>
                  <span className="font-bold text-violet-300 truncate">
                    {telemetry.currentZoningDistrict
                      ? `${telemetry.currentZoningDistrict} · ${telemetry.currentZoningNameZh}`
                      : '載入中...'}
                  </span>
                  <span className="text-zinc-400">限速</span>
                  <span className="font-mono font-bold text-amber-300">
                    {nearbyInfo.closestRoad.speedLimitKmh} km/h
                  </span>
                  <span className="text-zinc-400">等級 / 方向</span>
                  <span className="font-mono text-zinc-200">
                    {nearbyInfo.closestRoad.highway} · {nearbyInfo.closestRoad.oneway ? '單向道' : '雙向道'}
                  </span>
                  <span className="text-zinc-400">車道數 (前/反)</span>
                  <span className="font-mono text-zinc-200">
                    {nearbyInfo.closestRoad.lanes} ({nearbyInfo.closestRoad.lanesForward}/
                    {nearbyInfo.closestRoad.lanesBackward})
                  </span>
                  <span className="text-zinc-400">單車道 / 橋樑</span>
                  <span className="font-mono text-zinc-200">
                    {nearbyInfo.closestRoad.cycleway} · {nearbyInfo.closestRoad.bridge ? '高架橋' : '平面'}
                  </span>
                  <span className="text-zinc-400">人行道狀況 (左/右)</span>
                  <span className="font-mono text-zinc-200">
                    {nearbyInfo.closestRoad.leftSidewalkCondition ?? '-'} /{' '}
                    {nearbyInfo.closestRoad.rightSidewalkCondition ?? '-'}
                  </span>
                </div>
              ) : (
                <div className="text-zinc-400 text-[11px]">附近暫無道路段</div>
              )}
            </div>

            {/* 220m Radius Summary */}
            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="p-2 rounded-lg bg-white/5 border border-white/10">
                <div className="text-base font-black font-mono text-emerald-400">
                  {nearbyInfo.nearSignals}
                </div>
                <div className="text-[10px] text-zinc-400">紅綠燈</div>
              </div>
              <div className="p-2 rounded-lg bg-white/5 border border-white/10">
                <div className="text-base font-black font-mono text-rose-400">
                  {nearbyInfo.nearStops}
                </div>
                <div className="text-[10px] text-zinc-400">STOP 停牌</div>
              </div>
              <div className="p-2 rounded-lg bg-white/5 border border-white/10">
                <div className="text-base font-black font-mono text-sky-400">
                  {nearbyInfo.nearCrosswalks}
                </div>
                <div className="text-[10px] text-zinc-400">斑馬線</div>
              </div>
            </div>

            {/* Nearest Respawn Hospitals */}
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-bold text-rose-300">
                最近重生醫院（死亡後送醫目標）
              </div>
              {nearbyInfo.nearestHospitals.map((h) => (
                <div
                  key={h.id}
                  className="p-2 rounded-lg bg-white/5 border border-white/10 flex items-center justify-between gap-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">{h.chineseName}</div>
                    <div className="text-[10px] text-zinc-400 truncate">{h.address}</div>
                  </div>
                  <span className="font-mono text-[10px] text-rose-300 shrink-0">
                    {h.dist >= 1000 ? `${(h.dist / 1000).toFixed(1)}km` : `${h.dist}m`}
                  </span>
                </div>
              ))}
            </div>

            {/* Nearby Turn Restrictions Details */}
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-bold text-rose-300">
                220m 內禁止左／右轉路口 ({nearbyInfo.turnRestrictions.length})
              </div>
              {nearbyInfo.turnRestrictions.length === 0 ? (
                <div className="p-3 rounded-lg bg-white/5 text-zinc-400 text-[11px]">
                  目前周邊 220m 內無禁止轉向管制路口
                </div>
              ) : (
                nearbyInfo.turnRestrictions.map((tr, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-lg bg-white/5 border border-rose-500/30 space-y-1 text-[11px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white truncate">{tr.name}</span>
                      <span className="font-mono text-[10px] text-zinc-400 shrink-0">{tr.dist}m</span>
                    </div>
                    {tr.left.length > 0 && (
                      <div className="text-[10px] text-rose-300 font-mono">
                        禁左: {tr.left.join(' | ')}
                      </div>
                    )}
                    {tr.right.length > 0 && (
                      <div className="text-[10px] text-amber-300 font-mono">
                        禁右: {tr.right.join(' | ')}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'catalog' && (
          <div className="space-y-2">
            {/* Environment Geometry Summary */}
            <div className="p-2.5 rounded-lg bg-white/5 border border-white/10 text-[11px] space-y-1">
              <div className="font-bold text-cyan-300">環境與基礎資料統計</div>
              <div className="text-zinc-300 font-mono text-[10px] leading-relaxed">
                醫院 {VANCOUVER_HOSPITALS.length} · 水域 {VANCOUVER_WATER_BODIES.length} · 沙灘{' '}
                {VANCOUVER_BEACHES.length} · 公園 {VANCOUVER_PARKS.length}（待接入）· 建築分塊{' '}
                {stats.buildingTiles} 塊（{stats.buildings.toLocaleString()} 棟）· 人行道品質 好:{stats.swGood} /
                中:{stats.swFair} / 差:{stats.swPoor}
              </div>
            </div>

            {STATIC_MAP_CATALOG.map((item) => (
              <div
                key={item.id}
                className="p-2.5 rounded-lg bg-white/[0.04] border border-white/10 space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white">{item.nameZh}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-cyan-300 shrink-0">
                    {item.sizeLabel}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-zinc-400 break-all">{item.path}</div>
                <div className="text-[10.5px] text-zinc-300 leading-snug">{item.recordSummary}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
