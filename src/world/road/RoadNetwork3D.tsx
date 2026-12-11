import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { IntersectionNode, RoadMapData, RoadSegment, RoadSignDef, Vec2 } from '../../types/map';
import {
  buildBridgeStructureGeometry,
  buildDrapedDecalQuad,
  buildIntersectionPolygonGeometry,
  buildRoadMeshGeometry,
  buildSidewalkGeometry,
  getRoadWidth,
  queryBridgeDeckSurface,
  sampleRoadWithSetback,
} from './roadGeometry';
import {
  getBCRoadSignTexture,
  getCrosswalkTexture,
  getGpsRibbonTexture,
  getIntersectionAsphaltTexture,
  getRoadTexture,
  getSidewalkTexture,
  getSpeedLimitSignTexture,
  getStopLineTexture,
  getStopPavementTextTexture,
  getTerrainGroundTexture,
  getTurnArrowTexture,
  getVancouverStreetSignTexture,
  getWaterTexture,
} from './roadTextures';
import {
  projectGeoPolygons,
  VANCOUVER_BEACHES,
  VANCOUVER_PARKS,
  VANCOUVER_WATER_BODIES,
} from '../data/vancouverWaterParks';
import { getTerrainHeight } from '../utils/terrain';
import { mergeBufferGeometries } from '../utils/geometryMerge';
import { getMapSpatialIndex } from '../utils/spatialIndex';
import { GPS_ROUTE_COLOR, liveWorldRefs, useGameStore } from '../../store/useGameStore';

interface RoadNetwork3DProps {
  mapData: RoadMapData;
}

interface PropCollider {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  hw: number;
  hh: number;
  hd: number;
}

const STREAM_RADIUS = 390;
const RECHUNK_DIST = 145;

// Distinct micro-elevation offsets per highway class prevent Z-fighting stripes at merges & junctions!
function getRoadSurfaceYOffset(road: RoadSegment): number {
  switch (road.highway) {
    case 'primary':
      return 0.090;
    case 'secondary':
      return 0.086;
    case 'oneway':
      return 0.084;
    case 'tertiary':
      return 0.082;
    case 'residential':
    default:
      return 0.079;
  }
}

export const RoadNetwork3D: React.FC<RoadNetwork3DProps> = ({ mapData }) => {
  const enableHills = useGameStore((s) => s.settings.enableHills);
  const slopeIntensity = useGameStore((s) => s.settings.slopeIntensity);
  const showSemanticOverlay = useGameStore((s) => s.showSemanticOverlay);
  const activeRoute = useGameStore((s) => s.activeRoute);
  const routeColor = GPS_ROUTE_COLOR;
  const registerCollision = useGameStore((s) => s.registerCollision);

  const slopeMult = enableHills ? slopeIntensity : 0;
  const isStreamingCity = mapData.roads.length > 260;

  const [chunkCenter, setChunkCenter] = useState<Vec2>(() => ({
    x: mapData.spawn.x,
    z: mapData.spawn.z,
  }));
  const chunkRef = useRef<Vec2>({ x: mapData.spawn.x, z: mapData.spawn.z });

  useEffect(() => {
    const start = {
      x: liveWorldRefs.playerPos.x || mapData.spawn.x,
      z: liveWorldRefs.playerPos.z || mapData.spawn.z,
    };
    chunkRef.current = start;
    setChunkCenter(start);
  }, [mapData]);

  const terrainBounds = useMemo(() => {
    if (isStreamingCity) {
      return { cx: chunkCenter.x, cz: chunkCenter.z, w: 1080, h: 1080 };
    }
    let minX = -220, maxX = 220, minZ = -220, maxZ = 220;
    if (mapData.roads.length > 0) {
      minX = Infinity; maxX = -Infinity; minZ = Infinity; maxZ = -Infinity;
      for (const r of mapData.roads) {
        for (const p of r.points) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
      }
      minX -= 160; maxX += 160; minZ -= 160; maxZ += 160;
    }
    return {
      cx: (minX + maxX) / 2,
      cz: (minZ + maxZ) / 2,
      w: Math.max(480, maxX - minX),
      h: Math.max(480, maxZ - minZ),
    };
  }, [mapData, isStreamingCity, chunkCenter]);

  // Terrain ground lowered -0.48m underneath solid road skirts (-0.72m) so grass NEVER pokes through!
  const terrainGeom = useMemo(() => {
    const segs = isStreamingCity ? 112 : 90;
    const geom = new THREE.PlaneGeometry(terrainBounds.w, terrainBounds.h, segs, segs);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i) + terrainBounds.cx;
      const vz = pos.getZ(i) + terrainBounds.cz;
      const h = getTerrainHeight(vx, vz, slopeMult);
      pos.setY(i, h - 0.48);
    }
    geom.computeVertexNormals();
    return geom;
  }, [terrainBounds, slopeMult, isStreamingCity]);

  // Real City of Vancouver Water, Parks & Beaches Polygons projected into 3D meters
  const envPolys = useMemo(() => {
    if (!isStreamingCity && mapData.id !== 'vancouver-city-full') {
      return { water: [], parks: [], beaches: [] };
    }
    const withBounds = (defs: typeof VANCOUVER_WATER_BODIES) =>
      projectGeoPolygons(defs, mapData.origin).map((poly) => {
        let minX = Infinity,
          maxX = -Infinity,
          minZ = Infinity,
          maxZ = -Infinity;
        for (const p of poly.points) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
        return { ...poly, minX, maxX, minZ, maxZ };
      });
    return {
      water: withBounds(VANCOUVER_WATER_BODIES),
      parks: withBounds(VANCOUVER_PARKS),
      beaches: withBounds(VANCOUVER_BEACHES),
    };
  }, [isStreamingCity, mapData.id, mapData.origin]);

  // Draped 3D Surface Builder (shared cleanly by Water, Parks, and Beaches so shorelines & park meadows follow 1m contours!)
  const { waterGeom, parkGeom, beachGeom, parkTrees } = useMemo(() => {
    const empty = () => new THREE.BufferGeometry();
    const minX = terrainBounds.cx - terrainBounds.w * 0.5;
    const maxX = terrainBounds.cx + terrainBounds.w * 0.5;
    const minZ = terrainBounds.cz - terrainBounds.h * 0.5;
    const maxZ = terrainBounds.cz + terrainBounds.h * 0.5;

    const pointInPoly = (x: number, z: number, pts: Vec2[]) => {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i].x,
          zi = pts[i].z;
        const xj = pts[j].x,
          zj = pts[j].z;
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) {
          inside = !inside;
        }
      }
      return inside;
    };

    const buildDrapedLayer = (
      polys: typeof envPolys.water,
      yOffset: number,
      segs: number,
      minCorners: number
    ) => {
      const geom = empty();
      const activePolys = polys.filter(
        (wp) => wp.maxX >= minX && wp.minX <= maxX && wp.maxZ >= minZ && wp.minZ <= maxZ
      );
      if (activePolys.length === 0) return { geom, activePolys };

      const hit = (x: number, z: number) => {
        for (let p = 0; p < activePolys.length; p++) {
          const wp = activePolys[p];
          if (x < wp.minX || x > wp.maxX || z < wp.minZ || z > wp.maxZ) continue;
          if (pointInPoly(x, z, wp.points)) return true;
        }
        return false;
      };

      const stepX = terrainBounds.w / segs;
      const stepZ = terrainBounds.h / segs;
      const cols = segs + 1;
      const mask = new Uint8Array(cols * cols);
      const heights = new Float32Array(cols * cols);

      for (let r = 0; r <= segs; r++) {
        const wz = minZ + r * stepZ;
        for (let c = 0; c <= segs; c++) {
          const wx = minX + c * stepX;
          const idx = r * cols + c;
          if (hit(wx, wz)) mask[idx] = 1;
          heights[idx] = getTerrainHeight(wx, wz, slopeMult) + yOffset;
        }
      }

      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      const vertMap = new Int32Array(cols * cols).fill(-1);

      const getVert = (r: number, c: number) => {
        const idx = r * cols + c;
        let vi = vertMap[idx];
        if (vi >= 0) return vi;
        const wx = minX + c * stepX;
        const wz = minZ + r * stepZ;
        vi = positions.length / 3;
        positions.push(wx, heights[idx], wz);
        uvs.push(wx * 0.04, wz * 0.04);
        vertMap[idx] = vi;
        return vi;
      };

      for (let r = 0; r < segs; r++) {
        for (let c = 0; c < segs; c++) {
          const i00 = r * cols + c;
          const i10 = r * cols + c + 1;
          const i01 = (r + 1) * cols + c;
          const i11 = (r + 1) * cols + c + 1;
          const cnt = mask[i00] + mask[i10] + mask[i01] + mask[i11];
          if (cnt < minCorners) continue;
          const v00 = getVert(r, c);
          const v10 = getVert(r, c + 1);
          const v01 = getVert(r + 1, c);
          const v11 = getVert(r + 1, c + 1);
          indices.push(v00, v01, v10, v10, v01, v11);
        }
      }

      if (indices.length === 0) return { geom, activePolys };
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geom.setIndex(indices);
      geom.computeVertexNormals();
      return { geom, activePolys };
    };

    const waterBuilt = buildDrapedLayer(envPolys.water, -0.22, 68, 2);
    const parkBuilt = buildDrapedLayer(envPolys.parks, -0.34, 62, 2);
    const beachBuilt = buildDrapedLayer(envPolys.beaches, -0.30, 56, 2);

    // Deterministic Pacific Northwest Evergreen Groves inside visible Vancouver parks!
    const extraParkTrees: Array<{ x: number; y: number; z: number; scale: number }> = [];
    if (parkBuilt.activePolys.length > 0) {
      const spatial = getMapSpatialIndex(mapData);
      const gridStep = 28;
      const gx0 = Math.floor(Math.max(minX, chunkCenter.x - STREAM_RADIUS) / gridStep) * gridStep;
      const gx1 = Math.min(maxX, chunkCenter.x + STREAM_RADIUS);
      const gz0 = Math.floor(Math.max(minZ, chunkCenter.z - STREAM_RADIUS) / gridStep) * gridStep;
      const gz1 = Math.min(maxZ, chunkCenter.z + STREAM_RADIUS);

      for (let gx = gx0; gx <= gx1 && extraParkTrees.length < 220; gx += gridStep) {
        for (let gz = gz0; gz <= gz1 && extraParkTrees.length < 220; gz += gridStep) {
          // Deterministic pseudo-random jitter per grid cell
          const h1 = Math.sin(gx * 12.9898 + gz * 78.233) * 43758.5453;
          const jx = (h1 - Math.floor(h1) - 0.5) * 16;
          const h2 = Math.sin(gx * 39.346 + gz * 11.135) * 24634.6345;
          const jz = (h2 - Math.floor(h2) - 0.5) * 16;
          const tx = gx + jx;
          const tz = gz + jz;

          let inPark = false;
          for (let p = 0; p < parkBuilt.activePolys.length; p++) {
            const pk = parkBuilt.activePolys[p];
            if (tx < pk.minX || tx > pk.maxX || tz < pk.minZ || tz > pk.maxZ) continue;
            if (pointInPoly(tx, tz, pk.points)) {
              inPark = true;
              break;
            }
          }
          if (!inPark) continue;

          // Keep park trees strictly off water bodies and roads/sidewalks!
          let inWater = false;
          for (let w = 0; w < waterBuilt.activePolys.length; w++) {
            const wb = waterBuilt.activePolys[w];
            if (tx < wb.minX || tx > wb.maxX || tz < wb.minZ || tz > wb.maxZ) continue;
            if (pointInPoly(tx, tz, wb.points)) {
              inWater = true;
              break;
            }
          }
          if (inWater) continue;
          if (spatial.isPointOnAnyRoad(tx, tz, 4.5)) continue;

          const h3 = Math.sin(gx * 7.13 + gz * 19.71) * 14523.13;
          const scale = 1.05 + (h3 - Math.floor(h3)) * 0.75;
          extraParkTrees.push({
            x: tx,
            y: getTerrainHeight(tx, tz, slopeMult) - 0.34,
            z: tz,
            scale,
          });
        }
      }
    }

    return {
      waterGeom: waterBuilt.geom,
      parkGeom: parkBuilt.geom,
      beachGeom: beachBuilt.geom,
      parkTrees: extraParkTrees,
    };
  }, [envPolys, terrainBounds, slopeMult, mapData, chunkCenter]);

  const built = useMemo(() => {
    const hFn = (x: number, z: number) => getTerrainHeight(x, z, slopeMult);
    const spatial = getMapSpatialIndex(mapData);

    const activeRoads = isStreamingCity
      ? spatial.queryRoadsInRadius(chunkCenter.x, chunkCenter.z, STREAM_RADIUS)
      : mapData.roads;
    const activeInters = isStreamingCity
      ? spatial.queryIntersectionsInRadius(chunkCenter.x, chunkCenter.z, STREAM_RADIUS + 20)
      : mapData.intersections;
    const activeCrosswalks = isStreamingCity
      ? spatial.queryCrosswalksInRadius(chunkCenter.x, chunkCenter.z, STREAM_RADIUS)
      : mapData.crosswalks || [];
    const activeSchools = isStreamingCity
      ? spatial.querySchoolsInRadius(chunkCenter.x, chunkCenter.z, STREAM_RADIUS)
      : mapData.schools || [];

    const interMap = spatial.interById;
    const cornerMap = new Map<string, Vec2[]>();
    activeInters.forEach((i) => cornerMap.set(i.id, []));

    const roadGroups = new Map<string, { texture: THREE.CanvasTexture; geoms: THREE.BufferGeometry[] }>();
    const swGoodGeoms: THREE.BufferGeometry[] = [];
    const swFairGeoms: THREE.BufferGeometry[] = [];
    const swPoorGeoms: THREE.BufferGeometry[] = [];
    const bridgeStructGeoms: THREE.BufferGeometry[] = [];
    const intersectionGeoms: THREE.BufferGeometry[] = [];

    const crosswalkGeoms: THREE.BufferGeometry[] = [];
    const stopLineGeoms: THREE.BufferGeometry[] = [];
    const stopTextGeoms: THREE.BufferGeometry[] = [];
    const arrowLeftGeoms: THREE.BufferGeometry[] = [];
    const arrowStraightGeoms: THREE.BufferGeometry[] = [];
    const arrowRightGeoms: THREE.BufferGeometry[] = [];

    const semanticSplines: Array<{ id: string; points: THREE.Vector3[]; color: string }> = [];
    const lamps: Array<{ x: number; y: number; z: number; rotY: number }> = [];
    const trees: Array<{ x: number; y: number; z: number; scale: number }> = [];
    const hydrants: Array<{ x: number; y: number; z: number }> = [];
    const busStops: Array<{ x: number; y: number; z: number; rotY: number }> = [];
    const speedSigns: Array<{ x: number; y: number; z: number; rotY: number; limit: number }> = [];
    const dynamicSigns: Array<RoadSignDef & { y: number }> = [];
    const propColliders: PropCollider[] = [];

    const isDense = activeRoads.length > 50;
    let treeIdx = 0;

    // Helper: crisp crosswalk, stop line, "STOP" stencil & lane-centered turn arrows (skipped on shallow merges & bridges!)
    const pushApproachMarkings = (
      inter: IntersectionNode,
      road: RoadSegment,
      edgeX: number,
      edgeZ: number,
      atx: number,
      atz: number,
      width: number,
      halfW: number,
      totalDist: number,
      travelLanes: number,
      isForwardApproach: boolean
    ) => {
      if (road.bridge || totalDist < 7.0) return;
      if (inter.controlType === 'uncontrolled') return; // Clean ramp/Y-merge: no perpendicular crosswalk clutter!

      const anx = -atz;
      const anz = atx;
      const approachAxis: 'ns' | 'ew' = Math.abs(atz) >= Math.abs(atx) ? 'ns' : 'ew';
      const approachDir: 'NB' | 'SB' | 'EB' | 'WB' =
        Math.abs(atz) >= Math.abs(atx)
          ? atz < 0
            ? 'NB'
            : 'SB'
          : atx > 0
            ? 'EB'
            : 'WB';

      const isSignal =
        inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal';
      const isStopApproach =
        inter.controlType === 'all_way_stop' ||
        (inter.controlType === 'two_way_stop' && inter.stopAxis === approachAxis);
      const isMajor =
        isSignal ||
        isStopApproach ||
        road.highway === 'primary' ||
        road.highway === 'secondary' ||
        road.highway === 'tertiary';

      const hasBike = road.cycleway === 'lane' || road.cycleway === 'protected';
      const bikeSideW = hasBike ? (road.oneway ? 1.5 : 1.3) : 0;
      const totalLanes = Math.max(1, road.lanes);
      const totalDriveW = road.oneway ? Math.max(3.0, width - bikeSideW) : Math.max(5.0, width - bikeSideW * 2);
      const effLaneW = totalDriveW / totalLanes;
      const lanesBack = road.oneway ? 0 : Math.max(1, road.lanesBackward || Math.floor(totalLanes / 2));
      const yellowX = road.oneway ? -halfW : -halfW + bikeSideW + lanesBack * effLaneW;
      // Lateral start & span of approaching travel lanes along approaching right-normal (anx, anz)
      const travelStart = road.oneway ? -halfW : isForwardApproach ? yellowX : -yellowX;
      const travelSpan = Math.max(2.6, Math.max(1, travelLanes) * effLaneW);
      const baseYOff = getRoadSurfaceYOffset(road);

      // 1. Zebra Crosswalk placed cleanly behind intersection edge (avoid overlapping adjacent arms!)
      if (isMajor) {
        const cwX = edgeX - atx * 2.0;
        const cwZ = edgeZ - atz * 2.0;
        if (!spatial.isPointOnAnyRoad(cwX, cwZ, 0.0, road.id)) {
          crosswalkGeoms.push(
            buildDrapedDecalQuad(cwX, cwZ, width * 0.88, 2.5, atx, atz, baseYOff + 0.020, hFn)
          );
        }
      }

      // 2. Thick White Stop Line strictly constrained to motor-vehicle travel lanes (aligned with asymmetric splits!)
      if (isSignal || isStopApproach) {
        const shiftRight = travelStart + travelSpan * 0.5;
        const slX = edgeX - atx * 4.1 + anx * shiftRight;
        const slZ = edgeZ - atz * 4.1 + anz * shiftRight;
        const stopW = travelSpan * 0.90;
        stopLineGeoms.push(
          buildDrapedDecalQuad(slX, slZ, stopW, 0.75, atx, atz, baseYOff + 0.025, hFn)
        );

        // 3. White "STOP" Pavement Stencil ONLY on true STOP approaches (never on free-flowing arterials!)
        if (isStopApproach && totalDist >= 11.5) {
          const stLaneCenter = travelStart + travelSpan * 0.5;
          const stX = edgeX - atx * 7.3 + anx * stLaneCenter;
          const stZ = edgeZ - atz * 7.3 + anz * stLaneCenter;
          stopTextGeoms.push(
            buildDrapedDecalQuad(stX, stZ, Math.min(2.7, effLaneW * 0.78), 1.9, atx, atz, baseYOff + 0.023, hFn)
          );
        }
      }

      // 4. Exact Lane-Centered Pavement Turn Arrows (supports 2, 3, 4, 5, and 6-lane Vancouver arterials!)
      if (totalDist >= 15.5 && (isSignal || road.lanes >= 4)) {
        const hasLeftRestr = Boolean(inter.leftRestrictions?.[approachDir]);
        const hasRightRestr = Boolean(
          inter.rightRestrictions?.[approachDir]?.toUpperCase().includes('NRT') &&
            !inter.rightRestrictions?.[approachDir]?.toUpperCase().includes('NRTOR')
        );
        const hasLeftBay = inter.leftTurnBays?.includes(approachDir) ?? false;
        const hasRightBay = inter.rightTurnBays?.includes(approachDir) ?? false;

        const innerLaneCenter = travelStart + effLaneW * 0.5;
        const outerLaneCenter = travelStart + effLaneW * (Math.max(1, travelLanes) - 0.5);

        if (travelLanes >= 2) {
          const innerKind = !hasLeftRestr && (hasLeftBay || road.turnArrows?.includes('left')) ? 'left' : 'straight';
          const ix = edgeX - atx * 10.6 + anx * innerLaneCenter;
          const iz = edgeZ - atz * 10.6 + anz * innerLaneCenter;
          const iq = buildDrapedDecalQuad(ix, iz, 1.75, 3.0, atx, atz, baseYOff + 0.022, hFn);
          if (innerKind === 'left') arrowLeftGeoms.push(iq);
          else arrowStraightGeoms.push(iq);

          // Center through-lanes on 3-lane-per-direction arterials (e.g., W Georgia, Granville, Oak, Knight)
          for (let midL = 1; midL < travelLanes - 1; midL++) {
            const midCenter = travelStart + effLaneW * (midL + 0.5);
            const mx = edgeX - atx * 10.6 + anx * midCenter;
            const mz = edgeZ - atz * 10.6 + anz * midCenter;
            arrowStraightGeoms.push(buildDrapedDecalQuad(mx, mz, 1.75, 3.0, atx, atz, baseYOff + 0.022, hFn));
          }

          const outerKind = !hasRightRestr && (hasRightBay || road.turnArrows?.includes('right')) ? 'right' : 'straight';
          const ox = edgeX - atx * 10.6 + anx * outerLaneCenter;
          const oz = edgeZ - atz * 10.6 + anz * outerLaneCenter;
          const oq = buildDrapedDecalQuad(ox, oz, 1.75, 3.0, atx, atz, baseYOff + 0.022, hFn);
          if (outerKind === 'right') arrowRightGeoms.push(oq);
          else arrowStraightGeoms.push(oq);
        } else if (hasLeftBay && !hasLeftRestr) {
          const ix = edgeX - atx * 10.6 + anx * innerLaneCenter;
          const iz = edgeZ - atz * 10.6 + anz * innerLaneCenter;
          arrowLeftGeoms.push(buildDrapedDecalQuad(ix, iz, 1.75, 3.0, atx, atz, baseYOff + 0.022, hFn));
        }
      }
    };

    for (let rIdx = 0; rIdx < activeRoads.length; rIdx++) {
      const road = activeRoads[rIdx];
      const width = getRoadWidth(road);
      const halfW = width / 2;
      const samples = sampleRoadWithSetback(road, interMap);
      if (samples.length < 2) continue;

      const yOff = getRoadSurfaceYOffset(road);
      const isBridge = Boolean(road.bridge);
      const bStartElev = Boolean(road.bridgeStartElev);
      const bEndElev = Boolean(road.bridgeEndElev);
      const geom = buildRoadMeshGeometry(samples, width, yOff, hFn, isBridge, bStartElev, bEndElev);
      const texKey = `${road.highway}_${road.oneway}_${road.lanes}_${road.lanesForward}_${road.lanesBackward}_${(road.laneWidth || 3.4).toFixed(2)}_${road.cycleway}`;
      if (!roadGroups.has(texKey)) {
        roadGroups.set(texKey, {
          texture: getRoadTexture({
            highway: road.highway,
            oneway: road.oneway,
            lanes: road.lanes,
            lanesForward: road.lanesForward,
            lanesBackward: road.lanesBackward,
            laneWidth: road.laneWidth,
            cycleway: road.cycleway,
          }),
          geoms: [],
        });
      }
      roadGroups.get(texKey)!.geoms.push(geom);

      // Bridges/overpasses get clean grey concrete side-beams, Jersey barriers, underside soffit & ground piers!
      if (isBridge) {
        const isPierBlocked = (x: number, z: number) => spatial.isPointOnAnyRoad(x, z, 1.2);
        const structG = buildBridgeStructureGeometry(
          samples,
          width,
          yOff,
          hFn,
          bStartElev,
          bEndElev,
          isPierBlocked
        );
        if (structG.attributes.position) bridgeStructGeoms.push(structG);
        continue;
      }

      // Extrude Sidewalks strictly OUTSIDE curbs AND clip away wherever another road merges/crosses (fixes Screenshots 3 & 4!)
      const isSwBlocked = (x: number, z: number) => spatial.isPointOnAnyRoad(x, z, 0.3, road.id);
      const swLeftG = buildSidewalkGeometry(samples, width, 'left', 2.0, 0.19, hFn, isSwBlocked);
      const swRightG = buildSidewalkGeometry(samples, width, 'right', 2.0, 0.19, hFn, isSwBlocked);
      const pushSw = (g: THREE.BufferGeometry, cond?: 'good' | 'fair' | 'poor') => {
        if (!g.attributes.position) return;
        if (cond === 'poor') swPoorGeoms.push(g);
        else if (cond === 'fair') swFairGeoms.push(g);
        else swGoodGeoms.push(g);
      };
      pushSw(swLeftG, road.leftSidewalkCondition);
      pushSw(swRightG, road.rightSidewalkCondition);

      const first = samples[0];
      const last = samples[samples.length - 1];
      const totalDist = last.dist;

      if (road.startIntersectionId && cornerMap.has(road.startIntersectionId)) {
        const arr = cornerMap.get(road.startIntersectionId)!;
        arr.push(
          { x: first.x - first.nx * halfW, z: first.z - first.nz * halfW },
          { x: first.x + first.nx * halfW, z: first.z + first.nz * halfW }
        );
        const startInter = interMap.get(road.startIntersectionId);
        if (!road.oneway && startInter) {
          pushApproachMarkings(
            startInter,
            road,
            first.x,
            first.z,
            -first.tx,
            -first.tz,
            width,
            halfW,
            totalDist,
            road.lanesBackward,
            false
          );
        }
      }

      if (road.endIntersectionId && cornerMap.has(road.endIntersectionId)) {
        const arr = cornerMap.get(road.endIntersectionId)!;
        arr.push(
          { x: last.x - last.nx * halfW, z: last.z - last.nz * halfW },
          { x: last.x + last.nx * halfW, z: last.z + last.nz * halfW }
        );
        const endInter = interMap.get(road.endIntersectionId);
        if (endInter) {
          pushApproachMarkings(
            endInter,
            road,
            last.x,
            last.z,
            last.tx,
            last.tz,
            width,
            halfW,
            totalDist,
            road.lanesForward,
            true
          );
        }
      }

      // Roadside props strictly verified outside ALL roads & intersections!
      const lampStep = isDense ? 54 : 28;
      const treeStep = isDense ? 42 : 21;
      let nextLamp = 16;
      let nextTree = 12;

      for (const s of samples) {
        if (s.dist >= nextLamp && s.dist < totalDist - 10 && lamps.length < 340) {
          const rx = s.x + s.nx * (halfW + 1.15);
          const rz = s.z + s.nz * (halfW + 1.15);
          if (!spatial.isPointOnAnyRoad(rx, rz, 0.7)) {
            const ry = hFn(rx, rz) + 0.19;
            lamps.push({ x: rx, y: ry, z: rz, rotY: Math.atan2(-s.nx, -s.nz) });
            propColliders.push({ id: `lp_${lamps.length}`, label: '路燈柱', x: rx, y: ry + 2.5, z: rz, hw: 0.16, hh: 2.5, hd: 0.16 });
          }
          nextLamp += lampStep;
        }
        if (s.dist >= nextTree && s.dist < totalDist - 10 && trees.length < 480) {
          const sc = 0.85 + ((treeIdx++ * 37) % 35) / 100;
          const rx = s.x + s.nx * (halfW + 1.85);
          const rz = s.z + s.nz * (halfW + 1.85);
          if (!spatial.isPointOnAnyRoad(rx, rz, 0.9)) {
            const ry = hFn(rx, rz) + 0.19;
            trees.push({ x: rx, y: ry, z: rz, scale: sc });
            propColliders.push({ id: `tr_${trees.length}`, label: '行道樹', x: rx, y: ry + 2.0, z: rz, hw: 0.24, hh: 2.0, hd: 0.24 });
          }
          nextTree += treeStep;
        }
      }

      if (samples.length > 3 && (!isDense || rIdx % 4 === 0) && hydrants.length < 60) {
        const hs = samples[Math.floor(samples.length * 0.32)];
        const hx = hs.x + hs.nx * (halfW + 0.9);
        const hz = hs.z + hs.nz * (halfW + 0.9);
        if (!spatial.isPointOnAnyRoad(hx, hz, 0.6)) {
          const hy = hFn(hx, hz) + 0.19;
          hydrants.push({ x: hx, y: hy, z: hz });
          propColliders.push({ id: `hy_${hydrants.length}`, label: '消防栓 (Fire Hydrant)', x: hx, y: hy + 0.45, z: hz, hw: 0.22, hh: 0.45, hd: 0.22 });
        }
      }

      if ((road.highway === 'secondary' || road.highway === 'primary') && samples.length > 4 && (!isDense || rIdx % 4 === 0) && busStops.length < 26) {
        const bs = samples[Math.floor(samples.length * 0.55)];
        const bx = bs.x + bs.nx * (halfW + 1.7);
        const bz = bs.z + bs.nz * (halfW + 1.7);
        if (!spatial.isPointOnAnyRoad(bx, bz, 1.0)) {
          const by = hFn(bx, bz) + 0.19;
          busStops.push({ x: bx, y: by, z: bz, rotY: Math.atan2(-bs.nx, -bs.nz) });
          propColliders.push({ id: `bs_${busStops.length}`, label: 'TransLink 巴士站', x: bx, y: by + 1.2, z: bz, hw: 1.4, hh: 1.2, hd: 0.65 });
        }
      }

      if (samples.length > 2 && totalDist > 18 && (!isDense || rIdx % 3 === 0) && speedSigns.length < 80) {
        const s = samples[Math.min(1, samples.length - 1)];
        const sx = s.x + s.nx * (halfW + 1.0);
        const sz = s.z + s.nz * (halfW + 1.0);
        if (!spatial.isPointOnAnyRoad(sx, sz, 0.7)) {
          speedSigns.push({
            x: sx,
            y: hFn(sx, sz) + 0.19,
            z: sz,
            rotY: Math.atan2(-s.tx, -s.tz),
            limit: road.speedLimitKmh,
          });
        }
      }

      if (road.oneway && samples.length > 2 && dynamicSigns.length < 90) {
        const s = samples[Math.floor(samples.length * 0.4)];
        const sx = s.x + s.nx * (halfW + 1.0);
        const sz = s.z + s.nz * (halfW + 1.0);
        if (!spatial.isPointOnAnyRoad(sx, sz, 0.7)) {
          dynamicSigns.push({
            id: `ds_ow_${road.id}`,
            kind: 'one_way',
            x: sx,
            y: hFn(sx, sz) + 0.19,
            z: sz,
            rotY: Math.atan2(-s.tx, -s.tz),
            label: 'ONE WAY',
          });
        }
      }

      if (showSemanticOverlay && rIdx < 160) {
        semanticSplines.push({
          id: road.id,
          points: samples.map((s) => new THREE.Vector3(s.x, hFn(s.x, s.z) + 0.22, s.z)),
          color: !road.oneway && road.highway !== 'residential' ? '#f59e0b' : '#38bdf8',
        });
      }
    }

    // Official City of Vancouver TrafficCrosswalk mid-block marked crosswalks
    // (Skip points inside existing intersections so we NEVER stamp a sideways stray crosswalk inside a junction!)
    for (const cw of activeCrosswalks) {
      const nearInters = spatial.queryIntersectionsInRadius(cw.x, cw.z, 28);
      const insideExistingInter = nearInters.some(
        (it) => Math.hypot(it.x - cw.x, it.z - cw.z) < it.setback + 7.5
      );
      if (insideExistingInter) continue;

      const nearRoads = spatial.queryRoadsInRadius(cw.x, cw.z, 26);
      let bestRoad: RoadSegment | null = null;
      let bestD = 20;
      let bestProj = { x: cw.x, z: cw.z, tx: 1, tz: 0 };
      for (const r of nearRoads) {
        if (r.bridge) continue;
        for (let i = 0; i < r.points.length - 1; i++) {
          const a = r.points[i];
          const b = r.points[i + 1];
          const abx = b.x - a.x;
          const abz = b.z - a.z;
          const lenSq = abx * abx + abz * abz;
          if (lenSq < 1) continue;
          const t = Math.max(0.12, Math.min(0.88, ((cw.x - a.x) * abx + (cw.z - a.z) * abz) / lenSq));
          const px = a.x + abx * t;
          const pz = a.z + abz * t;
          const d = Math.hypot(cw.x - px, cw.z - pz);
          if (d < bestD) {
            bestD = d;
            bestRoad = r;
            const len = Math.sqrt(lenSq);
            bestProj = { x: px, z: pz, tx: abx / len, tz: abz / len };
          }
        }
      }
      if (!bestRoad) continue;
      const rw = getRoadWidth(bestRoad);
      crosswalkGeoms.push(
        buildDrapedDecalQuad(
          bestProj.x,
          bestProj.z,
          rw * 0.90,
          2.8,
          bestProj.tx,
          bestProj.tz,
          getRoadSurfaceYOffset(bestRoad) + 0.022,
          hFn
        )
      );
      const nx = -bestProj.tz;
      const nz = bestProj.tx;
      const placed = spatial.pushOffRoads(
        bestProj.x + nx * (rw / 2 + 1.15),
        bestProj.z + nz * (rw / 2 + 1.15),
        bestProj.x,
        bestProj.z,
        0.75
      );
      if (placed.clear && dynamicSigns.length < 120) {
        dynamicSigns.push({
          id: `ds_cw_${cw.id}`,
          kind: 'pedestrian_crossing',
          x: placed.x,
          y: hFn(placed.x, placed.z) + 0.19,
          z: placed.z,
          rotY: Math.atan2(-bestProj.tx, -bestProj.tz),
          label: cw.location,
        });
      }
    }

    // BC SCHOOL 30 signs near the 194 official City of Vancouver schools
    for (const sc of activeSchools) {
      const nearRoads = spatial.queryRoadsInRadius(sc.x, sc.z, 95).filter((r) => !r.bridge);
      const targetRoad = nearRoads[0];
      if (!targetRoad || targetRoad.points.length < 2) continue;
      const a = targetRoad.points[0];
      const b = targetRoad.points[targetRoad.points.length - 1];
      const mx = (a.x + b.x) / 2;
      const mz = (a.z + b.z) / 2;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const tx = (b.x - a.x) / len;
      const tz = (b.z - a.z) / len;
      const rw = getRoadWidth(targetRoad);
      const placed = spatial.pushOffRoads(
        mx - tz * (rw / 2 + 1.15),
        mz + tx * (rw / 2 + 1.15),
        mx,
        mz,
        0.75
      );
      if (placed.clear && dynamicSigns.length < 140) {
        dynamicSigns.push({
          id: `ds_sch_${sc.id}`,
          kind: 'school_zone',
          x: placed.x,
          y: hFn(placed.x, placed.z) + 0.19,
          z: placed.z,
          rotY: Math.atan2(-tx, -tz),
          label: sc.name,
        });
      }
    }

    const mergedRoadBatches = Array.from(roadGroups.entries()).map(([key, grp]) => {
      const merged = mergeBufferGeometries(grp.geoms);
      grp.geoms.forEach((g) => g.dispose());
      return { key, geom: merged, texture: grp.texture };
    });

    const mergedSwGood = mergeBufferGeometries(swGoodGeoms);
    const mergedSwFair = mergeBufferGeometries(swFairGeoms);
    const mergedSwPoor = mergeBufferGeometries(swPoorGeoms);
    const mergedBridgeStruct = mergeBufferGeometries(bridgeStructGeoms);
    swGoodGeoms.forEach((g) => g.dispose());
    swFairGeoms.forEach((g) => g.dispose());
    swPoorGeoms.forEach((g) => g.dispose());
    bridgeStructGeoms.forEach((g) => g.dispose());

    for (const inter of activeInters) {
      const poly = buildIntersectionPolygonGeometry(inter, cornerMap.get(inter.id) || [], hFn);
      poly.translate(inter.x, 0, inter.z);
      intersectionGeoms.push(poly);
    }
    const mergedIntersections = mergeBufferGeometries(intersectionGeoms);
    intersectionGeoms.forEach((g) => g.dispose());

    const mergedCrosswalks = mergeBufferGeometries(crosswalkGeoms);
    const mergedStopLines = mergeBufferGeometries(stopLineGeoms);
    const mergedStopTexts = mergeBufferGeometries(stopTextGeoms);
    const mergedArrowsLeft = mergeBufferGeometries(arrowLeftGeoms);
    const mergedArrowsStraight = mergeBufferGeometries(arrowStraightGeoms);
    const mergedArrowsRight = mergeBufferGeometries(arrowRightGeoms);
    crosswalkGeoms.forEach((g) => g.dispose());
    stopLineGeoms.forEach((g) => g.dispose());
    stopTextGeoms.forEach((g) => g.dispose());
    arrowLeftGeoms.forEach((g) => g.dispose());
    arrowStraightGeoms.forEach((g) => g.dispose());
    arrowRightGeoms.forEach((g) => g.dispose());

    const staticSigns: Array<RoadSignDef & { y: number }> = (mapData.roadSigns || [])
      .filter(
        (rs) =>
          !isStreamingCity ||
          Math.hypot(rs.x - chunkCenter.x, rs.z - chunkCenter.z) < STREAM_RADIUS
      )
      .map((rs) => {
        const clean = spatial.pushOffRoads(rs.x, rs.z, chunkCenter.x, chunkCenter.z, 0.85);
        return clean.clear ? { ...rs, x: clean.x, z: clean.z, y: hFn(clean.x, clean.z) + 0.19 } : null;
      })
      .filter((x): x is RoadSignDef & { y: number } => x !== null);

    // Street Name Sign posts placed strictly on true geometric sidewalk corners (works on 45° Downtown streets too!)
    const streetSignInters = activeInters
      .filter(
        (inter, idx) =>
          inter.controlType === 'traffic_signal' ||
          inter.controlType === 'pedestrian_signal' ||
          idx % 4 === 0
      )
      .slice(0, 38)
      .map((inter) => {
        const arms = spatial.getConnectedArms(inter.id);
        let cx = inter.x + (inter.nsHalfW ?? 5.5) + 1.5;
        let cz = inter.z - (inter.ewHalfW ?? 5.5) - 1.5;
        if (arms.length >= 2) {
          const sorted = [...arms].sort((a, b) => a.angle - b.angle);
          const a0 = sorted[0];
          const a1 = sorted[1];
          const midA = a0.angle + (a1.angle - a0.angle) * 0.5;
          const r = inter.setback + 2.2;
          cx = inter.x + Math.cos(midA) * r;
          cz = inter.z + Math.sin(midA) * r;
        }
        const placed = spatial.pushOffRoads(cx, cz, inter.x, inter.z, 0.9, 14);
        if (!placed.clear) return null;
        return { inter, sx: placed.x, sz: placed.z, baseY: hFn(placed.x, placed.z) + 0.19 };
      })
      .filter((x): x is { inter: IntersectionNode; sx: number; sz: number; baseY: number } => x !== null);

    return {
      mergedRoadBatches,
      mergedSwGood,
      mergedSwFair,
      mergedSwPoor,
      mergedBridgeStruct,
      mergedIntersections,
      mergedCrosswalks,
      mergedStopLines,
      mergedStopTexts,
      mergedArrowsLeft,
      mergedArrowsStraight,
      mergedArrowsRight,
      semanticSplines,
      lamps,
      trees,
      hydrants,
      busStops,
      speedSigns,
      placedSigns: [...dynamicSigns, ...staticSigns],
      streetSignInters,
      propColliders,
      activeInters,
    };
  }, [mapData, slopeMult, showSemanticOverlay, isStreamingCity, chunkCenter]);

  const lastPropPos = useRef({ x: 999999, z: 999999 });
  const [nearbyProps, setNearbyProps] = useState<PropCollider[]>(() =>
    built.propColliders.slice(0, 20)
  );

  useEffect(() => {
    lastPropPos.current = { x: 999999, z: 999999 };
  }, [built]);

  const terrainTex = useMemo(() => getTerrainGroundTexture(), []);
  const sidewalkTex = useMemo(() => getSidewalkTexture(), []);
  const waterTex = useMemo(() => getWaterTexture(), []);
  const gpsRibbonTex = useMemo(() => getGpsRibbonTexture(routeColor), [routeColor]);

  useFrame((_state, rawDelta) => {
    // Gentle Pacific Northwest water ripple shimmer drift & flowing GPS neon chevrons
    const dt = Math.min(rawDelta, 0.05);
    waterTex.offset.x = (waterTex.offset.x + dt * 0.014) % 1;
    waterTex.offset.y = (waterTex.offset.y + dt * 0.008) % 1;
    gpsRibbonTex.offset.y = (gpsRibbonTex.offset.y - dt * 0.65) % 1;

    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;

    if (isStreamingCity) {
      const distFromChunk = Math.hypot(px - chunkRef.current.x, pz - chunkRef.current.z);
      if (distFromChunk > RECHUNK_DIST) {
        chunkRef.current = { x: Math.round(px), z: Math.round(pz) };
        setChunkCenter({ x: Math.round(px), z: Math.round(pz) });
      }
    }

    if (Math.hypot(px - lastPropPos.current.x, pz - lastPropPos.current.z) < 16) return;
    lastPropPos.current.x = px;
    lastPropPos.current.z = pz;

    const near: Array<{ p: PropCollider; d: number }> = [];
    for (let i = 0; i < built.propColliders.length; i++) {
      const p = built.propColliders[i];
      const d = Math.hypot(p.x - px, p.z - pz);
      if (d < 65) near.push({ p, d });
    }
    near.sort((a, b) => a.d - b.d);
    setNearbyProps(near.slice(0, 24).map((x) => x.p));
  });

  // Build flat, road-hugging glowing GPS Navigation Ribbon over contiguous visible runs
  // (ZERO diagonal shortcuts across culled chunks, ZERO spline overshoot, ZERO tube twist!)
  const routeRibbon = useMemo(() => {
    if (!activeRoute || activeRoute.points.length < 2) return null;
    const hFn = (x: number, z: number) => getTerrainHeight(x, z, slopeMult);
    const maxDist = isStreamingCity ? STREAM_RADIUS + 95 : 100000;

    // 1. Split route into contiguous visible polyline runs without ever bridging culled gaps
    const runs: Array<Array<{ x: number; z: number }>> = [];
    let currentRun: Array<{ x: number; z: number }> = [];

    for (let i = 0; i < activeRoute.points.length - 1; i++) {
      const a = activeRoute.points[i];
      const b = activeRoute.points[i + 1];
      const aIn = Math.hypot(a.x - chunkCenter.x, a.z - chunkCenter.z) <= maxDist;
      const bIn = Math.hypot(b.x - chunkCenter.x, b.z - chunkCenter.z) <= maxDist;
      const midIn =
        Math.hypot((a.x + b.x) * 0.5 - chunkCenter.x, (a.z + b.z) * 0.5 - chunkCenter.z) <= maxDist;

      if (aIn || bIn || midIn) {
        if (currentRun.length === 0) currentRun.push(a);
        currentRun.push(b);
      } else if (currentRun.length >= 2) {
        runs.push(currentRun);
        currentRun = [];
      } else {
        currentRun = [];
      }
    }
    if (currentRun.length >= 2) runs.push(currentRun);

    // 2. Resample each run every <= 4m and build a flat miter-clamped horizontal ribbon mesh
    const ribbonGeoms: THREE.BufferGeometry[] = [];
    const HALF_W = 0.64;

    for (const run of runs) {
      const sampled: Array<{ x: number; y: number; z: number; dist: number }> = [];
      let curLift = 0;
      let accDist = 0;

      for (let i = 0; i < run.length - 1; i++) {
        const a = run[i];
        const b = run[i + 1];
        const segLen = Math.hypot(b.x - a.x, b.z - a.z);
        if (segLen < 0.05) continue;
        const steps = Math.max(1, Math.ceil(segLen / 4.0));
        const startS = i === 0 ? 0 : 1;
        for (let s = startS; s <= steps; s++) {
          const t = s / steps;
          const px = a.x + (b.x - a.x) * t;
          const pz = a.z + (b.z - a.z) * t;
          if (sampled.length > 0) {
            const prev = sampled[sampled.length - 1];
            const dStep = Math.hypot(px - prev.x, pz - prev.z);
            if (dStep < 0.15) continue;
            accDist += dStep;
          }
          const br = queryBridgeDeckSurface(px, pz, curLift, mapData);
          curLift = br.onBridge ? br.lift : 0;
          const py = hFn(px, pz) + curLift + 0.135;
          sampled.push({ x: px, y: py, z: pz, dist: accDist });
        }
      }

      if (sampled.length < 2) continue;

      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];

      for (let k = 0; k < sampled.length; k++) {
        const curr = sampled[k];
        const prev = sampled[Math.max(0, k - 1)];
        const next = sampled[Math.min(sampled.length - 1, k + 1)];

        let nx = 0;
        let nz = 0;
        let scale = 1;

        if (k === 0) {
          const dx = next.x - curr.x;
          const dz = next.z - curr.z;
          const l = Math.hypot(dx, dz) || 1;
          nx = -dz / l;
          nz = dx / l;
        } else if (k === sampled.length - 1) {
          const dx = curr.x - prev.x;
          const dz = curr.z - prev.z;
          const l = Math.hypot(dx, dz) || 1;
          nx = -dz / l;
          nz = dx / l;
        } else {
          const d1x = curr.x - prev.x;
          const d1z = curr.z - prev.z;
          const l1 = Math.hypot(d1x, d1z) || 1;
          const n1x = -d1z / l1;
          const n1z = d1x / l1;

          const d2x = next.x - curr.x;
          const d2z = next.z - curr.z;
          const l2 = Math.hypot(d2x, d2z) || 1;
          const n2x = -d2z / l2;
          const n2z = d2x / l2;

          const mx = n1x + n2x;
          const mz = n1z + n2z;
          const ml = Math.hypot(mx, mz);
          if (ml < 0.08) {
            nx = n1x;
            nz = n1z;
          } else {
            nx = mx / ml;
            nz = mz / ml;
            const dot = nx * n1x + nz * n1z;
            scale = Math.min(1.48, 1 / Math.max(0.55, dot));
          }
        }

        const ox = nx * HALF_W * scale;
        const oz = nz * HALF_W * scale;
        positions.push(curr.x - ox, curr.y, curr.z - oz);
        positions.push(curr.x + ox, curr.y, curr.z + oz);

        const vCoord = curr.dist / 6.5;
        uvs.push(0, vCoord, 1, vCoord);

        if (k < sampled.length - 1) {
          const base = k * 2;
          indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
        }
      }

      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(indices);
      g.computeVertexNormals();
      ribbonGeoms.push(g);
    }

    const mergedRibbon = ribbonGeoms.length > 0 ? mergeBufferGeometries(ribbonGeoms) : null;
    ribbonGeoms.forEach((g) => g.dispose());

    const last = activeRoute.points[activeRoute.points.length - 1];
    const lastBr = queryBridgeDeckSurface(last.x, last.z, 0, mapData);
    const lastY = hFn(last.x, last.z) + (lastBr.onBridge ? lastBr.lift : 0);
    return { ribbonGeom: mergedRibbon, destX: last.x, destY: lastY, destZ: last.z };
  }, [activeRoute, slopeMult, isStreamingCity, chunkCenter, mapData]);

  const interAsphaltTex = useMemo(() => getIntersectionAsphaltTexture(), []);
  const crosswalkTex = useMemo(() => getCrosswalkTexture(), []);
  const stopLineTex = useMemo(() => getStopLineTexture(), []);
  const stopTextTex = useMemo(() => getStopPavementTextTexture(), []);
  const arrowTextures = useMemo(
    () => ({
      left: getTurnArrowTexture('left'),
      straight: getTurnArrowTexture('straight'),
      right: getTurnArrowTexture('right'),
    }),
    []
  );

  const allTrees = useMemo(() => [...built.trees, ...parkTrees], [built.trees, parkTrees]);

  return (
    <group name="vancouver-road-network">
      <mesh geometry={terrainGeom} position={[terrainBounds.cx, 0, terrainBounds.cz]} receiveShadow>
        <meshStandardMaterial map={terrainTex} roughness={0.94} />
      </mesh>

      {parkGeom.attributes.position && (
        <mesh geometry={parkGeom} receiveShadow>
          <meshStandardMaterial color="#2f7d47" roughness={0.95} />
        </mesh>
      )}

      {beachGeom.attributes.position && (
        <mesh geometry={beachGeom} receiveShadow>
          <meshStandardMaterial color="#d8bf8e" roughness={0.92} />
        </mesh>
      )}

      {waterGeom.attributes.position && (
        <mesh geometry={waterGeom} receiveShadow>
          <meshStandardMaterial
            map={waterTex}
            color="#2997c9"
            roughness={0.16}
            metalness={0.42}
          />
        </mesh>
      )}

      {built.mergedRoadBatches.map((batch) => (
        <mesh key={batch.key} geometry={batch.geom} receiveShadow>
          <meshStandardMaterial map={batch.texture} roughness={0.86} metalness={0.05} />
        </mesh>
      ))}

      {built.mergedSwGood.attributes.position && (
        <mesh geometry={built.mergedSwGood} receiveShadow castShadow>
          <meshStandardMaterial map={sidewalkTex} color="#edf2f7" roughness={0.86} />
        </mesh>
      )}
      {built.mergedSwFair.attributes.position && (
        <mesh geometry={built.mergedSwFair} receiveShadow castShadow>
          <meshStandardMaterial map={sidewalkTex} color="#cbd4de" roughness={0.92} />
        </mesh>
      )}
      {built.mergedSwPoor.attributes.position && (
        <mesh geometry={built.mergedSwPoor} receiveShadow castShadow>
          <meshStandardMaterial map={sidewalkTex} color="#a8a49c" roughness={0.96} />
        </mesh>
      )}

      {built.mergedBridgeStruct.attributes.position && (
        <mesh geometry={built.mergedBridgeStruct} receiveShadow castShadow>
          <meshStandardMaterial color="#94a3b8" roughness={0.86} metalness={0.08} />
        </mesh>
      )}

      {built.mergedIntersections.attributes.position && (
        <mesh geometry={built.mergedIntersections} receiveShadow>
          <meshStandardMaterial
            map={interAsphaltTex}
            roughness={0.88}
            side={THREE.DoubleSide}
            polygonOffset
            polygonOffsetFactor={1}
            polygonOffsetUnits={1}
          />
        </mesh>
      )}

      <InstancedTrees trees={allTrees} />
      <InstancedStreetLamps lamps={built.lamps} />

      {built.hydrants.map((h, idx) => (
        <group key={`hyd_${idx}`} position={[h.x, h.y, h.z]}>
          <mesh position={[0, 0.42, 0]} castShadow>
            <cylinderGeometry args={[0.13, 0.16, 0.84, 8]} />
            <meshStandardMaterial color="#dc2626" roughness={0.45} metalness={0.25} />
          </mesh>
          <mesh position={[0, 0.86, 0]}>
            <sphereGeometry args={[0.13, 8, 8]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.6} roughness={0.3} />
          </mesh>
        </group>
      ))}

      {built.busStops.map((bs, idx) => (
        <group key={`bus_${idx}`} position={[bs.x, bs.y, bs.z]} rotation={[0, bs.rotY, 0]}>
          <mesh position={[0, 2.45, 0]} castShadow>
            <boxGeometry args={[2.8, 0.1, 1.25]} />
            <meshStandardMaterial color="#1e3a8a" roughness={0.4} metalness={0.5} />
          </mesh>
          <mesh position={[0, 1.25, -0.5]}>
            <boxGeometry args={[2.6, 2.3, 0.08]} />
            <meshStandardMaterial color="#93c5fd" transparent opacity={0.35} roughness={0.2} />
          </mesh>
          <mesh position={[0, 0.48, -0.15]}>
            <boxGeometry args={[2.1, 0.1, 0.42]} />
            <meshStandardMaterial color="#475569" roughness={0.7} />
          </mesh>
          <mesh position={[1.65, 1.5, 0.2]}>
            <cylinderGeometry args={[0.04, 0.04, 3.0, 6]} />
            <meshStandardMaterial color="#64748b" metalness={0.6} />
          </mesh>
          <mesh position={[1.65, 2.7, 0.2]}>
            <boxGeometry args={[0.36, 0.56, 0.06]} />
            <meshStandardMaterial color="#0284c7" emissive="#0369a1" emissiveIntensity={0.25} />
          </mesh>
        </group>
      ))}

      {built.speedSigns.map((sign, idx) => (
        <group key={`spd_${idx}`} position={[sign.x, sign.y, sign.z]} rotation={[0, sign.rotY, 0]}>
          <mesh position={[0, 1.35, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 2.9, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
          </mesh>
          <mesh position={[0, 2.35, 0.05]}>
            <planeGeometry args={[0.68, 0.9]} />
            <meshStandardMaterial map={getSpeedLimitSignTexture(sign.limit)} roughness={0.4} />
          </mesh>
          <mesh position={[0, 2.35, 0.03]}>
            <boxGeometry args={[0.66, 0.88, 0.025]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.6} metalness={0.4} />
          </mesh>
        </group>
      ))}

      {built.placedSigns.map((sign) => (
        <group key={sign.id} position={[sign.x, sign.y, sign.z]} rotation={[0, sign.rotY, 0]}>
          <mesh position={[0, 1.35, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 2.9, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
          </mesh>
          <mesh position={[0, 2.45, 0.05]}>
            <planeGeometry args={[0.92, 0.92]} />
            <meshStandardMaterial map={getBCRoadSignTexture(sign.kind)} transparent roughness={0.4} />
          </mesh>
          <mesh position={[0, 2.45, 0.03]}>
            <boxGeometry args={[0.76, 0.76, 0.02]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.6} metalness={0.4} />
          </mesh>
        </group>
      ))}

      {built.streetSignInters.map(({ inter, sx, sz, baseY }) => (
        <VancouverStreetSignPost key={`sign_${inter.id}`} inter={inter} x={sx} z={sz} baseY={baseY} />
      ))}

      {built.mergedCrosswalks.attributes.position && (
        <mesh geometry={built.mergedCrosswalks} renderOrder={2}>
          <meshStandardMaterial
            map={crosswalkTex}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
            roughness={0.7}
          />
        </mesh>
      )}
      {built.mergedStopLines.attributes.position && (
        <mesh geometry={built.mergedStopLines} renderOrder={3}>
          <meshStandardMaterial
            map={stopLineTex}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-3}
            polygonOffsetUnits={-3}
            roughness={0.62}
          />
        </mesh>
      )}
      {built.mergedStopTexts.attributes.position && (
        <mesh geometry={built.mergedStopTexts} renderOrder={3}>
          <meshStandardMaterial
            map={stopTextTex}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-3}
            polygonOffsetUnits={-3}
            roughness={0.65}
          />
        </mesh>
      )}
      {built.mergedArrowsLeft.attributes.position && (
        <mesh geometry={built.mergedArrowsLeft} renderOrder={2}>
          <meshStandardMaterial
            map={arrowTextures.left}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            roughness={0.72}
          />
        </mesh>
      )}
      {built.mergedArrowsStraight.attributes.position && (
        <mesh geometry={built.mergedArrowsStraight} renderOrder={2}>
          <meshStandardMaterial
            map={arrowTextures.straight}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            roughness={0.72}
          />
        </mesh>
      )}
      {built.mergedArrowsRight.attributes.position && (
        <mesh geometry={built.mergedArrowsRight} renderOrder={2}>
          <meshStandardMaterial
            map={arrowTextures.right}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            roughness={0.72}
          />
        </mesh>
      )}

      {showSemanticOverlay &&
        built.semanticSplines.map((sp) => (
          <SemanticSplineLine key={sp.id} points={sp.points} color={sp.color} />
        ))}
      {showSemanticOverlay &&
        built.activeInters.slice(0, 60).map((inter) => (
          <mesh
            key={`ring_${inter.id}`}
            position={[inter.x, getTerrainHeight(inter.x, inter.z, slopeMult) + 0.14, inter.z]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <ringGeometry args={[inter.setback - 0.15, inter.setback + 0.15, 24]} />
            <meshBasicMaterial color="#22d3ee" transparent opacity={0.75} side={THREE.DoubleSide} />
          </mesh>
        ))}

      {nearbyProps.map((p) => (
        <RigidBody
          key={p.id}
          type="fixed"
          position={[p.x, p.y, p.z]}
          onCollisionEnter={() => registerCollision(p.label)}
        >
          <CuboidCollider args={[p.hw, p.hh, p.hd]} />
        </RigidBody>
      ))}

      {routeRibbon && (
        <group name="gps-route-3d">
          {routeRibbon.ribbonGeom && routeRibbon.ribbonGeom.attributes.position && (
            <mesh geometry={routeRibbon.ribbonGeom} renderOrder={5}>
              <meshBasicMaterial
                map={gpsRibbonTex}
                color="#ffffff"
                transparent
                opacity={0.94}
                depthWrite={false}
                side={THREE.DoubleSide}
                polygonOffset
                polygonOffsetFactor={-4}
                polygonOffsetUnits={-4}
                toneMapped={false}
              />
            </mesh>
          )}
          <group position={[routeRibbon.destX, routeRibbon.destY + 0.15, routeRibbon.destZ]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[1.6, 2.35, 32]} />
              <meshBasicMaterial color={routeColor} transparent opacity={0.9} side={THREE.DoubleSide} />
            </mesh>
            <mesh position={[0, 14, 0]}>
              <cylinderGeometry args={[0.25, 1.15, 28, 16, 1, true]} />
              <meshBasicMaterial
                color={routeColor}
                transparent
                opacity={0.24}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
          </group>
        </group>
      )}
    </group>
  );
};

/** Mixed Vancouver Pacific Northwest Trees: Coastal Douglas Fir / Cedar Evergreens + Broadleaf Street Maples */
const InstancedTrees: React.FC<{ trees: Array<{ x: number; y: number; z: number; scale: number }> }> = ({
  trees,
}) => {
  const { evergreens, broadleaf } = useMemo(() => {
    const ev: Array<{ x: number; y: number; z: number; scale: number }> = [];
    const bl: Array<{ x: number; y: number; z: number; scale: number }> = [];
    trees.forEach((t, i) => {
      if (i % 2 === 0) ev.push(t);
      else bl.push(t);
    });
    return { evergreens: ev, broadleaf: bl };
  }, [trees]);

  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const crownRef = useRef<THREE.InstancedMesh>(null);
  const pineLowRef = useRef<THREE.InstancedMesh>(null);
  const pineHighRef = useRef<THREE.InstancedMesh>(null);

  React.useLayoutEffect(() => {
    const dummy = new THREE.Object3D();
    trees.forEach((t, i) => {
      dummy.position.set(t.x, t.y + 1.15 * t.scale, t.z);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      trunkRef.current?.setMatrixAt(i, dummy.matrix);
    });
    broadleaf.forEach((t, i) => {
      dummy.position.set(t.x, t.y + 3.65 * t.scale, t.z);
      dummy.scale.set(t.scale * 1.05, t.scale * 0.92, t.scale * 1.05);
      dummy.updateMatrix();
      crownRef.current?.setMatrixAt(i, dummy.matrix);
    });
    evergreens.forEach((t, i) => {
      dummy.position.set(t.x, t.y + 2.85 * t.scale, t.z);
      dummy.scale.set(t.scale * 0.88, t.scale * 0.92, t.scale * 0.88);
      dummy.updateMatrix();
      pineLowRef.current?.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, t.y + 4.6 * t.scale, t.z);
      dummy.scale.set(t.scale * 0.64, t.scale * 0.84, t.scale * 0.64);
      dummy.updateMatrix();
      pineHighRef.current?.setMatrixAt(i, dummy.matrix);
    });
    if (trunkRef.current) trunkRef.current.instanceMatrix.needsUpdate = true;
    if (crownRef.current) crownRef.current.instanceMatrix.needsUpdate = true;
    if (pineLowRef.current) pineLowRef.current.instanceMatrix.needsUpdate = true;
    if (pineHighRef.current) pineHighRef.current.instanceMatrix.needsUpdate = true;
  }, [trees, evergreens, broadleaf]);

  if (trees.length === 0) return null;
  return (
    <>
      <instancedMesh ref={trunkRef} args={[undefined, undefined, trees.length]} castShadow>
        <cylinderGeometry args={[0.13, 0.22, 3.3, 6]} />
        <meshStandardMaterial color="#5b4032" roughness={0.95} />
      </instancedMesh>
      {broadleaf.length > 0 && (
        <instancedMesh ref={crownRef} args={[undefined, undefined, broadleaf.length]} castShadow>
          <dodecahedronGeometry args={[1.68, 1]} />
          <meshStandardMaterial color="#367a44" roughness={0.85} />
        </instancedMesh>
      )}
      {evergreens.length > 0 && (
        <>
          <instancedMesh ref={pineLowRef} args={[undefined, undefined, evergreens.length]} castShadow>
            <coneGeometry args={[1.45, 3.2, 8]} />
            <meshStandardMaterial color="#2a6244" roughness={0.86} flatShading />
          </instancedMesh>
          <instancedMesh ref={pineHighRef} args={[undefined, undefined, evergreens.length]} castShadow>
            <coneGeometry args={[1.25, 2.9, 8]} />
            <meshStandardMaterial color="#347652" roughness={0.84} flatShading />
          </instancedMesh>
        </>
      )}
    </>
  );
};

const InstancedStreetLamps: React.FC<{
  lamps: Array<{ x: number; y: number; z: number; rotY: number }>;
}> = ({ lamps }) => {
  const poleRef = useRef<THREE.InstancedMesh>(null);
  const headRef = useRef<THREE.InstancedMesh>(null);
  const headMatRef = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(() => {
    if (headMatRef.current) {
      headMatRef.current.emissiveIntensity = liveWorldRefs.lampEmissiveIntensity;
    }
  });

  React.useLayoutEffect(() => {
    const dummy = new THREE.Object3D();
    lamps.forEach((l, i) => {
      dummy.position.set(l.x, l.y + 2.95, l.z);
      dummy.rotation.set(0, l.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleRef.current?.setMatrixAt(i, dummy.matrix);

      const hx = l.x + Math.sin(l.rotY) * 1.1;
      const hz = l.z + Math.cos(l.rotY) * 1.1;
      dummy.position.set(hx, l.y + 6.3, hz);
      dummy.updateMatrix();
      headRef.current?.setMatrixAt(i, dummy.matrix);
    });
    if (poleRef.current) poleRef.current.instanceMatrix.needsUpdate = true;
    if (headRef.current) headRef.current.instanceMatrix.needsUpdate = true;
  }, [lamps]);

  if (lamps.length === 0) return null;
  return (
    <>
      <instancedMesh ref={poleRef} args={[undefined, undefined, lamps.length]}>
        <cylinderGeometry args={[0.08, 0.12, 7.0, 6]} />
        <meshStandardMaterial color="#475569" metalness={0.65} roughness={0.35} />
      </instancedMesh>
      <instancedMesh ref={headRef} args={[undefined, undefined, lamps.length]}>
        <boxGeometry args={[0.36, 0.14, 0.72]} />
        <meshStandardMaterial
          ref={headMatRef}
          color="#fef08a"
          emissive="#fde047"
          emissiveIntensity={0.45}
        />
      </instancedMesh>
    </>
  );
};

const SemanticSplineLine: React.FC<{ points: THREE.Vector3[]; color: string }> = ({
  points,
  color,
}) => {
  const lineObj = useMemo(() => {
    const g = new THREE.BufferGeometry().setFromPoints(points);
    const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 });
    return new THREE.Line(g, m);
  }, [points, color]);

  return <primitive object={lineObj} />;
};

const VancouverStreetSignPost: React.FC<{
  inter: IntersectionNode;
  x: number;
  z: number;
  baseY: number;
}> = ({ inter, x, z, baseY }) => {
  const [nameA, nameB] = inter.streetNames;
  const texA = useMemo(() => getVancouverStreetSignTexture(nameA), [nameA]);
  const texB = useMemo(() => getVancouverStreetSignTexture(nameB), [nameB]);

  return (
    <group position={[x, baseY, z]}>
      <mesh position={[0, 1.7, 0]}>
        <cylinderGeometry args={[0.05, 0.06, 3.8, 6]} />
        <meshStandardMaterial color="#64748b" metalness={0.7} roughness={0.3} />
      </mesh>
      <mesh position={[0, 3.45, 0]}>
        <boxGeometry args={[1.65, 0.36, 0.05]} />
        <meshStandardMaterial map={texA} roughness={0.4} />
      </mesh>
      <mesh position={[0, 3.85, 0]} rotation={[0, Math.PI / 2, 0]}>
        <boxGeometry args={[1.65, 0.36, 0.05]} />
        <meshStandardMaterial map={texB} roughness={0.4} />
      </mesh>
    </group>
  );
};

export {};
