import { liveWorldRefs, SimStore } from '../store/useSimStore';
import { IntersectionNode, RoadMapData } from '../types/map';
import { normalizeAngle } from '../utils/geoProjection';
import { queryRoadSemantics, RoadSemanticMatch } from '../utils/roadGeometry';

type CompassDir = 'NB' | 'SB' | 'EB' | 'WB';

interface StopSignTracker {
  intersectionId: string;
  stoppedDuration: number;
  fullyStopped: boolean;
  evaluated: boolean;
  notifiedGoodStop: boolean;
}

interface RedLightStopTracker {
  intersectionId: string;
  stoppedDuration: number;
  fullyStopped: boolean;
}

interface PendingRightOnRed {
  inter: IntersectionNode;
  dir: CompassDir;
  stoppedFirst: boolean;
  hadSignal: boolean;
}

function getCompassApproach(vfx: number, vfz: number): CompassDir {
  if (Math.abs(vfz) >= Math.abs(vfx)) {
    return vfz < 0 ? 'NB' : 'SB';
  }
  return vfx > 0 ? 'EB' : 'WB';
}

/**
 * Stateful ICBC Real-Time Rule Evaluator (Optimized for Vancouver Road Tests).
 * - Eliminates false lane-change deductions using exact 0-based laneIndex + 0.58m hysteresis deadband + 0.45s stability timer
 * - Includes 3-second post-spawn / post-teleport grace period
 * - Enforces BC legal Right-Turn-on-Red & City of Vancouver official Turn Restrictions
 * - Rewards clean full stops and legal Right-Turn-on-Red with positive feedback
 */
export class ICBCRuleEvaluator {
  private lastRoadId: string | null = null;
  private lastForwardDir = true;
  private stableLaneIndex = -1;
  private candidateLaneIndex = -1;
  private candidateLaneTimer = 0;

  private lastInIntersection = false;
  private entryHeadingY = 0;
  private entryApproachDir: CompassDir = 'NB';
  private entryIntersection: IntersectionNode | null = null;
  private stopTracker: StopSignTracker | null = null;
  private redLightStopTracker: RedLightStopTracker | null = null;
  private pendingRightOnRed: PendingRightOnRed | null = null;

  private doubleYellowTimer = 0;
  private laneDriftTimer = 0;
  private bikeLaneTimer = 0;
  private speedingTimer = 0;
  private tailgateTimer = 0;
  private wrongWayTimer = 0;

  public reset() {
    this.lastRoadId = null;
    this.lastForwardDir = true;
    this.stableLaneIndex = -1;
    this.candidateLaneIndex = -1;
    this.candidateLaneTimer = 0;
    this.lastInIntersection = false;
    this.entryIntersection = null;
    this.entryApproachDir = 'NB';
    this.stopTracker = null;
    this.redLightStopTracker = null;
    this.pendingRightOnRed = null;
    this.doubleYellowTimer = 0;
    this.laneDriftTimer = 0;
    this.bikeLaneTimer = 0;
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

    const sem = queryRoadSemantics(x, z, rotY, mapData, liveWorldRefs.playerBridgeLift);

    // Road Tester mode is strictly non-scoring; also apply 3-second grace period after teleport/spawn!
    if (store.mode === 'tester') {
      return sem;
    }
    if (Date.now() - liveWorldRefs.lastTeleportAt < 3000) {
      this.stableLaneIndex = sem.laneIndex;
      this.candidateLaneIndex = -1;
      this.candidateLaneTimer = 0;
      this.lastRoadId = sem.road?.id ?? null;
      this.lastForwardDir = sem.isForwardDirection;
      return sem;
    }

    const roadName = sem.road?.name || 'Vancouver Road';
    const speedLimit = sem.road?.speedLimitKmh ?? 50;
    const clearOfJunction =
      !sem.inIntersectionBox &&
      (sem.nearestIntersection === null || sem.distanceToIntersection > sem.nearestIntersection.setback + 10);

    // 1. Double Solid Yellow Line Crossing (requires continuous straddling clear of intersections)
    if (sem.isCrossingDoubleYellow && clearOfJunction && speedKmh > 6) {
      this.doubleYellowTimer += dt;
      if (this.doubleYellowTimer > 0.9) {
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
      this.doubleYellowTimer = Math.max(0, this.doubleYellowTimer - dt * 2.5);
    }

    // 2. Wrong-way driving (One-way street or oncoming lane)
    if (sem.isWrongWay && clearOfJunction && speedKmh > 8) {
      this.wrongWayTimer += dt;
      if (this.wrongWayTimer > 1.25) {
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
      this.wrongWayTimer = Math.max(0, this.wrongWayTimer - dt * 2.5);
    }

    // 3. Vancouver Green Bike Lane encroachment (debounced 0.7s so brief curb adjustments aren't punished)
    if (sem.isOnBikeLane && clearOfJunction && speedKmh > 6) {
      this.bikeLaneTimer += dt;
      if (this.bikeLaneTimer > 0.75) {
        this.bikeLaneTimer = 0;
        store.recordICBCIncident({
          itemKey: 'rp_too_far_lr',
          titleZh: '駛入綠色單車徑 (Bike Lane Encroachment)',
          titleEn: 'Encroaching on Designated Bike Lane',
          tipZh: '溫哥華綠色單車徑只供單車使用，右轉前需先望右盲點 (按 C 或拖曳滑鼠) 確認無單車才可安全借道。',
          severity: 'major',
          location: roadName,
        });
      }
    } else {
      this.bikeLaneTimer = Math.max(0, this.bikeLaneTimer - dt * 2.5);
    }

    // 4. Lane drift / Too far left or right (only on multi-lane straightaways clear of junctions, > 1.05m off center)
    if (
      clearOfJunction &&
      sem.road &&
      sem.road.lanes >= 4 &&
      sem.laneDeviationMeters > 1.05 &&
      !sem.isCrossingDoubleYellow &&
      speedKmh > 16
    ) {
      this.laneDriftTimer += dt;
      if (this.laneDriftTimer > 2.2) {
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
      this.laneDriftTimer = Math.max(0, this.laneDriftTimer - dt * 1.8);
    }

    // 5. Speeding check (50 km/h arterial / 30 km/h school zone, bikeway & residential)
    const overSpeed = speedKmh - speedLimit;
    if (overSpeed > 7) {
      this.speedingTimer += dt;
      if (this.speedingTimer > 1.9) {
        this.speedingTimer = 0;
        const isSevere = overSpeed > 16;
        store.recordICBCIncident({
          itemKey: 'rp_too_slow',
          titleZh: isSevere
            ? `嚴重超速 (${Math.round(speedKmh)} / 限速 ${speedLimit} km/h)`
            : `超出路段限速 (${Math.round(speedKmh)} / 限速 ${speedLimit} km/h)`,
          titleEn: isSevere ? 'Excessive Speeding (Violation)' : 'Exceeding Speed Limit',
          tipZh: `此路段限速 ${speedLimit} km/h（溫哥華學校區、內街與單車徑限速 30 km/h，主幹道 50 km/h）。`,
          severity: isSevere ? 'violation' : 'minor',
          location: roadName,
        });
      }
    } else {
      this.speedingTimer = Math.max(0, this.speedingTimer - dt * 2.2);
    }

    // 6. Accurate Lane Change Detection (FIXED: uses 0-based laneIndex + 0.58m hysteresis deadband + 0.45s confirm!)
    //    Never falsely fires when driving straight in the same lane!
    if (sem.road && clearOfJunction && speedKmh > 12 && sem.road.lanes >= 4 && sem.laneIndex >= 0) {
      const laneW = sem.road.laneWidth || 3.25;
      const sameSegment =
        this.lastRoadId === sem.road.id && this.lastForwardDir === sem.isForwardDirection;

      if (!sameSegment || this.stableLaneIndex < 0) {
        // Entered a new road segment -> lock baseline cleanly without triggering a lane change
        this.lastRoadId = sem.road.id;
        this.lastForwardDir = sem.isForwardDirection;
        this.stableLaneIndex = sem.laneIndex;
        this.candidateLaneIndex = -1;
        this.candidateLaneTimer = 0;
      } else if (sem.laneIndex !== this.stableLaneIndex) {
        // Require the vehicle center to cross cleanly > 0.58m past the dashed lane boundary
        const posInLane = sem.travelSideOffset - sem.laneIndex * laneW;
        const firmlyInsideNewLane = posInLane > 0.58 && posInLane < laneW - 0.58;
        if (firmlyInsideNewLane && Math.abs(sem.laneIndex - this.stableLaneIndex) === 1) {
          if (this.candidateLaneIndex === sem.laneIndex) {
            this.candidateLaneTimer += dt;
          } else {
            this.candidateLaneIndex = sem.laneIndex;
            this.candidateLaneTimer = dt;
          }

          // Confirm deliberate lane change after staying firmly in new lane for >= 0.45s
          if (this.candidateLaneTimer >= 0.45) {
            const movingRight = sem.laneIndex > this.stableLaneIndex;
            const expectedSig = movingRight ? 'right' : 'left';
            const now = Date.now();
            const checkedShoulder = movingRight
              ? now - t.lastRightShoulderCheckAt < 7000
              : now - t.lastLeftShoulderCheckAt < 7000;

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

            this.stableLaneIndex = sem.laneIndex;
            this.candidateLaneIndex = -1;
            this.candidateLaneTimer = 0;
          }
        }
      } else {
        this.candidateLaneIndex = -1;
        this.candidateLaneTimer = 0;
      }
    } else if (!clearOfJunction) {
      // Reset lane-change candidate inside/near intersections so turns don't trigger lane-change errors
      this.candidateLaneIndex = -1;
      this.candidateLaneTimer = 0;
      this.stableLaneIndex = -1;
    }

    // 7. Stop Sign & Traffic Signal (incl. BC Right-Turn-on-Red & Official Turn Restrictions)
    const inter = sem.nearestIntersection;
    if (inter) {
      const vfx = -Math.sin(rotY);
      const vfz = -Math.cos(rotY);
      const travelAxis: 'ns' | 'ew' = Math.abs(vfz) >= Math.abs(vfx) ? 'ns' : 'ew';
      const approachDir = getCompassApproach(vfx, vfz);

      const mustStopAtSign =
        inter.controlType === 'all_way_stop' ||
        (inter.controlType === 'two_way_stop' && inter.stopAxis === travelAxis);

      const stopZoneOuter = inter.setback + 10.5;
      const stopZoneInner = inter.setback + 0.5;

      if (mustStopAtSign && sem.distanceToIntersection <= stopZoneOuter && sem.distanceToIntersection >= stopZoneInner) {
        if (!this.stopTracker || this.stopTracker.intersectionId !== inter.id) {
          this.stopTracker = {
            intersectionId: inter.id,
            stoppedDuration: 0,
            fullyStopped: false,
            evaluated: false,
            notifiedGoodStop: false,
          };
        }
        if (speedKmh < 0.8) {
          this.stopTracker.stoppedDuration += dt;
          if (this.stopTracker.stoppedDuration >= 0.85) {
            this.stopTracker.fullyStopped = true;
            if (!this.stopTracker.notifiedGoodStop) {
              this.stopTracker.notifiedGoodStop = true;
              store.showPositiveNotice(`✓ STOP 標誌完全停定完成 (${inter.name})`);
            }
          }
        }
      }

      // Track complete stop before RED light (required before legal BC Right Turn on Red!)
      const sig = liveWorldRefs.signals.get(inter.id);
      if (
        sig &&
        (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal')
      ) {
        const aspect = travelAxis === 'ns' ? sig.nsAspect : sig.ewAspect;
        if (
          aspect === 'red' &&
          sem.distanceToIntersection <= inter.setback + 11.0 &&
          sem.distanceToIntersection >= inter.setback + 0.3
        ) {
          if (!this.redLightStopTracker || this.redLightStopTracker.intersectionId !== inter.id) {
            this.redLightStopTracker = {
              intersectionId: inter.id,
              stoppedDuration: 0,
              fullyStopped: false,
            };
          }
          if (speedKmh < 0.9) {
            this.redLightStopTracker.stoppedDuration += dt;
            if (this.redLightStopTracker.stoppedDuration >= 0.75) {
              this.redLightStopTracker.fullyStopped = true;
            }
          }
        }

        // Check Stop Position: stopped past the stop line onto crosswalk at red light
        const legalRightCreep =
          t.turnSignal === 'right' &&
          this.redLightStopTracker?.intersectionId === inter.id &&
          this.redLightStopTracker.fullyStopped;
        if (
          aspect === 'red' &&
          !legalRightCreep &&
          speedKmh < 1.5 &&
          sem.distanceToIntersection < inter.setback + 0.9 &&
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
        this.entryApproachDir = approachDir;
        this.entryIntersection = inter;
        this.pendingRightOnRed = null;

        // A) Red Light (with BC Legal Right-Turn-on-Red!) / Amber Light violation
        if (sig && (inter.controlType === 'traffic_signal' || inter.controlType === 'pedestrian_signal')) {
          const aspect = travelAxis === 'ns' ? sig.nsAspect : sig.ewAspect;
          if (aspect === 'red' && speedKmh > 3) {
            const rightRestr = inter.rightRestrictions?.[approachDir];
            const upperRR = rightRestr?.toUpperCase() || '';
            const blocksRightOnRed =
              Boolean(rightRestr) && (upperRR.includes('NRTOR') || upperRR.includes('NRT'));
            const wantsRightTurn = t.turnSignal === 'right' || t.steeringAngle < -0.18;

            if (wantsRightTurn) {
              if (blocksRightOnRed) {
                store.recordICBCIncident({
                  itemKey: 'rt_fails_yield',
                  titleZh: `違反禁止紅燈右轉標誌 (${inter.name})`,
                  titleEn: 'No Right Turn on Red Violation (V)',
                  tipZh: `此路口設有官方限制標誌（${approachDir}: ${rightRestr}），紅燈期間嚴禁右轉！`,
                  severity: 'violation',
                  location: inter.name,
                });
              } else {
                const stoppedFirst =
                  this.redLightStopTracker?.intersectionId === inter.id &&
                  this.redLightStopTracker.fullyStopped;
                this.pendingRightOnRed = {
                  inter,
                  dir: approachDir,
                  stoppedFirst,
                  hadSignal: t.turnSignal === 'right',
                };
                if (!stoppedFirst) {
                  store.recordICBCIncident({
                    itemKey: 'rt_rolling_stop',
                    titleZh: '紅燈右轉未先完全停定 (Rolling Stop on Red)',
                    titleEn: 'Right Turn on Red Without Complete Stop',
                    tipZh: '卑詩省允許紅燈右轉，但必須先在白色停車線前完全停定至 0 km/h、望右盲點 (C) 並禮讓行人與橫向車流，才可安全右轉！',
                    severity: 'major',
                    location: inter.name,
                  });
                }
              }
            } else {
              store.recordICBCIncident({
                itemKey: 'rp_fails_yield',
                titleZh: `衝紅燈！(${inter.name})`,
                titleEn: 'Red Light Violation (V)',
                tipZh: '衝紅燈屬交通違例 (Violation)，ICBC 路試會即時判定不合格！只有無禁止標誌且完全停定後，方可打右燈 (E) 安全紅燈右轉。',
                severity: 'violation',
                location: inter.name,
              });
            }
          } else if (aspect === 'amber' && speedKmh > 14 && sig.secondsRemaining < 1.5) {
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

        // B) Rolling Stop at Stop Sign
        if (mustStopAtSign && speedKmh > 4) {
          const fullyStopped =
            this.stopTracker?.intersectionId === inter.id && this.stopTracker.fullyStopped;
          if (!fullyStopped) {
            store.recordICBCIncident({
              itemKey: 'lt_rolling_stop',
              titleZh: 'STOP 標誌未完全停定 (Rolling Stop)',
              titleEn: 'Rolling Stop at Stop Sign',
              tipZh: '在溫哥華 STOP Sign 前必須將車速降至 0 km/h 完全停定至少 1 秒並左右掃視，才可起步。',
              severity: 'major',
              location: inter.name,
            });
          }
          if (this.stopTracker) this.stopTracker.evaluated = true;
        }
      }

      // Detect exiting intersection box -> Verify Right-on-Red completion, Turn Restrictions & Turn Skills
      if (!sem.inIntersectionBox && this.lastInIntersection && this.entryIntersection) {
        const turnDelta = normalizeAngle(rotY - this.entryHeadingY);
        const turnDeg = (turnDelta * 180) / Math.PI;
        const now = Date.now();
        const entryInter = this.entryIntersection;
        const entryDir = this.entryApproachDir;

        if (this.pendingRightOnRed) {
          if (turnDeg > -45) {
            store.recordICBCIncident({
              itemKey: 'rp_fails_yield',
              titleZh: `衝紅燈！(${this.pendingRightOnRed.inter.name})`,
              titleEn: 'Red Light Violation - Proceeded Straight/Left on Red (V)',
              tipZh: '紅燈期間僅允許完全停定後安全右轉，直行或左轉均屬嚴重衝紅燈違規 (Violation)！',
              severity: 'violation',
              location: this.pendingRightOnRed.inter.name,
            });
          } else if (this.pendingRightOnRed.stoppedFirst) {
            store.showPositiveNotice(`✓ 合法完成 BC 紅燈右轉 (${entryInter.name})`);
          }
          this.pendingRightOnRed = null;
        }

        if (turnDeg > 52) {
          const leftRestr = entryInter.leftRestrictions?.[entryDir];
          if (leftRestr) {
            store.recordICBCIncident({
              itemKey: 'lt_improper_turn',
              titleZh: `違反禁止左轉標誌 (${entryInter.name})`,
              titleEn: `Prohibited Left Turn Violation (${entryDir}: ${leftRestr})`,
              tipZh: `溫哥華官方轉彎限制：此路口 ${entryDir} 方向設有「禁止左轉」(${leftRestr})，違規左轉將即時不合格 (V)！`,
              severity: 'violation',
              location: entryInter.name,
            });
          }
          if (t.turnSignal !== 'left') {
            store.recordICBCIncident({
              itemKey: 'lt_signal',
              titleZh: '左轉未打左指揮燈',
              titleEn: 'Left Turn - No Signal',
              tipZh: '左轉進入路口前應提早打左指揮燈 (Q)。',
              severity: 'minor',
              location: entryInter.name,
            });
          }
          if (now - t.lastLeftShoulderCheckAt > 8000) {
            store.recordICBCIncident({
              itemKey: 'lt_observation',
              titleZh: '左轉未望左盲點與對頭車 (Observation)',
              titleEn: 'Left Turn - Insufficient Observation',
              tipZh: '左轉前必須觀察左盲點 (Z) 及斑馬線行人。',
              severity: 'major',
              location: entryInter.name,
            });
          }
          if (t.turnSignal === 'left') store.setTurnSignal('off');
        } else if (turnDeg < -52) {
          const rightRestr = entryInter.rightRestrictions?.[entryDir];
          const upperRR = rightRestr?.toUpperCase() || '';
          if (rightRestr && upperRR.includes('NRT') && !upperRR.includes('NRTOR')) {
            store.recordICBCIncident({
              itemKey: 'rt_improper_turn',
              titleZh: `違反禁止右轉標誌 (${entryInter.name})`,
              titleEn: `Prohibited Right Turn Violation (${entryDir}: ${rightRestr})`,
              tipZh: `溫哥華官方轉彎限制：此路口 ${entryDir} 方向設有「禁止右轉」(${rightRestr})，違規右轉屬交通違例 (V)！`,
              severity: 'violation',
              location: entryInter.name,
            });
          }
          if (t.turnSignal !== 'right') {
            store.recordICBCIncident({
              itemKey: 'rt_signal',
              titleZh: '右轉未打右指揮燈',
              titleEn: 'Right Turn - No Signal',
              tipZh: '右轉前應提早打右指揮燈 (E)。',
              severity: 'minor',
              location: entryInter.name,
            });
          }
          if (now - t.lastRightShoulderCheckAt > 8000) {
            store.recordICBCIncident({
              itemKey: 'rt_observation',
              titleZh: '右轉未望右盲點 / 單車徑 (Right Shoulder Check)',
              titleEn: 'Right Turn - Missed Right Shoulder Check',
              tipZh: '溫哥華右轉必考重點：右轉前必須做右盲點檢查 (按 C 或拖曳滑鼠) 提防單車徑單車！',
              severity: 'major',
              location: entryInter.name,
            });
          }
          if (t.turnSignal === 'right') store.setTurnSignal('off');
        }
        this.entryIntersection = null;
        this.redLightStopTracker = null;
      }

      this.lastInIntersection = sem.inIntersectionBox;
    }

    // 8. Crosswalk Pedestrian Yield Check
    if (speedKmh > 4) {
      const vfx = -Math.sin(rotY);
      const vfz = -Math.cos(rotY);
      for (const ped of liveWorldRefs.activeCrosswalkPeds) {
        if (!ped.isInCrosswalk) continue;
        const dx = ped.x - x;
        const dz = ped.z - z;
        const dist = Math.hypot(dx, dz);
        const forwardDot = (dx * vfx + dz * vfz) / (dist || 1);
        if (dist < 6.0 && forwardDot > 0.45) {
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

    // 9. Cyclist Proximity / 1m Safe Passing Check
    if (speedKmh > 8) {
      for (const cyc of liveWorldRefs.cyclists) {
        const dist = Math.hypot(cyc.x - x, cyc.z - z);
        if (dist < 2.5) {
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
        if (dist < 7.0 && dist > 2.2) {
          const dot = (dx * vfx + dz * vfz) / dist;
          if (dot > 0.92) {
            tooClose = true;
            break;
          }
        }
      }
      if (tooClose) {
        this.tailgateTimer += dt;
        if (this.tailgateTimer > 2.0) {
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
