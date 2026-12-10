import * as THREE from 'three';

/**
 * Lightweight, zero-dependency BufferGeometry merger for high-FPS rendering
 * of 1,000+ Point Grey buildings & sidewalks in minimal WebGL draw calls.
 */
export function mergeBufferGeometries(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const valid = geoms.filter((g) => g.attributes.position && g.attributes.position.count > 0);
  if (valid.length === 0) return new THREE.BufferGeometry();

  // Convert any indexed geometries to non-indexed for uniform fast concatenation
  const normalized = valid.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    return nonIdx;
  });

  let totalVerts = 0;
  let hasUv = true;
  for (const g of normalized) {
    totalVerts += g.attributes.position.count;
    if (!g.attributes.uv) hasUv = false;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = hasUv ? new Float32Array(totalVerts * 2) : null;

  let offset = 0;
  for (const g of normalized) {
    const posAttr = g.attributes.position;
    const normAttr = g.attributes.normal;
    const uvAttr = g.attributes.uv;
    const count = posAttr.count;

    positions.set(posAttr.array as Float32Array, offset * 3);
    normals.set(normAttr.array as Float32Array, offset * 3);
    if (uvs && uvAttr) {
      uvs.set(uvAttr.array as Float32Array, offset * 2);
    }
    offset += count;
    if (g !== valid[normalized.indexOf(g)]) {
      g.dispose();
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}
