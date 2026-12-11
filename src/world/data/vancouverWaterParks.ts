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
 * span cleanly over Pacific blue water while Granville Island & seawall walkways stay dry land!
 */
export const VANCOUVER_WATER_BODIES: GeoPolygonDef[] = [
  {
    id: 'false_creek',
    name: 'False Creek',
    coords: [
      [49.2798, -123.1445],
      [49.2775, -123.1400],
      [49.2756, -123.1355],
      [49.2740, -123.1305],
      [49.2738, -123.1245],
      [49.2735, -123.1185],
      [49.2742, -123.1128],
      [49.2752, -123.1065],
      [49.2744, -123.1036],
      [49.2724, -123.1040],
      [49.2718, -123.1095],
      [49.2714, -123.1155],
      [49.2708, -123.1210],
      [49.2698, -123.1268],
      [49.2714, -123.1312],
      [49.2725, -123.1350],
      [49.2728, -123.1388],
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

/** Sandy Vancouver beaches rendered in warm coastal sand in 3D & on both maps */
export const VANCOUVER_BEACHES: GeoPolygonDef[] = [
  {
    id: 'english_bay_beach',
    name: 'English Bay Beach',
    coords: [
      [49.2882, -123.1438],
      [49.2874, -123.1415],
      [49.2840, -123.1412],
      [49.2845, -123.1436],
    ],
  },
  {
    id: 'sunset_beach',
    name: 'Sunset Beach',
    coords: [
      [49.2812, -123.1418],
      [49.2804, -123.1390],
      [49.2775, -123.1375],
      [49.2782, -123.1405],
    ],
  },
  {
    id: 'kitsilano_beach',
    name: 'Kitsilano Beach',
    coords: [
      [49.2764, -123.1574],
      [49.2760, -123.1512],
      [49.2742, -123.1516],
      [49.2746, -123.1578],
    ],
  },
  {
    id: 'jericho_beach',
    name: 'Jericho Beach',
    coords: [
      [49.2746, -123.2045],
      [49.2742, -123.1905],
      [49.2724, -123.1908],
      [49.2728, -123.2045],
    ],
  },
  {
    id: 'spanish_banks',
    name: 'Spanish Banks Beach',
    coords: [
      [49.2782, -123.2245],
      [49.2762, -123.2075],
      [49.2745, -123.2082],
      [49.2765, -123.2248],
    ],
  },
];

/** Complete major City of Vancouver Parks & Greenbelts rendered in 3D & environment-colored maps */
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
      [49.2752, -123.1582],
      [49.2748, -123.1502],
      [49.2720, -123.1508],
      [49.2724, -123.1582],
    ],
  },
  {
    id: 'vanier_park',
    name: 'Vanier Park',
    coords: [
      [49.2788, -123.1475],
      [49.2772, -123.1422],
      [49.2738, -123.1428],
      [49.2746, -123.1482],
    ],
  },
  {
    id: 'jericho_beach_park',
    name: 'Jericho & Locarno Park',
    coords: [
      [49.2734, -123.2085],
      [49.2732, -123.1885],
      [49.2688, -123.1885],
      [49.2692, -123.2085],
    ],
  },
  {
    id: 'pacific_spirit_east',
    name: 'Pacific Spirit / Point Grey Greenbelt',
    coords: [
      [49.2695, -123.2245],
      [49.2695, -123.2140],
      [49.2460, -123.2135],
      [49.2460, -123.2245],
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
  {
    id: 'david_lam_park',
    name: 'David Lam Park',
    coords: [
      [49.2734, -123.1268],
      [49.2734, -123.1222],
      [49.2712, -123.1225],
      [49.2714, -123.1268],
    ],
  },
  {
    id: 'creekside_park',
    name: 'Creekside & Olympic Village Park',
    coords: [
      [49.2742, -123.1050],
      [49.2742, -123.1012],
      [49.2710, -123.1015],
      [49.2712, -123.1052],
    ],
  },
  {
    id: 'hastings_park',
    name: 'Hastings Park / Sanctuary',
    coords: [
      [49.2862, -123.0445],
      [49.2862, -123.0322],
      [49.2798, -123.0322],
      [49.2798, -123.0445],
    ],
  },
  {
    id: 'memorial_south_park',
    name: 'Memorial South Park',
    coords: [
      [49.2354, -123.0890],
      [49.2354, -123.0815],
      [49.2298, -123.0815],
      [49.2298, -123.0890],
    ],
  },
  {
    id: 'langara_park',
    name: 'Langara Park & Golf Course',
    coords: [
      [49.2260, -123.1160],
      [49.2260, -123.1060],
      [49.2185, -123.1060],
      [49.2185, -123.1160],
    ],
  },
  {
    id: 'fraserview_park',
    name: 'Fraserview Park & Golf',
    coords: [
      [49.2255, -123.0635],
      [49.2255, -123.0505],
      [49.2155, -123.0505],
      [49.2155, -123.0635],
    ],
  },
  {
    id: 'everett_crowley_park',
    name: 'Everett Crowley Park',
    coords: [
      [49.2175, -123.0415],
      [49.2175, -123.0325],
      [49.2098, -123.0325],
      [49.2098, -123.0415],
    ],
  },
  {
    id: 'musqueam_park',
    name: 'Musqueam & Southlands Park',
    coords: [
      [49.2392, -123.2045],
      [49.2392, -123.1920],
      [49.2285, -123.1920],
      [49.2285, -123.2045],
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

/** Returns the name of a major Vancouver park or beach if the player is exploring inside it. */
export function findVancouverParkAtLatLng(lat: number, lng: number): string | null {
  for (let i = 0; i < VANCOUVER_BEACHES.length; i++) {
    if (pointInLatLngPoly(lat, lng, VANCOUVER_BEACHES[i].coords)) {
      return VANCOUVER_BEACHES[i].name;
    }
  }
  for (let i = 0; i < VANCOUVER_PARKS.length; i++) {
    if (pointInLatLngPoly(lat, lng, VANCOUVER_PARKS[i].coords)) {
      return VANCOUVER_PARKS[i].name;
    }
  }
  return null;
}

/** Fast check for 3D ground height placement (parks / beaches sit smoothly at h - 0.32m). */
export function isPointInParkOrBeach(lat: number, lng: number): boolean {
  return findVancouverParkAtLatLng(lat, lng) !== null;
}
