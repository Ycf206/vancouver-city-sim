import * as THREE from 'three';
import { CyclewayType, RoadClass } from '../types/map';

const textureCache = new Map<string, THREE.CanvasTexture>();

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatWrap = false,
  anisotropy = 16
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  if (repeatWrap) {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  } else {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Deterministic pseudo-random helper so asphalt grain stays consistent across reloads
 */
function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function drawAsphaltNoise(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  baseColor = '#2d323a'
) {
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, w, h);

  const rand = seededRandom(4207);
  for (let i = 0; i < 16000; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const v = Math.floor(34 + rand() * 34);
    ctx.fillStyle = `rgba(${v}, ${v + 2}, ${v + 6}, ${0.22 + rand() * 0.25})`;
    const sz = 1 + rand() * 2.2;
    ctx.fillRect(x, y, sz, sz);
  }
  // Subtle tire wear tracks
  ctx.fillStyle = 'rgba(18, 20, 24, 0.14)';
  ctx.fillRect(w * 0.2, 0, w * 0.12, h);
  ctx.fillRect(w * 0.68, 0, w * 0.12, h);
}

export interface RoadTextureParams {
  highway: RoadClass;
  oneway: boolean;
  lanes: number;
  lanesForward: number;
  lanesBackward: number;
  laneWidth?: number;
  cycleway: CyclewayType;
}

/**
 * Dynamically generates a sharp 1024x1024 HTML5 Canvas road texture
 * representing 18 meters of longitudinal roadway (2 Vancouver 3m dash + 6m gap cycles).
 * Uses EXACT metric bike-lane width ratios matching `getRoadWidth()` so every painted lane
 * aligns to 0.00m with AI cars, turn arrows, and ICBC lane checks across 1..6 lanes!
 */
export function getRoadTexture(params: RoadTextureParams): THREE.CanvasTexture {
  const lw = params.laneWidth ?? (params.lanes >= 5 ? 3.15 : params.highway === 'residential' ? 3.5 : 3.25);
  const key = `road_${params.highway}_${params.oneway}_${params.lanes}_${params.lanesForward}_${params.lanesBackward}_${lw.toFixed(2)}_${params.cycleway}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  drawAsphaltNoise(ctx, size, size, params.highway === 'residential' ? '#363b44' : '#2b3038');

  const hasBike = params.cycleway === 'lane' || params.cycleway === 'protected';
  const bikeSideMeters = hasBike ? (params.oneway ? 1.5 : 1.3) : 0;
  const bikeExtraMeters = hasBike ? (params.oneway ? 1.5 : 2.6) : 0;
  const totalMeters = Math.max(3.2, params.lanes * lw + bikeExtraMeters);
  const bikeWidthRatio = hasBike ? bikeSideMeters / totalMeters : 0;

  // Left & Right bike lanes (two-way gets green bike strip on both outer edges; one-way on right edge)
  const leftEdge = hasBike && !params.oneway ? bikeWidthRatio : 0;
  const rightEdge = hasBike ? 1 - bikeWidthRatio : 1;
  const driveSpan = rightEdge - leftEdge;

  if (hasBike) {
    // Draw green Vancouver bike lane(s)
    const drawBikeStrip = (uStart: number, uEnd: number, pointingUp: boolean) => {
      const x = uStart * size;
      const bw = (uEnd - uStart) * size;
      ctx.fillStyle = '#15803d';
      ctx.fillRect(x, 0, bw, size);
      // Subtle green grain overlay
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (let y = 0; y < size; y += 64) {
        ctx.fillRect(x, y, bw, 2);
      }
      // White bicycle diamond + directional chevron stencil
      const cx = x + bw / 2;
      ctx.save();
      ctx.translate(cx, size * 0.5);
      if (!pointingUp) ctx.rotate(Math.PI);
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = 4;
      // Diamond (Vancouver HOV / Bike Lane diamond)
      ctx.beginPath();
      ctx.moveTo(0, -165);
      ctx.lineTo(20, -130);
      ctx.lineTo(0, -95);
      ctx.lineTo(-20, -130);
      ctx.closePath();
      ctx.stroke();
      // Simple bicycle icon
      ctx.beginPath();
      ctx.arc(0, 42, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -16, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 42);
      ctx.lineTo(0, -16);
      ctx.moveTo(-14, -8);
      ctx.lineTo(14, -8);
      ctx.stroke();
      // Arrow head
      ctx.beginPath();
      ctx.moveTo(0, -68);
      ctx.lineTo(-14, -46);
      ctx.lineTo(14, -46);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    drawBikeStrip(rightEdge, 1.0, true);
    if (!params.oneway) {
      drawBikeStrip(0.0, leftEdge, false);
    }
  }

  // Outer edge solid white curb lines (U ≈ 0.035 / 0.965 or at bike lane boundary)
  ctx.fillStyle = '#f1f5f9';
  const lineW = Math.max(8, Math.round(size * 0.011));
  if (params.highway !== 'residential') {
    const leftLineX = (leftEdge + 0.018) * size;
    const rightLineX = (rightEdge - 0.018) * size - lineW;
    ctx.fillRect(leftLineX, 0, lineW, size);
    ctx.fillRect(rightLineX, 0, lineW, size);
  } else {
    // Subtle curb gutter shading on residential street
    ctx.fillStyle = 'rgba(226, 232, 240, 0.18)';
    ctx.fillRect(0, 0, size * 0.025, size);
    ctx.fillRect(size * 0.975, 0, size * 0.025, size);
  }

  // Center line & lane dividers
  const totalVehicleLanes = Math.max(1, params.lanes);
  if (!params.oneway && params.highway !== 'residential') {
    // Double Solid Yellow (#F5B041) between backward & forward lanes
    const splitRatio = params.lanesBackward / totalVehicleLanes;
    const centerU = leftEdge + driveSpan * splitRatio;
    const centerX = centerU * size;
    const yellowW = Math.max(9, Math.round(size * 0.012));
    const yellowGap = Math.max(7, Math.round(size * 0.009));

    ctx.fillStyle = '#F5B041';
    ctx.fillRect(centerX - yellowGap / 2 - yellowW, 0, yellowW, size);
    ctx.fillRect(centerX + yellowGap / 2, 0, yellowW, size);

    // Dashed White lane dividers within same direction (3m dash, 6m gap -> 1/3 solid in 9m cycle -> 2 cycles in 18m tile)
    ctx.fillStyle = '#f8fafc';
    const dashLen = size / 6; // 3m out of 18m
    const cycleLen = size / 2; // 9m out of 18m

    // Backward side internal dividers
    for (let i = 1; i < params.lanesBackward; i++) {
      const u = leftEdge + driveSpan * (i / totalVehicleLanes);
      const x = u * size - lineW / 2;
      for (let c = 0; c < 2; c++) {
        ctx.fillRect(x, c * cycleLen + 40, lineW, dashLen);
      }
    }
    // Forward side internal dividers
    for (let i = 1; i < params.lanesForward; i++) {
      const u = leftEdge + driveSpan * ((params.lanesBackward + i) / totalVehicleLanes);
      const x = u * size - lineW / 2;
      for (let c = 0; c < 2; c++) {
        ctx.fillRect(x, c * cycleLen + 40, lineW, dashLen);
      }
    }
  } else if (params.oneway && totalVehicleLanes > 1) {
    // One-way: dashed white dividers between all lanes
    ctx.fillStyle = '#f8fafc';
    const dashLen = size / 6;
    const cycleLen = size / 2;
    for (let i = 1; i < totalVehicleLanes; i++) {
      const u = leftEdge + driveSpan * (i / totalVehicleLanes);
      const x = u * size - lineW / 2;
      for (let c = 0; c < 2; c++) {
        ctx.fillRect(x, c * cycleLen + 40, lineW, dashLen);
      }
    }
  }

  const tex = finalizeTexture(canvas, true, 16);
  textureCache.set(key, tex);
  return tex;
}

export function getIntersectionAsphaltTexture(): THREE.CanvasTexture {
  const key = 'intersection_asphalt';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  drawAsphaltNoise(ctx, size, size, '#2b3038');
  const tex = finalizeTexture(canvas, true, 8);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  textureCache.set(key, tex);
  return tex;
}

export function getCrosswalkTexture(): THREE.CanvasTexture {
  const key = 'decal_crosswalk';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Vancouver zebra ladder crosswalk stripes
  ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
  const stripeCount = 8;
  const step = w / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillRect(i * step + step * 0.2, 24, step * 0.56, h - 48);
  }
  const tex = finalizeTexture(canvas, false, 8);
  textureCache.set(key, tex);
  return tex;
}

export function getStopLineTexture(): THREE.CanvasTexture {
  const key = 'decal_stop_line';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.fillRect(6, 16, w - 12, h - 32);
  const tex = finalizeTexture(canvas, false, 8);
  textureCache.set(key, tex);
  return tex;
}

/** Bold white "STOP" pavement stencil painted behind Stop Bars at STOP-sign intersections */
export function getStopPavementTextTexture(): THREE.CanvasTexture {
  const key = 'decal_stop_pavement_text';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.font = '900 160px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('STOP', w / 2, h / 2 + 6);
  const tex = finalizeTexture(canvas, false, 8);
  textureCache.set(key, tex);
  return tex;
}

export function getTurnArrowTexture(type: 'left' | 'straight' | 'right'): THREE.CanvasTexture {
  const key = `decal_arrow_${type}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)';
  ctx.lineWidth = 24;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';

  if (type === 'straight') {
    ctx.fillRect(114, 82, 28, 150);
    ctx.beginPath();
    ctx.moveTo(128, 24);
    ctx.lineTo(74, 96);
    ctx.lineTo(182, 96);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'left') {
    ctx.beginPath();
    ctx.moveTo(154, 232);
    ctx.lineTo(154, 118);
    ctx.quadraticCurveTo(154, 86, 118, 86);
    ctx.lineTo(78, 86);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(28, 86);
    ctx.lineTo(94, 42);
    ctx.lineTo(94, 130);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(102, 232);
    ctx.lineTo(102, 118);
    ctx.quadraticCurveTo(102, 86, 138, 86);
    ctx.lineTo(178, 86);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(228, 86);
    ctx.lineTo(162, 42);
    ctx.lineTo(162, 130);
    ctx.closePath();
    ctx.fill();
  }

  const tex = finalizeTexture(canvas, false, 8);
  textureCache.set(key, tex);
  return tex;
}

/**
 * Iconic City of Vancouver Green Street Name Sign
 */
export function getVancouverStreetSignTexture(streetName: string): THREE.CanvasTexture {
  const key = `sign_vancouver_${streetName}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#006847'; // Official Vancouver green
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 52px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(streetName.toUpperCase(), w / 2, h / 2 + 2, w - 44);

  const tex = finalizeTexture(canvas, false, 8);
  textureCache.set(key, tex);
  return tex;
}

export function getStopSignTexture(): THREE.CanvasTexture {
  const key = 'sign_stop';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const drawOctagon = (r: number, color: string) => {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) * Math.PI) / 4;
      const x = size / 2 + Math.cos(a) * r;
      const y = size / 2 + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };

  drawOctagon(124, '#ffffff');
  drawOctagon(116, '#dc2626');

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 68px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('STOP', size / 2, size / 2 + 4);

  const tex = finalizeTexture(canvas, false, 8);
  textureCache.set(key, tex);
  return tex;
}

export function getSpeedLimitSignTexture(limit: number): THREE.CanvasTexture {
  const key = `sign_speed_${limit}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const w = 192;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 28px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('MAXIMUM', w / 2, 66);
  ctx.font = 'bold 94px Arial, sans-serif';
  ctx.fillText(String(limit), w / 2, 168);
  ctx.font = 'bold 22px Arial, sans-serif';
  ctx.fillText('km/h', w / 2, 218);

  const tex = finalizeTexture(canvas, false, 8);
  textureCache.set(key, tex);
  return tex;
}

/**
 * Authentic BC/Vancouver Road Signs: MERGE, ONE WAY, SCHOOL ZONE 30, PEDESTRIAN CROSSING, YIELD
 */
export function getBCRoadSignTexture(
  kind:
    | 'merge'
    | 'one_way'
    | 'school_zone'
    | 'pedestrian_crossing'
    | 'yield'
    | 'no_left_turn'
    | 'no_right_turn'
    | 'no_right_on_red'
): THREE.CanvasTexture {
  const key = `bc_sign_${kind}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  if (kind === 'no_left_turn' || kind === 'no_right_turn' || kind === 'no_right_on_red') {
    // Official BC White Regulatory Prohibition Sign (Red circle + diagonal slash over turn arrow!)
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(14, 14, size - 28, size - 28);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 8;
    ctx.strokeRect(18, 18, size - 36, size - 36);

    const cy = kind === 'no_right_on_red' ? 104 : 128;
    const isLeft = kind === 'no_left_turn';

    // Black turn arrow
    ctx.strokeStyle = '#0f172a';
    ctx.fillStyle = '#0f172a';
    ctx.lineWidth = 18;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(isLeft ? 152 : 104, cy + 56);
    ctx.lineTo(isLeft ? 152 : 104, cy - 8);
    ctx.quadraticCurveTo(isLeft ? 152 : 104, cy - 28, isLeft ? 128 : 128, cy - 28);
    ctx.lineTo(isLeft ? 98 : 158, cy - 28);
    ctx.stroke();

    ctx.beginPath();
    if (isLeft) {
      ctx.moveTo(64, cy - 28);
      ctx.lineTo(106, cy - 54);
      ctx.lineTo(106, cy - 2);
    } else {
      ctx.moveTo(192, cy - 28);
      ctx.lineTo(150, cy - 54);
      ctx.lineTo(150, cy - 2);
    }
    ctx.closePath();
    ctx.fill();

    // Red prohibition circle & diagonal slash
    const r = kind === 'no_right_on_red' ? 68 : 80;
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(128, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(128 - r * 0.72, cy - r * 0.72);
    ctx.lineTo(128 + r * 0.72, cy + r * 0.72);
    ctx.stroke();

    if (kind === 'no_right_on_red') {
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(28, 184, size - 56, 42);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ON RED', 128, 206);
    }

    const tex = finalizeTexture(canvas, false, 8);
    textureCache.set(key, tex);
    return tex;
  }

  if (kind === 'merge' || kind === 'pedestrian_crossing') {
    // Yellow/Lime Diamond Warning Sign
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = kind === 'pedestrian_crossing' ? '#d9f99d' : '#facc15';
    ctx.fillRect(-84, -84, 168, 168);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 10;
    ctx.strokeRect(-76, -76, 152, 152);
    ctx.restore();

    ctx.strokeStyle = '#0f172a';
    ctx.fillStyle = '#0f172a';
    if (kind === 'merge') {
      // Classic Merging Traffic Arrows
      ctx.lineWidth = 16;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(116, 200);
      ctx.lineTo(116, 76);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(116, 48);
      ctx.lineTo(90, 92);
      ctx.lineTo(142, 92);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(164, 184);
      ctx.quadraticCurveTo(162, 134, 120, 108);
      ctx.stroke();
    } else {
      // Walking Pedestrian Icon
      ctx.beginPath();
      ctx.arc(128, 76, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(128, 94);
      ctx.lineTo(128, 146);
      ctx.moveTo(128, 110);
      ctx.lineTo(100, 132);
      ctx.moveTo(128, 110);
      ctx.lineTo(156, 130);
      ctx.moveTo(128, 144);
      ctx.lineTo(104, 188);
      ctx.moveTo(128, 144);
      ctx.lineTo(152, 188);
      ctx.stroke();
    }
  } else if (kind === 'school_zone') {
    // BC Fluorescent Yellow-Green Pentagon School Zone + 30 km/h
    ctx.beginPath();
    ctx.moveTo(128, 14);
    ctx.lineTo(234, 88);
    ctx.lineTo(206, 236);
    ctx.lineTo(50, 236);
    ctx.lineTo(22, 88);
    ctx.closePath();
    ctx.fillStyle = '#bef264';
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 10;
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SCHOOL', 128, 108);
    ctx.font = 'bold 74px Arial, sans-serif';
    ctx.fillText('30', 128, 188);
    ctx.font = 'bold 22px Arial, sans-serif';
    ctx.fillText('km/h', 128, 220);
  } else if (kind === 'one_way') {
    // Black & White ONE WAY Arrow Sign
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(10, 62, 236, 132);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.strokeRect(18, 70, 220, 116);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(36, 112);
    ctx.lineTo(164, 112);
    ctx.lineTo(164, 88);
    ctx.lineTo(224, 128);
    ctx.lineTo(164, 168);
    ctx.lineTo(164, 144);
    ctx.lineTo(36, 144);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ONE WAY', 112, 136);
  } else {
    // Inverted Red & White YIELD Triangle
    ctx.beginPath();
    ctx.moveTo(16, 26);
    ctx.lineTo(240, 26);
    ctx.lineTo(128, 232);
    ctx.closePath();
    ctx.fillStyle = '#dc2626';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(52, 48);
    ctx.lineTo(204, 48);
    ctx.lineTo(128, 188);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.fillStyle = '#dc2626';
    ctx.font = 'bold 34px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('YIELD', 128, 98);
  }

  const tex = finalizeTexture(canvas, false, 8);
  textureCache.set(key, tex);
  return tex;
}

export function getBuildingFacadeTexture(
  style: 'glass' | 'brick' | 'concrete' | 'wood_vancouver',
  baseColor: string
): THREE.CanvasTexture {
  const key = `bldg_${style}_${baseColor}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, size, size);

  if (style === 'glass') {
    // Vancouver blue-green glass condo curtain wall
    const cols = 8;
    const rows = 8;
    const cw = size / cols;
    const rh = size / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const shade = (r + c) % 3 === 0 ? '#5b8fa8' : '#3d6d85';
        ctx.fillStyle = shade;
        ctx.fillRect(c * cw + 4, r * rh + 4, cw - 8, rh - 10);
        // Subtle sky reflection diagonal
        ctx.fillStyle = 'rgba(219, 234, 254, 0.22)';
        ctx.fillRect(c * cw + 6, r * rh + 6, cw - 12, (rh - 12) * 0.4);
      }
      // Concrete balcony slab band
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(0, (r + 1) * rh - 6, size, 6);
    }
  } else if (style === 'brick') {
    // Kitsilano commercial brick storefront & upper windows
    const rand = seededRandom(881);
    for (let y = 0; y < size; y += 16) {
      for (let x = 0; x < size; x += 32) {
        ctx.fillStyle = rand() > 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(x + ((y / 16) % 2) * 16, y, 30, 14);
      }
    }
    const cols = 6;
    const rows = 4;
    const cw = size / cols;
    const rh = size / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(c * cw + 14, r * rh + 24, cw - 28, rh - 44);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 3;
        ctx.strokeRect(c * cw + 14, r * rh + 24, cw - 28, rh - 44);
      }
    }
  } else if (style === 'wood_vancouver') {
    // Classic Vancouver cedar / horizontal lap siding
    for (let y = 0; y < size; y += 18) {
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(0, y, size, 3);
    }
    const cols = 4;
    const rows = 3;
    const cw = size / cols;
    const rh = size / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = '#334155';
        ctx.fillRect(c * cw + 24, r * rh + 30, cw - 48, rh - 62);
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 5;
        ctx.strokeRect(c * cw + 24, r * rh + 30, cw - 48, rh - 62);
      }
    }
  } else {
    // Modern concrete mid-rise
    const cols = 6;
    const rows = 6;
    const cw = size / cols;
    const rh = size / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = '#3b4e63';
        ctx.fillRect(c * cw + 10, r * rh + 14, cw - 20, rh - 26);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(0, r * rh, size, 4);
    }
  }

  const tex = finalizeTexture(canvas, true, 8);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  textureCache.set(key, tex);
  return tex;
}
