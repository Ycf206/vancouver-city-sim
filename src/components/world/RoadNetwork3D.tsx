import React, { useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { IntersectionNode, RoadMapData, RoadSegment, RoadSignDef, Vec2 } from '../../types/map';
import {
  buildDrapedDecalQuad,
  buildIntersectionPolygonGeometry,
  buildRealSidewalkRibbonGeometry,
  buildRoadMeshGeometry,
  buildSidewalkGeometry,
  getRoadWidth,
  sampleRoadWithSetback,
} from '../../utils/roadGeometry';
import {
  getBCRoadSignTexture,
  getCrosswalkTexture,
  getIntersectionAsphaltTexture,
  getRoadTexture,
  getSpeedLimitSignTexture,
  getStopLineTexture,
  getStopPavementTextTexture,
  getTurnArrowTexture,
  getVancouverStreetSignTexture,
} from '../../utils/roadTextures';
import { getTerrainHeight } from '../../utils/terrain';
import { mergeBufferGeometries } from '../../utils/geometryMerge';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';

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

export const RoadNetwork3D: React.FC<RoadNetwork3DProps> = ({ mapData }) => {
  const mode = useSimStore((s) => s.mode);
  const enableHills = useSimStore((s) => s.settings.enableHills);
  const slopeIntensity = useSimStore((s) => s.settings.slopeIntensity);
  const showSemanticOverlay = useSimStore((s) => s.showSemanticOverlay);
  const activeRoute = useSimStore((s) => s.activeRoute);
  const routeColor = useSimStore((s) => s.settings.routeColor);
  const registerCollision = useSimStore((s) => s.registerCollision);

  const slopeMult = enableHills ? slopeIntensity : 0;

  // Dynamic map bounds so terrain cleanly covers small Tester maps AND huge 2.5km x 2.0km Point Grey!
  const mapBounds = useMemo(() => {
    let minX = -220;
    let maxX = 220;
    let minZ = -220;
    let maxZ = 220;
    if (mapData.roads.length > 0) {
      minX = Infinity;
      maxX = -Infinity;
      minZ = Infinity;
      maxZ = -Infinity;
      for (const r of mapData.roads) {
        for (const p of r.points) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
      }
      minX -= 160;
      maxX += 160;
      minZ -= 160;
      maxZ += 160;
    }
    return {
      cx: (minX + maxX) / 2,
      cz: (minZ + maxZ) / 2,
      w: Math.max(480, maxX - minX),
      h: Math.max(480, maxZ - minZ),
    };
  }, [mapData]);

  // Subdivided 3D Terrain Ground Mesh draped directly on real Vancouver 1m Contour Grid!
  // Lowered by -0.48m underneath roads (+0.082m with -0.72m skirts) so grass NEVER pokes through asphalt on hills!
  const terrainGeom = useMemo(() => {
    const segs = mapBounds.w > 1000 ? 140 : 90;
    const geom = new THREE.PlaneGeometry(mapBounds.w, mapBounds.h, segs, segs);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i) + mapBounds.cx;
      const vz = pos.getZ(i) + mapBounds.cz;
      const h = getTerrainHeight(vx, vz, mode, slopeMult);
      pos.setY(i, h - 0.48);
    }
    geom.computeVertexNormals();
    return geom;
  }, [mapBounds, mode, slopeMult]);

  const built = useMemo(() => {
    const hFn = (x: number, z: number) => getTerrainHeight(x, z, mode, slopeMult);
    const interMap = new Map<string, IntersectionNode>(
      mapData.intersections.map((i) => [i.id, i])
    );

    const cornerMap = new Map<string, Vec2[]>();
    mapData.intersections.forEach((i) => cornerMap.set(i.id, []));

    // Group road meshes by texture key -> merge into ~6 single WebGL draw calls even for 1,200+ Point Grey streets!
    const roadGroups = new Map<string, { texture: THREE.CanvasTexture; geoms: THREE.BufferGeometry[] }>();
    const sidewalkGeoms: THREE.BufferGeometry[] = [];
    const intersectionGeoms: THREE.BufferGeometry[] = [];

    // Merged Terrain-Draped Ground Markings (ZERO 220 CAP! Every Stop Sign & Traffic Light gets full markings!)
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
    const propColliders: PropCollider[] = [];

    const isLargeMap = mapData.roads.length > 60;
    let treeIdx = 0;

    // Helper: add crisp draped crosswalk, stop line, "STOP" stencil & turn arrows for an intersection approach
    const pushApproachMarkings = (
      inter: IntersectionNode,
      road: RoadSegment,
      edgeX: number,
      edgeZ: number,
      atx: number, // unit forward direction INTO the intersection
      atz: number,
      width: number,
      halfW: number,
      totalDist: number
    ) => {
      if (totalDist < 6) return;
      const anx = -atz; // right normal facing into the intersection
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

      // 1. Zebra Crosswalk at every signal, stop intersection, or collector/arterial junction
      if (isMajor) {
        const cwX = edgeX - atx * 1.9;
        const cwZ = edgeZ - atz * 1.9;
        crosswalkGeoms.push(
          buildDrapedDecalQuad(cwX, cwZ, width * 0.92, 2.55, atx, atz, 0.104, hFn)
        );
      }

      // 2. Thick White Stop Line at EVERY Traffic Signal & EVERY Stop Sign approach!
      // Constrain width strictly to motor-vehicle travel lanes so stop lines never overlap green bike lanes.
      if (isSignal || isStopApproach) {
        const hasBike = road.cycleway === 'lane' || road.cycleway === 'protected';
        const bikeSideW = hasBike ? (road.oneway ? 1.7 : 1.5) : 0;
        const driveHalf = Math.max(2.6, halfW - (road.oneway ? 0 : bikeSideW));
        const shiftRight = road.oneway ? -bikeSideW * 0.5 : driveHalf * 0.5;
        const slX = edgeX - atx * 4.0 + anx * shiftRight;
        const slZ = edgeZ - atz * 4.0 + anz * shiftRight;
        const stopW = road.oneway ? Math.max(3.0, width - bikeSideW - 0.3) : driveHalf * 0.90;
        stopLineGeoms.push(
          buildDrapedDecalQuad(slX, slZ, stopW, 0.78, atx, atz, 0.109, hFn)
        );

        // 3. White "STOP" Pavement Stencil painted behind the stop line at every Stop Sign approach!
        if (isStopApproach && totalDist >= 10.5) {
          const stX = edgeX - atx * 7.2 + anx * shiftRight;
          const stZ = edgeZ - atz * 7.2 + anz * shiftRight;
          const stencilW = Math.min(3.3, stopW * 0.86);
          stopTextGeoms.push(
            buildDrapedDecalQuad(stX, stZ, stencilW, 2.1, atx, atz, 0.107, hFn)
          );
        }
      }

      // 4. Pavement Turn Arrows (from explicit road.turnArrows OR real Vancouver Turn Bay GeoJSON!)
      if (totalDist >= 14.5) {
        const hasLeftBay = inter.leftTurnBays?.includes(approachDir) ?? false;
        const hasRightBay = inter.rightTurnBays?.includes(approachDir) ?? false;
        const arrows = new Set<'left' | 'straight' | 'right'>(road.turnArrows || []);
        if (hasLeftBay) arrows.add('left');
        if (hasRightBay) arrows.add('right');
        if (isSignal && road.lanes >= 4 && arrows.size === 0) arrows.add('straight');

        if (arrows.size > 0) {
          const shiftRight = road.oneway ? 0 : halfW * 0.45;
          const arX = edgeX - atx * 10.2 + anx * shiftRight;
          const arZ = edgeZ - atz * 10.2 + anz * shiftRight;
          const primaryArrow = arrows.has('left')
            ? 'left'
            : arrows.has('right')
              ? 'right'
              : 'straight';
          const q = buildDrapedDecalQuad(arX, arZ, 2.0, 3.3, atx, atz, 0.106, hFn);
          if (primaryArrow === 'left') arrowLeftGeoms.push(q);
          else if (primaryArrow === 'right') arrowRightGeoms.push(q);
          else arrowStraightGeoms.push(q);
        }
      }
    };

    for (let rIdx = 0; rIdx < mapData.roads.length; rIdx++) {
      const road = mapData.roads[rIdx];
      const width = getRoadWidth(road);
      const halfW = width / 2;
      const samples = sampleRoadWithSetback(road, interMap);
      if (samples.length < 2) continue;

      const geom = buildRoadMeshGeometry(samples, width, 0.082, hFn);
      const texKey = `${road.highway}_${road.oneway}_${road.lanes}_${road.lanesForward}_${road.lanesBackward}_${road.cycleway}`;
      if (!roadGroups.has(texKey)) {
        roadGroups.set(texKey, {
          texture: getRoadTexture({
            highway: road.highway,
            oneway: road.oneway,
            lanes: road.lanes,
            lanesForward: road.lanesForward,
            lanesBackward: road.lanesBackward,
            cycleway: road.cycleway,
          }),
          geoms: [],
        });
      }
      roadGroups.get(texKey)!.geoms.push(geom);

      // Base concrete curbs along every road (0.17m height; real surveyed sidewalks sit above at 0.215m!)
      sidewalkGeoms.push(buildSidewalkGeometry(samples, width, 'left', 1.85, 0.17, hFn));
      sidewalkGeoms.push(buildSidewalkGeometry(samples, width, 'right', 1.85, 0.17, hFn));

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
            totalDist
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
            totalDist
          );
        }
      }

      // Place Lamps & Trees smoothly via InstancedMesh arrays (capped cleanly for huge Point Grey map!)
      const lampStep = isLargeMap ? 58 : 28;
      const treeStep = isLargeMap ? 44 : 21;
      let nextLamp = 16;
      let nextTree = 12;

      for (const s of samples) {
        if (s.dist >= nextLamp && s.dist < totalDist - 8 && lamps.length < 520) {
          const sideOff = halfW + 1.15;
          const rx = s.x + s.nx * sideOff;
          const rz = s.z + s.nz * sideOff;
          const ry = hFn(rx, rz) + 0.15;
          lamps.push({ x: rx, y: ry, z: rz, rotY: Math.atan2(-s.nx, -s.nz) });
          propColliders.push({ id: `lp_${lamps.length}`, label: '路燈柱', x: rx, y: ry + 2.5, z: rz, hw: 0.16, hh: 2.5, hd: 0.16 });
          nextLamp += lampStep;
        }
        if (s.dist >= nextTree && s.dist < totalDist - 8 && trees.length < 750) {
          const sideOff = halfW + 1.85;
          const sc = 0.85 + ((treeIdx++ * 37) % 35) / 100;
          const rx = s.x + s.nx * sideOff;
          const rz = s.z + s.nz * sideOff;
          const ry = hFn(rx, rz) + 0.15;
          trees.push({ x: rx, y: ry, z: rz, scale: sc });
          propColliders.push({ id: `tr_${trees.length}`, label: '行道樹', x: rx, y: ry + 2.0, z: rz, hw: 0.24, hh: 2.0, hd: 0.24 });
          nextTree += treeStep;
        }
      }

      // Fire Hydrants & TransLink Bus Shelters on arterials
      if (samples.length > 3 && (!isLargeMap || rIdx % 4 === 0) && hydrants.length < 90) {
        const hs = samples[Math.floor(samples.length * 0.3)];
        const hx = hs.x + hs.nx * (halfW + 0.72);
        const hz = hs.z + hs.nz * (halfW + 0.72);
        const hy = hFn(hx, hz) + 0.15;
        hydrants.push({ x: hx, y: hy, z: hz });
        propColliders.push({ id: `hy_${hydrants.length}`, label: '消防栓 (Fire Hydrant)', x: hx, y: hy + 0.45, z: hz, hw: 0.22, hh: 0.45, hd: 0.22 });
      }

      if ((road.highway === 'secondary' || road.highway === 'primary') && samples.length > 4 && (!isLargeMap || rIdx % 4 === 0) && busStops.length < 36) {
        const bs = samples[Math.floor(samples.length * 0.55)];
        const bx = bs.x + bs.nx * (halfW + 1.55);
        const bz = bs.z + bs.nz * (halfW + 1.55);
        const by = hFn(bx, bz) + 0.15;
        busStops.push({ x: bx, y: by, z: bz, rotY: Math.atan2(-bs.nx, -bs.nz) });
        propColliders.push({ id: `bs_${busStops.length}`, label: 'TransLink 巴士站', x: bx, y: by + 1.2, z: bz, hw: 1.4, hh: 1.2, hd: 0.65 });
      }

      // BC Regulatory Speed Limit Signs (50 / 30 km/h from real GeoJSON!)
      if (samples.length > 2 && (!isLargeMap || rIdx % 3 === 0) && speedSigns.length < 130) {
        const s = samples[Math.min(1, samples.length - 1)];
        const sx = s.x + s.nx * (halfW + 0.9);
        const sz = s.z + s.nz * (halfW + 0.9);
        speedSigns.push({
          x: sx,
          y: hFn(sx, sz) + 0.15,
          z: sz,
          rotY: Math.atan2(-s.tx, -s.tz),
          limit: road.speedLimitKmh,
        });
      }

      if (showSemanticOverlay && rIdx < 160) {
        semanticSplines.push({
          id: road.id,
          points: samples.map((s) => new THREE.Vector3(s.x, hFn(s.x, s.z) + 0.2, s.z)),
          color: !road.oneway && road.highway !== 'residential' ? '#f59e0b' : '#38bdf8',
        });
      }
    }

    // Merge all road geometries per texture bucket (only ~5 draw calls for 800 streets!)
    const mergedRoadBatches = Array.from(roadGroups.entries()).map(([key, grp]) => {
      const merged = mergeBufferGeometries(grp.geoms);
      grp.geoms.forEach((g) => g.dispose());
      return { key, geom: merged, texture: grp.texture };
    });

    const mergedSidewalks = mergeBufferGeometries(sidewalkGeoms);
    sidewalkGeoms.forEach((g) => g.dispose());

    // Build Real City of Vancouver Sidewalks (from sidewalk-condition-rating API) grouped by condition!
    const realSwGood: THREE.BufferGeometry[] = [];
    const realSwFair: THREE.BufferGeometry[] = [];
    const realSwPoor: THREE.BufferGeometry[] = [];
    if (mapData.sidewalks && mapData.sidewalks.length > 0) {
      for (const sw of mapData.sidewalks) {
        const g = buildRealSidewalkRibbonGeometry(sw.points, sw.width || 1.9, hFn);
        if (!g.attributes.position) continue;
        if (sw.condition === 'poor') realSwPoor.push(g);
        else if (sw.condition === 'fair') realSwFair.push(g);
        else realSwGood.push(g);
      }
    }
    const mergedRealSwGood = mergeBufferGeometries(realSwGood);
    const mergedRealSwFair = mergeBufferGeometries(realSwFair);
    const mergedRealSwPoor = mergeBufferGeometries(realSwPoor);
    realSwGood.forEach((g) => g.dispose());
    realSwFair.forEach((g) => g.dispose());
    realSwPoor.forEach((g) => g.dispose());

    // Build and merge all intersection asphalt polygons into 1 draw call!
    for (const inter of mapData.intersections) {
      const poly = buildIntersectionPolygonGeometry(inter, cornerMap.get(inter.id) || [], hFn);
      poly.translate(inter.x, 0, inter.z);
      intersectionGeoms.push(poly);
    }
    const mergedIntersections = mergeBufferGeometries(intersectionGeoms);
    intersectionGeoms.forEach((g) => g.dispose());

    // Merge ALL terrain-draped ground markings into 6 ultra-fast draw calls (ZERO cap!)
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

    // Resolve BC Road Signs (MERGE, ONE WAY, SCHOOL 30, CROSSWALK, YIELD, NO LEFT/RIGHT TURN, NRTOR)
    const placedSigns: Array<RoadSignDef & { y: number }> = (mapData.roadSigns || []).map((rs) => ({
      ...rs,
      y: hFn(rs.x, rs.z) + 0.15,
    }));

    return {
      mergedRoadBatches,
      mergedSidewalks,
      mergedRealSwGood,
      mergedRealSwFair,
      mergedRealSwPoor,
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
      placedSigns,
      propColliders,
    };
  }, [mapData, mode, slopeMult, showSemanticOverlay]);

  // Dynamic local prop colliders (within 65m of player for 100% solid pole/tree/hydrant/bus stop crashes at 60 FPS!)
  const lastPropPos = useRef({ x: 999999, z: 999999 });
  const [nearbyProps, setNearbyProps] = useState<PropCollider[]>(() =>
    built.propColliders.slice(0, 20)
  );

  useFrame(() => {
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;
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

  // Build 3D Glowing GTA GPS Route Ribbon
  const routeRibbon = useMemo(() => {
    if (!activeRoute || activeRoute.points.length < 2) return null;
    const hFn = (x: number, z: number) => getTerrainHeight(x, z, mode, slopeMult);
    const pts3D: THREE.Vector3[] = [];
    for (let i = 0; i < activeRoute.points.length - 1; i++) {
      const a = activeRoute.points[i];
      const b = activeRoute.points[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(2, Math.ceil(segLen / 4));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const px = a.x + (b.x - a.x) * t;
        const pz = a.z + (b.z - a.z) * t;
        pts3D.push(new THREE.Vector3(px, hFn(px, pz) + 0.18, pz));
      }
    }
    const last = activeRoute.points[activeRoute.points.length - 1];
    const lastY = hFn(last.x, last.z);
    pts3D.push(new THREE.Vector3(last.x, lastY + 0.18, last.z));

    const curve = new THREE.CatmullRomCurve3(pts3D);
    const tube = new THREE.TubeGeometry(curve, Math.min(320, Math.max(24, pts3D.length * 2)), 0.36, 6, false);
    return { tube, destX: last.x, destY: lastY, destZ: last.z };
  }, [activeRoute, mode, slopeMult]);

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

  return (
    <group name="vancouver-road-network">
      {/* 3D Terrain Ground Mesh draped on real Vancouver 1m Contour Elevation! */}
      <mesh geometry={terrainGeom} position={[mapBounds.cx, 0, mapBounds.cz]} receiveShadow>
        <meshStandardMaterial color="#3c523c" roughness={0.95} />
      </mesh>

      {/* Merged Road Surfaces (~5 draw calls for ALL Point Grey streets!) */}
      {built.mergedRoadBatches.map((batch) => (
        <mesh key={batch.key} geometry={batch.geom} receiveShadow>
          <meshStandardMaterial map={batch.texture} roughness={0.86} metalness={0.05} />
        </mesh>
      ))}

      {/* Single Draw Call Merged Base Sidewalks & Curbs */}
      {built.mergedSidewalks.attributes.position && (
        <mesh geometry={built.mergedSidewalks} receiveShadow castShadow>
          <meshStandardMaterial color="#9ea8b3" roughness={0.92} />
        </mesh>
      )}

      {/* Real City of Vancouver Sidewalks (sidewalk-condition-rating API) grouped by official condition */}
      {built.mergedRealSwGood.attributes.position && (
        <mesh geometry={built.mergedRealSwGood} receiveShadow>
          <meshStandardMaterial color="#d8dee6" roughness={0.86} />
        </mesh>
      )}
      {built.mergedRealSwFair.attributes.position && (
        <mesh geometry={built.mergedRealSwFair} receiveShadow>
          <meshStandardMaterial color="#b4bcc6" roughness={0.92} />
        </mesh>
      )}
      {built.mergedRealSwPoor.attributes.position && (
        <mesh geometry={built.mergedRealSwPoor} receiveShadow>
          <meshStandardMaterial color="#8c8882" roughness={0.97} />
        </mesh>
      )}

      {/* Single Draw Call Merged Seamless Hill-Draped Intersection Asphalt Aprons */}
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

      {/* High-Performance Instanced Boulevard Trees & Street Lamps */}
      <InstancedTrees trees={built.trees} />
      <InstancedStreetLamps lamps={built.lamps} />

      {/* Red Vancouver Fire Hydrants */}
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

      {/* TransLink Bus Stop Shelters */}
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

      {/* BC Regulatory Speed Limit Signs (50 / 30 km/h from real GeoJSON!) */}
      {built.speedSigns.map((sign, idx) => (
        <group key={`spd_${idx}`} position={[sign.x, sign.y, sign.z]} rotation={[0, sign.rotY, 0]}>
          <mesh position={[0, 1.35, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 2.7, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
          </mesh>
          <mesh position={[0, 2.35, 0.05]}>
            <planeGeometry args={[0.68, 0.9]} />
            <meshStandardMaterial
              map={getSpeedLimitSignTexture(sign.limit)}
              side={THREE.DoubleSide}
              roughness={0.4}
            />
          </mesh>
        </group>
      ))}

      {/* Real BC Traffic Warning & Regulatory Signs: MERGE, ONE WAY, SCHOOL 30, CROSSWALK, YIELD */}
      {built.placedSigns.map((sign) => (
        <group key={sign.id} position={[sign.x, sign.y, sign.z]} rotation={[0, sign.rotY, 0]}>
          <mesh position={[0, 1.4, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 2.8, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
          </mesh>
          <mesh position={[0, 2.45, 0.05]}>
            <planeGeometry args={[0.92, 0.92]} />
            <meshStandardMaterial
              map={getBCRoadSignTexture(sign.kind)}
              transparent
              side={THREE.DoubleSide}
              roughness={0.4}
            />
          </mesh>
        </group>
      ))}

      {/* Iconic Vancouver Green Street Name Signs at Signalized / Major Intersections */}
      {mapData.intersections
        .filter((inter, idx) => inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal' || idx % 4 === 0)
        .slice(0, 60)
        .map((inter) => (
          <VancouverStreetSignPost
            key={`sign_${inter.id}`}
            inter={inter}
            baseY={getTerrainHeight(inter.x, inter.z, mode, slopeMult) + 0.15}
          />
        ))}

      {/* Merged Terrain-Draped Anti-Flicker Markings Layer (ALL Crosswalks, Stop Lines, "STOP" Stencils & Arrows!) */}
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

      {/* Semantic Debug Splines & Setback Rings */}
      {showSemanticOverlay &&
        built.semanticSplines.map((sp) => (
          <SemanticSplineLine key={sp.id} points={sp.points} color={sp.color} />
        ))}
      {showSemanticOverlay &&
        mapData.intersections.slice(0, 60).map((inter) => (
          <mesh
            key={`ring_${inter.id}`}
            position={[inter.x, getTerrainHeight(inter.x, inter.z, mode, slopeMult) + 0.12, inter.z]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <ringGeometry args={[inter.setback - 0.15, inter.setback + 0.15, 24]} />
            <meshBasicMaterial color="#22d3ee" transparent opacity={0.75} side={THREE.DoubleSide} />
          </mesh>
        ))}

      {/* Dynamic Local Rapier Prop Colliders (Street Lamps, Trees, Hydrants, TransLink Shelters) */}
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

      {/* Residential Street-Parked Cars */}
      {mapData.parkedCars.map((pc) => {
        const y = getTerrainHeight(pc.x, pc.z, mode, slopeMult) + 0.65;
        return (
          <RigidBody
            key={pc.id}
            type="fixed"
            position={[pc.x, y, pc.z]}
            rotation={[0, pc.rotationY, 0]}
            onCollisionEnter={() => registerCollision('路邊停泊車輛')}
          >
            <CuboidCollider args={[0.92, 0.65, 2.18]} />
            <StaticCarMesh color={pc.color} />
          </RigidBody>
        );
      })}

      {/* 3D Glowing GTA GPS Navigation Route Ribbon + Destination Beacon */}
      {routeRibbon && (
        <group name="gta-gps-route-3d">
          <mesh geometry={routeRibbon.tube} renderOrder={4}>
            <meshStandardMaterial
              color={routeColor}
              emissive={routeColor}
              emissiveIntensity={1.6}
              transparent
              opacity={0.8}
              roughness={0.2}
            />
          </mesh>
          <group position={[routeRibbon.destX, routeRibbon.destY + 0.15, routeRibbon.destZ]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[1.8, 2.6, 32]} />
              <meshBasicMaterial color={routeColor} transparent opacity={0.9} side={THREE.DoubleSide} />
            </mesh>
            <mesh position={[0, 16, 0]}>
              <cylinderGeometry args={[0.4, 1.4, 32, 16, 1, true]} />
              <meshBasicMaterial
                color={routeColor}
                transparent
                opacity={0.28}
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

/** Renders ALL boulevard trees across Point Grey in just 2 InstancedMesh draw calls! */
const InstancedTrees: React.FC<{ trees: Array<{ x: number; y: number; z: number; scale: number }> }> = ({
  trees,
}) => {
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const crownRef = useRef<THREE.InstancedMesh>(null);

  React.useLayoutEffect(() => {
    const dummy = new THREE.Object3D();
    trees.forEach((t, i) => {
      dummy.position.set(t.x, t.y + 1.1 * t.scale, t.z);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      trunkRef.current?.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, t.y + 3.55 * t.scale, t.z);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      crownRef.current?.setMatrixAt(i, dummy.matrix);
    });
    if (trunkRef.current) trunkRef.current.instanceMatrix.needsUpdate = true;
    if (crownRef.current) crownRef.current.instanceMatrix.needsUpdate = true;
  }, [trees]);

  if (trees.length === 0) return null;
  return (
    <>
      <instancedMesh ref={trunkRef} args={[undefined, undefined, trees.length]} castShadow>
        <cylinderGeometry args={[0.14, 0.22, 3.4, 6]} />
        <meshStandardMaterial color="#5c4033" roughness={0.95} />
      </instancedMesh>
      <instancedMesh ref={crownRef} args={[undefined, undefined, trees.length]} castShadow>
        <dodecahedronGeometry args={[1.6, 1]} />
        <meshStandardMaterial color="#2e6b3e" roughness={0.85} />
      </instancedMesh>
    </>
  );
};

/** Renders ALL street lamps across Point Grey in just 2 InstancedMesh draw calls! */
const InstancedStreetLamps: React.FC<{
  lamps: Array<{ x: number; y: number; z: number; rotY: number }>;
}> = ({ lamps }) => {
  const poleRef = useRef<THREE.InstancedMesh>(null);
  const headRef = useRef<THREE.InstancedMesh>(null);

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
        <meshStandardMaterial color="#fef08a" emissive="#fef08a" emissiveIntensity={0.45} />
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

const VancouverStreetSignPost: React.FC<{ inter: IntersectionNode; baseY: number }> = ({
  inter,
  baseY,
}) => {
  const [nameA, nameB] = inter.streetNames;
  const texA = useMemo(() => getVancouverStreetSignTexture(nameA), [nameA]);
  const texB = useMemo(() => getVancouverStreetSignTexture(nameB), [nameB]);
  const off = inter.setback + 1.2;

  return (
    <group position={[inter.x + off, baseY, inter.z - off]}>
      <mesh position={[0, 1.8, 0]}>
        <cylinderGeometry args={[0.05, 0.06, 3.6, 6]} />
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

export const StaticCarMesh: React.FC<{ color: string }> = ({ color }) => (
  <group>
    <mesh position={[0, -0.1, 0]} castShadow receiveShadow>
      <boxGeometry args={[1.82, 0.62, 4.3]} />
      <meshStandardMaterial color={color} metalness={0.45} roughness={0.35} />
    </mesh>
    <mesh position={[0, 0.42, 0.12]} castShadow>
      <boxGeometry args={[1.56, 0.56, 2.25]} />
      <meshStandardMaterial color={color} metalness={0.4} roughness={0.35} />
    </mesh>
    <mesh position={[0, 0.42, 0.12]}>
      <boxGeometry args={[1.59, 0.42, 1.9]} />
      <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.15} />
    </mesh>
    <mesh position={[-0.6, -0.05, -2.16]}>
      <boxGeometry args={[0.36, 0.18, 0.04]} />
      <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={0.6} />
    </mesh>
    <mesh position={[0.6, -0.05, -2.16]}>
      <boxGeometry args={[0.36, 0.18, 0.04]} />
      <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={0.6} />
    </mesh>
    <mesh position={[-0.6, -0.05, 2.16]}>
      <boxGeometry args={[0.42, 0.16, 0.04]} />
      <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={0.5} />
    </mesh>
    <mesh position={[0.6, -0.05, 2.16]}>
      <boxGeometry args={[0.42, 0.16, 0.04]} />
      <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={0.5} />
    </mesh>
    {[
      [-0.88, -0.34, -1.32],
      [0.88, -0.34, -1.32],
      [-0.88, -0.34, 1.32],
      [0.88, -0.34, 1.32],
    ].map(([wx, wy, wz], idx) => (
      <mesh key={idx} position={[wx, wy, wz]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.33, 0.33, 0.24, 12]} />
        <meshStandardMaterial color="#0f172a" roughness={0.9} />
      </mesh>
    ))}
  </group>
);
