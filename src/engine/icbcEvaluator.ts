import { liveWorldRefs, SimStore } from '../store/useSimStore';
import { IntersectionNode, RoadMapData } from '../types/map';
import { normalizeAngle } from '../utils/geoProjection';
import { queryRoadSemantics, RoadSemanticMatch } from '../utils/roadGeometry';

interface StopSignTracker {
  intersectionId: string;
  stoppedDuration: number;
  fullyStopped: boolean;
  evaluated: boolean;
}

/**
 * Stateful ICBC Real-Time Rule Evaluator.
 * Runs inside the simulation tick (throttled ~10 Hz) to detect Vancouver ICBC road test errors.
 */
export class ICBCRuleEvaluator {
  private lastRoadId: string | null = null;
  private lastLaneSign = 0;
  private lastInIntersection = false;
  private entryHeadingY = 0;
  private entryIntersection: IntersectionNode | null = null;
  private stopTracker: StopSignTracker | null = null;
  private doubleYellowTimer = 0;
  private laneDriftTimer = 0;
  private speedingTimer = 0;
  private tailgateTimer = 0;
  private wrongWayTimer = 0;

  public reset() {
    this.lastRoadId = null;
    this.lastLaneSign = 0;
    this.lastInIntersection = false;
    this.entryIntersection = null;
    this.stopTracker = null;
    this.doubleYellowTimer = 0;
    this.laneDriftTimer = 0;
    this.speedingTimer = 0;
    this.tailgateTimer = 0;
    this.wrongWayTimer = 0;
  }

  public evaluate(dt: number, mapData: RoadMapData, store: SimStore): RoadSemanticMatch {
    const t = store.telemetry;
    const x = liveWorldRefs.playerPos.x;
    const z = liveWorldRefs.playerPos.z;
    const rotY = liveWorldRefs.playerRotY;
    const speedKmh = Math.abs(liveWorldRefs.playerSpeedMs) * 3.6;

    const sem = queryRoadSemantics(x, z, rotY, mapData);
    const roadName = sem.road?.name || 'Vancouver Road';
    const speedLimit = sem.road?.speedLimitKmh ?? 50;

    // 1. Double Solid Yellow Line Crossing
    if (sem.isCrossingDoubleYellow && speedKmh > 4) {
      this.doubleYellowTimer += dt;
      if (this.doubleYellowTimer > 0.65) {
        this.doubleYellowTimer = 0;
        store.recordICBCIncident({
          itemKey: 'rp_lane_change_location',
          titleZh: '壓過雙黃實線 (Double Solid Yellow)',
          titleEn: 'Crossing Double Solid Yellow Line',
          tipZh: '溫哥華主幹道中央雙黃實線嚴禁跨越或壓線行駛，請保持在右側車道中央。',
          severity: 'violation',
          location: roadName,
        });
      }
    } else {
      this.doubleYellowTimer = Math.max(0, this.doubleYellowTimer - dt * 2);
    }

    // 2. Wrong-way driving (One-way street or oncoming lane)
    if (sem.isWrongWay && speedKmh > 6) {
      this.wrongWayTimer += dt;
      if (this.wrongWayTimer > 1.0) {
        this.wrongWayTimer = 0;
        store.recordICBCIncident({
          itemKey: 'rp_lane_change_location',
          titleZh: '逆線行駛 (Wrong Way)',
          titleEn: 'Driving Wrong Way / Oncoming Lane',
          tipZh: '你正逆向駛入單行道或對頭車道！這是嚴重違規 (V)，請立即安全靠右返回正確車道。',
          severity: 'violation',
          location: roadName,
        });
      }
    } else {
      this.wrongWayTimer = Math.max(0, this.wrongWayTimer - dt * 2);
    }

    // 3. Vancouver Green Bike Lane encroachment
    if (sem.isOnBikeLane && speedKmh > 5) {
      store.recordICBCIncident({
        itemKey: 'rp_too_far_lr',
        titleZh: '駛入綠色單車徑 (Bike Lane Encroachment)',
        titleEn: 'Encroaching on Designated Bike Lane',
        tipZh: '溫哥華綠色單車徑只供單車使用，右轉前需先望右盲點 (按 C 或拖曳滑鼠) 確認無單車才可安全借道。',
        severity: 'major',
        location: roadName,
      });
    }

    // 4. Lane drift / Too far left or right
    if (!sem.inIntersectionBox && sem.laneDeviationMeters > 0.85 && !sem.isCrossingDoubleYellow && speedKmh > 12) {
      this.laneDriftTimer += dt;
      if (this.laneDriftTimer > 1.5) {
        this.laneDriftTimer = 0;
        store.recordICBCIncident({
          itemKey: 'rp_too_far_lr',
          titleZh: '偏離車道中央 / 壓白色虛線',
          titleEn: 'Too far left/right (Lane Drift)',
          tipZh: '行車時應保持車輛置中於車道內；如需轉線請先打指揮燈 (Q/E) 並望盲點 (Z/C)。',
          severity: 'minor',
          location: roadName,
        });
      }
    } else {
      this.laneDriftTimer = Math.max(0, this.laneDriftTimer - dt);
    }

    // 5. Speeding check (50 km/h arterial / 30 km/h bikeway & residential)
    const overSpeed = speedKmh - speedLimit;
    if (overSpeed > 6) {
      this.speedingTimer += dt;
      if (this.speedingTimer > 1.6) {
        this.speedingTimer = 0;
        const isSevere = overSpeed > 15;
        store.recordICBCIncident({
          itemKey: 'rp_too_slow',
          titleZh: isSevere
            ? `嚴重超速 (${Math.round(speedKmh)} / 限速 ${speedLimit} km/h)`
            : `超出路段限速 (${Math.round(speedKmh)} / 限速 ${speedLimit} km/h)`,
          titleEn: isSevere ? 'Excessive Speeding (Violation)' : 'Exceeding Speed Limit',
          tipZh: `此路段限速 ${speedLimit} km/h（溫哥華內街及 W 10th 單車徑限速 30 km/h，主幹道 50 km/h）。`,
          severity: isSevere ? 'violation' : 'minor',
          location: roadName,
        });
      }
    } else {
      this.speedingTimer = Math.max(0, this.speedingTimer - dt * 2);
    }

    // 6. Lane Change Signal & Shoulder Check detection
    if (sem.road && !sem.inIntersectionBox && speedKmh > 10 && sem.road.lanes >= 4) {
      const laneBucket = Math.round(sem.distanceFromCenter / 3.5);
      if (this.lastRoadId === sem.road.id && laneBucket !== this.lastLaneSign && Math.abs(laneBucket - this.lastLaneSign) === 1) {
        const movingRight = sem.isForwardDirection
          ? laneBucket > this.lastLaneSign
          : laneBucket < this.lastLaneSign;
        const expectedSig = movingRight ? 'right' : 'left';
        const now = Date.now();
        const checkedShoulder = movingRight
          ? now - t.lastRightShoulderCheckAt < 6500
          : now - t.lastLeftShoulderCheckAt < 6500;

        if (t.turnSignal !== expectedSig) {
          store.recordICBCIncident({
            itemKey: 'rp_signal',
            titleZh: `轉線未打${movingRight ? '右' : '左'}指揮燈`,
            titleEn: 'Lane Change Without Signal',
            tipZh: `轉線前必須預早打${movingRight ? '右 (E)' : '左 (Q)'}指揮燈，讓周圍車輛知悉意圖。`,
            severity: 'minor',
            location: roadName,
          });
        }
        if (!checkedShoulder) {
          store.recordICBCIncident({
            itemKey: 'rp_observation',
            titleZh: `轉線未望${movingRight ? '右' : '左'}盲點 (Shoulder Check)`,
            titleEn: 'No Shoulder Check Before Lane Change',
            tipZh: `ICBC 規定每次轉線前必須按 ${movingRight ? 'C' : 'Z'} 或用滑鼠拖曳回頭望盲點！`,
            severity: 'major',
            location: roadName,
          });
        }
      }
      this.lastLaneSign = laneBucket;
      this.lastRoadId = sem.road.id;
    }

    // 7. Stop Sign Approach & Complete Stop Tracking
    const inter = sem.nearestIntersection;
    if (inter) {
      const vfx = -Math.sin(rotY);
      const vfz = -Math.cos(rotY);
      const travelAxis: 'ns' | 'ew' = Math.abs(vfz) >= Math.abs(vfx) ? 'ns' : 'ew';

      const mustStopAtSign =
        inter.controlType === 'all_way_stop' ||
        (inter.controlType === 'two_way_stop' && inter.stopAxis === travelAxis);

      const stopZoneOuter = inter.setback + 8.5;
      const stopZoneInner = inter.setback + 0.5;

      if (mustStopAtSign && sem.distanceToIntersection <= stopZoneOuter && sem.distanceToIntersection >= stopZoneInner) {
        if (!this.stopTracker || this.stopTracker.intersectionId !== inter.id) {
          this.stopTracker = {
            intersectionId: inter.id,
            stoppedDuration: 0,
            fullyStopped: false,
            evaluated: false,
          };
        }
        if (speedKmh < 0.7) {
          this.stopTracker.stoppedDuration += dt;
          if (this.stopTracker.stoppedDuration >= 0.9) {
            this.stopTracker.fullyStopped = true;
          }
        }
      }

      // Check Stop Position: stopped past the stop line onto crosswalk at red light
      const sig = liveWorldRefs.signals.get(inter.id);
      if (
        sig &&
        (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal')
      ) {
        const aspect = travelAxis === 'ns' ? sig.nsAspect : sig.ewAspect;
        if (
          aspect === 'red' &&
          speedKmh < 1.5 &&
          sem.distanceToIntersection < inter.setback + 1.1 &&
          sem.distanceToIntersection > inter.setback - 2.2
        ) {
          store.recordICBCIncident({
            itemKey: 'rp_stops_close_far',
            titleZh: '紅燈停車越過白色停車線 / 佔用斑馬線',
            titleEn: 'Stops Too Close / Over Stop Line',
            tipZh: '紅燈或 STOP 標誌前必須完全停在白色粗實停車線 (Stop Line) 之後，不可壓上斑馬線。',
            severity: 'major',
            location: inter.name,
          });
        }
      }

      // Detect entering intersection box!
      if (sem.inIntersectionBox && !this.lastInIntersection) {
        this.entryHeadingY = rotY;
        this.entryIntersection = inter;

        // A) Check Red Light / Amber Light violation
        if (sig && (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal')) {
          const aspect = travelAxis === 'ns' ? sig.nsAspect : sig.ewAspect;
          if (aspect === 'red' && speedKmh > 5) {
            store.recordICBCIncident({
              itemKey: 'rp_fails_yield',
              titleZh: `衝紅燈！(${inter.name})`,
              titleEn: 'Red Light Violation (V)',
              tipZh: '衝紅燈屬交通違例 (Violation)，ICBC 路試會即時判定不合格！見黃燈即應準備減速停定。',
              severity: 'violation',
              location: inter.name,
            });
          } else if (aspect === 'amber' && speedKmh > 12 && sig.secondsRemaining < 1.8) {
            store.recordICBCIncident({
              itemKey: 'lt_amber_light',
              titleZh: `尾段黃燈強行衝過路口 (${inter.name})`,
              titleEn: 'Amber Light Violation',
              tipZh: '黃燈亮起時若仍可安全停定，切勿加速衝燈。',
              severity: 'major',
              location: inter.name,
            });
          }
        }

        // B) Check Rolling Stop at Stop Sign
        if (mustStopAtSign && speedKmh > 4) {
          const fullyStopped =
            this.stopTracker?.intersectionId === inter.id && this.stopTracker.fullyStopped;
          if (!fullyStopped) {
            store.recordICBCIncident({
              itemKey: 'lt_rolling_stop',
              titleZh: `STOP 標誌未完全停定 (Rolling Stop)`,
              titleEn: 'Rolling Stop at Stop Sign',
              tipZh: '在溫哥華 STOP Sign 前必須將車速降至 0 km/h 完全停定至少 1–2 秒並左右掃視，才可起步。',
              severity: 'major',
              location: inter.name,
            });
          }
          if (this.stopTracker) this.stopTracker.evaluated = true;
        }
      }

      // Detect exiting intersection box -> Check if driver made a Left or Right Turn!
      if (!sem.inIntersectionBox && this.lastInIntersection && this.entryIntersection) {
        const turnDelta = normalizeAngle(rotY - this.entryHeadingY);
        const turnDeg = (turnDelta * 180) / Math.PI;
        const now = Date.now();

        if (turnDeg > 52) {
          // Completed a LEFT TURN (+rotY is counter-clockwise = Left!)
          if (t.turnSignal !== 'left') {
            store.recordICBCIncident({
              itemKey: 'lt_signal',
              titleZh: '左轉未打左指揮燈',
              titleEn: 'Left Turn - No Signal',
              tipZh: '左轉進入路口前應提早打左指揮燈 (Q)。',
              severity: 'minor',
              location: this.entryIntersection.name,
            });
          }
          if (now - t.lastLeftShoulderCheckAt > 7500) {
            store.recordICBCIncident({
              itemKey: 'lt_observation',
              titleZh: '左轉未望左盲點與對頭車 (Observation)',
              titleEn: 'Left Turn - Insufficient Observation',
              tipZh: '左轉前必須觀察左盲點 (Z) 及斑馬線行人。',
              severity: 'major',
              location: this.entryIntersection.name,
            });
          }
          // Auto-cancel left turn signal after completing left turn
          if (t.turnSignal === 'left') store.setTurnSignal('off');
        } else if (turnDeg < -52) {
          // Completed a RIGHT TURN (-rotY is clockwise = Right!)
          if (t.turnSignal !== 'right') {
            store.recordICBCIncident({
              itemKey: 'rt_signal',
              titleZh: '右轉未打右指揮燈',
              titleEn: 'Right Turn - No Signal',
              tipZh: '右轉前應提早打右指揮燈 (E)。',
              severity: 'minor',
              location: this.entryIntersection.name,
            });
          }
          if (now - t.lastRightShoulderCheckAt > 7500) {
            store.recordICBCIncident({
              itemKey: 'rt_observation',
              titleZh: '右轉未望右盲點 / 單車徑 (Right Shoulder Check)',
              titleEn: 'Right Turn - Missed Right Shoulder Check',
              tipZh: '溫哥華右轉必考重點：右轉前必須做右盲點檢查 (按 C 或拖曳滑鼠) 提防單車徑單車！',
              severity: 'major',
              location: this.entryIntersection.name,
            });
          }
          // Auto-cancel right turn signal after completing right turn
          if (t.turnSignal === 'right') store.setTurnSignal('off');
        }
        this.entryIntersection = null;
      }

      this.lastInIntersection = sem.inIntersectionBox;
    }

    // 8. Crosswalk Pedestrian Yield Check (Feature 8!)
    if (speedKmh > 4) {
      const vfx = -Math.sin(rotY);
      const vfz = -Math.cos(rotY);
      for (const ped of liveWorldRefs.activeCrosswalkPeds) {
        if (!ped.isInCrosswalk) continue;
        const dx = ped.x - x;
        const dz = ped.z - z;
        const dist = Math.hypot(dx, dz);
        const forwardDot = (dx * vfx + dz * vfz) / (dist || 1);
        if (dist < 6.2 && forwardDot > 0.45) {
          store.recordICBCIncident({
            itemKey: 'rp_fails_yield',
            titleZh: '未禮讓斑馬線過路行人！(Dangerous Action)',
            titleEn: 'Fails to Yield to Pedestrian in Crosswalk',
            tipZh: '卑詩省交通法規定：行人踏入斑馬線時必須完全停車讓行，切勿搶行或貼近行人通過！',
            severity: 'dangerous_action',
            location: roadName,
          });
          break;
        }
      }
    }

    // 9. Cyclist Proximity / Right Hook Check
    if (speedKmh > 8) {
      for (const cyc of liveWorldRefs.cyclists) {
        const dist = Math.hypot(cyc.x - x, cyc.z - z);
        if (dist < 2.6) {
          store.recordICBCIncident({
            itemKey: 'rt_fails_yield',
            titleZh: '過度貼近單車手 (未保持 1 米安全距離)',
            titleEn: 'Too Close to Cyclist (1m Safe Passing Law)',
            tipZh: 'BC 省法例規定超越或並行單車時須保持至少 1 米安全距離，右轉須讓行單車徑單車！',
            severity: 'dangerous_action',
            location: roadName,
          });
          break;
        }
      }
    }

    // 10. Tailgating AI Cars (Follows too close)
    if (speedKmh > 18) {
      const vfx = -Math.sin(rotY);
      const vfz = -Math.cos(rotY);
      let tooClose = false;
      for (const ai of liveWorldRefs.aiCars) {
        const dx = ai.x - x;
        const dz = ai.z - z;
        const dist = Math.hypot(dx, dz);
        if (dist < 7.2 && dist > 2.2) {
          const dot = (dx * vfx + dz * vfz) / dist;
          if (dot > 0.92) {
            tooClose = true;
            break;
          }
        }
      }
      if (tooClose) {
        this.tailgateTimer += dt;
        if (this.tailgateTimer > 1.8) {
          this.tailgateTimer = 0;
          store.recordICBCIncident({
            itemKey: 'rp_follows_close_blindspot',
            titleZh: '跟車太貼 (Follows Too Close)',
            titleEn: 'Follows Too Close (< 2-Second Rule)',
            tipZh: 'ICBC 要求市區保持至少 2 秒以上跟車距離，留出充足煞車空間。',
            severity: 'major',
            location: roadName,
          });
        }
      } else {
        this.tailgateTimer = Math.max(0, this.tailgateTimer - dt * 2);
      }
    }

    return sem;
  }
}
