import { LatLng } from '../types/map';

/**
 * Exact City of Vancouver municipal boundary polygon [lng, lat] (clockwise).
 * Strictly covers City of Vancouver ONLY — excludes:
 *  - North Vancouver / West Vancouver (North of Burrard Inlet)
 *  - Burnaby (East of Boundary Rd, lng > -123.0232)
 *  - Richmond (South of Fraser River North Arm)
 */
export const CITY_OF_VANCOUVER_POLYGON: ReadonlyArray<readonly [number, number]> = [
  [-123.2245, 49.2775], // Point Grey / Spanish Banks NW shoreline
  [-123.1950, 49.2795], // Jericho / Locarno Beach
  [-123.1480, 49.2790], // Kitsilano / Vanier Park
  [-123.1460, 49.2995], // English Bay / Stanley Park West
  [-123.1415, 49.3138], // Stanley Park Prospect Point (Burrard Inlet south shore)
  [-123.1160, 49.2965], // Coal Harbour / Canada Place
  [-123.0760, 49.2885], // Port of Vancouver / Burrard Inlet
  [-123.0232, 49.2932], // NE corner at Boundary Rd & Burrard Inlet (west of Burnaby)
  [-123.0232, 49.2008], // SE corner at Boundary Rd & Fraser River (west of Burnaby, north of Richmond)
  [-123.0580, 49.2050], // Fraser River North Arm (South East Van)
  [-123.1050, 49.2065], // Marine Dr / Fraserview / Sunset
  [-123.1360, 49.2015], // Marpole / Oak St Bridge north end (north of Richmond)
  [-123.1620, 49.2075], // SW Marine Dr / Kerrisdale south
  [-123.1945, 49.2185], // Southlands / Musqueam north bank
  [-123.2180, 49.2345], // SW Marine / Point Grey south
  [-123.2245, 49.2610], // Blanca / W 16th west edge
];

export const CITY_OF_VANCOUVER_BBOX = {
  minLat: 49.1995,
  maxLat: 49.3145,
  minLng: -123.225,
  maxLng: -123.0232, // Boundary Rd — strictly excludes Burnaby!
} as const;

export const CITY_OF_VANCOUVER_CENTER: LatLng = {
  lat: 49.2485,
  lng: -123.1680, // ICBC Point Grey default start
};

/** Ray-casting point-in-polygon check strictly for City of Vancouver (no North Van, Richmond, Burnaby). */
export function isInsideCityOfVancouver(lat: number, lng: number): boolean {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < CITY_OF_VANCOUVER_BBOX.minLat ||
    lat > CITY_OF_VANCOUVER_BBOX.maxLat ||
    lng < CITY_OF_VANCOUVER_BBOX.minLng ||
    lng > CITY_OF_VANCOUVER_BBOX.maxLng
  ) {
    return false;
  }

  let inside = false;
  const poly = CITY_OF_VANCOUVER_POLYGON;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Clamps a coordinate strictly inside City of Vancouver (falling back to Vancouver center if outside). */
export function clampToCityOfVancouver(point: LatLng): LatLng {
  if (isInsideCityOfVancouver(point.lat, point.lng)) return point;
  const clampedLat = Math.max(
    49.208,
    Math.min(49.292, Number.isFinite(point.lat) ? point.lat : CITY_OF_VANCOUVER_CENTER.lat)
  );
  const clampedLng = Math.max(
    -123.215,
    Math.min(-123.026, Number.isFinite(point.lng) ? point.lng : CITY_OF_VANCOUVER_CENTER.lng)
  );
  if (isInsideCityOfVancouver(clampedLat, clampedLng)) {
    return { lat: clampedLat, lng: clampedLng };
  }
  return { ...CITY_OF_VANCOUVER_CENTER };
}
