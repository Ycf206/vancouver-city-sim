import { LatLng, Vec2 } from './map';

/**
 * Conceptual roadmap interfaces for future interactive Vancouver City Sim world systems.
 * Not executed yet — establishes clean domain boundaries for step-by-step expansion:
 * Parks, Swimming Pools, Police Stations (VPD), Pharmacies, and City Landmarks.
 */
export type WorldSystemCategory =
  | 'park'
  | 'swimming_pool'
  | 'police_station'
  | 'pharmacy'
  | 'landmark';

export interface PlannedCitySystemBlueprint {
  category: WorldSystemCategory;
  titleZh: string;
  titleEn: string;
  status: 'planned';
  summaryZh: string;
  exampleLocations: string[];
  plannedInteractions: string[];
}

export interface WorldPointOfInterest {
  id: string;
  category: WorldSystemCategory;
  name: string;
  address?: string;
  latLng: LatLng;
  worldPos?: Vec2;
  enterable?: boolean;
  status: 'planned' | 'active';
}

export const PLANNED_CITY_SYSTEMS: PlannedCitySystemBlueprint[] = [
  {
    category: 'park',
    titleZh: '公園與海岸步道',
    titleEn: 'Parks & Seawall Trails',
    status: 'planned',
    summaryZh: '長椅休息、步道探索、櫻花與季節景觀、腳踏車租借點。',
    exampleLocations: ['Stanley Park', 'Queen Elizabeth Park', 'Kitsilano Beach Park', 'Trout Lake'],
    plannedInteractions: ['散步探索', '觀景點打卡', '租借單車'],
  },
  {
    category: 'swimming_pool',
    titleZh: '公共泳池與水上設施',
    titleEn: 'Public Pools & Aquatics',
    status: 'planned',
    summaryZh: '室外／室內泳池入場、體力恢復與游泳小遊戲。',
    exampleLocations: ['Kitsilano Pool', 'Second Beach Pool', 'Hillcrest Aquatic Centre'],
    plannedInteractions: ['買票入場', '游泳恢復體力'],
  },
  {
    category: 'police_station',
    titleZh: '溫哥華警局 (VPD)',
    titleEn: 'Police Stations & Law System',
    status: 'planned',
    summaryZh: '城市治安巡邏、違規通緝星級、警局報案或繳罰單系統。',
    exampleLocations: ['VPD Headquarters (2120 Cambie St)', 'VPD Downtown District'],
    plannedInteractions: ['治安任務', '繳納交通罰單'],
  },
  {
    category: 'pharmacy',
    titleZh: '藥房與補給商店',
    titleEn: 'Pharmacies & Supply Stores',
    status: 'planned',
    summaryZh: '購買補給品、健康狀態恢復、日用品與角色背包互動。',
    exampleLocations: ['London Drugs (W Broadway / Georgia)', 'Shoppers Drug Mart'],
    plannedInteractions: ['購買補給', '恢復生命值／體力'],
  },
  {
    category: 'landmark',
    titleZh: '溫哥華經典地標',
    titleEn: 'Vancouver Landmarks',
    status: 'planned',
    summaryZh: '3D 專屬地標模型、快速傳送點、城市探索成就收集。',
    exampleLocations: ['Science World', 'Canada Place', 'BC Place', 'Granville Island', 'Vancouver City Hall'],
    plannedInteractions: ['地標解鎖', '景點拍照與快速傳送'],
  },
];
