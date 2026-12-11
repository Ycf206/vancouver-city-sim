import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * Fetches ALL official City of Vancouver Zoning Districts directly from:
 *   https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/zoning-districts-and-labels/records
 * Simplifies polygon rings to ~3.5m precision, projects them into our exact Vancouver local meter
 * coordinate frame (ORIGIN = 49.2485, -123.1680), and writes a compact spatial JSON file:
 *   `public/maps/zoning/vancouver-zoning.json`
 */

const ORIGIN = { lat: 49.2485, lng: -123.1680 };
const METERS_PER_DEG_LAT = 110574;
const METERS_PER_DEG_LNG = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

const API_BASE =
  'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/zoning-districts-and-labels/records';

function latLngToMeters(lat, lng) {
  return [
    Math.round((lng - ORIGIN.lng) * METERS_PER_DEG_LNG * 10) / 10,
    Math.round(-(lat - ORIGIN.lat) * METERS_PER_DEG_LAT * 10) / 10,
  ];
}

function perpDistSq(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    const px = p[0] - a[0];
    const py = p[1] - a[1];
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const px = p[0] - (a[0] + dx * t);
  const py = p[1] - (a[1] + dy * t);
  return px * px + py * py;
}

function simplifyRing(pts, tolMeters = 3.5) {
  if (pts.length <= 5) return pts;
  const tolSq = tolMeters * tolMeters;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop();
    let maxDistSq = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpDistSq(pts[i], pts[start], pts[end]);
      if (d > maxDistSq) {
        maxDistSq = d;
        index = i;
      }
    }
    if (maxDistSq > tolSq && index !== -1) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }

  const out = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

function mapLandUseCode(classification, category, district) {
  const cls = String(classification || '').toLowerCase();
  const cat = String(category || '').toUpperCase();
  const dist = String(district || '').toUpperCase();

  if (cat === 'HA' || cls.includes('historical')) return 'historic';
  if (cat === 'DD' || cat === 'BCPED' || cat === 'FCCDD' || cat === 'CWD' || cat === 'DEOD') {
    return 'downtown_core';
  }
  if (cat === 'FSD') return 'residential_house'; // First Shaughnessy heritage estates
  if (cat === 'C' || cat === 'FC' || cls.includes('commercial')) return 'commercial';
  if (cat === 'I' || cat === 'IC' || cat === 'M' || cat === 'MC' || cls.includes('industrial')) {
    return 'industrial';
  }
  if (cat === 'RA' || cls.includes('agriculture')) return 'agricultural';
  if (cat === 'R1' || cat === 'RT' || dist.startsWith('RS') || dist.startsWith('R1') || dist.startsWith('RT')) {
    return 'residential_house';
  }
  if (
    cat === 'RM' ||
    cat === 'R3' ||
    cat === 'R4' ||
    cat === 'R5' ||
    cat === 'RR' ||
    cat === 'FM' ||
    cls.includes('residential')
  ) {
    return 'residential_multi';
  }
  return 'comprehensive';
}

const USE_TYPES = [
  'downtown_core',
  'commercial',
  'historic',
  'comprehensive',
  'residential_house',
  'residential_multi',
  'industrial',
  'agricultural',
];

async function fetchAllZoningRecords() {
  // First fetch total_count from the exact requested records endpoint
  const probeRes = await fetch(`${API_BASE}?limit=1`);
  if (!probeRes.ok) throw new Error(`HTTP ${probeRes.status} probing zoning records API`);
  const probeJson = await probeRes.json();
  const totalCount = probeJson.total_count || 0;
  console.log(`[Vancouver Zoning API] total_count = ${totalCount}`);

  const allRecords = [];
  const pageSize = 100;
  for (let offset = 0; offset < totalCount; offset += pageSize) {
    const url = `${API_BASE}?limit=${pageSize}&offset=${offset}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} at offset=${offset}`);
    const json = await res.json();
    const rows = json.results || [];
    allRecords.push(...rows);
    if ((offset / pageSize) % 4 === 0 || offset + pageSize >= totalCount) {
      console.log(`  fetched ${allRecords.length}/${totalCount}...`);
    }
  }
  return allRecords;
}

async function main() {
  const records = await fetchAllZoningRecords();

  const districtTable = [];
  const districtIndexMap = new Map();
  const getDistrictIdx = (label) => {
    const clean = String(label || 'Unknown').trim();
    if (!districtIndexMap.has(clean)) {
      districtIndexMap.set(clean, districtTable.length);
      districtTable.push(clean);
    }
    return districtIndexMap.get(clean);
  };

  // Packed tuples: [useTypeIdx, districtIdx, minX, minZ, maxX, maxZ, flatRingCoords]
  const zones = [];
  const countsByUse = Object.fromEntries(USE_TYPES.map((k) => [k, 0]));
  let totalVerts = 0;

  for (const rec of records) {
    const geom = rec?.geom?.geometry;
    if (!geom || !geom.coordinates) continue;

    const useCode = mapLandUseCode(
      rec.zoning_classification,
      rec.zoning_category,
      rec.zoning_district
    );
    const useIdx = USE_TYPES.indexOf(useCode);
    const distIdx = getDistrictIdx(rec.zoning_district || rec.zoning_category || rec.zoning_classification);

    const outerRings = [];
    if (geom.type === 'Polygon') {
      if (Array.isArray(geom.coordinates[0])) outerRings.push(geom.coordinates[0]);
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        if (Array.isArray(poly?.[0])) outerRings.push(poly[0]);
      }
    }

    for (const rawRing of outerRings) {
      if (rawRing.length < 3) continue;
      const projected = rawRing.map(([lng, lat]) => latLngToMeters(lat, lng));
      // Remove duplicate closing point before simplification
      const closed =
        projected.length > 3 &&
        Math.hypot(
          projected[0][0] - projected[projected.length - 1][0],
          projected[0][1] - projected[projected.length - 1][1]
        ) < 0.5;
      const openRing = closed ? projected.slice(0, -1) : projected;
      const simplified = simplifyRing(openRing, 3.5);
      if (simplified.length < 3) continue;

      let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      const flat = [];
      for (const [x, z] of simplified) {
        const rx = Math.round(x);
        const rz = Math.round(z);
        if (rx < minX) minX = rx;
        if (rx > maxX) maxX = rx;
        if (rz < minZ) minZ = rz;
        if (rz > maxZ) maxZ = rz;
        flat.push(rx, rz);
      }

      // Skip degenerate tiny slivers (< 4m x 4m)
      if (maxX - minX < 4 && maxZ - minZ < 4) continue;

      zones.push([useIdx, distIdx, minX, minZ, maxX, maxZ, flat]);
      countsByUse[useCode]++;
      totalVerts += simplified.length;
    }
  }

  const outDir = path.join(REPO_ROOT, 'public', 'maps', 'zoning');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'vancouver-zoning.json');

  const payload = {
    v: 1,
    source: API_BASE,
    fetchedAt: new Date().toISOString(),
    origin: ORIGIN,
    totalRecords: records.length,
    useTypes: USE_TYPES,
    districts: districtTable,
    countsByUse,
    zones,
  };

  const jsonStr = JSON.stringify(payload);
  fs.writeFileSync(outPath, jsonStr, 'utf-8');
  const kb = (Buffer.byteLength(jsonStr, 'utf-8') / 1024).toFixed(1);
  console.log(`\n[Done] Wrote ${outPath}`);
  console.log(`  Polygons: ${zones.length} (from ${records.length} API records)`);
  console.log(`  Vertices: ${totalVerts} | Size: ${kb} KB`);
  console.log(`  Breakdown:`, countsByUse);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
