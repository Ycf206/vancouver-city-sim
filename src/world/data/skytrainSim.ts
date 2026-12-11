import {
  getSkyTrainTrackDeckY,
  ProjectedSkyTrainLine,
  ProjectedSkyTrainNetwork,
  sampleSkyTrainLineAt,
  SKYTRAIN_TRACK_OFFSET,
  SkyTrainLineId,
} from './vancouverSkytrain';

export type TrainDoorPhase = 'cruising' | 'doors_opening' | 'boarding' | 'doors_closing';

export interface LiveSkyTrainState {
  id: string;
  lineId: SkyTrainLineId;
  lineColor: string;
  lineNameZh: string;
  trainIndex: number;
  direction: 1 | -1; // +1 = A -> B (Track -4.85m), -1 = B -> A (Track +4.85m)
  trackSide: -1 | 1;
  x: number;
  y: number;
  z: number;
  rotY: number;
  /** Smooth slope pitch matching hilly Vancouver elevated guideways (radians) */
  pitch: number;
  speedMs: number;
  phase: TrainDoorPhase;
  /** 0 = fully closed, 1 = wide open sliding doors */
  doorOpenRatio: number;
  /** Non-null when stopped at a station platform */
  stoppedStationId: string | null;
  stoppedStationNameZh: string;
  nextStationId: string;
  nextStationNameZh: string;
  terminusNameEn: string;
  /** Remaining dwell seconds while stopped at a station */
  dwellRemainingSec: number;
  /** Current timeline position within the full round-trip loop */
  loopTimeSec: number;
  totalLoopSec: number;
}

interface LineTimelineSegment {
  kind: 'dwell' | 'travel';
  direction: 1 | -1;
  startTime: number;
  endTime: number;
  stationIdx: number;
  nextStationIdx: number;
  startDist: number;
  endDist: number;
}

interface BuiltLineTimeline {
  line: ProjectedSkyTrainLine;
  segments: LineTimelineSegment[];
  totalLoopSec: number;
  /** Arrival times (seconds within round-trip loop) at each station index for dir +1 and dir -1 */
  stationArrivalsFwd: number[];
  stationArrivalsRev: number[];
}

const STATION_DWELL_SEC = 10.5;
const DOOR_ANIM_SEC = 1.25;
const CRUISE_SPEED_MS = 23.0;

const timelineCache = new WeakMap<ProjectedSkyTrainLine, BuiltLineTimeline>();

export function getLineTimeline(line: ProjectedSkyTrainLine): BuiltLineTimeline {
  const cached = timelineCache.get(line);
  if (cached) return cached;

  const segments: LineTimelineSegment[] = [];
  const n = line.stations.length;
  const stationArrivalsFwd = new Array<number>(n).fill(0);
  const stationArrivalsRev = new Array<number>(n).fill(0);
  let t = 0;

  // Forward journey: station 0 -> station n-1 (dir +1)
  for (let i = 0; i < n; i++) {
    stationArrivalsFwd[i] = t;
    const dwellEnd = t + STATION_DWELL_SEC;
    segments.push({
      kind: 'dwell',
      direction: i === n - 1 ? -1 : 1,
      startTime: t,
      endTime: dwellEnd,
      stationIdx: i,
      nextStationIdx: i < n - 1 ? i + 1 : Math.max(0, i - 1),
      startDist: line.cumDist[i],
      endDist: line.cumDist[i],
    });
    t = dwellEnd;

    if (i < n - 1) {
      const segDist = Math.max(60, line.cumDist[i + 1] - line.cumDist[i]);
      const travelSec = Math.max(10, segDist / CRUISE_SPEED_MS + 4.0);
      segments.push({
        kind: 'travel',
        direction: 1,
        startTime: t,
        endTime: t + travelSec,
        stationIdx: i,
        nextStationIdx: i + 1,
        startDist: line.cumDist[i],
        endDist: line.cumDist[i + 1],
      });
      t += travelSec;
    }
  }

  // Reverse journey: station n-1 -> station 0 (dir -1, skipping duplicate terminus dwell at n-1 & 0)
  stationArrivalsRev[n - 1] = stationArrivalsFwd[n - 1];
  for (let i = n - 1; i > 0; i--) {
    const segDist = Math.max(60, line.cumDist[i] - line.cumDist[i - 1]);
    const travelSec = Math.max(10, segDist / CRUISE_SPEED_MS + 4.0);
    segments.push({
      kind: 'travel',
      direction: -1,
      startTime: t,
      endTime: t + travelSec,
      stationIdx: i,
      nextStationIdx: i - 1,
      startDist: line.cumDist[i],
      endDist: line.cumDist[i - 1],
    });
    t += travelSec;

    stationArrivalsRev[i - 1] = t;
    if (i - 1 > 0) {
      const dwellEnd = t + STATION_DWELL_SEC;
      segments.push({
        kind: 'dwell',
        direction: -1,
        startTime: t,
        endTime: dwellEnd,
        stationIdx: i - 1,
        nextStationIdx: i - 2,
        startDist: line.cumDist[i - 1],
        endDist: line.cumDist[i - 1],
      });
      t = dwellEnd;
    }
  }

  const built: BuiltLineTimeline = {
    line,
    segments,
    totalLoopSec: Math.max(30, t),
    stationArrivalsFwd,
    stationArrivalsRev,
  };
  timelineCache.set(line, built);
  return built;
}

/**
 * Evaluates a single SkyTrain's exact world position, speed, station stop status,
 * and sliding door animation ratio at `simTimeSec`!
 */
export function evaluateTrainAtTime(
  timeline: BuiltLineTimeline,
  trainIndex: number,
  totalTrains: number,
  simTimeSec: number,
  slopeMult: number
): LiveSkyTrainState {
  const { line, segments, totalLoopSec } = timeline;
  const phaseOffset = (trainIndex / Math.max(1, totalTrains)) * totalLoopSec;
  const loopT = ((simTimeSec + phaseOffset) % totalLoopSec + totalLoopSec) % totalLoopSec;

  let activeSeg = segments[0];
  for (let i = 0; i < segments.length; i++) {
    if (loopT >= segments[i].startTime && loopT <= segments[i].endTime) {
      activeSeg = segments[i];
      break;
    }
  }

  const segDur = Math.max(0.001, activeSeg.endTime - activeSeg.startTime);
  const localT = loopT - activeSeg.startTime;
  const u = Math.max(0, Math.min(1, localT / segDur));

  let dist = activeSeg.startDist;
  let speedMs = 0;
  let phase: TrainDoorPhase = 'cruising';
  let doorOpenRatio = 0;
  let stoppedStationId: string | null = null;
  let stoppedStationNameZh = '';
  let dwellRemainingSec = 0;

  if (activeSeg.kind === 'dwell') {
    dist = activeSeg.startDist;
    speedMs = 0;
    dwellRemainingSec = Math.max(0, activeSeg.endTime - loopT);
    const st = line.stations[activeSeg.stationIdx];
    stoppedStationId = st.id;
    stoppedStationNameZh = st.nameZh;

    if (localT < DOOR_ANIM_SEC) {
      phase = 'doors_opening';
      doorOpenRatio = localT / DOOR_ANIM_SEC;
    } else if (localT > segDur - DOOR_ANIM_SEC) {
      phase = 'doors_closing';
      doorOpenRatio = Math.max(0, (segDur - localT) / DOOR_ANIM_SEC);
    } else {
      phase = 'boarding';
      doorOpenRatio = 1;
    }
  } else {
    // Smooth cosine ease-in / ease-out acceleration & braking between stations!
    const smoothU = 0.5 - 0.5 * Math.cos(u * Math.PI);
    const derivU = 0.5 * Math.PI * Math.sin(u * Math.PI);
    dist = activeSeg.startDist + (activeSeg.endDist - activeSeg.startDist) * smoothU;
    speedMs = (Math.abs(activeSeg.endDist - activeSeg.startDist) * derivU) / segDur;
    phase = 'cruising';
    doorOpenRatio = 0;
  }

  const sample = sampleSkyTrainLineAt(line, dist);
  const trackSide: -1 | 1 = activeSeg.direction === 1 ? -1 : 1;
  // Offset perpendicularly onto the exact twin track lane (-4.85m or +4.85m) matching station island platforms!
  // Note: sampleSkyTrainLineAt returns rotY = atan2(-dx, -dz) so forward = (-sin(rotY), -cos(rotY)),
  // while station.yaw = atan2(dx, dz) = rotY + PI (so station local +X = (cos(yaw), -sin(yaw)) = (-cos(rotY), sin(rotY))).
  const stYaw = sample.rotY + Math.PI;
  const sideX = Math.cos(stYaw) * SKYTRAIN_TRACK_OFFSET * trackSide;
  const sideZ = -Math.sin(stYaw) * SKYTRAIN_TRACK_OFFSET * trackSide;

  const wx = sample.x + sideX;
  const wz = sample.z + sideZ;
  const deckY = getSkyTrainTrackDeckY(line, sample.segIdx, sample.segT, slopeMult, sample.x, sample.z);
  const wy = deckY + 1.53; // Floor (-1.13) sits cleanly at deckY + 0.40 (~0.25m flush with platform!)
  const rotY = activeSeg.direction === 1 ? sample.rotY : sample.rotY + Math.PI;

  // Compute smooth forward slope pitch along the elevated track (0 while level at station platforms!)
  let pitch = 0;
  if (activeSeg.kind === 'travel') {
    const aheadDist = Math.max(0, Math.min(line.totalLengthMeters, dist + activeSeg.direction * 9));
    const behindDist = Math.max(0, Math.min(line.totalLengthMeters, dist - activeSeg.direction * 9));
    const sA = sampleSkyTrainLineAt(line, aheadDist);
    const sB = sampleSkyTrainLineAt(line, behindDist);
    const yA = getSkyTrainTrackDeckY(line, sA.segIdx, sA.segT, slopeMult, sA.x, sA.z);
    const yB = getSkyTrainTrackDeckY(line, sB.segIdx, sB.segT, slopeMult, sB.x, sB.z);
    const span = Math.max(1, Math.abs(aheadDist - behindDist));
    pitch = Math.atan2(yA - yB, span);
  }

  const nextSt = line.stations[activeSeg.nextStationIdx];
  const terminusNameEn =
    activeSeg.direction === 1 ? line.meta.terminusB : line.meta.terminusA;

  return {
    id: `${line.id}_t${trainIndex}`,
    lineId: line.id,
    lineColor: line.meta.color,
    lineNameZh: line.meta.nameZh,
    trainIndex,
    direction: activeSeg.direction,
    trackSide,
    x: wx,
    y: wy,
    z: wz,
    rotY,
    pitch,
    speedMs,
    phase,
    doorOpenRatio,
    stoppedStationId,
    stoppedStationNameZh,
    nextStationId: nextSt.id,
    nextStationNameZh: nextSt.nameZh,
    terminusNameEn,
    dwellRemainingSec,
    loopTimeSec: loopT,
    totalLoopSec,
  };
}

export interface StationBoardRow {
  lineId: SkyTrainLineId;
  lineColor: string;
  destination: string;
  etaSec: number;
  boardingNow: boolean;
  doorsClosing: boolean;
  headwayMin: number;
}

/**
 * Computes live synchronized arrival rows directly from the actual 3D trains currently running on the network,
 * powering every station's 3D Digital Arrival Information Display Board!
 */
export function computeLiveStationBoardRows(
  stationId: string,
  network: ProjectedSkyTrainNetwork,
  simTimeSec: number,
  trainCounts: Record<SkyTrainLineId, number>,
  headways: Record<SkyTrainLineId, number>
): StationBoardRow[] {
  const st = network.stationById.get(stationId);
  if (!st) return [];

  const rows: StationBoardRow[] = [];
  for (const lineId of st.lines) {
    const line = network.lines.find((l) => l.id === lineId);
    if (!line) continue;
    const stIdx = line.stations.findIndex((s) => s.id === stationId);
    if (stIdx < 0) continue;

    const tl = getLineTimeline(line);
    const count = Math.max(2, trainCounts[lineId] || 4);
    const headwayMin = headways[lineId] || line.meta.middayHeadwayMin;

    const findBestForDir = (targetArrival: number, destLabel: string) => {
      let bestEta = Infinity;
      let boardingNow = false;
      let doorsClosing = false;

      for (let ti = 0; ti < count; ti++) {
        const phaseOffset = (ti / count) * tl.totalLoopSec;
        const loopT = ((simTimeSec + phaseOffset) % tl.totalLoopSec + tl.totalLoopSec) % tl.totalLoopSec;
        const sinceArr = ((loopT - targetArrival) % tl.totalLoopSec + tl.totalLoopSec) % tl.totalLoopSec;

        if (sinceArr < STATION_DWELL_SEC) {
          bestEta = 0;
          boardingNow = true;
          doorsClosing = sinceArr > STATION_DWELL_SEC - DOOR_ANIM_SEC;
          break;
        }
        const untilArr = tl.totalLoopSec - sinceArr;
        if (untilArr < bestEta) bestEta = untilArr;
      }

      rows.push({
        lineId,
        lineColor: line.meta.color,
        destination: destLabel,
        etaSec: Math.round(bestEta),
        boardingNow,
        doorsClosing,
        headwayMin,
      });
    };

    // Outbound direction (toward Terminus B) if not already at Terminus B
    if (stIdx < line.stations.length - 1) {
      findBestForDir(tl.stationArrivalsFwd[stIdx], line.meta.terminusB);
    }
    // Inbound direction (toward Terminus A) if not already at Terminus A
    if (stIdx > 0) {
      findBestForDir(tl.stationArrivalsRev[stIdx], line.meta.terminusA);
    }
  }

  return rows.slice(0, 4);
}
