import {
  SKYTRAIN_LINES,
  SkyTrainLineId,
} from '../world/data/vancouverSkytrain';

export interface TransLinkLineFrequency {
  headwayMin: number;
  activeTrains: number;
  statusText: string;
}

export interface TransLinkScheduleState {
  source: 'translink_api_live' | 'official_frequency_model';
  fetchedAt: string;
  messageZh: string;
  lines: Record<SkyTrainLineId, TransLinkLineFrequency>;
}

/**
 * Computes realistic TransLink SkyTrain headway frequencies based on current GTA/Vancouver hour
 * combined with live TransLink GTFS Realtime V3 API telemetry when available.
 */
export function deriveFrequencyForHour(
  hoursFloat: number,
  liveState?: TransLinkScheduleState | null
): Record<SkyTrainLineId, TransLinkLineFrequency> {
  const isPeak = (hoursFloat >= 6.5 && hoursFloat <= 9.5) || (hoursFloat >= 15.0 && hoursFloat <= 18.5);
  const isEvening = hoursFloat >= 21.0 || hoursFloat < 6.0;

  const out = {} as Record<SkyTrainLineId, TransLinkLineFrequency>;
  for (const id of ['expo', 'millennium', 'canada'] as SkyTrainLineId[]) {
    const meta = SKYTRAIN_LINES[id];
    const baseHeadway = isPeak
      ? meta.peakHeadwayMin
      : isEvening
        ? meta.eveningHeadwayMin
        : meta.middayHeadwayMin;

    const live = liveState?.source === 'translink_api_live' ? liveState.lines[id] : null;
    const headwayMin = live && live.headwayMin > 0 ? live.headwayMin : baseHeadway;
    out[id] = {
      headwayMin,
      activeTrains: live?.activeTrains ?? (id === 'millennium' ? 2 : 4),
      statusText: isPeak ? '尖峰加密班次' : isEvening ? '夜間班次' : '日間正常班次',
    };
  }
  return out;
}

export function getDefaultTransLinkSchedule(hoursFloat = 10): TransLinkScheduleState {
  return {
    source: 'official_frequency_model',
    fetchedAt: new Date().toISOString(),
    messageZh: '依據 TransLink 官方班距頻率推算',
    lines: deriveFrequencyForHour(hoursFloat),
  };
}

/**
 * Queries `/api/translink-skytrain` (Cloudflare Worker / Vite proxy authenticated with GitHub Secret `TRANSLINK_API`)
 * to retrieve live TransLink GTFS Realtime V3 SkyTrain frequency telemetry, with graceful fallback.
 */
export async function fetchTransLinkSkyTrainSchedule(
  hoursFloat: number
): Promise<TransLinkScheduleState> {
  try {
    const res = await fetch('/api/translink-skytrain', {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        source?: string;
        fetchedAt?: string;
        messageZh?: string;
        lines?: Partial<Record<SkyTrainLineId, { headwayMin?: number; activeTrains?: number; statusText?: string }>>;
      };
      if (data?.lines) {
        const base = deriveFrequencyForHour(hoursFloat);
        const merged = { ...base };
        for (const id of ['expo', 'millennium', 'canada'] as SkyTrainLineId[]) {
          const item = data.lines[id];
          if (item && typeof item.headwayMin === 'number' && item.headwayMin > 0) {
            merged[id] = {
              headwayMin: item.headwayMin,
              activeTrains: item.activeTrains ?? base[id].activeTrains,
              statusText: item.statusText || 'TransLink API 即時頻率',
            };
          }
        }
        return {
          source: data.source === 'translink_api_live' ? 'translink_api_live' : 'official_frequency_model',
          fetchedAt: data.fetchedAt || new Date().toISOString(),
          messageZh: data.messageZh || '已同步 TransLink GTFS Realtime V3 API 班次頻率',
          lines: merged,
        };
      }
    }
  } catch {
    // Fallback smoothly to official TransLink frequency model when offline
  }

  return getDefaultTransLinkSchedule(hoursFloat);
}

/**
 * Estimates next train arrival countdown in real seconds & in-game minutes from frequency headway.
 * Matches the live synchronized 3D train movement loop!
 */
export function computeNextArrivalCountdown(
  lineId: SkyTrainLineId,
  stationIndex: number,
  totalStations: number,
  headwayMin: number,
  nowMs: number
): { nextMinutes: number; nextSeconds: number; inboundMinutes: number } {
  // In GTA time (30x speed), 1 in-game minute = 2 real seconds.
  // So a 3-min headway corresponds to a crisp 6-second real-world cadence (clamped >= 8s for realistic boarding feel)
  const cycleSec = Math.max(10, headwayMin * 3.5);
  const phaseOffset = ((stationIndex * 2.7 + (lineId === 'expo' ? 0 : lineId === 'canada' ? 4 : 7)) % cycleSec);
  const elapsed = (nowMs / 1000 + phaseOffset) % cycleSec;
  const remRealSec = Math.max(0, cycleSec - elapsed);
  const ratio = remRealSec / cycleSec;
  const totalGameSec = Math.round(ratio * headwayMin * 60);
  const nextMinutes = Math.floor(totalGameSec / 60);
  const nextSeconds = totalGameSec % 60;

  const revPhase = (((totalStations - 1 - stationIndex) * 2.7 + 5.1) % cycleSec);
  const revElapsed = (nowMs / 1000 + revPhase) % cycleSec;
  const inboundMinutes = Math.max(1, Math.ceil(((cycleSec - revElapsed) / cycleSec) * headwayMin));

  return { nextMinutes, nextSeconds, inboundMinutes };
}
