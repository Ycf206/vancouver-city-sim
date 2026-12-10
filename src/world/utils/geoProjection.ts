import { LatLng, Vec2 } from '../../types/map';

const METERS_PER_DEG_LAT = 110574;
const METERS_PER_DEG_LNG_EQ = 111320;

/**
 * Default origin: W Broadway & Macdonald St, Kitsilano, Vancouver, BC
 * (Right near the ICBC Point Grey Driver Licensing Office!)
 */
export const VANCOUVER_ORIGIN: LatLng = {
  lat: 49.2640,
  lng: -123.1680,
};

/**
 * Converts WGS84 (lat, lng) to Three.js right-handed Cartesian meters:
 * +X = East, +Y = Up, -Z = North (+Z = South)
 */
export function latLngToMeters(point: LatLng, origin: LatLng = VANCOUVER_ORIGIN): Vec2 {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const x = (point.lng - origin.lng) * cosLat * METERS_PER_DEG_LNG_EQ;
  const z = -(point.lat - origin.lat) * METERS_PER_DEG_LAT;
  return { x, z };
}

/**
 * Converts 3D Cartesian meters back to WGS84 (lat, lng)
 */
export function metersToLatLng(pos: Vec2, origin: LatLng = VANCOUVER_ORIGIN): LatLng {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const lat = origin.lat - pos.z / METERS_PER_DEG_LAT;
  const lng = origin.lng + pos.x / (cosLat * METERS_PER_DEG_LNG_EQ);
  return { lat, lng };
}

export function normalizeAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}
