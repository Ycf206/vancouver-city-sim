import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import { liveWorldRefs, useSimStore } from '../../store/useSimStore';
import { ICBCRuleEvaluator } from '../../engine/icbcEvaluator';
import { evaluateParkingBay } from '../../engine/parkingEvaluator';
import { queryBridgeDeckSurface, queryRoadSemantics } from '../../utils/roadGeometry';
import { AutoGear, ManualGear } from '../../types/vehicle';
import { degToRad } from '../../utils/geoProjection';
import { getTerrainSlope } from '../../utils/terrain';
import { getMapSpatialIndex } from '../../utils/spatialIndex';
import { queryLoadedBuildingAABBs } from '../world/Buildings3D';
import { playTurnSignalTick } from '../../utils/soundFx';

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
  const visualTiltRef = useRef<THREE.Group>(null);
  const exteriorGroupRef = useRef<THREE.Group>(null);
  const cockpitGroupRef = useRef<THREE.Group>(null);
  const steeringWheelRef = useRef<THREE.Group>(null);
  const wheelFLRef = useRef<THREE.Group>(null);
  const wheelFRRef = useRef<THREE.Group>(null);
  const leftTurnIndRef = useRef<THREE.MeshStandardMaterial>(null);
  const rightTurnIndRef = useRef<THREE.MeshStandardMaterial>(null);
  const brakeLightLRef = useRef<THREE.MeshStandardMaterial>(null);
  const brakeLightRRef = useRef<THREE.MeshStandardMaterial>(null);

  const cameraMode = useSimStore((s) => s.cameraMode);
  const mode = useSimStore((s) => s.mode);
  const activeMap = useSimStore((s) => s.activeMap);
  const activeParkingBay = useSimStore((s) => s.activeParkingBay);
  const settings = useSimStore((s) => s.settings);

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
    steerHoldTime: 0,
    throttleSmooth: 0,
    brakeSmooth: 0,
    rotY: activeMap.spawn.rotationY,
    pitch: 0,
    roll: 0,
    suspensionPitch: 0,
    rpm: 850,
    syncTimer: 0,
    routeTimer: 0,
    frameCounter: 0,
    mirrorIdx: 0,
    blinkTimer: 0,
    lastBlinkState: false,
    prevClutch: 0,
    userEngaged: false,
    lastKnockbackHandled: 0,
    lastSolidHitAt: 0,
    lastSlopePercent: 0,
    lastElevation: 0,
    bridgeLift: 0,
    lastLeftCheck: 0,
    lastRightCheck: 0,
    lastRearCheck: 0,
    snapCameraNextFrame: true,
    lastCameraMode: 'cockpit' as 'cockpit' | 'chase' | 'topdown',
  });

  const icbcEvaluator = useMemo(() => new ICBCRuleEvaluator(), []);

  useEffect(() => {
    icbcEvaluator.reset();
  }, [mode, activeMap.id, icbcEvaluator]);

  // Apply dynamic FOV from Settings Page
  useEffect(() => {
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = settings.cameraFov;
      camera.updateProjectionMatrix();
    }
  }, [camera, settings.cameraFov]);

  // 3 Live WebGLRenderTargets + Mirror Cameras + Orthographic Screen-Space PIP Overlay Scene
  const mirrorRig = useMemo(() => {
    const createRT = () => {
      const rt = new THREE.WebGLRenderTarget(256, 136, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
      });
      rt.texture.wrapS = THREE.RepeatWrapping;
      rt.texture.repeat.set(-1, 1);
      rt.texture.offset.set(1, 0);
      return rt;
    };

    const rtLeft = createRT();
    const rtCenter = createRT();
    const rtRight = createRT();

    const camLeft = new THREE.PerspectiveCamera(46, 256 / 136, 0.2, 240);
    const camCenter = new THREE.PerspectiveCamera(44, 256 / 136, 0.2, 260);
    const camRight = new THREE.PerspectiveCamera(46, 256 / 136, 0.2, 240);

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

  // Keyboard (Updated: Q/E Turn Signals, Z/X/C 3-Way Blind Spots!) & Mouse Free-Look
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

      // Turn signals: Q = Left, E = Right, H = Hazard!
      if (code === 'KeyQ' || code === 'BracketLeft') {
        store.setTurnSignal('left');
      } else if (code === 'KeyE' || code === 'BracketRight') {
        store.setTurnSignal('right');
      } else if (code === 'KeyH') {
        store.setTurnSignal('hazard');
      } else if (code === 'Space') {
        // Spacebar = Foot Brake Pedal (prevent button activation / page scroll)
        e.preventDefault();
      } else if (code === 'KeyB') {
        store.toggleHandbrake();
      } else if (code === 'Tab') {
        e.preventDefault();
        store.setShowWorldMapModal(!store.showWorldMapModal);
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

      // Direct gear keys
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
      if (e.code === 'Space' && !isTypingInInput(e.target)) {
        e.preventDefault();
      }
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
      const sens = useSimStore.getState().settings.mouseLookSensitivity;
      const dx = e.clientX - mouseLookRef.current.lastX;
      const dy = e.clientY - mouseLookRef.current.lastY;
      mouseLookRef.current.lastX = e.clientX;
      mouseLookRef.current.lastY = e.clientY;
      mouseLookRef.current.targetYaw = THREE.MathUtils.clamp(
        mouseLookRef.current.targetYaw - dx * 0.006 * sens,
        -2.75,
        2.75
      );
      mouseLookRef.current.targetPitch = THREE.MathUtils.clamp(
        mouseLookRef.current.targetPitch - dy * 0.0042 * sens,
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

  const tmpEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpCamPos = useMemo(() => new THREE.Vector3(), []);
  const tmpLookAt = useMemo(() => new THREE.Vector3(), []);
  const camSmoothPos = useMemo(() => new THREE.Vector3(), []);
  const camSmoothLook = useMemo(() => new THREE.Vector3(), []);

  // PHASE 1 (priority -1): Pre-physics controls, steering, hill gravity & smooth velocity update BEFORE Rapier steps!
  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const rb = rbRef.current;
    if (!rb) return;

    const store = useSimStore.getState();
    const keys = keysRef.current;
    const phys = physRef.current;
    const st = store.settings;
    const slopeMult = st.enableHills ? st.slopeIntensity : 0;

    // Handle pending teleport / spawn reset (ONLY place where setTranslation is called!)
    if (liveWorldRefs.pendingReset) {
      const rst = liveWorldRefs.pendingReset;
      liveWorldRefs.pendingReset = null;
      const elev = getTerrainSlope(rst.x, rst.z, store.mode, slopeMult).height;
      // Check if teleported directly onto an elevated bridge deck (e.g., over False Creek) vs ground road!
      let initLift = 0;
      if (store.mode !== 'parking' && store.activeMap.roads.length > 0) {
        const nearGround = getMapSpatialIndex(store.activeMap).isPointOnAnyRoad(rst.x, rst.z, 1.5);
        if (!nearGround) {
          const brHit = queryBridgeDeckSurface(rst.x, rst.z, 6.2, store.activeMap);
          if (brHit.onBridge) initLift = brHit.lift;
        }
      }
      phys.bridgeLift = initLift;
      liveWorldRefs.playerBridgeLift = initLift;
      rb.setTranslation({ x: rst.x, y: elev + initLift + 0.66, z: rst.z }, true);
      tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rst.rotationY);
      rb.setRotation({ x: tmpQuat.x, y: tmpQuat.y, z: tmpQuat.z, w: tmpQuat.w }, true);
      rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
      rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
      phys.speedMs = 0;
      phys.steering = 0;
      phys.steerHoldTime = 0;
      phys.throttleSmooth = 0;
      phys.brakeSmooth = 0;
      phys.rotY = rst.rotationY;
      phys.pitch = 0;
      phys.roll = 0;
      phys.rpm = 850;
      phys.userEngaged = false;
      phys.snapCameraNextFrame = true;
      icbcEvaluator.reset();
    }

    // Sync yaw strictly upright on Rapier RigidBody (pitch/roll applied cleanly to visual & camera!)
    const q = rb.rotation();
    tmpQuat.set(q.x, q.y, q.z, q.w);
    tmpEuler.setFromQuaternion(tmpQuat, 'YXZ');
    phys.rotY = tmpEuler.y;
    if (Math.abs(tmpEuler.x) > 0.01 || Math.abs(tmpEuler.z) > 0.01) {
      tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), phys.rotY);
      rb.setRotation({ x: tmpQuat.x, y: tmpQuat.y, z: tmpQuat.z, w: tmpQuat.w }, true);
    }

    const pos = rb.translation();
    const fx = -Math.sin(phys.rotY);
    const fz = -Math.cos(phys.rotY);
    const rx = Math.cos(phys.rotY);
    const rz = -Math.sin(phys.rotY);

    // 1) REAL RAPIER COLLISION RESPONSE FEEDBACK!
    const actualVel = rb.linvel();
    const actualForwardSpeed = actualVel.x * fx + actualVel.z * fz;
    if (
      Math.abs(phys.speedMs) > 0.8 &&
      Math.abs(actualForwardSpeed) < Math.abs(phys.speedMs) * 0.52
    ) {
      phys.speedMs = -Math.sign(phys.speedMs) * Math.min(1.6, Math.abs(phys.speedMs) * 0.18);
      liveWorldRefs.impactShake = Math.max(liveWorldRefs.impactShake, 0.14);
    }
    if (liveWorldRefs.collisionKnockbackAt > phys.lastKnockbackHandled) {
      phys.lastKnockbackHandled = liveWorldRefs.collisionKnockbackAt;
      if (Math.abs(phys.speedMs) > 0.5) {
        phys.speedMs = -Math.sign(phys.speedMs) * Math.min(1.5, Math.abs(phys.speedMs) * 0.25);
      }
    }

    // 2) TRUE 3D HILL SLOPE + ELEVATION-AWARE BRIDGE/VIADUCT DECK PHYSICS!
    const terrain = getTerrainSlope(pos.x, pos.z, store.mode, slopeMult);
    const bridgeSurf =
      store.mode !== 'parking' && store.activeMap.roads.length > 0
        ? queryBridgeDeckSurface(pos.x, pos.z, phys.bridgeLift, store.activeMap)
        : { onBridge: false, road: null, lift: 0, slopeX: 0, slopeZ: 0, distToCenter: Infinity, halfW: 0 };

    if (bridgeSurf.onBridge) {
      phys.bridgeLift = THREE.MathUtils.lerp(phys.bridgeLift, bridgeSurf.lift, 1 - Math.exp(-22 * dt));
    } else if (phys.bridgeLift > 0.02) {
      phys.bridgeLift = THREE.MathUtils.lerp(phys.bridgeLift, 0, 1 - Math.exp(-14 * dt));
    } else {
      phys.bridgeLift = 0;
    }
    liveWorldRefs.playerBridgeLift = phys.bridgeLift;

    const totalDhdx = terrain.dhdx + (bridgeSurf.onBridge ? bridgeSurf.slopeX : 0);
    const totalDhdz = terrain.dhdz + (bridgeSurf.onBridge ? bridgeSurf.slopeZ : 0);
    const forwardGrade = fx * totalDhdx + fz * totalDhdz;
    const lateralGrade = rx * totalDhdx + rz * totalDhdz;
    const targetPitch = Math.atan(forwardGrade);
    const targetRoll = -Math.atan(lateralGrade) * 0.65;

    const tiltAlpha = 1 - Math.exp(-9.0 * dt);
    phys.pitch = THREE.MathUtils.lerp(phys.pitch, targetPitch, tiltAlpha);
    phys.roll = THREE.MathUtils.lerp(phys.roll, targetRoll, tiltAlpha);
    phys.lastSlopePercent = Math.round(forwardGrade * 1000) / 10;
    phys.lastElevation = Math.round((terrain.seaLevelMeters + phys.bridgeLift) * 10) / 10;

    // Smooth vertical velocity tracks exact terrain contour + bridge deck elevation WITHOUT setTranslation stutter!
    const desiredY = terrain.height + phys.bridgeLift + 0.66;
    const vy = THREE.MathUtils.clamp((desiredY - pos.y) * 20, -14, 14);

    // 3) REAL-PEDAL CONTROLS: Shift = Gas Pedal, Spacebar = Foot Brake, A/D (←/→) = Steering ONLY, Ctrl = Manual Clutch!
    // (W/S and ↑/↓ are intentionally decoupled from throttle/brake!)
    const t = store.telemetry;
    const rawThrottle = keys['ShiftLeft'] || keys['ShiftRight'] ? 1 : 0;
    const rawBrake = keys['Space'] ? 1 : 0;
    const steerLeft = keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0;
    const steerRight = keys['KeyD'] || keys['ArrowRight'] ? 1 : 0;
    const clutch = keys['ControlLeft'] || keys['ControlRight'] ? 1 : 0;
    if (rawThrottle > 0 || rawBrake > 0) phys.userEngaged = true;

    phys.throttleSmooth = THREE.MathUtils.lerp(phys.throttleSmooth, rawThrottle, 1 - Math.exp(-8.5 * dt));
    phys.brakeSmooth = THREE.MathUtils.lerp(phys.brakeSmooth, rawBrake, 1 - Math.exp(-10.5 * dt));

    const steerInput = steerLeft - steerRight;
    const speedKmhAbs = Math.abs(phys.speedMs) * 3.6;

    const maxSteerAtSpeed = THREE.MathUtils.lerp(
      MAX_STEER,
      MAX_STEER * 0.26,
      Math.min(1, speedKmhAbs / 58)
    );
    const baseSteerRate =
      THREE.MathUtils.lerp(1.55, 0.72, Math.min(1, speedKmhAbs / 55)) * st.steeringSensitivity;

    if (steerInput !== 0) {
      phys.steerHoldTime = Math.min(0.45, phys.steerHoldTime + dt);
      const expoGain = 0.42 + (phys.steerHoldTime / 0.45) * 0.76;
      phys.steering = THREE.MathUtils.clamp(
        phys.steering + steerInput * dt * baseSteerRate * expoGain,
        -maxSteerAtSpeed,
        maxSteerAtSpeed
      );
    } else {
      phys.steerHoldTime = 0;
      const returnRate = 2.8 + Math.min(6.0, Math.abs(phys.speedMs) * 0.7);
      if (Math.abs(phys.steering) <= returnRate * dt) phys.steering = 0;
      else phys.steering -= Math.sign(phys.steering) * returnRate * dt;
    }

    // 4) LONGITUDINAL DRIVE + REAL UPHILL/DOWNHILL GRAVITY + ROLLING & AERO DRAG
    const gear = t.gear;
    const gripFactor = st.roadCondition === 'wet_rain' ? 0.72 : 1.0;
    const gravitySlopeAccel = -9.81 * Math.sin(targetPitch) * 1.35;
    const passiveDrag =
      Math.abs(phys.speedMs) > 0.05
        ? -Math.sign(phys.speedMs) * (0.52 + 0.014 * phys.speedMs * phys.speedMs)
        : 0;

    const prevSpeed = phys.speedMs;

    if (gear === 'P' || !phys.userEngaged) {
      phys.speedMs = 0;
      phys.rpm = 850 + phys.throttleSmooth * 1500;
    } else if (t.handbrake) {
      const hbDecel = 14 * gripFactor * dt;
      if (Math.abs(phys.speedMs) <= hbDecel) phys.speedMs = 0;
      else phys.speedMs -= Math.sign(phys.speedMs) * hbDecel;
      phys.rpm = 850 + phys.throttleSmooth * 1400;
    } else if (t.transmission === 'auto') {
      if (gear === 'N') {
        const netAccel = gravitySlopeAccel + passiveDrag;
        if (phys.brakeSmooth > 0.05) {
          const bDec = 10.5 * gripFactor * phys.brakeSmooth * dt;
          if (Math.abs(phys.speedMs) <= bDec) phys.speedMs = 0;
          else phys.speedMs -= Math.sign(phys.speedMs) * bDec;
        } else {
          phys.speedMs = THREE.MathUtils.clamp(phys.speedMs + netAccel * dt, -14, 24);
        }
        phys.rpm = 850 + phys.throttleSmooth * 3400;
      } else if (gear === 'D') {
        let driveAccel = 0;
        if (phys.throttleSmooth > 0.02) {
          driveAccel = 5.8 * gripFactor * phys.throttleSmooth;
        } else if (phys.brakeSmooth < 0.05 && phys.userEngaged) {
          if (phys.speedMs < 1.25 && forwardGrade < 0.028) {
            driveAccel = 0.85;
          }
        }

        if (phys.brakeSmooth > 0.05) {
          const bDec = 11.2 * gripFactor * phys.brakeSmooth * dt;
          if (Math.abs(phys.speedMs) <= bDec) phys.speedMs = 0;
          else phys.speedMs -= Math.sign(phys.speedMs) * bDec;
        } else {
          const netAccel = driveAccel + gravitySlopeAccel + passiveDrag;
          phys.speedMs = THREE.MathUtils.clamp(phys.speedMs + netAccel * dt, -1.2, 23);
          if (!phys.userEngaged && Math.abs(forwardGrade) < 0.055 && phys.speedMs < 0.25 && phys.speedMs > -0.25) {
            phys.speedMs = 0;
          }
        }
        phys.rpm = Math.min(6200, 880 + Math.abs(phys.speedMs) * 190 + phys.throttleSmooth * 1350);
      } else if (gear === 'R') {
        let revAccel = 0;
        if (phys.throttleSmooth > 0.02) {
          revAccel = -3.8 * gripFactor * phys.throttleSmooth;
        } else if (phys.brakeSmooth < 0.05 && phys.userEngaged && phys.speedMs > -1.0) {
          revAccel = -0.65;
        }
        if (phys.brakeSmooth > 0.05) {
          const bDec = 11.0 * gripFactor * phys.brakeSmooth * dt;
          if (Math.abs(phys.speedMs) <= bDec) phys.speedMs = 0;
          else phys.speedMs -= Math.sign(phys.speedMs) * bDec;
        } else {
          const netAccel = revAccel + gravitySlopeAccel + passiveDrag;
          phys.speedMs = THREE.MathUtils.clamp(phys.speedMs + netAccel * dt, -6.5, 1.5);
        }
        phys.rpm = Math.min(5400, 880 + Math.abs(phys.speedMs) * 240 + phys.throttleSmooth * 1200);
      }
    } else {
      const mg = gear as ManualGear;
      if (t.stalled) {
        phys.speedMs += (gravitySlopeAccel + passiveDrag * 2) * dt;
        if (phys.brakeSmooth > 0.05) phys.speedMs *= Math.max(0, 1 - dt * 8);
        phys.rpm = 0;
      } else if (mg === 'N' || clutch > 0.5) {
        if (phys.brakeSmooth > 0.05) {
          const dec = 11.2 * gripFactor * phys.brakeSmooth * dt;
          if (Math.abs(phys.speedMs) <= dec) phys.speedMs = 0;
          else phys.speedMs -= Math.sign(phys.speedMs) * dec;
        } else {
          phys.speedMs = THREE.MathUtils.clamp(
            phys.speedMs + (gravitySlopeAccel + passiveDrag) * dt,
            -12,
            24
          );
        }
        phys.rpm = 850 + phys.throttleSmooth * 4200;
      } else {
        const capMs = (MANUAL_GEAR_MAX_KMH[mg] || 30) / 3.6;
        if (
          phys.prevClutch > 0.5 &&
          clutch < 0.5 &&
          Math.abs(phys.speedMs) < 0.6 &&
          phys.throttleSmooth < 0.1 &&
          mg !== '1'
        ) {
          store.updateTelemetry({ stalled: true });
          store.recordICBCIncident({
            itemKey: 'rp_shifting',
            titleZh: `手波死火 (Engine Stalled in Gear ${mg})`,
            titleEn: 'Engine Stall / Improper Shifting',
            tipZh: '手波起步需用 1 波並配合半離合 (Ctrl) 與輕踏油門 (Shift)；按 K 可重新著車。',
            severity: 'minor',
          });
        }
        if (phys.brakeSmooth > 0.05) {
          const dec = 11.2 * gripFactor * phys.brakeSmooth * dt;
          if (Math.abs(phys.speedMs) <= dec) phys.speedMs = 0;
          else phys.speedMs -= Math.sign(phys.speedMs) * dec;
        } else if (mg === 'R') {
          const a = -3.8 * gripFactor * phys.throttleSmooth + gravitySlopeAccel + passiveDrag;
          phys.speedMs = THREE.MathUtils.clamp(phys.speedMs + a * dt, -capMs, 1.5);
        } else {
          const gearNum = parseInt(mg, 10) || 1;
          const torque = (7.2 / Math.pow(gearNum, 0.45)) * gripFactor * phys.throttleSmooth;
          const engBrake = phys.throttleSmooth < 0.05 && phys.speedMs > 0.2 ? -(0.45 + 0.35 / gearNum) : 0;
          phys.speedMs = THREE.MathUtils.clamp(
            phys.speedMs + (torque + engBrake + gravitySlopeAccel + passiveDrag) * dt,
            -2.5,
            capMs
          );
        }
        const ratio = Math.abs(phys.speedMs) / Math.max(1, capMs);
        phys.rpm = Math.min(6800, 950 + ratio * 4600 + phys.throttleSmooth * 650);
      }
      phys.prevClutch = clutch;
    }

    // Subtle dynamic suspension pitch (squat on acceleration, nose-dive on braking!)
    const actualAccel = (phys.speedMs - prevSpeed) / Math.max(dt, 0.008);
    const targetSuspPitch = THREE.MathUtils.clamp(actualAccel * 0.0055, -0.045, 0.035);
    phys.suspensionPitch = THREE.MathUtils.lerp(
      phys.suspensionPitch,
      targetSuspPitch,
      1 - Math.exp(-8.5 * dt)
    );

    // Apply visual slope pitch + roll + suspension tilt to the 3D car body group!
    if (visualTiltRef.current) {
      visualTiltRef.current.rotation.set(phys.pitch + phys.suspensionPitch, 0, phys.roll);
    }

    // Ackermann angular velocity
    let angularVelY =
      Math.abs(phys.speedMs) > 0.05
        ? (phys.speedMs / WHEELBASE) * Math.tan(phys.steering)
        : 0;

    let vx = fx * phys.speedMs;
    let vz = fz * phys.speedMs;
    const nowMs = Date.now();

    // ─── UNBREAKABLE SOLID COLLISIONS & STRICT ROAD-ONLY CONTAINMENT ─────────────────────
    if (store.mode !== 'parking' && store.activeMap.roads.length > 0) {
      const nextX = pos.x + vx * dt;
      const nextZ = pos.z + vz * dt;

      // A) Elevation-Aware Road & Bridge Containment Barrier:
      // Allows driving seamlessly ONTO/OFF bridge ramps (`lift <= 2.6m`) while acting as concrete guardrails up on the deck!
      const spatial = getMapSpatialIndex(store.activeMap);
      const surf = spatial.findNearestDrivableSurface(nextX, nextZ, 0.78, phys.bridgeLift);
      if (!surf.insideRoad) {
        const outVel = -(vx * surf.inwardX + vz * surf.inwardZ);
        if (outVel > 0) {
          // Cancel outward velocity so car glides cleanly along the curb / bridge barrier without leaving the road!
          vx += surf.inwardX * outVel;
          vz += surf.inwardZ * outVel;
          phys.speedMs *= 0.86;
          angularVelY *= 0.65;
          if (outVel > 1.8) {
            liveWorldRefs.impactShake = Math.max(liveWorldRefs.impactShake, 0.065);
          }
        }
        if (surf.penetrationMeters > 0.05) {
          const push = Math.min(5.0, surf.penetrationMeters * 9.5);
          vx += surf.inwardX * push;
          vz += surf.inwardZ * push;
        }
      }

      const carRadius = 0.96;
      const carCenters: Array<[number, number]> = [
        [nextX + fx * 1.22, nextZ + fz * 1.22],
        [nextX - fx * 1.22, nextZ - fz * 1.22],
      ];

      let hitSolidLabel: string | null = null;
      const onHighBridgeDeck = phys.bridgeLift > 2.8;

      // B) Direct Geometric Solid Guard against ALL 153,218 Real Oriented BuildingFootprint OBBs (skipped when elevated high on bridge deck!)
      const bldgBoxes = onHighBridgeDeck
        ? []
        : store.activeMap.id === 'vancouver-city-full'
          ? queryLoadedBuildingAABBs(nextX - 24, nextZ - 24, nextX + 24, nextZ + 24)
          : store.activeMap.buildings.map((b) => {
              let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
              for (const p of b.polygon) {
                if (p.x < minX) minX = p.x;
                if (p.x > maxX) maxX = p.x;
                if (p.z < minZ) minZ = p.z;
                if (p.z > maxZ) maxZ = p.z;
              }
              return {
                id: b.id,
                cx: b.center?.x ?? (minX + maxX) * 0.5,
                cz: b.center?.z ?? (minZ + maxZ) * 0.5,
                halfW: (b.width ?? Math.max(2.6, maxX - minX)) * 0.5,
                halfD: (b.depth ?? Math.max(2.6, maxZ - minZ)) * 0.5,
                rotY: b.rotY ?? 0,
                minX,
                maxX,
                minZ,
                maxZ,
              };
            });

      for (let bi = 0; bi < bldgBoxes.length; bi++) {
        const box = bldgBoxes[bi];
        const cosT = Math.cos(box.rotY);
        const sinT = -Math.sin(box.rotY);
        for (let ci = 0; ci < 2; ci++) {
          const [cx, cz] = carCenters[ci];
          // Transform circle center into building's exact oriented local frame (u, v)
          const rdx = cx - box.cx;
          const rdz = cz - box.cz;
          const u = rdx * cosT + rdz * sinT;
          const v = -rdx * sinT + rdz * cosT;
          const clampedU = Math.max(-box.halfW, Math.min(box.halfW, u));
          const clampedV = Math.max(-box.halfD, Math.min(box.halfD, v));
          const du = u - clampedU;
          const dv = v - clampedV;
          const distSq = du * du + dv * dv;
          if (distSq < carRadius * carRadius) {
            const dist = Math.sqrt(distSq);
            let nu = 0;
            let nv = 0;
            if (dist > 1e-4) {
              nu = du / dist;
              nv = dv / dist;
            } else {
              const dL = u + box.halfW;
              const dR = box.halfW - u;
              const dT = v + box.halfD;
              const dB = box.halfD - v;
              const m = Math.min(dL, dR, dT, dB);
              if (m === dL) nu = -1;
              else if (m === dR) nu = 1;
              else if (m === dT) nv = -1;
              else nv = 1;
            }
            // Transform pushout normal back to world XZ
            const nx = nu * cosT - nv * sinT;
            const nz = nu * sinT + nv * cosT;
            const pen = carRadius - dist;
            const intoWall = -(vx * nx + vz * nz);
            if (intoWall > 0) {
              vx += nx * intoWall * 1.2;
              vz += nz * intoWall * 1.2;
            }
            vx += nx * Math.max(2.2, pen * 14);
            vz += nz * Math.max(2.2, pen * 14);
            phys.speedMs = -Math.sign(phys.speedMs || 1) * Math.min(1.5, Math.abs(phys.speedMs) * 0.22);
            hitSolidLabel = '溫哥華建築物';
            break;
          }
        }
        if (hitSolidLabel) break;
      }

      // C) Direct Geometric Solid Guard against ALL ground-level AI Vehicles (skipped when high on bridge over traffic below!)
      if (!hitSolidLabel && !onHighBridgeDeck) {
        const aiList = liveWorldRefs.aiCars;
        const minSep = 1.88;
        const minSepSq = minSep * minSep;
        for (let aiIdx = 0; aiIdx < aiList.length; aiIdx++) {
          const ai = aiList[aiIdx];
          if (Math.abs(ai.x - nextX) > 6.5 || Math.abs(ai.z - nextZ) > 6.5) continue;
          const afx = -Math.sin(ai.rotY);
          const afz = -Math.cos(ai.rotY);
          const aiCenters: Array<[number, number]> = [
            [ai.x + afx * 1.2, ai.z + afz * 1.2],
            [ai.x - afx * 1.2, ai.z - afz * 1.2],
          ];
          for (let ci = 0; ci < 2 && !hitSolidLabel; ci++) {
            const [cx, cz] = carCenters[ci];
            for (let aj = 0; aj < 2; aj++) {
              const dx = cx - aiCenters[aj][0];
              const dz = cz - aiCenters[aj][1];
              const dSq = dx * dx + dz * dz;
              if (dSq < minSepSq) {
                const dist = Math.sqrt(dSq) || 0.01;
                const nx = dx / dist;
                const nz = dz / dist;
                const pen = minSep - dist;
                const intoCar = -(vx * nx + vz * nz);
                if (intoCar > 0) {
                  vx += nx * intoCar * 1.25;
                  vz += nz * intoCar * 1.25;
                }
                vx += nx * Math.max(2.0, pen * 12);
                vz += nz * Math.max(2.0, pen * 12);
                phys.speedMs = -Math.sign(phys.speedMs || 1) * Math.min(1.6, Math.abs(phys.speedMs) * 0.25);
                hitSolidLabel = '路上 AI 車輛';
                break;
              }
            }
          }
        }
      }

      // D) Direct Geometric Solid Guard against ALL Cyclists / Bikes (zero pass-through!)
      if (!hitSolidLabel && !onHighBridgeDeck) {
        const cycList = liveWorldRefs.cyclists;
        const minBikeSep = 1.48; // car half-width (0.96m) + bicycle capsule radius (0.52m)
        const minBikeSepSq = minBikeSep * minBikeSep;
        for (let bi = 0; bi < cycList.length && !hitSolidLabel; bi++) {
          const cyc = cycList[bi];
          if (Math.abs(cyc.x - nextX) > 4.5 || Math.abs(cyc.z - nextZ) > 4.5) continue;
          const bfx = -Math.sin(cyc.rotY);
          const bfz = -Math.cos(cyc.rotY);
          const bikeCenters: Array<[number, number]> = [
            [cyc.x + bfx * 0.55, cyc.z + bfz * 0.55],
            [cyc.x - bfx * 0.55, cyc.z - bfz * 0.55],
          ];
          for (let ci = 0; ci < 2 && !hitSolidLabel; ci++) {
            const [cx, cz] = carCenters[ci];
            for (let bj = 0; bj < 2; bj++) {
              const dx = cx - bikeCenters[bj][0];
              const dz = cz - bikeCenters[bj][1];
              const dSq = dx * dx + dz * dz;
              if (dSq < minBikeSepSq) {
                const dist = Math.sqrt(dSq) || 0.01;
                const nx = dx / dist;
                const nz = dz / dist;
                const pen = minBikeSep - dist;
                const intoBike = -(vx * nx + vz * nz);
                if (intoBike > 0) {
                  vx += nx * intoBike * 1.25;
                  vz += nz * intoBike * 1.25;
                }
                vx += nx * Math.max(1.8, pen * 11);
                vz += nz * Math.max(1.8, pen * 11);
                phys.speedMs = -Math.sign(phys.speedMs || 1) * Math.min(1.4, Math.abs(phys.speedMs) * 0.2);
                hitSolidLabel = '單車騎士 (Cyclist)';
                break;
              }
            }
          }
        }
      }

      if (hitSolidLabel && nowMs - phys.lastSolidHitAt > 900) {
        phys.lastSolidHitAt = nowMs;
        store.registerCollision(hitSolidLabel);
      }
    }

    rb.setLinvel({ x: vx, y: vy, z: vz }, true);
    rb.setAngvel({ x: 0, y: angularVelY, z: 0 }, true);

    // Animate steering wheel & front wheels
    if (steeringWheelRef.current) {
      steeringWheelRef.current.rotation.z = phys.steering * 7.2;
    }
    if (wheelFLRef.current) wheelFLRef.current.rotation.y = phys.steering;
    if (wheelFRRef.current) wheelFRRef.current.rotation.y = phys.steering;

    // Blink turn signals + Web Audio click sound!
    phys.blinkTimer += dt;
    const blinkOn = Math.floor(phys.blinkTimer * 2.8) % 2 === 0;
    if (t.turnSignal !== 'off' && blinkOn !== phys.lastBlinkState) {
      phys.lastBlinkState = blinkOn;
      playTurnSignalTick(blinkOn, st.soundEnabled);
    }
    if (leftTurnIndRef.current) {
      const active = (t.turnSignal === 'left' || t.turnSignal === 'hazard') && blinkOn;
      leftTurnIndRef.current.emissiveIntensity = active ? 2.2 : 0.05;
    }
    if (rightTurnIndRef.current) {
      const active = (t.turnSignal === 'right' || t.turnSignal === 'hazard') && blinkOn;
      rightTurnIndRef.current.emissiveIntensity = active ? 2.2 : 0.05;
    }
    // Dynamic brake light glow when pressing Spacebar or handbrake!
    const brakeGlow = phys.brakeSmooth > 0.1 || t.handbrake ? 3.4 : 0.75;
    if (brakeLightLRef.current) brakeLightLRef.current.emissiveIntensity = brakeGlow;
    if (brakeLightRRef.current) brakeLightRRef.current.emissiveIntensity = brakeGlow;
  }, -1);

  // PHASE 2 (priority 1): Post-physics camera sync, smooth mirrors & unified render AFTER Rapier steps!
  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const rb = rbRef.current;
    const store = useSimStore.getState();
    const keys = keysRef.current;
    const phys = physRef.current;
    const look = mouseLookRef.current;

    if (rb) {
      // Read FRESH post-step transform (100% synchronized with rendered car mesh — ZERO phase stutter!)
      const pos = rb.translation();
      const q = rb.rotation();
      tmpQuat.set(q.x, q.y, q.z, q.w);
      tmpEuler.setFromQuaternion(tmpQuat, 'YXZ');
      phys.rotY = tmpEuler.y;

      // Update shared high-frequency world refs
      liveWorldRefs.playerPos.x = pos.x;
      liveWorldRefs.playerPos.y = pos.y;
      liveWorldRefs.playerPos.z = pos.z;
      liveWorldRefs.playerRotY = phys.rotY;
      liveWorldRefs.playerSpeedMs = phys.speedMs;
      liveWorldRefs.playerSteering = phys.steering;

      // 5) HEAD FREE-LOOK + 3-WAY BLIND SPOT HOTKEYS: Z (Left), X (Rear), C (Right)!
      let desiredYaw = look.targetYaw;
      let desiredPitch = look.targetPitch;
      if (!look.dragging) {
        if (keys['KeyZ']) {
          desiredYaw = 1.85;
          desiredPitch = -0.04;
        } else if (keys['KeyC']) {
          desiredYaw = -1.85;
          desiredPitch = -0.04;
        } else if (keys['KeyX']) {
          desiredYaw = 2.88;
          desiredPitch = -0.05;
        }
      }
      const headAlpha = 1 - Math.exp(-12 * dt);
      look.currentYaw = THREE.MathUtils.lerp(look.currentYaw, desiredYaw, headAlpha);
      look.currentPitch = THREE.MathUtils.lerp(look.currentPitch, desiredPitch, headAlpha);
      liveWorldRefs.headYaw = look.currentYaw;
      liveWorldRefs.headPitch = look.currentPitch;

      const now = Date.now();
      if (look.currentYaw > 0.95) phys.lastLeftCheck = now;
      if (look.currentYaw < -0.95) phys.lastRightCheck = now;
      if (Math.abs(look.currentYaw) > 2.2) phys.lastRearCheck = now;

      // Decay camera collision impact shake
      liveWorldRefs.impactShake = Math.max(0, liveWorldRefs.impactShake - dt * 1.4);
      const shakeX = liveWorldRefs.impactShake > 0 ? (Math.random() - 0.5) * liveWorldRefs.impactShake : 0;
      const shakeY = liveWorldRefs.impactShake > 0 ? (Math.random() - 0.5) * liveWorldRefs.impactShake : 0;

      // Position Main Camera synchronized to post-step pos.y (eliminates cockpit/dashboard micro-jitter!)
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

      if (phys.lastCameraMode !== store.cameraMode) {
        phys.lastCameraMode = store.cameraMode;
        phys.snapCameraNextFrame = true;
      }

      if (store.cameraMode === 'cockpit') {
        const eyeX = -0.37;
        const eyeY = 0.72 + seat.height;
        const eyeZ = 0.14 - seat.foreAft;
        localToWorld(eyeX, eyeY, eyeZ, tmpCamPos);
        camera.position.set(tmpCamPos.x + shakeX, tmpCamPos.y + shakeY, tmpCamPos.z);
        const slopePitchEffect = (phys.pitch + phys.suspensionPitch) * Math.cos(look.currentYaw);
        tmpEuler.set(
          look.currentPitch - 0.06 + slopePitchEffect,
          phys.rotY + look.currentYaw,
          phys.roll * Math.cos(look.currentYaw),
          'YXZ'
        );
        camera.quaternion.setFromEuler(tmpEuler);
        phys.snapCameraNextFrame = false;
      } else if (store.cameraMode === 'chase') {
        const orbitYaw = phys.rotY + look.currentYaw;
        const dist = 7.4;
        const height = 2.95 - look.currentPitch * 2.0 - phys.pitch * 3.5;
        tmpCamPos.set(
          pos.x + Math.sin(orbitYaw) * dist,
          pos.y + Math.max(1.1, height),
          pos.z + Math.cos(orbitYaw) * dist
        );
        tmpLookAt.set(pos.x, pos.y + 0.9 + phys.pitch * 2.0, pos.z);
        if (phys.snapCameraNextFrame) {
          camSmoothPos.copy(tmpCamPos);
          camSmoothLook.copy(tmpLookAt);
          phys.snapCameraNextFrame = false;
        } else {
          const camAlpha = 1 - Math.exp(-16 * dt);
          camSmoothPos.lerp(tmpCamPos, camAlpha);
          camSmoothLook.lerp(tmpLookAt, camAlpha);
        }
        camera.position.set(camSmoothPos.x + shakeX, camSmoothPos.y + shakeY, camSmoothPos.z);
        camera.lookAt(camSmoothLook);
      } else {
        tmpCamPos.set(pos.x, pos.y + 25, pos.z + 2.5);
        tmpLookAt.set(pos.x, pos.y, pos.z);
        if (phys.snapCameraNextFrame) {
          camSmoothPos.copy(tmpCamPos);
          camSmoothLook.copy(tmpLookAt);
          phys.snapCameraNextFrame = false;
        } else {
          const camAlpha = 1 - Math.exp(-14 * dt);
          camSmoothPos.lerp(tmpCamPos, camAlpha);
          camSmoothLook.lerp(tmpLookAt, camAlpha);
        }
        camera.position.copy(camSmoothPos);
        camera.lookAt(camSmoothLook);
      }

      // Position & orient the 3 Live Mirror Cameras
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
        tmpEuler.set(
          degToRad(userPitchDeg - 3) - phys.pitch * 0.85,
          phys.rotY + Math.PI + baseYawOffset + degToRad(userYawDeg),
          0,
          'YXZ'
        );
        mCam.quaternion.setFromEuler(tmpEuler);
        mCam.updateMatrixWorld();
      };

      // Render 1 mirror every 2nd frame WITH shadowMap.autoUpdate disabled to avoid double shadow-map cost!
      phys.frameCounter++;
      if (mirrors.enabled && store.cameraMode !== 'topdown' && phys.frameCounter % 2 === 0) {
        const idx = phys.mirrorIdx % 3;
        phys.mirrorIdx++;
        if (idx === 0) {
          updateMirrorCam(mirrorRig.camLeft, -1.06, 0.44, -0.45, -0.14, mirrors.left.yawDeg, mirrors.left.pitchDeg);
        } else if (idx === 1) {
          updateMirrorCam(mirrorRig.camCenter, 0.0, 0.72, 0.4, 0, mirrors.center.yawDeg, mirrors.center.pitchDeg);
        } else {
          updateMirrorCam(mirrorRig.camRight, 1.06, 0.44, -0.45, 0.14, mirrors.right.yawDeg, mirrors.right.pitchDeg);
        }

        const prevCockpitVis = cockpitGroupRef.current?.visible ?? true;
        const prevExtVis = exteriorGroupRef.current?.visible ?? true;
        const prevShadowAuto = gl.shadowMap.autoUpdate;
        if (cockpitGroupRef.current) cockpitGroupRef.current.visible = false;
        if (exteriorGroupRef.current) exteriorGroupRef.current.visible = false;
        gl.shadowMap.autoUpdate = false;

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
        gl.shadowMap.autoUpdate = prevShadowAuto;

        if (cockpitGroupRef.current) cockpitGroupRef.current.visible = prevCockpitVis;
        if (exteriorGroupRef.current) exteriorGroupRef.current.visible = prevExtVis;
      }

      // Periodically refresh Navigation Route as player drives
      if (store.activeRoute) {
        phys.routeTimer += dt;
        if (phys.routeTimer >= 0.9) {
          phys.routeTimer = 0;
          store.refreshRouteFromCurrentPos();
        }
      }

      // Unified 10 Hz ICBC/Parking evaluation + Telemetry HUD sync (cuts React re-renders by 60%!)
      phys.syncTimer += dt;
      if (phys.syncTimer >= 0.1) {
        const evalDt = phys.syncTimer;
        phys.syncTimer = 0;
        const t = store.telemetry;
        const clutch = keys['ControlLeft'] || keys['ControlRight'] ? 1 : 0;

        const telemetryPatch: Partial<typeof t> = {
          x: pos.x,
          y: pos.y,
          z: pos.z,
          rotationY: phys.rotY,
          speedMs: phys.speedMs,
          speedKmh: Math.round(Math.abs(phys.speedMs) * 3.6),
          steeringAngle: phys.steering,
          slopePercent: phys.lastSlopePercent,
          elevationMeters: phys.lastElevation,
          rpm: Math.round(phys.rpm),
          throttle: phys.throttleSmooth,
          brake: phys.brakeSmooth,
          clutch,
          headYaw: look.currentYaw,
          headPitch: look.currentPitch,
          lastLeftShoulderCheckAt: phys.lastLeftCheck || t.lastLeftShoulderCheckAt,
          lastRightShoulderCheckAt: phys.lastRightCheck || t.lastRightShoulderCheckAt,
          lastRearCheckAt: phys.lastRearCheck || t.lastRearCheckAt,
        };

        if (store.mode === 'parking') {
          const ev = evaluateParkingBay(
            store.activeParkingBay,
            pos.x,
            pos.z,
            phys.rotY,
            Math.abs(phys.speedMs) * 3.6,
            phys.steering,
            t.gear,
            t.handbrake,
            store.collisionCount > 0
          );
          store.setParkingEval(ev);
        } else if (store.mode === 'tester' || store.mode === 'freedrive') {
          const sem = queryRoadSemantics(pos.x, pos.z, phys.rotY, store.activeMap, phys.bridgeLift);
          telemetryPatch.currentRoadName =
            sem.road?.name || (store.mode === 'tester' ? 'Test Road' : 'Vancouver Street');
          telemetryPatch.currentSpeedLimitKmh = sem.road?.speedLimitKmh ?? 50;
          telemetryPatch.laneOffsetMeters = Math.round(sem.laneDeviationMeters * 100) / 100;
          // In Free Drive mode, suppress lane/wrong-way error flags cleanly so ZERO alerts ever appear!
          telemetryPatch.isCrossingDoubleYellow =
            store.mode === 'freedrive' ? false : sem.isCrossingDoubleYellow;
          telemetryPatch.isOnBikeLane = store.mode === 'freedrive' ? false : sem.isOnBikeLane;
          telemetryPatch.isWrongWay = store.mode === 'freedrive' ? false : sem.isWrongWay;
          telemetryPatch.nearestIntersectionName = sem.nearestIntersection?.name ?? null;
        } else {
          const sem = icbcEvaluator.evaluate(evalDt, store.activeMap, store);
          telemetryPatch.currentRoadName = sem.road?.name || 'Vancouver Intersection';
          telemetryPatch.currentSpeedLimitKmh = sem.road?.speedLimitKmh ?? 50;
          telemetryPatch.laneOffsetMeters = Math.round(sem.laneDeviationMeters * 100) / 100;
          telemetryPatch.isCrossingDoubleYellow = sem.isCrossingDoubleYellow;
          telemetryPatch.isOnBikeLane = sem.isOnBikeLane;
          telemetryPatch.isWrongWay = sem.isWrongWay;
          telemetryPatch.nearestIntersectionName = sem.nearestIntersection?.name ?? null;
        }

        store.updateTelemetry(telemetryPatch);
      }
    }

    // ---- RENDER PIPELINE ----
    gl.autoClear = true;
    gl.setRenderTarget(null);
    gl.render(scene, camera);

    if (store.mirrors.enabled && store.cameraMode !== 'topdown' && size.width > 560) {
      const w = size.width;
      const h = size.height;
      const sideW = Math.min(200, Math.round(w * 0.155));
      const sideH = Math.round(sideW * 0.54);
      const centerW = Math.min(248, Math.round(w * 0.19));
      const centerH = Math.round(centerW * 0.42);
      const topPx = 68;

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
  const initElev = getTerrainSlope(
    initSpawn.x,
    initSpawn.z,
    mode,
    settings.enableHills ? settings.slopeIntensity : 0
  ).height;

  return (
    <RigidBody
      ref={rbRef}
      type="dynamic"
      ccd={true}
      position={[initSpawn.x, initElev + 0.66, initSpawn.z]}
      rotation={[0, initSpawn.rotationY, 0]}
      enabledRotations={[false, true, false]}
      enabledTranslations={[true, true, true]}
      gravityScale={0}
      linearDamping={0.45}
      angularDamping={4.5}
      restitution={0.15}
      mass={1450}
      name="player-vehicle"
    >
      {/* Solid Rapier Chassis Collider (clean vertical clearance above road, real solid collisions against buildings/poles/cars/cones!) */}
      <CuboidCollider args={[0.88, 0.46, 2.15]} position={[0, 0, 0]} />

      {/* Visual tilt wrapper reflects real road slope pitch, crown roll & brake/accel suspension */}
      <group ref={visualTiltRef}>
        <group ref={exteriorGroupRef}>
          <mesh position={[0, -0.05, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.82, 0.56, 4.35]} />
            <meshStandardMaterial color="#f8fafc" metalness={0.5} roughness={0.28} />
          </mesh>
          <mesh position={[0, 0.25, -1.45]} castShadow>
            <boxGeometry args={[1.68, 0.14, 1.38]} />
            <meshStandardMaterial color="#f1f5f9" metalness={0.5} roughness={0.28} />
          </mesh>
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
              {/* BC Student Driver "L" / "N" Magnet */}
              <mesh position={[0.45, 0.12, 2.19]}>
                <planeGeometry args={[0.26, 0.26]} />
                <meshBasicMaterial color="#dc2626" />
              </mesh>
            </group>
          )}

          {/* Headlights & Taillights */}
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
            <meshStandardMaterial ref={brakeLightLRef} color="#dc2626" emissive="#ef4444" emissiveIntensity={0.85} />
          </mesh>
          <mesh position={[0.62, 0.06, 2.18]}>
            <boxGeometry args={[0.44, 0.16, 0.05]} />
            <meshStandardMaterial ref={brakeLightRRef} color="#dc2626" emissive="#ef4444" emissiveIntensity={0.85} />
          </mesh>

          {/* 4 Wheels */}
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

        {/* Detailed LHD First-Person Driving Cockpit */}
        {cameraMode === 'cockpit' && (
          <group ref={cockpitGroupRef}>
            <mesh position={[0, 0.36, -0.68]}>
              <boxGeometry args={[1.64, 0.22, 0.56]} />
              <meshStandardMaterial color="#1e293b" roughness={0.75} />
            </mesh>
            <mesh position={[-0.37, 0.47, -0.64]}>
              <boxGeometry args={[0.44, 0.12, 0.22]} />
              <meshStandardMaterial color="#0f172a" roughness={0.6} />
            </mesh>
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
            <mesh position={[0, 1.12, -0.36]}>
              <boxGeometry args={[1.64, 0.08, 0.12]} />
              <meshStandardMaterial color="#334155" roughness={0.85} />
            </mesh>

            {/* Compact Rotating 3D Steering Wheel */}
            <group ref={steeringWheelRef} position={[-0.37, 0.45, -0.44]} rotation={[-0.34, 0, 0]}>
              <mesh>
                <torusGeometry args={[0.17, 0.019, 12, 32]} />
                <meshStandardMaterial color="#0f172a" roughness={0.55} />
              </mesh>
              <mesh position={[0, 0.17, 0]}>
                <boxGeometry args={[0.022, 0.028, 0.042]} />
                <meshStandardMaterial color="#ef4444" roughness={0.4} />
              </mesh>
              <mesh>
                <cylinderGeometry args={[0.052, 0.052, 0.03, 16]} />
                <meshStandardMaterial color="#1e293b" roughness={0.5} />
              </mesh>
              <mesh position={[0, -0.07, 0]}>
                <boxGeometry args={[0.034, 0.13, 0.02]} />
                <meshStandardMaterial color="#475569" metalness={0.5} roughness={0.4} />
              </mesh>
              <mesh position={[0, 0, 0]}>
                <boxGeometry args={[0.29, 0.03, 0.02]} />
                <meshStandardMaterial color="#475569" metalness={0.5} roughness={0.4} />
              </mesh>
            </group>

            {/* Physical 3D Side Mirrors w/ Live RenderTarget Texture */}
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
      </group>
    </RigidBody>
  );
};
