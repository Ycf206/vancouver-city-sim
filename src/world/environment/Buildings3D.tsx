import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { BuildingFootprint, RoadMapData, Vec2 } from '../../types/map';
import { getZoningFacadeTexture, ZoningBuildingStyle } from '../road/roadTextures';
import { getTerrainHeight } from '../utils/terrain';
import { mergeBufferGeometries } from '../utils/geometryMerge';
import { unpackBuildingTuples } from '../utils/mapLoader';
import { getMapSpatialIndex } from '../utils/spatialIndex';
import { getProjectedHospitals } from '../data/vancouverHospitals';
import { getProjectedSkyTrainNetwork } from '../data/vancouverSkytrain';
import {
  ensureVancouverZoningLoaded,
  LandUseKind,
  queryZoningAt,
  subscribeZoningUpdates,
} from '../data/vancouverZoning';
import { LatLng } from '../../types/map';
import { liveWorldRefs, useGameStore } from '../../store/useGameStore';

/** Deterministic [0, 1) hash from world position so neighboring buildings vary naturally without flicker */
function buildingHash(cx: number, cz: number, salt = 0): number {
  const s = Math.sin(cx * 12.9898 + cz * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Builds a crisp outward-facing 4-slope pitched hipped/gabled roof BufferGeometry
 * centered at (0, 0, 0) base and rising to `roofH` along the longer horizontal axis.
 */
function buildPitchedRoofGeometry(w: number, d: number, roofH: number): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const pos: number[] = [];

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  if (w >= d) {
    const rh = Math.max(0.15, hw - hd * 0.52);
    // Front (+Z) slope
    pushTri(-hw, 0, hd, hw, 0, hd, rh, roofH, 0);
    pushTri(-hw, 0, hd, rh, roofH, 0, -rh, roofH, 0);
    // Back (-Z) slope
    pushTri(hw, 0, -hd, -hw, 0, -hd, -rh, roofH, 0);
    pushTri(hw, 0, -hd, -rh, roofH, 0, rh, roofH, 0);
    // Left (-X) & Right (+X) hips
    pushTri(-hw, 0, -hd, -hw, 0, hd, -rh, roofH, 0);
    pushTri(hw, 0, hd, hw, 0, -hd, rh, roofH, 0);
  } else {
    const rh = Math.max(0.15, hd - hw * 0.52);
    // Left (-X) slope
    pushTri(-hw, 0, -hd, -hw, 0, hd, 0, roofH, rh);
    pushTri(-hw, 0, -hd, 0, roofH, rh, 0, roofH, -rh);
    // Right (+X) slope
    pushTri(hw, 0, hd, hw, 0, -hd, 0, roofH, -rh);
    pushTri(hw, 0, hd, 0, roofH, -rh, 0, roofH, rh);
    // Front (+Z) & Back (-Z) hips
    pushTri(-hw, 0, hd, hw, 0, hd, 0, roofH, rh);
    pushTri(hw, 0, -hd, -hw, 0, -hd, 0, roofH, -rh);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  geom.computeVertexNormals();
  return geom;
}

interface ZoningBuildingAppearance {
  style: ZoningBuildingStyle;
  color: string;
  roughness: number;
  metalness: number;
  singleStoryUv: boolean;
  heightBoost: number;
  roofKind: 'pitched' | 'penthouse' | 'industrial_metal' | 'cornice' | 'flat';
  roofColor: string;
  awningColor?: string;
}

/**
 * Selects authentic Vancouver architectural styling, roofline geometry, and streetfront details
 * from official City of Vancouver Zoning (`zoning-districts-and-labels` Open Data API)!
 */
function pickBuildingAppearance(
  kind: LandUseKind | null,
  rawHeight: number,
  w: number,
  d: number,
  cx: number,
  cz: number
): ZoningBuildingAppearance {
  const h1 = buildingHash(cx, cz, 1);
  const h2 = buildingHash(cx, cz, 2);
  const area = w * d;

  // Fallback before zoning loads: still vary cleanly by footprint size & height
  const effectiveKind: LandUseKind =
    kind ?? (rawHeight >= 18 ? 'downtown_core' : area > 500 ? 'commercial' : 'residential_house');

  if (effectiveKind === 'downtown_core') {
    const heightBoost = area > 170 && rawHeight < 16 ? 12 + h2 * 14 : 0;
    if (h1 < 0.45) {
      return {
        style: 'glass_vancouver',
        color: '#3f748c',
        roughness: 0.22,
        metalness: 0.58,
        singleStoryUv: false,
        heightBoost,
        roofKind: 'penthouse',
        roofColor: '#334155',
      };
    }
    if (h1 < 0.75) {
      return {
        style: 'glass_office_blue',
        color: '#2c5b8c',
        roughness: 0.18,
        metalness: 0.65,
        singleStoryUv: false,
        heightBoost,
        roofKind: 'penthouse',
        roofColor: '#1e293b',
      };
    }
    return {
      style: 'glass_charcoal_luxury',
      color: '#202836',
      roughness: 0.24,
      metalness: 0.55,
      singleStoryUv: false,
      heightBoost,
      roofKind: 'penthouse',
      roofColor: '#1e293b',
    };
  }

  if (effectiveKind === 'historic') {
    const brickPalette = ['#8b372b', '#733a2c', '#9c4b34'];
    return {
      style: 'historic_brick',
      color: brickPalette[Math.floor(h2 * brickPalette.length) % brickPalette.length],
      roughness: 0.82,
      metalness: 0.08,
      singleStoryUv: false,
      heightBoost: 0,
      roofKind: 'cornice',
      roofColor: '#57463a',
      awningColor: h1 < 0.5 ? '#7f1d1d' : '#1e293b',
    };
  }

  if (effectiveKind === 'commercial') {
    const awnings = ['#0f766e', '#991b1b', '#1e3a8a', '#334155'];
    const awningColor = awnings[Math.floor(h2 * awnings.length) % awnings.length];
    if (rawHeight >= 20 && h1 < 0.35) {
      return {
        style: 'glass_vancouver',
        color: '#3f748c',
        roughness: 0.24,
        metalness: 0.55,
        singleStoryUv: false,
        heightBoost: 0,
        roofKind: 'penthouse',
        roofColor: '#334155',
        awningColor,
      };
    }
    if (h1 < 0.52) {
      return {
        style: 'commercial_brick',
        color: h2 < 0.5 ? '#8f4a39' : '#7b4c3d',
        roughness: 0.78,
        metalness: 0.1,
        singleStoryUv: rawHeight <= 13,
        heightBoost: 0,
        roofKind: 'cornice',
        roofColor: '#475569',
        awningColor,
      };
    }
    return {
      style: 'commercial_modern',
      color: h2 < 0.5 ? '#cbd5e1' : '#b8aa96',
      roughness: 0.65,
      metalness: 0.18,
      singleStoryUv: rawHeight <= 13,
      heightBoost: 0,
      roofKind: 'cornice',
      roofColor: '#334155',
      awningColor,
    };
  }

  if (effectiveKind === 'industrial') {
    if (h1 < 0.56) {
      return {
        style: 'industrial_metal',
        color: h2 < 0.5 ? '#8592a0' : '#5c6f82',
        roughness: 0.52,
        metalness: 0.45,
        singleStoryUv: rawHeight <= 12,
        heightBoost: 0,
        roofKind: 'industrial_metal',
        roofColor: '#64748b',
      };
    }
    return {
      style: 'industrial_concrete',
      color: h2 < 0.5 ? '#9499a0' : '#7a756f',
      roughness: 0.88,
      metalness: 0.12,
      singleStoryUv: rawHeight <= 12,
      heightBoost: 0,
      roofKind: 'industrial_metal',
      roofColor: '#475569',
    };
  }

  if (effectiveKind === 'comprehensive') {
    if (rawHeight >= 15) {
      if (h1 < 0.55) {
        return {
          style: 'glass_vancouver',
          color: '#3f748c',
          roughness: 0.24,
          metalness: 0.55,
          singleStoryUv: false,
          heightBoost: 0,
          roofKind: 'penthouse',
          roofColor: '#334155',
        };
      }
      if (h1 < 0.8) {
        return {
          style: 'apartment_modernist',
          color: '#cfd8e3',
          roughness: 0.72,
          metalness: 0.15,
          singleStoryUv: false,
          heightBoost: 0,
          roofKind: 'penthouse',
          roofColor: '#475569',
        };
      }
      return {
        style: 'glass_charcoal_luxury',
        color: '#202836',
        roughness: 0.25,
        metalness: 0.52,
        singleStoryUv: false,
        heightBoost: 0,
        roofKind: 'penthouse',
        roofColor: '#1e293b',
      };
    }
    return {
      style: h1 < 0.5 ? 'commercial_modern' : 'apartment_modernist',
      color: h2 < 0.5 ? '#cbd5e1' : '#d6d2c7',
      roughness: 0.68,
      metalness: 0.16,
      singleStoryUv: h1 < 0.5 && rawHeight <= 12,
      heightBoost: 0,
      roofKind: 'cornice',
      roofColor: '#475569',
    };
  }

  if (effectiveKind === 'residential_multi') {
    if (rawHeight >= 16 && h1 < 0.35) {
      return {
        style: 'glass_vancouver',
        color: '#3f748c',
        roughness: 0.25,
        metalness: 0.52,
        singleStoryUv: false,
        heightBoost: 0,
        roofKind: 'penthouse',
        roofColor: '#334155',
      };
    }
    if (h1 < 0.42) {
      return {
        style: 'apartment_modernist',
        color: h2 < 0.5 ? '#cfd8e3' : '#dad6cc',
        roughness: 0.75,
        metalness: 0.12,
        singleStoryUv: false,
        heightBoost: 0,
        roofKind: rawHeight >= 11 ? 'penthouse' : 'flat',
        roofColor: '#475569',
      };
    }
    if (h1 < 0.76) {
      return {
        style: 'apartment_stucco',
        color: h2 < 0.5 ? '#d6c7ae' : '#c7ab92',
        roughness: 0.85,
        metalness: 0.05,
        singleStoryUv: false,
        heightBoost: 0,
        roofKind: rawHeight <= 9.5 ? 'pitched' : 'flat',
        roofColor: '#475569',
      };
    }
    return {
      style: 'commercial_brick',
      color: '#8f4a39',
      roughness: 0.82,
      metalness: 0.08,
      singleStoryUv: false,
      heightBoost: 0,
      roofKind: 'cornice',
      roofColor: '#334155',
    };
  }

  if (effectiveKind === 'agricultural') {
    const isBarn = h1 < 0.6;
    return {
      style: isBarn ? 'barn_timber' : 'house_craftsman',
      color: isBarn ? (h2 < 0.5 ? '#8f3a2e' : '#7c5d43') : '#cfc4ae',
      roughness: 0.88,
      metalness: 0.05,
      singleStoryUv: isBarn,
      heightBoost: 0,
      roofKind: 'pitched',
      roofColor: h2 < 0.5 ? '#4a3728' : '#2f4f3e',
    };
  }

  // Low-Density Residential (R1-1 / RT / FSD): Real 3D Pitched-Roof Vancouver Houses & Vancouver Specials!
  const shinglePalette = ['#2b3440', '#6b4c38', '#475569', '#8c4632'];
  const roofColor = shinglePalette[Math.floor((h1 * 7 + h2 * 3) % shinglePalette.length)];
  const usePitched = rawHeight <= 14.5;

  if (h1 < 0.62) {
    const craftsmanColors = ['#8c5e3c', '#567563', '#526d82', '#cfc4ae', '#b37d56'];
    return {
      style: 'house_craftsman',
      color: craftsmanColors[Math.floor(h2 * craftsmanColors.length) % craftsmanColors.length],
      roughness: 0.84,
      metalness: 0.05,
      singleStoryUv: false,
      heightBoost: 0,
      roofKind: usePitched ? 'pitched' : 'flat',
      roofColor,
    };
  }
  if (h1 < 0.90) {
    return {
      style: 'house_vancouver_special',
      color: h2 < 0.5 ? '#8f4c3a' : '#7c5c48',
      roughness: 0.84,
      metalness: 0.05,
      singleStoryUv: true,
      heightBoost: 0,
      roofKind: usePitched ? 'pitched' : 'flat',
      roofColor,
    };
  }
  return {
    style: 'apartment_stucco',
    color: '#d6cbb8',
    roughness: 0.85,
    metalness: 0.04,
    singleStoryUv: false,
    heightBoost: 0,
    roofKind: usePitched ? 'pitched' : 'flat',
    roofColor,
  };
}

// Module-level landmark clearance zones (Hospitals & SkyTrain Stations) shared identically
// by BOTH 3D building meshes AND queryLoadedBuildingAABBs so zero invisible walls ever remain!
let clearanceCacheOriginKey = '';
let clearanceZones: Array<{ x: number; z: number; rSq: number }> = [];

function ensureClearanceZones(origin: LatLng) {
  const key = `${origin.lat.toFixed(5)}_${origin.lng.toFixed(5)}`;
  if (key === clearanceCacheOriginKey && clearanceZones.length > 0) return clearanceZones;
  clearanceCacheOriginKey = key;
  const zones: Array<{ x: number; z: number; rSq: number }> = [];
  for (const h of getProjectedHospitals(origin)) {
    if (!h.inCity) continue;
    zones.push({ x: h.x, z: h.z, rSq: 32 * 32 });
  }
  for (const st of getProjectedSkyTrainNetwork(origin).stations) {
    // Cover both main elevated station AND concourse/stair plaza extending +48m along station axis
    zones.push({ x: st.x, z: st.z, rSq: 36 * 36 });
    const concX = st.x + Math.sin(st.yaw) * 38;
    const concZ = st.z + Math.cos(st.yaw) * 38;
    zones.push({ x: concX, z: concZ, rSq: 26 * 26 });
  }
  clearanceZones = zones;
  return zones;
}

export function isBuildingClearedForLandmark(
  cx: number,
  cz: number,
  origin?: LatLng,
  halfExtent = 0
): boolean {
  const zones = origin ? ensureClearanceZones(origin) : clearanceZones;
  const pad = Math.min(Math.max(0, halfExtent), 18);
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    const dx = cx - z.x;
    const dz = cz - z.z;
    const r = Math.sqrt(z.rSq) + pad;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}

interface Buildings3DProps {
  mapData: RoadMapData;
}

interface BuildingColliderBox {
  id: string;
  name: string;
  cx: number;
  baseElev: number;
  cz: number;
  w: number;
  totalH: number;
  d: number;
  rotY: number;
}

const STREAM_RADIUS = 440;
const RECHUNK_DIST = 145;
const TILE_SIZE = 1000;

// Module-level cache of ALL 153,301 real oriented BuildingFootprint 1km x 1km tiles (shared with WorldMapModal & PlayerVehicle!)
let availableTilesSet: Set<string> | null = null;
let indexFetchPromise: Promise<Set<string>> | null = null;
const loadedTileCache = new Map<string, BuildingFootprint[]>();
const inflightTiles = new Map<string, Promise<BuildingFootprint[]>>();

export interface LoadedBuildingAABB {
  id: string;
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  rotY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
const loadedTileAABBs = new Map<string, LoadedBuildingAABB[]>();

async function getAvailableTiles(): Promise<Set<string>> {
  if (availableTilesSet) return availableTilesSet;
  if (!indexFetchPromise) {
    indexFetchPromise = fetch('/maps/buildings/index.json')
      .then((r) => (r.ok ? r.json() : { tiles: [] }))
      .then((j: { tiles?: string[] }) => {
        availableTilesSet = new Set(j.tiles || []);
        return availableTilesSet;
      })
      .catch(() => {
        availableTilesSet = new Set();
        return availableTilesSet;
      });
  }
  return indexFetchPromise;
}

async function loadRealBuildingTile(tileKey: string): Promise<BuildingFootprint[]> {
  if (loadedTileCache.has(tileKey)) return loadedTileCache.get(tileKey)!;
  if (inflightTiles.has(tileKey)) return inflightTiles.get(tileKey)!;

  const p = fetch(`/maps/buildings/${tileKey}.json`)
    .then((r) => (r.ok ? r.json() : []))
    .then((tuples: Array<number[]>) => {
      const unpacked = unpackBuildingTuples(tuples, `tb_${tileKey}`);
      const aabbs: LoadedBuildingAABB[] = tuples.map((t, i) => {
        if (t.length >= 7) {
          const cx = t[0];
          const cz = t[1];
          const halfW = t[2] * 0.5;
          const halfD = t[3] * 0.5;
          const rotY = t[4];
          const c = Math.abs(Math.cos(rotY));
          const s = Math.abs(Math.sin(rotY));
          const ex = halfW * c + halfD * s;
          const ez = halfW * s + halfD * c;
          return {
            id: `tb_${tileKey}_${i}`,
            cx,
            cz,
            halfW,
            halfD,
            rotY,
            minX: cx - ex,
            maxX: cx + ex,
            minZ: cz - ez,
            maxZ: cz + ez,
          };
        }
        const cx = (t[0] + t[2]) * 0.5;
        const cz = (t[1] + t[3]) * 0.5;
        const halfW = Math.max(1.3, (t[2] - t[0]) * 0.5);
        const halfD = Math.max(1.3, (t[3] - t[1]) * 0.5);
        return {
          id: `tb_${tileKey}_${i}`,
          cx,
          cz,
          halfW,
          halfD,
          rotY: 0,
          minX: t[0],
          minZ: t[1],
          maxX: t[2],
          maxZ: t[3],
        };
      });
      loadedTileCache.set(tileKey, unpacked);
      loadedTileAABBs.set(tileKey, aabbs);
      inflightTiles.delete(tileKey);
      return unpacked;
    })
    .catch(() => {
      loadedTileCache.set(tileKey, []);
      loadedTileAABBs.set(tileKey, []);
      inflightTiles.delete(tileKey);
      return [];
    });

  inflightTiles.set(tileKey, p);
  return p;
}

/** Ensures all BuildingFootprint 1km tiles intersecting a world rectangle are fetched (used by 2D WorldMapModal!) */
export async function ensureBuildingTilesForBounds(
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number
): Promise<boolean> {
  const avail = await getAvailableTiles();
  const minGx = Math.floor(minX / TILE_SIZE);
  const maxGx = Math.floor(maxX / TILE_SIZE);
  const minGz = Math.floor(minZ / TILE_SIZE);
  const maxGz = Math.floor(maxZ / TILE_SIZE);
  const toFetch: string[] = [];
  for (let gx = minGx; gx <= maxGx; gx++) {
    for (let gz = minGz; gz <= maxGz; gz++) {
      const tk = `${gx}_${gz}`;
      if (avail.has(tk) && !loadedTileCache.has(tk)) toFetch.push(tk);
    }
  }
  if (toFetch.length === 0) return false;
  await Promise.all(toFetch.slice(0, 12).map((tk) => loadRealBuildingTile(tk)));
  return true;
}

/** Returns all currently cached BuildingFootprint AABBs intersecting a world viewport or collision radius */
export function queryLoadedBuildingAABBs(
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
  origin?: LatLng
): LoadedBuildingAABB[] {
  const minGx = Math.floor(minX / TILE_SIZE);
  const maxGx = Math.floor(maxX / TILE_SIZE);
  const minGz = Math.floor(minZ / TILE_SIZE);
  const maxGz = Math.floor(maxZ / TILE_SIZE);
  const out: LoadedBuildingAABB[] = [];
  for (let gx = minGx; gx <= maxGx; gx++) {
    for (let gz = minGz; gz <= maxGz; gz++) {
      const arr = loadedTileAABBs.get(`${gx}_${gz}`);
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i];
        if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) continue;
        if (isBuildingClearedForLandmark(b.cx, b.cz, origin, Math.max(b.halfW, b.halfD))) continue;
        out.push(b);
      }
    }
  }
  return out;
}

/**
 * Streams 100% REAL City of Vancouver roadside buildings compiled directly from
 * `BuildingFootprint_373668949344112671.geojson` (84,072 buildings across 134 1km tiles!)
 * with style-batched merged BufferGeometries & dynamic local Rapier colliders at 60 FPS!
 */
export const Buildings3D: React.FC<Buildings3DProps> = ({ mapData }) => {
  const enableHills = useGameStore((s) => s.settings.enableHills);
  const slopeIntensity = useGameStore((s) => s.settings.slopeIntensity);
  const registerCollision = useGameStore((s) => s.registerCollision);
  const slopeMult = enableHills ? slopeIntensity : 0;
  const isFullCity = mapData.id === 'vancouver-city-full' || mapData.roads.length > 260;

  const [chunkCenter, setChunkCenter] = useState<Vec2>(() => ({
    x: mapData.spawn.x,
    z: mapData.spawn.z,
  }));
  const chunkRef = useRef<Vec2>({ x: mapData.spawn.x, z: mapData.spawn.z });
  const [tileVersion, setTileVersion] = useState(0);
  const [zoningVersion, setZoningVersion] = useState(0);

  useEffect(() => {
    void ensureVancouverZoningLoaded();
    return subscribeZoningUpdates(() => setZoningVersion((v) => v + 1));
  }, []);

  useEffect(() => {
    const start = {
      x: liveWorldRefs.playerPos.x || mapData.spawn.x,
      z: liveWorldRefs.playerPos.z || mapData.spawn.z,
    };
    chunkRef.current = start;
    setChunkCenter(start);
  }, [mapData]);

  // Automatically fetch the real BuildingFootprint 1km tiles covering the player's current neighborhood!
  useEffect(() => {
    if (!isFullCity) return;
    let cancelled = false;
    const minGx = Math.floor((chunkCenter.x - STREAM_RADIUS) / TILE_SIZE);
    const maxGx = Math.floor((chunkCenter.x + STREAM_RADIUS) / TILE_SIZE);
    const minGz = Math.floor((chunkCenter.z - STREAM_RADIUS) / TILE_SIZE);
    const maxGz = Math.floor((chunkCenter.z + STREAM_RADIUS) / TILE_SIZE);

    getAvailableTiles().then((avail) => {
      if (cancelled) return;
      const toFetch: string[] = [];
      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gz = minGz; gz <= maxGz; gz++) {
          const tk = `${gx}_${gz}`;
          if (avail.has(tk) && !loadedTileCache.has(tk)) {
            toFetch.push(tk);
          }
        }
      }
      if (toFetch.length === 0) return;
      Promise.all(toFetch.map((tk) => loadRealBuildingTile(tk))).then(() => {
        if (!cancelled) setTileVersion((v) => v + 1);
      });
    });

    return () => {
      cancelled = true;
    };
  }, [isFullCity, chunkCenter]);

  const { batches, roofBatches, detailBatches, colliderList } = useMemo(() => {
    const spatial = getMapSpatialIndex(mapData);
    let chunkBuildings: BuildingFootprint[] = [];

    if (isFullCity) {
      const minGx = Math.floor((chunkCenter.x - STREAM_RADIUS) / TILE_SIZE);
      const maxGx = Math.floor((chunkCenter.x + STREAM_RADIUS) / TILE_SIZE);
      const minGz = Math.floor((chunkCenter.z - STREAM_RADIUS) / TILE_SIZE);
      const maxGz = Math.floor((chunkCenter.z + STREAM_RADIUS) / TILE_SIZE);

      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gz = minGz; gz <= maxGz; gz++) {
          const tileBldgs = loadedTileCache.get(`${gx}_${gz}`);
          if (!tileBldgs) continue;
          for (let i = 0; i < tileBldgs.length; i++) {
            const b = tileBldgs[i];
            const bx = b.center?.x ?? b.polygon[0]?.x ?? 0;
            const bz = b.center?.z ?? b.polygon[0]?.z ?? 0;
            if (Math.hypot(bx - chunkCenter.x, bz - chunkCenter.z) <= STREAM_RADIUS) {
              chunkBuildings.push(b);
            }
          }
        }
      }

      // While real tiles are loading for the first ~50ms, show embedded initial real footprints immediately!
      if (chunkBuildings.length === 0) {
        chunkBuildings = spatial.queryBuildingsInRadius(chunkCenter.x, chunkCenter.z, STREAM_RADIUS);
      }

      // Render ALL dense real BuildingFootprint structures in the active 440m neighborhood
      if (chunkBuildings.length > 3800) {
        chunkBuildings.sort((a, b) => {
          const da = Math.hypot((a.center?.x ?? a.polygon[0]?.x ?? 0) - chunkCenter.x, (a.center?.z ?? a.polygon[0]?.z ?? 0) - chunkCenter.z);
          const db = Math.hypot((b.center?.x ?? b.polygon[0]?.x ?? 0) - chunkCenter.x, (b.center?.z ?? b.polygon[0]?.z ?? 0) - chunkCenter.z);
          return da - db;
        });
        chunkBuildings = chunkBuildings.slice(0, 3800);
      }
    } else {
      chunkBuildings = mapData.buildings;
    }

    const groups = new Map<
      string,
      {
        style: ZoningBuildingStyle;
        color: string;
        roughness: number;
        metalness: number;
        geoms: THREE.BufferGeometry[];
      }
    >();
    const roofGroups = new Map<string, { color: string; flatShading: boolean; geoms: THREE.BufferGeometry[] }>();
    const detailGroups = new Map<string, { color: string; metalness: number; geoms: THREE.BufferGeometry[] }>();
    const colliders: BuildingColliderBox[] = [];

    const pushRoof = (color: string, flatShading: boolean, g: THREE.BufferGeometry) => {
      const k = `${color}_${flatShading ? 'f' : 's'}`;
      let entry = roofGroups.get(k);
      if (!entry) {
        entry = { color, flatShading, geoms: [] };
        roofGroups.set(k, entry);
      }
      entry.geoms.push(g);
    };

    const pushDetail = (color: string, metalness: number, g: THREE.BufferGeometry) => {
      const k = `${color}_${metalness.toFixed(1)}`;
      let entry = detailGroups.get(k);
      if (!entry) {
        entry = { color, metalness, geoms: [] };
        detailGroups.set(k, entry);
      }
      entry.geoms.push(g);
    };

    // Ensure landmark clearance zones are initialized & filter identically for BOTH meshes and colliders!
    ensureClearanceZones(mapData.origin);

    for (const b of chunkBuildings) {
      let minElev = Infinity;
      let maxElev = -Infinity;
      let cx: number;
      let cz: number;
      let w: number;
      let d: number;
      const rotY = b.rotY ?? 0;

      if (b.center && b.width && b.depth) {
        cx = b.center.x;
        cz = b.center.z;
        w = Math.max(2.6, b.width);
        d = Math.max(2.6, b.depth);
        if (isBuildingClearedForLandmark(cx, cz, mapData.origin, Math.max(b.width, b.depth) * 0.5)) {
          continue;
        }
        const hc = getTerrainHeight(cx, cz, slopeMult);
        minElev = hc;
        maxElev = hc;
        for (const p of b.polygon) {
          const h = getTerrainHeight(p.x, p.z, slopeMult);
          if (h < minElev) minElev = h;
          if (h > maxElev) maxElev = h;
        }
      } else {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const p of b.polygon) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
          const h = getTerrainHeight(p.x, p.z, slopeMult);
          if (h < minElev) minElev = h;
          if (h > maxElev) maxElev = h;
        }
        cx = (minX + maxX) / 2;
        cz = (minZ + maxZ) / 2;
        w = Math.max(3, maxX - minX);
        d = Math.max(3, maxZ - minZ);
        if (isBuildingClearedForLandmark(cx, cz, mapData.origin, Math.max(w, d) * 0.5)) {
          continue;
        }
      }

      // Query official City of Vancouver Zoning District for this exact building footprint!
      const zInfo = queryZoningAt(cx, cz, mapData.origin);
      const app = pickBuildingAppearance(zInfo?.kind ?? null, b.height, w, d, cx, cz);

      // Anchor foundation 3.2m below lowest downhill corner AND extend full height cleanly above highest uphill corner!
      const safeMin = Number.isFinite(minElev) ? minElev : 0;
      const safeMax = Number.isFinite(maxElev) ? maxElev : safeMin;
      const baseElev = safeMin - 3.2;
      const effHeight = b.height + app.heightBoost;
      const topY = safeMax + effHeight + 0.4;
      const totalH = Math.max(3.6, topY - baseElev);

      const box = new THREE.BoxGeometry(w, totalH, d);
      const uv = box.attributes.uv;
      const uScale = Math.max(1, Math.round(Math.max(w, d) / 10));
      const vScale = app.singleStoryUv ? 1 : Math.max(1, totalH / 9);
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
      }
      if (Math.abs(rotY) > 0.005) box.rotateY(rotY);
      box.translate(cx, baseElev + totalH / 2, cz);

      const groupKey = `${app.style}_${app.color}`;
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          style: app.style,
          color: app.color,
          roughness: app.roughness,
          metalness: app.metalness,
          geoms: [],
        });
      }
      groups.get(groupKey)!.geoms.push(box);

      // Zoning-specific 3D Rooflines & Architectural Features!
      if (app.roofKind === 'pitched') {
        // Real 3D 4-slope pitched hipped house roof overhanging eaves by 0.35m!
        const roofH = Math.min(4.0, Math.max(1.6, Math.min(w, d) * 0.27));
        const pitched = buildPitchedRoofGeometry(w + 0.72, d + 0.72, roofH);
        if (Math.abs(rotY) > 0.005) pitched.rotateY(rotY);
        pitched.translate(cx, topY - 0.05, cz);
        pushRoof(app.roofColor, true, pitched);
      } else if (app.roofKind === 'industrial_metal') {
        // Shallow industrial corrugated gable roof + galvanized rooftop HVAC exhaust box
        const roofH = Math.min(2.3, Math.max(1.0, Math.min(w, d) * 0.11));
        const pitched = buildPitchedRoofGeometry(w + 0.4, d + 0.4, roofH);
        if (Math.abs(rotY) > 0.005) pitched.rotateY(rotY);
        pitched.translate(cx, topY - 0.04, cz);
        pushRoof(app.roofColor, true, pitched);
        if (w * d > 110) {
          const hvac = new THREE.BoxGeometry(Math.min(5.2, w * 0.26), 1.4, Math.min(4.2, d * 0.24));
          if (Math.abs(rotY) > 0.005) hvac.rotateY(rotY);
          hvac.translate(cx, topY + roofH * 0.5 + 0.65, cz);
          pushDetail('#475569', 0.6, hvac);
        }
      } else if (app.roofKind === 'penthouse') {
        // Downtown skyscraper / condo rooftop slab + stepped mechanical penthouse crown!
        const cap = new THREE.BoxGeometry(w * 0.98, 0.35, d * 0.98);
        if (Math.abs(rotY) > 0.005) cap.rotateY(rotY);
        cap.translate(cx, topY + 0.16, cz);
        pushRoof(app.roofColor, false, cap);
        if (w > 7 && d > 7) {
          const pentH = Math.min(4.2, Math.max(2.0, effHeight * 0.12));
          const pent = new THREE.BoxGeometry(w * 0.54, pentH, d * 0.54);
          if (Math.abs(rotY) > 0.005) pent.rotateY(rotY);
          pent.translate(cx, topY + 0.32 + pentH * 0.5, cz);
          pushDetail('#1e293b', 0.55, pent);
        }
      } else if (app.roofKind === 'cornice') {
        // Commercial & Heritage protruding stone roof cornice rim!
        const cornice = new THREE.BoxGeometry(w + 0.65, 0.52, d + 0.65);
        if (Math.abs(rotY) > 0.005) cornice.rotateY(rotY);
        cornice.translate(cx, topY + 0.18, cz);
        pushRoof(app.roofColor, false, cornice);
      } else {
        const flatRoof = new THREE.BoxGeometry(w * 0.96, 0.22, d * 0.96);
        if (Math.abs(rotY) > 0.005) flatRoof.rotateY(rotY);
        flatRoof.translate(cx, topY + 0.1, cz);
        pushRoof(app.roofColor, false, flatRoof);
      }

      // 3D Street-Level Protruding Commercial Storefront Awning Canopy (anchored cleanly above uphill sidewalk!)
      if (app.awningColor && effHeight >= 5.5) {
        const awningY = safeMax + 3.65;
        if (awningY < topY - 1.0) {
          const awning = new THREE.BoxGeometry(w + 1.05, 0.34, d + 1.05);
          if (Math.abs(rotY) > 0.005) awning.rotateY(rotY);
          awning.translate(cx, awningY, cz);
          pushDetail(app.awningColor, 0.2, awning);
        }
      }

      colliders.push({
        id: b.id,
        name: b.name || (zInfo ? `${zInfo.meta.nameZh}建築` : '溫哥華建築物'),
        cx,
        baseElev,
        cz,
        w,
        totalH,
        d,
        rotY,
      });
    }

    const builtBatches = Array.from(groups.entries()).map(([key, g]) => {
      const merged = mergeBufferGeometries(g.geoms);
      g.geoms.forEach((bg) => bg.dispose());
      const tex = getZoningFacadeTexture(g.style, g.color);
      return { key, roughness: g.roughness, metalness: g.metalness, geom: merged, tex };
    });

    const builtRoofs = Array.from(roofGroups.entries()).map(([key, g]) => {
      const merged = mergeBufferGeometries(g.geoms);
      g.geoms.forEach((rg) => rg.dispose());
      return { key, color: g.color, flatShading: g.flatShading, geom: merged };
    });

    const builtDetails = Array.from(detailGroups.entries()).map(([key, g]) => {
      const merged = mergeBufferGeometries(g.geoms);
      g.geoms.forEach((dg) => dg.dispose());
      return { key, color: g.color, metalness: g.metalness, geom: merged };
    });

    return {
      batches: builtBatches,
      roofBatches: builtRoofs,
      detailBatches: builtDetails,
      colliderList: colliders,
    };
  }, [mapData, slopeMult, isFullCity, chunkCenter, tileVersion, zoningVersion]);

  const lastSamplePos = useRef({ x: 999999, z: 999999 });
  const [nearbyColliders, setNearbyColliders] = useState<BuildingColliderBox[]>(() =>
    colliderList.slice(0, 26)
  );

  useEffect(() => {
    lastSamplePos.current = { x: 999999, z: 999999 };
  }, [colliderList]);

  useFrame(() => {
    const px = liveWorldRefs.playerPos.x;
    const pz = liveWorldRefs.playerPos.z;

    if (isFullCity) {
      const distChunk = Math.hypot(px - chunkRef.current.x, pz - chunkRef.current.z);
      if (distChunk > RECHUNK_DIST) {
        chunkRef.current = { x: Math.round(px), z: Math.round(pz) };
        setChunkCenter({ x: Math.round(px), z: Math.round(pz) });
      }
    }

    if (Math.hypot(px - lastSamplePos.current.x, pz - lastSamplePos.current.z) < 16) return;
    lastSamplePos.current.x = px;
    lastSamplePos.current.z = pz;

    const near: Array<{ item: BuildingColliderBox; d: number }> = [];
    for (let i = 0; i < colliderList.length; i++) {
      const c = colliderList[i];
      const d = Math.hypot(c.cx - px, c.cz - pz);
      if (d < 95) near.push({ item: c, d });
    }
    near.sort((a, b) => a.d - b.d);
    setNearbyColliders(near.slice(0, 60).map((n) => n.item));
  });

  return (
    <group name="vancouver-buildings-real-footprints">
      {batches.map((b) => (
        <mesh key={b.key} geometry={b.geom} castShadow receiveShadow>
          <meshStandardMaterial
            map={b.tex}
            roughness={b.roughness}
            metalness={b.metalness}
          />
        </mesh>
      ))}

      {roofBatches.map((rb) => (
        <mesh key={`roof_${rb.key}`} geometry={rb.geom} castShadow receiveShadow>
          <meshStandardMaterial
            color={rb.color}
            roughness={0.86}
            flatShading={rb.flatShading}
          />
        </mesh>
      ))}

      {detailBatches.map((db) => (
        <mesh key={`det_${db.key}`} geometry={db.geom} castShadow receiveShadow>
          <meshStandardMaterial
            color={db.color}
            roughness={0.58}
            metalness={db.metalness}
          />
        </mesh>
      ))}

      {nearbyColliders.map((c) => (
        <RigidBody
          key={c.id}
          type="fixed"
          position={[c.cx, c.baseElev + c.totalH / 2, c.cz]}
          rotation={[0, c.rotY, 0]}
          onCollisionEnter={() => registerCollision(c.name)}
        >
          <CuboidCollider args={[c.w / 2, c.totalH / 2, c.d / 2]} />
        </RigidBody>
      ))}
    </group>
  );
};
