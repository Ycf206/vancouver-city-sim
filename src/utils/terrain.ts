import { ElevationGrid, SimMode } from '../types/map';

/**
 * Active real City of Vancouver 1-metre Elevation Contour Heightmap Grid
 * (loaded from Point Grey ICBC compiled dataset or live OpenData contour fetch).
 */
let activeElevationGrid: ElevationGrid | null = null;

export function setActiveElevationGrid(grid: ElevationGrid | null | undefined) {
  activeElevationGrid = grid ?? null;
}

export function getActiveElevationGrid(): ElevationGrid | null {
  return activeElevationGrid;
}

/**
 * Ultra-fast O(1) bilinear interpolation on the real Vancouver 1-metre contour grid.
 * Returns elevation relative to baseElevationMeters (0..70m across Point Grey!).
 */
function sampleElevationGrid(grid: ElevationGrid, x: number, z: number): number {
  const u = Math.max(0, Math.min(1, (x - grid.minX) / (grid.maxX - grid.minX)));
  const v = Math.max(0, Math.min(1, (z - grid.minZ) / (grid.maxZ - grid.minZ)));

  const fx = u * (grid.cols - 1);
  const fz = v * (grid.rows - 1);
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fz);
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = fx - c0;
  const tz = fz - r0;

  const h00 = grid.heights[r0 * grid.cols + c0] ?? 0;
  const h10 = grid.heights[r0 * grid.cols + c1] ?? 0;
  const h01 = grid.heights[r1 * grid.cols + c0] ?? 0;
  const h11 = grid.heights[r1 * grid.cols + c1] ?? 0;

  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * tz;
}

/**
 * Continuous 3D elevation heightfield.
 * - In Vancouver mode with a real 1m contour ElevationGrid (Point Grey ICBC / live OpenData),
 *   samples the REAL City of Vancouver elevation contours (scaled gently by slopeMultiplier)!
 * - In Parking Mode, flat lot EXCEPT the Hill Park station (7.5% uphill slope ramp).
 * - In Road Tester Mode, smooth analytical test slope on the SE curve.
 */
export function getTerrainHeight(
  x: number,
  z: number,
  mode: SimMode,
  slopeMultiplier = 1.0
): number {
  if (slopeMultiplier <= 0.01) return 0;

  if (mode === 'parking') {
    if (x > 16.5 && x < 34) {
      const blendX = Math.max(0, Math.min(1, (x - 16.5) / 3.5));
      const smoothX = blendX * blendX * (3 - 2 * blendX);
      const rawRamp = Math.max(0, Math.min(2.4, (30 - z) * 0.078));
      return rawRamp * smoothX * slopeMultiplier;
    }
    return 0;
  }

  if (mode === 'tester') {
    const hill = Math.exp(-((x - 52) ** 2 + (z - 38) ** 2) / 1400) * 3.4;
    const southRise = Math.max(0, (z + 20) * 0.025);
    return (hill + southRise) * slopeMultiplier;
  }

  // Real City of Vancouver 1-Metre Elevation Contour Grid (Point Grey ICBC!)
  if (activeElevationGrid) {
    return sampleElevationGrid(activeElevationGrid, x, z) * slopeMultiplier;
  }

  // Analytical Kitsilano fallback when contour grid is unavailable
  const nsClimb = (z + 90) * 0.042 + Math.sin((z + 20) * 0.024) * 1.15;
  const ewWave = Math.cos(x * 0.026) * 1.35 + Math.sin((x + 35) * 0.015) * 0.7;
  return Math.max(0, nsClimb + ewWave + 0.6) * slopeMultiplier;
}

/**
 * Returns real height (m), absolute sea-level elevation (m), and numerical derivatives (dhdx, dhdz)
 * for smooth vehicle pitch, roll, and slope gravity (-g * sin(theta)).
 */
export function getTerrainSlope(
  x: number,
  z: number,
  mode: SimMode,
  slopeMultiplier = 1.0
): { height: number; seaLevelMeters: number; dhdx: number; dhdz: number } {
  const eps = 1.2;
  const h = getTerrainHeight(x, z, mode, slopeMultiplier);
  const seaBase =
    (mode === 'vancouver' || mode === 'freedrive') && activeElevationGrid
      ? activeElevationGrid.baseElevationMeters
      : 0;
  if (slopeMultiplier <= 0.01) {
    return { height: 0, seaLevelMeters: seaBase, dhdx: 0, dhdz: 0 };
  }
  const hx1 = getTerrainHeight(x + eps, z, mode, slopeMultiplier);
  const hx0 = getTerrainHeight(x - eps, z, mode, slopeMultiplier);
  const hz1 = getTerrainHeight(x, z + eps, mode, slopeMultiplier);
  const hz0 = getTerrainHeight(x, z - eps, mode, slopeMultiplier);
  return {
    height: h,
    seaLevelMeters: seaBase + h,
    dhdx: (hx1 - hx0) / (2 * eps),
    dhdz: (hz1 - hz0) / (2 * eps),
  };
}
