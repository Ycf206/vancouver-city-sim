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

/**
 * Reads TomTom API Key strictly from build-time environment variable (injected via GitHub Secret
 * TOMTOM_API_KEY -> VITE_TOMTOM_API_KEY) or server-side Cloudflare Pages Function /api/tomtom-flow.
 * Users never need to enter any API key in the UI!
 */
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
  presetId: TrafficPresetId = 'midday',
  statusMessage = '使用溫哥華時段車流模擬模型'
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

interface TomTomFlowResponse {
  flowSegmentData?: {
    currentSpeed?: number;
    freeFlowSpeed?: number;
    confidence?: number;
  };
}

/**
 * Fetches live TomTom Traffic Flow automatically without any UI API key input:
 * 1) First tries Cloudflare Pages Function `/api/tomtom-flow` (uses server-side TOMTOM_API_KEY + 5-min Edge Cache)
 * 2) Falls back to direct TomTom API using GitHub Secret `VITE_TOMTOM_API_KEY` injected at build time
 */
export async function fetchTomTomLiveFlowAuto(point: LatLng): Promise<TrafficFlowState> {
  // Attempt 1: Server-side Cloudflare Pages Function proxy (keeps key hidden & caches at edge!)
  try {
    const proxyRes = await fetch(
      `/api/tomtom-flow?lat=${point.lat.toFixed(5)}&lng=${point.lng.toFixed(5)}`
    );
    if (proxyRes.ok) {
      const contentType = proxyRes.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await proxyRes.json()) as TomTomFlowResponse;
        if (data.flowSegmentData && typeof data.flowSegmentData.currentSpeed === 'number') {
          return parseFlowPayload(data, 'Cloudflare Edge Proxy');
        }
      }
    }
  } catch {
    // Fall through to build-injected GitHub Secret key
  }

  // Attempt 2: Direct TomTom Flow v4 via build-injected GitHub Secret (VITE_TOMTOM_API_KEY)
  const key = ENV_TOMTOM_KEY.trim();
  if (!key) {
    throw new Error(
      '本地預覽未偵測到 TOMTOM_API_KEY（已設定由 GitHub Actions Secret / Cloudflare 環境變數自動注入，部署後即自動啟用即時路況）'
    );
  }

  const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${point.lat.toFixed(5)},${point.lng.toFixed(5)}&unit=KMPH&key=${encodeURIComponent(key)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`TomTom 即時路況連線錯誤 (${res.status})`);
  }
  const data = (await res.json()) as TomTomFlowResponse;
  return parseFlowPayload(data, 'GitHub Secret');
}

function parseFlowPayload(data: TomTomFlowResponse, viaLabel: string): TrafficFlowState {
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
    `TomTom 即時路況 (${viaLabel})：均速 ${Math.round(seg.currentSpeed)} / 暢通 ${Math.round(freeFlow)} km/h (可信度 ${Math.round((seg.confidence ?? 0.9) * 100)}%)`
  );
}
