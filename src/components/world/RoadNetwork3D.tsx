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
import { useSimStore } from '../../store/useSimStore';

interface RoadNetwork3DProps {
  mapData: RoadMapData;
}

interface ApproachDecal {
  id: string;
  x: number;
  z: number;
  rotY: number;
  roadWidth: number;
  halfStopWidth: number;
  stopOffsetSide: number; // +1 right half of road for two-way, 0 for full one-way
  stopLineX: number;
  stopLineZ: number;
  arrowX: number;
  arrowZ: number;
  arrows: ('left' | 'straight' | 'right')[];
}

export const RoadNetwork3D: React.FC<RoadNetwork3DProps> = ({ mapData }) => {
  const showSemanticOverlay = useSimStore((s) => s.showSemanticOverlay);
  const registerCollision = useSimStore((s) => s.registerCollision);

  const built = useMemo(() => {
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
      lamps: Array<{ x: number; z: number; rotY: number }>;
      trees: Array<{ x: number; z: number; scale: number }>;
      speedSign?: { x: number; z: number; rotY: number; limit: number };
    }> = [];

    const decals: ApproachDecal[] = [];

    for (const road of mapData.roads) {
      const width = getRoadWidth(road);
      const halfW = width / 2;
      const samples = sampleRoadWithSetback(road, interMap);
      if (samples.length < 2) continue;

      const geom = buildRoadMeshGeometry(samples, width, 0.004);
      const sidewalkL = buildSidewalkGeometry(samples, width, 'left', 2.4, 0.15);
      const sidewalkR = buildSidewalkGeometry(samples, width, 'right', 2.4, 0.15);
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

      // Register setback corner vertices into intersection polygon builder
      if (road.startIntersectionId && cornerMap.has(road.startIntersectionId)) {
        const arr = cornerMap.get(road.startIntersectionId)!;
        arr.push(
          { x: first.x - first.nx * halfW, z: first.z - first.nz * halfW },
          { x: first.x + first.nx * halfW, z: first.z + first.nz * halfW }
        );
        // Approach entering startIntersection (vehicles traveling backward along segment)
        if (!road.oneway) {
          const rotY = Math.atan2(-first.tx, -first.tz); // facing into intersection
          // Crosswalk sits 1.4m back from setback into road; Stop line sits 2.0m further back (3.4m total)
          const cwX = first.x + first.tx * 1.4;
          const cwZ = first.z + first.tz * 1.4;
          const slX = first.x + first.tx * 3.5;
          const slZ = first.z + first.tz * 3.5;
          const arX = first.x + first.tx * 9.5;
          const arZ = first.z + first.tz * 9.5;
          decals.push({
            id: `${road.id}_start_decal`,
            x: cwX,
            z: cwZ,
            rotY: rotY + Math.PI,
            roadWidth: width,
            halfStopWidth: halfW * 0.88,
            stopOffsetSide: -halfW * 0.48,
            stopLineX: slX - first.nx * (halfW * 0.46),
            stopLineZ: slZ - first.nz * (halfW * 0.46),
            arrowX: arX - first.nx * (halfW * 0.42),
            arrowZ: arZ - first.nz * (halfW * 0.42),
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
        // Approach entering endIntersection (vehicles traveling forward along segment)
        const rotY = Math.atan2(last.tx, last.tz);
        const cwX = last.x - last.tx * 1.4;
        const cwZ = last.z - last.tz * 1.4;
        const slX = last.x - last.tx * 3.5;
        const slZ = last.z - last.tz * 3.5;
        const arX = last.x - last.tx * 9.5;
        const arZ = last.z - last.tz * 9.5;
        const shiftRight = road.oneway ? 0 : halfW * 0.46;
        decals.push({
          id: `${road.id}_end_decal`,
          x: cwX,
          z: cwZ,
          rotY,
          roadWidth: width,
          halfStopWidth: road.oneway ? width * 0.92 : halfW * 0.88,
          stopOffsetSide: shiftRight,
          stopLineX: slX + last.nx * shiftRight,
          stopLineZ: slZ + last.nz * shiftRight,
          arrowX: arX + last.nx * (road.oneway ? 0 : halfW * 0.42),
          arrowZ: arZ + last.nz * (road.oneway ? 0 : halfW * 0.42),
          arrows: road.turnArrows || ['straight'],
        });
      }

      // Generate Vancouver street lamps & boulevard trees along sidewalks
      const lamps: Array<{ x: number; z: number; rotY: number }> = [];
      const trees: Array<{ x: number; z: number; scale: number }> = [];
      const totalDist = samples[samples.length - 1].dist;
      let nextLamp = 14;
      let nextTree = 9;
      let treeIdx = 0;

      for (const s of samples) {
        if (s.dist >= nextLamp && s.dist < totalDist - 8) {
          const sideOff = halfW + 1.15;
          lamps.push({
            x: s.x + s.nx * sideOff,
            z: s.z + s.nz * sideOff,
            rotY: Math.atan2(-s.nx, -s.nz),
          });
          lamps.push({
            x: s.x - s.nx * sideOff,
            z: s.z - s.nz * sideOff,
            rotY: Math.atan2(s.nx, s.nz),
          });
          nextLamp += 28;
        }
        if (s.dist >= nextTree && s.dist < totalDist - 8) {
          const sideOff = halfW + 1.85;
          const sc = 0.85 + ((treeIdx++ * 37) % 35) / 100;
          trees.push({ x: s.x + s.nx * sideOff, z: s.z + s.nz * sideOff, scale: sc });
          trees.push({ x: s.x - s.nx * sideOff, z: s.z - s.nz * sideOff, scale: sc * 0.95 });
          nextTree += 19;
        }
      }

      // Place one BC speed limit sign near road start
      let speedSign: { x: number; z: number; rotY: number; limit: number } | undefined;
      if (samples.length > 3) {
        const s = samples[Math.min(2, samples.length - 1)];
        const off = halfW + 0.85;
        speedSign = {
          x: s.x + s.nx * off,
          z: s.z + s.nz * off,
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
        centerPoints: samples.map((s) => new THREE.Vector3(s.x, 0.14, s.z)),
        lamps,
        trees,
        speedSign,
      });
    }

    const intersectionPolys = mapData.intersections.map((inter) => ({
      inter,
      geom: buildIntersectionPolygonGeometry(inter, cornerMap.get(inter.id) || []),
    }));

    return { roadMeshes, intersectionPolys, decals };
  }, [mapData]);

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
      {/* Ground Terrain Base + Rapier Floor Collider */}
      <RigidBody type="fixed" name="ground-floor">
        <CuboidCollider args={[260, 0.5, 260]} position={[0, -0.5, 40]} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 40]} receiveShadow>
          <planeGeometry args={[520, 520]} />
          <meshStandardMaterial color="#3c523c" roughness={0.95} />
        </mesh>
      </RigidBody>

      {/* Road Ribbons & Raised Sidewalks */}
      {built.roadMeshes.map(({ road, geom, sidewalkL, sidewalkR, texture, lamps, trees, speedSign, centerPoints }) => (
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

          {/* Street Lamps */}
          {lamps.map((lamp, idx) => (
            <group key={`lamp_${road.id}_${idx}`} position={[lamp.x, 0.15, lamp.z]} rotation={[0, lamp.rotY, 0]}>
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
            </group>
          ))}

          {/* Vancouver Boulevard Trees */}
          {trees.map((tree, idx) => (
            <group key={`tree_${road.id}_${idx}`} position={[tree.x, 0.15, tree.z]} scale={tree.scale}>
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
          ))}

          {/* BC Regulatory Speed Limit Sign */}
          {speedSign && (
            <group position={[speedSign.x, 0.15, speedSign.z]} rotation={[0, speedSign.rotY, 0]}>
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

          {/* Semantic Debug Overlay (Centerline Spline for JSON Tester / Debugging) */}
          {showSemanticOverlay && centerPoints.length >= 2 && (
            <SemanticSplineLine
              points={centerPoints}
              color={!road.oneway && road.highway !== 'residential' ? '#f59e0b' : '#38bdf8'}
            />
          )}
        </group>
      ))}

      {/* Central Intersection Setback Polygons (Zero Z-Fighting) */}
      {built.intersectionPolys.map(({ inter, geom }) => (
        <group key={inter.id}>
          <mesh position={[inter.x, 0.002, inter.z]} geometry={geom} receiveShadow>
            <meshStandardMaterial map={interAsphaltTex} roughness={0.88} />
          </mesh>

          {/* Iconic Vancouver Green Street Name Sign Post on NE corner */}
          <VancouverStreetSignPost inter={inter} />

          {/* Semantic Debug Ring around Intersection Setback */}
          {showSemanticOverlay && (
            <mesh position={[inter.x, 0.06, inter.z]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[inter.setback - 0.15, inter.setback + 0.15, 32]} />
              <meshBasicMaterial color="#22d3ee" transparent opacity={0.75} side={THREE.DoubleSide} />
            </mesh>
          )}
        </group>
      ))}

      {/* Independent Anti-Flicker Decal Layer (y = 0.01, polygonOffset) for Crosswalks, Stop Bars & Turn Arrows */}
      {built.decals.map((d) => (
        <group key={d.id}>
          {/* Zebra Crosswalk */}
          <mesh position={[d.x, 0.012, d.z]} rotation={[-Math.PI / 2, 0, d.rotY]} renderOrder={2}>
            <planeGeometry args={[d.roadWidth * 0.9, 2.6]} />
            <meshStandardMaterial
              map={crosswalkTex}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-1}
              polygonOffsetUnits={-1}
              roughness={0.7}
            />
          </mesh>

          {/* Thick White Stop Line (1.5-2m back from crosswalk) */}
          <mesh
            position={[d.stopLineX, 0.014, d.stopLineZ]}
            rotation={[-Math.PI / 2, 0, d.rotY]}
            renderOrder={3}
          >
            <planeGeometry args={[d.halfStopWidth, 0.65]} />
            <meshStandardMaterial
              map={stopLineTex}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
              roughness={0.65}
            />
          </mesh>

          {/* Lane Turn Arrow Decal */}
          {d.arrows.length > 0 && (
            <mesh
              position={[d.arrowX, 0.013, d.arrowZ]}
              rotation={[-Math.PI / 2, 0, d.rotY + Math.PI]}
              renderOrder={2}
            >
              <planeGeometry args={[2.2, 3.2]} />
              <meshStandardMaterial
                map={arrowTextures[d.arrows[0]]}
                transparent
                depthWrite={false}
                polygonOffset
                polygonOffsetFactor={-1}
                roughness={0.75}
              />
            </mesh>
          )}
        </group>
      ))}

      {/* Residential Street-Parked Cars (with Rapier colliders) */}
      {mapData.parkedCars.map((pc) => (
        <RigidBody
          key={pc.id}
          type="fixed"
          position={[pc.x, 0.65, pc.z]}
          rotation={[0, pc.rotationY, 0]}
          name={`parked-car-${pc.id}`}
          onCollisionEnter={() => registerCollision('路邊停泊車輛')}
        >
          <CuboidCollider args={[0.92, 0.65, 2.18]} />
          <StaticCarMesh color={pc.color} />
        </RigidBody>
      ))}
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

const VancouverStreetSignPost: React.FC<{ inter: IntersectionNode }> = ({ inter }) => {
  const [nameA, nameB] = inter.streetNames;
  const texA = useMemo(() => getVancouverStreetSignTexture(nameA), [nameA]);
  const texB = useMemo(() => getVancouverStreetSignTexture(nameB), [nameB]);
  const off = inter.setback + 1.2;

  return (
    <group position={[inter.x + off, 0.15, inter.z - off]}>
      <mesh position={[0, 1.8, 0]} castShadow>
        <cylinderGeometry args={[0.05, 0.06, 3.6, 8]} />
        <meshStandardMaterial color="#64748b" metalness={0.7} roughness={0.3} />
      </mesh>
      {/* East-West street blade */}
      <mesh position={[0, 3.45, 0]}>
        <boxGeometry args={[1.65, 0.36, 0.05]} />
        <meshStandardMaterial map={texA} roughness={0.4} />
      </mesh>
      {/* North-South street blade */}
      <mesh position={[0, 3.85, 0]} rotation={[0, Math.PI / 2, 0]}>
        <boxGeometry args={[1.65, 0.36, 0.05]} />
        <meshStandardMaterial map={texB} roughness={0.4} />
      </mesh>
    </group>
  );
};

export const StaticCarMesh: React.FC<{ color: string }> = ({ color }) => (
  <group>
    {/* Lower body */}
    <mesh position={[0, -0.1, 0]} castShadow receiveShadow>
      <boxGeometry args={[1.82, 0.62, 4.3]} />
      <meshStandardMaterial color={color} metalness={0.45} roughness={0.35} />
    </mesh>
    {/* Cabin */}
    <mesh position={[0, 0.42, 0.12]} castShadow>
      <boxGeometry args={[1.56, 0.56, 2.25]} />
      <meshStandardMaterial color={color} metalness={0.4} roughness={0.35} />
    </mesh>
    {/* Windshield / Glass */}
    <mesh position={[0, 0.42, 0.12]}>
      <boxGeometry args={[1.59, 0.42, 1.9]} />
      <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.15} />
    </mesh>
    {/* Headlights & Taillights */}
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
    {/* 4 Wheels */}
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
