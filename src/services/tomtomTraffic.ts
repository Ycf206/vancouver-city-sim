import { LatLng } from '../types/map';

export type TrafficPresetId = 'morning_rush' | 'midday' | 'evening_rush' | 'night' | 'tomtom_live';

export interface TrafficFlowState {
  source: 'simulated' | 'tomtom_live';
  presetId: TrafficPresetId;
  /** 0 = empty free-flow, 1 = heavy Vancouver rush-hour congestion */
  congestionRatio: number;
  currentSpeedKmh: number;
  freeFlowSpeedKmh: number;
  /** Derived AI spawner parameters (per PDF Page 2) */
  targetVehicleCount: number;
  aiMaxSpeedKmh: number;
  lastUpdated: string;
  statusMessage: string;
}

const TOMTOM_KEY_STORAGE = 'vds_tomtom_api_key';

export function loadSavedTomTomKey(): string {
  try {
    return localStorage.getItem(TOMTOM_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveTomTomKey(key: string): void {
  try {
    if (key.trim()) localStorage.setItem(TOMTOM_KEY_STORAGE, key.trim());
    else localStorage.removeItem(TOMTOM_KEY_STORAGE);
  } catch {
    // ignore
  }
}

/**
 * Converts TomTom flow parameters (currentSpeed / freeFlowSpeed) into
 * AI vehicle density & max cruise speed as specified in PDF Page 2.
 */
export function deriveTrafficFlow(
  congestionRatio: number,
  freeFlowSpeedKmh = 50,
  source: 'simulated' | 'tomtom_live' = 'simulated',
  presetId: TrafficPresetId = 'midday',
  statusMessage = '使用溫哥華時段車流模擬模型'
): TrafficFlowState {
  const c = Math.max(0, Math.min(1, congestionRatio));
  const currentSpeedKmh = Math.max(12, Math.round(freeFlowSpeedKmh * (1 - c * 0.68)));
  const targetVehicleCount = Math.round(4 + c * 14); // 4 (light) to 18 (heavy rush hour)
  const aiMaxSpeedKmh = Math.max(16, currentSpeedKmh);

  return {
    source,
    presetId,
    congestionRatio: c,
    currentSpeedKmh,
    freeFlowSpeedKmh,
    targetVehicleCount,
    aiMaxSpeedKmh,
    lastUpdated: new Date().toLocaleTimeString(),
    statusMessage,
  };
}

export function getPresetTrafficFlow(presetId: Exclude<TrafficPresetId, 'tomtom_live'>): TrafficFlowState {
  switch (presetId) {
    case 'morning_rush':
      return deriveTrafficFlow(0.75, 50, 'simulated', presetId, '溫哥華早高峰 (08:30) — Broadway 繁忙車流');
    case 'evening_rush':
      return deriveTrafficFlow(0.85, 50, 'simulated', presetId, '溫哥華晚高峰 (17:30) — 高密度緩行車流');
    case 'night':
      return deriveTrafficFlow(0.18, 50, 'simulated', presetId, '溫哥華夜間離峰 (22:00) — 順暢低車流');
    case 'midday':
    default:
      return deriveTrafficFlow(0.45, 50, 'simulated', 'midday', '溫哥華日間平峰 (13:00) — 中等考牌車流');
  }
}

/**
 * Calls TomTom Traffic Flow Segment Data API v4 using the user's free-tier API key
 * (2,500 free non-tile requests/day on TomTom Developer Portal).
 */
export async function fetchTomTomLiveFlow(
  apiKey: string,
  point: LatLng
): Promise<TrafficFlowState> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    throw new Error('請先輸入有效的 TomTom API Key');
  }

  const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${point.lat.toFixed(5)},${point.lng.toFixed(5)}&unit=KMPH&key=${encodeURIComponent(trimmed)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`TomTom API 回傳錯誤 (${res.status})，請確認 API Key 與額度`);
  }
  const data = (await res.json()) as {
    flowSegmentData?: {
      currentSpeed?: number;
      freeFlowSpeed?: number;
      confidence?: number;
    };
  };
  const seg = data.flowSegmentData;
  if (!seg || typeof seg.currentSpeed !== 'number' || typeof seg.freeFlowSpeed !== 'number') {
    throw new Error('TomTom API 回傳格式異常');
  }

  const freeFlow = Math.max(30, seg.freeFlowSpeed);
  const ratio = Math.max(0, Math.min(1, 1 - seg.currentSpeed / freeFlow));
  return deriveTrafficFlow(
    ratio,
    freeFlow,
    'tomtom_live',
    'tomtom_live',
    `TomTom 即時路況：均速 ${Math.round(seg.currentSpeed)} / 暢通 ${Math.round(freeFlow)} km/h (可信度 ${Math.round((seg.confidence ?? 0.9) * 100)}%)`
  );
}
