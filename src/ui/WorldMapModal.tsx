import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Database, MapPin, X } from 'lucide-react';
import {
  GPS_ROUTE_COLOR,
  snapToNearestRoadLane,
  useGameStore,
} from '../store/useGameStore';
import { Vec2 } from '../types/map';
import {
  projectGeoPolygons,
  VANCOUVER_BEACHES,
  VANCOUVER_PARKS,
  VANCOUVER_WATER_BODIES,
} from '../world/data/vancouverWaterParks';
import { getProjectedHospitals } from '../world/data/vancouverHospitals';
import { getProjectedSkyTrainNetwork, SKYTRAIN_LINES } from '../world/data/vancouverSkytrain';
import {
  ensureVancouverZoningLoaded,
  LAND_USE_META,
  queryZoningPolygonsInBounds,
  subscribeZoningUpdates,
} from '../world/data/vancouverZoning';
import { ensureBuildingTilesForBounds, queryLoadedBuildingAABBs } from '../world/environment/Buildings3D';

const MIN_ZOOM = 1;
const MAX_ZOOM = 24;

/**
 * Future POI location dot structure (Parks, ATMs, Shops, Pharmacies, Pools, Police, Landmarks).
 * Future datasets will populate this dot layer directly on the map without bulky legends.
 */
export interface MapPoiDot {
  id: string;
  x: number;
  z: number;
  color: string;
  secondaryColor?: string;
  icon: 'hospital' | 'skytrain' | 'generic';
  label?: string;
}

const FUTURE_POI_DOTS: MapPoiDot[] = [];

/** Draws a large, crisp GTA-style circular badge with a centered vector icon (Hospital Cross / SkyTrain T) */
function drawLargeIconPoiDot(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  poi: MapPoiDot
) {
  ctx.save();
  ctx.translate(sx, sy);

  // Soft outer drop shadow
  ctx.beginPath();
  ctx.arc(0, 1.5, radius + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fill();

  // Main colored circular icon badge
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = poi.color;
  ctx.fill();

  // Crisp white outer border ring
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.8, radius * 0.2);
  ctx.stroke();

  // Optional dual-line outer ring for SkyTrain interchange stations (Waterfront / Commercial-Broadway)
  if (poi.secondaryColor) {
    ctx.beginPath();
    ctx.arc(0, 0, radius + 2.2, 0, Math.PI * 2);
    ctx.strokeStyle = poi.secondaryColor;
    ctx.lineWidth = 2.0;
    ctx.stroke();
  }

  // Vector icon centered inside the circular dot
  ctx.fillStyle = '#ffffff';
  if (poi.icon === 'hospital') {
    const barL = radius * 1.15;
    const barT = radius * 0.36;
    ctx.fillRect(-barT * 0.5, -barL * 0.5, barT, barL);
    ctx.fillRect(-barL * 0.5, -barT * 0.5, barL, barT);
  } else if (poi.icon === 'skytrain') {
    // Bold iconic TransLink "T" rail glyph
    const topW = radius * 1.08;
    const barT = radius * 0.3;
    const stemH = radius * 1.05;
    ctx.fillRect(-topW * 0.5, -stemH * 0.5, topW, barT);
    ctx.fillRect(-barT * 0.5, -stemH * 0.5, barT, stemH);
  }

  ctx.restore();
}

function speedLimitColor(limitKmh: number): string {
  if (limitKmh <= 30) return '#10b981';
  if (limitKmh <= 40) return '#38bdf8';
  if (limitKmh <= 50) return '#f59e0b';
  return '#f43f5e';
}

/**
 * Ultra-Clean GTA-Style Full-Screen Vancouver Map:
 * - Shows ONLY the pure map canvas (zero header bar, zero legend, zero search bar, zero zoom buttons, zero bottom text bar).
 * - Smooth cursor-centered mouse wheel zoom, drag pan, and two-finger pinch zoom.
 * - Ready for future circular POI dots (MapPoiDot).
 * - Temporary floating [傳送] button appears when a map coordinate is selected for quick testing.
 * - Optional temporary [已載入資料] toggle renders speed limits, turn restrictions, traffic signals, etc. on demand.
 */
export const WorldMapModal: React.FC = () => {
  const show = useGameStore((s) => s.showWorldMapModal);
  const setShow = useGameStore((s) => s.setShowWorldMapModal);
  const controlMode = useGameStore((s) => s.controlMode);
  const activeMap = useGameStore((s) => s.activeMap);
  const telemetry = useGameStore((s) => s.telemetry);
  const activeRoute = useGameStore((s) => s.activeRoute);
  const setRouteDestination = useGameStore((s) => s.setRouteDestination);
  const clearRoute = useGameStore((s) => s.clearRoute);
  const teleportPlayer = useGameStore((s) => s.teleportPlayer);
  const dataOverlayLayers = useGameStore((s) => s.dataOverlayLayers);
  const showTrafficDataPanel = useGameStore((s) => s.showTrafficDataPanel);
  const toggleTrafficDataPanel = useGameStore((s) => s.toggleTrafficDataPanel);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [clickedPin, setClickedPin] = useState<Vec2 | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 1280, h: 720 });

  const bounds = useMemo(() => {
    let minX = -120,
      maxX = 120,
      minZ = -105,
      maxZ = 175;
    if (activeMap.roads.length > 0) {
      minX = Infinity;
      maxX = -Infinity;
      minZ = Infinity;
      maxZ = -Infinity;
      for (const r of activeMap.roads) {
        for (const p of r.points) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
      }
      const pad = Math.max(48, (maxX - minX) * 0.03);
      minX -= pad;
      maxX += pad;
      minZ -= pad;
      maxZ += pad;
    }
    const w = Math.max(120, maxX - minX);
    const h = Math.max(120, maxZ - minZ);
    return { minX, minZ, maxX, maxZ, w, h, cx: minX + w / 2, cz: minZ + h / 2 };
  }, [activeMap]);

  const [zoom, setZoom] = useState<number>(1);
  const [center, setCenter] = useState<Vec2>({ x: 0, z: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [bldgTileTick, setBldgTileTick] = useState(0);
  const [zoningTick, setZoningTick] = useState(0);

  useEffect(() => {
    void ensureVancouverZoningLoaded();
    return subscribeZoningUpdates(() => setZoningTick((t) => t + 1));
  }, []);

  const dragRef = useRef({
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startCenter: { x: 0, z: 0 },
  });

  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);

  const clampCenter = useCallback(
    (c: Vec2, zLevel: number): Vec2 => {
      if (zLevel <= 1.01) return { x: bounds.cx, z: bounds.cz };
      const halfW = bounds.w / (2 * zLevel);
      const halfH = bounds.h / (2 * zLevel);
      const padX = bounds.w * 0.14;
      const padZ = bounds.h * 0.14;
      return {
        x: Math.max(bounds.minX + halfW - padX, Math.min(bounds.maxX - halfW + padX, c.x)),
        z: Math.max(bounds.minZ + halfH - padZ, Math.min(bounds.maxZ - halfH + padZ, c.z)),
      };
    },
    [bounds]
  );

  useEffect(() => {
    if (!show) return;
    const measure = () => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
      }
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [show]);

  useEffect(() => {
    if (!show) return;
    const initialZoom = bounds.w > 6000 ? 4.4 : 1.0;
    setZoom(initialZoom);
    setCenter(clampCenter({ x: telemetry.x, z: telemetry.z }, initialZoom));
  }, [show, bounds.w, clampCenter]);

  const baseScale = useMemo(() => {
    return Math.min(canvasSize.w / bounds.w, canvasSize.h / bounds.h) * 0.96;
  }, [canvasSize, bounds]);

  const pxPerMeter = baseScale * zoom;

  const worldToScreen = useCallback(
    (wx: number, wz: number): [number, number] => [
      canvasSize.w * 0.5 + (wx - center.x) * pxPerMeter,
      canvasSize.h * 0.5 + (wz - center.z) * pxPerMeter,
    ],
    [canvasSize, center, pxPerMeter]
  );

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Vec2 | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: center.x + (sx - canvasSize.w * 0.5) / pxPerMeter,
        z: center.z + (sy - canvasSize.h * 0.5) / pxPerMeter,
      };
    },
    [canvasSize, center, pxPerMeter]
  );

  const applyZoom = useCallback(
    (factor: number, focusWorld?: Vec2) => {
      setZoom((prevZoom) => {
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prevZoom * factor));
        if (Math.abs(nextZoom - prevZoom) < 1e-4) return prevZoom;
        if (focusWorld) {
          const ratio = prevZoom / nextZoom;
          setCenter((prevC) =>
            clampCenter(
              {
                x: focusWorld.x + (prevC.x - focusWorld.x) * ratio,
                z: focusWorld.z + (prevC.z - focusWorld.z) * ratio,
              },
              nextZoom
            )
          );
        } else {
          setCenter((prevC) => clampCenter(prevC, nextZoom));
        }
        return nextZoom;
      });
    },
    [clampCenter]
  );

  // Smooth Cursor-Centered Mouse Wheel Zoom
  useEffect(() => {
    if (!show) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const focus = clientToWorld(e.clientX, e.clientY);
      const speed = Math.min(1.45, Math.max(1.12, 1 + Math.abs(e.deltaY) * 0.0022));
      const factor = e.deltaY < 0 ? speed : 1 / speed;
      applyZoom(factor, focus ?? undefined);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [show, clientToWorld, applyZoom]);

  const envPolygons = useMemo(() => {
    return {
      water: projectGeoPolygons(VANCOUVER_WATER_BODIES, activeMap.origin),
      parks: projectGeoPolygons(VANCOUVER_PARKS, activeMap.origin),
      beaches: projectGeoPolygons(VANCOUVER_BEACHES, activeMap.origin),
    };
  }, [activeMap.origin]);

  const hospitalPois = useMemo<MapPoiDot[]>(() => {
    return getProjectedHospitals(activeMap.origin)
      .filter((h) => h.inCity)
      .map((h) => ({
        id: h.id,
        x: h.x,
        z: h.z,
        color: h.medicalType === 'hospital' ? '#dc2626' : '#e11d48',
        icon: 'hospital',
        label: h.shortName,
      }));
  }, [activeMap.origin]);

  const skytrainNet = useMemo(
    () => getProjectedSkyTrainNetwork(activeMap.origin),
    [activeMap.origin]
  );

  const skytrainPois = useMemo<MapPoiDot[]>(() => {
    return skytrainNet.stations.map((st) => ({
      id: st.id,
      x: st.x,
      z: st.z,
      color: SKYTRAIN_LINES[st.lines[0]].color,
      secondaryColor: st.lines[1] ? SKYTRAIN_LINES[st.lines[1]].color : undefined,
      icon: 'skytrain',
      label: st.nameEn,
    }));
  }, [skytrainNet]);

  // High-FPS GTA Tactical Cartography Canvas Render (+ Optional Temporary Data Inspector Overlays)
  useEffect(() => {
    if (!show) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = canvasSize.w;
    const H = canvasSize.h;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Rich dark GTA tactical land canvas
    ctx.fillStyle = '#151b24';
    ctx.fillRect(0, 0, W, H);

    const viewMinX = center.x - (W * 0.56) / pxPerMeter;
    const viewMaxX = center.x + (W * 0.56) / pxPerMeter;
    const viewMinZ = center.z - (H * 0.56) / pxPerMeter;
    const viewMaxZ = center.z + (H * 0.56) / pxPerMeter;
    const viewMetersW = viewMaxX - viewMinX;

    // 1. Water & Beaches (Pre-populated parks removed; empty array ready for full Vancouver Parks dataset)
    const drawPolys = (
      polys: typeof envPolygons.water,
      fill: string,
      stroke: string,
      lineW: number
    ) => {
      if (polys.length === 0) return;
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineW;
      for (const poly of polys) {
        if (poly.points.length < 3) continue;
        ctx.beginPath();
        poly.points.forEach((p, idx) => {
          const [sx, sy] = worldToScreen(p.x, p.z);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    };

    drawPolys(envPolygons.parks, '#1e5c3e', '#2d8a5e', 1.1);
    drawPolys(envPolygons.beaches, '#8c7a5d', '#a89472', 0.9);
    drawPolys(envPolygons.water, '#0d4a73', '#237db8', 1.5);

    // 1.5. Optional City of Vancouver Official Zoning Districts Land-Use Color Overlay
    if (dataOverlayLayers.zoning) {
      const zPolys = queryZoningPolygonsInBounds(
        viewMinX,
        viewMinZ,
        viewMaxX,
        viewMaxZ,
        activeMap.origin
      );
      ctx.save();
      for (let i = 0; i < zPolys.length; i++) {
        const { poly, offsetX, offsetZ } = zPolys[i];
        const ring = poly.ring;
        if (ring.length < 6) continue;
        const color = LAND_USE_META[poly.kind].mapColor;
        ctx.beginPath();
        for (let k = 0; k < ring.length; k += 2) {
          const [sx, sy] = worldToScreen(ring[k] + offsetX, ring[k + 1] + offsetZ);
          if (k === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.globalAlpha = 0.7;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.0;
        ctx.stroke();

        // Crisp district code label when polygon spans >= 56px on screen
        const pw = (poly.maxX - poly.minX) * pxPerMeter;
        const ph = (poly.maxZ - poly.minZ) * pxPerMeter;
        if (pw >= 56 && ph >= 28) {
          const [cxS, cyS] = worldToScreen(
            (poly.minX + poly.maxX) * 0.5 + offsetX,
            (poly.minZ + poly.maxZ) * 0.5 + offsetZ
          );
          ctx.globalAlpha = 0.92;
          ctx.font = 'bold 10px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#090d14';
          ctx.fillText(poly.district, cxS + 1, cyS + 1);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(poly.district, cxS, cyS);
        }
      }
      ctx.restore();
    }

    // 2. Real Building Footprints (streamed cleanly when zoomed in < 3.6km)
    if (viewMetersW < 3600 && activeMap.id === 'vancouver-city-full') {
      ensureBuildingTilesForBounds(viewMinX, viewMinZ, viewMaxX, viewMaxZ).then((loadedNew) => {
        if (loadedNew) setBldgTileTick((t) => t + 1);
      });
      const tileBldgs = queryLoadedBuildingAABBs(viewMinX, viewMinZ, viewMaxX, viewMaxZ, activeMap.origin);
      if (tileBldgs.length > 0) {
        ctx.fillStyle = '#222c3a';
        ctx.strokeStyle = '#314054';
        ctx.lineWidth = 0.6;
        const strokeDetail = viewMetersW < 1200;
        for (let i = 0; i < tileBldgs.length; i++) {
          const b = tileBldgs[i];
          const bw = b.halfW * 2 * pxPerMeter;
          const bh = b.halfD * 2 * pxPerMeter;
          if (bw < 0.7 && bh < 0.7) continue;
          if (Math.abs(b.rotY) > 0.015) {
            const [scx, scy] = worldToScreen(b.cx, b.cz);
            ctx.save();
            ctx.translate(scx, scy);
            ctx.rotate(-b.rotY);
            ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
            if (strokeDetail) ctx.strokeRect(-bw * 0.5, -bh * 0.5, bw, bh);
            ctx.restore();
          } else {
            const [sx0, sy0] = worldToScreen(b.minX, b.minZ);
            ctx.fillRect(sx0, sy0, bw, bh);
            if (strokeDetail) ctx.strokeRect(sx0, sy0, bw, bh);
          }
        }
      }
    }

    // 3. Crisp Two-Pass GTA Road & Bridge Network
    const roadInView = (r: (typeof activeMap.roads)[0]) => {
      const pts = r.points;
      if (pts.length < 2) return false;
      const p0 = pts[0];
      const pLast = pts[pts.length - 1];
      return !(
        Math.max(p0.x, pLast.x) < viewMinX ||
        Math.min(p0.x, pLast.x) > viewMaxX ||
        Math.max(p0.z, pLast.z) < viewMinZ ||
        Math.min(p0.z, pLast.z) > viewMaxZ
      );
    };

    const drawRoadLayer = (
      predicate: (r: (typeof activeMap.roads)[0]) => boolean,
      color: string,
      widthPx: number
    ) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = widthPx;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < activeMap.roads.length; i++) {
        const r = activeMap.roads[i];
        if (!predicate(r) || !roadInView(r)) continue;
        const pts = r.points;
        const [sx0, sy0] = worldToScreen(pts[0].x, pts[0].z);
        ctx.moveTo(sx0, sy0);
        for (let k = 1; k < pts.length; k++) {
          const [sx, sy] = worldToScreen(pts[k].x, pts[k].z);
          ctx.lineTo(sx, sy);
        }
      }
      ctx.stroke();
    };

    const resW = Math.max(0.85, Math.min(5.2, 4.0 * pxPerMeter));
    const colW = Math.max(1.3, Math.min(6.8, 5.4 * pxPerMeter));
    const artW = Math.max(2.1, Math.min(10.8, 8.8 * pxPerMeter));

    // Base road network (with dark casing on arterials & bridges for crisp GTA contrast!)
    drawRoadLayer((r) => !r.bridge && r.highway === 'residential', '#394557', resW);
    drawRoadLayer((r) => !r.bridge && (r.highway === 'tertiary' || r.highway === 'oneway'), '#55657b', colW);
    drawRoadLayer((r) => !r.bridge && (r.highway === 'primary' || r.highway === 'secondary'), '#090d14', artW + 2.0);
    drawRoadLayer((r) => !r.bridge && (r.highway === 'primary' || r.highway === 'secondary'), '#8496ad', artW);
    drawRoadLayer((r) => Boolean(r.bridge), '#070a10', artW + 3.0);
    drawRoadLayer(
      (r) => Boolean(r.bridge),
      dataOverlayLayers.bridges ? '#a78bfa' : '#d6e0ec',
      artW
    );

    // ─── OPTIONAL TEMPORARY LOADED-DATA INSPECTION OVERLAYS (OFF BY DEFAULT!) ───
    if (dataOverlayLayers.speedLimits) {
      drawRoadLayer((r) => r.speedLimitKmh <= 30, speedLimitColor(30), Math.max(resW, 2.0));
      drawRoadLayer((r) => r.speedLimitKmh > 30 && r.speedLimitKmh <= 40, speedLimitColor(40), Math.max(colW, 2.4));
      drawRoadLayer((r) => r.speedLimitKmh > 40 && r.speedLimitKmh <= 50, speedLimitColor(50), Math.max(colW, 2.6));
      drawRoadLayer((r) => r.speedLimitKmh > 50, speedLimitColor(60), Math.max(artW, 3.2));

      if (viewMetersW < 2600) {
        let badgeCount = 0;
        ctx.font = '800 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < activeMap.roads.length && badgeCount < 90; i += 3) {
          const r = activeMap.roads[i];
          if (!roadInView(r)) continue;
          const mid = r.points[Math.floor(r.points.length / 2)];
          const [sx, sy] = worldToScreen(mid.x, mid.z);
          if (sx < 16 || sx > W - 16 || sy < 16 || sy > H - 16) continue;
          const col = speedLimitColor(r.speedLimitKmh);
          ctx.fillStyle = '#090d14';
          ctx.fillRect(sx - 10, sy - 6.5, 20, 13);
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.2;
          ctx.strokeRect(sx - 10, sy - 6.5, 20, 13);
          ctx.fillStyle = col;
          ctx.fillText(String(r.speedLimitKmh), sx, sy + 0.5);
          badgeCount++;
        }
      }
    }

    if (dataOverlayLayers.oneway) {
      drawRoadLayer((r) => r.oneway, '#22d3ee', Math.max(colW * 0.9, 2.2));
      if (viewMetersW < 2600) {
        ctx.fillStyle = '#ffffff';
        let arrows = 0;
        for (let i = 0; i < activeMap.roads.length && arrows < 120; i++) {
          const r = activeMap.roads[i];
          if (!r.oneway || !roadInView(r)) continue;
          const p0 = r.points[0];
          const p1 = r.points[r.points.length - 1];
          const [sx, sy] = worldToScreen((p0.x + p1.x) * 0.5, (p0.z + p1.z) * 0.5);
          if (sx < 10 || sx > W - 10 || sy < 10 || sy > H - 10) continue;
          const ang = Math.atan2(p1.z - p0.z, p1.x - p0.x);
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.moveTo(5, 0);
          ctx.lineTo(-3, -3);
          ctx.lineTo(-3, 3);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          arrows++;
        }
      }
    }

    if (dataOverlayLayers.bikeways && activeMap.bikewayLines) {
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = Math.max(1.6, Math.min(3.5, 2.2 * pxPerMeter));
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < activeMap.bikewayLines.length; i++) {
        const bl = activeMap.bikewayLines[i];
        if (bl.points.length < 2) continue;
        const [sx0, sy0] = worldToScreen(bl.points[0].x, bl.points[0].z);
        ctx.moveTo(sx0, sy0);
        for (let k = 1; k < bl.points.length; k++) {
          const [sx, sy] = worldToScreen(bl.points[k].x, bl.points[k].z);
          ctx.lineTo(sx, sy);
        }
      }
      ctx.stroke();
    }

    if (dataOverlayLayers.crosswalks && activeMap.crosswalks) {
      ctx.fillStyle = '#38bdf8';
      for (let i = 0; i < activeMap.crosswalks.length; i++) {
        const cw = activeMap.crosswalks[i];
        if (cw.x < viewMinX || cw.x > viewMaxX || cw.z < viewMinZ || cw.z > viewMaxZ) continue;
        const [sx, sy] = worldToScreen(cw.x, cw.z);
        ctx.beginPath();
        ctx.arc(sx, sy, 3.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (dataOverlayLayers.stopSigns || dataOverlayLayers.trafficSignals || dataOverlayLayers.turnRestrictions) {
      for (let i = 0; i < activeMap.intersections.length; i++) {
        const inter = activeMap.intersections[i];
        if (inter.x < viewMinX || inter.x > viewMaxX || inter.z < viewMinZ || inter.z > viewMaxZ) {
          continue;
        }
        const [sx, sy] = worldToScreen(inter.x, inter.z);

        if (
          dataOverlayLayers.stopSigns &&
          (inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop')
        ) {
          ctx.beginPath();
          ctx.arc(sx, sy, inter.controlType === 'all_way_stop' ? 3.2 : 2.3, 0, Math.PI * 2);
          ctx.fillStyle = inter.controlType === 'all_way_stop' ? '#ef4444' : '#f97316';
          ctx.fill();
        }

        if (
          dataOverlayLayers.trafficSignals &&
          (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal')
        ) {
          ctx.beginPath();
          ctx.arc(sx, sy, inter.controlType === 'traffic_signal' ? 4.2 : 3.2, 0, Math.PI * 2);
          ctx.fillStyle = inter.controlType === 'traffic_signal' ? '#22c55e' : '#06b6d4';
          ctx.fill();
          ctx.strokeStyle = '#090d14';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        if (dataOverlayLayers.turnRestrictions) {
          const hasLeft = Boolean(inter.leftRestrictions && Object.keys(inter.leftRestrictions).length > 0);
          const hasRight = Boolean(inter.rightRestrictions && Object.keys(inter.rightRestrictions).length > 0);
          if (hasLeft || hasRight) {
            ctx.beginPath();
            ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
            ctx.fillStyle = hasLeft && hasRight ? '#ec4899' : hasLeft ? '#f43f5e' : '#fb923c';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.4;
            ctx.stroke();

            if (viewMetersW < 2400) {
              const tag = hasLeft && hasRight ? '禁左右' : hasLeft ? '禁左' : '禁右';
              ctx.font = '800 9px system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.strokeStyle = 'rgba(0,0,0,0.9)';
              ctx.lineWidth = 2.5;
              ctx.strokeText(tag, sx, sy - 8);
              ctx.fillStyle = '#ffe4e6';
              ctx.fillText(tag, sx, sy - 8);
            }
          }
        }
      }
    }

    // 3b. Vancouver-Only SkyTrain Guideway Track Lines (Expo / Millennium / Canada Lines ending at Vancouver Termini)
    for (const line of skytrainNet.lines) {
      if (line.points.length < 2) continue;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      line.points.forEach((p, idx) => {
        const [sx, sy] = worldToScreen(p.x, p.z);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.strokeStyle = 'rgba(7, 10, 18, 0.85)';
      ctx.lineWidth = dataOverlayLayers.skytrain ? 6.5 : 4.5;
      ctx.stroke();

      ctx.strokeStyle = line.meta.color;
      ctx.lineWidth = dataOverlayLayers.skytrain ? 3.8 : 2.3;
      ctx.stroke();
    }

    // 4. Large Iconic Circular POI Dots Layer (Hospitals + SkyTrain Stations + Future Locations!)
    const allPois = [...skytrainPois, ...hospitalPois, ...FUTURE_POI_DOTS];
    if (allPois.length > 0) {
      for (const poi of allPois) {
        if (poi.x < viewMinX || poi.x > viewMaxX || poi.z < viewMinZ || poi.z > viewMaxZ) continue;
        const [sx, sy] = worldToScreen(poi.x, poi.z);
        const isHighlighted =
          (poi.icon === 'hospital' && dataOverlayLayers.hospitals) ||
          (poi.icon === 'skytrain' && dataOverlayLayers.skytrain);
        const dotR =
          poi.icon === 'hospital'
            ? isHighlighted
              ? 13.5
              : 11.5
            : isHighlighted
              ? 12.5
              : 10.2;

        drawLargeIconPoiDot(ctx, sx, sy, dotR, poi);

        const showLabel = isHighlighted || viewMetersW < 5200;
        if (showLabel && poi.label) {
          ctx.font = '800 10.5px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = 'rgba(10, 14, 22, 0.94)';
          ctx.lineWidth = 3.2;
          ctx.strokeText(poi.label, sx, sy - dotR - 8);
          ctx.fillStyle = poi.icon === 'hospital' ? '#fecdd3' : '#e0f2fe';
          ctx.fillText(poi.label, sx, sy - dotR - 8);
        }
      }
    }

    // 5. Crisp Haloed Street Name Labels when zoomed in
    if (viewMetersW < 2800) {
      let drawn = 0;
      const seenNames = new Set<string>();
      ctx.font = '700 10.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < activeMap.intersections.length && drawn < 38; i += 2) {
        const inter = activeMap.intersections[i];
        if (inter.x < viewMinX || inter.x > viewMaxX || inter.z < viewMinZ || inter.z > viewMaxZ) continue;
        const label = inter.streetNames[0];
        if (!label || seenNames.has(label)) continue;
        seenNames.add(label);
        const [sx, sy] = worldToScreen(inter.x, inter.z);
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.92)';
        ctx.lineWidth = 3;
        ctx.strokeText(label, sx, sy - 6);
        ctx.fillStyle = 'rgba(241, 245, 249, 0.92)';
        ctx.fillText(label, sx, sy - 6);
        drawn++;
      }
    }

    // 6. Fixed Neon Purple GPS Navigation Route & Waypoint Dot
    if (activeRoute && activeRoute.points.length >= 2) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      activeRoute.points.forEach((p, idx) => {
        const [sx, sy] = worldToScreen(p.x, p.z);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.strokeStyle = `${GPS_ROUTE_COLOR}55`;
      ctx.lineWidth = 10.5;
      ctx.stroke();

      ctx.strokeStyle = GPS_ROUTE_COLOR;
      ctx.lineWidth = 4.2;
      ctx.stroke();

      const [dx, dy] = worldToScreen(activeRoute.destination.x, activeRoute.destination.z);
      ctx.beginPath();
      ctx.arc(dx, dy, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = GPS_ROUTE_COLOR;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    } else if (clickedPin) {
      const [dx, dy] = worldToScreen(clickedPin.x, clickedPin.z);
      ctx.beginPath();
      ctx.arc(dx, dy, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = GPS_ROUTE_COLOR;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    // 7. Parked Personal Vehicle Marker when On Foot
    if (controlMode === 'on_foot') {
      const [vx, vy] = worldToScreen(telemetry.vehicleX, telemetry.vehicleZ);
      ctx.save();
      ctx.translate(vx, vy);
      ctx.rotate(-telemetry.vehicleRotY);
      ctx.fillStyle = '#38bdf8';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.fillRect(-4.5, -6.5, 9, 13);
      ctx.strokeRect(-4.5, -6.5, 9, 13);
      ctx.restore();
    }

    // 8. Crisp GTA White Player Arrow
    const [px, py] = worldToScreen(telemetry.x, telemetry.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-telemetry.headingYaw);
    ctx.beginPath();
    ctx.moveTo(0, -10.5);
    ctx.lineTo(7.2, 7.8);
    ctx.lineTo(0, 3.6);
    ctx.lineTo(-7.2, 7.8);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#090d14';
    ctx.lineWidth = 2.0;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }, [
    show,
    canvasSize,
    activeMap,
    center,
    pxPerMeter,
    worldToScreen,
    activeRoute,
    clickedPin,
    controlMode,
    telemetry.x,
    telemetry.z,
    telemetry.headingYaw,
    telemetry.vehicleX,
    telemetry.vehicleZ,
    telemetry.vehicleRotY,
    bldgTileTick,
    zoningTick,
    envPolygons,
    hospitalPois,
    skytrainNet,
    skytrainPois,
    dataOverlayLayers,
  ]);

  if (!show) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCenter: { ...center },
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startClientX;
    const dy = e.clientY - dragRef.current.startClientY;
    if (Math.hypot(dx, dy) > 5) dragRef.current.moved = true;
    if (!dragRef.current.moved) return;

    const nx = dragRef.current.startCenter.x - dx / pxPerMeter;
    const nz = dragRef.current.startCenter.z - dy / pxPerMeter;
    setCenter(clampCenter({ x: nx, z: nz }, zoom));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (!wasMoved) {
      const hit = clientToWorld(e.clientX, e.clientY);
      if (!hit) return;
      setClickedPin(hit);
      setRouteDestination(hit, '標記點');
    }
  };

  // Touch pinch-to-zoom support for mobile/tablet without zoom buttons!
  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      pinchRef.current = {
        dist: Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY),
        midX: (t0.clientX + t1.clientX) * 0.5,
        midY: (t0.clientY + t1.clientY) * 0.5,
      };
      dragRef.current.active = false;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 2 && pinchRef.current) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      if (pinchRef.current.dist > 10) {
        const factor = dist / pinchRef.current.dist;
        const midX = (t0.clientX + t1.clientX) * 0.5;
        const midY = (t0.clientY + t1.clientY) * 0.5;
        const focus = clientToWorld(midX, midY);
        applyZoom(factor, focus ?? undefined);
      }
      pinchRef.current = {
        dist,
        midX: (t0.clientX + t1.clientX) * 0.5,
        midY: (t0.clientY + t1.clientY) * 0.5,
      };
    }
  };

  const handleTouchEnd = () => {
    pinchRef.current = null;
  };

  const activeTarget = clickedPin || activeRoute?.destination;
  const activeLayerCount = Object.values(dataOverlayLayers).filter(Boolean).length;

  const handleTeleport = () => {
    if (!activeTarget) return;
    if (controlMode === 'on_foot') {
      teleportPlayer(activeTarget.x, activeTarget.z, undefined, true);
    } else {
      const snapped = snapToNearestRoadLane(activeTarget.x, activeTarget.z, activeMap);
      teleportPlayer(snapped.x, snapped.z, snapped.rotationY, false);
    }
    setShow(false);
  };

  return (
    <div ref={containerRef} className="fixed inset-0 z-50 bg-[#151b24] overflow-hidden select-none">
      {/* Pure Full-Screen Interactive Map Canvas */}
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className={`w-full h-full block select-none touch-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-crosshair'
        }`}
      />

      {/* Minimal Top-Left Temporary Data Inspector Button */}
      <button
        onClick={toggleTrafficDataPanel}
        className={`fixed top-4 left-4 z-20 h-9 px-3 rounded bg-black/70 hover:bg-black/90 border backdrop-blur-md text-xs font-bold flex items-center gap-1.5 shadow-xl transition ${
          showTrafficDataPanel || activeLayerCount > 0
            ? 'border-cyan-400 text-cyan-300'
            : 'border-white/20 text-white/90'
        }`}
        title="暫時測試：顯示所有已載入的道路限速／禁止轉向／紅綠燈等資料"
      >
        <Database className="w-3.5 h-3.5" />
        <span>已載入資料</span>
        {activeLayerCount > 0 && (
          <span className="px-1.5 rounded bg-cyan-400 text-slate-950 font-mono text-[10px] font-black">
            {activeLayerCount}
          </span>
        )}
      </button>

      {/* Minimal Top-Right Close Button */}
      <button
        onClick={() => setShow(false)}
        aria-label="關閉地圖"
        className="fixed top-4 right-4 z-20 w-9 h-9 rounded bg-black/70 hover:bg-black/90 border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-md transition"
      >
        <X className="w-4 h-4" />
      </button>

      {/* Temporary Floating Teleport Action (ONLY appears when a spot is selected for testing) */}
      {activeTarget && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2">
          <button
            onClick={handleTeleport}
            className="px-5 py-2.5 rounded bg-white hover:bg-zinc-200 text-black text-xs font-black tracking-wide shadow-[0_12px_36px_rgba(0,0,0,0.85)] flex items-center gap-1.5 transition"
          >
            <MapPin className="w-4 h-4 text-fuchsia-600" />
            <span>傳送</span>
          </button>
          <button
            onClick={() => {
              clearRoute();
              setClickedPin(null);
            }}
            aria-label="清除標記"
            className="w-9 h-9 rounded bg-black/75 hover:bg-black border border-white/20 text-zinc-300 hover:text-white flex items-center justify-center shadow-xl transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
