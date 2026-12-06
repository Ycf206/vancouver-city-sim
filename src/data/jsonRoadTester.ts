import { RoadMapData } from '../types/map';
import { VANCOUVER_ORIGIN } from '../utils/geoProjection';

/**
 * Standard JSON Road Tester (PDF Page 5):
 * "先手動寫死一個包含「雙黃線直路 + 90 度彎道 + 十字路口斑馬線與 Stop Line」的假數據 JSON，
 *  確認貼圖 UV 與路口退縮邏輯完全正確後，再接上 Overpass API 讀取真實溫哥華街區。"
 */
export const JSON_ROAD_TESTER_MAP: RoadMapData = {
  id: 'json-road-tester',
  title: '標準 JSON 道路測試器 (雙黃線 + 90°彎道 + 十字路口)',
  description:
    '驗證動態 Canvas 路面貼圖 UV 映射、雙黃線不變形 90° 彎道、路口 10m 退縮中央多邊形（零 Z-fighting）與斑馬線 / Stop Line 獨立貼花層。',
  origin: VANCOUVER_ORIGIN,
  spawn: {
    x: -55,
    z: 1.75,
    rotationY: -Math.PI / 2,
  },
  intersections: [
    {
      id: 't_center',
      name: 'Test Cross & Stop Line Intersection',
      x: 0,
      z: 0,
      setback: 10.5,
      controlType: 'traffic_signal',
      signalTypeLabel: 'Test Full-Actuated Signal',
      streetNames: ['TEST ARTERIAL AVE', 'TEST CROSS ST'],
    },
    {
      id: 't_south',
      name: 'Test 4-Way Stop',
      x: 0,
      z: 70,
      setback: 9,
      controlType: 'all_way_stop',
      signalTypeLabel: '4-Way Stop Sign',
      streetNames: ['TEST LOOP DR', 'TEST CROSS ST'],
    },
  ],
  roads: [
    // Double-yellow straight road West -> Center
    {
      id: 't_straight_w',
      name: 'Test Arterial Ave (West)',
      highway: 'secondary',
      oneway: false,
      lanes: 2,
      lanesForward: 1,
      lanesBackward: 1,
      laneWidth: 3.5,
      speedLimitKmh: 50,
      cycleway: 'lane',
      points: [{ x: -75, z: 0 }, { x: 0, z: 0 }],
      endIntersectionId: 't_center',
      turnArrows: ['straight'],
    },
    // Straight East + 90-degree smooth bend looping back to South 4-way Stop!
    {
      id: 't_bend_90',
      name: '90° Smooth Spline Bend',
      highway: 'secondary',
      oneway: false,
      lanes: 2,
      lanesForward: 1,
      lanesBackward: 1,
      laneWidth: 3.5,
      speedLimitKmh: 40,
      cycleway: 'none',
      points: [
        { x: 0, z: 0 },
        { x: 46, z: 0 },
        { x: 68, z: 10 },
        { x: 74, z: 35 },
        { x: 64, z: 62 },
        { x: 38, z: 70 },
        { x: 0, z: 70 },
      ],
      startIntersectionId: 't_center',
      endIntersectionId: 't_south',
    },
    // North leg of 4-way intersection
    {
      id: 't_north',
      name: 'Test Cross St (North)',
      highway: 'secondary',
      oneway: false,
      lanes: 2,
      lanesForward: 1,
      lanesBackward: 1,
      laneWidth: 3.5,
      speedLimitKmh: 50,
      cycleway: 'none',
      points: [{ x: 0, z: -65 }, { x: 0, z: 0 }],
      endIntersectionId: 't_center',
    },
    // South leg connecting the two intersections
    {
      id: 't_south_leg',
      name: 'Test Cross St (South)',
      highway: 'secondary',
      oneway: false,
      lanes: 2,
      lanesForward: 1,
      lanesBackward: 1,
      laneWidth: 3.5,
      speedLimitKmh: 50,
      cycleway: 'none',
      points: [{ x: 0, z: 0 }, { x: 0, z: 70 }],
      startIntersectionId: 't_center',
      endIntersectionId: 't_south',
    },
    // West return loop from South 4-way stop back to start
    {
      id: 't_west_return',
      name: 'Test Return Loop',
      highway: 'tertiary',
      oneway: false,
      lanes: 2,
      lanesForward: 1,
      lanesBackward: 1,
      laneWidth: 3.5,
      speedLimitKmh: 40,
      cycleway: 'none',
      points: [
        { x: 0, z: 70 },
        { x: -55, z: 70 },
        { x: -75, z: 50 },
        { x: -75, z: 0 },
      ],
      startIntersectionId: 't_south',
    },
  ],
  buildings: [
    {
      id: 'tb_1',
      name: 'UV Verification Block A',
      polygon: [
        { x: 18, z: -42 },
        { x: 46, z: -42 },
        { x: 46, z: -18 },
        { x: 18, z: -18 },
      ],
      height: 12,
      style: 'concrete',
      color: '#64748b',
    },
    {
      id: 'tb_2',
      name: 'Corner Reference Building B',
      polygon: [
        { x: 18, z: 18 },
        { x: 46, z: 18 },
        { x: 46, z: 48 },
        { x: 18, z: 48 },
      ],
      height: 15,
      style: 'glass',
      color: '#476e82',
    },
  ],
  parkedCars: [],
  sourceMeta: {
    source: 'json_tester',
    recordCounts: {
      streets: 5,
      signals: 1,
      buildings: 2,
      bikeways: 1,
    },
  },
};
