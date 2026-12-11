import { LatLng, Vec2 } from '../../types/map';
import { latLngToMeters } from '../utils/geoProjection';
import { isInsideCityOfVancouver } from '../utils/vancouverBoundary';

export interface VancouverHospitalDef {
  id: string;
  name: string;
  chineseName: string;
  shortName: string;
  medicalType: 'hospital' | 'upcc' | 'rehab';
  localArea: string;
  address: string;
  emergency: 'yes' | 'urgent_care' | 'no';
  lat: number;
  lng: number;
}

/**
 * Real City of Vancouver Hospitals & Urgent Care Centres
 * Sourced directly from vancouver_hospitals.geojson (Vancouver Coastal Health / Providence / PHSA).
 */
export const VANCOUVER_HOSPITALS: VancouverHospitalDef[] = [
  {
    id: 'hosp_vgh',
    name: 'Vancouver General Hospital',
    chineseName: '溫哥華綜合醫院 (VGH)',
    shortName: 'VGH',
    medicalType: 'hospital',
    localArea: 'Fairview',
    address: '899 W 12th Ave, Vancouver, BC V5Z 1M9',
    emergency: 'yes',
    lat: 49.2614,
    lng: -123.123,
  },
  {
    id: 'hosp_sph',
    name: "St. Paul's Hospital",
    chineseName: '聖保祿醫院 (SPH)',
    shortName: 'SPH',
    medicalType: 'hospital',
    localArea: 'Downtown',
    address: '1081 Burrard St, Vancouver, BC V6Z 1Y6',
    emergency: 'yes',
    lat: 49.2807,
    lng: -123.1285,
  },
  {
    id: 'hosp_msj',
    name: 'Mount Saint Joseph Hospital',
    chineseName: '聖若瑟醫院 (MSJ)',
    shortName: 'MSJ',
    medicalType: 'hospital',
    localArea: 'Mount Pleasant',
    address: '3080 Prince Edward St, Vancouver, BC V5T 3N4',
    emergency: 'yes',
    lat: 49.258,
    lng: -123.095,
  },
  {
    id: 'hosp_bcch',
    name: "BC Children's Hospital",
    chineseName: '卑詩省兒童醫院',
    shortName: 'BCCH',
    medicalType: 'hospital',
    localArea: 'South Cambie',
    address: '4480 Oak St, Vancouver, BC V6H 3V4',
    emergency: 'yes',
    lat: 49.2454172,
    lng: -123.1235782,
  },
  {
    id: 'hosp_ubc',
    name: 'UBC Hospital',
    chineseName: '卑詩大學醫院 (UBCH)',
    shortName: 'UBCH',
    medicalType: 'hospital',
    localArea: 'University Endowment Lands',
    address: '2211 Wesbrook Mall, Vancouver, BC V6T 2B5',
    emergency: 'yes',
    lat: 49.2644,
    lng: -123.2458,
  },
  {
    id: 'hosp_holy_family',
    name: 'Holy Family Hospital',
    chineseName: '聖家醫院復健中心',
    shortName: 'Holy Family',
    medicalType: 'rehab',
    localArea: 'Victoria-Fraserview',
    address: '7801 Argyle St, Vancouver, BC V5P 3L6',
    emergency: 'no',
    lat: 49.2131,
    lng: -123.0914,
  },
  {
    id: 'upcc_city_centre',
    name: 'Vancouver City Centre Urgent and Primary Care Centre',
    chineseName: '溫哥華市中心急症基層醫療中心',
    shortName: 'City Centre UPCC',
    medicalType: 'upcc',
    localArea: 'Downtown / Yaletown',
    address: '188 Nelson Street, Vancouver, BC V6B 1A9',
    emergency: 'urgent_care',
    lat: 49.2758,
    lng: -123.1181,
  },
  {
    id: 'upcc_reach',
    name: 'REACH Urgent and Primary Care Centre',
    chineseName: 'REACH 急症基層醫療中心',
    shortName: 'REACH UPCC',
    medicalType: 'upcc',
    localArea: 'Grandview-Woodland',
    address: '1145 Commercial Drive, Vancouver, BC V5L 3X3',
    emergency: 'urgent_care',
    lat: 49.2744,
    lng: -123.0697,
  },
  {
    id: 'upcc_northeast',
    name: 'Northeast Urgent and Primary Care Centre',
    chineseName: '東北區急症基層醫療中心',
    shortName: 'Northeast UPCC',
    medicalType: 'upcc',
    localArea: 'Hastings-Sunrise',
    address: '102-2788 E Hastings St, Vancouver, BC V5K 1Z9',
    emergency: 'urgent_care',
    lat: 49.2811,
    lng: -123.0471,
  },
  {
    id: 'upcc_southeast',
    name: 'Southeast Urgent and Primary Care Centre',
    chineseName: '東南區急症基層醫療中心',
    shortName: 'Southeast UPCC',
    medicalType: 'upcc',
    localArea: 'Victoria-Fraserview',
    address: '5880 Victoria Drive, Vancouver, BC V5P 3W9',
    emergency: 'urgent_care',
    lat: 49.2306,
    lng: -123.0652,
  },
  {
    id: 'upcc_ubc',
    name: 'UBC Urgent and Primary Care Centre',
    chineseName: '卑詩大學急症基層醫療中心',
    shortName: 'UBC UPCC',
    medicalType: 'upcc',
    localArea: 'University Endowment Lands',
    address: '6165 Agronomy Road, Vancouver, BC V6T 1Z3',
    emergency: 'urgent_care',
    lat: 49.2617,
    lng: -123.2461,
  },
];

export interface ProjectedHospital extends VancouverHospitalDef {
  x: number;
  z: number;
  inCity: boolean;
}

export function getProjectedHospitals(origin: LatLng): ProjectedHospital[] {
  return VANCOUVER_HOSPITALS.map((h) => {
    const pt = latLngToMeters({ lat: h.lat, lng: h.lng }, origin);
    return {
      ...h,
      x: pt.x,
      z: pt.z,
      inCity: isInsideCityOfVancouver(h.lat, h.lng),
    };
  });
}

/**
 * Finds the nearest City of Vancouver hospital/emergency centre for GTA-style death respawn
 * (strictly inside the City of Vancouver road boundary so respawn always lands on a valid street).
 */
export function findNearestRespawnHospital(pos: Vec2, origin: LatLng): ProjectedHospital {
  const projected = getProjectedHospitals(origin);
  const candidates = projected.filter((h) => h.inCity && h.emergency !== 'no');
  const pool = candidates.length > 0 ? candidates : projected.filter((h) => h.inCity);

  let best = pool[0] || projected[0];
  let bestDist = Infinity;
  for (const h of pool) {
    const d = Math.hypot(h.x - pos.x, h.z - pos.z);
    if (d < bestDist) {
      bestDist = d;
      best = h;
    }
  }
  return best;
}
