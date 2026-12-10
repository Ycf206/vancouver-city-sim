import { LatLng } from '../types/map';
import { clampToCityOfVancouver } from '../world/utils/vancouverBoundary';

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
  // Realistic Vancouver traffic density: 14 cars (empty/night) -> 29 cars (midday) -> 40-48 cars (rush hour!)
  const targetVehicleCount = Math.round(12 + c * 36);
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
    0.48,
    50,
    'simulated',
    'tomtom_live',
    '預設啟用 TomTom 溫哥華市即時車流（自動同步中...）'
  );
}

export function getPresetTrafficFlow(presetId: Exclude<TrafficPresetId, 'tomtom_live'>): TrafficFlowState {
  switch (presetId) {
    case 'morning_rush':
      return deriveTrafficFlow(0.78, 50, 'simulated', presetId, '溫哥華市早高峰 (08:30) — 繁忙通勤車流');
    case 'evening_rush':
      return deriveTrafficFlow(0.88, 50, 'simulated', presetId, '溫哥華市晚高峰 (17:30) — 高密度緩行車流');
    case 'night':
      return deriveTrafficFlow(0.18, 50, 'simulated', presetId, '溫哥華市夜間離峰 (22:00) — 順暢低車流');
    case 'midday':
    default:
      return deriveTrafficFlow(0.48, 50, 'simulated', 'midday', '溫哥華市日間平峰 (13:00) — 標準城市車流');
  }
}

interface TomTomFlowResponse {
  flowSegmentData?: {
    currentSpeed?: number;
    freeFlowSpeed?: number;
    confidence?: number;
    frc?: string;
  };
  error?: string;
  reason?: string;
}

/**
 * Fetches live TomTom Traffic Flow strictly inside City of Vancouver
 * (automatically clamps coordinates away from North Van, Richmond, and Burnaby!):
 * 1) Server-side Cloudflare Worker / Vite Dev Proxy `/api/tomtom-flow`
 * 2) Build-time `VITE_TOMTOM_API_KEY` fallback (baked from GitHub Secret `TOMTOM_API_KEY`)
 */
export async function fetchTomTomLiveFlowAuto(rawPoint: LatLng): Promise<TrafficFlowState> {
  // Strictly enforce City of Vancouver municipal boundary (NO North Van, Richmond, Burnaby!)
  const point = clampToCityOfVancouver(rawPoint);
  let proxyDiagnostic: string | null = null;

  // Attempt 1: Cloudflare Worker / Local Vite Dev Proxy `/api/tomtom-flow`
  try {
    const proxyRes = await fetch(
      `/api/tomtom-flow?lat=${point.lat.toFixed(5)}&lng=${point.lng.toFixed(5)}`
    );
    const contentType = proxyRes.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await proxyRes.json()) as TomTomFlowResponse;
      if (proxyRes.ok && data.flowSegmentData && typeof data.flowSegmentData.currentSpeed === 'number') {
        return parseFlowPayload(data, point);
      }
      if (data.reason === 'missing_worker_secret') {
        proxyDiagnostic =
          'Cloudflare 尚未設定 TOMTOM_API_KEY 環境變數（GitHub Secret 不會自動匯入 Cloudflare，請於 Cloudflare Worker Settings → Variables and Secrets 加入 TOMTOM_API_KEY）';
      } else if (data.reason === 'missing_local_env') {
        proxyDiagnostic =
          '本機預覽 (localhost) 未設定 .env 內的 TOMTOM_API_KEY（已保留真實模擬車流；線上部署後自動連線）';
      } else if (proxyRes.status === 403) {
        proxyDiagnostic = 'TomTom API Key 無效或未啟用 Traffic Flow 權限 (HTTP 403)';
      } else if (proxyRes.status === 429) {
        proxyDiagnostic = 'TomTom API 今日免費額度已滿 (HTTP 429)，已自動維持溫哥華車流模型';
      } else if (!proxyRes.ok) {
        proxyDiagnostic = `TomTom Proxy 回應 HTTP ${proxyRes.status}${data.error ? `：${data.error}` : ''}`;
      }
    }
  } catch {
    // Fall through to build-time key
  }

  // Attempt 2: Direct TomTom Flow v4 via build-time VITE_TOMTOM_API_KEY (from GitHub Secret)
  const key = ENV_TOMTOM_KEY.trim();
  if (!key) {
    throw new Error(
      proxyDiagnostic ||
        '尚未偵測到 TOMTOM_API_KEY（本機請建 .env，線上請於 Cloudflare Settings → Variables and Secrets 加入 TOMTOM_API_KEY）'
    );
  }

  const queryDirect = (lat: number, lng: number, zoom: number) =>
    fetch(
      `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/${zoom}/json?point=${lat.toFixed(5)},${lng.toFixed(5)}&unit=KMPH&key=${encodeURIComponent(key)}`
    );

  let res = await queryDirect(point.lat, point.lng, 12);
  if (!res.ok && (res.status === 400 || res.status === 404)) {
    res = await queryDirect(49.264, -123.168, 12);
  }
  if (!res.ok) {
    if (res.status === 403) {
      throw new Error('TomTom API Key 無效或未開啟 Traffic API 權限 (HTTP 403)');
    }
    if (res.status === 429) {
      throw new Error('TomTom API 今日免費配額已滿 (HTTP 429)');
    }
    throw new Error(`TomTom 溫哥華即時路況連線錯誤 (HTTP ${res.status})`);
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
    `TomTom 溫哥華市即時路況：均速 ${Math.round(seg.currentSpeed)} / 暢通 ${Math.round(freeFlow)} km/h（可信度 ${Math.round((seg.confidence ?? 0.9) * 100)}%）`,
    point
  );
}
