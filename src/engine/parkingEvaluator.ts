import { ParkingBayDef } from '../types/map';
import { GearValue, ParkingEvaluation } from '../types/vehicle';
import { normalizeAngle, radToDeg } from '../utils/geoProjection';

// Standard sedan footprint dimensions (meters)
const CAR_HALF_W = 0.92;
const CAR_HALF_L = 2.22;

/**
 * Evaluates a vehicle's 4 corners inside a target parking bay using exact
 * world-to-local bounding-box projection.
 */
export function evaluateParkingBay(
  bay: ParkingBayDef,
  carX: number,
  carZ: number,
  carRotY: number,
  speedKmh: number,
  steeringAngle: number,
  gear: GearValue,
  handbrake: boolean,
  hitObstacle: boolean
): ParkingEvaluation {
  // Transform car center into bay local coordinates (bay forward = -Z when rotationY = 0)
  const dx = carX - bay.center.x;
  const dz = carZ - bay.center.z;
  const cosB = Math.cos(-bay.rotationY);
  const sinB = Math.sin(-bay.rotationY);
  const localCenterX = dx * cosB - dz * sinB;
  const localCenterZ = dx * sinB + dz * cosB;

  // Heading difference (accept both forward 0 and backed-in PI for reverse/L-shape!)
  const rawDiff = normalizeAngle(carRotY - bay.rotationY);
  const absDiff0 = Math.abs(rawDiff);
  const absDiff180 = Math.abs(normalizeAngle(rawDiff - Math.PI));
  const headingErrRad =
    bay.type === 'reverse' || bay.type === 'l_shape'
      ? Math.min(absDiff0, absDiff180)
      : absDiff0;
  const headingErrorDeg = Math.round(radToDeg(headingErrRad) * 10) / 10;

  // Compute 4 car corners in world space, then into bay local space
  const localCorners = [
    { lx: -CAR_HALF_W, lz: -CAR_HALF_L }, // Front-Left
    { lx: CAR_HALF_W, lz: -CAR_HALF_L },  // Front-Right
    { lx: -CAR_HALF_W, lz: CAR_HALF_L },  // Rear-Left
    { lx: CAR_HALF_W, lz: CAR_HALF_L },   // Rear-Right
  ];

  const halfBayW = bay.width / 2;
  const halfBayL = bay.length / 2;

  let cornersInside = 0;
  let maxRightEdgeX = -Infinity;
  let maxRearEdgeZ = -Infinity;
  let minFrontEdgeZ = Infinity;

  const cosC = Math.cos(carRotY);
  const sinC = Math.sin(carRotY);

  for (const c of localCorners) {
    // World corner (Three.js rotateY: x' = x*cos + z*sin, z' = -x*sin + z*cos)
    const wx = carX + c.lx * cosC + c.lz * sinC;
    const wz = carZ - c.lx * sinC + c.lz * cosC;

    // Bay local corner (rotate by -bay.rotationY)
    const bx = (wx - bay.center.x) * Math.cos(-bay.rotationY) + (wz - bay.center.z) * Math.sin(-bay.rotationY);
    const bz = -(wx - bay.center.x) * Math.sin(-bay.rotationY) + (wz - bay.center.z) * Math.cos(-bay.rotationY);

    if (Math.abs(bx) <= halfBayW + 0.08 && Math.abs(bz) <= halfBayL + 0.08) {
      cornersInside++;
    }
    maxRightEdgeX = Math.max(maxRightEdgeX, bx);
    maxRearEdgeZ = Math.max(maxRearEdgeZ, bz);
    minFrontEdgeZ = Math.min(minFrontEdgeZ, bz);
  }

  // Approximate overlap coverage % via bounding box intersection in bay frame
  const carSpanW = CAR_HALF_W * 2;
  const carSpanL = CAR_HALF_L * 2;
  const overlapW = Math.max(
    0,
    Math.min(localCenterX + CAR_HALF_W, halfBayW) - Math.max(localCenterX - CAR_HALF_W, -halfBayW)
  );
  const overlapL = Math.max(
    0,
    Math.min(localCenterZ + CAR_HALF_L, halfBayL) - Math.max(localCenterZ - CAR_HALF_L, -halfBayL)
  );
  const coveragePct = Math.round(((overlapW * overlapL) / (carSpanW * carSpanL)) * 100);

  // Curb distance (cm)
  let curbDistanceM = 0;
  if (bay.curbSide === 'right') {
    // Curb sits at +halfBayW
    curbDistanceM = Math.max(0, halfBayW - maxRightEdgeX);
  } else if (bay.curbSide === 'rear') {
    // Rear wheel stop at -halfBayL (north end of reverse bay)
    curbDistanceM = Math.max(0, Math.abs(minFrontEdgeZ - -halfBayL));
  } else {
    curbDistanceM = Math.abs(localCenterX);
  }
  const curbDistanceCm = Math.round(curbDistanceM * 100);

  const isCrossingLine = coveragePct > 15 && cornersInside < 4;
  const isStoppedInPark =
    speedKmh < 0.8 && (gear === 'P' || (handbrake && (gear === 'N' || gear === '1' || gear === 'R')));

  // Hill park check: Uphill with curb -> front wheels MUST turn LEFT (steeringAngle > +0.20 rad, away from right curb!)
  const wheelTurnCorrectForHill =
    bay.type !== 'hill'
      ? true
      : bay.hillDirection === 'uphill'
        ? steeringAngle > 0.18
        : steeringAngle < -0.18;

  // Evaluate pass/fail
  const distFromCenter = Math.hypot(dx, dz);
  let status: ParkingEvaluation['status'] = distFromCenter > 9 ? 'approaching' : 'maneuvering';
  let feedback = '請緩慢駛入綠色目標車位，留意左右及中央後視鏡。';

  const curbOk =
    bay.type === 'parallel' || bay.type === 'hill'
      ? curbDistanceCm <= 32
      : true;
  const angleOk = headingErrorDeg <= 9.5;
  const insideOk = cornersInside === 4 && coveragePct >= 88;

  // Score calculation
  let score = Math.min(100, coveragePct);
  if (headingErrorDeg > 4) score -= Math.min(25, (headingErrorDeg - 4) * 2.2);
  if ((bay.type === 'parallel' || bay.type === 'hill') && curbDistanceCm > 30) {
    score -= Math.min(30, (curbDistanceCm - 30) * 0.8);
  }
  if (isCrossingLine) score -= 18;
  if (hitObstacle) score = Math.max(0, score - 50);
  score = Math.max(0, Math.min(100, Math.round(score)));

  if (hitObstacle) {
    status = 'failed';
    feedback = '❌ 擦碰鄰車/雪糕筒/路邊石！ICBC 泊車評核判定不合格，請按 R 重試。';
  } else if (insideOk && angleOk && curbOk) {
    if (bay.type === 'hill' && !wheelTurnCorrectForHill) {
      status = 'maneuvering';
      feedback = '⚠️ 位置良好！上斜有路邊石請按住 A 將前輪向左扭離路邊，再轉 P 波拉手掣。';
    } else if (!isStoppedInPark) {
      status = 'maneuvering';
      feedback = '✅ 完美進入車位！請轉入 P 波 (按 1) 並拉緊手掣 (Space) 完成泊車。';
    } else {
      status = 'passed';
      feedback = `🎉 泊車合格！角度誤差 ${headingErrorDeg}°，距路邊 ${curbDistanceCm}cm，符合 ICBC 路試標準！`;
    }
  } else if (coveragePct >= 30) {
    const hints: string[] = [];
    if (!angleOk) hints.push(`車身偏斜 ${headingErrorDeg}° (需 ≤ 9°)`);
    if (isCrossingLine) hints.push(`有 ${4 - cornersInside} 個車角壓線`);
    if (!curbOk) hints.push(`距路邊 ${curbDistanceCm}cm (需 ≤ 30cm)`);
    feedback = `微調中：${hints.join(' · ')}`;
  }

  return {
    bayId: bay.id,
    bayType: bay.type,
    headingErrorDeg,
    curbDistanceCm,
    coveragePct,
    cornersInside,
    isCrossingLine,
    hitObstacle,
    isStoppedInPark,
    wheelTurnCorrectForHill,
    status,
    feedback,
    score,
  };
}
