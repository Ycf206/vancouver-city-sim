import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { ICBCRuleEvaluator } from '../../engine/icbcEvaluator';
import { evaluateParkingBay } from '../../engine/parkingEvaluator';
import { AutoGear, GearValue, ManualGear } from '../../types/vehicle';
import { degToRad } from '../../utils/geoProjection';

const WHEELBASE = 2.68;
const MAX_STEER = 0.62; // ~35.5 degrees
const AUTO_GEARS: AutoGear[] = ['P', 'R', 'N', 'D'];
const MANUAL_GEARS: ManualGear[] = ['R', 'N', '1', '2', '3', '4', '5'];
const MANUAL_GEAR_MAX_KMH: Record<ManualGear, number> = {
  R: 22,
  N: 0,
  '1': 28,
  '2': 52,
  '3': 82,
  '4': 115,
  '5': 145,
};

export const PlayerVehicle: React.FC = () => {
  const { gl, scene, camera, size } = useThree();
  const rbRef = useRef<RapierRigidBody>(null);
  const exteriorGroupRef = useRef<THREE.Group>(null);
  const cockpitGroupRef = useRef<THREE.Group>(null);
  const steeringWheelRef = useRef<THREE.Group>(null);
  const wheelFLRef = useRef<THREE.Group>(null);
  const wheelFRRef = useRef<THREE.Group>(null);
  const leftTurnIndRef = useRef<THREE.MeshStandardMaterial>(null);
  const rightTurnIndRef = useRef<THREE.MeshStandardMaterial>(null);

  const cameraMode = useSimStore((s) => s.cameraMode);
  const mode = useSimStore((s) => s.mode);
  const activeMap = useSimStore((s) => s.activeMap);
  const activeParkingBay = useSimStore((s) => s.activeParkingBay);

  // Persistent input & physics state (ref-based for 60fps with zero React re-renders)
  const keysRef = useRef<Record<string, boolean>>({});
  const mouseLookRef = useRef({
    dragging: false,
    lastX: 0,
    lastY: 0,
    targetYaw: 0,
    targetPitch: 0,
    currentYaw: 0,
    currentPitch: 0,
  });
  const physRef = useRef({
    speedMs: 0,
    steering: 0,
    rotY: activeMap.spawn.rotationY,
    rpm: 850,
    hudTimer: 0,
    evalTimer: 0,
    frameCounter: 0,
    blinkTimer: 0,
    prevClutch: 0,
    userEngaged: false,
  });

  const icbcEvaluator = useMemo(() => new ICBCRuleEvaluator(), []);

  // Reset evaluator when mode or map changes
  useEffect(() => {
    icbcEvaluator.reset();
  }, [mode, activeMap.id, icbcEvaluator]);

  // 3 Live WebGLRenderTargets + Mirror Cameras + Orthographic Screen-Space PIP Overlay Scene
  const mirrorRig = useMemo(() => {
    const createRT = () => {
      const rt = new THREE.WebGLRenderTarget(256, 136, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
      });
      rt.texture.wrapS = THREE.RepeatWrapping;
      rt.texture.repeat.set(-1, 1); // True mirror horizontal reflection!
      rt.texture.offset.set(1, 0);
      return rt;
    };

    const rtLeft = createRT();
    const rtCenter = createRT();
    const rtRight = createRT();

    const camLeft = new THREE.PerspectiveCamera(46, 256 / 136, 0.2, 220);
    const camCenter = new THREE.PerspectiveCamera(44, 256 / 136, 0.2, 240);
    const camRight = new THREE.PerspectiveCamera(46, 256 / 136, 0.2, 220);

    // Orthographic HUD scene for crisp live mirror overlays at top-left / top-center / top-right
    const hudScene = new THREE.Scene();
    const hudCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);

    const makeQuad = (tex: THREE.Texture) => {
      const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      hudScene.add(mesh);
      return mesh;
    };

    const quadLeft = makeQuad(rtLeft.texture);
    const quadCenter = makeQuad(rtCenter.texture);
    const quadRight = makeQuad(rtRight.texture);

    return {
      rtLeft,
      rtCenter,
      rtRight,
      camLeft,
      camCenter,
      camRight,
      hudScene,
      hudCam,
      quadLeft,
      quadCenter,
      quadRight,
    };
  }, []);

  useEffect(() => {
    return () => {
      mirrorRig.rtLeft.dispose();
      mirrorRig.rtCenter.dispose();
      mirrorRig.rtRight.dispose();
    };
  }, [mirrorRig]);

  // Keyboard & Mouse Free-Look event listeners
  useEffect(() => {
    const isTypingInInput = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select';
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingInInput(e.target)) return;
      const code = e.code;
      keysRef.current[code] = true;

      const store = useSimStore.getState();
      const t = store.telemetry;

      // Turn signals
      if (code === 'KeyZ' || code === 'BracketLeft') {
        store.setTurnSignal('left');
      } else if (code === 'KeyC' || code === 'BracketRight') {
        store.setTurnSignal('right');
      } else if (code === 'KeyH') {
        store.setTurnSignal('hazard');
      } else if (code === 'Space') {
        e.preventDefault();
        store.toggleHandbrake();
      } else if (code === 'KeyV') {
        const order: Array<'cockpit' | 'chase' | 'topdown'> = ['cockpit', 'chase', 'topdown'];
        const next = order[(order.indexOf(store.cameraMode) + 1) % order.length];
        store.setCameraMode(next);
      } else if (code === 'KeyR') {
        store.resetVehicleToSpawn();
      } else if (code === 'KeyK') {
        store.restartEngine();
      } else if (code === 'KeyM') {
        store.toggleMirrorsEnabled();
      }

      // Direct gear keys (1-4 in auto = P/R/N/D; F/G shift down/up in both modes)
      if (t.transmission === 'auto') {
        if (code === 'Digit1') store.setGear('P');
        else if (code === 'Digit2') store.setGear('R');
        else if (code === 'Digit3') store.setGear('N');
        else if (code === 'Digit4') store.setGear('D');
        else if (code === 'KeyG' || code === 'Period') {
          const idx = AUTO_GEARS.indexOf(t.gear as AutoGear);
          if (idx < AUTO_GEARS.length - 1) store.setGear(AUTO_GEARS[idx + 1]);
        } else if (code === 'KeyF' || code === 'Comma') {
          const idx = AUTO_GEARS.indexOf(t.gear as AutoGear);
          if (idx > 0) store.setGear(AUTO_GEARS[idx - 1]);
        }
      } else {
        if (code === 'Digit0' || code === 'Backquote') store.setGear('R');
        else if (code === 'KeyN') store.setGear('N');
        else if (code === 'Digit1') store.setGear('1');
        else if (code === 'Digit2') store.setGear('2');
        else if (code === 'Digit3') store.setGear('3');
        else if (code === 'Digit4') store.setGear('4');
        else if (code === 'Digit5') store.setGear('5');
        else if (code === 'KeyG' || code === 'Period') {
          const idx = MANUAL_GEARS.indexOf(t.gear as ManualGear);
          if (idx < MANUAL_GEARS.length - 1) store.setGear(MANUAL_GEARS[idx + 1]);
        } else if (code === 'KeyF' || code === 'Comma') {
          const idx = MANUAL_GEARS.indexOf(t.gear as ManualGear);
          if (idx > 0) store.setGear(MANUAL_GEARS[idx - 1]);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };

    const dom = gl.domElement;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 0 || e.button === 2) {
        mouseLookRef.current.dragging = true;
        mouseLookRef.current.lastX = e.clientX;
        mouseLookRef.current.lastY = e.clientY;
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!mouseLookRef.current.dragging) return;
      const dx = e.clientX - mouseLookRef.current.lastX;
      const dy = e.clientY - mouseLookRef.current.lastY;
      mouseLookRef.current.lastX = e.clientX;
      mouseLookRef.current.lastY = e.clientY;
      mouseLookRef.current.targetYaw = THREE.MathUtils.clamp(
        mouseLookRef.current.targetYaw - dx * 0.0065,
        -2.75,
        2.75
      );
      mouseLookRef.current.targetPitch = THREE.MathUtils.clamp(
        mouseLookRef.current.targetPitch - dy * 0.0045,
        -0.52,
        0.62
      );
    };
    const onPointerUp = () => {
      mouseLookRef.current.dragging = false;
      mouseLookRef.current.targetYaw = 0;
      mouseLookRef.current.targetPitch = 0;
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('contextmenu', onContextMenu);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('contextmenu', onContextMenu);
    };
  }, [gl]);

  // Temp vectors to avoid GC allocations in 60fps loop
  const tmpEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpCamPos = useMemo(() => new THREE.Vector3(), []);
  const tmpLookAt = useMemo(() => new THREE.Vector3(), []);

  // Main Simulation Loop + Custom Render Pipeline (Main Camera + Live Mirror HUD Overlay)
  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const rb = rbRef.current;
    const store = useSimStore.getState();
    const keys = keysRef.current;
    const phys = physRef.current;
    const look = mouseLookRef.current;

    if (rb) {
      // Handle pending teleport/spawn reset
      if (liveWorldRefs.pendingReset) {
        const rst = liveWorldRefs.pendingReset;
        liveWorldRefs.pendingReset = null;
        rb.setTranslation({ x: rst.x, y: 0.66, z: rst.z }, true);
        tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rst.rotationY);
        rb.setRotation({ x: tmpQuat.x, y: tmpQuat.y, z: tmpQuat.z, w: tmpQuat.w }, true);
        rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        phys.speedMs = 0;
        phys.steering = 0;
        phys.rotY = rst.rotationY;
        phys.rpm = 850;
        phys.userEngaged = false;
        icbcEvaluator.reset();
      }

      // Keep vehicle strictly upright (zero roll/pitch) and at safe ground clearance
      const q = rb.rotation();
      tmpQuat.set(q.x, q.y, q.z, q.w);
      tmpEuler.setFromQuaternion(tmpQuat, 'YXZ');
      phys.rotY = tmpEuler.y;
      if (Math.abs(tmpEuler.x) > 0.01 || Math.abs(tmpEuler.z) > 0.01) {
        tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), phys.rotY);
        rb.setRotation({ x: tmpQuat.x, y: tmpQuat.y, z: tmpQuat.z, w: tmpQuat.w }, true);
      }

      const t = store.telemetry;
      const throttle = keys['KeyW'] || keys['ArrowUp'] ? 1 : 0;
      const brake = keys['KeyS'] || keys['ArrowDown'] ? 1 : 0;
      const steerLeft = keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0;
      const steerRight = keys['KeyD'] || keys['ArrowRight'] ? 1 : 0;
      const clutch = keys['ShiftLeft'] || keys['ShiftRight'] ? 1 : 0;
      if (throttle > 0) phys.userEngaged = true;

      // Smooth steering input with realistic self-centering when moving
      const steerInput = steerLeft - steerRight;
      const speedKmhAbs = Math.abs(phys.speedMs) * 3.6;
      const speedLimitSteer = THREE.MathUtils.lerp(MAX_STEER, MAX_STEER * 0.42, Math.min(1, speedKmhAbs / 70));
      if (steerInput !== 0) {
        phys.steering = THREE.MathUtils.clamp(
          phys.steering + steerInput * dt * 2.35,
          -speedLimitSteer,
          speedLimitSteer
        );
      } else {
        // Natural caster self-centering proportional to vehicle movement
        const returnRate = 1.6 + Math.min(4.2, Math.abs(phys.speedMs) * 0.45);
        if (Math.abs(phys.steering) < returnRate * dt) phys.steering = 0;
        else phys.steering -= Math.sign(phys.steering) * returnRate * dt;
      }

      // Longitudinal acceleration based on Auto (P/R/N/D) or Manual (R/N/1-5) gear
      const gear = t.gear;
      let accel = 0;
      let maxFwdMs = 24;
      let maxRevMs = 6.2;

      if (gear === 'P') {
        phys.speedMs = 0;
        phys.rpm = 800 + throttle * 1600;
      } else if (t.handbrake) {
        const brakeDecel = 15 * dt;
        if (Math.abs(phys.speedMs) <= brakeDecel) phys.speedMs = 0;
        else phys.speedMs -= Math.sign(phys.speedMs) * brakeDecel;
        phys.rpm = 850 + throttle * 1400;
      } else if (t.transmission === 'auto') {
        if (gear === 'N') {
          accel = 0;
          phys.rpm = 850 + throttle * 3500;
        } else if (gear === 'D') {
          if (throttle > 0) accel = 6.2 * throttle;
          else if (brake === 0 && phys.userEngaged && phys.speedMs < 1.35) accel = 1.1; // Realistic auto creep after driving begins
          if (brake > 0) {
            if (phys.speedMs > 0.15) accel = -11.5 * brake;
            else phys.speedMs = 0;
          }
          phys.speedMs = Math.max(0, Math.min(maxFwdMs, phys.speedMs + accel * dt));
        } else if (gear === 'R') {
          if (throttle > 0) accel = -3.8 * throttle;
          else if (brake === 0 && phys.userEngaged && phys.speedMs > -1.1) accel = -0.9; // Reverse idle creep after driving begins
          if (brake > 0) {
            if (phys.speedMs < -0.15) accel = 11.5 * brake;
            else phys.speedMs = 0;
          }
          phys.speedMs = Math.min(0, Math.max(-maxRevMs, phys.speedMs + accel * dt));
        }
        // Passive rolling resistance
        if (throttle === 0 && brake === 0 && gear === 'N') {
          phys.speedMs *= Math.max(0, 1 - dt * 0.65);
        }
        phys.rpm =
          gear === 'N'
            ? 850 + throttle * 3200
            : Math.min(6200, 900 + Math.abs(phys.speedMs) * 195 + throttle * 1400);
      } else {
        // MANUAL TRANSMISSION MODE (with Clutch & Stall simulation)
        const mg = gear as ManualGear;
        if (t.stalled) {
          phys.speedMs *= Math.max(0, 1 - dt * 4);
          phys.rpm = 0;
        } else if (mg === 'N' || clutch > 0.5) {
          if (brake > 0) {
            const dec = 11.5 * dt;
            if (Math.abs(phys.speedMs) <= dec) phys.speedMs = 0;
            else phys.speedMs -= Math.sign(phys.speedMs) * dec;
          } else {
            phys.speedMs *= Math.max(0, 1 - dt * 0.5);
          }
          phys.rpm = 850 + throttle * 4200;
        } else {
          // Engaged in 1-5 or R
          const capMs = (MANUAL_GEAR_MAX_KMH[mg] || 30) / 3.6;
          // Stall if abruptly dumping clutch in high gear or at 0 speed without gas
          if (phys.prevClutch > 0.5 && clutch < 0.5 && Math.abs(phys.speedMs) < 0.6 && throttle === 0 && mg !== '1') {
            store.updateTelemetry({ stalled: true });
            store.recordICBCIncident({
              itemKey: 'rp_shifting',
              titleZh: `手波死火 (Engine Stalled in Gear ${mg})`,
              titleEn: 'Engine Stall / Improper Shifting',
              tipZh: '手波起步需用 1 波並配合半離合 (Shift) 與輕踏油門 (W)；按 K 可重新著車。',
              severity: 'minor',
            });
          }
          if (mg === 'R') {
            if (throttle > 0) phys.speedMs = Math.max(-capMs, phys.speedMs - 3.6 * dt);
            else if (brake > 0) phys.speedMs = Math.min(0, phys.speedMs + 11.5 * dt);
            else phys.speedMs *= Math.max(0, 1 - dt * 1.1);
          } else {
            const gearNum = parseInt(mg, 10) || 1;
            const torque = 7.4 / Math.pow(gearNum, 0.45);
            if (throttle > 0) {
              phys.speedMs = Math.min(capMs, phys.speedMs + torque * dt);
            } else if (brake > 0) {
              phys.speedMs = Math.max(0, phys.speedMs - 11.5 * dt);
            } else {
              // Engine braking
              phys.speedMs = Math.max(0, phys.speedMs - (0.9 + 0.35 / gearNum) * dt);
            }
          }
          const ratio = Math.abs(phys.speedMs) / Math.max(1, capMs);
          phys.rpm = Math.min(6800, 950 + ratio * 4600 + throttle * 650);
        }
        phys.prevClutch = clutch;
      }

      // Compute Ackermann angular velocity & apply to Rapier RigidBody
      const angularVelY =
        Math.abs(phys.speedMs) > 0.05
          ? (phys.speedMs / WHEELBASE) * Math.tan(phys.steering)
          : 0;

      const fx = -Math.sin(phys.rotY);
      const fz = -Math.cos(phys.rotY);

      rb.setLinvel({ x: fx * phys.speedMs, y: 0, z: fz * phys.speedMs }, true);
      rb.setAngvel({ x: 0, y: angularVelY, z: 0 }, true);

      // Update shared high-frequency world refs
      const pos = rb.translation();
      liveWorldRefs.playerPos.x = pos.x;
      liveWorldRefs.playerPos.y = pos.y;
      liveWorldRefs.playerPos.z = pos.z;
      liveWorldRefs.playerRotY = phys.rotY;
      liveWorldRefs.playerSpeedMs = phys.speedMs;
      liveWorldRefs.playerSteering = phys.steering;

      // Animate steering wheel & front wheels
      if (steeringWheelRef.current) {
        steeringWheelRef.current.rotation.z = phys.steering * 7.5; // ~1.5 turns lock-to-lock
      }
      if (wheelFLRef.current) wheelFLRef.current.rotation.y = phys.steering;
      if (wheelFRRef.current) wheelFRRef.current.rotation.y = phys.steering;

      // Blink turn signal indicators on dashboard
      phys.blinkTimer += dt;
      const blinkOn = Math.floor(phys.blinkTimer * 2.8) % 2 === 0;
      if (leftTurnIndRef.current) {
        const active = (t.turnSignal === 'left' || t.turnSignal === 'hazard') && blinkOn;
        leftTurnIndRef.current.emissiveIntensity = active ? 2.2 : 0.05;
      }
      if (rightTurnIndRef.current) {
        const active = (t.turnSignal === 'right' || t.turnSignal === 'hazard') && blinkOn;
        rightTurnIndRef.current.emissiveIntensity = active ? 2.2 : 0.05;
      }

      // Head free-look + Quick shoulder-check hotkeys (Q = Left, E = Right, X = Rear)
      let desiredYaw = look.targetYaw;
      let desiredPitch = look.targetPitch;
      if (!look.dragging) {
        if (keys['KeyQ']) {
          desiredYaw = 1.85; // ~106° Left Shoulder Check
          desiredPitch = -0.04;
        } else if (keys['KeyE']) {
          desiredYaw = -1.85; // ~106° Right Shoulder Check
          desiredPitch = -0.04;
        } else if (keys['KeyX']) {
          desiredYaw = 2.85; // Rear look over right/left shoulder
          desiredPitch = -0.05;
        }
      }
      look.currentYaw = THREE.MathUtils.lerp(look.currentYaw, desiredYaw, Math.min(1, dt * 11));
      look.currentPitch = THREE.MathUtils.lerp(look.currentPitch, desiredPitch, Math.min(1, dt * 11));
      liveWorldRefs.headYaw = look.currentYaw;
      liveWorldRefs.headPitch = look.currentPitch;

      // Track ICBC Shoulder Check Observation timestamps!
      const now = Date.now();
      let leftCheck = t.lastLeftShoulderCheckAt;
      let rightCheck = t.lastRightShoulderCheckAt;
      let rearCheck = t.lastRearCheckAt;
      if (look.currentYaw > 0.95) leftCheck = now;
      if (look.currentYaw < -0.95) rightCheck = now;
      if (Math.abs(look.currentYaw) > 2.2) rearCheck = now;

      // Position Main Camera (Cockpit w/ Seat Height & Fore-Aft, Chase, or Top-Down)
      const seat = store.seat;
      const cosR = Math.cos(phys.rotY);
      const sinR = Math.sin(phys.rotY);
      const localToWorld = (lx: number, ly: number, lz: number, out: THREE.Vector3) => {
        out.set(
          pos.x + lx * cosR + lz * sinR,
          pos.y + ly,
          pos.z - lx * sinR + lz * cosR
        );
        return out;
      };

      if (store.cameraMode === 'cockpit') {
        // Left-Hand Drive (BC/Canada): driver sits on LEFT side (lx = -0.37m)
        const eyeX = -0.37;
        const eyeY = 0.72 + seat.height; // relative to car chassis y=0.66 -> ~1.38m world eye height
        const eyeZ = 0.14 - seat.foreAft;
        localToWorld(eyeX, eyeY, eyeZ, tmpCamPos);
        camera.position.copy(tmpCamPos);
        tmpEuler.set(look.currentPitch - 0.07, phys.rotY + look.currentYaw, 0, 'YXZ');
        camera.quaternion.setFromEuler(tmpEuler);
      } else if (store.cameraMode === 'chase') {
        const orbitYaw = phys.rotY + look.currentYaw;
        const dist = 7.4;
        const height = 2.95 - look.currentPitch * 2.0;
        camera.position.set(
          pos.x + Math.sin(orbitYaw) * dist,
          pos.y + Math.max(1.1, height),
          pos.z + Math.cos(orbitYaw) * dist
        );
        tmpLookAt.set(pos.x, pos.y + 0.9, pos.z);
        camera.lookAt(tmpLookAt);
      } else {
        // Top-down parking verification camera
        camera.position.set(pos.x, pos.y + 24, pos.z + 2.5);
        camera.lookAt(pos.x, pos.y, pos.z);
      }

      // Position & orient the 3 Live Mirror Cameras (with user-adjustable yaw & pitch!)
      const mirrors = store.mirrors;
      const updateMirrorCam = (
        mCam: THREE.PerspectiveCamera,
        lx: number,
        ly: number,
        lz: number,
        baseYawOffset: number,
        userYawDeg: number,
        userPitchDeg: number
      ) => {
        localToWorld(lx, ly, lz, tmpCamPos);
        mCam.position.copy(tmpCamPos);
        // Looking backward = phys.rotY + PI
        tmpEuler.set(
          degToRad(userPitchDeg - 3),
          phys.rotY + Math.PI + baseYawOffset + degToRad(userYawDeg),
          0,
          'YXZ'
        );
        mCam.quaternion.setFromEuler(tmpEuler);
        mCam.updateMatrixWorld();
      };

      updateMirrorCam(mirrorRig.camLeft, -1.06, 0.44, -0.45, -0.14, mirrors.left.yawDeg, mirrors.left.pitchDeg);
      updateMirrorCam(mirrorRig.camCenter, 0.0, 0.72, 0.4, 0, mirrors.center.yawDeg, mirrors.center.pitchDeg);
      updateMirrorCam(mirrorRig.camRight, 1.06, 0.44, -0.45, 0.14, mirrors.right.yawDeg, mirrors.right.pitchDeg);

      // Update live mirror render targets (round-robin 1 per frame for silky 60fps!)
      if (mirrors.enabled && store.cameraMode !== 'topdown') {
        const idx = phys.frameCounter % 3;
        phys.frameCounter++;
        const prevCockpitVis = cockpitGroupRef.current?.visible ?? true;
        const prevExtVis = exteriorGroupRef.current?.visible ?? true;
        if (cockpitGroupRef.current) cockpitGroupRef.current.visible = false;
        if (exteriorGroupRef.current) exteriorGroupRef.current.visible = false;

        gl.autoClear = true;
        if (idx === 0) {
          gl.setRenderTarget(mirrorRig.rtLeft);
          gl.render(scene, mirrorRig.camLeft);
        } else if (idx === 1) {
          gl.setRenderTarget(mirrorRig.rtCenter);
          gl.render(scene, mirrorRig.camCenter);
        } else {
          gl.setRenderTarget(mirrorRig.rtRight);
          gl.render(scene, mirrorRig.camRight);
        }
        gl.setRenderTarget(null);

        if (cockpitGroupRef.current) cockpitGroupRef.current.visible = prevCockpitVis;
        if (exteriorGroupRef.current) exteriorGroupRef.current.visible = prevExtVis;
      }

      // Throttled ICBC & Parking Evaluation (10 Hz)
      phys.evalTimer += dt;
      if (phys.evalTimer >= 0.1) {
        const evalDt = phys.evalTimer;
        phys.evalTimer = 0;

        if (store.mode === 'parking') {
          const ev = evaluateParkingBay(
            store.activeParkingBay,
            pos.x,
            pos.z,
            phys.rotY,
            Math.abs(phys.speedMs) * 3.6,
            phys.steering,
            gear,
            t.handbrake,
            store.collisionCount > 0
          );
          store.setParkingEval(ev);
        } else {
          const sem = icbcEvaluator.evaluate(evalDt, store.activeMap, store);
          store.updateTelemetry({
            currentRoadName: sem.road?.name || 'Vancouver Intersection',
            currentSpeedLimitKmh: sem.road?.speedLimitKmh ?? 50,
            laneOffsetMeters: Math.round(sem.laneDeviationMeters * 100) / 100,
            isCrossingDoubleYellow: sem.isCrossingDoubleYellow,
            isOnBikeLane: sem.isOnBikeLane,
            isWrongWay: sem.isWrongWay,
            nearestIntersectionName: sem.nearestIntersection?.name ?? null,
          });
        }
      }

      // Throttled Telemetry HUD sync (~15 Hz)
      phys.hudTimer += dt;
      if (phys.hudTimer >= 0.066) {
        phys.hudTimer = 0;
        store.updateTelemetry({
          x: pos.x,
          y: pos.y,
          z: pos.z,
          rotationY: phys.rotY,
          speedMs: phys.speedMs,
          speedKmh: Math.round(Math.abs(phys.speedMs) * 3.6),
          steeringAngle: phys.steering,
          rpm: Math.round(phys.rpm),
          throttle,
          brake,
          clutch,
          headYaw: look.currentYaw,
          headPitch: look.currentPitch,
          lastLeftShoulderCheckAt: leftCheck,
          lastRightShoulderCheckAt: rightCheck,
          lastRearCheckAt: rearCheck,
        });
      }
    }

    // ---- RENDER PIPELINE ----
    // 1) Main 3D Camera
    gl.autoClear = true;
    gl.setRenderTarget(null);
    gl.render(scene, camera);

    // 2) Crisp Screen-Space PIP Mirror Overlay (Zero GPU-CPU readback!)
    if (store.mirrors.enabled && store.cameraMode !== 'topdown' && size.width > 560) {
      const w = size.width;
      const h = size.height;
      // Mirror dimensions in pixels, synced with MirrorOverlayFrames in DrivingHUD
      const sideW = Math.min(200, Math.round(w * 0.155));
      const sideH = Math.round(sideW * 0.54);
      const centerW = Math.min(248, Math.round(w * 0.19));
      const centerH = Math.round(centerW * 0.42);
      const topPx = 68; // clears top navbar

      const placeQuad = (mesh: THREE.Mesh, pxLeft: number, pxTop: number, pw: number, ph: number) => {
        const ndcW = (pw / w) * 2;
        const ndcH = (ph / h) * 2;
        const ndcX = ((pxLeft + pw / 2) / w) * 2 - 1;
        const ndcY = 1 - ((pxTop + ph / 2) / h) * 2;
        mesh.scale.set(ndcW, ndcH, 1);
        mesh.position.set(ndcX, ndcY, 0);
      };

      placeQuad(mirrorRig.quadLeft, 16, topPx, sideW, sideH);
      placeQuad(mirrorRig.quadCenter, (w - centerW) / 2, topPx, centerW, centerH);
      placeQuad(mirrorRig.quadRight, w - sideW - 16, topPx, sideW, sideH);

      gl.autoClear = false;
      gl.clearDepth();
      gl.render(mirrorRig.hudScene, mirrorRig.hudCam);
      gl.autoClear = true;
    }
  }, 1);

  const initSpawn = mode === 'parking' ? activeParkingBay.spawn : activeMap.spawn;

  return (
    <RigidBody
      ref={rbRef}
      type="dynamic"
      position={[initSpawn.x, 0.66, initSpawn.z]}
      rotation={[0, initSpawn.rotationY, 0]}
      enabledRotations={[false, true, false]}
      enabledTranslations={[true, false, true]}
      linearDamping={0.4}
      angularDamping={4.0}
      mass={1450}
      name="player-vehicle"
    >
      {/* Safe ground clearance: y=0.66 - halfHeight=0.46 = +0.20m above y=0 ground plane! */}
      <CuboidCollider args={[0.88, 0.46, 2.15]} position={[0, 0, 0]} />

      {/* Exterior Car Body (Visible in Chase/Top-Down, and Hood visible in Cockpit) */}
      <group ref={exteriorGroupRef}>
        {/* Main Lower Chassis */}
        <mesh position={[0, -0.05, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.82, 0.56, 4.35]} />
          <meshStandardMaterial color="#f8fafc" metalness={0.5} roughness={0.28} />
        </mesh>
        {/* Front Hood Sculpted Slope (visible from driver cockpit!) */}
        <mesh position={[0, 0.25, -1.45]} castShadow>
          <boxGeometry args={[1.68, 0.14, 1.38]} />
          <meshStandardMaterial color="#f1f5f9" metalness={0.5} roughness={0.28} />
        </mesh>
        {/* Roof & Rear Cabin (hidden in cockpit camera to keep windshield wide open) */}
        {cameraMode !== 'cockpit' && (
          <group>
            <mesh position={[0, 0.52, 0.2]} castShadow>
              <boxGeometry args={[1.56, 0.58, 2.2]} />
              <meshStandardMaterial color="#e2e8f0" metalness={0.45} roughness={0.3} />
            </mesh>
            <mesh position={[0, 0.52, 0.2]}>
              <boxGeometry args={[1.59, 0.44, 1.85]} />
              <meshStandardMaterial color="#1e293b" metalness={0.85} roughness={0.12} />
            </mesh>
            {/* BC Student Driver "L" / "N" Magnet on Trunk */}
            <mesh position={[0.45, 0.12, 2.19]}>
              <planeGeometry args={[0.26, 0.26]} />
              <meshBasicMaterial color="#dc2626" />
            </mesh>
          </group>
        )}

        {/* Headlights & Rear Brake/Tail Lights */}
        <mesh position={[-0.62, 0.04, -2.18]}>
          <boxGeometry args={[0.38, 0.16, 0.05]} />
          <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={1.2} />
        </mesh>
        <mesh position={[0.62, 0.04, -2.18]}>
          <boxGeometry args={[0.38, 0.16, 0.05]} />
          <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={1.2} />
        </mesh>
        <mesh position={[-0.62, 0.06, 2.18]}>
          <boxGeometry args={[0.44, 0.16, 0.05]} />
          <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={1.0} />
        </mesh>
        <mesh position={[0.62, 0.06, 2.18]}>
          <boxGeometry args={[0.44, 0.16, 0.05]} />
          <meshStandardMaterial color="#dc2626" emissive="#ef4444" emissiveIntensity={1.0} />
        </mesh>

        {/* 4 Wheels (Front two pivot dynamically with Ackermann steering!) */}
        <group ref={wheelFLRef} position={[-0.9, -0.26, -1.34]}>
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.32, 0.32, 0.24, 16]} />
            <meshStandardMaterial color="#0f172a" roughness={0.85} />
          </mesh>
        </group>
        <group ref={wheelFRRef} position={[0.9, -0.26, -1.34]}>
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.32, 0.32, 0.24, 16]} />
            <meshStandardMaterial color="#0f172a" roughness={0.85} />
          </mesh>
        </group>
        <mesh position={[-0.9, -0.26, 1.34]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.32, 0.32, 0.24, 16]} />
          <meshStandardMaterial color="#0f172a" roughness={0.85} />
        </mesh>
        <mesh position={[0.9, -0.26, 1.34]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.32, 0.32, 0.24, 16]} />
          <meshStandardMaterial color="#0f172a" roughness={0.85} />
        </mesh>
      </group>

      {/* Detailed LHD First-Person Driving Cockpit (Dashboard, Steering Wheel, Pillars, 3D Live Mirrors) */}
      {cameraMode === 'cockpit' && (
        <group ref={cockpitGroupRef}>
          {/* Dashboard Upper Deck */}
          <mesh position={[0, 0.36, -0.68]}>
            <boxGeometry args={[1.64, 0.22, 0.56]} />
            <meshStandardMaterial color="#1e293b" roughness={0.75} />
          </mesh>
          {/* Instrument Cluster Hood */}
          <mesh position={[-0.37, 0.47, -0.64]}>
            <boxGeometry args={[0.44, 0.12, 0.22]} />
            <meshStandardMaterial color="#0f172a" roughness={0.6} />
          </mesh>
          {/* Dashboard Turn Signal Indicator LEDs */}
          <mesh position={[-0.47, 0.48, -0.52]}>
            <boxGeometry args={[0.04, 0.022, 0.01]} />
            <meshStandardMaterial
              ref={leftTurnIndRef}
              color="#22c55e"
              emissive="#22c55e"
              emissiveIntensity={0.05}
            />
          </mesh>
          <mesh position={[-0.27, 0.48, -0.52]}>
            <boxGeometry args={[0.04, 0.022, 0.01]} />
            <meshStandardMaterial
              ref={rightTurnIndRef}
              color="#22c55e"
              emissive="#22c55e"
              emissiveIntensity={0.05}
            />
          </mesh>

          {/* Left & Right A-Pillars */}
          <mesh position={[-0.82, 0.78, -0.52]} rotation={[0.42, 0, -0.1]}>
            <boxGeometry args={[0.065, 0.76, 0.075]} />
            <meshStandardMaterial color="#334155" roughness={0.8} />
          </mesh>
          <mesh position={[0.82, 0.78, -0.52]} rotation={[0.42, 0, 0.1]}>
            <boxGeometry args={[0.065, 0.76, 0.075]} />
            <meshStandardMaterial color="#334155" roughness={0.8} />
          </mesh>
          {/* Windshield Top Header */}
          <mesh position={[0, 1.12, -0.36]}>
            <boxGeometry args={[1.64, 0.08, 0.12]} />
            <meshStandardMaterial color="#334155" roughness={0.85} />
          </mesh>

          {/* Rotating 3D Steering Wheel */}
          <group ref={steeringWheelRef} position={[-0.37, 0.45, -0.44]} rotation={[-0.34, 0, 0]}>
            <mesh>
              <torusGeometry args={[0.175, 0.02, 12, 32]} />
              <meshStandardMaterial color="#0f172a" roughness={0.55} />
            </mesh>
            {/* Top Center Alignment Marker */}
            <mesh position={[0, 0.175, 0]}>
              <boxGeometry args={[0.022, 0.03, 0.044]} />
              <meshStandardMaterial color="#ef4444" roughness={0.4} />
            </mesh>
            {/* Spokes & Hub */}
            <mesh>
              <cylinderGeometry args={[0.055, 0.055, 0.03, 16]} />
              <meshStandardMaterial color="#1e293b" roughness={0.5} />
            </mesh>
            <mesh position={[0, -0.07, 0]}>
              <boxGeometry args={[0.036, 0.14, 0.02]} />
              <meshStandardMaterial color="#475569" metalness={0.5} roughness={0.4} />
            </mesh>
            <mesh position={[0, 0, 0]}>
              <boxGeometry args={[0.31, 0.032, 0.02]} />
              <meshStandardMaterial color="#475569" metalness={0.5} roughness={0.4} />
            </mesh>
          </group>

          {/* Physical 3D Left Side Mirror w/ Live RenderTarget Texture */}
          <group position={[-0.98, 0.44, -0.52]} rotation={[0, 0.28, 0]}>
            <mesh position={[0, 0, -0.025]}>
              <boxGeometry args={[0.22, 0.14, 0.04]} />
              <meshStandardMaterial color="#0f172a" roughness={0.4} />
            </mesh>
            <mesh position={[0, 0, 0.002]}>
              <planeGeometry args={[0.195, 0.115]} />
              <meshBasicMaterial map={mirrorRig.rtLeft.texture} toneMapped={false} />
            </mesh>
          </group>

          {/* Physical 3D Right Side Mirror w/ Live RenderTarget Texture */}
          <group position={[0.98, 0.44, -0.52]} rotation={[0, -0.28, 0]}>
            <mesh position={[0, 0, -0.025]}>
              <boxGeometry args={[0.22, 0.14, 0.04]} />
              <meshStandardMaterial color="#0f172a" roughness={0.4} />
            </mesh>
            <mesh position={[0, 0, 0.002]}>
              <planeGeometry args={[0.195, 0.115]} />
              <meshBasicMaterial map={mirrorRig.rtRight.texture} toneMapped={false} />
            </mesh>
          </group>
        </group>
      )}
    </RigidBody>
  );
};
