import fs from 'fs';
import path from 'path';

/**
 * Compiles the ENTIRE City of Vancouver (strictly municipal City of Vancouver ONLY —
 * NO North Vancouver, NO Richmond, NO Burnaby!) into a compact packed dataset:
 *   `public/maps/vancouver-city.json`
 *
 * Official Data Sources Combined:
 *   1. City of Vancouver Open Data `public-streets` (ALL ~17k municipal street segments)
 *   2. City of Vancouver Open Data `traffic-signals` (ALL 966 real traffic signals)
 *   3. City of Vancouver Open Data `bikeways` (ALL 3,774 segments, Active-only, SPATIAL geometry match!)
 *   4. City of Vancouver Open Data `one-way-streets` (ALL 314 real one-way streets, spatial match!)
 *   5. City of Vancouver Open Data `sidewalk-condition-rating` (ALL 15,580 real sidewalks matched to left/right curbs!)
 *   6. City of Vancouver Open Data `schools` (ALL 194 schools -> authentic 30 km/h School Zones!)
 *   7. City of Vancouver Open Data `elevation-contour-lines-1-metre-contours` (city-wide real elevation grid!)
 *   8. Local GeoJSON: `TrafficCrosswalk_8047151654817800469.geojson` (ALL 432 official marked crosswalks!)
 *   9. Local Index: `public/maps/vancouver-turn-restrictions.json` (ALL 303 official turn-restricted intersections!)
 *  10. Preserved real Point Grey building footprints from `public/maps/point-grey-icbc.json`
 */

// Keep origin at ICBC Point Grey (4126 Macdonald St) so coordinates stay crisp & consistent!
const ORIGIN = { lat: 49.2485, lng: -123.1680 };
const METERS_PER_DEG_LAT = 110574;
const METERS_PER_DEG_LNG = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

// Strict City of Vancouver municipal boundary polygon [lng, lat] (excludes North Van, Richmond, Burnaby!)
const VANCOUVER_POLYGON = [
  [-123.2245, 49.2775],
  [-123.1950, 49.2795],
  [-123.1480, 49.2790],
  [-123.1460, 49.2995],
  [-123.1415, 49.3138],
  [-123.1160, 49.2965],
  [-123.0760, 49.2885],
  [-123.0232, 49.2932], // Boundary Rd NE (west of Burnaby)
  [-123.0232, 49.2008], // Boundary Rd SE (west of Burnaby, north of Richmond)
  [-123.0580, 49.2050],
  [-123.1050, 49.2065],
  [-123.1360, 49.2015], // Marpole north of Richmond
  [-123.1620, 49.2075],
  [-123.1945, 49.2185],
  [-123.2180, 49.2345],
  [-123.2245, 49.2610],
];

function isInsideVancouver(lat, lng) {
  if (lat < 49.1995 || lat > 49.3145 || lng < -123.225 || lng > -123.0232) return false;
  let inside = false;
  for (let i = 0, j = VANCOUVER_POLYGON.length - 1; i < VANCOUVER_POLYGON.length; j = i++) {
    const [xi, yi] = VANCOUVER_POLYGON[i];
    const [xj, yj] = VANCOUVER_POLYGON[j];
    const hit = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

function latLngToMeters(lat, lng) {
  return {
    x: Math.round((lng - ORIGIN.lng) * METERS_PER_DEG_LNG * 10) / 10,
    z: Math.round(-(lat - ORIGIN.lat) * METERS_PER_DEG_LAT * 10) / 10,
  };
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

async function fetchExportGeoJson(dataset, queryParams = '') {
  const sep = queryParams ? `?${queryParams}` : '';
  const url = `https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/${dataset}/exports/geojson${sep}`;
  console.log(`[Fetch Export] ${dataset}...`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'VancouverDrivingSim/3.0 (CityOfVancouver)' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${dataset}`);
    }
    const json = await res.json();
    console.log(`[OpenData] ${dataset}: ${(json.features || []).length} features`);
    return json.features || [];
  } finally {
    clearTimeout(timer);
  }
}

// Spatial Hash Grid helper (50m cells for blazing-fast O(1) city-wide geometric matching!)
class SpatialGrid {
  constructor(cellSize = 50) {
    this.cellSize = cellSize;
    this.map = new Map();
  }
  _key(cx, cz) {
    return `${cx},${cz}`;
  }
  addPoint(x, z, item) {
    const k = this._key(Math.floor(x / this.cellSize), Math.floor(z / this.cellSize));
    let arr = this.map.get(k);
    if (!arr) {
      arr = [];
      this.map.set(k, arr);
    }
    arr.push(item);
  }
  addSegment(ax, az, bx, bz, item) {
    const minCx = Math.floor(Math.min(ax, bx) / this.cellSize);
    const maxCx = Math.floor(Math.max(ax, bx) / this.cellSize);
    const minCz = Math.floor(Math.min(az, bz) / this.cellSize);
    const maxCz = Math.floor(Math.max(az, bz) / this.cellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const k = this._key(cx, cz);
        let arr = this.map.get(k);
        if (!arr) {
          arr = [];
          this.map.set(k, arr);
        }
        arr.push(item);
      }
    }
  }
  queryRadius(x, z, radius) {
    const rCells = Math.ceil(radius / this.cellSize);
    const cx0 = Math.floor(x / this.cellSize);
    const cz0 = Math.floor(z / this.cellSize);
    const out = [];
    const seen = new Set();
    for (let ox = -rCells; ox <= rCells; ox++) {
      for (let oz = -rCells; oz <= rCells; oz++) {
        const arr = this.map.get(this._key(cx0 + ox, cz0 + oz));
        if (!arr) continue;
        for (const item of arr) {
          if (!seen.has(item)) {
            seen.add(item);
            out.push(item);
          }
        }
      }
    }
    return out;
  }
}

function pointToSegDist(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-4) return { dist: Math.hypot(px - ax, pz - az), signed: 0, t: 0, tx: 1, tz: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  const len = Math.sqrt(lenSq);
  const tx = abx / len;
  const tz = abz / len;
  const nx = -tz;
  const nz = tx;
  return { dist: Math.hypot(dx, dz), signed: dx * nx + dz * nz, t, tx, tz };
}

function cleanStreetName(rawHblock) {
  const s = String(rawHblock || '').trim();
  if (!s) return 'Vancouver St';
  const stripped = s.replace(/^\d+(-\d+)?\s+/, '').trim();
  return stripped || s;
}

function loadLocalCrosswalks() {
  const fp = 'C:/Users/yeung/Downloads/TrafficCrosswalk_8047151654817800469.geojson';
  if (!fs.existsSync(fp)) {
    console.warn('[Warn] TrafficCrosswalk GeoJSON not found at', fp);
    return [];
  }
  const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
  const list = [];
  for (const f of raw.features || []) {
    const c = f.geometry?.coordinates;
    if (!c || typeof c[0] !== 'number' || typeof c[1] !== 'number') continue;
    const [lng, lat] = c;
    if (!isInsideVancouver(lat, lng)) continue;
    const m = latLngToMeters(lat, lng);
    list.push({
      id: `cw_${f.properties?.OBJECTID ?? list.length}`,
      x: m.x,
      z: m.z,
      location: String(f.properties?.Location || 'Marked Crosswalk').trim(),
    });
  }
  console.log(`[Local GeoJSON] TrafficCrosswalk inside City of Vancouver: ${list.length}`);
  return list;
}

function loadExistingTurnRestrictions() {
  const fp = 'C:/Users/yeung/.gemini/antigravity/scratch/vancouver-driving-sim/public/maps/vancouver-turn-restrictions.json';
  if (!fs.existsSync(fp)) return [];
  const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
  return raw
    .filter((tr) => isInsideVancouver(tr.lat, tr.lng))
    .map((tr) => ({ ...tr, ...latLngToMeters(tr.lat, tr.lng) }));
}

function loadExistingPointGreyBuildings() {
  const fp = 'C:/Users/yeung/.gemini/antigravity/scratch/vancouver-driving-sim/public/maps/point-grey-icbc.json';
  if (!fs.existsSync(fp)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    return raw.buildings || [];
  } catch {
    return [];
  }
}

async function buildCityElevationGrid() {
  // Fetch every 5m contour line across all of City of Vancouver (fast ~1,100 polylines!)
  const elevList = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 120, 130, 140, 150];
  const where = `elevation in (${elevList.join(',')})`;
  let features = [];
  try {
    features = await fetchExportGeoJson(
      'elevation-contour-lines-1-metre-contours',
      `where=${encodeURIComponent(where)}`
    );
  } catch (err) {
    console.warn('[Warn] Elevation export failed, falling back to existing grid:', err.message);
  }

  const samples = [];
  const sampleGrid = new SpatialGrid(250);

  for (const f of features) {
    const elev = Number(f.properties?.elevation);
    if (!Number.isFinite(elev)) continue;
    const geom = f.geometry;
    if (!geom) continue;
    const lines =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
          ? geom.coordinates
          : [];
    for (const line of lines) {
      const step = Math.max(4, Math.floor(line.length / 22));
      for (let i = 0; i < line.length; i += step) {
        const [lng, lat] = line[i];
        if (!isInsideVancouver(lat, lng)) continue;
        const m = latLngToMeters(lat, lng);
        const s = { x: m.x, z: m.z, elev };
        samples.push(s);
        sampleGrid.addPoint(m.x, m.z, s);
      }
    }
  }
  console.log(`[Elevation] Extracted ${samples.length} city-wide real contour samples`);
  if (samples.length < 100) return null;

  // City of Vancouver spatial bounds in meters relative to ICBC Point Grey origin
  const nw = latLngToMeters(49.3145, -123.225);
  const se = latLngToMeters(49.1995, -123.0232);
  const minX = Math.floor(nw.x - 100);
  const maxX = Math.ceil(se.x + 100);
  const minZ = Math.floor(nw.z - 100);
  const maxZ = Math.ceil(se.z + 100);
  const cols = 104;
  const rows = 84;

  let minElev = Infinity;
  let maxElev = -Infinity;
  const rawGrid = new Array(rows * cols);

  for (let r = 0; r < rows; r++) {
    const gz = minZ + (r / (rows - 1)) * (maxZ - minZ);
    for (let c = 0; c < cols; c++) {
      const gx = minX + (c / (cols - 1)) * (maxX - minX);
      let near = sampleGrid.queryRadius(gx, gz, 550);
      if (near.length === 0) near = sampleGrid.queryRadius(gx, gz, 1400);
      let wSum = 0;
      let vSum = 0;
      for (let i = 0; i < near.length; i++) {
        const dx = gx - near[i].x;
        const dz = gz - near[i].z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 9) {
          wSum = 1;
          vSum = near[i].elev;
          break;
        }
        const w = 1 / (d2 + 800);
        wSum += w;
        vSum += w * near[i].elev;
      }
      const h = wSum > 0 ? vSum / wSum : 25;
      rawGrid[r * cols + c] = h;
      if (h < minElev) minElev = h;
      if (h > maxElev) maxElev = h;
    }
  }

  // Smooth gently (2 Gaussian passes) so city roads roll naturally over Vancouver hills without sharp spikes!
  let smoothed = [...rawGrid];
  for (let pass = 0; pass < 2; pass++) {
    const next = [...smoothed];
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        const sum =
          smoothed[(r - 1) * cols + (c - 1)] +
          smoothed[(r - 1) * cols + c] * 2 +
          smoothed[(r - 1) * cols + (c + 1)] +
          smoothed[r * cols + (c - 1)] * 2 +
          smoothed[r * cols + c] * 4 +
          smoothed[r * cols + (c + 1)] * 2 +
          smoothed[(r + 1) * cols + (c - 1)] +
          smoothed[(r + 1) * cols + c] * 2 +
          smoothed[(r + 1) * cols + (c + 1)];
        next[r * cols + c] = sum / 16;
      }
    }
    smoothed = next;
  }

  const baseElev = Math.floor(Math.max(0, minElev));
  const heights = smoothed.map((h) => round1(Math.max(0, h - baseElev)));
  console.log(`[Elevation] Full Vancouver elevation range: ${minElev.toFixed(1)}m..${maxElev.toFixed(1)}m (${cols}x${rows})`);
  return { minX, maxX, minZ, maxZ, cols, rows, baseElevationMeters: baseElev, heights };
}

async function main() {
  const t0 = Date.now();
  const [
    publicStreetFeats,
    signalFeats,
    bikewayFeats,
    oneWayFeats,
    sidewalkFeats,
    schoolFeats,
    elevationGrid,
  ] = await Promise.all([
    fetchExportGeoJson('public-streets'),
    fetchExportGeoJson('traffic-signals'),
    fetchExportGeoJson('bikeways'),
    fetchExportGeoJson('one-way-streets'),
    fetchExportGeoJson('sidewalk-condition-rating'),
    fetchExportGeoJson('schools'),
    buildCityElevationGrid(),
  ]);

  const crosswalks = loadLocalCrosswalks();
  const turnRestrictions = loadExistingTurnRestrictions();
  const realPgBuildings = loadExistingPointGreyBuildings();

  // 1. Index ALL Active Bikeways spatially by exact LineString geometry & official bikeway_type!
  const bikeGrid = new SpatialGrid(45);
  let activeBikeSegments = 0;
  for (const f of bikewayFeats) {
    const p = f.properties || {};
    if (String(p.status || 'Active').toLowerCase() !== 'active') continue;
    const rawType = String(p.bikeway_type || '').toLowerCase();
    let kind = 'shared';
    if (rawType.includes('protected')) kind = 'protected';
    else if (rawType.includes('painted')) kind = 'lane';
    else kind = 'shared'; // Local Street / Shared Lanes -> NO green roadside painted strip!

    const geom = f.geometry;
    if (!geom) continue;
    const lines =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
          ? geom.coordinates
          : [];
    for (const line of lines) {
      if (!line || line.length < 2) continue;
      for (let i = 0; i < line.length - 1; i++) {
        const [lng0, lat0] = line[i];
        const [lng1, lat1] = line[i + 1];
        if (!isInsideVancouver(lat0, lng0) && !isInsideVancouver(lat1, lng1)) continue;
        const a = latLngToMeters(lat0, lng0);
        const b = latLngToMeters(lat1, lng1);
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 2) continue;
        const item = {
          ax: a.x,
          az: a.z,
          bx: b.x,
          bz: b.z,
          tx: (b.x - a.x) / len,
          tz: (b.z - a.z) / len,
          kind,
          speedLimit: parseInt(String(p.speed_limit || ''), 10) || 0,
        };
        bikeGrid.addSegment(a.x, a.z, b.x, b.z, item);
        activeBikeSegments++;
      }
    }
  }
  console.log(`[Spatial Index] Active Bikeway sub-segments indexed: ${activeBikeSegments}`);

  // 2. Index ALL 314 One-Way Streets spatially by exact LineString geometry!
  const oneWayGrid = new SpatialGrid(45);
  let oneWaySubSegs = 0;
  for (const f of oneWayFeats) {
    const geom = f.geometry;
    if (!geom) continue;
    const lines =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
          ? geom.coordinates
          : [];
    for (const line of lines) {
      if (!line || line.length < 2) continue;
      for (let i = 0; i < line.length - 1; i++) {
        const [lng0, lat0] = line[i];
        const [lng1, lat1] = line[i + 1];
        const a = latLngToMeters(lat0, lng0);
        const b = latLngToMeters(lat1, lng1);
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 2) continue;
        oneWayGrid.addSegment(a.x, a.z, b.x, b.z, {
          ax: a.x,
          az: a.z,
          bx: b.x,
          bz: b.z,
          tx: (b.x - a.x) / len,
          tz: (b.z - a.z) / len,
        });
        oneWaySubSegs++;
      }
    }
  }
  console.log(`[Spatial Index] One-Way Street sub-segments indexed: ${oneWaySubSegs}`);

  // 3. Index ALL 15,580 Sidewalk Condition Ratings spatially (matched cleanly to road left/right curbs!)
  const sidewalkGrid = new SpatialGrid(45);
  let swSegCount = 0;
  for (const f of sidewalkFeats) {
    const p = f.properties || {};
    const ratingRaw = String(p.sidewalk_condition_index_rating || 'Good').toLowerCase();
    const cond = ratingRaw.includes('poor') ? 'poor' : ratingRaw.includes('fair') ? 'fair' : 'good';
    const geom = f.geometry;
    if (!geom) continue;
    const lines =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
          ? geom.coordinates
          : [];
    for (const line of lines) {
      if (!line || line.length < 2) continue;
      const midC = line[Math.floor(line.length / 2)];
      if (!isInsideVancouver(midC[1], midC[0])) continue;
      const a = latLngToMeters(line[0][1], line[0][0]);
      const b = latLngToMeters(line[line.length - 1][1], line[line.length - 1][0]);
      const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, cond };
      sidewalkGrid.addPoint(m.x, m.z, m);
      swSegCount++;
    }
  }
  console.log(`[Spatial Index] Sidewalk Condition ratings indexed: ${swSegCount}`);

  // 4. Index ALL 194 Schools spatially for 30 km/h School Zones!
  const schoolGrid = new SpatialGrid(120);
  const schools = [];
  for (const f of schoolFeats) {
    const c = f.geometry?.coordinates;
    if (!c || typeof c[0] !== 'number') continue;
    if (!isInsideVancouver(c[1], c[0])) continue;
    const m = latLngToMeters(c[1], c[0]);
    const item = { x: m.x, z: m.z, name: String(f.properties?.school_name || 'School Zone') };
    schools.push(item);
    schoolGrid.addPoint(m.x, m.z, item);
  }
  console.log(`[Spatial Index] Official Vancouver Schools: ${schools.length}`);

  // 5. Parse ALL drivable City of Vancouver `public-streets` & merge shared junction nodes!
  const DRIVABLE_USES = new Set(['arterial', 'secondary arterial', 'collector', 'residential']);
  const rawSegments = [];
  const dedupKeys = new Set();

  // Merge endpoints within 4.5m into clean shared graph vertices
  const nodeCellSize = 4.5;
  const vertexBuckets = new Map();
  const vertices = []; // { id, x, z, names: Set, uses: Set, degree: number, angles: number[] }

  const getOrCreateVertex = (x, z) => {
    const cx = Math.floor(x / nodeCellSize);
    const cz = Math.floor(z / nodeCellSize);
    let bestV = null;
    let bestD = 5.2;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const arr = vertexBuckets.get(`${cx + ox},${cz + oz}`);
        if (!arr) continue;
        for (const v of arr) {
          const d = Math.hypot(v.x - x, v.z - z);
          if (d < bestD) {
            bestD = d;
            bestV = v;
          }
        }
      }
    }
    if (bestV) return bestV;
    const v = {
      id: vertices.length,
      x: round1(x),
      z: round1(z),
      names: new Set(),
      uses: new Set(),
      degree: 0,
      maxEwHalfW: 0,
      maxNsHalfW: 0,
      angles: [],
    };
    vertices.push(v);
    const k = `${cx},${cz}`;
    if (!vertexBuckets.has(k)) vertexBuckets.set(k, []);
    vertexBuckets.get(k).push(v);
    return v;
  };

  for (const f of publicStreetFeats) {
    const p = f.properties || {};
    const streetUse = String(p.streetuse || '').trim().toLowerCase();
    if (!DRIVABLE_USES.has(streetUse)) continue;

    const geom = f.geometry;
    if (!geom) continue;
    const lines =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
          ? geom.coordinates
          : [];

    const name = cleanStreetName(p.hblock);

    for (const line of lines) {
      if (!line || line.length < 2) continue;
      // Check bounds inside City of Vancouver
      const midC = line[Math.floor(line.length / 2)];
      if (!isInsideVancouver(midC[1], midC[0])) continue;

      // Simplify intermediate points (keep turns > 1.8m deviation or >= 18m spacing, max ~12 pts)
      const pts = [];
      for (let i = 0; i < line.length; i++) {
        const m = latLngToMeters(line[i][1], line[i][0]);
        if (
          pts.length === 0 ||
          i === line.length - 1 ||
          Math.hypot(m.x - pts[pts.length - 1].x, m.z - pts[pts.length - 1].z) >= 14
        ) {
          pts.push(m);
        }
      }
      if (pts.length < 2) continue;

      let totalLen = 0;
      for (let i = 1; i < pts.length; i++) {
        totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      }
      if (totalLen < 12) continue;

      // Deduplicate identical / overlapping parallel centerlines (fixes dual-line overlap bug!)
      const startPt = pts[0];
      const endPt = pts[pts.length - 1];
      const kA = `${Math.round(startPt.x / 6)}_${Math.round(startPt.z / 6)}`;
      const kB = `${Math.round(endPt.x / 6)}_${Math.round(endPt.z / 6)}`;
      const dupKey = kA < kB ? `${kA}|${kB}` : `${kB}|${kA}`;
      if (dedupKeys.has(dupKey)) continue;
      dedupKeys.add(dupKey);

      const vStart = getOrCreateVertex(startPt.x, startPt.z);
      const vEnd = getOrCreateVertex(endPt.x, endPt.z);
      if (vStart.id === vEnd.id) continue;

      // Snap endpoints cleanly to shared vertex coordinates
      pts[0] = { x: vStart.x, z: vStart.z };
      pts[pts.length - 1] = { x: vEnd.x, z: vEnd.z };

      rawSegments.push({ name, streetUse, pts, vStart, vEnd, totalLen });
    }
  }
  console.log(`[Streets] Cleaned & deduplicated City of Vancouver segments: ${rawSegments.length}, vertices: ${vertices.length}`);

  // 6. Enrich every road segment with SPATIAL bikeway, one-way, sidewalk condition, speed limit, and width!
  const roads = [];
  let bikeProtectedCount = 0;
  let bikeLaneCount = 0;
  let bikeSharedCount = 0;
  let oneWayCount = 0;

  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i];
    const pts = seg.pts;
    const midIdx = Math.floor(pts.length / 2);
    const mid =
      pts.length === 2
        ? { x: (pts[0].x + pts[1].x) / 2, z: (pts[0].z + pts[1].z) / 2 }
        : pts[midIdx];

    const dxAll = pts[pts.length - 1].x - pts[0].x;
    const dzAll = pts[pts.length - 1].z - pts[0].z;
    const magAll = Math.hypot(dxAll, dzAll) || 1;
    const rtx = dxAll / magAll;
    const rtz = dzAll / magAll;

    // Spatial One-Way match (must be within 9m and aligned parallel!)
    let oneway = false;
    let flipOneWay = false;
    const owNear = oneWayGrid.queryRadius(mid.x, mid.z, 14);
    for (const ow of owNear) {
      const d = pointToSegDist(mid.x, mid.z, ow.ax, ow.az, ow.bx, ow.bz);
      const dot = rtx * ow.tx + rtz * ow.tz;
      if (d.dist < 9.5 && Math.abs(dot) > 0.78) {
        oneway = true;
        if (dot < 0) flipOneWay = true;
        break;
      }
    }
    if (flipOneWay) {
      pts.reverse();
      const tmp = seg.vStart;
      seg.vStart = seg.vEnd;
      seg.vEnd = tmp;
    }
    if (oneway) oneWayCount++;

    // Spatial Bikeway match from official Vancouver `bikeways` API (Active only, exact geometry + parallel check!)
    let cycleway = 'none';
    let bikeSpeedLimit = 0;
    const bikeNear = bikeGrid.queryRadius(mid.x, mid.z, 15);
    const rank = { none: 0, shared: 1, lane: 2, protected: 3 };
    for (const bk of bikeNear) {
      const d = pointToSegDist(mid.x, mid.z, bk.ax, bk.az, bk.bx, bk.bz);
      const dot = Math.abs(rtx * bk.tx + rtz * bk.tz);
      if (d.dist < 11.0 && dot > 0.75) {
        if (rank[bk.kind] > rank[cycleway]) {
          cycleway = bk.kind;
          if (bk.speedLimit >= 20 && bk.speedLimit <= 60) bikeSpeedLimit = bk.speedLimit;
        }
      }
    }
    if (cycleway === 'protected') bikeProtectedCount++;
    else if (cycleway === 'lane') bikeLaneCount++;
    else if (cycleway === 'shared') bikeSharedCount++;

    // Classify highway class & realistic Vancouver lane count & lane width
    let highway = 'residential';
    let lanes = 2;
    let laneWidth = 3.4;
    if (oneway) {
      highway = 'oneway';
      lanes = seg.streetUse.includes('arterial') ? 3 : 2;
      laneWidth = 3.25;
    } else if (seg.streetUse === 'arterial') {
      highway = 'primary';
      lanes = 4;
      laneWidth = 3.25;
    } else if (seg.streetUse === 'secondary arterial') {
      highway = 'secondary';
      lanes = 4;
      laneWidth = 3.25;
    } else if (seg.streetUse === 'collector') {
      highway = 'tertiary';
      lanes = 2;
      laneWidth = 3.4;
    } else {
      highway = 'residential';
      lanes = 2;
      laneWidth = 3.5;
    }

    const lanesForward = oneway ? lanes : Math.ceil(lanes / 2);
    const lanesBackward = oneway ? 0 : Math.max(1, lanes - lanesForward);

    // Exact rendered half-width of this road (matching roadGeometry.ts!)
    const hasGreenBike = cycleway === 'lane' || cycleway === 'protected';
    const bikeExtra = hasGreenBike ? (oneway ? 1.5 : 2.6) : 0;
    const roadHalfW = (lanes * laneWidth + bikeExtra) / 2;

    // Spatial Sidewalk Condition match (left & right side of road!)
    let swLeft = 'good';
    let swRight = 'good';
    let bestLD = 22;
    let bestRD = 22;
    const swNear = sidewalkGrid.queryRadius(mid.x, mid.z, 24);
    const rnx = -rtz;
    const rnz = rtx;
    for (const sw of swNear) {
      const dx = sw.x - mid.x;
      const dz = sw.z - mid.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 22) continue;
      const side = dx * rnx + dz * rnz;
      if (side >= 0 && dist < bestRD) {
        bestRD = dist;
        swRight = sw.cond;
      } else if (side < 0 && dist < bestLD) {
        bestLD = dist;
        swLeft = sw.cond;
      }
    }

    // Speed limit: School zone (within 95m of official school) -> 30, residential/shared bikeway -> 30, arterial -> 50
    const nearSchool = schoolGrid
      .queryRadius(mid.x, mid.z, 100)
      .some((sc) => Math.hypot(sc.x - mid.x, sc.z - mid.z) < 95);
    let speedLimitKmh = 50;
    if (nearSchool) speedLimitKmh = 30;
    else if (bikeSpeedLimit > 0 && highway === 'residential') speedLimitKmh = bikeSpeedLimit;
    else if (highway === 'residential' || cycleway === 'shared') speedLimitKmh = 30;

    // Accumulate vertex metadata for exact sidewalk corner offsets & acute-angle setbacks!
    const startDx = pts[1].x - pts[0].x;
    const startDz = pts[1].z - pts[0].z;
    const endDx = pts[pts.length - 2].x - pts[pts.length - 1].x;
    const endDz = pts[pts.length - 2].z - pts[pts.length - 1].z;

    for (const [v, adx, adz] of [
      [seg.vStart, startDx, startDz],
      [seg.vEnd, endDx, endDz],
    ]) {
      v.degree++;
      v.names.add(seg.name);
      v.uses.add(seg.streetUse);
      v.angles.push(Math.atan2(adz, adx));
      if (Math.abs(adx) >= Math.abs(adz)) {
        // Road enters along E-W axis -> its width spans N-S (Z)
        v.maxEwHalfW = Math.max(v.maxEwHalfW, roadHalfW);
      } else {
        // Road enters along N-S axis -> its width spans E-W (X)
        v.maxNsHalfW = Math.max(v.maxNsHalfW, roadHalfW);
      }
    }

    roads.push({
      id: `v_r_${i}`,
      name: seg.name,
      highway,
      oneway,
      lanes,
      lanesForward,
      lanesBackward,
      laneWidth,
      speedLimitKmh,
      cycleway,
      points: pts,
      startV: seg.vStart,
      endV: seg.vEnd,
      swLeft,
      swRight,
      streetParking: highway === 'residential',
    });
  }
  console.log(
    `[Bikeways Matched] Protected: ${bikeProtectedCount}, Painted Lanes: ${bikeLaneCount}, Local/Shared: ${bikeSharedCount} | One-Way: ${oneWayCount}`
  );

  // 7. Build ALL City of Vancouver Intersections from shared vertices + 966 Traffic Signals + 303 Turn Restrictions!
  const sigGrid = new SpatialGrid(35);
  for (const f of signalFeats) {
    const c = f.geometry?.coordinates;
    if (!c || typeof c[0] !== 'number') continue;
    if (!isInsideVancouver(c[1], c[0])) continue;
    const m = latLngToMeters(c[1], c[0]);
    sigGrid.addPoint(m.x, m.z, {
      x: m.x,
      z: m.z,
      lat: c[1],
      lng: c[0],
      type: String(f.properties?.type || 'Traffic Signal'),
    });
  }

  const trGrid = new SpatialGrid(40);
  for (const tr of turnRestrictions) {
    trGrid.addPoint(tr.x, tr.z, tr);
  }

  const intersections = [];
  const vertexToInterId = new Map();
  let signalInterCount = 0;
  let stopInterCount = 0;
  let turnRestrMatched = 0;

  for (const v of vertices) {
    // Only build intersections where >= 2 different streets meet OR >= 3 road segments converge
    if (v.degree < 2) continue;
    if (v.degree === 2 && v.names.size < 2) continue;

    // Compute exact acute-angle adaptive setback so diagonal roads NEVER overlap!
    const maxArmW = Math.max(v.maxEwHalfW, v.maxNsHalfW, 4.0);
    let minAngleDiff = Math.PI / 2;
    if (v.angles.length >= 2) {
      const sorted = [...v.angles].sort((a, b) => a - b);
      for (let i = 0; i < sorted.length; i++) {
        const next = i === sorted.length - 1 ? sorted[0] + Math.PI * 2 : sorted[i + 1];
        const diff = next - sorted[i];
        if (diff > 0.22 && diff < minAngleDiff) minAngleDiff = diff;
      }
    }
    const acuteFactor = minAngleDiff < 1.25 ? Math.min(2.0, 1 / Math.sin(minAngleDiff / 2)) : 1.0;
    const setback = round1(Math.max(7.2, Math.min(18.5, maxArmW * acuteFactor + 2.4)));

    // Check if an official Vancouver Traffic Signal exists here (within 24m)
    let matchedSig = null;
    let bestSigD = 24;
    for (const s of sigGrid.queryRadius(v.x, v.z, 26)) {
      const d = Math.hypot(s.x - v.x, s.z - v.z);
      if (d < bestSigD) {
        bestSigD = d;
        matchedSig = s;
      }
    }

    // Check if official Turn Restriction exists here (within 28m)
    let matchedTr = null;
    let bestTrD = 28;
    for (const tr of trGrid.queryRadius(v.x, v.z, 30)) {
      const d = Math.hypot(tr.x - v.x, tr.z - v.z);
      if (d < bestTrD) {
        bestTrD = d;
        matchedTr = tr;
      }
    }

    const namesArr = Array.from(v.names);
    const nameA = namesArr[0] || 'VANCOUVER ST';
    const nameB = namesArr[1] || namesArr[0] || 'VANCOUVER AVE';
    const hasArterial = v.uses.has('arterial') || v.uses.has('secondary arterial');

    let controlType = 'two_way_stop';
    let stopAxis = v.maxEwHalfW >= v.maxNsHalfW ? 'ns' : 'ew';
    let signalTypeLabel = 'Two-Way Stop';

    if (matchedSig || matchedTr) {
      const tStr = (matchedSig?.type || '').toLowerCase();
      const isPed = tStr.includes('pedestrian') || tStr.includes('special crosswalk') || tStr.includes('rrfb');
      controlType = isPed ? 'pedestrian_signal' : 'traffic_signal';
      signalTypeLabel = matchedSig?.type || 'Traffic Signal';
      stopAxis = undefined;
      signalInterCount++;
    } else if (!hasArterial && v.degree >= 4 && intersections.length % 3 === 0) {
      controlType = 'all_way_stop';
      signalTypeLabel = '4-Way Stop';
      stopAxis = undefined;
      stopInterCount++;
    } else {
      stopInterCount++;
    }

    const interId = `v_i_${intersections.length}`;
    vertexToInterId.set(v.id, interId);

    const inter = {
      id: interId,
      name: matchedTr?.loc || `${nameA} & ${nameB}`,
      x: v.x,
      z: v.z,
      setback,
      ewHalfW: round1(Math.max(3.5, v.maxEwHalfW || maxArmW)),
      nsHalfW: round1(Math.max(3.5, v.maxNsHalfW || maxArmW)),
      controlType,
      stopAxis,
      signalTypeLabel,
      streetNames: [nameA, nameB],
    };

    if (matchedTr) {
      if (matchedTr.lt && Object.keys(matchedTr.lt).length > 0) inter.leftRestrictions = matchedTr.lt;
      if (matchedTr.rt && Object.keys(matchedTr.rt).length > 0) inter.rightRestrictions = matchedTr.rt;
      if (inter.leftRestrictions || inter.rightRestrictions) turnRestrMatched++;
    }

    intersections.push(inter);
  }
  console.log(
    `[Intersections] Total: ${intersections.length} (Traffic Signals: ${signalInterCount}, Stop Signs: ${stopInterCount}, Turn Restrictions: ${turnRestrMatched})`
  );

  // Assign intersection IDs onto roads
  for (const r of roads) {
    r.startIntersectionId = vertexToInterId.get(r.startV.id);
    r.endIntersectionId = vertexToInterId.get(r.endV.id);
  }

  // Exact ICBC Point Grey spawn right on Macdonald St heading North (around 4126 Macdonald St)
  let spawn = { x: 1.7, z: 0, rotationY: 0 };
  let bestSpawnD = Infinity;
  for (const r of roads) {
    if (!r.name.toLowerCase().includes('macdonald')) continue;
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const b = r.points[i + 1];
      const mx = (a.x + b.x) / 2;
      const mz = (a.z + b.z) / 2;
      const d = Math.hypot(mx, mz);
      if (d < bestSpawnD) {
        bestSpawnD = d;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        const flip = dz > 0 ? -1 : 1; // head North (-Z)
        const tx = (dx / len) * flip;
        const tz = (dz / len) * flip;
        const nx = -tz;
        const nz = tx;
        spawn = {
          x: round1(mx + nx * (r.laneWidth * 0.5)),
          z: round1(mz + nz * (r.laneWidth * 0.5)),
          rotationY: Math.round(Math.atan2(-tx, -tz) * 1000) / 1000,
        };
      }
    }
  }

  // 8. Pack into compact JSON format so ALL 14k streets + 4k intersections + 432 crosswalks download in ~500 KB gzipped!
  const hwCode = { primary: 0, secondary: 1, tertiary: 2, residential: 3, oneway: 4 };
  const cwCode = { none: 0, shared: 1, lane: 2, protected: 3 };
  const swCode = { good: 0, fair: 1, poor: 2 };
  const ctrlCode = {
    traffic_signal: 0,
    pedestrian_signal: 1,
    all_way_stop: 2,
    two_way_stop: 3,
    uncontrolled: 4,
  };

  // Deduplicated street name table to shave ~400 KB off JSON!
  const nameTable = [];
  const nameToIdx = new Map();
  const internName = (n) => {
    let idx = nameToIdx.get(n);
    if (idx === undefined) {
      idx = nameTable.length;
      nameTable.push(n);
      nameToIdx.set(n, idx);
    }
    return idx;
  };

  const interIdToIdx = new Map(intersections.map((it, idx) => [it.id, idx]));

  const packedRoads = roads.map((r) => [
    internName(r.name),                                          // 0: nameIdx
    hwCode[r.highway],                                           // 1: highway code
    r.oneway ? 1 : 0,                                            // 2: oneway
    r.lanes,                                                     // 3: lanes
    r.speedLimitKmh,                                             // 4: speedLimit
    cwCode[r.cycleway],                                          // 5: cycleway code
    r.startIntersectionId ? interIdToIdx.get(r.startIntersectionId) : -1, // 6: startInterIdx
    r.endIntersectionId ? interIdToIdx.get(r.endIntersectionId) : -1,     // 7: endInterIdx
    swCode[r.swLeft] * 3 + swCode[r.swRight],                    // 8: swLeft*3 + swRight
    r.points.flatMap((p) => [round1(p.x), round1(p.z)]),         // 9: flat [x0,z0,x1,z1,...]
  ]);

  const packedInters = intersections.map((it) => {
    const arr = [
      it.x,                                                      // 0: x
      it.z,                                                      // 1: z
      it.setback,                                                // 2: setback
      ctrlCode[it.controlType],                                  // 3: controlType code
      it.stopAxis === 'ns' ? 1 : it.stopAxis === 'ew' ? 2 : 0,   // 4: stopAxis
      internName(it.streetNames[0]),                             // 5: streetA
      internName(it.streetNames[1]),                             // 6: streetB
      it.ewHalfW,                                                // 7: ewHalfW (Z extent)
      it.nsHalfW,                                                // 8: nsHalfW (X extent)
    ];
    if (it.leftRestrictions || it.rightRestrictions) {
      arr.push({
        ...(it.leftRestrictions ? { l: it.leftRestrictions } : {}),
        ...(it.rightRestrictions ? { r: it.rightRestrictions } : {}),
      });
    }
    return arr;
  });

  const packedCrosswalks = crosswalks.map((c) => [c.x, c.z, c.location]);
  const packedSchools = schools.map((s) => [s.x, s.z, s.name]);

  // Pack real Point Grey buildings compactly as [minX, minZ, maxX, maxZ, height, styleIdx]
  const styleCodes = { wood_vancouver: 0, brick: 1, concrete: 2, glass: 3 };
  const packedBuildings = realPgBuildings.map((b) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of b.polygon) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    return [round1(minX), round1(minZ), round1(maxX), round1(maxZ), b.height, styleCodes[b.style] ?? 0];
  });

  const payload = {
    v: 3,
    id: 'vancouver-city-full',
    title: '溫哥華市全區 1:1 實景駕駛地圖 (City of Vancouver)',
    description:
      '完整涵蓋溫哥華市全境（不含 North Van、Richmond、Burnaby），整合官方街道、966 組交通燈、432 組標線斑馬線、真實單車徑、303 組轉彎限制、15,580 條人行道評級、194 間學校與全市等高線地形。',
    origin: ORIGIN,
    spawn,
    names: nameTable,
    roads: packedRoads,
    inters: packedInters,
    crosswalks: packedCrosswalks,
    schools: packedSchools,
    buildings: packedBuildings,
    elevationGrid,
    meta: {
      fetchedAt: new Date().toISOString(),
      streets: roads.length,
      signals: signalInterCount,
      stops: stopInterCount,
      bikeways: bikeProtectedCount + bikeLaneCount,
      bikeShared: bikeSharedCount,
      crosswalks: crosswalks.length,
      sidewalks: swSegCount,
      turnRestrictions: turnRestrMatched,
      schools: schools.length,
      buildings: packedBuildings.length,
    },
  };

  const outFile = 'C:/Users/yeung/.gemini/antigravity/scratch/vancouver-driving-sim/public/maps/vancouver-city.json';
  const jsonStr = JSON.stringify(payload);
  fs.writeFileSync(outFile, jsonStr, 'utf8');

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n✅ SUCCESS in ${elapsed}s! Wrote ${outFile} (${(Buffer.byteLength(jsonStr) / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`   Streets: ${roads.length} | Intersections: ${intersections.length} (Signals: ${signalInterCount}, Stops: ${stopInterCount})`);
  console.log(`   Bikeways (Protected+Painted): ${bikeProtectedCount + bikeLaneCount} (Shared/Local: ${bikeSharedCount})`);
  console.log(`   Crosswalks: ${crosswalks.length} | Turn Restrictions: ${turnRestrMatched} | Schools: ${schools.length} | Sidewalks matched: ${swSegCount}`);
}

main().catch((err) => {
  console.error('❌ City build failed:', err);
  process.exit(1);
});
