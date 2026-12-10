import { LatLng, Vec2 } from '../../types/map';
import { latLngToMeters } from '../utils/geoProjection';

export interface GeoPolygonDef {
  id: string;
  name: string;
  /** [lat, lng] ring in WGS84 */
  coords: Array<[number, number]>;
}

/**
 * Real City of Vancouver waterways (False Creek, English Bay, Burrard Inlet, Fraser River, Lost Lagoon).
 * Carefully traced along shorelines so Burrard, Granville, Cambie, Arthur Laing, Oak, and Knight Bridges
 * span cleanly over shimmering Pacific blue water while Granville Island & seawall roads stay dry land!
 */
export const VANCOUVER_WATER_BODIES: GeoPolygonDef[] = [
  {
    id: 'false_creek',
    name: 'False Creek',
    coords: [
      // Mouth at English Bay (Sunset Beach / Kits Point)
      [49.2798, -123.1445],
      [49.2775, -123.1400],
      // Under Burrard Bridge (north shore)
      [49.2756, -123.1355],
      [49.2740, -123.1305],
      // Under Granville Bridge (north shore along Beach Ave / Yaletown)
      [49.2738, -123.1245],
      [49.2735, -123.1185],
      // Under Cambie Bridge (north shore along Concord Pacific / BC Place)
      [49.2742, -123.1128],
      [49.2752, -123.1065],
      // East basin right up to Science World
      [49.2744, -123.1036],
      [49.2724, -123.1040],
      // South shore along Olympic Village / Creekside
      [49.2718, -123.1095],
      [49.2714, -123.1155],
      // Under Cambie Bridge (south shore)
      [49.2708, -123.1210],
      [49.2698, -123.1268],
      // Channel north of Granville Island (keeps Granville Island dry land!)
      [49.2714, -123.1312],
      [49.2725, -123.1350],
      [49.2728, -123.1388],
      // Under Burrard Bridge (south shore along Vanier Park / Kits Point)
      [49.2748, -123.1422],
      [49.2774, -123.1462],
    ],
  },
  {
    id: 'english_bay',
    name: 'English Bay & Spanish Banks',
    coords: [
      [49.2980, -123.1590],
      [49.2925, -123.1560],
      [49.2865, -123.1450],
      [49.2810, -123.1422],
      [49.2775, -123.1465],
      [49.2762, -123.1538],
      [49.2742, -123.1620],
      [49.2738, -123.1740],
      [49.2746, -123.1885],
      [49.2762, -123.2045],
      [49.2782, -123.2240],
      [49.2810, -123.2450],
      [49.3180, -123.2450],
      [49.3180, -123.1650],
    ],
  },
  {
    id: 'burrard_inlet',
    name: 'Burrard Inlet & Coal Harbour',
    coords: [
      [49.3180, -123.1650],
      [49.3140, -123.1480],
      [49.3112, -123.1390],
      [49.3065, -123.1275],
      [49.3005, -123.1195],
      [49.2962, -123.1270],
      [49.2925, -123.1310],
      [49.2904, -123.1230],
      [49.2896, -123.1125],
      [49.2880, -123.1005],
      [49.2874, -123.0840],
      [49.2886, -123.0620],
      [49.2910, -123.0400],
      [49.2932, -123.0220],
      [49.3180, -123.0220],
    ],
  },
  {
    id: 'fraser_river',
    name: 'Fraser River (North Arm)',
    coords: [
      [49.2185, -123.2250],
      [49.2145, -123.1960],
      [49.2082, -123.1660],
      [49.2036, -123.1400],
      [49.2042, -123.1180],
      [49.2055, -123.0920],
      [49.2032, -123.0680],
      [49.2015, -123.0420],
      [49.1995, -123.0220],
      [49.1905, -123.0220],
      [49.1905, -123.2250],
    ],
  },
  {
    id: 'lost_lagoon',
    name: 'Lost Lagoon',
    coords: [
      [49.2968, -123.1455],
      [49.2974, -123.1400],
      [49.2952, -123.1376],
      [49.2932, -123.1405],
      [49.2940, -123.1460],
    ],
  },
];

/** Major City of Vancouver Parks rendered with lush park-green accents on the 2D World Map */
export const VANCOUVER_PARKS: GeoPolygonDef[] = [
  {
    id: 'stanley_park',
    name: 'Stanley Park',
    coords: [
      [49.2960, -123.1545],
      [49.3075, -123.1535],
      [49.3125, -123.1430],
      [49.3072, -123.1285],
      [49.2995, -123.1220],
      [49.2950, -123.1345],
      [49.2935, -123.1455],
    ],
  },
  {
    id: 'queen_elizabeth_park',
    name: 'Queen Elizabeth Park',
    coords: [
      [49.2452, -123.1162],
      [49.2452, -123.1086],
      [49.2386, -123.1086],
      [49.2386, -123.1162],
    ],
  },
  {
    id: 'vandusen_garden',
    name: 'VanDusen Botanical Garden',
    coords: [
      [49.2422, -123.1358],
      [49.2422, -123.1292],
      [49.2366, -123.1292],
      [49.2366, -123.1358],
    ],
  },
  {
    id: 'kitsilano_beach_park',
    name: 'Kitsilano Beach Park',
    coords: [
      [49.2762, -123.1580],
      [49.2758, -123.1502],
      [49.2725, -123.1508],
      [49.2728, -123.1582],
    ],
  },
  {
    id: 'jericho_beach_park',
    name: 'Jericho & Locarno Park',
    coords: [
      [49.2740, -123.2085],
      [49.2738, -123.1885],
      [49.2695, -123.1885],
      [49.2698, -123.2085],
    ],
  },
  {
    id: 'trout_lake_park',
    name: 'Trout Lake / John Hendry Park',
    coords: [
      [49.2586, -123.0668],
      [49.2586, -123.0595],
      [49.2534, -123.0595],
      [49.2534, -123.0668],
    ],
  },
];

export function projectGeoPolygons(
  defs: GeoPolygonDef[],
  origin: LatLng
): Array<{ id: string; name: string; points: Vec2[] }> {
  return defs.map((d) => ({
    id: d.id,
    name: d.name,
    points: d.coords.map(([lat, lng]) => latLngToMeters({ lat, lng }, origin)),
  }));
}

function pointInLatLngPoly(lat: number, lng: number, coords: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = coords.length - 1; i < coords.length; j = i++) {
    const [yi, xi] = coords[i];
    const [yj, xj] = coords[j];
    const hit = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

/** True when (lat, lng) lies inside one of Vancouver's deep water bodies (shoreline guard for on-foot walking). */
export function isPointInVancouverWater(lat: number, lng: number): boolean {
  for (let i = 0; i < VANCOUVER_WATER_BODIES.length; i++) {
    if (pointInLatLngPoly(lat, lng, VANCOUVER_WATER_BODIES[i].coords)) return true;
  }
  return false;
}

/** Returns the name of a major Vancouver park if the player is exploring inside it. */
export function findVancouverParkAtLatLng(lat: number, lng: number): string | null {
  for (let i = 0; i < VANCOUVER_PARKS.length; i++) {
    if (pointInLatLngPoly(lat, lng, VANCOUVER_PARKS[i].coords)) {
      return VANCOUVER_PARKS[i].name;
    }
  }
  return null;
}
