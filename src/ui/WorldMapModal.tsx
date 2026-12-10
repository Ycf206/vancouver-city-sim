import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  LocateFixed,
  Map as MapIcon,
  Maximize,
  Navigation,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { liveWorldRefs, snapToNearestRoadLane, useGameStore } from '../store/useGameStore';
import { Vec2 } from '../types/map';
import {
  projectGeoPolygons,
  VANCOUVER_PARKS,
  VANCOUVER_WATER_BODIES,
} from '../world/data/vancouverWaterParks';
import { ensureBuildingTilesForBounds, queryLoadedBuildingAABBs } from '../world/environment/Buildings3D';
import { AddressSearchBar } from './AddressSearchBar';

const ROUTE_COLORS: Array<{ hex: '#d946ef' | '#22d3ee' | '#facc15'; label: string }> = [
  { hex: '#d946ef', label: '霓虹紫' },
  { hex: '#22d3ee', label: '極光青藍' },
  { hex: '#facc15', label: '黃金路線' },
];

const MIN_ZOOM = 1;
const MAX_ZOOM = 22;

function drawOctagon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + Math.PI / 8;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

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
  const routeColor = useGameStore((s) => s.settings.routeColor);
  const updateSettings = useGameStore((s) => s.updateSettings);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [clickedPin, setClickedPin] = useState<Vec2 | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 960, h: 600 });

  // Compute full City of Vancouver bounds cleanly
  const bounds = useMemo(() => {
    let minX = -120, maxX = 120, minZ = -105, maxZ = 175;
    if (activeMap.roads.length > 0) {
      minX = Infinity; maxX = -Infinity; minZ = Infinity; maxZ = -Infinity;
      for (const r of activeMap.roads) {
        for (const p of r.points) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
      }
      const pad = Math.max(48, (maxX - minX) * 0.03);
      minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
    }
    const w = Math.max(120, maxX - minX);
    const h = Math.max(120, maxZ - minZ);
    return { minX, minZ, maxX, maxZ, w, h, cx: minX + w / 2, cz: minZ + h / 2 };
  }, [activeMap]);

  const [zoom, setZoom] = useState<number>(1);
  const [center, setCenter] = useState<Vec2>({ x: 0, z: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [bldgTileTick, setBldgTileTick] = useState(0);

  const dragRef = useRef({
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startCenter: { x: 0, z: 0 },
  });

  const clampCenter = useCallback(
    (c: Vec2, zLevel: number): Vec2 => {
      if (zLevel <= 1.01) return { x: bounds.cx, z: bounds.cz };
      const halfW = bounds.w / (2 * zLevel);
      const halfH = bounds.h / (2 * zLevel);
      const padX = bounds.w * 0.12;
      const padZ = bounds.h * 0.12;
      return {
        x: Math.max(bounds.minX + halfW - padX, Math.min(bounds.maxX - halfW + padX, c.x)),
        z: Math.max(bounds.minZ + halfH - padZ, Math.min(bounds.maxZ - halfH + padZ, c.z)),
      };
    },
    [bounds]
  );

  // Measure canvas container cleanly on open & resize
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

  // Reset default zoom centered cleanly on player when opening modal
  useEffect(() => {
    if (!show) return;
    const defaultZ = bounds.w > 6000 ? 5.5 : bounds.w > 900 ? 2.4 : 1;
    setZoom(defaultZ);
    setCenter(
      defaultZ > 1
        ? clampCenter({ x: liveWorldRefs.playerPos.x, z: liveWorldRefs.playerPos.z }, defaultZ)
        : { x: bounds.cx, z: bounds.cz }
    );
  }, [show, activeMap.id, bounds, clampCenter]);

  // Compute exact world-to-screen mapping (uniform scale preserving true 1:1 aspect ratio!)
  const baseScale = Math.min(canvasSize.w / bounds.w, canvasSize.h / bounds.h);
  const pxPerMeter = baseScale * zoom;

  const worldToScreen = useCallback(
    (wx: number, wz: number): [number, number] => [
      canvasSize.w / 2 + (wx - center.x) * pxPerMeter,
      canvasSize.h / 2 + (wz - center.z) * pxPerMeter,
    ],
    [canvasSize.w, canvasSize.h, center.x, center.z, pxPerMeter]
  );

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Vec2 | null => {
      const cv = canvasRef.current;
      if (!cv) return null;
      const rect = cv.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: center.x + (sx - rect.width / 2) / pxPerMeter,
        z: center.z + (sy - rect.height / 2) / pxPerMeter,
      };
    },
    [center.x, center.z, pxPerMeter]
  );

  const applyZoom = useCallback(
    (factor: number, focusWorld?: Vec2) => {
      setZoom((prevZoom) => {
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((prevZoom * factor).toFixed(3))));
        if (Math.abs(nextZoom - prevZoom) < 0.001) return prevZoom;
        setCenter((prevCenter) => {
          if (nextZoom <= 1.01) return { x: bounds.cx, z: bounds.cz };
          if (focusWorld) {
            const ratio = prevZoom / nextZoom;
            return clampCenter(
              {
                x: focusWorld.x + (prevCenter.x - focusWorld.x) * ratio,
                z: focusWorld.z + (prevCenter.z - focusWorld.z) * ratio,
              },
              nextZoom
            );
          }
          return clampCenter(prevCenter, nextZoom);
        });
        return nextZoom;
      });
    },
    [bounds.cx, bounds.cz, clampCenter]
  );

  // Smooth non-passive mouse-wheel zoom toward cursor!
  useEffect(() => {
    if (!show) return;
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const focus = clientToWorld(e.clientX, e.clientY);
      applyZoom(e.deltaY < 0 ? 1.26 : 1 / 1.26, focus ?? undefined);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [show, clientToWorld, applyZoom]);

  const envPolygons = useMemo(() => {
    if (activeMap.id !== 'vancouver-city-full' && activeMap.roads.length <= 260) {
      return { water: [], parks: [] };
    }
    return {
      water: projectGeoPolygons(VANCOUVER_WATER_BODIES, activeMap.origin),
      parks: projectGeoPolygons(VANCOUVER_PARKS, activeMap.origin),
    };
  }, [activeMap.id, activeMap.origin, activeMap.roads.length]);

  // High-speed 60 FPS DPR-scaled Canvas Renderer for ALL 17,858 City of Vancouver streets!
  useEffect(() => {
    if (!show) return;
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = canvasSize.w;
    const H = canvasSize.h;
    if (cv.width !== Math.floor(W * dpr) || cv.height !== Math.floor(H * dpr)) {
      cv.width = Math.floor(W * dpr);
      cv.height = Math.floor(H * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background ocean/dark map canvas
    ctx.fillStyle = '#09111f';
    ctx.fillRect(0, 0, W, H);

    // Visible world bounds for instant viewport culling
    const viewMinX = center.x - W / (2 * pxPerMeter) - 80;
    const viewMaxX = center.x + W / (2 * pxPerMeter) + 80;
    const viewMinZ = center.z - H / (2 * pxPerMeter) - 80;
    const viewMaxZ = center.z + H / (2 * pxPerMeter) + 80;
    const viewMetersW = W / pxPerMeter;

    // Subtle Grid
    const gridStep = viewMetersW > 5000 ? 1000 : viewMetersW > 1500 ? 250 : 50;
    ctx.strokeStyle = '#142033';
    ctx.lineWidth = 1;
    const startGx = Math.floor(viewMinX / gridStep) * gridStep;
    const startGz = Math.floor(viewMinZ / gridStep) * gridStep;
    ctx.beginPath();
    for (let gx = startGx; gx <= viewMaxX; gx += gridStep) {
      const [sx] = worldToScreen(gx, 0);
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, H);
    }
    for (let gz = startGz; gz <= viewMaxZ; gz += gridStep) {
      const [, sy] = worldToScreen(0, gz);
      ctx.moveTo(0, sy);
      ctx.lineTo(W, sy);
    }
    ctx.stroke();

    // 0. Real Vancouver Waterways (False Creek, English Bay, Burrard Inlet, Fraser River) & Major Parks
    if (envPolygons.parks.length > 0) {
      ctx.fillStyle = '#0e2c22';
      ctx.strokeStyle = '#1c4d3d';
      ctx.lineWidth = 1;
      for (const pk of envPolygons.parks) {
        if (pk.points.length < 3) continue;
        ctx.beginPath();
        pk.points.forEach((p, idx) => {
          const [sx, sy] = worldToScreen(p.x, p.z);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    if (envPolygons.water.length > 0) {
      ctx.fillStyle = '#0b2545';
      ctx.strokeStyle = '#1d4f82';
      ctx.lineWidth = 1.2;
      for (const wb of envPolygons.water) {
        if (wb.points.length < 3) continue;
        ctx.beginPath();
        wb.points.forEach((p, idx) => {
          const [sx, sy] = worldToScreen(p.x, p.z);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 1. ALL 153,301 Real Oriented BuildingFootprint Buildings (streamed from 137 1km tiles when zoomed in < 3.4km!)
    if (viewMetersW < 3400) {
      if (activeMap.id === 'vancouver-city-full') {
        ensureBuildingTilesForBounds(viewMinX, viewMinZ, viewMaxX, viewMaxZ).then((loadedNew) => {
          if (loadedNew) setBldgTileTick((t) => t + 1);
        });
        const tileBldgs = queryLoadedBuildingAABBs(viewMinX, viewMinZ, viewMaxX, viewMaxZ);
        if (tileBldgs.length > 0) {
          ctx.fillStyle = '#1b2940';
          ctx.strokeStyle = '#2d4160';
          ctx.lineWidth = 0.65;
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
      } else if (activeMap.buildings.length > 0) {
        ctx.fillStyle = '#1b2940';
        ctx.strokeStyle = '#2d4160';
        ctx.lineWidth = 0.7;
        for (let i = 0; i < activeMap.buildings.length; i++) {
          const b = activeMap.buildings[i];
          const p0 = b.polygon[0];
          if (!p0 || p0.x < viewMinX || p0.x > viewMaxX || p0.z < viewMinZ || p0.z > viewMaxZ) continue;
          ctx.beginPath();
          for (let k = 0; k < b.polygon.length; k++) {
            const [sx, sy] = worldToScreen(b.polygon[k].x, b.polygon[k].z);
            if (k === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    // 2. Road Network (batched by class: Residential -> Collectors -> Arterials -> Real Green Bikeways!)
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
        if (!predicate(r)) continue;
        const pts = r.points;
        if (pts.length < 2) continue;
        const p0 = pts[0];
        const pLast = pts[pts.length - 1];
        if (
          Math.max(p0.x, pLast.x) < viewMinX ||
          Math.min(p0.x, pLast.x) > viewMaxX ||
          Math.max(p0.z, pLast.z) < viewMinZ ||
          Math.min(p0.z, pLast.z) > viewMaxZ
        ) {
          continue;
        }
        const [sx0, sy0] = worldToScreen(pts[0].x, pts[0].z);
        ctx.moveTo(sx0, sy0);
        for (let k = 1; k < pts.length; k++) {
          const [sx, sy] = worldToScreen(pts[k].x, pts[k].z);
          ctx.lineTo(sx, sy);
        }
      }
      ctx.stroke();
    };

    const resW = Math.max(0.8, Math.min(5.2, 4.0 * pxPerMeter));
    const colW = Math.max(1.2, Math.min(6.8, 5.4 * pxPerMeter));
    const artW = Math.max(1.9, Math.min(10.5, 8.8 * pxPerMeter));

    // Base road network (dimmed cleanly so official Vancouver Bikeways overlay pops like the OpenData map!)
    drawRoadLayer((r) => !r.bridge && r.highway === 'residential', '#263348', resW);
    drawRoadLayer((r) => !r.bridge && (r.highway === 'tertiary' || r.highway === 'oneway'), '#3b4c66', colW);
    drawRoadLayer((r) => !r.bridge && (r.highway === 'primary' || r.highway === 'secondary'), '#5c708a', artW);

    // Bridges & overpasses drawn cleanly on top of surface streets with dark casing
    drawRoadLayer((r) => Boolean(r.bridge), '#09111f', artW + 2.4);
    drawRoadLayer((r) => Boolean(r.bridge), '#7c93b0', artW);

    // Subtle yellow centerline on arterials when zoomed in
    if (viewMetersW < 2600) {
      drawRoadLayer(
        (r) => !r.oneway && (r.highway === 'primary' || r.highway === 'secondary'),
        'rgba(245, 158, 11, 0.5)',
        Math.max(0.8, 0.85 * pxPerMeter)
      );
    }

    // 2B. Official City of Vancouver Bikeways Overlay (unified crisp Vancouver green — no separate subtypes!)
    if (activeMap.bikewayLines && activeMap.bikewayLines.length > 0) {
      const bikeW = Math.max(1.85, Math.min(5.0, 2.7 * pxPerMeter + 1.25));
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = bikeW;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < activeMap.bikewayLines.length; i++) {
        const bw = activeMap.bikewayLines[i];
        if (bw.points.length < 2) continue;
        const p0 = bw.points[0];
        const pLast = bw.points[bw.points.length - 1];
        if (
          Math.max(p0.x, pLast.x) < viewMinX - 180 ||
          Math.min(p0.x, pLast.x) > viewMaxX + 180 ||
          Math.max(p0.z, pLast.z) < viewMinZ - 180 ||
          Math.min(p0.z, pLast.z) > viewMaxZ + 180
        ) {
          continue;
        }
        const [sx0, sy0] = worldToScreen(p0.x, p0.z);
        ctx.moveTo(sx0, sy0);
        for (let k = 1; k < bw.points.length; k++) {
          const [sx, sy] = worldToScreen(bw.points[k].x, bw.points[k].z);
          ctx.lineTo(sx, sy);
        }
      }
      ctx.stroke();
    } else {
      // Fallback for small preset/tester maps without separate bikewayLines
      drawRoadLayer((r) => r.cycleway === 'lane' || r.cycleway === 'protected', '#22c55e', Math.max(2.2, colW * 1.05));
    }

    // 3. Official Vancouver Marked Crosswalks — rendered as CRISP CIRCULAR POINT DOTS (NOT lines/bars!)
    if (viewMetersW < 4200 && activeMap.crosswalks?.length) {
      const dotR = Math.max(2.0, Math.min(4.0, viewMetersW > 2200 ? 2.2 : 3.2));
      for (let i = 0; i < activeMap.crosswalks.length; i++) {
        const cw = activeMap.crosswalks[i];
        if (cw.x < viewMinX || cw.x > viewMaxX || cw.z < viewMinZ || cw.z > viewMaxZ) continue;
        const [sx, sy] = worldToScreen(cw.x, cw.z);
        ctx.beginPath();
        ctx.arc(sx, sy, dotR, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }

    // 4. Intersections — SEPARATED visually: Traffic Signals (circles) vs Stop Signs (red octagons) + Turn Restrictions (⊘)!
    const showStops = viewMetersW < 2600;
    const showLabels = viewMetersW < 3800;
    let labelsDrawn = 0;

    for (let i = 0; i < activeMap.intersections.length; i++) {
      const inter = activeMap.intersections[i];
      if (inter.x < viewMinX || inter.x > viewMaxX || inter.z < viewMinZ || inter.z > viewMaxZ) continue;

      const isSig =
        inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal';
      const isStop =
        inter.controlType === 'all_way_stop' || inter.controlType === 'two_way_stop';
      const hasRestriction = Boolean(
        (inter.leftRestrictions && Object.keys(inter.leftRestrictions).length > 0) ||
          (inter.rightRestrictions && Object.keys(inter.rightRestrictions).length > 0)
      );

      if (isStop && !showStops) continue;
      const [sx, sy] = worldToScreen(inter.x, inter.z);

      if (isSig) {
        const sig = liveWorldRefs.signals.get(inter.id);
        const fill =
          sig?.ewAspect === 'green' || sig?.ewAspect === 'flashing_green'
            ? '#22c55e'
            : sig?.ewAspect === 'amber'
              ? '#f59e0b'
              : '#10b981'; // default traffic signal green glow when outside active 3D clock range
        const r = Math.max(2.6, Math.min(6.0, viewMetersW > 4500 ? 2.6 : 4.5));
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = hasRestriction ? '#facc15' : '#0b1220';
        ctx.lineWidth = hasRestriction ? 1.8 : 1.1;
        ctx.stroke();
      } else if (isStop) {
        // Distinct RED OCTAGON for STOP signs (completely separate from Traffic Lights!)
        const r = Math.max(2.6, Math.min(5.2, 3.8));
        drawOctagon(ctx, sx, sy, r);
        ctx.fillStyle = '#dc2626';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }

      if (hasRestriction && viewMetersW < 6500) {
        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('⊘', sx, sy - 7);
      }

      if (showLabels && labelsDrawn < 45 && (isSig || hasRestriction || viewMetersW < 750)) {
        if (isSig || hasRestriction || i % 3 === 0) {
          ctx.fillStyle = hasRestriction ? '#fde047' : '#e2e8f0';
          ctx.font = '600 10.5px system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(
            `${inter.streetNames[0]}${hasRestriction ? ' (禁轉)' : ''}`,
            sx + 7,
            sy - 4
          );
          labelsDrawn++;
        }
      }
    }

    // 5. Glowing GPS Navigation Route Line
    if (activeRoute && activeRoute.points.length >= 2) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      activeRoute.points.forEach((p, idx) => {
        const [sx, sy] = worldToScreen(p.x, p.z);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.strokeStyle = `${routeColor}55`;
      ctx.lineWidth = 11;
      ctx.stroke();

      ctx.strokeStyle = routeColor;
      ctx.lineWidth = 4.5;
      ctx.stroke();

      const [dx, dy] = worldToScreen(activeRoute.destination.x, activeRoute.destination.z);
      ctx.beginPath();
      ctx.arc(dx, dy, 7, 0, Math.PI * 2);
      ctx.fillStyle = routeColor;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    // 6. Live AI Cars
    ctx.fillStyle = '#facc15';
    for (const ai of liveWorldRefs.aiCars) {
      const [sx, sy] = worldToScreen(ai.x, ai.z);
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6b. Parked Personal Vehicle Marker (when player is exploring on foot)
    if (controlMode === 'on_foot') {
      const [vx, vy] = worldToScreen(telemetry.vehicleX, telemetry.vehicleZ);
      ctx.save();
      ctx.translate(vx, vy);
      ctx.rotate(-telemetry.vehicleRotY);
      ctx.fillStyle = '#0ea5e9';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.fillRect(-5, -7, 10, 14);
      ctx.strokeRect(-5, -7, 10, 14);
      ctx.restore();
    }

    // 7. Active Player Arrow (Teal when walking on foot, Sky Blue when driving)
    const [px, py] = worldToScreen(telemetry.x, telemetry.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-telemetry.rotationY);
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 7.5);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-7, 7.5);
    ctx.closePath();
    ctx.fillStyle = controlMode === 'on_foot' ? '#2dd4bf' : '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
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
    routeColor,
    controlMode,
    telemetry.x,
    telemetry.z,
    telemetry.rotationY,
    telemetry.vehicleX,
    telemetry.vehicleZ,
    telemetry.vehicleRotY,
    bldgTileTick,
    envPolygons,
  ]);

  if (!show) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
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
      setRouteDestination(hit, '自訂導航目標');
    }
  };

  const handleCenterOnPlayer = () => {
    const targetZ = Math.max(zoom, bounds.w > 6000 ? 8 : 2.5);
    setZoom(targetZ);
    setCenter(clampCenter({ x: telemetry.x, z: telemetry.z }, targetZ));
  };

  const handleResetOverview = () => {
    setZoom(1);
    setCenter({ x: bounds.cx, z: bounds.cz });
  };

  const handleTeleportToPin = () => {
    const target = activeRoute?.destination || clickedPin;
    if (!target) return;
    const snapped = snapToNearestRoadLane(target.x, target.z, activeMap);
    teleportPlayer(snapped.x, snapped.z, snapped.rotationY);
    setShow(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-5xl h-[88vh] rounded-2xl bg-[#0b1220] border border-slate-700 shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-4 py-3 bg-[#080e1a] border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MapIcon className="w-5 h-5 text-fuchsia-400" />
            <div>
              <h2 className="text-sm font-bold">全溫哥華開放世界導航地圖 (Vancouver City Sim)</h2>
              <p className="text-[11px] text-slate-400">
                涵蓋溫哥華市全境 · 滾輪或 +/- 縮放、拖曳瀏覽、單擊設導航或瞬移（未來將陸續加入公園、泳池、警局、藥房與地標圖層）
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-1 max-w-sm">
            <AddressSearchBar onJumpComplete={() => setShow(false)} />
            <button
              onClick={() => setShow(false)}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Interactive 60 FPS Canvas Map */}
        <div ref={containerRef} className="relative flex-1 bg-[#09111f] overflow-hidden">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`w-full h-full block select-none touch-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-crosshair'
            }`}
          />

          {/* Floating Zoom & Pan Toolbar */}
          <div className="absolute right-3 top-3 z-20 flex flex-col items-center gap-1 rounded-xl bg-[#0b1220] border border-slate-700 p-1.5 shadow-xl">
            <button
              onClick={() => applyZoom(1.42)}
              disabled={zoom >= MAX_ZOOM - 0.01}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white flex items-center justify-center transition"
              title="放大地圖 (+)"
              aria-label="放大地圖"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <div className="text-[10px] font-mono font-bold text-sky-300 py-0.5 select-none">
              {zoom.toFixed(1)}x
            </div>
            <button
              onClick={() => applyZoom(1 / 1.42)}
              disabled={zoom <= MIN_ZOOM + 0.01}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white flex items-center justify-center transition"
              title="縮小地圖 (-)"
              aria-label="縮小地圖"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <div className="w-6 h-px bg-slate-700 my-0.5" />
            <button
              onClick={handleCenterOnPlayer}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-sky-500/30 text-sky-300 hover:text-white flex items-center justify-center transition"
              title="置中我的車輛"
              aria-label="置中我的車輛"
            >
              <LocateFixed className="w-4 h-4" />
            </button>
            <button
              onClick={handleResetOverview}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition"
              title="全溫哥華總覽 (1.0x)"
              aria-label="全溫哥華總覽"
            >
              <Maximize className="w-4 h-4" />
            </button>
          </div>

          {/* Map Legend — Official Bikeways Categories, Traffic Lights, STOP Signs & Crosswalk Point Dots */}
          <div className="absolute left-3 bottom-3 rounded-xl bg-[#0b1220] border border-slate-700 px-3 py-2 text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1.5 shadow-lg max-w-[92%]">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-teal-400 border border-white" /> 玩家位置
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded bg-sky-400 border border-white" /> 我的座駕
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-yellow-400" /> AI 車流
            </span>
            <span className="flex items-center gap-1.5 text-emerald-300">
              <span className="w-3.5 h-1.5 rounded bg-[#22c55e]" /> 單車徑
            </span>
            <span className="flex items-center gap-1.5 text-emerald-300">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-1 ring-emerald-200" /> 交通燈
            </span>
            <span className="flex items-center gap-1.5 text-rose-300">
              <svg width="11" height="11" viewBox="0 0 12 12" className="shrink-0">
                <polygon
                  points="4,0.8 8,0.8 11.2,4 11.2,8 8,11.2 4,11.2 0.8,8 0.8,4"
                  fill="#dc2626"
                  stroke="#ffffff"
                  strokeWidth="1.2"
                />
              </svg>
              STOP 標誌
            </span>
            <span className="flex items-center gap-1.5 text-slate-100">
              <span className="w-2.5 h-2.5 rounded-full bg-white border-2 border-sky-400" /> 斑馬線 (點位)
            </span>
            <span className="flex items-center gap-1.5 text-yellow-300">
              <span className="font-bold">⊘</span> 禁止左/右轉
            </span>
          </div>
        </div>

        {/* Footer Action Bar */}
        <div className="px-4 py-2.5 bg-[#080e1a] border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3">
            <span className="text-slate-400">導航線顏色：</span>
            <div className="flex items-center gap-1.5">
              {ROUTE_COLORS.map((c) => (
                <button
                  key={c.hex}
                  onClick={() => updateSettings({ routeColor: c.hex })}
                  className={`px-2 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 ${
                    routeColor === c.hex
                      ? 'bg-slate-800 border-white text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.hex }} />
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeRoute ? (
              <>
                <span className="text-fuchsia-300 font-semibold flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5" />
                  {activeRoute.nextTurnHint}（共 {activeRoute.totalDistanceMeters}m）
                </span>
                <button
                  onClick={handleTeleportToPin}
                  className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold flex items-center gap-1"
                >
                  <Crosshair className="w-3.5 h-3.5" /> 傳送至此點
                </button>
                <button
                  onClick={() => {
                    clearRoute();
                    setClickedPin(null);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> 清除路線
                </button>
              </>
            ) : (
              <span className="text-slate-400">滾輪縮放、拖曳全溫哥華市，單擊道路建立彩色路線或傳送</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
