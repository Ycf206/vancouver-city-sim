export type ICBCSection = 'leftTurn' | 'rightTurn' | 'roadPosition' | 'vehicleHandling';

export type ICBCItemKey =
  // Left Turn
  | 'lt_steering'
  | 'lt_stop_position'
  | 'lt_speed'
  | 'lt_brake_throttle'
  | 'lt_signal'
  | 'lt_uncertain'
  | 'lt_stops_close_far'
  | 'lt_observation'
  | 'lt_improper_turn'
  | 'lt_fails_yield'
  | 'lt_rolling_stop'
  | 'lt_stops_unnecessarily'
  | 'lt_amber_light'
  // Right Turn
  | 'rt_steering'
  | 'rt_stop_position'
  | 'rt_speed'
  | 'rt_brake_throttle'
  | 'rt_signal'
  | 'rt_uncertain'
  | 'rt_stops_close_far'
  | 'rt_observation'
  | 'rt_improper_turn'
  | 'rt_fails_yield'
  | 'rt_rolling_stop'
  | 'rt_stops_unnecessarily'
  | 'rt_amber_light'
  // Road Position
  | 'rp_pretrip'
  | 'rp_steering'
  | 'rp_stop_position'
  | 'rp_lane_change_location'
  | 'rp_brake_throttle'
  | 'rp_shifting'
  | 'rp_signal'
  | 'rp_too_far_lr'
  | 'rp_uncertain'
  | 'rp_too_slow'
  | 'rp_stops_close_far'
  | 'rp_observation'
  | 'rp_fails_yield'
  | 'rp_follows_close_blindspot'
  // Vehicle Handling
  | 'vh_parking'
  | 'vh_steering'
  | 'vh_signal'
  | 'vh_observation';

export interface ICBCCriterionDef {
  key: ICBCItemKey;
  section: ICBCSection;
  labelEn: string;
  labelZh: string;
  demeritPerMark: 5 | 10;
  /** Number of tally boxes before 'F' cutoff on the official ICBC form */
  maxMarksBeforeFail: number | null;
}

export interface ICBCIncident {
  id: string;
  timestamp: number;
  itemKey: ICBCItemKey;
  section: ICBCSection;
  titleZh: string;
  titleEn: string;
  tipZh: string;
  demerits: number;
  severity: 'minor' | 'major' | 'dangerous_action' | 'violation';
  location: string;
}

export interface ICBCTestState {
  startedAt: number;
  totalDemerits: number;
  maxDemeritsAllowed: number; // 95 per uploaded ICBC form ("Exceeds 95 demerits/cutoff reached")
  dangerousActions: number;
  violations: number;
  cutoffReached: boolean;
  passed: boolean;
  failReasons: {
    exceedsDemerits: boolean;
    dangerousAction: boolean;
    violation: boolean;
  };
  marksByItem: Partial<Record<ICBCItemKey, number>>;
  incidents: ICBCIncident[];
  latestToast: ICBCIncident | null;
}

/** Exact replica of the uploaded ICBC Road Test Evaluation Form criteria */
export const ICBC_CRITERIA: ICBCCriterionDef[] = [
  // LEFT TURN
  { key: 'lt_steering', section: 'leftTurn', labelEn: 'Steering', labelZh: '轉向控制', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'lt_stop_position', section: 'leftTurn', labelEn: 'Stop position', labelZh: '停車位置', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'lt_speed', section: 'leftTurn', labelEn: 'Too slow/too fast', labelZh: '過慢 / 過快', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'lt_brake_throttle', section: 'leftTurn', labelEn: 'Improper use of brake/throttle', labelZh: '煞車/油門控制不當', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'lt_signal', section: 'leftTurn', labelEn: 'Signal - none/timing/cancel', labelZh: '未打燈/時機不當', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'lt_uncertain', section: 'leftTurn', labelEn: 'Uncertain take/yield', labelZh: '讓行猶豫不決', demeritPerMark: 5, maxMarksBeforeFail: 4 },
  { key: 'lt_stops_close_far', section: 'leftTurn', labelEn: 'Stops too close/too far', labelZh: '停車過近/過遠', demeritPerMark: 10, maxMarksBeforeFail: null },
  { key: 'lt_observation', section: 'leftTurn', labelEn: 'Observation', labelZh: '盲點/鏡面觀察不足', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'lt_improper_turn', section: 'leftTurn', labelEn: 'Improper turn - setup/cut/wide/lane', labelZh: '轉彎切線/過寬/入錯線', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'lt_fails_yield', section: 'leftTurn', labelEn: 'Fails to yield/assumes', labelZh: '未讓路權/搶行', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'lt_rolling_stop', section: 'leftTurn', labelEn: 'Rolling stop', labelZh: '停車標誌未完全停定', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'lt_stops_unnecessarily', section: 'leftTurn', labelEn: 'Stops unnecessarily', labelZh: '無故停車', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'lt_amber_light', section: 'leftTurn', labelEn: 'Amber light', labelZh: '衝黃燈', demeritPerMark: 10, maxMarksBeforeFail: 3 },

  // RIGHT TURN
  { key: 'rt_steering', section: 'rightTurn', labelEn: 'Steering', labelZh: '轉向控制', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rt_stop_position', section: 'rightTurn', labelEn: 'Stop position', labelZh: '停車位置', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rt_speed', section: 'rightTurn', labelEn: 'Too slow/too fast', labelZh: '過慢 / 過快', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rt_brake_throttle', section: 'rightTurn', labelEn: 'Improper use of brake/throttle', labelZh: '煞車/油門控制不當', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rt_signal', section: 'rightTurn', labelEn: 'Signal - none/timing/cancel', labelZh: '未打燈/時機不當', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rt_uncertain', section: 'rightTurn', labelEn: 'Uncertain take/yield', labelZh: '讓行猶豫不決', demeritPerMark: 5, maxMarksBeforeFail: 4 },
  { key: 'rt_stops_close_far', section: 'rightTurn', labelEn: 'Stops too close/too far', labelZh: '停車過近/過遠', demeritPerMark: 10, maxMarksBeforeFail: null },
  { key: 'rt_observation', section: 'rightTurn', labelEn: 'Observation', labelZh: '右盲點/單車道觀察', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'rt_improper_turn', section: 'rightTurn', labelEn: 'Improper turn - setup/cut/wide/lane', labelZh: '轉彎切線/過寬/入錯線', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'rt_fails_yield', section: 'rightTurn', labelEn: 'Fails to yield/assumes', labelZh: '未讓行人/單車路權', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'rt_rolling_stop', section: 'rightTurn', labelEn: 'Rolling stop', labelZh: '停車標誌未完全停定', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'rt_stops_unnecessarily', section: 'rightTurn', labelEn: 'Stops unnecessarily', labelZh: '無故停車', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'rt_amber_light', section: 'rightTurn', labelEn: 'Amber light', labelZh: '衝黃燈', demeritPerMark: 10, maxMarksBeforeFail: 3 },

  // ROAD POSITION
  { key: 'rp_pretrip', section: 'roadPosition', labelEn: 'Pre-trip', labelZh: '起行前檢查', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rp_steering', section: 'roadPosition', labelEn: 'Steering', labelZh: '行車轉向控制', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rp_stop_position', section: 'roadPosition', labelEn: 'Stop position', labelZh: '停車線位置不當', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rp_lane_change_location', section: 'roadPosition', labelEn: 'Lane change location', labelZh: '轉線位置不當(如壓雙黃線)', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rp_brake_throttle', section: 'roadPosition', labelEn: 'Improper use of brake/throttle', labelZh: '煞車/油門控制不當', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rp_shifting', section: 'roadPosition', labelEn: 'Shifting', labelZh: '轉波不當 / 死火', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rp_signal', section: 'roadPosition', labelEn: 'Signal - none/timing/cancel', labelZh: '轉線未打燈/未關燈', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'rp_too_far_lr', section: 'roadPosition', labelEn: 'Too far left/right', labelZh: '偏離車道過左/過右', demeritPerMark: 5, maxMarksBeforeFail: 4 },
  { key: 'rp_uncertain', section: 'roadPosition', labelEn: 'Uncertain take/yield', labelZh: '讓行猶豫不決', demeritPerMark: 5, maxMarksBeforeFail: 4 },
  { key: 'rp_too_slow', section: 'roadPosition', labelEn: 'Too slow', labelZh: '車速過慢 / 超速', demeritPerMark: 5, maxMarksBeforeFail: 4 },
  { key: 'rp_stops_close_far', section: 'roadPosition', labelEn: 'Stops too close/too far', labelZh: '停車過近/過遠(過白線)', demeritPerMark: 10, maxMarksBeforeFail: null },
  { key: 'rp_observation', section: 'roadPosition', labelEn: 'Observation', labelZh: '未望盲點 / 忽略鏡面', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'rp_fails_yield', section: 'roadPosition', labelEn: 'Fails to yield/assumes', labelZh: '未讓行人/單車/車輛', demeritPerMark: 10, maxMarksBeforeFail: 3 },
  { key: 'rp_follows_close_blindspot', section: 'roadPosition', labelEn: 'Follows too close/blind spot', labelZh: '跟車太貼 / 停留盲點', demeritPerMark: 10, maxMarksBeforeFail: 3 },

  // VEHICLE HANDLING
  { key: 'vh_parking', section: 'vehicleHandling', labelEn: 'Parking', labelZh: '泊車角度/距離/壓線', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'vh_steering', section: 'vehicleHandling', labelEn: 'Steering', labelZh: '泊車轉向控制', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'vh_signal', section: 'vehicleHandling', labelEn: 'Signal', labelZh: '泊車/起步指揮燈', demeritPerMark: 5, maxMarksBeforeFail: null },
  { key: 'vh_observation', section: 'vehicleHandling', labelEn: 'Observation', labelZh: '倒車/360°觀察', demeritPerMark: 10, maxMarksBeforeFail: null },
];
