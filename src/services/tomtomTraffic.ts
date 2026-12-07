import { LatLng } from '../types/map';
import { clampToCityOfVancouver } from '../utils/vancouverBoundary';

export type TrafficPresetId = 'tomtom_live' | 'morning_rush' | 'midday' | 'evening_rush' | 'night';

export interface TrafficFlowState {
  source: 'simulated' | 'tomtom_live';
  presetId: TrafficPresetId;
  /** 0 = empty free-flow, 1 = heavy Vancouver rush-hour congestion */
  congestionRatio: number;
  currentSpeedKmh: number;
  freeFlowSpeedKmh: number;
  /** Derived AI spawner parameters */
  targetVehicleCount: number;
  aiMaxSpeedKmh: number;
  lastUpdated: string;
  statusMessage: string;
  /** Verified City of Vancouver query coordinate */
  sampledLatLng?: LatLng;
}

const ENV_TOMTOM_KEY: string =
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_TOMTOM_API_KEY) ||
  '';

export function hasBuiltInTomTomKey(): boolean {
  return ENV_TOMTOM_KEY.trim().length > 4;
}

export function deriveTrafficFlow(
  congestionRatio: number,
  freeFlowSpeedKmh = 50,
  source: 'simulated' | 'tomtom_live' = 'simulated',
  presetId: TrafficPresetId = 'tomtom_live',
  statusMessage = '正在連線 TomTom 溫哥華市即時路況...',
  sampledLatLng?: LatLng
): TrafficFlowState {
  const c = Math.max(0, Math.min(1, congestionRatio));
  const currentSpeedKmh = Math.max(12, Math.round(freeFlowSpeedKmh * (1 - c * 0.68)));
  const targetVehicleCount = Math.round(4 + c * 14);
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
    sampledLatLng,
  };
}

/** Default boot state: TomTom Live Vancouver mode while first API call resolves */
export function getInitialTomTomTrafficFlow(): TrafficFlowState {
  return deriveTrafficFlow(
    0.45,
    50,
    'simulated',
    'tomtom_live',
    '預設啟用 TomTom 溫哥華市即時車流（自動同步中...）'
  );
}

export function getPresetTrafficFlow(presetId: Exclude<TrafficPresetId, 'tomtom_live'>): TrafficFlowState {
  switch (presetId) {
    case 'morning_rush':
      return deriveTrafficFlow(0.75, 50, 'simulated', presetId, '溫哥華市早高峰 (08:30) — 繁忙車流');
    case 'evening_rush':
      return deriveTrafficFlow(0.85, 50, 'simulated', presetId, '溫哥華市晚高峰 (17:30) — 高密度緩行車流');
    case 'night':
      return deriveTrafficFlow(0.18, 50, 'simulated', presetId, '溫哥華市夜間離峰 (22:00) — 順暢低車流');
    case 'midday':
    default:
      return deriveTrafficFlow(0.45, 50, 'simulated', 'midday', '溫哥華市日間平峰 (13:00) — 中等考牌車流');
  }
}

interface TomTomFlowResponse {
  flowSegmentData?: {
    currentSpeed?: number;
    freeFlowSpeed?: number;
    confidence?: number;
  };
}

/**
 * Fetches live TomTom Traffic Flow strictly inside City of Vancouver
 * (automatically clamps coordinates away from North Van, Richmond, and Burnaby!):
 * 1) Server-side Cloudflare Worker `/api/tomtom-flow` (uses TOMTOM_API_KEY + 5-min Edge Cache)
 * 2) Build-time `VITE_TOMTOM_API_KEY` fallback when running directly
 */
export async function fetchTomTomLiveFlowAuto(rawPoint: LatLng): Promise<TrafficFlowState> {
  // Strictly enforce City of Vancouver municipal boundary (NO North Van, Richmond, Burnaby!)
  const point = clampToCityOfVancouver(rawPoint);

  // Attempt 1: Cloudflare Worker Edge Proxy `/api/tomtom-flow`
  try {
    const proxyRes = await fetch(
      `/api/tomtom-flow?lat=${point.lat.toFixed(5)}&lng=${point.lng.toFixed(5)}`
    );
    if (proxyRes.ok) {
      const contentType = proxyRes.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await proxyRes.json()) as TomTomFlowResponse;
        if (data.flowSegmentData && typeof data.flowSegmentData.currentSpeed === 'number') {
          return parseFlowPayload(data, point);
        }
      }
    }
  } catch {
    // Fall through to build-time key if running locally
  }

  // Attempt 2: Direct TomTom Flow v4 via build-time VITE_TOMTOM_API_KEY
  const key = ENV_TOMTOM_KEY.trim();
  if (!key) {
    throw new Error('本機預覽模式未連接 TomTom Proxy（部署後將自動啟用溫哥華市 TomTom 即時車流）');
  }

  const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${point.lat.toFixed(5)},${point.lng.toFixed(5)}&unit=KMPH&key=${encodeURIComponent(key)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`TomTom 溫哥華即時路況連線錯誤 (${res.status})`);
  }
  const data = (await res.json()) as TomTomFlowResponse;
  return parseFlowPayload(data, point);
}

function parseFlowPayload(data: TomTomFlowResponse, point: LatLng): TrafficFlowState {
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
    `TomTom 溫哥華市即時路況：均速 ${Math.round(seg.currentSpeed)} / 暢通 ${Math.round(freeFlow)} km/h (可信度 ${Math.round((seg.confidence ?? 0.9) * 100)}%)`,
    point
  );
}
