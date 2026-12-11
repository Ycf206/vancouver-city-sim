/**
 * Zero-re-render mutable bridge for Mobile / Tablet touch controls.
 * Read directly inside PlayerController's 60 FPS useFrame loop alongside keyboard/mouse inputs.
 */
export const liveTouchInput = {
  /** On-foot virtual analog thumbstick (-1..1, +moveY = forward, +moveX = right) */
  moveX: 0,
  moveY: 0,
  /** On-foot touch Sprint hold button */
  sprint: false,
  /** On-foot touch Jump press (edge-triggered) */
  jumpQueued: false,

  /** Driving virtual controls */
  steer: 0, // -1 = right, +1 = left (matching keyboard steerInput = left - right)
  throttle: 0, // 0..1
  brake: 0, // 0..1

  /** Accumulated touch-drag camera look delta (consumed & reset each frame) */
  cameraDeltaYaw: 0,
  cameraDeltaPitch: 0,
};

export function resetTouchInputs() {
  liveTouchInput.moveX = 0;
  liveTouchInput.moveY = 0;
  liveTouchInput.sprint = false;
  liveTouchInput.jumpQueued = false;
  liveTouchInput.steer = 0;
  liveTouchInput.throttle = 0;
  liveTouchInput.brake = 0;
  liveTouchInput.cameraDeltaYaw = 0;
  liveTouchInput.cameraDeltaPitch = 0;
}
