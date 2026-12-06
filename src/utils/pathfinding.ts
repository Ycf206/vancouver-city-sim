import { RoadMapData, Vec2 } from '../types/map';

export interface RouteResult {
  points: Vec2[];
  totalDistanceMeters: number;
  destination: Vec2;
  destinationName: string;
  nextTurnHint: string;
}

interface GraphNode {
  id: string;
  x: number;
  z: number;
  edges: Array<{ to: string; weight: number; roadName: string; waypoints: Vec2[] }>;
}

/**
 * Builds a directed/undirected routing graph from the current RoadMapData
 * (respecting one-way street directions!) and runs Dijkstra's shortest-path algorithm
 * for the GTA-style GPS navigation overlay.
 */
export function computeRoadRoute(
  start: Vec2,
  target: Vec2,
  mapData: RoadMapData,
  destinationName = '導航目的地'
): RouteResult | null {
  if (mapData.roads.length === 0) return null;

  const nodes = new Map<string, GraphNode>();

  const getOrCreateNode = (x: number, z: number): string => {
    // Quantize to 2.5m grid to merge road endpoints meeting at intersections
    for (const [id, n] of nodes.entries()) {
      if (Math.hypot(n.x - x, n.z - z) < 4.5) return id;
    }
    const id = `n_${nodes.size}`;
    nodes.set(id, { id, x, z, edges: [] });
    return id;
  };

  // Seed intersection nodes first so they act as exact hubs
  for (const inter of mapData.intersections) {
    nodes.set(inter.id, { id: inter.id, x: inter.x, z: inter.z, edges: [] });
  }

  // Add road edges
  for (const road of mapData.roads) {
    if (road.points.length < 2) continue;
    const pStart = road.points[0];
    const pEnd = road.points[road.points.length - 1];
    const fromId =
      road.startIntersectionId && nodes.has(road.startIntersectionId)
        ? road.startIntersectionId
        : getOrCreateNode(pStart.x, pStart.z);
    const toId =
      road.endIntersectionId && nodes.has(road.endIntersectionId)
        ? road.endIntersectionId
        : getOrCreateNode(pEnd.x, pEnd.z);

    let len = 0;
    for (let i = 1; i < road.points.length; i++) {
      len += Math.hypot(
        road.points[i].x - road.points[i - 1].x,
        road.points[i].z - road.points[i - 1].z
      );
    }

    const fromNode = nodes.get(fromId)!;
    const toNode = nodes.get(toId)!;
    fromNode.edges.push({
      to: toId,
      weight: len,
      roadName: road.name,
      waypoints: road.points,
    });
    if (!road.oneway) {
      toNode.edges.push({
        to: fromId,
        weight: len,
        roadName: road.name,
        waypoints: [...road.points].reverse(),
      });
    }
  }

  // Snap any arbitrary world point onto the nearest road polyline & return nearest graph node
  const snapToRoad = (pt: Vec2): { snapped: Vec2; nearestNodeId: string; roadName: string } => {
    let bestDist = Infinity;
    let bestPt = pt;
    let bestRoadName = destinationName;

    for (const road of mapData.roads) {
      for (let i = 0; i < road.points.length - 1; i++) {
        const a = road.points[i];
        const b = road.points[i + 1];
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const lenSq = abx * abx + abz * abz;
        if (lenSq < 0.01) continue;
        const t = Math.max(0, Math.min(1, ((pt.x - a.x) * abx + (pt.z - a.z) * abz) / lenSq));
        const px = a.x + abx * t;
        const pz = a.z + abz * t;
        const d = Math.hypot(pt.x - px, pt.z - pz);
        if (d < bestDist) {
          bestDist = d;
          bestPt = { x: px, z: pz };
          bestRoadName = road.name;
        }
      }
    }

    let nearestNodeId = '';
    let minNodeDist = Infinity;
    for (const [id, n] of nodes.entries()) {
      const d = Math.hypot(n.x - bestPt.x, n.z - bestPt.z);
      if (d < minNodeDist) {
        minNodeDist = d;
        nearestNodeId = id;
      }
    }
    return { snapped: bestPt, nearestNodeId, roadName: bestRoadName };
  };

  const sSnap = snapToRoad(start);
  const tSnap = snapToRoad(target);
  if (!sSnap.nearestNodeId || !tSnap.nearestNodeId) return null;

  // Dijkstra shortest path
  const dist = new Map<string, number>();
  const prev = new Map<string, { from: string; waypoints: Vec2[]; roadName: string }>();
  const visited = new Set<string>();
  for (const id of nodes.keys()) dist.set(id, Infinity);
  dist.set(sSnap.nearestNodeId, 0);

  while (visited.size < nodes.size) {
    let u: string | null = null;
    let best = Infinity;
    for (const [id, d] of dist.entries()) {
      if (!visited.has(id) && d < best) {
        best = d;
        u = id;
      }
    }
    if (!u || best === Infinity) break;
    if (u === tSnap.nearestNodeId) break;
    visited.add(u);

    const node = nodes.get(u)!;
    for (const edge of node.edges) {
      const alt = best + edge.weight;
      if (alt < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, { from: u, waypoints: edge.waypoints, roadName: edge.roadName });
      }
    }
  }

  // Reconstruct polyline waypoints
  const pathPoints: Vec2[] = [sSnap.snapped];
  const segments: Array<{ waypoints: Vec2[]; roadName: string }> = [];
  let cur = tSnap.nearestNodeId;
  let guard = 0;
  while (cur !== sSnap.nearestNodeId && prev.has(cur) && guard++ < 100) {
    const step = prev.get(cur)!;
    segments.unshift({ waypoints: step.waypoints, roadName: step.roadName });
    cur = step.from;
  }

  if (segments.length === 0 && sSnap.nearestNodeId !== tSnap.nearestNodeId) {
    // Fallback direct line on disconnected graph
    pathPoints.push(tSnap.snapped);
  } else {
    for (const seg of segments) {
      for (const wp of seg.waypoints) {
        const last = pathPoints[pathPoints.length - 1];
        if (Math.hypot(wp.x - last.x, wp.z - last.z) > 1.0) {
          pathPoints.push(wp);
        }
      }
    }
    const last = pathPoints[pathPoints.length - 1];
    if (Math.hypot(tSnap.snapped.x - last.x, tSnap.snapped.z - last.z) > 1.5) {
      pathPoints.push(tSnap.snapped);
    }
  }

  // Compute total distance & friendly turn hint
  let totalDistanceMeters = 0;
  for (let i = 1; i < pathPoints.length; i++) {
    totalDistanceMeters += Math.hypot(
      pathPoints[i].x - pathPoints[i - 1].x,
      pathPoints[i].z - pathPoints[i - 1].z
    );
  }

  let nextTurnHint = `沿路前往 ${tSnap.roadName}`;
  if (pathPoints.length >= 3) {
    const a = pathPoints[0];
    const b = pathPoints[1];
    const c = pathPoints[2];
    const v1x = b.x - a.x;
    const v1z = b.z - a.z;
    const v2x = c.x - b.x;
    const v2z = c.z - b.z;
    const cross = v1x * v2z - v1z * v2x;
    const d1 = Math.round(Math.hypot(v1x, v1z));
    if (Math.abs(cross) > 30) {
      const turnDir = cross > 0 ? '右轉' : '左轉';
      nextTurnHint = `前方 ${d1}m ${turnDir} (${segments[1]?.roadName || tSnap.roadName})`;
    } else {
      nextTurnHint = `直行 ${Math.round(totalDistanceMeters)}m 至 ${tSnap.roadName}`;
    }
  }

  return {
    points: pathPoints,
    totalDistanceMeters: Math.round(totalDistanceMeters),
    destination: tSnap.snapped,
    destinationName: destinationName === '導航目的地' ? tSnap.roadName : destinationName,
    nextTurnHint,
  };
}
