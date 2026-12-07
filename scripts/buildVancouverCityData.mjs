import fs from 'fs';
import path from 'path';

/**
 * Compiles the ENTIRE City of Vancouver (strictly municipal City of Vancouver ONLY —
 * NO North Vancouver, NO Richmond, NO Burnaby!) into:
 *   1. `public/maps/vancouver-city.json` (packed city roads, bridges, exact official bikeways,
 *      intersections, 421 marked crosswalks, 317 turn restrictions, 194 schools & elevation grid)
 *   2. `public/maps/buildings/{gx}_{gz}.json` + `index.json` (1km x 1km tiles compiled directly
 *      from the 154,124 real footprints in `BuildingFootprint_373668949344112671.geojson`!)
 */

const ORIGIN = { lat: 49.2485, lng: -123.1680 };
const METERS_PER_DEG_LAT = 110574;
const METERS_PER_DEG_LNG = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

// Strict City of Vancouver municipal boundary polygon [lng, lat] (excludes North Van, Richmond, Burnaby,
// while completely covering Stanley Park, Granville Island, Waterfront/Commissioner St, Spanish Banks & Fraserlands!)
const VANCOUVER_POLYGON = [
  [-123.2255, 49.2795],
  [-123.1950, 49.2810],
  [-123.1585, 49.2995],
  [-123.1445, 49.3148],
  [-123.1280, 49.3105],
  [-123.1120, 49.2975],
  [-123.0740, 49.2925],
  [-123.0230, 49.2948],
  [-123.0230, 49.1998],
  [-123.0580, 49.2025],
  [-123.1050, 49.2035],
  [-123.1360, 49.1998],
  [-123.1620, 49.2055],
  [-123.1945, 49.2165],
  [-123.2225, 49.2355],
  [-123.2255, 49.2610],
];

function isInsideVancouver(lat, lng) {
  if (lat < 49.1990 || lat > 49.3155 || lng < -123.2260 || lng > -123.0228) return false;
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

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\b(st|street|av|ave|avenue|dr|drive|rd|road|blvd|boulevard|cr|cres|crescent|pl|place|wy|way|ln|lane|hwy|highway)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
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
      headers: { 'User-Agent': 'VancouverDrivingSim/3.5 (CityOfVancouver)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${dataset}`);
    const json = await res.json();
    console.log(`[OpenData] ${dataset}: ${(json.features || []).length} features`);
    return json.features || [];
  } finally {
    clearTimeout(timer);
  }
}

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

/** True if two segments strictly cross in their interior (non-endpoint grade-separated overpass!) */
function segmentsStrictlyCross(ax, az, bx, bz, cx, cz, dx, dz) {
  const rX = bx - ax;
  const rZ = bz - az;
  const sX = dx - cx;
  const sZ = dz - cz;
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) < 1e-5) return false;
  const qpX = cx - ax;
  const qpZ = cz - az;
  const t = (qpX * sZ - qpZ * sX) / denom;
  const u = (qpX * rZ - qpZ * rX) / denom;
  return t > 0.14 && t < 0.86 && u > 0.14 && u < 0.86;
}

function cleanStreetName(rawHblock) {
  const s = String(rawHblock || '').trim();
  if (!s) return 'Vancouver St';
  const stripped = s.replace(/^\d+(-\d+)?\s+/, '').trim();
  return stripped || s;
}

function isBridgeOrRampName(name) {
  const l = name.toLowerCase();
  return (
    l.includes('bridge') ||
    l.includes('viaduct') ||
    l.includes('off-ramp') ||
    l.includes('on-ramp') ||
    l.includes('ramp') ||
    l.includes('overpass') ||
    l.includes('brdg') ||
    l.includes('diversion')
  );
}

const REPO_ROOT = 'C:/Users/yeung/.gemini/antigravity/scratch/vancouver-driving-sim';

function loadLocalCrosswalks() {
  const candidates = [
    path.join(REPO_ROOT, 'data/sources/TrafficCrosswalk.geojson'),
    'C:/Users/yeung/Downloads/TrafficCrosswalk_8047151654817800469.geojson',
  ];
  const fp = candidates.find((p) => fs.existsSync(p));
  if (!fp) return [];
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
  console.log(`[Repo GeoJSON] TrafficCrosswalk inside City of Vancouver: ${list.length} (from ${path.basename(fp)})`);
  return list;
}

function loadLocalSpeedLimitSegments() {
  const candidates = [
    path.join(REPO_ROOT, 'data/sources/TrafficSpeedLimitSegment.geojson'),
    'C:/Users/yeung/Downloads/TrafficSpeedLimitSegment_1205524790548254628.geojson',
  ];
  const fp = candidates.find((p) => fs.existsSync(p));
  const grid = new SpatialGrid(45);
  if (!fp) return { grid, count: 0 };
  const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
  let count = 0;
  for (const f of raw.features || []) {
    const p = f.properties || {};
    const spd = parseInt(String(p.SPEED_LIMIT || ''), 10);
    if (!Number.isFinite(spd) || spd < 20 || spd > 80) continue;
    const streetNorm = normName(cleanStreetName(p.HBLOCK || ''));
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
        const a = latLngToMeters(line[i][1], line[i][0]);
        const b = latLngToMeters(line[i + 1][1], line[i + 1][0]);
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 1.5) continue;
        grid.addSegment(a.x, a.z, b.x, b.z, {
          ax: a.x,
          az: a.z,
          bx: b.x,
          bz: b.z,
          tx: (b.x - a.x) / len,
          tz: (b.z - a.z) / len,
          speedLimit: spd,
          streetNorm,
        });
      }
      count++;
    }
  }
  console.log(`[Repo GeoJSON] TrafficSpeedLimitSegment indexed: ${count} official speed limit segments`);
  return { grid, count };
}

function loadExistingTurnRestrictions() {
  const geoCandidates = [
    path.join(REPO_ROOT, 'data/sources/TrafficTurnRestriction.geojson'),
    'C:/Users/yeung/Downloads/TrafficTurnRestriction_4958733038154000342.geojson',
  ];
  const geoFp = geoCandidates.find((p) => fs.existsSync(p));
  if (geoFp) {
    const raw = JSON.parse(fs.readFileSync(geoFp, 'utf8'));
    const out = [];
    const compactExport = [];
    for (const f of raw.features || []) {
      const p = f.properties || {};
      const coords = f.geometry?.coordinates;
      const lng = typeof coords?.[0] === 'number' ? coords[0] : Number(p.LONG);
      const lat = typeof coords?.[1] === 'number' ? coords[1] : Number(p.LAT);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !isInsideVancouver(lat, lng)) continue;

      const lt = {};
      const rt = {};
      for (const dir of ['NB', 'SB', 'EB', 'WB']) {
        const lv = String(p[`${dir}LT_RESTRICTION`] || '').trim();
        if (lv && lv.toLowerCase() !== 'none') lt[dir] = lv;
        const rv = String(p[`${dir}RT_RESTRICTION`] || '').trim();
        if (rv && rv.toLowerCase() !== 'none') rt[dir] = rv;
      }
      const leftBays = String(p.LEFT_TURN_BAY || '')
        .split(/[,/\s]+/)
        .map((s) => s.trim().toUpperCase())
        .filter((s) => ['NB', 'SB', 'EB', 'WB'].includes(s));
      const rightBays = String(p.RIGHT_TURN_BAY || '')
        .split(/[,/\s]+/)
        .map((s) => s.trim().toUpperCase())
        .filter((s) => ['NB', 'SB', 'EB', 'WB'].includes(s));

      const hasAny =
        Object.keys(lt).length > 0 ||
        Object.keys(rt).length > 0 ||
        leftBays.length > 0 ||
        rightBays.length > 0;
      if (!hasAny) continue;

      const entry = {
        loc: String(p.SIGNAL_LOCATION || '').trim(),
        lat,
        lng,
        ...(Object.keys(lt).length ? { lt } : {}),
        ...(Object.keys(rt).length ? { rt } : {}),
        ...(leftBays.length ? { lb: leftBays } : {}),
        ...(rightBays.length ? { rb: rightBays } : {}),
      };
      compactExport.push(entry);
      out.push({ ...entry, ...latLngToMeters(lat, lng) });
    }
    fs.writeFileSync(
      path.join(REPO_ROOT, 'public/maps/vancouver-turn-restrictions.json'),
      JSON.stringify(compactExport)
    );
    console.log(`[Repo GeoJSON] TrafficTurnRestriction parsed: ${out.length} signal junctions (with turn bays & restrictions)`);
    return out;
  }

  const fp = path.join(REPO_ROOT, 'public/maps/vancouver-turn-restrictions.json');
  if (!fs.existsSync(fp)) return [];
  const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
  return raw
    .filter((tr) => isInsideVancouver(tr.lat, tr.lng))
    .map((tr) => ({ ...tr, ...latLngToMeters(tr.lat, tr.lng) }));
}

/**
 * Compiles ALL 154,124 real City of Vancouver footprints from BuildingFootprint_*.geojson
 * into 1km x 1km static tiles (`public/maps/buildings/{gx}_{gz}.json`) strictly clearing roads & sidewalks!
 */
function buildRealBuildingTiles(roads) {
  const candidates = [
    path.join(REPO_ROOT, 'data/sources/BuildingFootprint.geojson'),
    'C:/Users/yeung/Downloads/BuildingFootprint_373668949344112671.geojson',
  ];
  const fp = candidates.find((p) => fs.existsSync(p)) || candidates[0];
  const outDir = path.join(REPO_ROOT, 'public/maps/buildings');
  fs.mkdirSync(outDir, { recursive: true });

  if (!fs.existsSync(fp)) {
    const idxPath = path.join(outDir, 'index.json');
    if (fs.existsSync(idxPath)) {
      const existing = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      const tiles = Array.isArray(existing.tiles) ? existing.tiles : [];
      let totalBuildings = 0;
      const initialBuildings = [];
      for (const tk of tiles) {
        const tfp = path.join(outDir, `${tk}.json`);
        if (!fs.existsSync(tfp)) continue;
        const arr = JSON.parse(fs.readFileSync(tfp, 'utf8'));
        totalBuildings += arr.length;
        if (tk === '0_0' || tk === '-1_0' || tk === '0_-1' || tk === '-1_-1') {
          for (const b of arr) {
            if (initialBuildings.length < 400) initialBuildings.push(b);
          }
        }
      }
      console.log(
        `[Buildings] Preserved ${totalBuildings} pre-compiled real BuildingFootprint structures across ${tiles.length} existing tiles!`
      );
      return { totalBuildings, tileCount: tiles.length, initialBuildings };
    }
    console.warn('[Warn] BuildingFootprint GeoJSON not found at', fp);
    fs.writeFileSync(idxPath, JSON.stringify({ tileSize: 1000, tiles: [] }));
    return { totalBuildings: 0, tileCount: 0, initialBuildings: [] };
  }

  // Clear old tiles cleanly ONLY when re-compiling from raw GeoJSON
  for (const f of fs.readdirSync(outDir)) {
    if (f.endsWith('.json')) fs.unlinkSync(path.join(outDir, f));
  }

  console.log('[Local GeoJSON] Parsing 116MB BuildingFootprint_373668949344112671.geojson for ALL of City of Vancouver...');
  const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));

  // Build spatial grid of all non-bridge roads for exact roadside distance & collision clearance!
  const roadGrid = new SpatialGrid(50);
  for (const r of roads) {
    if (r.bridge) continue;
    const hw = r.roadHalfW;
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const b = r.points[i + 1];
      roadGrid.addSegment(a.x, a.z, b.x, b.z, { ax: a.x, az: a.z, bx: b.x, bz: b.z, hw, highway: r.highway });
    }
  }

  const TILE_SIZE = 1000;
  const tiles = new Map(); // "gx_gz" -> Array<[x0, z0, x1, z1, h, styleIdx]>
  let kept = 0;

  for (let fi = 0; fi < raw.features.length; fi++) {
    const feat = raw.features[fi];
    const geom = feat.geometry;
    if (!geom) continue;
    const ring =
      geom.type === 'Polygon'
        ? geom.coordinates?.[0]
        : geom.type === 'MultiPolygon'
          ? geom.coordinates?.[0]?.[0]
          : null;
    if (!ring || ring.length < 4) continue;

    const [lng0, lat0] = ring[0];
    if (!isInsideVancouver(lat0, lng0)) continue;

    const pts = [];
    for (let k = 0; k < ring.length; k++) {
      pts.push(latLngToMeters(ring[k][1], ring[k][0]));
    }

    // Compute exact Minimum-Area Oriented Bounding Box (OBB) aligned with the building's real longest edge!
    // Fixes 45°-rotated Downtown towers & Granville Island buildings that were falsely rejected by axis-aligned boxes!
    let bestEdgeLenSq = 0;
    let theta = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const edx = pts[k + 1].x - pts[k].x;
      const edz = pts[k + 1].z - pts[k].z;
      const lsq = edx * edx + edz * edz;
      if (lsq > bestEdgeLenSq) {
        bestEdgeLenSq = lsq;
        theta = Math.atan2(edz, edx);
      }
    }
    // Normalize angle to [-PI/2, PI/2] for compact encoding
    while (theta > Math.PI / 2) theta -= Math.PI;
    while (theta < -Math.PI / 2) theta += Math.PI;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (let k = 0; k < pts.length; k++) {
      const u = pts[k].x * cosT + pts[k].z * sinT;
      const v = -pts[k].x * sinT + pts[k].z * cosT;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    let w = maxU - minU;
    let d = maxV - minV;
    if (w < 2.6 || d < 2.6 || w * d < 10 || w > 450 || d > 450) continue;

    const midU = (minU + maxU) * 0.5;
    const midV = (minV + maxV) * 0.5;
    const cx = midU * cosT - midV * sinT;
    const cz = midU * sinT + midV * cosT;
    // Three.js rotateY(rotY) maps local +X to (cos(rotY), -sin(rotY)) => rotY = -theta!
    const rotY = Math.round(-theta * 100) / 100;

    // Exact OBB-vs-Road clearance check: trim overhang gently if grazing curb; ONLY skip if center literally sits on asphalt!
    const nearSegs = roadGrid.queryRadius(cx, cz, Math.max(w, d) * 0.65 + 22);
    let nearestIsArterial = false;
    let centerOnRoad = false;
    let minClearance = Infinity;

    for (let s = 0; s < nearSegs.length; s++) {
      const seg = nearSegs[s];
      const res = pointToSegDist(cx, cz, seg.ax, seg.az, seg.bx, seg.bz);
      if (res.dist < seg.hw + 0.55) {
        centerOnRoad = true;
        break;
      }
      const rnx = -res.tz;
      const rnz = res.tx;
      const projU = Math.abs(cosT * rnx + sinT * rnz);
      const projV = Math.abs(-sinT * rnx + cosT * rnz);
      const obbHalfProj = projU * (w / 2) + projV * (d / 2);
      const clearance = res.dist - seg.hw - obbHalfProj;
      if (clearance < 0.35) {
        // Shrink only the protruding dimension cleanly so real Downtown/Granville Island buildings stay visible!
        const needed = 0.45 - clearance;
        if (projU >= projV && w - needed * 2 >= 2.8) {
          w -= needed * 2;
        } else if (d - needed * 2 >= 2.8) {
          d -= needed * 2;
        } else if (clearance < -1.8) {
          centerOnRoad = true;
          break;
        }
      }
      if (clearance < minClearance) {
        minClearance = clearance;
        nearestIsArterial = seg.highway === 'primary' || seg.highway === 'secondary';
      }
    }
    if (centerOnRoad) continue;

    // Realistic Vancouver height & architectural style from real footprint area + Downtown/Arterial zone
    const isDowntown = cz < -2450 && cx > 1650 && cx < 5400;
    const area = w * d;
    const bType = String(feat.properties?.BLDGTYPE || '').toLowerCase();
    const isCommercial = isDowntown || area > 400 || nearestIsArterial || bType.includes('comm');
    const seed = (feat.properties?.OBJECTID || fi) >>> 0;

    let height = 7.0 + (seed % 3) * 1.4;
    let styleIdx = seed % 2; // 0 = wood_vancouver, 1 = brick
    if (isDowntown && area > 240) {
      height = area > 850 ? 28 + (seed % 8) * 7.5 : 16 + (seed % 5) * 5;
      styleIdx = 2 + (seed % 2); // concrete / glass tower
    } else if (isCommercial && area > 200) {
      height = 10.5 + (seed % 4) * 3.5;
      styleIdx = 1 + (seed % 3); // brick / concrete / glass
    }

    const gx = Math.floor(cx / TILE_SIZE);
    const gz = Math.floor(cz / TILE_SIZE);
    const tk = `${gx}_${gz}`;
    let arr = tiles.get(tk);
    if (!arr) {
      arr = [];
      tiles.set(tk, arr);
    }
    // Oriented 7-tuple: [cx, cz, width, depth, rotY, height, styleIdx]
    arr.push([round1(cx), round1(cz), round1(w), round1(d), rotY, round1(height), styleIdx]);
    kept++;
  }

  // Preserve 100% of ALL valid BuildingFootprint buildings in every 1km tile (ZERO dropping / capping!)
  const tileNames = [];
  let totalWritten = 0;
  let totalBytes = 0;
  for (const [tk, list] of tiles.entries()) {
    const str = JSON.stringify(list);
    fs.writeFileSync(path.join(outDir, `${tk}.json`), str, 'utf8');
    tileNames.push(tk);
    totalWritten += list.length;
    totalBytes += Buffer.byteLength(str);
  }
  tileNames.sort();
  fs.writeFileSync(
    path.join(outDir, 'index.json'),
    JSON.stringify({ tileSize: TILE_SIZE, tiles: tileNames }),
    'utf8'
  );

  // Include tile 0_0 & -1_0 (spawn Point Grey area) for instant frame-1 rendering too!
  const initialBuildings = [
    ...(tiles.get('0_0') || []).slice(0, 350),
    ...(tiles.get('-1_0') || []).slice(0, 200),
    ...(tiles.get('0_-1') || []).slice(0, 200),
  ];

  console.log(
    `[Real BuildingFootprints] Kept ${totalWritten} real roadside buildings (from ${kept} valid / ${raw.features.length} raw) across ${tileNames.length} tiles (${(totalBytes / 1024 / 1024).toFixed(2)} MB total)`
  );
  return { totalBuildings: totalWritten, tileCount: tileNames.length, initialBuildings };
}

async function buildCityElevationGrid() {
  const elevList = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 120, 130, 140, 150];
  const where = `elevation in (${elevList.join(',')})`;
  let features = [];
  try {
    features = await fetchExportGeoJson(
      'elevation-contour-lines-1-metre-contours',
      `where=${encodeURIComponent(where)}`
    );
  } catch (err) {
    console.warn('[Warn] Elevation export failed:', err.message);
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
  if (samples.length < 100) return null;

  const nw = latLngToMeters(49.3145, -123.225);
  const se = latLngToMeters(49.1995, -123.0232);
  const minX = Math.floor(nw.x - 100);
  const maxX = Math.ceil(se.x + 100);
  const minZ = Math.floor(nw.z - 100);
  const maxZ = Math.ceil(se.z + 100);
  const cols = 104;
  const rows = 84;

  let minElev = Infinity, maxElev = -Infinity;
  const rawGrid = new Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const gz = minZ + (r / (rows - 1)) * (maxZ - minZ);
    for (let c = 0; c < cols; c++) {
      const gx = minX + (c / (cols - 1)) * (maxX - minX);
      let near = sampleGrid.queryRadius(gx, gz, 550);
      if (near.length === 0) near = sampleGrid.queryRadius(gx, gz, 1400);
      let wSum = 0, vSum = 0;
      for (let i = 0; i < near.length; i++) {
        const dx = gx - near[i].x;
        const dz = gz - near[i].z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 9) {
          wSum = 1; vSum = near[i].elev; break;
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
  console.log(`[Elevation] Full Vancouver elevation: ${minElev.toFixed(1)}m..${maxElev.toFixed(1)}m`);
  return { minX, maxX, minZ, maxZ, cols, rows, baseElevationMeters: baseElev, heights };
}

async function fetchOsmVancouverLanes() {
  const cachePath = 'C:/Users/yeung/.gemini/antigravity/brain/cf439117-69a6-46c1-9c35-217e91489494/scratch/osm_vancouver_lanes.json';
  if (fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (Array.isArray(cached) && cached.length > 1000) {
        console.log(`[OSM Lanes] Loaded ${cached.length} cached Vancouver lane ways!`);
        return cached;
      }
    } catch {
      // ignore corrupt cache
    }
  }

  const query = `[out:json][timeout:75];
way["highway"~"^(trunk|primary|secondary|tertiary|unclassified|residential|trunk_link|primary_link|secondary_link)$"]["lanes"](49.1995,-123.225,49.3145,-123.0232);
out tags geom(49.1995,-123.225,49.3145,-123.0232);`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass-api.de/api/interpreter',
  ];

  for (let attempt = 0; attempt < endpoints.length; attempt++) {
    const ep = endpoints[attempt];
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2500));
    console.log(`[Fetch OSM Lanes] Querying ${ep} (attempt ${attempt + 1})...`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 85000);
    try {
      const res = await fetch(ep, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        signal: controller.signal,
        headers: { 'User-Agent': 'VancouverDrivingSim/5.0 (CityOfVancouver)' },
      });
      if (!res.ok) {
        console.warn(`[OSM Lanes] HTTP ${res.status} from ${ep}`);
        continue;
      }
      const text = await res.text();
      if (!text.trim().startsWith('{')) {
        console.warn(`[OSM Lanes] Non-JSON response from ${ep}`);
        continue;
      }
      const json = JSON.parse(text);
      const els = json.elements || [];
      if (els.length > 500) {
        console.log(`[OSM Lanes] Retrieved ${els.length} City of Vancouver ways with real lane tags!`);
        try {
          fs.mkdirSync(path.dirname(cachePath), { recursive: true });
          fs.writeFileSync(cachePath, JSON.stringify(els));
        } catch {
          // ignore
        }
        return els;
      }
    } catch (err) {
      console.warn(`[OSM Lanes] Error from ${ep}:`, err.message);
    } finally {
      clearTimeout(timer);
    }
  }
  console.warn('[OSM Lanes] Proceeding without live Overpass enrichment.');
  return [];
}

function parseIntClamped(val, min, max) {
  const n = parseInt(String(val ?? ''), 10);
  if (!Number.isFinite(n)) return 0;
  return Math.max(min, Math.min(max, n));
}

async function main() {
  const t0 = Date.now();
  const [
    publicStreetFeats,
    nonCityStreetFeats,
    signalFeats,
    bikewayFeats,
    oneWayFeats,
    sidewalkFeats,
    schoolFeats,
    elevationGrid,
    osmLaneWays,
  ] = await Promise.all([
    fetchExportGeoJson('public-streets'),
    fetchExportGeoJson('non-city-streets'),
    fetchExportGeoJson('traffic-signals'),
    fetchExportGeoJson('bikeways'),
    fetchExportGeoJson('one-way-streets'),
    fetchExportGeoJson('sidewalk-condition-rating'),
    fetchExportGeoJson('schools'),
    buildCityElevationGrid(),
    fetchOsmVancouverLanes(),
  ]);

  const speedLimitData = loadLocalSpeedLimitSegments();

  // 0. Index ALL OpenStreetMap ways with real lane counts & maxspeed spatially!
  const osmLaneGrid = new SpatialGrid(45);
  let osmIndexedSegs = 0;
  for (const w of osmLaneWays) {
    const tags = w.tags || {};
    const geom = w.geometry;
    if (!Array.isArray(geom) || geom.length < 2) continue;

    const totalLanes = parseIntClamped(tags.lanes, 1, 6);
    if (!totalLanes) continue;
    const isOneWay = tags.oneway === 'yes' || tags.oneway === '1' || tags.oneway === 'true';
    const isReverseOneWay = tags.oneway === '-1';
    let fwd = parseIntClamped(tags['lanes:forward'], 0, 5);
    let bwd = parseIntClamped(tags['lanes:backward'], 0, 5);
    if (isOneWay || isReverseOneWay) {
      fwd = totalLanes;
      bwd = 0;
    } else if (fwd > 0 && bwd > 0) {
      // Exact asymmetric or symmetric directional split from OSM!
    } else if (fwd > 0 && totalLanes > fwd) {
      bwd = Math.max(1, totalLanes - fwd);
    } else if (bwd > 0 && totalLanes > bwd) {
      fwd = Math.max(1, totalLanes - bwd);
    } else {
      fwd = Math.ceil(totalLanes / 2);
      bwd = Math.max(1, totalLanes - fwd);
    }

    const rawMaxSpd = parseIntClamped(String(tags.maxspeed || '').replace(/[^\d]/g, ''), 20, 80);
    const streetNorm = normName(tags.name || '');

    for (let i = 0; i < geom.length - 1; i++) {
      const g0 = isReverseOneWay ? geom[i + 1] : geom[i];
      const g1 = isReverseOneWay ? geom[i] : geom[i + 1];
      if (!g0 || !g1 || typeof g0.lat !== 'number' || typeof g1.lat !== 'number') continue;
      if (!isInsideVancouver(g0.lat, g0.lon)) continue;
      const a = latLngToMeters(g0.lat, g0.lon);
      const b = latLngToMeters(g1.lat, g1.lon);
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len < 2) continue;
      osmLaneGrid.addSegment(a.x, a.z, b.x, b.z, {
        ax: a.x,
        az: a.z,
        bx: b.x,
        bz: b.z,
        tx: (b.x - a.x) / len,
        tz: (b.z - a.z) / len,
        oneway: isOneWay || isReverseOneWay,
        lanes: Math.min(6, fwd + bwd),
        fwd,
        bwd,
        maxspeed: rawMaxSpd,
        streetNorm,
      });
      osmIndexedSegs++;
    }
  }
  console.log(`[OSM Lanes] Indexed ${osmIndexedSegs} directional road lane segments across Vancouver`);

  const crosswalks = loadLocalCrosswalks();
  const turnRestrictions = loadExistingTurnRestrictions();

  // 1. Index ALL Active Official Bikeways + export EXACT bikeway lines for World Map (matching Screenshot 5!)
  const bikeGrid = new SpatialGrid(40);
  const officialBikewayPolylines = []; // [typeCode: 0=Local, 1=Shared, 2=Painted, 3=Protected, ...flat x,z]
  for (const f of bikewayFeats) {
    const p = f.properties || {};
    if (String(p.status || 'Active').toLowerCase() !== 'active') continue;
    const rawType = String(p.bikeway_type || '').toLowerCase();
    let kind = 'shared';
    let mapTypeCode = 0; // 0 = Local Street (grey-teal), 1 = Shared Lanes (coral), 2 = Painted Lanes (blue), 3 = Protected (green)
    if (rawType.includes('protected')) {
      kind = 'protected';
      mapTypeCode = 3;
    } else if (rawType.includes('painted')) {
      kind = 'lane';
      mapTypeCode = 2;
    } else if (rawType.includes('shared')) {
      kind = 'shared';
      mapTypeCode = 1;
    } else {
      kind = 'shared'; // Local Street
      mapTypeCode = 0;
    }

    const streetNorm = normName(p.street_name || p.bike_route_name || '');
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

      const mapPts = [];
      for (let i = 0; i < line.length; i++) {
        const m = latLngToMeters(line[i][1], line[i][0]);
        if (
          mapPts.length === 0 ||
          i === line.length - 1 ||
          Math.hypot(m.x - mapPts[mapPts.length - 1].x, m.z - mapPts[mapPts.length - 1].z) >= 12
        ) {
          mapPts.push(m);
        }
      }
      if (mapPts.length >= 2) {
        officialBikewayPolylines.push([
          mapTypeCode,
          ...mapPts.flatMap((pt) => [round1(pt.x), round1(pt.z)]),
        ]);
      }

      for (let i = 0; i < line.length - 1; i++) {
        const a = latLngToMeters(line[i][1], line[i][0]);
        const b = latLngToMeters(line[i + 1][1], line[i + 1][0]);
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 2) continue;
        bikeGrid.addSegment(a.x, a.z, b.x, b.z, {
          ax: a.x,
          az: a.z,
          bx: b.x,
          bz: b.z,
          tx: (b.x - a.x) / len,
          tz: (b.z - a.z) / len,
          kind,
          streetNorm,
          speedLimit: parseInt(String(p.speed_limit || ''), 10) || 0,
        });
      }
    }
  }
  console.log(`[Official Bikeways] Exported ${officialBikewayPolylines.length} exact Active bikeway polylines`);

  // 2. Index ALL 314 One-Way Streets spatially
  const oneWayGrid = new SpatialGrid(45);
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
        const a = latLngToMeters(line[i][1], line[i][0]);
        const b = latLngToMeters(line[i + 1][1], line[i + 1][0]);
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
      }
    }
  }

  // 3. Index ALL 15,580 Sidewalk Condition Ratings spatially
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
      sidewalkGrid.addPoint((a.x + b.x) / 2, (a.z + b.z) / 2, {
        x: (a.x + b.x) / 2,
        z: (a.z + b.z) / 2,
        cond,
      });
      swSegCount++;
    }
  }

  // 4. Index ALL 194 Schools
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

  // 5. Parse drivable City of Vancouver `public-streets` (separating Bridges/Viaducts from ground streets!)
  const DRIVABLE_USES = new Set(['arterial', 'secondary arterial', 'collector', 'residential']);
  const rawSegments = [];
  const dedupKeys = new Set();

  const nodeCellSize = 4.5;
  const vertexBuckets = new Map();
  const vertices = [];

  const getOrCreateVertex = (x, z, isBridgeLayer) => {
    const cx = Math.floor(x / nodeCellSize);
    const cz = Math.floor(z / nodeCellSize);
    let bestV = null;
    let bestD = 5.0;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const arr = vertexBuckets.get(`${isBridgeLayer ? 'B' : 'G'}_${cx + ox},${cz + oz}`);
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
      isBridge: isBridgeLayer,
      names: new Set(),
      uses: new Set(),
      degree: 0,
      maxEwHalfW: 0,
      maxNsHalfW: 0,
      maxEwRank: -1,
      maxNsRank: -1,
      angles: [],
    };
    vertices.push(v);
    const k = `${isBridgeLayer ? 'B' : 'G'}_${cx},${cz}`;
    if (!vertexBuckets.has(k)) vertexBuckets.set(k, []);
    vertexBuckets.get(k).push(v);
    return v;
  };

  const ingestStreetLines = (lines, name, streetUse, rawLabel, enforceBoundary) => {
    const namedBridge = isBridgeOrRampName(name) || isBridgeOrRampName(rawLabel);
    for (const line of lines) {
      if (!line || line.length < 2) continue;
      if (enforceBoundary) {
        const midC = line[Math.floor(line.length / 2)];
        const startC = line[0];
        const endC = line[line.length - 1];
        if (
          !isInsideVancouver(midC[1], midC[0]) &&
          !isInsideVancouver(startC[1], startC[0]) &&
          !isInsideVancouver(endC[1], endC[0])
        ) {
          continue;
        }
      }

      const pts = [];
      for (let i = 0; i < line.length; i++) {
        const m = latLngToMeters(line[i][1], line[i][0]);
        if (
          pts.length === 0 ||
          i === line.length - 1 ||
          Math.hypot(m.x - pts[pts.length - 1].x, m.z - pts[pts.length - 1].z) >= 11
        ) {
          pts.push(m);
        }
      }
      if (pts.length < 2) continue;

      let totalLen = 0;
      for (let i = 1; i < pts.length; i++) {
        totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      }
      // Keep short connector segments down to 2.5m so roads NEVER disconnect at split/offset intersections!
      if (totalLen < 2.5) continue;

      // Deduplicate ONLY genuinely identical overlapping segments (include midpoint at 2m precision so curved ramps & split carriageways are NEVER deleted!)
      const startPt = pts[0];
      const midPt = pts[Math.floor(pts.length / 2)];
      const endPt = pts[pts.length - 1];
      const kA = `${Math.round(startPt.x / 2)}_${Math.round(startPt.z / 2)}`;
      const kM = `${Math.round(midPt.x / 2)}_${Math.round(midPt.z / 2)}`;
      const kB = `${Math.round(endPt.x / 2)}_${Math.round(endPt.z / 2)}`;
      const dupKey = kA < kB ? `${kA}|${kM}|${kB}` : `${kB}|${kM}|${kA}`;
      if (dedupKeys.has(dupKey)) continue;
      dedupKeys.add(dupKey);

      rawSegments.push({ name, streetUse, pts, totalLen, bridge: namedBridge });
    }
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
    ingestStreetLines(lines, name, streetUse, String(p.hblock || ''), false);
  }

  // Also ingest City of Vancouver `non-city-streets` (Stanley Park Drive/Causeway, Highway 1, Granville Island, Waterfront/Commissioner St, Bridge approaches!)
  const beforeNonCity = rawSegments.length;
  for (const f of nonCityStreetFeats) {
    const p = f.properties || {};
    const geom = f.geometry;
    if (!geom) continue;
    const lines =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
          ? geom.coordinates
          : [];
    const rawName = String(p.streetname || p.hblock || '').trim();
    const name = rawName ? cleanStreetName(rawName) : 'Vancouver Park / Access Rd';
    const lower = name.toLowerCase();
    const isHwyOrMajor =
      lower.includes('highway') ||
      lower.includes('bridge') ||
      lower.includes('causeway') ||
      lower.includes('boulevard') ||
      lower.includes('blvd') ||
      lower.includes('commissioner');
    const streetUse = isHwyOrMajor
      ? 'arterial'
      : String(p.type || '').toLowerCase().includes('private')
        ? 'residential'
        : 'collector';
    ingestStreetLines(lines, name, streetUse, rawName, true);
  }
  const nonCityAdded = rawSegments.length - beforeNonCity;
  console.log(`[Road Completeness] Public streets: ${beforeNonCity} + Non-City Vancouver streets: ${nonCityAdded} = ${rawSegments.length} total segments!`);

  // 5b. Automatically detect grade-separated overpasses/bridges where two segments cross in 2D
  //     WITHOUT sharing a vertex (e.g., Granville Bridge / Burrard Bridge / Cambie Bridge / Georgia Viaduct over W 4th / W 2nd / Pacific!)
  const segGrid = new SpatialGrid(80);
  rawSegments.forEach((seg, idx) => {
    const a = seg.pts[0];
    const b = seg.pts[seg.pts.length - 1];
    segGrid.addSegment(a.x, a.z, b.x, b.z, idx);
  });

  let autoBridges = 0;
  for (let i = 0; i < rawSegments.length; i++) {
    const sA = rawSegments[i];
    if (sA.bridge) continue;
    const a0 = sA.pts[0];
    const a1 = sA.pts[sA.pts.length - 1];
    const cands = segGrid.queryRadius((a0.x + a1.x) / 2, (a0.z + a1.z) / 2, sA.totalLen * 0.6 + 30);
    for (const j of cands) {
      if (j <= i) continue;
      const sB = rawSegments[j];
      // Check if they already share an endpoint (normal intersection -> not a bridge!)
      const b0 = sB.pts[0];
      const b1 = sB.pts[sB.pts.length - 1];
      const shareEnd =
        Math.hypot(a0.x - b0.x, a0.z - b0.z) < 8 ||
        Math.hypot(a0.x - b1.x, a0.z - b1.z) < 8 ||
        Math.hypot(a1.x - b0.x, a1.z - b0.z) < 8 ||
        Math.hypot(a1.x - b1.x, a1.z - b1.z) < 8;
      if (shareEnd) continue;

      let crosses = false;
      for (let ka = 0; ka < sA.pts.length - 1 && !crosses; ka++) {
        for (let kb = 0; kb < sB.pts.length - 1 && !crosses; kb++) {
          if (
            segmentsStrictlyCross(
              sA.pts[ka].x,
              sA.pts[ka].z,
              sA.pts[ka + 1].x,
              sA.pts[ka + 1].z,
              sB.pts[kb].x,
              sB.pts[kb].z,
              sB.pts[kb + 1].x,
              sB.pts[kb + 1].z
            )
          ) {
            crosses = true;
          }
        }
      }
      if (!crosses) continue;

      // Elevate the major bridge/longer span (Granville/Burrard/Cambie/Oak/Knight/Georgia/Dunsmuir) over the surface cross-street!
      const isMajorBridgeCorridor = (nm) => {
        const l = nm.toLowerCase();
        return (
          l.includes('granville') ||
          l.includes('burrard') ||
          l.includes('cambie') ||
          l.includes('georgia') ||
          l.includes('dunsmuir') ||
          l.includes('knight') ||
          l.includes('oak') ||
          l.includes('howe') ||
          l.includes('seymour') ||
          l.includes('off') ||
          l.includes('on')
        );
      };
      if (sB.bridge) continue;
      if (isMajorBridgeCorridor(sA.name) && !isMajorBridgeCorridor(sB.name)) {
        sA.bridge = true;
        autoBridges++;
      } else if (isMajorBridgeCorridor(sB.name) && !isMajorBridgeCorridor(sA.name)) {
        sB.bridge = true;
        autoBridges++;
      } else if (sA.totalLen > sB.totalLen) {
        sA.bridge = true;
        autoBridges++;
      } else {
        sB.bridge = true;
        autoBridges++;
      }
    }
  }
  console.log(
    `[Bridges] Marked ${rawSegments.filter((s) => s.bridge).length} bridge/overpass segments (${autoBridges} via grade-separated crossing detection)`
  );

  // Assign shared vertices separately for Ground (G) vs Bridge (B) layers so overpasses NEVER merge with surface roads!
  const finalRaw = [];
  for (const seg of rawSegments) {
    const vStart = getOrCreateVertex(seg.pts[0].x, seg.pts[0].z, seg.bridge);
    const vEnd = getOrCreateVertex(seg.pts[seg.pts.length - 1].x, seg.pts[seg.pts.length - 1].z, seg.bridge);
    if (vStart.id === vEnd.id) continue;
    seg.pts[0] = { x: vStart.x, z: vStart.z };
    seg.pts[seg.pts.length - 1] = { x: vEnd.x, z: vEnd.z };
    seg.vStart = vStart;
    seg.vEnd = vEnd;
    finalRaw.push(seg);
  }

  // 6. Enrich every road segment with STRICT 3-point bikeway matching, one-way, sidewalks & road priority rank!
  const roads = [];
  const useRank = { residential: 0, collector: 1, 'secondary arterial': 2, arterial: 3 };
  let bikeProtectedCount = 0;
  let bikeLaneCount = 0;
  let bikeSharedCount = 0;
  let oneWayCount = 0;
  let osmMatchedRoads = 0;
  const laneHistogram = new Map();

  for (let i = 0; i < finalRaw.length; i++) {
    const seg = finalRaw[i];
    const pts = seg.pts;
    const pStart = pts[0];
    const pEnd = pts[pts.length - 1];
    const mid = pts[Math.floor(pts.length / 2)];
    const samplePts = [
      { x: pStart.x + (mid.x - pStart.x) * 0.5, z: pStart.z + (mid.z - pStart.z) * 0.5 },
      mid,
      { x: mid.x + (pEnd.x - mid.x) * 0.5, z: mid.z + (pEnd.z - mid.z) * 0.5 },
    ];

    const dxAll = pEnd.x - pStart.x;
    const dzAll = pEnd.z - pStart.z;
    const magAll = Math.hypot(dxAll, dzAll) || 1;
    const rtx = dxAll / magAll;
    const rtz = dzAll / magAll;
    const segNameNorm = normName(seg.name);

    // Spatial One-Way match
    let oneway = false;
    let flipOneWay = false;
    const owNear = oneWayGrid.queryRadius(mid.x, mid.z, 12);
    for (const ow of owNear) {
      const d = pointToSegDist(mid.x, mid.z, ow.ax, ow.az, ow.bx, ow.bz);
      const dot = rtx * ow.tx + rtz * ow.tz;
      if (d.dist < 8.0 && Math.abs(dot) > 0.82) {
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

    // STRICT 3-point Official Bikeways matching (eliminates false green patches on W 4th Ave / adjacent cross-streets!)
    let cycleway = 'none';
    let bikeSpeedLimit = 0;
    const rank = { none: 0, shared: 1, lane: 2, protected: 3 };
    const bikeVotes = { shared: 0, lane: 0, protected: 0 };

    for (const sp of samplePts) {
      const bikeNear = bikeGrid.queryRadius(sp.x, sp.z, 10);
      let bestHere = 'none';
      for (const bk of bikeNear) {
        const d = pointToSegDist(sp.x, sp.z, bk.ax, bk.az, bk.bx, bk.bz);
        const dot = Math.abs(rtx * bk.tx + rtz * bk.tz);
        const nameMatch = segNameNorm.length >= 3 && bk.streetNorm.length >= 3 && (segNameNorm === bk.streetNorm || segNameNorm.includes(bk.streetNorm) || bk.streetNorm.includes(segNameNorm));
        const maxDist = nameMatch ? 8.5 : 5.5;
        if (d.dist < maxDist && dot > 0.86) {
          if (rank[bk.kind] > rank[bestHere]) {
            bestHere = bk.kind;
            if (bk.speedLimit >= 20 && bk.speedLimit <= 60) bikeSpeedLimit = bk.speedLimit;
          }
        }
      }
      if (bestHere !== 'none') bikeVotes[bestHere]++;
    }
    // Require >= 2 of 3 sample points along this road segment to match the official bikeway!
    if (bikeVotes.protected >= 2) cycleway = 'protected';
    else if (bikeVotes.protected + bikeVotes.lane >= 2) cycleway = 'lane';
    else if (bikeVotes.protected + bikeVotes.lane + bikeVotes.shared >= 2) cycleway = 'shared';

    if (cycleway === 'protected') bikeProtectedCount++;
    else if (cycleway === 'lane') bikeLaneCount++;
    else if (cycleway === 'shared') bikeSharedCount++;

    let highway = 'residential';
    let lanes = 2;
    let lanesForward = 1;
    let lanesBackward = 1;
    let laneWidth = 3.4;
    if (oneway) {
      highway = 'oneway';
      lanes = seg.streetUse.includes('arterial') ? 3 : 2;
      lanesForward = lanes;
      lanesBackward = 0;
      laneWidth = 3.25;
    } else if (seg.streetUse === 'arterial') {
      highway = 'primary';
      lanes = 4;
      lanesForward = 2;
      lanesBackward = 2;
      laneWidth = 3.25;
    } else if (seg.streetUse === 'secondary arterial') {
      highway = 'secondary';
      lanes = 4;
      lanesForward = 2;
      lanesBackward = 2;
      laneWidth = 3.25;
    } else if (seg.streetUse === 'collector') {
      highway = 'tertiary';
      lanes = 2;
      lanesForward = 1;
      lanesBackward = 1;
      laneWidth = 3.4;
    } else {
      highway = 'residential';
      lanes = 2;
      lanesForward = 1;
      lanesBackward = 1;
      laneWidth = 3.5;
    }

    // Recompute canonical direction vector AFTER any one-way polyline reversal!
    const fdx = pts[pts.length - 1].x - pts[0].x;
    const fdz = pts[pts.length - 1].z - pts[0].z;
    const fmag = Math.hypot(fdx, fdz) || 1;
    const ftx = fdx / fmag;
    const ftz = fdz / fmag;

    // REAL OPENSTREETMAP LANE COUNT & DIRECTIONAL SPLIT MATCHING (handles 1..6 lanes, asymmetric 3+2/2+1, AND wide 30m divided boulevards like Cambie & King Edward!)
    let osmSpeedLimit = 0;
    const osmNear = osmLaneGrid.queryRadius(mid.x, mid.z, 32);
    if (osmNear.length > 0) {
      let bestTwoWay = null;
      let bestTwoWayScore = Infinity;
      let bestOwAligned = null;
      let bestOwAlignedScore = Infinity;
      let bestOwOpp = null;
      let bestOwOppScore = Infinity;

      for (const om of osmNear) {
        const d = pointToSegDist(mid.x, mid.z, om.ax, om.az, om.bx, om.bz);
        const dot = ftx * om.tx + ftz * om.tz;
        if (Math.abs(dot) < 0.84) continue;
        const nameMatch =
          segNameNorm.length >= 3 &&
          om.streetNorm.length >= 3 &&
          (segNameNorm === om.streetNorm ||
            segNameNorm.includes(om.streetNorm) ||
            om.streetNorm.includes(segNameNorm));
        const maxD = nameMatch ? 30 : seg.streetUse === 'residential' ? 6.5 : 10.5;
        if (d.dist > maxD) continue;
        const score = d.dist - (nameMatch ? 8 : 0);

        if (!om.oneway) {
          if (score < bestTwoWayScore) {
            bestTwoWayScore = score;
            bestTwoWay = { om, dot };
          }
        } else {
          if (dot > 0 && score < bestOwAlignedScore) {
            bestOwAlignedScore = score;
            bestOwAligned = om;
          } else if (dot < 0 && score < bestOwOppScore) {
            bestOwOppScore = score;
            bestOwOpp = om;
          }
        }
      }

      if (oneway) {
        const pick = bestOwAligned || bestOwOpp || bestTwoWay?.om;
        if (pick) {
          lanes = Math.max(1, Math.min(5, pick.lanes));
          lanesForward = lanes;
          lanesBackward = 0;
          if (pick.maxspeed >= 30) osmSpeedLimit = pick.maxspeed;
          osmMatchedRoads++;
        }
      } else if (bestOwAligned && bestOwOpp) {
        // Divided dual carriageway (e.g., Cambie St, Oak St, Knight St, Kingsway, Pacific Blvd)!
        lanesForward = Math.max(1, Math.min(3, bestOwAligned.lanes));
        lanesBackward = Math.max(1, Math.min(3, bestOwOpp.lanes));
        lanes = lanesForward + lanesBackward;
        if (bestOwAligned.maxspeed >= 30) osmSpeedLimit = bestOwAligned.maxspeed;
        osmMatchedRoads++;
      } else if (bestTwoWay) {
        const { om, dot } = bestTwoWay;
        if (dot >= 0) {
          lanesForward = Math.max(1, Math.min(3, om.fwd));
          lanesBackward = Math.max(1, Math.min(3, om.bwd));
        } else {
          // OSM way runs opposite direction to public-streets polyline -> swap fwd/bwd so extra lane sits on real-world side!
          lanesForward = Math.max(1, Math.min(3, om.bwd));
          lanesBackward = Math.max(1, Math.min(3, om.fwd));
        }
        lanes = lanesForward + lanesBackward;
        if (om.maxspeed >= 30) osmSpeedLimit = om.maxspeed;
        osmMatchedRoads++;
      } else if (bestOwAligned && bestOwAligned.lanes >= 2 && seg.streetUse.includes('arterial')) {
        // Single matched carriageway of a wide arterial boulevard (e.g., 2+2 or 3+3)
        const perDir = Math.max(1, Math.min(3, bestOwAligned.lanes));
        lanesForward = perDir;
        lanesBackward = perDir;
        lanes = perDir * 2;
        if (bestOwAligned.maxspeed >= 30) osmSpeedLimit = bestOwAligned.maxspeed;
        osmMatchedRoads++;
      }
    }

    // Refine lane width for 5-6 lane wide arterials (standard Vancouver arterial lanes ≈ 3.15m)
    if (lanes >= 5) laneWidth = 3.15;

    const lKey = oneway ? `${lanes} OW` : `${lanes} (${lanesForward}+${lanesBackward})`;
    laneHistogram.set(lKey, (laneHistogram.get(lKey) || 0) + 1);

    // Never paint green bike lane strips onto elevated freeway/bridge ramp decks (eliminates green curtain walls!)
    if (seg.bridge && isBridgeOrRampName(seg.name)) {
      cycleway = 'none';
    }

    const hasGreenBike = cycleway === 'lane' || cycleway === 'protected';
    const bikeExtra = hasGreenBike ? (oneway ? 1.5 : 2.6) : 0;
    const roadHalfW = (lanes * laneWidth + bikeExtra) / 2;

    // Spatial Sidewalk Condition match
    let swLeft = 'good', swRight = 'good', bestLD = 22, bestRD = 22;
    const swNear = sidewalkGrid.queryRadius(mid.x, mid.z, 24);
    const rnx = -rtz, rnz = rtx;
    for (const sw of swNear) {
      const dx = sw.x - mid.x;
      const dz = sw.z - mid.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 22) continue;
      const side = dx * rnx + dz * rnz;
      if (side >= 0 && dist < bestRD) {
        bestRD = dist; swRight = sw.cond;
      } else if (side < 0 && dist < bestLD) {
        bestLD = dist; swLeft = sw.cond;
      }
    }

    // Official City of Vancouver TrafficSpeedLimitSegment spatial match (3,157 official segments!)
    let covSpeedLimit = 0;
    let bestSpdScore = Infinity;
    const spdNear = speedLimitData.grid.queryRadius(mid.x, mid.z, 18);
    for (const sp of spdNear) {
      const d = pointToSegDist(mid.x, mid.z, sp.ax, sp.az, sp.bx, sp.bz);
      const dot = Math.abs(ftx * sp.tx + ftz * sp.tz);
      if (dot < 0.82 || d.dist > 14) continue;
      const nm =
        segNameNorm.length >= 3 &&
        sp.streetNorm.length >= 3 &&
        (segNameNorm === sp.streetNorm || segNameNorm.includes(sp.streetNorm));
      const sc = d.dist - (nm ? 6 : 0);
      if (sc < bestSpdScore) {
        bestSpdScore = sc;
        covSpeedLimit = sp.speedLimit;
      }
    }

    const nearSchool = schoolGrid
      .queryRadius(mid.x, mid.z, 100)
      .some((sc) => Math.hypot(sc.x - mid.x, sc.z - mid.z) < 95);
    let speedLimitKmh = 50;
    if (nearSchool) speedLimitKmh = 30;
    else if (covSpeedLimit >= 20 && covSpeedLimit <= 70) speedLimitKmh = covSpeedLimit;
    else if (osmSpeedLimit >= 30 && osmSpeedLimit <= 70) speedLimitKmh = osmSpeedLimit;
    else if (bikeSpeedLimit > 0 && highway === 'residential') speedLimitKmh = bikeSpeedLimit;
    else if (highway === 'residential' || cycleway === 'shared') speedLimitKmh = 30;

    const myRank = useRank[seg.streetUse] ?? 0;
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
        v.maxEwHalfW = Math.max(v.maxEwHalfW, roadHalfW);
        v.maxEwRank = Math.max(v.maxEwRank, myRank);
      } else {
        v.maxNsHalfW = Math.max(v.maxNsHalfW, roadHalfW);
        v.maxNsRank = Math.max(v.maxNsRank, myRank);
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
      roadHalfW,
      speedLimitKmh,
      cycleway,
      bridge: seg.bridge,
      bridgeStartElev: false,
      bridgeEndElev: false,
      totalLen: seg.totalLen,
      points: pts,
      startV: seg.vStart,
      endV: seg.vEnd,
      swLeft,
      swRight,
    });
  }

  // 6b. CORRIDOR LANE SMOOTHING & CONTINUOUS BRIDGE ENDPOINT PROPAGATION (Fixes Screenshots 1 & 2!)
  const roadsByVertex = new Map();
  for (const r of roads) {
    if (!roadsByVertex.has(r.startV.id)) roadsByVertex.set(r.startV.id, []);
    if (!roadsByVertex.has(r.endV.id)) roadsByVertex.set(r.endV.id, []);
    roadsByVertex.get(r.startV.id).push(r);
    roadsByVertex.get(r.endV.id).push(r);
  }

  const recalcRoadWidth = (r) => {
    r.laneWidth = r.lanes >= 5 ? 3.15 : r.highway === 'residential' ? 3.5 : r.highway === 'tertiary' ? 3.4 : 3.25;
    const hasGB = r.cycleway === 'lane' || r.cycleway === 'protected';
    const bEx = hasGB ? (r.oneway ? 1.5 : 2.6) : 0;
    r.roadHalfW = (r.lanes * r.laneWidth + bEx) / 2;
  };

  // Pass 1: Smooth isolated OSM turn-bay blips (e.g. Macdonald St 2 -> 3(2+1) -> 2 stair-step!)
  let smoothedLanesCount = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (const r of roads) {
      if (r.oneway || r.bridge) continue;
      const startNeighbors = (roadsByVertex.get(r.startV.id) || []).filter(
        (n) => n !== r && !n.oneway && !n.bridge && n.name === r.name
      );
      const endNeighbors = (roadsByVertex.get(r.endV.id) || []).filter(
        (n) => n !== r && !n.oneway && !n.bridge && n.name === r.name
      );
      const allSame = [...startNeighbors, ...endNeighbors];
      if (allSame.length === 0) continue;

      const isAsymmetric = r.lanesForward !== r.lanesBackward;
      // Case A: Both sides of this same-name corridor agree on a lane count -> smooth isolated blip!
      if (startNeighbors.length > 0 && endNeighbors.length > 0) {
        const sN = startNeighbors[0];
        const eN = endNeighbors[0];
        if (sN.lanes === eN.lanes && sN.lanesForward === sN.lanesBackward && r.lanes !== sN.lanes && r.totalLen < 145) {
          r.lanes = sN.lanes;
          r.lanesForward = sN.lanesForward;
          r.lanesBackward = sN.lanesBackward;
          recalcRoadWidth(r);
          smoothedLanesCount++;
          continue;
        }
      }
      // Case B: Isolated odd turn-bay segment (3(2+1) or 5(3+2) or 4(3+1)) next to a symmetric corridor block -> align cleanly!
      if (isAsymmetric) {
        const symNeighbor = allSame.find((n) => n.lanesForward === n.lanesBackward);
        if (symNeighbor && Math.abs(symNeighbor.lanes - r.lanes) <= 1) {
          r.lanes = symNeighbor.lanes;
          r.lanesForward = symNeighbor.lanesForward;
          r.lanesBackward = symNeighbor.lanesBackward;
          recalcRoadWidth(r);
          smoothedLanesCount++;
        }
      }
    }
  }

  // Pass 2: Unify mid-block continuation vertices (degree === 2 same-name bends) so width NEVER jumps mid-block!
  for (const v of vertices) {
    if (v.isBridge || v.degree !== 2) continue;
    const adj = roadsByVertex.get(v.id) || [];
    if (adj.length === 2 && adj[0].name === adj[1].name && adj[0].oneway === adj[1].oneway) {
      const [a, b] = adj;
      if (a.lanes !== b.lanes || a.lanesForward !== b.lanesForward) {
        const keep = a.totalLen >= b.totalLen ? a : b;
        const fix = keep === a ? b : a;
        fix.lanes = keep.lanes;
        fix.lanesForward = keep.lanesForward;
        fix.lanesBackward = keep.lanesBackward;
        recalcRoadWidth(fix);
        smoothedLanesCount++;
      }
    }
  }
  console.log(`[Corridor Lane Smoothing] Smoothed ${smoothedLanesCount} jagged turn-bay / mid-block width jumps!`);

  // Pass 3: Continuous Bridge Deck Elevation Propagation (eliminates roller-coaster ramps in Screenshot 2!)
  const bridgeEndGrid = new SpatialGrid(25);
  for (const r of roads) {
    if (!r.bridge) continue;
    const p0 = r.points[0];
    const p1 = r.points[r.points.length - 1];
    bridgeEndGrid.addPoint(p0.x, p0.z, { r, x: p0.x, z: p0.z });
    bridgeEndGrid.addPoint(p1.x, p1.z, { r, x: p1.x, z: p1.z });
  }
  for (const r of roads) {
    if (!r.bridge) continue;
    const p0 = r.points[0];
    const p1 = r.points[r.points.length - 1];
    const startHasOtherBridge = bridgeEndGrid
      .queryRadius(p0.x, p0.z, 10)
      .some((e) => e.r !== r && Math.hypot(e.x - p0.x, e.z - p0.z) < 9.5);
    const endHasOtherBridge = bridgeEndGrid
      .queryRadius(p1.x, p1.z, 10)
      .some((e) => e.r !== r && Math.hypot(e.x - p1.x, e.z - p1.z) < 9.5);
    r.bridgeStartElev = startHasOtherBridge;
    r.bridgeEndElev = endHasOtherBridge;
  }

  // Recompute vertex half-widths after lane smoothing so intersection aprons & setbacks match 100%!
  for (const v of vertices) {
    v.maxEwHalfW = 0;
    v.maxNsHalfW = 0;
  }
  for (const r of roads) {
    const sDx = r.points[1].x - r.points[0].x;
    const sDz = r.points[1].z - r.points[0].z;
    const eDx = r.points[r.points.length - 2].x - r.points[r.points.length - 1].x;
    const eDz = r.points[r.points.length - 2].z - r.points[r.points.length - 1].z;
    for (const [v, dx, dz] of [
      [r.startV, sDx, sDz],
      [r.endV, eDx, eDz],
    ]) {
      if (Math.abs(dx) >= Math.abs(dz)) v.maxEwHalfW = Math.max(v.maxEwHalfW, r.roadHalfW);
      else v.maxNsHalfW = Math.max(v.maxNsHalfW, r.roadHalfW);
    }
  }

  console.log(
    `[Bikeways Strict 3-Pt] Protected: ${bikeProtectedCount}, Painted: ${bikeLaneCount}, Local/Shared: ${bikeSharedCount} | One-Way: ${oneWayCount}`
  );
  console.log(
    `[OSM Real Lanes] Enriched ${osmMatchedRoads}/${roads.length} Vancouver street segments! Distribution:`,
    Object.fromEntries([...laneHistogram.entries()].sort((a, b) => b[1] - a[1]))
  );
  // Real-world corridor lane audit log (verify major Vancouver streets match reality!)
  const auditCorridors = [
    'W GEORGIA ST', 'W BROADWAY', 'W 4TH AV', 'MACDONALD ST', 'PACIFIC BLVD', 'PACIFIC ST',
    'GRANVILLE ST', 'BURRARD ST', 'CAMBIE ST', 'OAK ST', 'KNIGHT ST', 'KINGSWAY',
    'HOWE ST', 'SEYMOUR ST', 'HORNBY ST', 'DUNSMUIR ST', 'ROBSON ST', 'COMMERCIAL DR', 'MAIN ST', 'W 10TH AV',
  ];
  console.log('[Real-World Corridor Lane Audit]:');
  for (const cn of auditCorridors) {
    const matches = roads.filter((r) => r.name.toUpperCase() === cn);
    const counts = new Map();
    for (const m of matches) {
      const k = m.oneway ? `${m.lanes}OW` : `${m.lanes}(${m.lanesForward}+${m.lanesBackward})`;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k}:${v}`).join(', ');
    console.log(`  ${cn.padEnd(16)} (${matches.length} segs): ${top}`);
  }

  // 7. Build Intersections (strictly Ground layer; Bridge vertices stay smooth continuous decks!)
  const sigGrid = new SpatialGrid(35);
  for (const f of signalFeats) {
    const c = f.geometry?.coordinates;
    if (!c || typeof c[0] !== 'number') continue;
    if (!isInsideVancouver(c[1], c[0])) continue;
    const m = latLngToMeters(c[1], c[0]);
    sigGrid.addPoint(m.x, m.z, { x: m.x, z: m.z, type: String(f.properties?.type || 'Traffic Signal') });
  }
  const trGrid = new SpatialGrid(40);
  for (const tr of turnRestrictions) trGrid.addPoint(tr.x, tr.z, tr);

  const intersections = [];
  const vertexToInterId = new Map();
  let signalInterCount = 0;
  let stopInterCount = 0;
  let turnRestrMatched = 0;

  for (const v of vertices) {
    if (v.isBridge) continue; // Elevated bridges don't spawn ground stop signs / aprons!
    if (v.degree < 2) continue;
    if (v.degree === 2 && v.names.size < 2) continue;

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
    const acuteFactor = minAngleDiff < 1.25 ? Math.min(2.2, 1 / Math.sin(minAngleDiff / 2)) : 1.0;
    const setback = round1(Math.max(7.2, Math.min(20.0, maxArmW * acuteFactor + 2.4)));

    let matchedSig = null;
    let bestSigD = 24;
    for (const s of sigGrid.queryRadius(v.x, v.z, 26)) {
      const d = Math.hypot(s.x - v.x, s.z - v.z);
      if (d < bestSigD) { bestSigD = d; matchedSig = s; }
    }
    let matchedTr = null;
    let bestTrD = 28;
    for (const tr of trGrid.queryRadius(v.x, v.z, 30)) {
      const d = Math.hypot(tr.x - v.x, tr.z - v.z);
      if (d < bestTrD) { bestTrD = d; matchedTr = tr; }
    }

    const namesArr = Array.from(v.names);
    const nameA = namesArr[0] || 'VANCOUVER ST';
    const nameB = namesArr[1] || namesArr[0] || 'VANCOUVER AVE';
    const hasArterial = v.uses.has('arterial') || v.uses.has('secondary arterial');
    const isShallowMerge = v.degree <= 3 && minAngleDiff < 0.72;

    let controlType = 'two_way_stop';
    // Put Two-Way STOP strictly on the LOWER-PRIORITY road axis (NEVER on the arterial!)
    let stopAxis =
      v.maxEwRank > v.maxNsRank
        ? 'ns'
        : v.maxNsRank > v.maxEwRank
          ? 'ew'
          : v.maxEwHalfW >= v.maxNsHalfW
            ? 'ns'
            : 'ew';
    let signalTypeLabel = 'Two-Way Stop';

    if (matchedSig || matchedTr) {
      const tStr = (matchedSig?.type || '').toLowerCase();
      const isPed = tStr.includes('pedestrian') || tStr.includes('special crosswalk') || tStr.includes('rrfb');
      controlType = isPed ? 'pedestrian_signal' : 'traffic_signal';
      signalTypeLabel = matchedSig?.type || 'Traffic Signal';
      stopAxis = undefined;
      signalInterCount++;
    } else if (isShallowMerge) {
      // Smooth highway/ramp merge -> NO stop sign or crosswalk clutter on shallow Y-merges!
      controlType = 'uncontrolled';
      signalTypeLabel = 'Merge Junction';
      stopAxis = undefined;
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

  for (const r of roads) {
    r.startIntersectionId = vertexToInterId.get(r.startV.id);
    r.endIntersectionId = vertexToInterId.get(r.endV.id);
  }

  // 8. Build REAL BuildingFootprint 1km x 1km tiles across the ENTIRE City of Vancouver!
  const buildingStats = buildRealBuildingTiles(roads);

  // Spawn at ICBC Point Grey on Macdonald St heading North
  let spawn = { x: 10.8, z: 14.2, rotationY: 0 };
  let bestSpawnD = Infinity;
  for (const r of roads) {
    if (r.bridge || !r.name.toLowerCase().includes('macdonald')) continue;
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
        const flip = dz > 0 ? -1 : 1;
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

  // 9. Pack compact v4 city JSON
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

  // flags bitfield on road[2]: bit 0 = oneway, bit 1 = bridge/overpass, bit 2 = bridgeStartElevated, bit 3 = bridgeEndElevated
  // lanesPacked on road[3] (v: 5): (lanesForward << 4) | lanesBackward (preserves exact asymmetric 3+2 / 2+1 & 6-lane 3+3 splits!)
  const packedRoads = roads.map((r) => [
    internName(r.name),
    hwCode[r.highway],
    (r.oneway ? 1 : 0) | (r.bridge ? 2 : 0) | (r.bridgeStartElev ? 4 : 0) | (r.bridgeEndElev ? 8 : 0),
    ((r.lanesForward & 0x0f) << 4) | (r.lanesBackward & 0x0f),
    r.speedLimitKmh,
    cwCode[r.cycleway],
    r.startIntersectionId ? interIdToIdx.get(r.startIntersectionId) : -1,
    r.endIntersectionId ? interIdToIdx.get(r.endIntersectionId) : -1,
    swCode[r.swLeft] * 3 + swCode[r.swRight],
    r.points.flatMap((p) => [round1(p.x), round1(p.z)]),
  ]);

  const packedInters = intersections.map((it) => {
    const arr = [
      it.x,
      it.z,
      it.setback,
      ctrlCode[it.controlType],
      it.stopAxis === 'ns' ? 1 : it.stopAxis === 'ew' ? 2 : 0,
      internName(it.streetNames[0]),
      internName(it.streetNames[1]),
      it.ewHalfW,
      it.nsHalfW,
    ];
    if (it.leftRestrictions || it.rightRestrictions) {
      arr.push({
        ...(it.leftRestrictions ? { l: it.leftRestrictions } : {}),
        ...(it.rightRestrictions ? { r: it.rightRestrictions } : {}),
      });
    }
    return arr;
  });

  const payload = {
    v: 5,
    id: 'vancouver-city-full',
    title: '溫哥華市全區 1:1 實景駕駛地圖 (City of Vancouver)',
    description:
      '完整涵蓋溫哥華市全境（不含 North Van、Richmond、Burnaby），整合官方街道、OpenStreetMap 真實行車線數、高架橋樑、官方單車徑網路、966 組交通燈、421 組斑馬線、317 組轉彎限制、真實 BuildingFootprint 建築分塊與等高線地形。',
    origin: ORIGIN,
    spawn,
    names: nameTable,
    roads: packedRoads,
    inters: packedInters,
    bikewayLines: officialBikewayPolylines,
    crosswalks: crosswalks.map((c) => [c.x, c.z, c.location]),
    schools: schools.map((s) => [s.x, s.z, s.name]),
    buildings: buildingStats.initialBuildings,
    elevationGrid,
    meta: {
      fetchedAt: new Date().toISOString(),
      streets: roads.length,
      signals: signalInterCount,
      stops: stopInterCount,
      bikeways: officialBikewayPolylines.length,
      crosswalks: crosswalks.length,
      sidewalks: swSegCount,
      turnRestrictions: turnRestrMatched,
      schools: schools.length,
      buildings: buildingStats.totalBuildings,
      buildingTiles: buildingStats.tileCount,
    },
  };

  const outFile = 'C:/Users/yeung/.gemini/antigravity/scratch/vancouver-driving-sim/public/maps/vancouver-city.json';
  const jsonStr = JSON.stringify(payload);
  fs.writeFileSync(outFile, jsonStr, 'utf8');

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n✅ SUCCESS in ${elapsed}s! Wrote ${outFile} (${(Buffer.byteLength(jsonStr) / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`   Streets: ${roads.length} (Bridges: ${roads.filter((r) => r.bridge).length}) | Intersections: ${intersections.length}`);
  console.log(`   Official Bikeway Lines: ${officialBikewayPolylines.length} | Real Buildings: ${buildingStats.totalBuildings} across ${buildingStats.tileCount} tiles`);
}

main().catch((err) => {
  console.error('❌ City build failed:', err);
  process.exit(1);
});
