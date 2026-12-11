export interface StaticMapDatasetEntry {
  id: string;
  category: 'roads' | 'buildings' | 'regions' | 'environment' | 'raw_source';
  nameZh: string;
  path: string;
  format: string;
  recordSummary: string;
  sizeLabel: string;
  role: 'primary' | 'streaming' | 'fallback' | 'embedded' | 'build_source';
}

/**
 * Unified inventory of all static map datasets currently acquired and integrated
 * into Vancouver City Sim (vancouver-city-sim).
 */
export const STATIC_MAP_CATALOG: StaticMapDatasetEntry[] = [
  {
    id: 'vancouver-city-roads',
    category: 'roads',
    nameZh: '全溫哥華市 1:1 靜態道路網與高程主檔',
    path: '/maps/roads/vancouver-city.json',
    format: 'Packed JSON v5',
    recordSummary:
      '17,858 條道路（1,104 街名 · 52 段真實橋樑/高架橋）· 6,395 路口（983 交通燈 · 5,312 STOP）· 3,762 官方單車徑 · 431 斑馬線 · 8,736 點 1m 等高線地形',
    sizeLabel: '1.61 MB',
    role: 'primary',
  },
  {
    id: 'vancouver-turn-restrictions',
    category: 'roads',
    nameZh: '溫哥華市轉彎限制與專用轉彎道',
    path: '/maps/roads/vancouver-turn-restrictions.json',
    format: 'JSON Array',
    recordSummary: '486 組路口左/右轉限制與 Turn Bay 設定',
    sizeLabel: '54.2 KB',
    role: 'primary',
  },
  {
    id: 'vancouver-buildings-tiles',
    category: 'buildings',
    nameZh: '全溫哥華真實建築物 1km×1km 串流分塊',
    path: '/maps/buildings/index.json + {gx}_{gz}.json',
    format: '137 塊 7-Tuple OBB JSON',
    recordSummary: '153,218 棟真實定位與旋轉角度建築物（1km 網格即時串流）',
    sizeLabel: '5.12 MB (合計)',
    role: 'streaming',
  },
  {
    id: 'point-grey-sector',
    category: 'regions',
    nameZh: 'Point Grey 分區高細節離線備援地圖',
    path: '/maps/regions/point-grey-sector.json',
    format: 'Unpacked RoadMapData JSON',
    recordSummary: '1,238 道路 · 422 路口 · 1,250 建築 · 100 路牌 · 900 人行道段 · 2,496 地形採樣點',
    sizeLabel: '816.9 KB',
    role: 'fallback',
  },
  {
    id: 'vancouver-water-parks',
    category: 'environment',
    nameZh: '溫哥華海域水道與海灘多邊形（公園待導入全城資料）',
    path: 'src/world/data/vancouverWaterParks.ts',
    format: 'TypeScript WGS84 Polygons',
    recordSummary: '5 大海域水道 · 5 處沙灘海濱（預設公園已清除，待接入全溫哥華官方公園資料）',
    sizeLabel: '4.5 KB',
    role: 'embedded',
  },
  {
    id: 'vancouver-zoning',
    category: 'environment',
    nameZh: '溫哥華官方土地用途分區 (Zoning Districts API)',
    path: '/maps/zoning/vancouver-zoning.json + opendata.vancouver.ca API',
    format: '1,637 多邊形 (8 大用途類別)',
    recordSummary:
      '來自 City of Vancouver Open Data zoning-districts-and-labels API，即時驅動 3D 建築風格（玻璃摩天樓、商舖遮雨棚、Gastown 紅磚、3D 斜頂獨立屋、工業波紋倉庫）與地面環境材質',
    sizeLabel: '208.5 KB',
    role: 'primary',
  },
  {
    id: 'vancouver-skytrain',
    category: 'environment',
    nameZh: '溫哥華市天車站、高架路軌與 TransLink 班距頻率',
    path: 'src/world/data/vancouverSkytrain.ts + /api/translink-skytrain',
    format: '20 站 · 3 條路線 (Expo / Millennium / Canada)',
    recordSummary:
      '嚴格限定溫哥華市範圍（終點站：Waterfront / Joyce–Collingwood / VCC–Clark / Rupert / Marine Drive），含售票機、閘機、樓梯月台與 TransLink GTFS-RT V3 API 頻率推算',
    sizeLabel: '12.5 KB',
    role: 'primary',
  },
  {
    id: 'vancouver-hospitals',
    category: 'environment',
    nameZh: '溫哥華市醫院與急症醫療中心（死亡重生點）',
    path: 'public/maps/locations/vancouver-hospitals.geojson',
    format: 'GeoJSON Point (11 處)',
    recordSummary: 'VGH、St. Paul\'s、Mount Saint Joseph、BC Children\'s、Holy Family 及急症中心（死亡後自動於最近醫院重生）',
    sizeLabel: '11.4 KB',
    role: 'primary',
  },
  {
    id: 'vancouver-boundary',
    category: 'environment',
    nameZh: '溫哥華市行政邊界圍欄',
    path: 'src/world/utils/vancouverBoundary.ts',
    format: 'TypeScript Polygon',
    recordSummary: '16 頂點溫哥華市精準邊界（排除 North Van、Burnaby、Richmond）',
    sizeLabel: '3.3 KB',
    role: 'embedded',
  },
  {
    id: 'vancouver-landmarks',
    category: 'environment',
    nameZh: '溫哥華精選地標快速傳送清單',
    path: 'src/services/vancouverOpenData.ts',
    format: 'TypeScript Preset List',
    recordSummary: '10 處代表性溫哥華街區與地標座標（搭配即時 BC Address Geocoder）',
    sizeLabel: '內嵌',
    role: 'embedded',
  },
  {
    id: 'vancouver-fallback-block',
    category: 'regions',
    nameZh: 'Kitsilano 離線微型備援街區',
    path: 'src/world/data/vancouverFallback.ts',
    format: 'TypeScript RoadMapData',
    recordSummary: '16 條道路 · 11 路口 · 20 建築 · 8 輛路邊泊車（零網路即時啟動畫面）',
    sizeLabel: '14.2 KB',
    role: 'fallback',
  },
  {
    id: 'raw-building-footprints',
    category: 'raw_source',
    nameZh: '原始建築物輪廓 GeoJSON（本地封存）',
    path: 'data/sources/BuildingFootprint.geojson',
    format: 'GeoJSON Polygon',
    recordSummary: '154,124 筆官方建築多邊形（因 >100MB 僅留存本地，已編譯為 137 塊串流 JSON）',
    sizeLabel: '116.4 MB',
    role: 'build_source',
  },
  {
    id: 'raw-speed-limits',
    category: 'raw_source',
    nameZh: '原始官方限速路段 GeoJSON',
    path: 'data/sources/TrafficSpeedLimitSegment.geojson',
    format: 'GeoJSON LineString',
    recordSummary: '3,157 條官方 30/40/50/60 km/h 限速段',
    sizeLabel: '850.2 KB',
    role: 'build_source',
  },
  {
    id: 'raw-turn-restrictions',
    category: 'raw_source',
    nameZh: '原始轉彎限制與專用道 GeoJSON',
    path: 'data/sources/TrafficTurnRestriction.geojson',
    format: 'GeoJSON Point',
    recordSummary: '927 筆路口轉彎管制與左/右轉專用道資料',
    sizeLabel: '519.4 KB',
    role: 'build_source',
  },
  {
    id: 'raw-crosswalks',
    category: 'raw_source',
    nameZh: '原始標線斑馬線 GeoJSON',
    path: 'data/sources/TrafficCrosswalk.geojson',
    format: 'GeoJSON Point',
    recordSummary: '432 處官方行人過路線座標',
    sizeLabel: '73.2 KB',
    role: 'build_source',
  },
];
