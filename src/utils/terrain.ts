import { SimMode } from '../types/map';

/**
 * Continuous, smooth C² 3D elevation heightfield for authentic Vancouver topography.
 * Kitsilano / Broadway / Macdonald slopes steadily uphill heading South (+Z) from
 * False Creek / W 8th Ave up toward W Broadway, W 10th Ave, and W 12th Ave,
 * plus gentle rolling crests along East-West corridors.
 *
 * In Parking Mode, the lot is flat EXCEPT the Hill Park station (x > 16, z > 4),
 * which features a real ~7.5% uphill slope so hill-rollback & curb wheel-turn work genuinely!
 */
export function getTerrainHeight(
  x: number,
  z: number,
  mode: SimMode,
  slopeMultiplier = 1.0
): number {
  if (slopeMultiplier <= 0.01) return 0;

  if (mode === 'parking') {
    // Flat parking bays on left/center; real ~7.5% uphill ramp at Hill Park station (x=24, z=18 facing North -Z!)
    // Going North (-Z) from z=30 toward z=8 climbs smoothly uphill!
    if (x > 16.5 && x < 34) {
      // Smooth blend along X so there's no vertical step at x=16.5
      const blendX = Math.max(0, Math.min(1, (x - 16.5) / 3.5));
      const smoothX = blendX * blendX * (3 - 2 * blendX);
      // Ramp rises as z decreases (going North -Z is uphill!)
      const rawRamp = Math.max(0, Math.min(2.4, (30 - z) * 0.078));
      return rawRamp * smoothX * slopeMultiplier;
    }
    return 0;
  }

  if (mode === 'tester') {
    // Gentle rolling hill on the South-East curved test loop to feel uphill/downhill physics
    const hill = Math.exp(-((x - 52) ** 2 + (z - 38) ** 2) / 1400) * 3.4;
    const southRise = Math.max(0, (z + 20) * 0.025);
    return (hill + southRise) * slopeMultiplier;
  }

  // Vancouver Kitsilano / Broadway & Macdonald realistic rolling hills:
  // 1. Primary North-to-South uphill climb (W 8th z=-80 -> W Broadway z=0 -> W 10th z=80 -> W 12th z=150)
  //    Average ~4.2% grade on Macdonald St & Bayswater St!
  const nsClimb = ((z + 90) * 0.042) + Math.sin((z + 20) * 0.024) * 1.15;

  // 2. Gentle East-West rolling undulation along W Broadway & W 10th (peak near Macdonald St x=0, dip near Bayswater)
  const ewWave = Math.cos(x * 0.026) * 1.35 + Math.sin((x + 35) * 0.015) * 0.7;

  // Shift so W Broadway & Macdonald (0,0) sits around +4.5m and W 8th sits near +0.6m
  const h = Math.max(0, nsClimb + ewWave + 0.6);
  return h * slopeMultiplier;
}

/**
 * Computes exact numerical partial derivatives (dh/dx, dh/dz) at (x, z)
 * so vehicle pitch, roll, and gravity component along slope (-g * sin(theta)) are exact!
 */
export function getTerrainSlope(
  x: number,
  z: number,
  mode: SimMode,
  slopeMultiplier = 1.0
): { height: number; dhdx: number; dhdz: number } {
  const eps = 0.5;
  const h = getTerrainHeight(x, z, mode, slopeMultiplier);
  if (slopeMultiplier <= 0.01) {
    return { height: 0, dhdx: 0, dhdz: 0 };
  }
  const hx1 = getTerrainHeight(x + eps, z, mode, slopeMultiplier);
  const hx0 = getTerrainHeight(x - eps, z, mode, slopeMultiplier);
  const hz1 = getTerrainHeight(x, z + eps, mode, slopeMultiplier);
  const hz0 = getTerrainHeight(x, z - eps, mode, slopeMultiplier);
  return {
    height: h,
    dhdx: (hx1 - hx0) / (2 * eps),
    dhdz: (hz1 - hz0) / (2 * eps),
  };
}
