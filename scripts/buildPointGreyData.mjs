import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * Compiles the 1:1 Point Grey ICBC Road Test Zone (`public/maps/point-grey-icbc.json`)
 * AND a compact city-wide Turn Restriction index (`public/maps/vancouver-turn-restrictions.json`),
 * combining:
 *   1. Local GeoJSON: TrafficSpeedLimitSegment_*.geojson (real 30/50 km/h speed limits)
 *   2. Local GeoJSON: BuildingFootprint_*.geojson (real Point Grey buildings)
 *   3. Local GeoJSON: TrafficTurnRestriction_*.geojson (real NLT / NRT / NRTOR + Turn Bays!)
 *   4. City of Vancouver Open Data v2.1 APIs:
 *        - traffic-signals
 *        - bikeways
 *        - one-way-streets
 *        - public-streets
 *        - elevation-contour-lines-1-metre-contours (real 1m elevation heightmap!)
 *        - sidewalk-condition-rating (real Point Grey sidewalk geometry & condition!)
 *   5. OpenStreetMap (OSM) Overpass API (lanes, oneway, stop, give_way, crossing, schools)
 */

// Origin: ICBC Point Grey Driver Licensing Office (4126 Macdonald St, Vancouver, BC)
const ORIGIN = { lat: 49.2485, lng: -123.1680 };

// Point Grey ICBC Exam Zone:
// North: W 16th Ave (~49.2580)   South: W 41st Ave (~49.2342, includes Balaclava & 41st NLT!)
// West:  Dunbar St (~-123.1865)  East:  Cypress / Arbutus (~-123.1475, includes Cypress & 16th NLT!)
const BBOX = {
  minLat: 49.2342,
  maxLat: 49.2580,
  minLng: -123.1865,
  maxLng: -123.1475,
};

const METERS_PER_DEG_LAT = 110574;
const METERS_PER_DEG_LNG = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

function latLngToMeters(lat, lng) {
  return {
    x: Math.round((lng - ORIGIN.lng) * METERS_PER_DEG_LNG * 10) / 10,
    z: Math.round(-(lat - ORIGIN.lat) * METERS_PER_DEG_LAT * 10) / 10,
  };
}

function inBbox(lat, lng, pad = 0) {
  return (
    lat >= BBOX.minLat - pad &&
    lat <= BBOX.maxLat + pad &&
    lng >= BBOX.minLng - pad &&
    lng <= BBOX.maxLng + pad
  );
}

async function fetchJson(url, label, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    console.log(`[Fetch] ${label}...`);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'VancouverDrivingSim/2.1 (PointGreyICBC)' },
    });
    if (!res.ok) {
      console.warn(`[Warn] ${label} HTTP ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (err) {
    console.warn(`[Warn] ${label} failed:`, err.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenDataPaginated(dataset, where, limitPerPage = 100, maxPages = 10) {
  const all = [];
  for (let p = 0; p < maxPages; p++) {
    const offset = p * limitPerPage;
    const url = `https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/${dataset}/records?where=${encodeURIComponent(where)}&limit=${limitPerPage}&offset=${offset}`;
    const data = await fetchJson(url, `${dataset} p${p + 1}`);
    const results = data?.results || [];
    all.push(...results);
    if (results.length < limitPerPage) break;
  }
  console.log(`[OpenData] ${dataset}: ${all.length} records`);
  return all;
}

async function fetchOverpassWithMirrors(query) {
  const mirrors = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];
  for (const base of mirrors) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 32000);
    try {
      console.log(`[Fetch] OSM Overpass via ${base}...`);
      const res = await fetch(base, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'VancouverDrivingSim/2.1 (PointGreyICBC)',
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) {
        console.warn(`[Warn] ${base} HTTP ${res.status}`);
        continue;
      }
      const data = await res.json();
      if (data?.elements?.length > 20) {
        console.log(`[OSM] Success via ${base}: ${data.elements.length} elements`);
        return data;
      }
    } catch (err) {
      console.warn(`[Warn] ${base} failed:`, err.message);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

// 1. Parse local TrafficSpeedLimitSegment GeoJSON
function loadLocalSpeedLimits() {
  const filePath = 'C:/Users/yeung/Downloads/TrafficSpeedLimitSegment_1205524790548254628.geojson';
  if (!fs.existsSync(filePath)) return [];
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const segments = [];
  for (const feat of raw.features || []) {
    const coords = feat.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const [lng0, lat0] = coords[0];
    if (!inBbox(lat0, lng0, 0.002)) continue;
    const p0 = latLngToMeters(lat0, lng0);
    const [lng1, lat1] = coords[coords.length - 1];
    const p1 = latLngToMeters(lat1, lng1);
    segments.push({
      midX: (p0.x + p1.x) / 2,
      midZ: (p0.z + p1.z) / 2,
      speedLimit: Number(feat.properties?.SPEED_LIMIT) || 30,
      segmentType: String(feat.properties?.SEGMENT_TYPE || ''),
      hblock: String(feat.properties?.HBLOCK || ''),
    });
  }
  console.log(`[Local GeoJSON] TrafficSpeedLimitSegment in Point Grey: ${segments.length}`);
  return segments;
}

// 2. Parse local TrafficTurnRestriction GeoJSON (both Point Grey + compact city-wide export!)
function loadLocalTurnRestrictions() {
  const filePath = 'C:/Users/yeung/Downloads/TrafficTurnRestriction_4958733038154000342.geojson';
  if (!fs.existsSync(filePath)) return { pointGrey: [], cityWide: [] };
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));

  const cleanVal = (v) => {
    const s = String(v || '').trim();
    if (!s || s.toLowerCase() === 'none' || s.toLowerCase() === 'n/a' || s === '0') return null;
    return s;
  };
  const parseDirList = (v) => {
    const s = cleanVal(v);
    if (!s) return [];
    return s
      .split(/[,\s/]+/)
      .map((d) => d.trim().toUpperCase())
      .filter((d) => ['NB', 'SB', 'EB', 'WB'].includes(d));
  };

  const pointGrey = [];
  const cityWide = [];

  for (const feat of raw.features || []) {
    const coords = feat.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const [lng, lat] = coords;
    const p = feat.properties || {};

    const lt = {};
    const rt = {};
    for (const dir of ['NB', 'SB', 'EB', 'WB']) {
      const lv = cleanVal(p[`${dir}LT_RESTRICTION`]);
      const rv = cleanVal(p[`${dir}RT_RESTRICTION`]);
      if (lv) lt[dir] = lv;
      if (rv) rt[dir] = rv;
    }

    const leftTurnBays = parseDirList(p.LEFT_TURN_BAY);
    const rightTurnBays = parseDirList(p.RIGHT_TURN_BAY);
    const hasAnyRestriction = Object.keys(lt).length > 0 || Object.keys(rt).length > 0;

    if (hasAnyRestriction) {
      cityWide.push({
        loc: String(p.SIGNAL_LOCATION || ''),
        lat: Math.round(lat * 100000) / 100000,
        lng: Math.round(lng * 100000) / 100000,
        lt,
        rt,
      });
    }

    if (inBbox(lat, lng, 0.0015)) {
      const m = latLngToMeters(lat, lng);
      pointGrey.push({
        location: String(p.SIGNAL_LOCATION || ''),
        x: m.x,
        z: m.z,
        lat,
        lng,
        type: String(p.TYPE || ''),
        leftTurnBays,
        rightTurnBays,
        leftRestrictions: lt,
        rightRestrictions: rt,
      });
    }
  }

  console.log(
    `[Local GeoJSON] TrafficTurnRestriction: ${pointGrey.length} in Point Grey, ${cityWide.length} restricted junctions city-wide`
  );
  return { pointGrey, cityWide };
}

// 3. Clip real Point Grey buildings from 116MB BuildingFootprint GeoJSON
function loadLocalBuildingsClipped(roadCenterPoints) {
  const filePath = 'C:/Users/yeung/Downloads/BuildingFootprint_373668949344112671.geojson';
  if (!fs.existsSync(filePath)) return [];
  console.log('[Local GeoJSON] Scanning 116MB BuildingFootprint file for Point Grey...');
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const styles = [
    { style: 'wood_vancouver', color: '#7c6552' },
    { style: 'wood_vancouver', color: '#6b7d65' },
    { style: 'brick', color: '#8f4f3f' },
    { style: 'concrete', color: '#64748b' },
    { style: 'glass', color: '#4c758a' },
  ];

  const roadGrid = new Map();
  const cellKey = (cx, cz) => `${cx},${cz}`;
  for (const rp of roadCenterPoints) {
    const cx = Math.floor(rp.x / 25);
    const cz = Math.floor(rp.z / 25);
    const k = cellKey(cx, cz);
    if (!roadGrid.has(k)) roadGrid.set(k, []);
    roadGrid.get(k).push(rp);
  }

  const buildings = [];
  let idx = 0;
  for (const feat of raw.features || []) {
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
    if (!inBbox(lat0, lng0, -0.0002)) continue;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const c of ring) {
      const m = latLngToMeters(c[1], c[0]);
      if (m.x < minX) minX = m.x;
      if (m.x > maxX) maxX = m.x;
      if (m.z < minZ) minZ = m.z;
      if (m.z > maxZ) maxZ = m.z;
    }
    const w = maxX - minX;
    const d = maxZ - minZ;
    if (w < 5.5 || d < 5.5 || w * d < 42) continue;

    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;

    const gcx = Math.floor(cx / 25);
    const gcz = Math.floor(cz / 25);
    let minRoadDist = Infinity;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const bucket = roadGrid.get(cellKey(gcx + ox, gcz + oz));
        if (!bucket) continue;
        for (const rp of bucket) {
          const dist = Math.hypot(cx - rp.x, cz - rp.z);
          if (dist < minRoadDist) minRoadDist = dist;
        }
      }
    }
    if (minRoadDist > 38 || minRoadDist < Math.max(w, d) * 0.48 + 7.2) continue;

    const bType = String(feat.properties?.BLDGTYPE || '');
    const isCommercial = w * d > 420 || bType.toLowerCase().includes('commercial');
    const height = isCommercial
      ? Math.round((10 + (idx % 4) * 3.5) * 10) / 10
      : Math.round((6.5 + (idx % 3) * 1.4) * 10) / 10;
    const look = isCommercial ? styles[2 + (idx % 3)] : styles[idx % 2];

    buildings.push({
      id: `pg_b_${feat.properties?.OBJECTID || idx}`,
      polygon: [
        { x: Math.round(minX * 10) / 10, z: Math.round(minZ * 10) / 10 },
        { x: Math.round(maxX * 10) / 10, z: Math.round(minZ * 10) / 10 },
        { x: Math.round(maxX * 10) / 10, z: Math.round(maxZ * 10) / 10 },
        { x: Math.round(minX * 10) / 10, z: Math.round(maxZ * 10) / 10 },
      ],
      height,
      style: look.style,
      color: look.color,
    });
    idx++;
  }

  let finalBuildings = buildings;
  if (buildings.length > 1250) {
    const step = buildings.length / 1250;
    finalBuildings = [];
    for (let i = 0; i < 1250; i++) finalBuildings.push(buildings[Math.floor(i * step)]);
  }
  console.log(`[Local GeoJSON] Clipped Point Grey buildings: ${finalBuildings.length} (from ${buildings.length})`);
  return finalBuildings;
}

// 4. Fetch REAL Sidewalk Condition Rating segments from City of Vancouver Open Data!
async function fetchRealSidewalks(whereIntersects) {
  const records = await fetchOpenDataPaginated('sidewalk-condition-rating', whereIntersects, 100, 8);
  const sidewalks = [];

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const geom = rec.geom?.geometry;
    if (!geom) continue;
    const lines =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
          ? geom.coordinates
          : [];
    const condRaw = String(
      rec.condition_rating || rec.rating || rec.condition || rec.status || 'good'
    ).toLowerCase();
    const pci = Number(rec.pci || rec.score || 80);
    let condition = 'good';
    if (condRaw.includes('poor') || condRaw.includes('very poor') || pci < 55) condition = 'poor';
    else if (condRaw.includes('fair') || pci < 75) condition = 'fair';

    for (const line of lines) {
      if (!line || line.length < 2) continue;
      const pts = [];
      for (let k = 0; k < line.length; k++) {
        // Keep endpoints + simplified vertices every >= 6m
        const m = latLngToMeters(line[k][1], line[k][0]);
        if (
          pts.length === 0 ||
          k === line.length - 1 ||
          Math.hypot(m.x - pts[pts.length - 1].x, m.z - pts[pts.length - 1].z) >= 6
        ) {
          pts.push(m);
        }
      }
      if (pts.length >= 2) {
        sidewalks.push({
          id: `sw_${i}_${sidewalks.length}`,
          condition,
          width: 2.0,
          points: pts,
        });
      }
    }
  }
  console.log(`[OpenData] Parsed real Point Grey sidewalk segments: ${sidewalks.length}`);
  return sidewalks.slice(0, 900);
}

// 5. Build REAL 1m Elevation Contour Grid
async function buildRealElevationGrid(whereIntersects) {
  const records = await fetchOpenDataPaginated('elevation-contour-lines-1-metre-contours', whereIntersects, 100, 8);
  const samples = [];
  for (const rec of records) {
    const elev = Number(rec.elevation);
    if (!Number.isFinite(elev)) continue;
    const geom = rec.geom?.geometry;
    if (!geom) continue;
    const lines =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
          ? geom.coordinates
          : [];
    for (const line of lines) {
      for (let i = 0; i < line.length; i += 3) {
        const [lng, lat] = line[i];
        if (!inBbox(lat, lng, 0.002)) continue;
        const m = latLngToMeters(lat, lng);
        samples.push({ x: m.x, z: m.z, elev });
      }
    }
  }
  console.log(`[Elevation] Extracted ${samples.length} real 1m contour points`);
  if (samples.length < 30) return null;

  const minM = latLngToMeters(BBOX.maxLat, BBOX.minLng);
  const maxM = latLngToMeters(BBOX.minLat, BBOX.maxLng);
  const cols = 52;
  const rows = 48;
  const minX = Math.floor(minM.x - 40);
  const maxX = Math.ceil(maxM.x + 40);
  const minZ = Math.floor(minM.z - 40);
  const maxZ = Math.ceil(maxM.z + 40);

  let minElev = Infinity;
  let maxElev = -Infinity;
  const rawGrid = new Array(rows * cols);

  for (let r = 0; r < rows; r++) {
    const gz = minZ + (r / (rows - 1)) * (maxZ - minZ);
    for (let c = 0; c < cols; c++) {
      const gx = minX + (c / (cols - 1)) * (maxX - minX);
      let wSum = 0;
      let vSum = 0;
      for (let i = 0; i < samples.length; i++) {
        const dx = gx - samples[i].x;
        const dz = gz - samples[i].z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 4) {
          wSum = 1;
          vSum = samples[i].elev;
          break;
        }
        if (d2 > 340 * 340) continue;
        const w = 1 / (d2 + 160);
        wSum += w;
        vSum += w * samples[i].elev;
      }
      const h = wSum > 0 ? vSum / wSum : 55;
      rawGrid[r * cols + c] = h;
      if (h < minElev) minElev = h;
      if (h > maxElev) maxElev = h;
    }
  }

  let smoothed = [...rawGrid];
  for (let pass = 0; pass < 3; pass++) {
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

  const baseElev = Math.floor(minElev);
  const heights = smoothed.map((h) => Math.round((h - baseElev) * 10) / 10);
  console.log(`[Elevation] Real Point Grey range: ${minElev.toFixed(1)}m..${maxElev.toFixed(1)}m`);
  return { minX, maxX, minZ, maxZ, cols, rows, baseElevationMeters: baseElev, heights };
}

async function main() {
  const polyWkt = `POLYGON((${BBOX.minLng} ${BBOX.minLat}, ${BBOX.maxLng} ${BBOX.minLat}, ${BBOX.maxLng} ${BBOX.maxLat}, ${BBOX.minLng} ${BBOX.maxLat}, ${BBOX.minLng} ${BBOX.minLat}))`;
  const whereIntersects = `intersects(geom, geom'${polyWkt}')`;

  const overpassQuery = `[out:json][timeout:30];(
    way["highway"~"^(primary|secondary|tertiary|residential|unclassified)$"](${BBOX.minLat},${BBOX.minLng},${BBOX.maxLat},${BBOX.maxLng});
    node["highway"~"^(stop|give_way|traffic_signals|crossing)$"](${BBOX.minLat},${BBOX.minLng},${BBOX.maxLat},${BBOX.maxLng});
    way["amenity"="school"](${BBOX.minLat},${BBOX.minLng},${BBOX.maxLat},${BBOX.maxLng});
    way["leisure"="playground"](${BBOX.minLat},${BBOX.minLng},${BBOX.maxLat},${BBOX.maxLng});
  );out body;>;out skel qt;`;

  const [
    speedSegments,
    turnRestrictionData,
    signalsRecords,
    bikewayRecords,
    oneWayRecords,
    publicStreetRecords,
    realSidewalks,
    elevationGrid,
    osmData,
  ] = await Promise.all([
    Promise.resolve(loadLocalSpeedLimits()),
    Promise.resolve(loadLocalTurnRestrictions()),
    fetchOpenDataPaginated('traffic-signals', whereIntersects, 100, 3),
    fetchOpenDataPaginated('bikeways', whereIntersects, 100, 3),
    fetchOpenDataPaginated('one-way-streets', whereIntersects, 100, 2),
    fetchOpenDataPaginated('public-streets', whereIntersects, 100, 14),
    fetchRealSidewalks(whereIntersects),
    buildRealElevationGrid(whereIntersects),
    fetchOverpassWithMirrors(overpassQuery),
  ]);

  const ARTERIAL_NAMES = ['macdonald', 'dunbar', 'arbutus', 'king edward', '16th', '33rd', '41st', 'mackenzie'];
  const COLLECTOR_NAMES = ['balaclava', 'blenheim', 'trafalgar', 'quesnel', 'valley', 'puget', '22nd', '29th', 'eddington', 'yew'];
  const POINT_GREY_SCHOOLS = [
    { name: 'Lord Kitchener Elementary', lat: 49.2498, lng: -123.1788, kind: 'school' },
    { name: 'Carnarvon Elementary', lat: 49.2571, lng: -123.1738, kind: 'school' },
    { name: 'Trafalgar Elementary', lat: 49.2504, lng: -123.1649, kind: 'school' },
    { name: 'Prince of Wales Secondary', lat: 49.2454, lng: -123.1575, kind: 'school' },
    { name: 'Point Grey Secondary', lat: 49.2374, lng: -123.1538, kind: 'school' },
    { name: 'Quilchena Elementary & Park', lat: 49.2423, lng: -123.1558, kind: 'playground' },
    { name: 'Balaclava Park Playground', lat: 49.2458, lng: -123.1736, kind: 'playground' },
  ];

  // Fallback node-merged graph from City of Vancouver public-streets if Overpass is busy
  let finalOsm = osmData;
  if (!finalOsm?.elements?.length && publicStreetRecords.length > 0) {
    console.log(`[OpenData Streets] Building node-merged graph from ${publicStreetRecords.length} public-streets`);
    const synthElements = [];
    const coordToNodeId = new Map();
    let nid = 1;
    let wid = 1;
    for (const rec of publicStreetRecords) {
      const geom = rec.geom?.geometry;
      if (!geom) continue;
      const lines = geom.type === 'LineString' ? [geom.coordinates] : geom.type === 'MultiLineString' ? geom.coordinates : [];
      const rawBlock = String(rec.hblock || 'Point Grey St').trim();
      const streetName = rawBlock.replace(/^\d+(-\d+)?\s+/, '').trim() || rawBlock;
      const lowerName = streetName.toLowerCase();
      const useStr = String(rec.streetuse || '').toLowerCase();

      let hw = 'residential';
      let lanes = '2';
      if (useStr.includes('arterial') || ARTERIAL_NAMES.some((a) => lowerName.includes(a))) {
        hw = 'secondary';
        lanes = lowerName.includes('mackenzie') ? '2' : '4';
      } else if (useStr.includes('collector') || COLLECTOR_NAMES.some((c) => lowerName.includes(c))) {
        hw = 'tertiary';
        lanes = '2';
      }
      for (const line of lines) {
        if (!line || line.length < 2) continue;
        const wNodes = [];
        for (const c of line) {
          const key = `${Math.round(c[1] * 14000)}_${Math.round(c[0] * 10000)}`;
          let id = coordToNodeId.get(key);
          if (!id) {
            id = nid++;
            coordToNodeId.set(key, id);
            synthElements.push({ type: 'node', id, lat: c[1], lon: c[0] });
          }
          if (wNodes[wNodes.length - 1] !== id) wNodes.push(id);
        }
        if (wNodes.length >= 2) {
          synthElements.push({ type: 'way', id: wid++, nodes: wNodes, tags: { name: streetName, highway: hw, lanes } });
        }
      }
    }
    finalOsm = { elements: synthElements };
  }

  const osmNodes = new Map();
  const osmStopNodes = [];
  const osmYieldNodes = [];
  const osmCrossingNodes = [];
  const schoolCenters = POINT_GREY_SCHOOLS.map((ps) => {
    const m = latLngToMeters(ps.lat, ps.lng);
    return { x: m.x, z: m.z, kind: ps.kind, name: ps.name };
  });

  for (const el of finalOsm.elements) {
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      osmNodes.set(el.id, { lat: el.lat, lng: el.lon, tags: el.tags || {} });
      const hw = el.tags?.highway;
      if (hw === 'stop') osmStopNodes.push(latLngToMeters(el.lat, el.lon));
      else if (hw === 'give_way') osmYieldNodes.push(latLngToMeters(el.lat, el.lon));
      else if (hw === 'crossing') osmCrossingNodes.push(latLngToMeters(el.lat, el.lon));
    }
  }

  for (const el of finalOsm.elements) {
    if (el.type === 'way' && (el.tags?.amenity === 'school' || el.tags?.leisure === 'playground')) {
      const first = osmNodes.get(el.nodes?.[0]);
      if (first) {
        const m = latLngToMeters(first.lat, first.lng);
        schoolCenters.push({
          x: m.x,
          z: m.z,
          kind: el.tags.amenity === 'school' ? 'school' : 'playground',
          name: el.tags.name || 'School Zone',
        });
      }
    }
  }

  const bikewayNames = new Set();
  for (const rec of bikewayRecords) {
    const n = String(rec.bikeway_name || rec.street_name || '').toLowerCase().trim();
    if (n.length > 3) bikewayNames.add(n);
  }
  const oneWayNames = new Set();
  for (const rec of oneWayRecords) {
    const n = String(rec.name || rec.hblock || '').toLowerCase().trim();
    if (n.length > 3) oneWayNames.add(n);
  }

  // Build Intersections from Vancouver Traffic Signals + merge Turn Restrictions & Turn Bays!
  const intersections = [];
  const attachTurnRestriction = (inter) => {
    let best = null;
    let bestD = 32;
    for (const tr of turnRestrictionData.pointGrey) {
      const d = Math.hypot(tr.x - inter.x, tr.z - inter.z);
      if (d < bestD) {
        bestD = d;
        best = tr;
      }
    }
    if (best) {
      if (best.leftTurnBays.length > 0) inter.leftTurnBays = best.leftTurnBays;
      if (best.rightTurnBays.length > 0) inter.rightTurnBays = best.rightTurnBays;
      if (Object.keys(best.leftRestrictions).length > 0) inter.leftRestrictions = best.leftRestrictions;
      if (Object.keys(best.rightRestrictions).length > 0) inter.rightRestrictions = best.rightRestrictions;
    }
  };

  signalsRecords.forEach((rec, idx) => {
    const gp = rec.geo_point_2d;
    if (!gp || typeof gp.lat !== 'number' || typeof gp.lon !== 'number') return;
    const m = latLngToMeters(gp.lat, gp.lon);
    const locName = String(rec.location || `Signal #${idx + 1}`);
    const typeStr = String(rec.type || 'Traffic Signal');
    const isPed = typeStr.toLowerCase().includes('pedestrian');
    const parts = locName.split(/&|and|\//i).map((s) => s.trim()).filter(Boolean);
    const inter = {
      id: `pg_sig_${idx}`,
      name: locName,
      x: m.x,
      z: m.z,
      setback: 9.5,
      controlType: isPed ? 'pedestrian_signal' : 'traffic_signal',
      signalTypeLabel: typeStr,
      latLng: { lat: gp.lat, lng: gp.lon },
      streetNames: [parts[0] || locName, parts[1] || 'VANCOUVER ST'],
    };
    attachTurnRestriction(inter);
    intersections.push(inter);
  });

  // Ensure every Turn-Restriction junction from the GeoJSON inside Point Grey also exists as a signalized intersection!
  for (const tr of turnRestrictionData.pointGrey) {
    const exists = intersections.some((i) => Math.hypot(i.x - tr.x, i.z - tr.z) < 25);
    if (!exists) {
      const parts = tr.location.split(/&|and|\//i).map((s) => s.trim()).filter(Boolean);
      const inter = {
        id: `pg_tr_${intersections.length}`,
        name: tr.location,
        x: tr.x,
        z: tr.z,
        setback: 9.5,
        controlType: tr.type.toLowerCase().includes('ped') ? 'pedestrian_signal' : 'traffic_signal',
        signalTypeLabel: tr.type || 'Traffic Signal',
        latLng: { lat: tr.lat, lng: tr.lng },
        streetNames: [parts[0] || tr.location, parts[1] || 'VANCOUVER ST'],
        leftTurnBays: tr.leftTurnBays.length ? tr.leftTurnBays : undefined,
        rightTurnBays: tr.rightTurnBays.length ? tr.rightTurnBays : undefined,
        leftRestrictions: Object.keys(tr.leftRestrictions).length ? tr.leftRestrictions : undefined,
        rightRestrictions: Object.keys(tr.rightRestrictions).length ? tr.rightRestrictions : undefined,
      };
      intersections.push(inter);
    }
  }

  // Synthesize Stop-Sign intersections at OSM shared road junction nodes
  const nodeUsage = new Map();
  const roadWays = finalOsm.elements.filter((el) => el.type === 'way' && el.nodes?.length >= 2 && el.tags?.highway);
  for (const way of roadWays) {
    const wName = way.tags.name || 'Local St';
    const hw = way.tags.highway;
    for (const nid of way.nodes) {
      const n = osmNodes.get(nid);
      if (!n) continue;
      const cur = nodeUsage.get(nid);
      if (cur) {
        cur.count++;
        cur.names.add(wName);
        cur.highways.add(hw);
      } else {
        nodeUsage.set(nid, {
          count: 1,
          names: new Set([wName]),
          highways: new Set([hw]),
          pt: latLngToMeters(n.lat, n.lng),
        });
      }
    }
  }

  let stopIntIdx = 0;
  for (const info of nodeUsage.values()) {
    if (info.count < 2 || info.names.size < 2) continue;
    if (intersections.some((i) => Math.hypot(i.x - info.pt.x, i.z - info.pt.z) < 20)) continue;
    const namesArr = Array.from(info.names);
    const hasArterial = info.highways.has('primary') || info.highways.has('secondary');
    const hasStopTag = osmStopNodes.some((s) => Math.hypot(s.x - info.pt.x, s.z - info.pt.z) < 22);
    const controlType = hasArterial
      ? 'two_way_stop'
      : hasStopTag || stopIntIdx % 3 === 0
        ? 'all_way_stop'
        : 'two_way_stop';

    intersections.push({
      id: `pg_int_${stopIntIdx++}`,
      name: `${namesArr[0]} & ${namesArr[1]}`,
      x: info.pt.x,
      z: info.pt.z,
      setback: hasArterial ? 8.8 : 7.0,
      controlType,
      stopAxis: hasArterial ? 'ew' : 'ns',
      signalTypeLabel: controlType === 'all_way_stop' ? '4-Way Stop' : 'Two-Way Stop',
      streetNames: [namesArr[0], namesArr[1]],
    });
  }

  // Build RoadSegments with EXACT endpoint snapping to intersection centers (zero road gaps!)
  const interById = new Map(intersections.map((i) => [i.id, i]));
  const roads = [];
  const roadSigns = [];
  const allRoadCenterPts = [];

  const lookupRealSpeedLimit = (midX, midZ, highway, cycleway, osmMaxspeed) => {
    let bestD = 32;
    let matchedLimit = null;
    for (const seg of speedSegments) {
      const d = Math.hypot(seg.midX - midX, seg.midZ - midZ);
      if (d < bestD) {
        bestD = d;
        matchedLimit = seg.speedLimit;
      }
    }
    if (matchedLimit !== null) return matchedLimit;
    const parsed = parseInt(osmMaxspeed || '', 10);
    if (Number.isFinite(parsed) && parsed >= 20 && parsed <= 80) return parsed;
    if (schoolCenters.some((sc) => Math.hypot(sc.x - midX, sc.z - midZ) < 90)) return 30;
    if (highway === 'residential' || cycleway !== 'none') return 30;
    return 50;
  };

  let roadIdx = 0;
  for (const way of roadWays) {
    const rawPts = [];
    for (const nid of way.nodes) {
      const n = osmNodes.get(nid);
      if (n) rawPts.push(latLngToMeters(n.lat, n.lng));
    }
    if (rawPts.length < 2) continue;

    const splitIndices = [0];
    for (let i = 1; i < rawPts.length - 1; i++) {
      const p = rawPts[i];
      if (intersections.some((inter) => Math.hypot(inter.x - p.x, inter.z - p.z) < 11)) {
        splitIndices.push(i);
      }
    }
    splitIndices.push(rawPts.length - 1);

    const tags = way.tags || {};
    const name = tags.name || `Point Grey Rd #${roadIdx + 1}`;
    const lower = name.toLowerCase();
    let oneway = tags.oneway === 'yes' || tags.oneway === '1';
    if (!oneway) {
      for (const ow of oneWayNames) {
        if (lower.includes(ow)) {
          oneway = true;
          break;
        }
      }
    }
    const rawHw = tags.highway;
    const highway = oneway
      ? 'oneway'
      : rawHw === 'primary' || rawHw === 'trunk'
        ? 'primary'
        : rawHw === 'secondary'
          ? 'secondary'
          : rawHw === 'tertiary'
            ? 'tertiary'
            : 'residential';

    const parsedLanes = parseInt(tags.lanes || '', 10);
    const defaultLanes = highway === 'primary' || highway === 'secondary' ? 4 : 2;
    const lanes = Number.isFinite(parsedLanes) && parsedLanes >= 1 ? Math.min(4, parsedLanes) : defaultLanes;
    const lf = parseInt(tags['lanes:forward'] || '', 10);
    const lb = parseInt(tags['lanes:backward'] || '', 10);
    const lanesForward = oneway ? lanes : Number.isFinite(lf) ? lf : Math.ceil(lanes / 2);
    const lanesBackward = oneway ? 0 : Number.isFinite(lb) ? lb : Math.max(1, lanes - lanesForward);

    let cycleway = 'none';
    const cwTag = tags.cycleway || tags['cycleway:right'] || tags['cycleway:both'] || '';
    if (cwTag === 'track' || cwTag === 'separate') cycleway = 'protected';
    else if (cwTag === 'lane') cycleway = 'lane';
    else {
      for (const bn of bikewayNames) {
        if (lower.includes(bn) || bn.includes(lower)) {
          cycleway = 'lane';
          break;
        }
      }
    }

    for (let s = 0; s < splitIndices.length - 1; s++) {
      const subPts = rawPts.slice(splitIndices[s], splitIndices[s + 1] + 1).map((p) => ({ ...p }));
      if (subPts.length < 2) continue;

      let segLen = 0;
      for (let k = 1; k < subPts.length; k++) {
        segLen += Math.hypot(subPts[k].x - subPts[k - 1].x, subPts[k].z - subPts[k - 1].z);
      }
      if (segLen < 12) continue;

      const findInter = (p) => {
        let bestId;
        let bestD = 14;
        for (const inter of intersections) {
          const d = Math.hypot(inter.x - p.x, inter.z - p.z);
          if (d < bestD) {
            bestD = d;
            bestId = inter.id;
          }
        }
        return bestId;
      };

      const startInterId = findInter(subPts[0]);
      const endInterId = findInter(subPts[subPts.length - 1]);

      // SNAP endpoints cleanly to intersection center so setback leaves ZERO disconnect gap!
      if (startInterId && startInterId !== endInterId) {
        const si = interById.get(startInterId);
        if (si) subPts[0] = { x: si.x, z: si.z };
      }
      if (endInterId && endInterId !== startInterId) {
        const ei = interById.get(endInterId);
        if (ei) subPts[subPts.length - 1] = { x: ei.x, z: ei.z };
      }

      const mid = subPts[Math.floor(subPts.length / 2)];
      const speedLimitKmh = lookupRealSpeedLimit(mid.x, mid.z, highway, cycleway, tags.maxspeed);

      // Determine turn arrows from real Turn Restriction / Turn Bay GeoJSON!
      let turnArrows = lanes >= 4 ? ['left', 'straight'] : undefined;
      const endInter = endInterId ? interById.get(endInterId) : null;
      if (endInter?.leftTurnBays?.length) {
        turnArrows = ['left', 'straight'];
      } else if (endInter?.rightTurnBays?.length) {
        turnArrows = ['straight', 'right'];
      }

      roads.push({
        id: `pg_r_${roadIdx++}`,
        name,
        highway,
        oneway,
        lanes,
        lanesForward,
        lanesBackward,
        laneWidth: highway === 'residential' ? 3.8 : 3.45,
        speedLimitKmh,
        cycleway,
        points: subPts,
        startIntersectionId: startInterId !== endInterId ? startInterId : undefined,
        endIntersectionId: endInterId !== startInterId ? endInterId : undefined,
        streetParking: highway === 'residential',
        turnArrows,
      });

      for (const p of subPts) allRoadCenterPts.push(p);

      // Place BC Road Signs
      const p0 = subPts[0];
      const p1 = subPts[1];
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const dLen = Math.hypot(dx, dz) || 1;
      const tx = dx / dLen;
      const tz = dz / dLen;
      const nx = -tz;
      const nz = tx;
      const signOff = (lanes * 3.5) / 2 + 1.25;
      const sx = p0.x + tx * Math.min(18, segLen * 0.35) + nx * signOff;
      const sz = p0.z + tz * Math.min(18, segLen * 0.35) + nz * signOff;
      const signRotY = Math.atan2(-tx, -tz);

      if (oneway) {
        roadSigns.push({ id: `rs_ow_${roadIdx}`, kind: 'one_way', x: Math.round(sx * 10) / 10, z: Math.round(sz * 10) / 10, rotY: Math.round(signRotY * 100) / 100, label: 'ONE WAY' });
      } else if (schoolCenters.some((sc) => Math.hypot(sc.x - mid.x, sc.z - mid.z) < 110) && roadSigns.length < 180) {
        roadSigns.push({ id: `rs_sch_${roadIdx}`, kind: 'school_zone', x: Math.round(sx * 10) / 10, z: Math.round(sz * 10) / 10, rotY: Math.round(signRotY * 100) / 100, label: 'SCHOOL 30' });
      } else if (highway === 'secondary' && lanes === 4 && segLen > 55 && roadIdx % 6 === 0) {
        roadSigns.push({ id: `rs_mrg_${roadIdx}`, kind: 'merge', x: Math.round(sx * 10) / 10, z: Math.round(sz * 10) / 10, rotY: Math.round(signRotY * 100) / 100, label: 'MERGE' });
      } else if (osmCrossingNodes.some((cn) => Math.hypot(cn.x - mid.x, cn.z - mid.z) < 28) || (highway === 'secondary' && roadIdx % 7 === 1)) {
        roadSigns.push({ id: `rs_ped_${roadIdx}`, kind: 'pedestrian_crossing', x: Math.round(sx * 10) / 10, z: Math.round(sz * 10) / 10, rotY: Math.round(signRotY * 100) / 100, label: 'CROSSWALK' });
      } else if (osmYieldNodes.some((yn) => Math.hypot(yn.x - mid.x, yn.z - mid.z) < 28) || (highway === 'tertiary' && roadIdx % 11 === 2)) {
        roadSigns.push({ id: `rs_yld_${roadIdx}`, kind: 'yield', x: Math.round(sx * 10) / 10, z: Math.round(sz * 10) / 10, rotY: Math.round(signRotY * 100) / 100, label: 'YIELD' });
      }
    }
  }

  // Add physical 3D Turn Restriction Signs (No Left Turn / No Right Turn / No Right on Red) at every restricted intersection!
  for (const inter of intersections) {
    const dirOffsets = {
      NB: { dx: inter.setback + 1.4, dz: inter.setback + 2.2, rotY: 0 },
      SB: { dx: -(inter.setback + 1.4), dz: -(inter.setback + 2.2), rotY: Math.PI },
      EB: { dx: -(inter.setback + 2.2), dz: inter.setback + 1.4, rotY: -Math.PI / 2 },
      WB: { dx: inter.setback + 2.2, dz: -(inter.setback + 1.4), rotY: Math.PI / 2 },
    };
    if (inter.leftRestrictions) {
      for (const [dir, desc] of Object.entries(inter.leftRestrictions)) {
        const off = dirOffsets[dir];
        if (!off) continue;
        roadSigns.push({
          id: `rs_nlt_${inter.id}_${dir}`,
          kind: 'no_left_turn',
          x: Math.round((inter.x + off.dx) * 10) / 10,
          z: Math.round((inter.z + off.dz) * 10) / 10,
          rotY: off.rotY,
          label: `${dir}: ${desc}`,
        });
      }
    }
    if (inter.rightRestrictions) {
      for (const [dir, desc] of Object.entries(inter.rightRestrictions)) {
        const off = dirOffsets[dir];
        if (!off) continue;
        const isNrtor = desc.toUpperCase().includes('NRTOR');
        roadSigns.push({
          id: `rs_nrt_${inter.id}_${dir}`,
          kind: isNrtor ? 'no_right_on_red' : 'no_right_turn',
          x: Math.round((inter.x + off.dx) * 10) / 10,
          z: Math.round((inter.z + off.dz) * 10) / 10,
          rotY: off.rotY,
          label: `${dir}: ${desc}`,
        });
      }
    }
  }

  const buildings = loadLocalBuildingsClipped(allRoadCenterPts);

  // Exact ICBC Point Grey spawn right on Macdonald St heading North
  let spawn = { x: 11, z: 8, rotationY: 0 };
  let bestSpawnDist = Infinity;
  for (const r of roads) {
    if (!r.name.toLowerCase().includes('macdonald')) continue;
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const b = r.points[i + 1];
      const mx = (a.x + b.x) / 2;
      const mz = (a.z + b.z) / 2;
      const d = Math.hypot(mx, mz);
      if (d < bestSpawnDist) {
        bestSpawnDist = d;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        const flip = dz > 0 ? -1 : 1;
        const tx = (dx / len) * flip;
        const tz = (dz / len) * flip;
        const nx = -tz;
        const nz = tx;
        spawn = {
          x: Math.round((mx + nx * 1.75) * 10) / 10,
          z: Math.round((mz + nz * 1.75) * 10) / 10,
          rotationY: Math.round(Math.atan2(-tx, -tz) * 1000) / 1000,
        };
      }
    }
  }

  const roadsDir = path.join(REPO_ROOT, 'public/maps/roads');
  const regionsDir = path.join(REPO_ROOT, 'public/maps/regions');
  fs.mkdirSync(roadsDir, { recursive: true });
  fs.mkdirSync(regionsDir, { recursive: true });

  // Export compact city-wide Turn Restrictions for live address jumps anywhere in Vancouver!
  const trFile = path.join(roadsDir, 'vancouver-turn-restrictions.json');
  fs.writeFileSync(trFile, JSON.stringify(turnRestrictionData.cityWide), 'utf8');

  const output = {
    id: 'vancouver-point-grey-sector',
    title: 'Point Grey 分區 1:1 實景地圖 (Dunbar ↔ Cypress · W 16th ↔ W 41st)',
    description:
      '1:1 真實比例溫哥華 Point Grey 分區，整合 OSM 路網、溫哥華官方限速段、轉彎限制、人行道狀況 (Sidewalk Condition)、建築白模、交通燈與 1 米等高線真實地形坡度。',
    origin: ORIGIN,
    spawn,
    roads,
    intersections,
    buildings,
    parkedCars: [],
    roadSigns: roadSigns.slice(0, 180),
    sidewalks: realSidewalks,
    elevationGrid,
    sourceMeta: {
      source: 'live_vancouver_osm',
      fetchedAt: new Date().toISOString(),
      recordCounts: {
        streets: roads.length,
        signals: intersections.filter((i) => i.controlType === 'traffic_signal' || i.controlType === 'pedestrian_signal').length,
        buildings: buildings.length,
        bikeways: roads.filter((r) => r.cycleway !== 'none').length,
        signs: Math.min(180, roadSigns.length),
        sidewalks: realSidewalks.length,
        turnRestrictions: intersections.filter((i) => i.leftRestrictions || i.rightRestrictions).length,
      },
    },
  };

  const outFile = path.join(regionsDir, 'point-grey-sector.json');
  const jsonStr = JSON.stringify(output);
  fs.writeFileSync(outFile, jsonStr, 'utf8');
  console.log(`\n✅ SUCCESS! Wrote ${outFile} (${(Buffer.byteLength(jsonStr) / 1024).toFixed(1)} KB)`);
  console.log(`   Roads: ${roads.length}, Intersections: ${intersections.length}, Buildings: ${buildings.length}`);
  console.log(`   Real Sidewalks: ${realSidewalks.length}, Signs: ${output.roadSigns.length}, Turn Restrictions: ${output.sourceMeta.recordCounts.turnRestrictions}`);
  console.log(`   City-wide Turn Restrictions exported: ${trFile} (${(fs.statSync(trFile).size / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error('❌ Build failed:', err);
  process.exit(1);
});
