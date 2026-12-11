import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import { liveWorldRefs, useGameStore } from '../store/useGameStore';
import { liveTouchInput } from './inputState';
import { queryBridgeDeckSurface, queryRoadSemantics } from '../world/road/roadGeometry';
import { ActiveInteractionPrompt, AutoGear, ManualGear } from '../types/player';
import { degToRad, metersToLatLng } from '../world/utils/geoProjection';
import { getTerrainHeight, getTerrainSlope } from '../world/utils/terrain';
import { getMapSpatialIndex } from '../world/utils/spatialIndex';
import { isInsideCityOfVancouver } from '../world/utils/vancouverBoundary';
import {
  findVancouverParkAtLatLng,
  isPointInParkOrBeach,
  isPointInVancouverWater,
} from '../world/data/vancouverWaterParks';
import {
  querySkyTrainWalkSurface,
  SKYTRAIN_PLATFORM_HEIGHT,
  worldToStationLocal,
} from '../world/data/vancouverSkytrain';
import { queryZoningAt } from '../world/data/vancouverZoning';
import { queryLoadedBuildingAABBs } from '../world/environment/Buildings3D';
import { VehicleBodyMesh } from '../world/environment/VehicleModels3D';
import { playCollisionThud, playFootstepSound, playTurnSignalTick } from '../audio/soundFx';
import { PlayerAvatarMesh } from './PlayerAvatarMesh';

const WHEELBASE = 2.68;
const MAX_STEER = 0.62;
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

const WALK_SPEED_MS = 3.6;
const SPRINT_SPEED_MS = 7.7;
const JUMP_IMPULSE_MS = 5.6;
const FOOT_GRAVITY = 16.5;

// Stamina tuning (100 max)
const STAMINA_DRAIN_PER_SEC = 19.0;
const STAMINA_REGEN_IDLE_PER_SEC = 16.5;
const STAMINA_REGEN_WALK_PER_SEC = 8.5;
const STAMINA_RECOVER_THRESHOLD = 22;

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

/**
 * Returns the leveled concrete surface Y (including smooth 4.8m front driveway ramp)
 * whenever the player or car is on a hospital's ambulance parking apron on a sloped Vancouver lot!
 */
function queryHospitalApronSurfaceY(wx: number, wz: number, fallbackGroundY: number): number | null {
  const aprons = liveWorldRefs.hospitalAprons;
  for (let i = 0; i < aprons.length; i++) {
    const ap = aprons[i];
    if (Math.abs(wx - ap.cx) > 36 || Math.abs(wz - ap.cz) > 36) continue;
    const dx = wx - ap.cx;
    const dz = wz - ap.cz;
    const cosY = Math.cos(ap.yaw);
    const sinY = Math.sin(ap.yaw);
    const lx = dx * cosY - dz * sinY;
    const lz = dx * sinY + dz * cosY;
    if (Math.abs(lx) <= ap.halfW && lz >= ap.minZ && lz <= ap.maxZ) {
      return ap.topY;
    }
    // Smooth 4.8m front driveway ramp transitioning cleanly from street to apron
    if (Math.abs(lx) <= ap.halfW && lz > ap.maxZ && lz <= ap.maxZ + 4.8) {
      const t = (lz - ap.maxZ) / 4.8;
      return ap.topY * (1 - t) + Math.min(ap.topY, fallbackGroundY) * t;
    }
  }
  return null;
}

/**
 * Resolves circle-vs-oriented-box solid collisions against all loaded Vancouver buildings,
 * returning pushed-out XZ coordinates so on-foot characters glide smoothly along walls!
 */
function resolveFootBuildingCollisions(
  x: number,
  z: number,
  radius: number,
  activeMap: ReturnType<typeof useGameStore.getState>['activeMap'],
  onHighBridge: boolean
): { x: number; z: number } {
  if (onHighBridge) return { x, z };

  const bldgBoxes =
    activeMap.id === 'vancouver-city-full'
      ? queryLoadedBuildingAABBs(x - 24, z - 24, x + 24, z + 24, activeMap.origin)
      : activeMap.buildings.map((b) => {
          let minX = Infinity,
            maxX = -Infinity,
            minZ = Infinity,
            maxZ = -Infinity;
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

  let outX = x;
  let outZ = z;
  for (let i = 0; i < bldgBoxes.length; i++) {
    const box = bldgBoxes[i];
    const cosT = Math.cos(box.rotY);
    const sinT = -Math.sin(box.rotY);
    const rdx = outX - box.cx;
    const rdz = outZ - box.cz;
    const u = rdx * cosT + rdz * sinT;
    const v = -rdx * sinT + rdz * cosT;
    const cu = Math.max(-box.halfW, Math.min(box.halfW, u));
    const cv = Math.max(-box.halfD, Math.min(box.halfD, v));
    const du = u - cu;
    const dv = v - cv;
    const dSq = du * du + dv * dv;
    if (dSq < radius * radius) {
      const dist = Math.sqrt(dSq);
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
      const nx = nu * cosT - nv * sinT;
      const nz = nu * sinT + nv * cosT;
      const pen = radius - dist + 0.02;
      outX += nx * pen;
      outZ += nz * pen;
    }
  }
  return { x: outX, z: outZ };
}

/**
 * Resolves circle-vs-oriented-car-box collision so an on-foot player walks realistically around parked/AI vehicles.
 */
function resolveFootCarCollision(
  x: number,
  z: number,
  radius: number,
  carX: number,
  carZ: number,
  carRotY: number
): { x: number; z: number } {
  const halfW = 0.96;
  const halfL = 2.22;
  const cosT = Math.cos(carRotY);
  const sinT = -Math.sin(carRotY);
  const rdx = x - carX;
  const rdz = z - carZ;
  const u = rdx * cosT + rdz * sinT;
  const v = -rdx * sinT + rdz * cosT;
  const cu = Math.max(-halfW, Math.min(halfW, u));
  const cv = Math.max(-halfL, Math.min(halfL, v));
  const du = u - cu;
  const dv = v - cv;
  const dSq = du * du + dv * dv;
  if (dSq >= radius * radius) return { x, z };

  const dist = Math.sqrt(dSq);
  let nu = 0;
  let nv = 0;
  if (dist > 1e-4) {
    nu = du / dist;
    nv = dv / dist;
  } else {
    nu = u >= 0 ? 1 : -1;
  }
  const nx = nu * cosT - nv * sinT;
  const nz = nu * sinT + nv * cosT;
  const pen = radius - dist + 0.02;
  return { x: x + nx * pen, z: z + nz * pen };
}

export const PlayerController: React.FC = () => {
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
  const headLightBeamRef = useRef<THREE.PointLight>(null);
  const carBeaconRef = useRef<THREE.Mesh>(null);

  const controlMode = useGameStore((s) => s.controlMode);
  const drivingCameraMode = useGameStore((s) => s.drivingCameraMode);
  const activeVehicle = useGameStore((s) => s.activeVehicle);
  const activeMap = useGameStore((s) => s.activeMap);
  const settings = useGameStore((s) => s.settings);

  const keysRef = useRef<Record<string, boolean>>({});
  const mouseLookRef = useRef({
    dragging: false,
    lastX: 0,
    lastY: 0,
    lastManualLookAt: 0,
    reverseBasisYaw: null as number | null,
    driveTargetYaw: 0,
    driveTargetPitch: 0,
    driveCurrentYaw: 0,
    driveCurrentPitch: 0,
    footOrbitYaw: activeMap.spawn.rotationY,
    footOrbitPitch: 0.16,
  });

  const vehPhysRef = useRef({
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
    snapCameraNextFrame: true,
    lastCamSig: '',
    lastInteractId: '',
  });

  const footPhysRef = useRef({
    x: activeMap.spawn.x,
    y: 4,
    z: activeMap.spawn.z,
    rotY: activeMap.spawn.rotationY,
    vy: 0,
    grounded: true,
    bridgeLift: 0,
    walkCycle: 0,
    lastFootstepPhase: 0,
    moveSpeed: 0,
    isSprinting: false,
    stamina: 100,
    staminaExhausted: false,
    nearShoreline: false,
    jumpWasDown: false,
    lastSlopePercent: 0,
    lastElevation: 0,
    ridingCarZ: 0,
    ridingBoardedAt: 0,
    trainExitedAt: 0,
    prevRidingTrainId: null as string | null,
    lastRidingStatusSig: '',
  });

  useEffect(() => {
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = settings.cameraFov;
      camera.updateProjectionMatrix();
    }
  }, [camera, settings.cameraFov]);

  // 3 Live WebGLRenderTargets + Mirror Cameras (active ONLY while driving & mirrors enabled)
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

    return {
      rtLeft,
      rtCenter,
      rtRight,
      camLeft,
      camCenter,
      camRight,
      hudScene,
      hudCam,
      quadLeft: makeQuad(rtLeft.texture),
      quadCenter: makeQuad(rtCenter.texture),
      quadRight: makeQuad(rtRight.texture),
    };
  }, []);

  useEffect(() => {
    return () => {
      mirrorRig.rtLeft.dispose();
      mirrorRig.rtCenter.dispose();
      mirrorRig.rtRight.dispose();
    };
  }, [mirrorRig]);

  // Unified Keyboard & Pointer Input (Preserves original driving controls; WASD + Shift Sprint + F Interact on foot!)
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

      const store = useGameStore.getState();
      const t = store.telemetry;

      if (code === 'Escape') {
        store.closeAllModals();
        return;
      } else if (code === 'Space') {
        e.preventDefault();
      } else if (code === 'Tab') {
        e.preventDefault();
        store.setShowWorldMapModal(!store.showWorldMapModal);
        return;
      } else if (code === 'KeyM') {
        e.preventDefault();
        store.togglePhoneModal();
        return;
      } else if (code === 'KeyB') {
        e.preventDefault();
        store.toggleBackpackModal();
        return;
      } else if (code === 'KeyF') {
        // Universal F Interaction Key (Enter/Exit Vehicle now; future ATM / Shop / Pharmacy / Pool!)
        store.triggerInteraction();
        return;
      } else if (code === 'KeyV') {
        store.cycleActiveCameraMode();
        return;
      }

      if (store.controlMode === 'on_foot') {
        if (code === 'KeyG') {
          store.callVehicleNearby();
        }
        return;
      }

      // Driving-specific hotkeys (M = Phone, B = Backpack globally; P = Handbrake, L = Mirrors!)
      if (code === 'KeyQ' || code === 'BracketLeft') {
        store.setTurnSignal('left');
      } else if (code === 'KeyE' || code === 'BracketRight') {
        store.setTurnSignal('right');
      } else if (code === 'KeyH') {
        store.setTurnSignal('hazard');
      } else if (code === 'KeyP') {
        store.toggleHandbrake();
      } else if (code === 'KeyJ') {
        store.toggleVehicleSiren();
      } else if (code === 'KeyK') {
        store.restartEngine();
      } else if (code === 'KeyL') {
        store.toggleMirrorsEnabled();
      }

      // Gear keys
      if (t.transmission === 'auto') {
        if (code === 'Digit1') store.setGear('P');
        else if (code === 'Digit2') store.setGear('R');
        else if (code === 'Digit3') store.setGear('N');
        else if (code === 'Digit4') store.setGear('D');
        else if (code === 'KeyG' || code === 'Period') {
          const idx = AUTO_GEARS.indexOf(t.gear as AutoGear);
          store.setGear(AUTO_GEARS[(idx + 1) % AUTO_GEARS.length]);
        } else if (code === 'Comma') {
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
        } else if (code === 'Comma') {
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

    // Mouse & single-finger Touch-Drag Camera Look directly on the WebGL Canvas!
    const dom = gl.domElement;
    let activePointerId: number | null = null;

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
      if (activePointerId !== null) return;
      activePointerId = e.pointerId;
      mouseLookRef.current.dragging = true;
      mouseLookRef.current.lastX = e.clientX;
      mouseLookRef.current.lastY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!mouseLookRef.current.dragging || e.pointerId !== activePointerId) return;
      const store = useGameStore.getState();
      const sens = store.settings.mouseLookSensitivity * (e.pointerType === 'touch' ? 1.25 : 1.0);
      const dx = e.clientX - mouseLookRef.current.lastX;
      const dy = e.clientY - mouseLookRef.current.lastY;
      mouseLookRef.current.lastX = e.clientX;
      mouseLookRef.current.lastY = e.clientY;

      if (store.controlMode === 'on_foot') {
        mouseLookRef.current.lastManualLookAt = performance.now();
        mouseLookRef.current.footOrbitYaw -= dx * 0.0062 * sens;
        mouseLookRef.current.footOrbitPitch = THREE.MathUtils.clamp(
          mouseLookRef.current.footOrbitPitch + dy * 0.0045 * sens,
          -0.48,
          0.78
        );
      } else {
        mouseLookRef.current.driveTargetYaw = THREE.MathUtils.clamp(
          mouseLookRef.current.driveTargetYaw - dx * 0.006 * sens,
          -2.75,
          2.75
        );
        mouseLookRef.current.driveTargetPitch = THREE.MathUtils.clamp(
          mouseLookRef.current.driveTargetPitch - dy * 0.0042 * sens,
          -0.52,
          0.62
        );
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerId !== activePointerId) return;
      activePointerId = null;
      mouseLookRef.current.dragging = false;
      mouseLookRef.current.driveTargetYaw = 0;
      mouseLookRef.current.driveTargetPitch = 0;
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('contextmenu', onContextMenu);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('contextmenu', onContextMenu);
    };
  }, [gl]);

  const tmpEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpCamPos = useMemo(() => new THREE.Vector3(), []);
  const tmpLookAt = useMemo(() => new THREE.Vector3(), []);
  const camSmoothPos = useMemo(() => new THREE.Vector3(), []);
  const camSmoothLook = useMemo(() => new THREE.Vector3(), []);

  // PHASE 1 (priority -1): Vehicle physics + On-Foot Exploration (with Stamina & exact ground-surface contact!)
  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const rb = rbRef.current;
    if (!rb) return;

    const store = useGameStore.getState();
    const keys = keysRef.current;
    const vPhys = vehPhysRef.current;
    const fPhys = footPhysRef.current;
    const st = store.settings;
    const slopeMult = st.enableHills ? st.slopeIntensity : 0;
    const spatial = getMapSpatialIndex(store.activeMap);

    // Apply any queued touch camera drag delta or stamina refill from backpack
    if (liveWorldRefs.pendingStaminaRefill) {
      fPhys.stamina = 100;
      fPhys.staminaExhausted = false;
      liveWorldRefs.pendingStaminaRefill = false;
    }

    if (liveTouchInput.cameraDeltaYaw !== 0 || liveTouchInput.cameraDeltaPitch !== 0) {
      if (store.controlMode === 'on_foot') {
        mouseLookRef.current.lastManualLookAt = performance.now();
        mouseLookRef.current.footOrbitYaw += liveTouchInput.cameraDeltaYaw;
        mouseLookRef.current.footOrbitPitch = THREE.MathUtils.clamp(
          mouseLookRef.current.footOrbitPitch + liveTouchInput.cameraDeltaPitch,
          -0.48,
          0.78
        );
      } else {
        mouseLookRef.current.driveTargetYaw = THREE.MathUtils.clamp(
          mouseLookRef.current.driveTargetYaw + liveTouchInput.cameraDeltaYaw,
          -2.75,
          2.75
        );
      }
      liveTouchInput.cameraDeltaYaw = 0;
      liveTouchInput.cameraDeltaPitch = 0;
    }

    // Handle pending vehicle spawn / teleport / call-vehicle
    if (liveWorldRefs.pendingVehicleReset) {
      const rst = liveWorldRefs.pendingVehicleReset;
      liveWorldRefs.pendingVehicleReset = null;
      const elev = getTerrainSlope(rst.x, rst.z, slopeMult).height;
      let initLift = 0;
      if (store.activeMap.roads.length > 0) {
        const nearGround = spatial.isPointOnAnyRoad(rst.x, rst.z, 1.5);
        if (!nearGround) {
          const brHit = queryBridgeDeckSurface(rst.x, rst.z, 6.2, store.activeMap);
          if (brHit.onBridge) initLift = brHit.lift;
        }
      }
      vPhys.bridgeLift = initLift;
      liveWorldRefs.vehicleBridgeLift = initLift;
      rb.setTranslation({ x: rst.x, y: elev + initLift + 0.66, z: rst.z }, true);
      tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rst.rotationY);
      rb.setRotation({ x: tmpQuat.x, y: tmpQuat.y, z: tmpQuat.z, w: tmpQuat.w }, true);
      rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
      rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
      vPhys.speedMs = 0;
      vPhys.steering = 0;
      vPhys.steerHoldTime = 0;
      vPhys.throttleSmooth = 0;
      vPhys.brakeSmooth = 0;
      vPhys.rotY = rst.rotationY;
      vPhys.pitch = 0;
      vPhys.roll = 0;
      vPhys.rpm = 850;
      vPhys.userEngaged = false;
      if (rst.alsoMovePlayer !== false) {
        vPhys.snapCameraNextFrame = true;
      }
    }

    // Handle pending On-Foot spawn right beside driver's door or exact ground teleport
    if (liveWorldRefs.pendingOnFootSpawn) {
      const sp = liveWorldRefs.pendingOnFootSpawn;
      liveWorldRefs.pendingOnFootSpawn = null;
      const safe = resolveFootBuildingCollisions(sp.x, sp.z, 0.42, store.activeMap, sp.bridgeLift > 2.5);
      const safeFromCar = resolveFootCarCollision(
        safe.x,
        safe.z,
        0.42,
        liveWorldRefs.vehiclePos.x,
        liveWorldRefs.vehiclePos.z,
        liveWorldRefs.vehicleRotY
      );
      const elev = getTerrainSlope(safeFromCar.x, safeFromCar.z, slopeMult).height;
      const onRoadOrSw = spatial.isPointOnAnyRoad(safeFromCar.x, safeFromCar.z, 2.2);
      const spGps = metersToLatLng({ x: safeFromCar.x, z: safeFromCar.z }, store.activeMap.origin);
      const surfOffset =
        sp.bridgeLift > 0.1
          ? sp.bridgeLift + 0.1
          : onRoadOrSw
            ? 0.13
            : isPointInParkOrBeach(spGps.lat, spGps.lng)
              ? -0.32
              : -0.45;
      let spawnY = elev + surfOffset;
      // Snap spawn cleanly onto exact slope-adaptive SkyTrain concourse/platform or hospital parking apron!
      const spSky = querySkyTrainWalkSurface(
        safeFromCar.x,
        safeFromCar.z,
        spawnY,
        slopeMult,
        store.activeMap.origin,
        store.unlockedGateStationId
      );
      if (spSky.onSurface) {
        spawnY = spSky.surfaceWorldY;
      } else if (sp.bridgeLift <= 0.1) {
        const hospY = queryHospitalApronSurfaceY(safeFromCar.x, safeFromCar.z, spawnY);
        if (hospY !== null) spawnY = hospY;
      }

      fPhys.x = safeFromCar.x;
      fPhys.z = safeFromCar.z;
      fPhys.bridgeLift = sp.bridgeLift;
      fPhys.y = spawnY;
      fPhys.rotY = sp.rotationY;
      fPhys.vy = 0;
      fPhys.grounded = true;
      fPhys.moveSpeed = 0;
      mouseLookRef.current.footOrbitYaw = sp.rotationY;
      mouseLookRef.current.footOrbitPitch = 0.16;
      vPhys.snapCameraNextFrame = true;
    }

    // ─── VEHICLE PHYSICS ───
    const q = rb.rotation();
    tmpQuat.set(q.x, q.y, q.z, q.w);
    tmpEuler.setFromQuaternion(tmpQuat, 'YXZ');
    vPhys.rotY = tmpEuler.y;
    if (Math.abs(tmpEuler.x) > 0.01 || Math.abs(tmpEuler.z) > 0.01) {
      tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), vPhys.rotY);
      rb.setRotation({ x: tmpQuat.x, y: tmpQuat.y, z: tmpQuat.z, w: tmpQuat.w }, true);
    }

    const carPos = rb.translation();
    const carTerrain = getTerrainSlope(carPos.x, carPos.z, slopeMult);
    const carBridgeSurf =
      store.activeMap.roads.length > 0
        ? queryBridgeDeckSurface(carPos.x, carPos.z, vPhys.bridgeLift, store.activeMap)
        : { onBridge: false, road: null, lift: 0, slopeX: 0, slopeZ: 0, distToCenter: Infinity, halfW: 0 };

    if (carBridgeSurf.onBridge) {
      vPhys.bridgeLift = THREE.MathUtils.lerp(
        vPhys.bridgeLift,
        carBridgeSurf.lift,
        1 - Math.exp(-22 * dt)
      );
    } else if (vPhys.bridgeLift > 0.02) {
      vPhys.bridgeLift = THREE.MathUtils.lerp(vPhys.bridgeLift, 0, 1 - Math.exp(-14 * dt));
    } else {
      vPhys.bridgeLift = 0;
    }
    liveWorldRefs.vehicleBridgeLift = vPhys.bridgeLift;

    // Surface-aware car ground height (bridges -> roads -> raised sidewalks -> beaches -> off-road terrain)
    let carSurfOffset = 0.66;
    if (vPhys.bridgeLift > 0.1) {
      carSurfOffset = vPhys.bridgeLift + 0.66;
    } else if (store.activeMap.roads.length > 0) {
      const onRoadAsphalt = spatial.isPointOnAnyRoad(carPos.x, carPos.z, 0.25);
      if (onRoadAsphalt) {
        carSurfOffset = 0.66;
      } else if (spatial.isPointOnAnyRoad(carPos.x, carPos.z, 3.0)) {
        // Raised concrete sidewalk slab (+0.10m curb climb!)
        carSurfOffset = 0.76;
      } else {
        const carLatLng = metersToLatLng({ x: carPos.x, z: carPos.z }, store.activeMap.origin);
        carSurfOffset = isPointInParkOrBeach(carLatLng.lat, carLatLng.lng) ? 0.28 : 0.12;
      }
    }
    let desiredCarY = carTerrain.height + carSurfOffset;
    if (vPhys.bridgeLift <= 0.1) {
      const hospCarY = queryHospitalApronSurfaceY(carPos.x, carPos.z, carTerrain.height);
      if (hospCarY !== null) {
        desiredCarY = Math.max(desiredCarY, hospCarY + 0.58);
      }
    }
    const carVy = THREE.MathUtils.clamp((desiredCarY - carPos.y) * 20, -14, 14);

    if (store.deathRespawn.active || store.skytrainRideState.active) {
      vPhys.speedMs = 0;
      vPhys.throttleSmooth = 0;
      vPhys.brakeSmooth = 0;
      rb.setLinvel({ x: 0, y: carVy, z: 0 }, true);
      rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
    } else if (store.controlMode === 'driving') {
      // Regenerate player stamina smoothly while resting inside the vehicle
      if (fPhys.stamina < 100) {
        fPhys.stamina = Math.min(100, fPhys.stamina + STAMINA_REGEN_IDLE_PER_SEC * dt);
        if (fPhys.stamina >= STAMINA_RECOVER_THRESHOLD) fPhys.staminaExhausted = false;
      }

      const fx = -Math.sin(vPhys.rotY);
      const fz = -Math.cos(vPhys.rotY);
      const rx = Math.cos(vPhys.rotY);
      const rz = -Math.sin(vPhys.rotY);

      const actualVel = rb.linvel();
      const actualForwardSpeed = actualVel.x * fx + actualVel.z * fz;
      if (
        Math.abs(vPhys.speedMs) > 0.8 &&
        Math.abs(actualForwardSpeed) < Math.abs(vPhys.speedMs) * 0.52
      ) {
        vPhys.speedMs = -Math.sign(vPhys.speedMs) * Math.min(1.6, Math.abs(vPhys.speedMs) * 0.18);
        liveWorldRefs.impactShake = Math.max(liveWorldRefs.impactShake, 0.14);
      }
      if (liveWorldRefs.collisionKnockbackAt > vPhys.lastKnockbackHandled) {
        vPhys.lastKnockbackHandled = liveWorldRefs.collisionKnockbackAt;
        if (Math.abs(vPhys.speedMs) > 0.5) {
          vPhys.speedMs = -Math.sign(vPhys.speedMs) * Math.min(1.5, Math.abs(vPhys.speedMs) * 0.25);
        }
      }

      const totalDhdx = carTerrain.dhdx + (carBridgeSurf.onBridge ? carBridgeSurf.slopeX : 0);
      const totalDhdz = carTerrain.dhdz + (carBridgeSurf.onBridge ? carBridgeSurf.slopeZ : 0);
      const forwardGrade = fx * totalDhdx + fz * totalDhdz;
      const lateralGrade = rx * totalDhdx + rz * totalDhdz;
      const targetPitch = Math.atan(forwardGrade);
      const targetRoll = -Math.atan(lateralGrade) * 0.65;

      const tiltAlpha = 1 - Math.exp(-9.0 * dt);
      vPhys.pitch = THREE.MathUtils.lerp(vPhys.pitch, targetPitch, tiltAlpha);
      vPhys.roll = THREE.MathUtils.lerp(vPhys.roll, targetRoll, tiltAlpha);
      vPhys.lastSlopePercent = Math.round(forwardGrade * 1000) / 10;
      vPhys.lastElevation = Math.round((carTerrain.seaLevelMeters + vPhys.bridgeLift) * 10) / 10;

      // PRESERVED DRIVING CONTROLS: Shift = Gas Pedal, Spacebar = Foot Brake, A/D (←/→) = Steer, Ctrl = Clutch (+ Mobile Touch Pedals!)
      const t = store.telemetry;
      const kbThrottle = keys['ShiftLeft'] || keys['ShiftRight'] ? 1 : 0;
      const kbBrake = keys['Space'] ? 1 : 0;
      const kbSteerLeft = keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0;
      const kbSteerRight = keys['KeyD'] || keys['ArrowRight'] ? 1 : 0;
      const rawThrottle = Math.max(kbThrottle, liveTouchInput.throttle);
      const rawBrake = Math.max(kbBrake, liveTouchInput.brake);
      const steerInput = THREE.MathUtils.clamp(kbSteerLeft - kbSteerRight + liveTouchInput.steer, -1, 1);
      const clutch = keys['ControlLeft'] || keys['ControlRight'] ? 1 : 0;
      if (rawThrottle > 0 || rawBrake > 0) vPhys.userEngaged = true;

      vPhys.throttleSmooth = THREE.MathUtils.lerp(
        vPhys.throttleSmooth,
        rawThrottle,
        1 - Math.exp(-8.5 * dt)
      );
      vPhys.brakeSmooth = THREE.MathUtils.lerp(
        vPhys.brakeSmooth,
        rawBrake,
        1 - Math.exp(-10.5 * dt)
      );

      const speedKmhAbs = Math.abs(vPhys.speedMs) * 3.6;
      const maxSteerAtSpeed = THREE.MathUtils.lerp(
        MAX_STEER,
        MAX_STEER * 0.26,
        Math.min(1, speedKmhAbs / 58)
      );
      const baseSteerRate =
        THREE.MathUtils.lerp(1.55, 0.72, Math.min(1, speedKmhAbs / 55)) * st.steeringSensitivity;

      if (Math.abs(steerInput) > 0.02) {
        vPhys.steerHoldTime = Math.min(0.45, vPhys.steerHoldTime + dt);
        const expoGain = 0.42 + (vPhys.steerHoldTime / 0.45) * 0.76;
        vPhys.steering = THREE.MathUtils.clamp(
          vPhys.steering + steerInput * dt * baseSteerRate * expoGain,
          -maxSteerAtSpeed,
          maxSteerAtSpeed
        );
      } else {
        vPhys.steerHoldTime = 0;
        const returnRate = 2.8 + Math.min(6.0, Math.abs(vPhys.speedMs) * 0.7);
        if (Math.abs(vPhys.steering) <= returnRate * dt) vPhys.steering = 0;
        else vPhys.steering -= Math.sign(vPhys.steering) * returnRate * dt;
      }

      const gear = t.gear;
      const gripFactor = st.roadCondition === 'wet_rain' ? 0.72 : 1.0;
      const gravitySlopeAccel = -9.81 * Math.sin(targetPitch) * 1.35;
      const passiveDrag =
        Math.abs(vPhys.speedMs) > 0.05
          ? -Math.sign(vPhys.speedMs) * (0.52 + 0.014 * vPhys.speedMs * vPhys.speedMs)
          : 0;

      const prevSpeed = vPhys.speedMs;

      if (gear === 'P' || !vPhys.userEngaged) {
        vPhys.speedMs = 0;
        vPhys.rpm = 850 + vPhys.throttleSmooth * 1500;
      } else if (t.handbrake) {
        const hbDecel = 14 * gripFactor * dt;
        if (Math.abs(vPhys.speedMs) <= hbDecel) vPhys.speedMs = 0;
        else vPhys.speedMs -= Math.sign(vPhys.speedMs) * hbDecel;
        vPhys.rpm = 850 + vPhys.throttleSmooth * 1400;
      } else if (t.transmission === 'auto') {
        if (gear === 'N') {
          const netAccel = gravitySlopeAccel + passiveDrag;
          if (vPhys.brakeSmooth > 0.05) {
            const bDec = 10.5 * gripFactor * vPhys.brakeSmooth * dt;
            if (Math.abs(vPhys.speedMs) <= bDec) vPhys.speedMs = 0;
            else vPhys.speedMs -= Math.sign(vPhys.speedMs) * bDec;
          } else {
            vPhys.speedMs = THREE.MathUtils.clamp(vPhys.speedMs + netAccel * dt, -14, 24);
          }
          vPhys.rpm = 850 + vPhys.throttleSmooth * 3400;
        } else if (gear === 'D') {
          let driveAccel = 0;
          if (vPhys.throttleSmooth > 0.02) {
            driveAccel = 6.2 * gripFactor * vPhys.throttleSmooth;
          } else if (vPhys.brakeSmooth < 0.05 && vPhys.userEngaged) {
            if (vPhys.speedMs < 1.25 && forwardGrade < 0.028) driveAccel = 0.85;
          }

          if (vPhys.brakeSmooth > 0.05) {
            const bDec = 11.4 * gripFactor * vPhys.brakeSmooth * dt;
            if (Math.abs(vPhys.speedMs) <= bDec) vPhys.speedMs = 0;
            else vPhys.speedMs -= Math.sign(vPhys.speedMs) * bDec;
          } else {
            const netAccel = driveAccel + gravitySlopeAccel + passiveDrag;
            vPhys.speedMs = THREE.MathUtils.clamp(vPhys.speedMs + netAccel * dt, -1.2, 25);
          }
          vPhys.rpm = Math.min(6200, 880 + Math.abs(vPhys.speedMs) * 190 + vPhys.throttleSmooth * 1350);
        } else if (gear === 'R') {
          let revAccel = 0;
          if (vPhys.throttleSmooth > 0.02) {
            revAccel = -3.8 * gripFactor * vPhys.throttleSmooth;
          } else if (vPhys.brakeSmooth < 0.05 && vPhys.userEngaged && vPhys.speedMs > -1.0) {
            revAccel = -0.65;
          }
          if (vPhys.brakeSmooth > 0.05) {
            const bDec = 11.0 * gripFactor * vPhys.brakeSmooth * dt;
            if (Math.abs(vPhys.speedMs) <= bDec) vPhys.speedMs = 0;
            else vPhys.speedMs -= Math.sign(vPhys.speedMs) * bDec;
          } else {
            const netAccel = revAccel + gravitySlopeAccel + passiveDrag;
            vPhys.speedMs = THREE.MathUtils.clamp(vPhys.speedMs + netAccel * dt, -6.5, 1.5);
          }
          vPhys.rpm = Math.min(5400, 880 + Math.abs(vPhys.speedMs) * 240 + vPhys.throttleSmooth * 1200);
        }
      } else {
        const mg = gear as ManualGear;
        if (t.stalled) {
          vPhys.speedMs += (gravitySlopeAccel + passiveDrag * 2) * dt;
          if (vPhys.brakeSmooth > 0.05) vPhys.speedMs *= Math.max(0, 1 - dt * 8);
          vPhys.rpm = 0;
        } else if (mg === 'N' || clutch > 0.5) {
          if (vPhys.brakeSmooth > 0.05) {
            const dec = 11.2 * gripFactor * vPhys.brakeSmooth * dt;
            if (Math.abs(vPhys.speedMs) <= dec) vPhys.speedMs = 0;
            else vPhys.speedMs -= Math.sign(vPhys.speedMs) * dec;
          } else {
            vPhys.speedMs = THREE.MathUtils.clamp(
              vPhys.speedMs + (gravitySlopeAccel + passiveDrag) * dt,
              -12,
              24
            );
          }
          vPhys.rpm = 850 + vPhys.throttleSmooth * 4200;
        } else {
          const capMs = (MANUAL_GEAR_MAX_KMH[mg] || 30) / 3.6;
          if (
            vPhys.prevClutch > 0.5 &&
            clutch < 0.5 &&
            Math.abs(vPhys.speedMs) < 0.6 &&
            vPhys.throttleSmooth < 0.1 &&
            mg !== '1'
          ) {
            store.updateTelemetry({ stalled: true });
          }
          if (vPhys.brakeSmooth > 0.05) {
            const dec = 11.2 * gripFactor * vPhys.brakeSmooth * dt;
            if (Math.abs(vPhys.speedMs) <= dec) vPhys.speedMs = 0;
            else vPhys.speedMs -= Math.sign(vPhys.speedMs) * dec;
          } else if (mg === 'R') {
            const a = -3.8 * gripFactor * vPhys.throttleSmooth + gravitySlopeAccel + passiveDrag;
            vPhys.speedMs = THREE.MathUtils.clamp(vPhys.speedMs + a * dt, -capMs, 1.5);
          } else {
            const gearNum = parseInt(mg, 10) || 1;
            const torque = (7.2 / Math.pow(gearNum, 0.45)) * gripFactor * vPhys.throttleSmooth;
            const engBrake =
              vPhys.throttleSmooth < 0.05 && vPhys.speedMs > 0.2 ? -(0.45 + 0.35 / gearNum) : 0;
            vPhys.speedMs = THREE.MathUtils.clamp(
              vPhys.speedMs + (torque + engBrake + gravitySlopeAccel + passiveDrag) * dt,
              -2.5,
              capMs
            );
          }
          const ratio = Math.abs(vPhys.speedMs) / Math.max(1, capMs);
          vPhys.rpm = Math.min(6800, 950 + ratio * 4600 + vPhys.throttleSmooth * 650);
        }
        vPhys.prevClutch = clutch;
      }

      const actualAccel = (vPhys.speedMs - prevSpeed) / Math.max(dt, 0.008);
      const targetSuspPitch = THREE.MathUtils.clamp(actualAccel * 0.0055, -0.045, 0.035);
      vPhys.suspensionPitch = THREE.MathUtils.lerp(
        vPhys.suspensionPitch,
        targetSuspPitch,
        1 - Math.exp(-8.5 * dt)
      );

      let angularVelY =
        Math.abs(vPhys.speedMs) > 0.05
          ? (vPhys.speedMs / WHEELBASE) * Math.tan(vPhys.steering)
          : 0;
      let vx = fx * vPhys.speedMs;
      let vz = fz * vPhys.speedMs;
      const nowMs = Date.now();

      // Solid vehicle collisions (cars can freely drive on sidewalks & off-road; guardrails only on elevated bridges + shoreline/city border!)
      if (store.activeMap.roads.length > 0) {
        const nextX = carPos.x + vx * dt;
        const nextZ = carPos.z + vz * dt;
        const onHighBridgeDeck = vPhys.bridgeLift > 2.2;

        if (onHighBridgeDeck) {
          // Keep solid concrete guardrails ONLY on elevated bridges so cars don't fall off into water
          const surf = spatial.findNearestDrivableSurface(nextX, nextZ, 0.78, vPhys.bridgeLift);
          if (!surf.insideRoad) {
            const outVel = -(vx * surf.inwardX + vz * surf.inwardZ);
            if (outVel > 0) {
              vx += surf.inwardX * outVel;
              vz += surf.inwardZ * outVel;
              vPhys.speedMs *= 0.86;
              angularVelY *= 0.65;
              if (outVel > 1.8) liveWorldRefs.impactShake = Math.max(liveWorldRefs.impactShake, 0.065);
            }
            if (surf.penetrationMeters > 0.05) {
              const push = Math.min(5.0, surf.penetrationMeters * 9.5);
              vx += surf.inwardX * push;
              vz += surf.inwardZ * push;
            }
          }
        } else {
          // Ground level: freely drivable on roads, sidewalks, beaches & off-road — only block water & outside City of Vancouver!
          const nextCarLatLng = metersToLatLng({ x: nextX, z: nextZ }, store.activeMap.origin);
          const carInWater = isPointInVancouverWater(nextCarLatLng.lat, nextCarLatLng.lng);
          const carInCity =
            store.activeMap.id !== 'vancouver-city-full' ||
            isInsideCityOfVancouver(nextCarLatLng.lat, nextCarLatLng.lng);
          if (carInWater || !carInCity) {
            vx = -vx * 0.25;
            vz = -vz * 0.25;
            vPhys.speedMs = -Math.sign(vPhys.speedMs || 1) * Math.min(1.2, Math.abs(vPhys.speedMs) * 0.2);
          }
        }

        const carRadius = 0.96;
        const carCenters: Array<[number, number]> = [
          [nextX + fx * 1.22, nextZ + fz * 1.22],
          [nextX - fx * 1.22, nextZ - fz * 1.22],
        ];
        let hitSolidLabel: string | null = null;

        // Buildings OBB guard
        const bldgBoxes = onHighBridgeDeck
          ? []
          : store.activeMap.id === 'vancouver-city-full'
            ? queryLoadedBuildingAABBs(nextX - 24, nextZ - 24, nextX + 24, nextZ + 24, store.activeMap.origin)
            : store.activeMap.buildings.map((b) => {
                let minX = Infinity,
                  maxX = -Infinity,
                  minZ = Infinity,
                  maxZ = -Infinity;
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

        for (let bi = 0; bi < bldgBoxes.length && !hitSolidLabel; bi++) {
          const box = bldgBoxes[bi];
          const cosT = Math.cos(box.rotY);
          const sinT = -Math.sin(box.rotY);
          for (let ci = 0; ci < 2; ci++) {
            const [cx, cz] = carCenters[ci];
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
              const nu = dist > 1e-4 ? du / dist : 1;
              const nv = dist > 1e-4 ? dv / dist : 0;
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
              vPhys.speedMs = -Math.sign(vPhys.speedMs || 1) * Math.min(1.5, Math.abs(vPhys.speedMs) * 0.22);
              hitSolidLabel = '建築物';
              break;
            }
          }
        }

        // AI Vehicles solid guard
        if (!hitSolidLabel && !onHighBridgeDeck) {
          const aiList = liveWorldRefs.aiCars;
          const minSep = 1.88;
          const minSepSq = minSep * minSep;
          for (let aiIdx = 0; aiIdx < aiList.length && !hitSolidLabel; aiIdx++) {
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
                  vPhys.speedMs = -Math.sign(vPhys.speedMs || 1) * Math.min(1.6, Math.abs(vPhys.speedMs) * 0.25);
                  hitSolidLabel = '路上車輛';
                  break;
                }
              }
            }
          }
        }

        // Cyclists solid guard
        if (!hitSolidLabel && !onHighBridgeDeck) {
          const cycList = liveWorldRefs.cyclists;
          const minBikeSep = 1.48;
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
                  vPhys.speedMs = -Math.sign(vPhys.speedMs || 1) * Math.min(1.4, Math.abs(vPhys.speedMs) * 0.2);
                  hitSolidLabel = '單車騎士';
                  break;
                }
              }
            }
          }
        }

        if (hitSolidLabel && nowMs - vPhys.lastSolidHitAt > 900) {
          vPhys.lastSolidHitAt = nowMs;
          store.registerCollision(hitSolidLabel);
        }
      }

      rb.setLinvel({ x: vx, y: carVy, z: vz }, true);
      rb.setAngvel({ x: 0, y: angularVelY, z: 0 }, true);
    } else {
      // Parked vehicle stays anchored cleanly while player walks anywhere on Vancouver's ground!
      vPhys.speedMs = 0;
      vPhys.throttleSmooth = 0;
      vPhys.brakeSmooth = 0;
      vPhys.suspensionPitch = THREE.MathUtils.lerp(vPhys.suspensionPitch, 0, 1 - Math.exp(-8 * dt));
      rb.setLinvel({ x: 0, y: carVy, z: 0 }, true);
      rb.setAngvel({ x: 0, y: 0, z: 0 }, true);

      // Track live SkyTrain board/exit state transitions for smooth walk-in/walk-out grace timers
      if (fPhys.prevRidingTrainId && !store.ridingTrainId) {
        fPhys.trainExitedAt = performance.now();
        fPhys.lastRidingStatusSig = '';
      } else if (!fPhys.prevRidingTrainId && store.ridingTrainId) {
        fPhys.ridingBoardedAt = performance.now();
      }
      fPhys.prevRidingTrainId = store.ridingTrainId;

      // ─── GTA ON-FOOT FREE EXPLORATION & LIVE SKYTRAIN RIDING ───
      const camTurnKeys = (keys['KeyQ'] ? 1 : 0) - (keys['KeyE'] ? 1 : 0);
      if (camTurnKeys !== 0) {
        mouseLookRef.current.lastManualLookAt = performance.now();
        mouseLookRef.current.footOrbitYaw += camTurnKeys * 2.0 * dt;
      }

      const modalBlocksMove =
        store.showWorldMapModal ||
        store.showSettingsModal ||
        store.showBackpackModal ||
        Boolean(store.activeTicketStationId) ||
        Boolean(store.activeSkyTrainStationId);
      const kbFwd = modalBlocksMove
        ? 0
        : (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
      const kbRight = modalBlocksMove
        ? 0
        : (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) - (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
      const moveFwd = THREE.MathUtils.clamp(kbFwd + (modalBlocksMove ? 0 : liveTouchInput.moveY), -1, 1);
      const moveRight = THREE.MathUtils.clamp(kbRight + (modalBlocksMove ? 0 : liveTouchInput.moveX), -1, 1);

      const ridingTrain = store.ridingTrainId
        ? liveWorldRefs.skytrainTrains.find((tr) => tr.id === store.ridingTrainId) || null
        : null;

      if (ridingTrain) {
        const hasWalkIntent = Math.hypot(moveFwd, moveRight) > 0.25;
        const doorsOpenNow = Boolean(ridingTrain.stoppedStationId && ridingTrain.doorOpenRatio >= 0.45);
        if (doorsOpenNow && hasWalkIntent && performance.now() - fPhys.ridingBoardedAt > 1100) {
          // Walk straight out onto the station platform when the doors slide open!
          store.exitLiveSkyTrain();
        } else {
          fPhys.x = ridingTrain.x + Math.sin(ridingTrain.rotY) * fPhys.ridingCarZ;
          fPhys.z = ridingTrain.z + Math.cos(ridingTrain.rotY) * fPhys.ridingCarZ;
          fPhys.y = ridingTrain.y - 1.13;
          fPhys.rotY = ridingTrain.rotY;
          fPhys.vy = 0;
          fPhys.grounded = true;
          fPhys.moveSpeed = 0;
          fPhys.isSprinting = false;
          fPhys.bridgeLift = SKYTRAIN_PLATFORM_HEIGHT;
          if (
            !mouseLookRef.current.dragging &&
            camTurnKeys === 0 &&
            performance.now() - mouseLookRef.current.lastManualLookAt > 900
          ) {
            mouseLookRef.current.footOrbitYaw = lerpAngle(
              mouseLookRef.current.footOrbitYaw,
              ridingTrain.rotY,
              1 - Math.exp(-3.2 * dt)
            );
          }
          if (fPhys.stamina < 100) {
            fPhys.stamina = Math.min(100, fPhys.stamina + STAMINA_REGEN_IDLE_PER_SEC * dt);
            if (fPhys.stamina >= STAMINA_RECOVER_THRESHOLD) fPhys.staminaExhausted = false;
          }
          liveWorldRefs.avatarPos.x = fPhys.x;
          liveWorldRefs.avatarPos.y = fPhys.y;
          liveWorldRefs.avatarPos.z = fPhys.z;
          liveWorldRefs.avatarRotY = fPhys.rotY;
          liveWorldRefs.avatarWalkCycle = fPhys.walkCycle;
          liveWorldRefs.avatarMoveSpeed = 0;
          liveWorldRefs.avatarGrounded = true;
        }
      } else {
        // Freeze movement basis while holding S so camera smoothly swings behind the character without spinning!
        if (moveFwd < -0.15) {
          if (mouseLookRef.current.reverseBasisYaw === null) {
            mouseLookRef.current.reverseBasisYaw = mouseLookRef.current.footOrbitYaw;
          }
        } else {
          mouseLookRef.current.reverseBasisYaw = null;
        }

        const moveBasisYaw = mouseLookRef.current.reverseBasisYaw ?? mouseLookRef.current.footOrbitYaw;

        const jumpDown = Boolean(keys['Space']) || liveTouchInput.jumpQueued;
        if (liveTouchInput.jumpQueued) liveTouchInput.jumpQueued = false;

        const camFwdX = -Math.sin(moveBasisYaw);
        const camFwdZ = -Math.cos(moveBasisYaw);
        const camRightX = Math.cos(moveBasisYaw);
        const camRightZ = -Math.sin(moveBasisYaw);

        let wishX = camFwdX * moveFwd + camRightX * moveRight;
        let wishZ = camFwdZ * moveFwd + camRightZ * moveRight;
        const rawWishMag = Math.hypot(wishX, wishZ);
        const inputMagnitude = Math.min(1, rawWishMag);
        const isMovingIntent = inputMagnitude > 0.06;

        // Shift (Desktop) or Touch Sprint hold button -> Sprint WITH Stamina consumption & recovery!
        const sprintRequested =
          Boolean(keys['ShiftLeft'] || keys['ShiftRight']) || liveTouchInput.sprint;
        const canSprint = !fPhys.staminaExhausted && fPhys.stamina > 0.5;
        const activeSprint = isMovingIntent && sprintRequested && canSprint;

        if (activeSprint) {
          fPhys.stamina = Math.max(0, fPhys.stamina - STAMINA_DRAIN_PER_SEC * dt);
          if (fPhys.stamina <= 0.1) {
            fPhys.stamina = 0;
            fPhys.staminaExhausted = true;
          }
        } else {
          const regenRate = isMovingIntent ? STAMINA_REGEN_WALK_PER_SEC : STAMINA_REGEN_IDLE_PER_SEC;
          fPhys.stamina = Math.min(100, fPhys.stamina + regenRate * dt);
          if (fPhys.staminaExhausted && fPhys.stamina >= STAMINA_RECOVER_THRESHOLD) {
            fPhys.staminaExhausted = false;
          }
        }

        const targetSpeed = isMovingIntent
          ? (activeSprint ? SPRINT_SPEED_MS : WALK_SPEED_MS) * Math.max(0.35, inputMagnitude)
          : 0;

        if (isMovingIntent) {
          wishX /= rawWishMag;
          wishZ /= rawWishMag;
          const desiredRotY = Math.atan2(-wishX, -wishZ);
          fPhys.rotY = lerpAngle(fPhys.rotY, desiredRotY, 1 - Math.exp(-14 * dt));

          // Automatically turn camera smoothly toward the character's forward facing direction while walking!
          if (
            store.onFootCameraMode === 'third_person' &&
            !mouseLookRef.current.dragging &&
            camTurnKeys === 0 &&
            performance.now() - mouseLookRef.current.lastManualLookAt > 120
          ) {
            const isPureSideways = Math.abs(moveRight) > 0.15 && Math.abs(moveFwd) < 0.25;
            const alignRate = moveFwd < -0.15 ? 4.4 : isPureSideways ? 2.6 : 4.8;
            mouseLookRef.current.footOrbitYaw = lerpAngle(
              mouseLookRef.current.footOrbitYaw,
              fPhys.rotY,
              1 - Math.exp(-alignRate * dt)
            );
            mouseLookRef.current.footOrbitPitch = THREE.MathUtils.lerp(
              mouseLookRef.current.footOrbitPitch,
              0.17,
              1 - Math.exp(-0.9 * dt)
            );
          }
        } else if (store.onFootCameraMode === 'first_person') {
          fPhys.rotY = mouseLookRef.current.footOrbitYaw;
        }

        fPhys.moveSpeed = THREE.MathUtils.lerp(fPhys.moveSpeed, targetSpeed, 1 - Math.exp(-16 * dt));
        fPhys.isSprinting = activeSprint && fPhys.moveSpeed > WALK_SPEED_MS + 0.6;

        let nextX = fPhys.x + (isMovingIntent ? wishX : 0) * fPhys.moveSpeed * dt;
        let nextZ = fPhys.z + (isMovingIntent ? wishZ : 0) * fPhys.moveSpeed * dt;

        // Elevation & bridge deck tracking on foot
        const footBridge =
          store.activeMap.roads.length > 0
            ? queryBridgeDeckSurface(nextX, nextZ, fPhys.bridgeLift, store.activeMap)
            : { onBridge: false, road: null, lift: 0, slopeX: 0, slopeZ: 0, distToCenter: Infinity, halfW: 0 };

        if (footBridge.onBridge) {
          fPhys.bridgeLift = THREE.MathUtils.lerp(fPhys.bridgeLift, footBridge.lift, 1 - Math.exp(-18 * dt));
        } else if (fPhys.bridgeLift > 0.02) {
          fPhys.bridgeLift = THREE.MathUtils.lerp(fPhys.bridgeLift, 0, 1 - Math.exp(-14 * dt));
        } else {
          fPhys.bridgeLift = 0;
        }

        // Elevation-aware SkyTrain walkable concourse, ramps, fare gates, stairs, elevated island platform & walkable tracks!
        const curFootTerrainH = getTerrainHeight(fPhys.x, fPhys.z, slopeMult);
        const currentRelY = fPhys.y - curFootTerrainH;
        const skySurf = querySkyTrainWalkSurface(
          nextX,
          nextZ,
          fPhys.y,
          slopeMult,
          store.activeMap.origin,
          store.unlockedGateStationId
        );
        if (skySurf.blockedByClosedGate && skySurf.station) {
          const prevLocal = worldToStationLocal(fPhys.x, fPhys.z, skySurf.station);
          // Block ONLY when entering inward from concourse; exiting down stairs out of station is always allowed!
          if (prevLocal.lz >= 37.2) {
            nextX = fPhys.x;
            nextZ = fPhys.z;
          }
        }

        // Soft shoreline & City of Vancouver boundary guard (bridges & SkyTrain platforms/tracks span cleanly!)
        const nextLatLng = metersToLatLng({ x: nextX, z: nextZ }, store.activeMap.origin);
        const inWater =
          fPhys.bridgeLift < 1.8 && !skySurf.onSurface && isPointInVancouverWater(nextLatLng.lat, nextLatLng.lng);
        const inCity =
          store.activeMap.id !== 'vancouver-city-full' ||
          isInsideCityOfVancouver(nextLatLng.lat, nextLatLng.lng);

        if (inWater || !inCity) {
          nextX = fPhys.x;
          nextZ = fPhys.z;
          fPhys.nearShoreline = inWater;
        } else {
          fPhys.nearShoreline = false;
        }

        // Solid OBB collisions against Vancouver buildings (cleared around landmarks!) & parked car (same height only!)
        if (!skySurf.onSurface) {
          const bldgSafe = resolveFootBuildingCollisions(
            nextX,
            nextZ,
            0.38,
            store.activeMap,
            fPhys.bridgeLift > 2.6 || currentRelY > 3.2
          );
          nextX = bldgSafe.x;
          nextZ = bldgSafe.z;
        }

        if (Math.abs(fPhys.y - carPos.y) < 2.4) {
          const carSafe = resolveFootCarCollision(
            nextX,
            nextZ,
            0.38,
            carPos.x,
            carPos.z,
            vPhys.rotY
          );
          nextX = carSafe.x;
          nextZ = carSafe.z;
        }

        // Live SkyTrain physical walk-in boarding, closed-door barrier & fatal moving-train track collision!
        if (!store.deathRespawn.active && liveWorldRefs.skytrainTrains.length > 0) {
          const trains = liveWorldRefs.skytrainTrains;
          for (let ti = 0; ti < trains.length; ti++) {
            const tr = trains[ti];
            if (Math.abs(tr.x - nextX) > 22 || Math.abs(tr.z - nextZ) > 22) continue;
            // Only interact vertically when player is up at elevated platform/track height (never hits ground pedestrians below!)
            if (Math.abs(fPhys.y - (tr.y - 1.13)) >= 2.35) continue;

            const cosT = Math.cos(tr.rotY);
            const sinT = -Math.sin(tr.rotY);
            const rdx = nextX - tr.x;
            const rdz = nextZ - tr.z;
            const u = rdx * cosT + rdz * sinT;
            const v = -rdx * sinT + rdz * cosT;

            if (tr.speedMs > 1.8) {
              // Struck by a moving SkyTrain on the tracks -> instant fatal impact & hospital respawn!
              if (Math.abs(u) < 1.56 && Math.abs(v) < 18.0) {
                liveWorldRefs.impactShake = 0.48;
                playCollisionThud(1.5, st.soundEnabled);
                store.damagePlayer(999, '遭行駛中的天車列車撞擊');
                break;
              }
            } else if (tr.stoppedStationId && tr.doorOpenRatio >= 0.45) {
              // Train is stopped at platform with sliding doors wide open -> walk straight in through any of the 3 doorways!
              if (Math.abs(u) < 1.55 && Math.abs(v) < 17.7) {
                const inDoorway =
                  Math.abs(v + 12) < 1.65 || Math.abs(v) < 1.65 || Math.abs(v - 12) < 1.65;
                if (inDoorway && performance.now() - fPhys.trainExitedAt > 1200) {
                  fPhys.ridingCarZ = v < -6 ? -12 : v > 6 ? 12 : 0;
                  fPhys.ridingBoardedAt = performance.now();
                  store.boardLiveSkyTrain(tr.id);
                  break;
                } else {
                  // Solid cabin wall between doors -> gently glide along exterior toward doorway
                  const pushU = (u >= 0 ? 1 : -1) * 1.58;
                  nextX = tr.x + pushU * cosT - v * sinT;
                  nextZ = tr.z + pushU * sinT + v * cosT;
                }
              }
            } else if (Math.abs(u) < 1.58 && Math.abs(v) < 17.9) {
              // Train stopped/braking with doors closed -> wait outside solid closed doors!
              const pushU = (u >= 0 ? 1 : -1) * 1.6;
              nextX = tr.x + pushU * cosT - v * sinT;
              nextZ = tr.z + pushU * sinT + v * cosT;
            }
          }
        }

        // Exact surface-aware ground height (SkyTrain Ramp/Concourse/Stairs/Platform/Tracks -> Hospital Apron -> Bridges -> Roads/Sidewalks -> Beaches -> Terrain!)
        const footSlope = getTerrainSlope(nextX, nextZ, slopeMult);
        let groundY: number;
        if (skySurf.onSurface) {
          groundY = skySurf.surfaceWorldY;
        } else {
          const onRoadOrSw =
            fPhys.bridgeLift < 0.1 && spatial.isPointOnAnyRoad(nextX, nextZ, 2.2);
          const surfLatLng = metersToLatLng({ x: nextX, z: nextZ }, store.activeMap.origin);
          const surfaceOffset =
            fPhys.bridgeLift > 0.1
              ? fPhys.bridgeLift + 0.1
              : onRoadOrSw
                ? 0.13
                : isPointInParkOrBeach(surfLatLng.lat, surfLatLng.lng)
                  ? -0.32
                  : -0.45;
          groundY = footSlope.height + surfaceOffset;
          if (fPhys.bridgeLift < 0.1) {
            const hospY = queryHospitalApronSurfaceY(nextX, nextZ, groundY);
            if (hospY !== null) groundY = Math.max(groundY, hospY);
          }
        }

        if (jumpDown && !fPhys.jumpWasDown && fPhys.grounded) {
          fPhys.vy = JUMP_IMPULSE_MS;
          fPhys.grounded = false;
        }
        fPhys.jumpWasDown = jumpDown;

        if (!fPhys.grounded || fPhys.y > groundY + 0.08) {
          fPhys.vy -= FOOT_GRAVITY * dt;
          fPhys.y += fPhys.vy * dt;
          if (fPhys.y <= groundY) {
            fPhys.y = groundY;
            fPhys.vy = 0;
            fPhys.grounded = true;
          }
        } else {
          fPhys.y = THREE.MathUtils.lerp(fPhys.y, groundY, 1 - Math.exp(-18 * dt));
          fPhys.vy = 0;
          fPhys.grounded = true;
        }

        fPhys.x = nextX;
        fPhys.z = nextZ;
        const forwardGrade = -Math.sin(fPhys.rotY) * footSlope.dhdx - Math.cos(fPhys.rotY) * footSlope.dhdz;
        fPhys.lastSlopePercent = Math.round(forwardGrade * 1000) / 10;
        fPhys.lastElevation = Math.round((footSlope.seaLevelMeters + fPhys.bridgeLift) * 10) / 10;

        // Stride animation & subtle footstep audio
        if (fPhys.grounded && fPhys.moveSpeed > 0.25) {
          const prevPhase = Math.floor(fPhys.walkCycle / Math.PI);
          fPhys.walkCycle += dt * (fPhys.isSprinting ? 12.2 : 7.8);
          const nextPhase = Math.floor(fPhys.walkCycle / Math.PI);
          if (nextPhase !== prevPhase && nextPhase !== fPhys.lastFootstepPhase) {
            fPhys.lastFootstepPhase = nextPhase;
            playFootstepSound(fPhys.isSprinting, st.soundEnabled);
          }
        }

        liveWorldRefs.avatarPos.x = fPhys.x;
        liveWorldRefs.avatarPos.y = fPhys.y;
        liveWorldRefs.avatarPos.z = fPhys.z;
        liveWorldRefs.avatarRotY = fPhys.rotY;
        liveWorldRefs.avatarWalkCycle = fPhys.walkCycle;
        liveWorldRefs.avatarMoveSpeed = fPhys.moveSpeed;
        liveWorldRefs.avatarGrounded = fPhys.grounded;
      }
    }

    // Visual vehicle tilt, wheels, steering wheel, blinkers, headlights, and parked-car beacon!
    if (visualTiltRef.current) {
      visualTiltRef.current.rotation.set(vPhys.pitch + vPhys.suspensionPitch, 0, vPhys.roll);
    }
    if (steeringWheelRef.current) steeringWheelRef.current.rotation.z = vPhys.steering * 7.2;
    if (wheelFLRef.current) wheelFLRef.current.rotation.y = vPhys.steering;
    if (wheelFRRef.current) wheelFRRef.current.rotation.y = vPhys.steering;

    const t = store.telemetry;
    vPhys.blinkTimer += dt;
    const blinkOn = Math.floor(vPhys.blinkTimer * 2.8) % 2 === 0;
    if (store.controlMode === 'driving' && t.turnSignal !== 'off' && blinkOn !== vPhys.lastBlinkState) {
      vPhys.lastBlinkState = blinkOn;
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
    const brakeGlow =
      store.controlMode === 'on_foot'
        ? 0.35
        : vPhys.brakeSmooth > 0.1 || t.handbrake
          ? 3.4
          : 0.75;
    if (brakeLightLRef.current) brakeLightLRef.current.emissiveIntensity = brakeGlow;
    if (brakeLightRRef.current) brakeLightRRef.current.emissiveIntensity = brakeGlow;

    if (headLightBeamRef.current) {
      headLightBeamRef.current.intensity =
        store.controlMode === 'driving' ? liveWorldRefs.headlightIntensity * 14 : 0;
    }

    if (carBeaconRef.current) {
      const showBeacon = store.controlMode === 'on_foot';
      carBeaconRef.current.visible = showBeacon;
      if (showBeacon) {
        carBeaconRef.current.position.y = 2.05 + Math.sin(vPhys.blinkTimer * 3.5) * 0.16;
        carBeaconRef.current.rotation.y += dt * 2.2;
      }
    }
  }, -1);

  // PHASE 2 (priority 1): Post-physics Camera Sync, Live Mirrors, Telemetry + Stamina + F-Interaction Sync & Render!
  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const rb = rbRef.current;
    const store = useGameStore.getState();
    const keys = keysRef.current;
    const vPhys = vehPhysRef.current;
    const fPhys = footPhysRef.current;
    const look = mouseLookRef.current;

    if (rb) {
      const carPos = rb.translation();
      const q = rb.rotation();
      tmpQuat.set(q.x, q.y, q.z, q.w);
      tmpEuler.setFromQuaternion(tmpQuat, 'YXZ');
      vPhys.rotY = tmpEuler.y;

      liveWorldRefs.vehiclePos.x = carPos.x;
      liveWorldRefs.vehiclePos.y = carPos.y;
      liveWorldRefs.vehiclePos.z = carPos.z;
      liveWorldRefs.vehicleRotY = vPhys.rotY;

      const camSig = `${store.controlMode}_${store.drivingCameraMode}_${store.onFootCameraMode}`;
      if (vPhys.lastCamSig !== camSig) {
        vPhys.lastCamSig = camSig;
        vPhys.snapCameraNextFrame = true;
      }

      liveWorldRefs.impactShake = Math.max(0, liveWorldRefs.impactShake - dt * 1.4);
      const shakeX = liveWorldRefs.impactShake > 0 ? (Math.random() - 0.5) * liveWorldRefs.impactShake : 0;
      const shakeY = liveWorldRefs.impactShake > 0 ? (Math.random() - 0.5) * liveWorldRefs.impactShake : 0;

      if (store.controlMode === 'driving') {
        liveWorldRefs.playerPos.x = carPos.x;
        liveWorldRefs.playerPos.y = carPos.y;
        liveWorldRefs.playerPos.z = carPos.z;
        liveWorldRefs.playerRotY = vPhys.rotY;
        liveWorldRefs.playerSpeedMs = vPhys.speedMs;
        liveWorldRefs.playerSteering = vPhys.steering;
        liveWorldRefs.playerBridgeLift = vPhys.bridgeLift;

        let desiredYaw = look.driveTargetYaw;
        let desiredPitch = look.driveTargetPitch;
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
        look.driveCurrentYaw = THREE.MathUtils.lerp(look.driveCurrentYaw, desiredYaw, headAlpha);
        look.driveCurrentPitch = THREE.MathUtils.lerp(look.driveCurrentPitch, desiredPitch, headAlpha);
        liveWorldRefs.headYaw = look.driveCurrentYaw;
        liveWorldRefs.headPitch = look.driveCurrentPitch;
        liveWorldRefs.cameraYaw = vPhys.rotY + look.driveCurrentYaw;

        const seat = store.seat;
        const cosR = Math.cos(vPhys.rotY);
        const sinR = Math.sin(vPhys.rotY);
        const localToWorld = (lx: number, ly: number, lz: number, out: THREE.Vector3) => {
          out.set(
            carPos.x + lx * cosR + lz * sinR,
            carPos.y + ly,
            carPos.z - lx * sinR + lz * cosR
          );
          return out;
        };

        if (store.drivingCameraMode === 'cockpit') {
          localToWorld(-0.37, 0.72 + seat.height, 0.14 - seat.foreAft, tmpCamPos);
          camera.position.set(tmpCamPos.x + shakeX, tmpCamPos.y + shakeY, tmpCamPos.z);
          const slopePitchEffect =
            (vPhys.pitch + vPhys.suspensionPitch) * Math.cos(look.driveCurrentYaw);
          tmpEuler.set(
            look.driveCurrentPitch - 0.06 + slopePitchEffect,
            vPhys.rotY + look.driveCurrentYaw,
            vPhys.roll * Math.cos(look.driveCurrentYaw),
            'YXZ'
          );
          camera.quaternion.setFromEuler(tmpEuler);
          vPhys.snapCameraNextFrame = false;
        } else if (store.drivingCameraMode === 'chase') {
          const orbitYaw = vPhys.rotY + look.driveCurrentYaw;
          const dist = 7.4;
          const height = 2.95 - look.driveCurrentPitch * 2.0 - vPhys.pitch * 3.5;
          tmpCamPos.set(
            carPos.x + Math.sin(orbitYaw) * dist,
            carPos.y + Math.max(1.1, height),
            carPos.z + Math.cos(orbitYaw) * dist
          );
          tmpLookAt.set(carPos.x, carPos.y + 0.9 + vPhys.pitch * 2.0, carPos.z);
          if (vPhys.snapCameraNextFrame) {
            camSmoothPos.copy(tmpCamPos);
            camSmoothLook.copy(tmpLookAt);
            vPhys.snapCameraNextFrame = false;
          } else {
            const camAlpha = 1 - Math.exp(-16 * dt);
            camSmoothPos.lerp(tmpCamPos, camAlpha);
            camSmoothLook.lerp(tmpLookAt, camAlpha);
          }
          camera.position.set(camSmoothPos.x + shakeX, camSmoothPos.y + shakeY, camSmoothPos.z);
          camera.lookAt(camSmoothLook);
        } else {
          tmpCamPos.set(carPos.x, carPos.y + 26, carPos.z + 2.5);
          tmpLookAt.set(carPos.x, carPos.y, carPos.z);
          if (vPhys.snapCameraNextFrame) {
            camSmoothPos.copy(tmpCamPos);
            camSmoothLook.copy(tmpLookAt);
            vPhys.snapCameraNextFrame = false;
          } else {
            const camAlpha = 1 - Math.exp(-14 * dt);
            camSmoothPos.lerp(tmpCamPos, camAlpha);
            camSmoothLook.lerp(tmpLookAt, camAlpha);
          }
          camera.position.copy(camSmoothPos);
          camera.lookAt(camSmoothLook);
        }

        // Optional live mirrors while driving
        const mirrors = store.mirrors;
        vPhys.frameCounter++;
        if (mirrors.enabled && store.drivingCameraMode !== 'topdown' && vPhys.frameCounter % 2 === 0) {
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
              degToRad(userPitchDeg - 3) - vPhys.pitch * 0.85,
              vPhys.rotY + Math.PI + baseYawOffset + degToRad(userYawDeg),
              0,
              'YXZ'
            );
            mCam.quaternion.setFromEuler(tmpEuler);
            mCam.updateMatrixWorld();
          };

          const idx = vPhys.mirrorIdx % 3;
          vPhys.mirrorIdx++;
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
      } else {
        // ─── ON-FOOT GTA CAMERA ───
        liveWorldRefs.playerPos.x = fPhys.x;
        liveWorldRefs.playerPos.y = fPhys.y;
        liveWorldRefs.playerPos.z = fPhys.z;
        liveWorldRefs.playerRotY = fPhys.rotY;
        liveWorldRefs.cameraYaw = look.footOrbitYaw;
        liveWorldRefs.playerSpeedMs = fPhys.moveSpeed;
        liveWorldRefs.playerBridgeLift = fPhys.bridgeLift;

        const orbitYaw = look.footOrbitYaw;
        const orbitPitch = look.footOrbitPitch;

        if (store.onFootCameraMode === 'first_person') {
          const headBob =
            !store.ridingTrainId && fPhys.grounded && fPhys.moveSpeed > 0.25
              ? Math.sin(fPhys.walkCycle * 2) * (fPhys.isSprinting ? 0.048 : 0.025)
              : 0;
          camera.position.set(fPhys.x, fPhys.y + (store.ridingTrainId ? 1.56 : 1.62) + headBob, fPhys.z);
          tmpEuler.set(-orbitPitch * 0.9, orbitYaw, 0, 'YXZ');
          camera.quaternion.setFromEuler(tmpEuler);
          vPhys.snapCameraNextFrame = false;
        } else if (store.ridingTrainId) {
          // Scenic GTA elevated SkyTrain follow camera showing the full 3-car train & lit passenger cabin!
          const dist = 14.4;
          const horizDist = Math.cos(orbitPitch) * dist;
          const vertOff = Math.sin(orbitPitch) * 9.5 + 4.8;
          tmpCamPos.set(
            fPhys.x + Math.sin(orbitYaw) * horizDist,
            fPhys.y + Math.max(2.6, vertOff),
            fPhys.z + Math.cos(orbitYaw) * horizDist
          );
          tmpLookAt.set(fPhys.x, fPhys.y + 1.55, fPhys.z);
          if (vPhys.snapCameraNextFrame) {
            camSmoothPos.copy(tmpCamPos);
            camSmoothLook.copy(tmpLookAt);
            vPhys.snapCameraNextFrame = false;
          } else {
            const camAlpha = 1 - Math.exp(-12 * dt);
            camSmoothPos.lerp(tmpCamPos, camAlpha);
            camSmoothLook.lerp(tmpLookAt, camAlpha);
          }
          camera.position.copy(camSmoothPos);
          camera.lookAt(camSmoothLook);
        } else {
          const dist = 4.35;
          const horizDist = Math.cos(orbitPitch) * dist;
          const vertOff = Math.sin(orbitPitch) * dist + 1.65;
          const shoulderRightX = Math.cos(orbitYaw) * 0.42;
          const shoulderRightZ = -Math.sin(orbitYaw) * 0.42;

          const desiredCamX = fPhys.x + Math.sin(orbitYaw) * horizDist + shoulderRightX;
          const desiredCamZ = fPhys.z + Math.cos(orbitYaw) * horizDist + shoulderRightZ;
          const slopeMult = store.settings.enableHills ? store.settings.slopeIntensity : 0;
          const camGround = getTerrainSlope(desiredCamX, desiredCamZ, slopeMult).height + fPhys.bridgeLift - 0.35;
          const desiredCamY = Math.max(camGround + 0.65, fPhys.y + vertOff);

          tmpCamPos.set(desiredCamX, desiredCamY, desiredCamZ);
          tmpLookAt.set(fPhys.x + shoulderRightX * 0.45, fPhys.y + 1.38, fPhys.z + shoulderRightZ * 0.45);

          if (vPhys.snapCameraNextFrame) {
            camSmoothPos.copy(tmpCamPos);
            camSmoothLook.copy(tmpLookAt);
            vPhys.snapCameraNextFrame = false;
          } else {
            const camAlpha = 1 - Math.exp(-16 * dt);
            camSmoothPos.lerp(tmpCamPos, camAlpha);
            camSmoothLook.lerp(tmpLookAt, camAlpha);
          }
          camera.position.copy(camSmoothPos);
          camera.lookAt(camSmoothLook);
        }
      }

      if (store.activeRoute) {
        vPhys.routeTimer += dt;
        if (vPhys.routeTimer >= 0.9) {
          vPhys.routeTimer = 0;
          store.refreshRouteFromCurrentPos();
        }
      }

      // Unified 10 Hz HUD Telemetry + Stamina + F-Interaction Prompt Sync
      vPhys.syncTimer += dt;
      if (vPhys.syncTimer >= 0.1) {
        vPhys.syncTimer = 0;
        const activeX = liveWorldRefs.playerPos.x;
        const activeY = liveWorldRefs.playerPos.y;
        const activeZ = liveWorldRefs.playerPos.z;
        const activeRotY = liveWorldRefs.playerRotY;
        const clutch = keys['ControlLeft'] || keys['ControlRight'] ? 1 : 0;

        const sem = queryRoadSemantics(
          activeX,
          activeZ,
          activeRotY,
          store.activeMap,
          liveWorldRefs.playerBridgeLift
        );
        const gps = metersToLatLng({ x: activeX, z: activeZ }, store.activeMap.origin);
        const parkName = findVancouverParkAtLatLng(gps.lat, gps.lng);
        const zoningHere = queryZoningAt(activeX, activeZ, store.activeMap.origin);
        const distToVehicle =
          store.controlMode === 'driving'
            ? 0
            : Math.round(Math.hypot(activeX - carPos.x, activeZ - carPos.z) * 10) / 10;
        const canEnter = distToVehicle <= 5.2;

        // Sync stamina bar smoothly
        store.setStamina(fPhys.stamina, fPhys.staminaExhausted);

        // Sync live SkyTrain ride HUD status cleanly when aboard a live 3D train
        if (store.ridingTrainId) {
          const tr = liveWorldRefs.skytrainTrains.find((item) => item.id === store.ridingTrainId);
          if (tr) {
            const doorsOpen = Boolean(tr.stoppedStationId && tr.doorOpenRatio >= 0.45);
            const dwellSec = Math.ceil(tr.dwellRemainingSec);
            const sig = `${tr.id}_${tr.nextStationId}_${tr.stoppedStationId || ''}_${doorsOpen}_${dwellSec}`;
            if (sig !== fPhys.lastRidingStatusSig) {
              fPhys.lastRidingStatusSig = sig;
              store.updateRidingTrainStatus({
                trainId: tr.id,
                lineNameZh: tr.lineNameZh,
                lineColor: tr.lineColor,
                terminusNameEn: tr.terminusNameEn,
                nextStationNameZh: tr.nextStationNameZh,
                stoppedStationNameZh: tr.stoppedStationId ? tr.stoppedStationNameZh : null,
                doorsOpen,
                dwellRemainingSec: dwellSec,
              });
            }
          }
        }

        // Compute current contextual F-key interaction target (Live Train / SkyTrain CVM / Fare Gate / Carjacking / Own Car!)
        let nextInteract: ActiveInteractionPrompt | null = null;
        if (store.controlMode === 'driving') {
          nextInteract = {
            id: 'vehicle_exit',
            kind: 'vehicle_exit',
            keyHint: 'F',
            labelZh: '下車探索',
          };
        } else if (store.ridingTrainId) {
          const tr = liveWorldRefs.skytrainTrains.find((item) => item.id === store.ridingTrainId);
          if (tr && tr.stoppedStationId && tr.doorOpenRatio >= 0.35) {
            nextInteract = {
              id: `exit_live_${tr.stoppedStationId}`,
              kind: 'skytrain_exit_live',
              keyHint: 'F',
              labelZh: `下車（${tr.stoppedStationNameZh}）`,
            };
          }
        } else {
          const slopeMultNow = store.settings.enableHills ? store.settings.slopeIntensity : 0;
          const sky = querySkyTrainWalkSurface(
            activeX,
            activeZ,
            activeY,
            slopeMultNow,
            store.activeMap.origin,
            store.unlockedGateStationId
          );

          if (sky.nearTicketMachine && sky.station) {
            nextInteract = {
              id: `cvm_${sky.station.id}`,
              kind: 'skytrain_ticket_machine',
              keyHint: 'F',
              labelZh: 'Compass 售票機（查餘額／增值）',
              targetId: sky.station.id,
            };
          } else if (sky.nearFareGate && sky.station && store.unlockedGateStationId !== sky.station.id) {
            nextInteract = {
              id: `gate_${sky.station.id}`,
              kind: 'skytrain_fare_gate',
              keyHint: 'F',
              labelZh: '拍 Compass Card 進閘（$3.20）',
              detailZh: sky.station.nameZh,
              targetId: sky.station.id,
            };
          } else if (sky.onBoardingZone && sky.station) {
            const stoppedOpenTrain = liveWorldRefs.skytrainTrains.find(
              (tr) =>
                tr.stoppedStationId === sky.station!.id &&
                tr.doorOpenRatio >= 0.35 &&
                Math.hypot(tr.x - activeX, tr.z - activeZ) < 26
            );
            if (stoppedOpenTrain) {
              nextInteract = {
                id: `board_live_${stoppedOpenTrain.id}`,
                kind: 'skytrain_board_live',
                keyHint: 'F',
                labelZh: `登上列車（往 ${stoppedOpenTrain.terminusNameEn} · 開門中）`,
                targetId: stoppedOpenTrain.id,
              };
            } else {
              nextInteract = {
                id: `board_${sky.station.id}`,
                kind: 'skytrain_board',
                keyHint: 'F',
                labelZh: `查看班次／快速乘車（${sky.station.nameZh}）`,
                targetId: sky.station.id,
              };
            }
          } else {
            // Check nearby hijackable vehicles (BC Ambulances at hospital parking lots + street-parked cars!)
            let bestSteal = null as (typeof liveWorldRefs.stealableVehicles)[0] | null;
            let bestStealDist = 4.9;
            for (let si = 0; si < liveWorldRefs.stealableVehicles.length; si++) {
              const sv = liveWorldRefs.stealableVehicles[si];
              const d = Math.hypot(sv.x - activeX, sv.z - activeZ);
              if (d < bestStealDist) {
                bestStealDist = d;
                bestSteal = sv;
              }
            }

            if (bestSteal && bestStealDist <= distToVehicle) {
              nextInteract = {
                id: `hijack_${bestSteal.id}`,
                kind: 'vehicle_hijack',
                keyHint: 'F',
                labelZh: `搶車 · ${bestSteal.labelZh}`,
                targetId: bestSteal.id,
              };
            } else if (canEnter) {
              nextInteract = {
                id: 'vehicle_enter',
                kind: 'vehicle_enter',
                keyHint: 'F',
                labelZh: `上車駕駛 · ${store.activeVehicle.labelZh}`,
              };
            }
          }
        }
        const nextInteractId = nextInteract ? nextInteract.id : '';
        if (nextInteractId !== vPhys.lastInteractId) {
          vPhys.lastInteractId = nextInteractId;
          store.setActiveInteraction(nextInteract);
        }

        store.updateTelemetry({
          x: activeX,
          y: activeY,
          z: activeZ,
          rotationY: activeRotY,
          headingYaw: liveWorldRefs.cameraYaw,
          elevationMeters:
            store.controlMode === 'driving' ? vPhys.lastElevation : fPhys.lastElevation,
          slopePercent:
            store.controlMode === 'driving' ? vPhys.lastSlopePercent : fPhys.lastSlopePercent,

          vehicleX: carPos.x,
          vehicleY: carPos.y,
          vehicleZ: carPos.z,
          vehicleRotY: vPhys.rotY,
          speedMs: vPhys.speedMs,
          speedKmh: Math.round(Math.abs(vPhys.speedMs) * 3.6),
          steeringAngle: vPhys.steering,
          rpm: Math.round(vPhys.rpm),
          throttle: vPhys.throttleSmooth,
          brake: vPhys.brakeSmooth,
          clutch,
          headYaw: look.driveCurrentYaw,
          headPitch: look.driveCurrentPitch,

          walkSpeedMs: Math.round(fPhys.moveSpeed * 10) / 10,
          isSprinting: fPhys.isSprinting,
          isGrounded: fPhys.grounded,
          distanceToVehicleMeters: distToVehicle,
          canEnterVehicle: canEnter,
          nearShoreline: fPhys.nearShoreline,

          currentRoadName: parkName || sem.road?.name || 'Vancouver City',
          currentSpeedLimitKmh: sem.road?.speedLimitKmh ?? 50,
          nearestIntersectionName: sem.nearestIntersection?.name ?? null,
          currentAreaName: parkName,
          currentZoningDistrict: zoningHere?.district ?? null,
          currentZoningNameZh: zoningHere?.meta.nameZh ?? null,
        });
      }
    }

    // ---- RENDER PIPELINE ----
    gl.autoClear = true;
    gl.setRenderTarget(null);
    gl.render(scene, camera);

    if (
      store.controlMode === 'driving' &&
      store.mirrors.enabled &&
      store.drivingCameraMode !== 'topdown' &&
      size.width > 560
    ) {
      const w = size.width;
      const h = size.height;
      const sideW = Math.min(200, Math.round(w * 0.155));
      const sideH = Math.round(sideW * 0.54);
      const centerW = Math.min(248, Math.round(w * 0.19));
      const centerH = Math.round(centerW * 0.42);
      const topPx = 16;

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

  const initSpawn = activeMap.spawn;
  const initElev = getTerrainSlope(
    initSpawn.x,
    initSpawn.z,
    settings.enableHills ? settings.slopeIntensity : 0
  ).height;

  const showExteriorRoof = controlMode === 'on_foot' || drivingCameraMode !== 'cockpit';
  const showCockpitInterior = controlMode === 'driving' && drivingCameraMode === 'cockpit';

  return (
    <>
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
        <CuboidCollider args={[0.88, 0.46, 2.15]} position={[0, 0, 0]} />

        {/* Nighttime Forward Headlight Road Illumination */}
        <pointLight
          ref={headLightBeamRef}
          position={[0, 0.3, -4.6]}
          color="#fff4cc"
          intensity={0}
          distance={34}
          decay={1.6}
        />

        {/* Floating Cyan Diamond Beacon above your parked car while exploring on foot */}
        <mesh ref={carBeaconRef} position={[0, 2.05, 0]} visible={false}>
          <octahedronGeometry args={[0.24, 0]} />
          <meshStandardMaterial
            color="#38bdf8"
            emissive="#0ea5e9"
            emissiveIntensity={1.6}
            roughness={0.2}
          />
        </mesh>

        <group ref={visualTiltRef}>
          <group ref={exteriorGroupRef}>
            {/* Dynamic Active Vehicle Body (Sedan / BC Ambulance / Yellow Cab / Sports Coupe / SUV!) */}
            <VehicleBodyMesh
              kind={activeVehicle.kind}
              color={activeVehicle.color}
              showRoof={showExteriorRoof}
              sirenActive={activeVehicle.sirenActive}
              brakeGlow={controlMode === 'on_foot' ? 0.35 : 0.85}
            />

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

          {/* First-Person Driving Cockpit */}
          {showCockpitInterior && (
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

              {/* A-Pillars & Roof Header */}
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

              {/* Steering Wheel */}
              <group ref={steeringWheelRef} position={[-0.37, 0.45, -0.44]} rotation={[-0.34, 0, 0]}>
                <mesh>
                  <torusGeometry args={[0.17, 0.019, 12, 32]} />
                  <meshStandardMaterial color="#0f172a" roughness={0.55} />
                </mesh>
                <mesh position={[0, 0.17, 0]}>
                  <boxGeometry args={[0.022, 0.028, 0.042]} />
                  <meshStandardMaterial color="#0ea5e9" roughness={0.4} />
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

              {/* Side Mirrors */}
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

      {/* Playable 3D Explorer Character Avatar (active while on foot!) */}
      <PlayerAvatarMesh />
    </>
  );
};
