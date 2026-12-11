import * as THREE from 'three';

export type TimeMode = 'gta_cycle' | 'realtime_local' | 'realtime_vancouver' | 'custom';

/** GTA V / GTA Online standard time speed: 1 in-game minute = 2 real seconds (30x speed, 48 real mins = 24h day) */
export const GTA_TIME_SCALE = 30;

const gtaClock = {
  anchorRealMs: Date.now(),
  anchorGameHours: 10.0,
};

export function getGtaCurrentHours(): number {
  const elapsedSec = Math.max(0, (Date.now() - gtaClock.anchorRealMs) / 1000);
  const raw = gtaClock.anchorGameHours + (elapsedSec * GTA_TIME_SCALE) / 3600;
  return ((raw % 24) + 24) % 24;
}

/** Advances the GTA clock forward (e.g. +4 hours upon hospital discharge after death) */
export function advanceGtaClockHours(deltaHours: number) {
  const cur = getGtaCurrentHours();
  gtaClock.anchorGameHours = (((cur + deltaHours) % 24) + 24) % 24;
  gtaClock.anchorRealMs = Date.now();
}

export interface DayNightLighting {
  hoursFloat: number; // 0 .. 24
  clockText: string; // HH:MM
  phaseLabelZh: string;
  phaseIcon: 'dawn' | 'day' | 'sunset' | 'night';
  /** 0 = bright daytime, 1 = deep night */
  nightFactor: number;
  sunPosition: [number, number, number];
  skyColor: string;
  fogColor: string;
  ambientColor: string;
  ambientIntensity: number;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  dirLightColor: string;
  dirLightIntensity: number;
  skyInclination: number;
  skyAzimuth: number;
  skyTurbidity: number;
  skyRayleigh: number;
  showSkyDome: boolean;
  starOpacity: number;
  lampEmissiveIntensity: number;
  headlightIntensity: number;
}

function lerpHex(hexA: string, hexB: string, t: number): string {
  const cA = new THREE.Color(hexA);
  const cB = new THREE.Color(hexB);
  cA.lerp(cB, Math.max(0, Math.min(1, t)));
  return `#${cA.getHexString()}`;
}

function lerpNum(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  return a + (b - a) * k;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Resolves the current game hour (0..24):
 * - 'gta_cycle' (default): GTA V / GTA Online speed (2 real seconds = 1 game minute, 48 real mins = 24h)
 * - 'realtime_local' / 'realtime_vancouver': Real-world wall clock
 * - 'custom': Manual preview hour
 */
export function resolveWorldHours(timeMode: TimeMode, customHour = 14): {
  hoursFloat: number;
  clockText: string;
} {
  if (timeMode === 'gta_cycle') {
    const wrapped = getGtaCurrentHours();
    const h = Math.floor(wrapped);
    const m = Math.floor((wrapped - h) * 60);
    return {
      hoursFloat: wrapped,
      clockText: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    };
  }

  if (timeMode === 'custom') {
    const wrapped = ((customHour % 24) + 24) % 24;
    const h = Math.floor(wrapped);
    const m = Math.floor((wrapped - h) * 60);
    return {
      hoursFloat: wrapped,
      clockText: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    };
  }

  const now = new Date();
  if (timeMode === 'realtime_vancouver') {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Vancouver',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(now);
      const h = Number(parts.find((p) => p.type === 'hour')?.value ?? now.getHours());
      const m = Number(parts.find((p) => p.type === 'minute')?.value ?? now.getMinutes());
      const s = Number(parts.find((p) => p.type === 'second')?.value ?? now.getSeconds());
      return {
        hoursFloat: h + m / 60 + s / 3600,
        clockText: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      };
    } catch {
      // Fallback to local clock if Intl timezone unavailable
    }
  }

  const h = now.getHours();
  const m = now.getMinutes();
  const s = now.getSeconds();
  return {
    hoursFloat: h + m / 60 + s / 3600,
    clockText: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
  };
}

interface Keyframe {
  h: number;
  sky: string;
  fog: string;
  ambColor: string;
  ambInt: number;
  hemiSky: string;
  hemiGnd: string;
  hemiInt: number;
  dirColor: string;
  dirInt: number;
  night: number;
}

// Smooth 24-hour Pacific Northwest (Vancouver) lighting keyframes (balanced fill so roads & buildings stay legible)
const KEYFRAMES: Keyframe[] = [
  { h: 0.0, sky: '#0a1428', fog: '#101f38', ambColor: '#3a537d', ambInt: 0.56, hemiSky: '#324d80', hemiGnd: '#1b2433', hemiInt: 0.54, dirColor: '#9bc0f0', dirInt: 0.58, night: 1.0 },
  { h: 5.0, sky: '#0f1c36', fog: '#162845', ambColor: '#475f8a', ambInt: 0.58, hemiSky: '#3d588a', hemiGnd: '#202a38', hemiInt: 0.56, dirColor: '#a8c6f0', dirInt: 0.62, night: 0.90 },
  { h: 6.5, sky: '#eba688', fog: '#dfaa94', ambColor: '#f7d5bc', ambInt: 0.72, hemiSky: '#f7c4a3', hemiGnd: '#485a4d', hemiInt: 0.68, dirColor: '#ffc696', dirInt: 1.25, night: 0.30 },
  { h: 8.5, sky: '#a2d0f0', fog: '#c0ddf2', ambColor: '#e8f3fc', ambInt: 0.78, hemiSky: '#c7e8ff', hemiGnd: '#536b55', hemiInt: 0.76, dirColor: '#fff8e6', dirInt: 1.58, night: 0.0 },
  { h: 13.0, sky: '#bce0f6', fog: '#d4e8f7', ambColor: '#edf6fd', ambInt: 0.85, hemiSky: '#d2ecff', hemiGnd: '#586e58', hemiInt: 0.82, dirColor: '#fffdf2', dirInt: 1.75, night: 0.0 },
  { h: 16.5, sky: '#b2d4ec', fog: '#cce0ef', ambColor: '#f4ece2', ambInt: 0.78, hemiSky: '#dceaf9', hemiGnd: '#566452', hemiInt: 0.76, dirColor: '#ffedc9', dirInt: 1.60, night: 0.05 },
  { h: 18.2, sky: '#d98574', fog: '#be7d7b', ambColor: '#f0b698', ambInt: 0.68, hemiSky: '#eda48a', hemiGnd: '#41464d', hemiInt: 0.64, dirColor: '#ffa675', dirInt: 1.22, night: 0.36 },
  { h: 19.6, sky: '#283659', fog: '#243252', ambColor: '#5c6f9c', ambInt: 0.60, hemiSky: '#495f91', hemiGnd: '#232c3d', hemiInt: 0.58, dirColor: '#adc4eb', dirInt: 0.72, night: 0.80 },
  { h: 21.0, sky: '#0c182e', fog: '#12223d', ambColor: '#3f5782', ambInt: 0.56, hemiSky: '#345082', hemiGnd: '#1c2536', hemiInt: 0.54, dirColor: '#9bc0f0', dirInt: 0.60, night: 1.0 },
  { h: 24.0, sky: '#0a1428', fog: '#101f38', ambColor: '#3a537d', ambInt: 0.56, hemiSky: '#324d80', hemiGnd: '#1b2433', hemiInt: 0.54, dirColor: '#9bc0f0', dirInt: 0.58, night: 1.0 },
];

export function computeDayNightLighting(timeMode: TimeMode, customHour = 14): DayNightLighting {
  const { hoursFloat, clockText } = resolveWorldHours(timeMode, customHour);

  let a = KEYFRAMES[0];
  let b = KEYFRAMES[KEYFRAMES.length - 1];
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (hoursFloat >= KEYFRAMES[i].h && hoursFloat <= KEYFRAMES[i + 1].h) {
      a = KEYFRAMES[i];
      b = KEYFRAMES[i + 1];
      break;
    }
  }
  const span = Math.max(0.001, b.h - a.h);
  const t = (hoursFloat - a.h) / span;

  const nightFactor = lerpNum(a.night, b.night, t);
  const skyColor = lerpHex(a.sky, b.sky, t);
  const fogColor = lerpHex(a.fog, b.fog, t);
  const ambientColor = lerpHex(a.ambColor, b.ambColor, t);
  const ambientIntensity = lerpNum(a.ambInt, b.ambInt, t);
  const hemiSkyColor = lerpHex(a.hemiSky, b.hemiSky, t);
  const hemiGroundColor = lerpHex(a.hemiGnd, b.hemiGnd, t);
  const hemiIntensity = lerpNum(a.hemiInt, b.hemiInt, t);
  const dirLightColor = lerpHex(a.dirColor, b.dirColor, t);
  const dirLightIntensity = lerpNum(a.dirInt, b.dirInt, t);

  // Sun arc from 06:00 (East +X) to 18:30 (West -X); moonlight overhead at night
  const dayArc = (hoursFloat - 6.0) / 12.5; // 0..1 across daylight
  let sunX = 120;
  let sunY = 74;
  let sunZ = -90;
  if (dayArc >= -0.05 && dayArc <= 1.05) {
    const angle = dayArc * Math.PI;
    sunX = Math.cos(angle) * 180;
    sunY = Math.max(6, Math.sin(angle) * 145);
    sunZ = -85;
  } else {
    // High cool moonlight angle so shadows remain soft and streets legible at night
    sunX = -70;
    sunY = 115;
    sunZ = -65;
  }

  let phaseLabelZh = '日間';
  let phaseIcon: DayNightLighting['phaseIcon'] = 'day';
  if (hoursFloat >= 5.5 && hoursFloat < 8.0) {
    phaseLabelZh = '清晨';
    phaseIcon = 'dawn';
  } else if (hoursFloat >= 8.0 && hoursFloat < 12.0) {
    phaseLabelZh = '上午';
    phaseIcon = 'day';
  } else if (hoursFloat >= 12.0 && hoursFloat < 16.5) {
    phaseLabelZh = '午後';
    phaseIcon = 'day';
  } else if (hoursFloat >= 16.5 && hoursFloat < 19.3) {
    phaseLabelZh = '黃昏';
    phaseIcon = 'sunset';
  } else if (hoursFloat >= 19.3 && hoursFloat < 22.5) {
    phaseLabelZh = '夜晚';
    phaseIcon = 'night';
  } else {
    phaseLabelZh = '深夜';
    phaseIcon = 'night';
  }

  const starOpacity = smoothstep(0.42, 0.85, nightFactor);
  const lampEmissiveIntensity = lerpNum(0.35, 3.4, smoothstep(0.25, 0.72, nightFactor));
  const headlightIntensity = lerpNum(0.0, 2.8, smoothstep(0.30, 0.75, nightFactor));

  return {
    hoursFloat,
    clockText,
    phaseLabelZh,
    phaseIcon,
    nightFactor,
    sunPosition: [sunX, sunY, sunZ],
    skyColor,
    fogColor,
    ambientColor,
    ambientIntensity,
    hemiSkyColor,
    hemiGroundColor,
    hemiIntensity,
    dirLightColor,
    dirLightIntensity,
    skyInclination: lerpNum(0.48, 0.52, nightFactor),
    skyAzimuth: lerpNum(0.18, 0.34, Math.max(0, Math.min(1, dayArc))),
    skyTurbidity: lerpNum(3.4, 8.5, smoothstep(0.05, 0.45, nightFactor)),
    skyRayleigh: lerpNum(1.05, 2.2, smoothstep(0.05, 0.45, nightFactor)),
    showSkyDome: nightFactor < 0.72,
    starOpacity,
    lampEmissiveIntensity,
    headlightIntensity,
  };
}
