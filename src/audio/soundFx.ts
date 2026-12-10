/**
 * Lightweight zero-dependency Web Audio API sound synthesizer
 * for turn-signal clicks, collisions, car door entry/exit, and footsteps.
 */
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) audioCtx = new Ctor();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playTurnSignalTick(isTickOn: boolean, enabled: boolean) {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(isTickOn ? 920 : 680, ctx.currentTime);
  gain.gain.setValueAtTime(0.045, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.032);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.035);
}

export function playCollisionThud(intensity = 1, enabled = true) {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(115, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(34, ctx.currentTime + 0.22);
  gain.gain.setValueAtTime(Math.min(0.32, 0.16 * intensity), ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.26);
}

export function playCarDoorSound(entering: boolean, enabled = true) {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Latch click + solid door thump
  const osc1 = ctx.createOscillator();
  const g1 = ctx.createGain();
  osc1.type = 'triangle';
  osc1.frequency.setValueAtTime(entering ? 240 : 320, now);
  osc1.frequency.exponentialRampToValueAtTime(75, now + 0.09);
  g1.gain.setValueAtTime(0.14, now);
  g1.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
  osc1.connect(g1);
  g1.connect(ctx.destination);
  osc1.start(now);
  osc1.stop(now + 0.12);

  const osc2 = ctx.createOscillator();
  const g2 = ctx.createGain();
  osc2.type = 'sine';
  osc2.frequency.setValueAtTime(entering ? 95 : 115, now + 0.08);
  osc2.frequency.exponentialRampToValueAtTime(42, now + 0.21);
  g2.gain.setValueAtTime(0.18, now + 0.08);
  g2.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
  osc2.connect(g2);
  g2.connect(ctx.destination);
  osc2.start(now + 0.08);
  osc2.stop(now + 0.23);
}

export function playFootstepSound(sprinting: boolean, enabled = true) {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(sprinting ? 145 : 115, now);
  osc.frequency.exponentialRampToValueAtTime(48, now + 0.045);
  gain.gain.setValueAtTime(sprinting ? 0.045 : 0.028, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.055);
}
