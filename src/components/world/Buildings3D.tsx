import React, { useMemo } from 'react';
import * as THREE from 'three';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { BuildingFootprint } from '../../types/map';
import { getBuildingFacadeTexture } from '../../utils/roadTextures';
import { useSimStore } from '../../store/useSimStore';

interface Buildings3DProps {
  buildings: BuildingFootprint[];
}

export const Buildings3D: React.FC<Buildings3DProps> = ({ buildings }) => {
  const registerCollision = useSimStore((s) => s.registerCollision);

  const items = useMemo(() => {
    return buildings.map((b) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const p of b.polygon) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      const w = Math.max(3, maxX - minX);
      const d = Math.max(3, maxZ - minZ);

      const shape = new THREE.Shape();
      b.polygon.forEach((p, idx) => {
        const sx = p.x - cx;
        const sy = -(p.z - cz);
        if (idx === 0) shape.moveTo(sx, sy);
        else shape.lineTo(sx, sy);
      });
      shape.closePath();

      const extrude = new THREE.ExtrudeGeometry(shape, {
        depth: b.height,
        bevelEnabled: false,
      });
      // Rotate so extrusion depth extends upward along +Y
      extrude.rotateX(-Math.PI / 2);

      const tex = getBuildingFacadeTexture(b.style, b.color).clone();
      tex.repeat.set(Math.max(1, Math.round(w / 12)) * 0.08, Math.max(1, Math.round(b.height / 10)) * 0.08);
      tex.needsUpdate = true;

      return {
        b,
        cx,
        cz,
        w,
        d,
        geom: extrude,
        tex,
      };
    });
  }, [buildings]);

  return (
    <group name="vancouver-buildings">
      {items.map(({ b, cx, cz, w, d, geom, tex }) => (
        <RigidBody
          key={b.id}
          type="fixed"
          position={[cx, 0, cz]}
          onCollisionEnter={() => registerCollision(b.name || '建築物')}
        >
          <CuboidCollider args={[w / 2, b.height / 2, d / 2]} position={[0, b.height / 2, 0]} />
          <mesh geometry={geom} castShadow receiveShadow>
            <meshStandardMaterial
              map={tex}
              roughness={b.style === 'glass' ? 0.25 : 0.78}
              metalness={b.style === 'glass' ? 0.55 : 0.1}
            />
          </mesh>
          {/* Rooftop cap */}
          <mesh position={[0, b.height + 0.06, 0]} receiveShadow>
            <boxGeometry args={[w * 0.96, 0.12, d * 0.96]} />
            <meshStandardMaterial color="#334155" roughness={0.9} />
          </mesh>
        </RigidBody>
      ))}
    </group>
  );
};
