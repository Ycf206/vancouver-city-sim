import React, { useMemo } from 'react';
import * as THREE from 'three';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { IntersectionNode, RoadMapData, RoadSegment, Vec2 } from '../../types/map';
import {
  buildIntersectionPolygonGeometry,
  buildRoadMeshGeometry,
  buildSidewalkGeometry,
  getRoadWidth,
  sampleRoadWithSetback,
} from '../../utils/roadGeometry';
import {
  getCrosswalkTexture,
  getIntersectionAsphaltTexture,
  getRoadTexture,
  getSpeedLimitSignTexture,
  getStopLineTexture,
  getTurnArrowTexture,
  getVancouverStreetSignTexture,
} from '../../utils/roadTextures';
import { getTerrainHeight, getTerrainSlope } from '../../utils/terrain';
import { useSimStore } from '../../store/useSimStore';

interface RoadNetwork3DProps {
  mapData: RoadMapData;
}

interface ApproachDecal {
  id: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  pitchX: number;
  roadWidth: number;
  halfStopWidth: number;
  stopLineX: number;
  stopLineY: number;
  stopLineZ: number;
  arrowX: number;
  arrowY: number;
  arrowZ: number;
  arrows: ('left' | 'straight' | 'right')[];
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

  // Subdivided 3D Terrain Ground Mesh following exact Vancouver elevation!
  const terrainGeom = useMemo(() => {
    const geom = new THREE.PlaneGeometry(520, 520, 96, 96);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i) + 40;
      const h = getTerrainHeight(vx, vz, mode, slopeMult);
      pos.setY(i, h - 0.045);
    }
    geom.computeVertexNormals();
    return geom;
  }, [mode, slopeMult]);

  const built = useMemo(() => {
    const hFn = (x: number, z: number) => getTerrainHeight(x, z, mode, slopeMult);

    const interMap = new Map<string, IntersectionNode>(
      mapData.intersections.map((i) => [i.id, i])
    );

    const cornerMap = new Map<string, Vec2[]>();
    mapData.intersections.forEach((i) => cornerMap.set(i.id, []));

    const roadMeshes: Array<{
      road: RoadSegment;
      width: number;
      geom: THREE.BufferGeometry;
      sidewalkL: THREE.BufferGeometry;
      sidewalkR: THREE.BufferGeometry;
      texture: THREE.CanvasTexture;
      centerPoints: THREE.Vector3[];
      lamps: Array<{ x: number; y: number; z: number; rotY: number }>;
      trees: Array<{ x: number; y: number; z: number; scale: number }>;
      hydrants: Array<{ x: number; y: number; z: number }>;
      busStops: Array<{ x: number; y: number; z: number; rotY: number }>;
      speedSign?: { x: number; y: number; z: number; rotY: number; limit: number };
    }> = [];

    const decals: ApproachDecal[] = [];

    const computeDecalPitch = (x: number, z: number, tx: number, tz: number) => {
      const s = getTerrainSlope(x, z, mode, slopeMult);
      return -Math.atan(tx * s.dhdx + tz * s.dhdz);
    };

    for (const road of mapData.roads) {
      const width = getRoadWidth(road);
      const halfW = width / 2;
      const samples = sampleRoadWithSetback(road, interMap);
      if (samples.length < 2) continue;

      const geom = buildRoadMeshGeometry(samples, width, 0.014, hFn);
      const sidewalkL = buildSidewalkGeometry(samples, width, 'left', 2.4, 0.15, hFn);
      const sidewalkR = buildSidewalkGeometry(samples, width, 'right', 2.4, 0.15, hFn);
      const texture = getRoadTexture({
        highway: road.highway,
        oneway: road.oneway,
        lanes: road.lanes,
        lanesForward: road.lanesForward,
        lanesBackward: road.lanesBackward,
        cycleway: road.cycleway,
      });

      const first = samples[0];
      const last = samples[samples.length - 1];

      if (road.startIntersectionId && cornerMap.has(road.startIntersectionId)) {
        const arr = cornerMap.get(road.startIntersectionId)!;
        arr.push(
          { x: first.x - first.nx * halfW, z: first.z - first.nz * halfW },
          { x: first.x + first.nx * halfW, z: first.z + first.nz * halfW }
        );
        if (!road.oneway) {
          const rotY = Math.atan2(-first.tx, -first.tz);
          const cwX = first.x + first.tx * 1.4;
          const cwZ = first.z + first.tz * 1.4;
          const slX = first.x + first.tx * 3.5 - first.nx * (halfW * 0.46);
          const slZ = first.z + first.tz * 3.5 - first.nz * (halfW * 0.46);
          const arX = first.x + first.tx * 9.5 - first.nx * (halfW * 0.42);
          const arZ = first.z + first.tz * 9.5 - first.nz * (halfW * 0.42);
          decals.push({
            id: `${road.id}_start_decal`,
            x: cwX,
            y: hFn(cwX, cwZ) + 0.032,
            z: cwZ,
            rotY: rotY + Math.PI,
            pitchX: computeDecalPitch(cwX, cwZ, first.tx, first.tz),
            roadWidth: width,
            halfStopWidth: halfW * 0.88,
            stopLineX: slX,
            stopLineY: hFn(slX, slZ) + 0.035,
            stopLineZ: slZ,
            arrowX: arX,
            arrowY: hFn(arX, arZ) + 0.033,
            arrowZ: arZ,
            arrows: road.turnArrows || ['straight'],
          });
        }
      }

      if (road.endIntersectionId && cornerMap.has(road.endIntersectionId)) {
        const arr = cornerMap.get(road.endIntersectionId)!;
        arr.push(
          { x: last.x - last.nx * halfW, z: last.z - last.nz * halfW },
          { x: last.x + last.nx * halfW, z: last.z + last.nz * halfW }
        );
        const rotY = Math.atan2(last.tx, last.tz);
        const cwX = last.x - last.tx * 1.4;
        const cwZ = last.z - last.tz * 1.4;
        const shiftRight = road.oneway ? 0 : halfW * 0.46;
        const slX = last.x - last.tx * 3.5 + last.nx * shiftRight;
        const slZ = last.z - last.tz * 3.5 + last.nz * shiftRight;
        const arX = last.x - last.tx * 9.5 + last.nx * (road.oneway ? 0 : halfW * 0.42);
        const arZ = last.z - last.tz * 9.5 + last.nz * (road.oneway ? 0 : halfW * 0.42);
        decals.push({
          id: `${road.id}_end_decal`,
          x: cwX,
          y: hFn(cwX, cwZ) + 0.032,
          z: cwZ,
          rotY,
          pitchX: computeDecalPitch(cwX, cwZ, last.tx, last.tz),
          roadWidth: width,
          halfStopWidth: road.oneway ? width * 0.92 : halfW * 0.88,
          stopLineX: slX,
          stopLineY: hFn(slX, slZ) + 0.035,
          stopLineZ: slZ,
          arrowX: arX,
          arrowY: hFn(arX, arZ) + 0.033,
          arrowZ: arZ,
          arrows: road.turnArrows || ['straight'],
        });
      }

      // Vancouver Streetscape Facilities (Street Lamps, Trees, Fire Hydrants, TransLink Bus Stops)
      const lamps: Array<{ x: number; y: number; z: number; rotY: number }> = [];
      const trees: Array<{ x: number; y: number; z: number; scale: number }> = [];
      const hydrants: Array<{ x: number; y: number; z: number }> = [];
      const busStops: Array<{ x: number; y: number; z: number; rotY: number }> = [];

      const totalDist = samples[samples.length - 1].dist;
      let nextLamp = 14;
      let nextTree = 9;
      let treeIdx = 0;

      for (const s of samples) {
        if (s.dist >= nextLamp && s.dist < totalDist - 8) {
          const sideOff = halfW + 1.15;
          const rx = s.x + s.nx * sideOff;
          const rz = s.z + s.nz * sideOff;
          const lx = s.x - s.nx * sideOff;
          const lz = s.z - s.nz * sideOff;
          lamps.push({ x: rx, y: hFn(rx, rz) + 0.15, z: rz, rotY: Math.atan2(-s.nx, -s.nz) });
          lamps.push({ x: lx, y: hFn(lx, lz) + 0.15, z: lz, rotY: Math.atan2(s.nx, s.nz) });
          nextLamp += 28;
        }
        if (s.dist >= nextTree && s.dist < totalDist - 8) {
          const sideOff = halfW + 1.9;
          const sc = 0.85 + ((treeIdx++ * 37) % 35) / 100;
          const rx = s.x + s.nx * sideOff;
          const rz = s.z + s.nz * sideOff;
          const lx = s.x - s.nx * sideOff;
          const lz = s.z - s.nz * sideOff;
          trees.push({ x: rx, y: hFn(rx, rz) + 0.15, z: rz, scale: sc });
          trees.push({ x: lx, y: hFn(lx, lz) + 0.15, z: lz, scale: sc * 0.95 });
          nextTree += 21;
        }
      }

      // Add a red Vancouver Fire Hydrant near one end of each block
      if (samples.length > 4) {
        const hs = samples[Math.floor(samples.length * 0.25)];
        const hx = hs.x + hs.nx * (halfW + 0.72);
        const hz = hs.z + hs.nz * (halfW + 0.72);
        hydrants.push({ x: hx, y: hFn(hx, hz) + 0.15, z: hz });
      }

      // Add iconic Vancouver TransLink Bus Stop Shelter on Arterial roads (W Broadway / Macdonald)
      if ((road.highway === 'secondary' || road.highway === 'primary') && samples.length > 5) {
        const bs = samples[Math.floor(samples.length * 0.55)];
        const bx = bs.x + bs.nx * (halfW + 1.55);
        const bz = bs.z + bs.nz * (halfW + 1.55);
        busStops.push({
          x: bx,
          y: hFn(bx, bz) + 0.15,
          z: bz,
          rotY: Math.atan2(-bs.nx, -bs.nz),
        });
      }

      let speedSign: { x: number; y: number; z: number; rotY: number; limit: number } | undefined;
      if (samples.length > 3) {
        const s = samples[Math.min(2, samples.length - 1)];
        const off = halfW + 0.85;
        const sx = s.x + s.nx * off;
        const sz = s.z + s.nz * off;
        speedSign = {
          x: sx,
          y: hFn(sx, sz) + 0.15,
          z: sz,
          rotY: Math.atan2(-s.tx, -s.tz),
          limit: road.speedLimitKmh,
        };
      }

      roadMeshes.push({
        road,
        width,
        geom,
        sidewalkL,
        sidewalkR,
        texture,
        centerPoints: samples.map((s) => new THREE.Vector3(s.x, hFn(s.x, s.z) + 0.18, s.z)),
        lamps,
        trees,
        hydrants,
        busStops,
        speedSign,
      });
    }

    const intersectionPolys = mapData.intersections.map((inter) => ({
      inter,
      geom: buildIntersectionPolygonGeometry(inter, cornerMap.get(inter.id) || [], hFn),
    }));

    return { roadMeshes, intersectionPolys, decals };
  }, [mapData, mode, slopeMult]);

  // Build 3D Glowing GTA GPS Route Ribbon above roads when activeRoute is set!
  const routeRibbon = useMemo(() => {
    if (!activeRoute || activeRoute.points.length < 2) return null;
    const hFn = (x: number, z: number) => getTerrainHeight(x, z, mode, slopeMult);
    const pts3D: THREE.Vector3[] = [];
    for (let i = 0; i < activeRoute.points.length - 1; i++) {
      const a = activeRoute.points[i];
      const b = activeRoute.points[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(2, Math.ceil(segLen / 3));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const px = a.x + (b.x - a.x) * t;
        const pz = a.z + (b.z - a.z) * t;
        pts3D.push(new THREE.Vector3(px, hFn(px, pz) + 0.16, pz));
      }
    }
    const last = activeRoute.points[activeRoute.points.length - 1];
    const lastY = hFn(last.x, last.z);
    pts3D.push(new THREE.Vector3(last.x, lastY + 0.16, last.z));

    const curve = new THREE.CatmullRomCurve3(pts3D);
    const tube = new THREE.TubeGeometry(curve, Math.max(24, pts3D.length * 2), 0.36, 6, false);
    return { tube, destX: last.x, destY: lastY, destZ: last.z };
  }, [activeRoute, mode, slopeMult]);

  const interAsphaltTex = useMemo(() => getIntersectionAsphaltTexture(), []);
  const crosswalkTex = useMemo(() => getCrosswalkTexture(), []);
  const stopLineTex = useMemo(() => getStopLineTexture(), []);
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
      {/* 3D Terrain Ground Mesh (Visual Hills) */}
      <mesh geometry={terrainGeom} position={[0, 0, 40]} receiveShadow>
        <meshStandardMaterial color="#3c523c" roughness={0.95} />
      </mesh>

      {/* Road Ribbons, Raised Sidewalks, Street Lamps, Trees, Hydrants & TransLink Bus Stops */}
      {built.roadMeshes.map(
        ({
          road,
          geom,
          sidewalkL,
          sidewalkR,
          texture,
          lamps,
          trees,
          hydrants,
          busStops,
          speedSign,
          centerPoints,
        }) => (
          <group key={road.id}>
            <mesh geometry={geom} receiveShadow>
              <meshStandardMaterial map={texture} roughness={0.86} metalness={0.05} />
            </mesh>
            <mesh geometry={sidewalkL} receiveShadow castShadow>
              <meshStandardMaterial color="#b4bcc6" roughness={0.9} />
            </mesh>
            <mesh geometry={sidewalkR} receiveShadow castShadow>
              <meshStandardMaterial color="#b4bcc6" roughness={0.9} />
            </mesh>

            {/* Solid Physical Street Lamps (with Rapier colliders!) */}
            {lamps.map((lamp, idx) => (
              <RigidBody
                key={`lamp_${road.id}_${idx}`}
                type="fixed"
                position={[lamp.x, lamp.y, lamp.z]}
                rotation={[0, lamp.rotY, 0]}
                onCollisionEnter={() => registerCollision('路燈柱')}
              >
                <CuboidCollider args={[0.16, 3.2, 0.16]} position={[0, 3.2, 0]} />
                <mesh position={[0, 3.3, 0]} castShadow>
                  <cylinderGeometry args={[0.08, 0.12, 6.6, 8]} />
                  <meshStandardMaterial color="#475569" metalness={0.65} roughness={0.35} />
                </mesh>
                <mesh position={[0, 6.45, 0.85]} rotation={[0, 0, Math.PI / 2]}>
                  <cylinderGeometry args={[0.05, 0.05, 1.8, 6]} />
                  <meshStandardMaterial color="#475569" metalness={0.65} roughness={0.35} />
                </mesh>
                <mesh position={[0, 6.36, 1.65]}>
                  <boxGeometry args={[0.35, 0.12, 0.65]} />
                  <meshStandardMaterial color="#fef08a" emissive="#fef08a" emissiveIntensity={0.45} />
                </mesh>
              </RigidBody>
            ))}

            {/* Solid Physical Vancouver Boulevard Trees */}
            {trees.map((tree, idx) => (
              <RigidBody
                key={`tree_${road.id}_${idx}`}
                type="fixed"
                position={[tree.x, tree.y, tree.z]}
                onCollisionEnter={() => registerCollision('行道樹')}
              >
                <CuboidCollider args={[0.25, 2.0, 0.25]} position={[0, 2.0, 0]} />
                <group scale={tree.scale}>
                  <mesh position={[0, 1.5, 0]} castShadow>
                    <cylinderGeometry args={[0.14, 0.22, 3.0, 7]} />
                    <meshStandardMaterial color="#5c4033" roughness={0.95} />
                  </mesh>
                  <mesh position={[0, 3.8, 0]} castShadow>
                    <dodecahedronGeometry args={[1.65, 1]} />
                    <meshStandardMaterial color="#2e6b3e" roughness={0.85} />
                  </mesh>
                  <mesh position={[0.6, 3.1, 0.4]} castShadow>
                    <dodecahedronGeometry args={[1.1, 0]} />
                    <meshStandardMaterial color="#3b7f4b" roughness={0.85} />
                  </mesh>
                </group>
              </RigidBody>
            ))}

            {/* Red Vancouver Fire Hydrants */}
            {hydrants.map((h, idx) => (
              <RigidBody
                key={`hyd_${road.id}_${idx}`}
                type="fixed"
                position={[h.x, h.y, h.z]}
                onCollisionEnter={() => registerCollision('消防栓 (Fire Hydrant)')}
              >
                <CuboidCollider args={[0.22, 0.45, 0.22]} position={[0, 0.45, 0]} />
                <mesh position={[0, 0.42, 0]} castShadow>
                  <cylinderGeometry args={[0.13, 0.16, 0.84, 8]} />
                  <meshStandardMaterial color="#dc2626" roughness={0.45} metalness={0.25} />
                </mesh>
                <mesh position={[0, 0.86, 0]}>
                  <sphereGeometry args={[0.13, 8, 8]} />
                  <meshStandardMaterial color="#cbd5e1" metalness={0.6} roughness={0.3} />
                </mesh>
              </RigidBody>
            ))}

            {/* Iconic Vancouver TransLink Bus Stop Shelters */}
            {busStops.map((bs, idx) => (
              <RigidBody
                key={`bus_${road.id}_${idx}`}
                type="fixed"
                position={[bs.x, bs.y, bs.z]}
                rotation={[0, bs.rotY, 0]}
                onCollisionEnter={() => registerCollision('TransLink 巴士站')}
              >
                <CuboidCollider args={[1.4, 1.3, 0.6]} position={[0, 1.3, 0]} />
                {/* Glass shelter roof & back wall */}
                <mesh position={[0, 2.45, 0]} castShadow>
                  <boxGeometry args={[2.8, 0.1, 1.25]} />
                  <meshStandardMaterial color="#1e3a8a" roughness={0.4} metalness={0.5} />
                </mesh>
                <mesh position={[0, 1.25, -0.5]}>
                  <boxGeometry args={[2.6, 2.3, 0.08]} />
                  <meshStandardMaterial color="#93c5fd" transparent opacity={0.35} roughness={0.2} />
                </mesh>
                {/* Shelter Bench */}
                <mesh position={[0, 0.48, -0.15]}>
                  <boxGeometry args={[2.1, 0.1, 0.42]} />
                  <meshStandardMaterial color="#475569" roughness={0.7} />
                </mesh>
                {/* TransLink Blue-Yellow Bus Stop Pole */}
                <mesh position={[1.65, 1.5, 0.2]}>
                  <cylinderGeometry args={[0.04, 0.04, 3.0, 6]} />
                  <meshStandardMaterial color="#64748b" metalness={0.6} />
                </mesh>
                <mesh position={[1.65, 2.7, 0.2]}>
                  <boxGeometry args={[0.36, 0.56, 0.06]} />
                  <meshStandardMaterial color="#0284c7" emissive="#0369a1" emissiveIntensity={0.25} />
                </mesh>
              </RigidBody>
            ))}

            {/* BC Speed Limit Sign */}
            {speedSign && (
              <group position={[speedSign.x, speedSign.y, speedSign.z]} rotation={[0, speedSign.rotY, 0]}>
                <mesh position={[0, 1.35, 0]}>
                  <cylinderGeometry args={[0.04, 0.04, 2.7, 6]} />
                  <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
                </mesh>
                <mesh position={[0, 2.35, 0.05]}>
                  <planeGeometry args={[0.65, 0.85]} />
                  <meshStandardMaterial
                    map={getSpeedLimitSignTexture(speedSign.limit)}
                    side={THREE.DoubleSide}
                    roughness={0.4}
                  />
                </mesh>
              </group>
            )}

            {showSemanticOverlay && centerPoints.length >= 2 && (
              <SemanticSplineLine
                points={centerPoints}
                color={!road.oneway && road.highway !== 'residential' ? '#f59e0b' : '#38bdf8'}
              />
            )}
          </group>
        )
      )}

      {/* Central Intersection Setback Polygons */}
      {built.intersectionPolys.map(({ inter, geom }) => {
        const interH = getTerrainHeight(inter.x, inter.z, mode, slopeMult);
        return (
          <group key={inter.id}>
            <mesh position={[inter.x, 0, inter.z]} geometry={geom} receiveShadow>
              <meshStandardMaterial map={interAsphaltTex} roughness={0.88} side={THREE.DoubleSide} />
            </mesh>
            <VancouverStreetSignPost inter={inter} baseY={interH + 0.15} />
            {showSemanticOverlay && (
              <mesh position={[inter.x, interH + 0.09, inter.z]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[inter.setback - 0.15, inter.setback + 0.15, 32]} />
                <meshBasicMaterial color="#22d3ee" transparent opacity={0.75} side={THREE.DoubleSide} />
              </mesh>
            )}
          </group>
        );
      })}

      {/* Independent Anti-Flicker Decal Layer (Crosswalks, Stop Lines, Turn Arrows) */}
      {built.decals.map((d) => (
        <group key={d.id}>
          <mesh
            position={[d.x, d.y, d.z]}
            rotation={[-Math.PI / 2 + d.pitchX, 0, d.rotY]}
            renderOrder={2}
          >
            <planeGeometry args={[d.roadWidth * 0.9, 2.6]} />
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

          <mesh
            position={[d.stopLineX, d.stopLineY, d.stopLineZ]}
            rotation={[-Math.PI / 2 + d.pitchX, 0, d.rotY]}
            renderOrder={3}
          >
            <planeGeometry args={[d.halfStopWidth, 0.65]} />
            <meshStandardMaterial
              map={stopLineTex}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-3}
              polygonOffsetUnits={-3}
              roughness={0.65}
            />
          </mesh>

          {d.arrows.length > 0 && (
            <mesh
              position={[d.arrowX, d.arrowY, d.arrowZ]}
              rotation={[-Math.PI / 2 + d.pitchX, 0, d.rotY + Math.PI]}
              renderOrder={2}
            >
              <planeGeometry args={[2.2, 3.2]} />
              <meshStandardMaterial
                map={arrowTextures[d.arrows[0]]}
                transparent
                depthWrite={false}
                polygonOffset
                polygonOffsetFactor={-2}
                roughness={0.75}
              />
            </mesh>
          )}
        </group>
      ))}

      {/* Residential Street-Parked Cars (Solid Rapier Colliders perched on 3D hill elevation!) */}
      {mapData.parkedCars.map((pc) => {
        const y = getTerrainHeight(pc.x, pc.z, mode, slopeMult) + 0.65;
        return (
          <RigidBody
            key={pc.id}
            type="fixed"
            position={[pc.x, y, pc.z]}
            rotation={[0, pc.rotationY, 0]}
            name={`parked-car-${pc.id}`}
            onCollisionEnter={() => registerCollision('路邊停泊車輛')}
          >
            <CuboidCollider args={[0.92, 0.65, 2.18]} />
            <StaticCarMesh color={pc.color} />
          </RigidBody>
        );
      })}

      {/* 3D Glowing GTA Navigation Route Ribbon + Vertical Destination Beacon */}
      {routeRibbon && (
        <group name="gta-gps-route-3d">
          <mesh geometry={routeRibbon.tube} renderOrder={4}>
            <meshStandardMaterial
              color={routeColor}
              emissive={routeColor}
              emissiveIntensity={1.6}
              transparent
              opacity={0.78}
              roughness={0.2}
            />
          </mesh>
          {/* Glowing Destination Ring + Sky Beacon Pillar */}
          <group position={[routeRibbon.destX, routeRibbon.destY + 0.15, routeRibbon.destZ]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[1.8, 2.5, 32]} />
              <meshBasicMaterial color={routeColor} transparent opacity={0.9} side={THREE.DoubleSide} />
            </mesh>
            <mesh position={[0, 14, 0]}>
              <cylinderGeometry args={[0.35, 1.35, 28, 16, 1, true]} />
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
      <mesh position={[0, 1.8, 0]} castShadow>
        <cylinderGeometry args={[0.05, 0.06, 3.6, 8]} />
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
        <cylinderGeometry args={[0.33, 0.33, 0.24, 14]} />
        <meshStandardMaterial color="#0f172a" roughness={0.9} />
      </mesh>
    ))}
  </group>
);
