import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Car,
  Footprints,
  Hand,
  Zap,
} from 'lucide-react';
import { liveTouchInput, resetTouchInputs } from '../player/inputState';
import { useGameStore } from '../store/useGameStore';
import { AutoGear } from '../types/player';

const QUICK_AUTO_GEARS: AutoGear[] = ['P', 'R', 'D'];

/**
 * Virtual Analog Thumbstick for On-Foot Mobile / Tablet Exploration.
 * Isolated by pointerId so the right thumb can rotate the camera simultaneously!
 */
const VirtualJoystick: React.FC = () => {
  const baseRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const maxR = 42;

  const updateStick = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    setKnob({ x: dx, y: dy });
    liveTouchInput.moveX = dx / maxR;
    liveTouchInput.moveY = -dy / maxR; // Up on screen = forward (+1)
  };

  const releaseStick = () => {
    pointerIdRef.current = null;
    setKnob({ x: 0, y: 0 });
    liveTouchInput.moveX = 0;
    liveTouchInput.moveY = 0;
  };

  useEffect(() => {
    return () => {
      liveTouchInput.moveX = 0;
      liveTouchInput.moveY = 0;
    };
  }, []);

  return (
    <div
      ref={baseRef}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (pointerIdRef.current !== null) return;
        pointerIdRef.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        updateStick(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        if (pointerIdRef.current !== e.pointerId) return;
        updateStick(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        if (pointerIdRef.current !== e.pointerId) return;
        releaseStick();
      }}
      onPointerCancel={(e) => {
        e.stopPropagation();
        if (pointerIdRef.current !== e.pointerId) return;
        releaseStick();
      }}
      className="relative w-[124px] h-[124px] rounded-full bg-slate-950/60 border-2 border-slate-500/50 backdrop-blur-md flex items-center justify-center touch-none select-none shadow-2xl"
    >
      {/* Subtle WASD directional dots */}
      <span className="absolute top-2 text-[9px] font-bold text-slate-400">W</span>
      <span className="absolute bottom-2 text-[9px] font-bold text-slate-400">S</span>
      <span className="absolute left-2.5 text-[9px] font-bold text-slate-400">A</span>
      <span className="absolute right-2.5 text-[9px] font-bold text-slate-400">D</span>

      {/* Thumb Knob */}
      <div
        className="w-12 h-12 rounded-full bg-teal-400/90 border-2 border-white shadow-[0_0_16px_rgba(45,212,191,0.55)] pointer-events-none transition-transform duration-75"
        style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
      />
    </div>
  );
};

export const MobileTouchControls: React.FC = () => {
  const controlMode = useGameStore((s) => s.controlMode);
  const activeInteraction = useGameStore((s) => s.activeInteraction);
  const triggerInteraction = useGameStore((s) => s.triggerInteraction);
  const callVehicleNearby = useGameStore((s) => s.callVehicleNearby);
  const telemetry = useGameStore((s) => s.telemetry);
  const staminaExhausted = useGameStore((s) => s.vitals.staminaExhausted);
  const setGear = useGameStore((s) => s.setGear);
  const toggleHandbrake = useGameStore((s) => s.toggleHandbrake);

  const [sprintHeld, setSprintHeld] = useState(false);
  const [steerDir, setSteerDir] = useState<number>(0);
  const [gasHeld, setGasHeld] = useState(false);
  const [brakeHeld, setBrakeHeld] = useState(false);

  useEffect(() => {
    resetTouchInputs();
    setSprintHeld(false);
    setSteerDir(0);
    setGasHeld(false);
    setBrakeHeld(false);
    return () => resetTouchInputs();
  }, [controlMode]);

  if (controlMode === 'on_foot') {
    return (
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-4 pb-5 flex items-end justify-between touch-none select-none">
        {/* Bottom-Left: Virtual Analog Movement Stick */}
        <div className="pointer-events-auto">
          <VirtualJoystick />
        </div>

        {/* Bottom-Right: GTA On-Foot Action Cluster (Interact F, Sprint, Jump, Call Car) */}
        <div className="pointer-events-auto flex flex-col items-end gap-2.5">
          {!telemetry.canEnterVehicle && (
            <button
              onPointerDown={(e) => {
                e.stopPropagation();
                callVehicleNearby();
              }}
              className="px-3 py-1.5 rounded-full bg-slate-950/85 active:bg-sky-500/40 border border-sky-400/60 text-sky-200 text-xs font-bold flex items-center gap-1.5 shadow-xl"
            >
              <Car className="w-3.5 h-3.5" />
              <span>呼叫座駕 ({Math.round(telemetry.distanceToVehicleMeters)}m)</span>
            </button>
          )}

          <div className="flex items-end gap-2.5">
            {/* Sprint Hold Button */}
            <button
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                liveTouchInput.sprint = true;
                setSprintHeld(true);
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                liveTouchInput.sprint = false;
                setSprintHeld(false);
              }}
              onPointerCancel={() => {
                liveTouchInput.sprint = false;
                setSprintHeld(false);
              }}
              className={`w-14 h-14 rounded-full border-2 flex flex-col items-center justify-center text-[10px] font-extrabold shadow-xl transition ${
                staminaExhausted
                  ? 'bg-slate-900/70 border-amber-500/50 text-amber-300/70'
                  : sprintHeld
                    ? 'bg-sky-400 border-white text-slate-950 scale-95'
                    : 'bg-slate-950/80 border-sky-400/70 text-sky-200'
              }`}
            >
              <Zap className="w-4 h-4" />
              <span>跑步</span>
            </button>

            {/* Jump Button */}
            <button
              onPointerDown={(e) => {
                e.stopPropagation();
                liveTouchInput.jumpQueued = true;
              }}
              className="w-14 h-14 rounded-full bg-slate-950/80 active:bg-emerald-400 active:text-slate-950 border-2 border-emerald-400/70 text-emerald-200 flex flex-col items-center justify-center text-[10px] font-extrabold shadow-xl"
            >
              <ArrowUp className="w-4 h-4" />
              <span>跳躍</span>
            </button>

            {/* Universal F Interaction Button */}
            <button
              onPointerDown={(e) => {
                e.stopPropagation();
                triggerInteraction();
              }}
              className={`w-16 h-16 rounded-full border-2 flex flex-col items-center justify-center text-[10.5px] font-black shadow-2xl transition ${
                activeInteraction
                  ? 'bg-teal-400 active:scale-95 border-white text-slate-950 shadow-[0_0_20px_rgba(45,212,191,0.6)]'
                  : 'bg-slate-900/70 border-slate-600 text-slate-400'
              }`}
            >
              <Hand className="w-4 h-4" />
              <span>{activeInteraction ? '互動 F' : 'F 互動'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // DRIVING TOUCH CONTROLS
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 pb-4 flex items-end justify-between touch-none select-none">
      {/* Bottom-Left: Steering Pads + Compact Gear Switch */}
      <div className="pointer-events-auto flex flex-col items-start gap-2">
        <div className="flex items-center gap-1 bg-slate-950/80 p-1 rounded-xl border border-slate-700">
          {QUICK_AUTO_GEARS.map((g) => (
            <button
              key={g}
              onPointerDown={(e) => {
                e.stopPropagation();
                setGear(g);
              }}
              className={`w-8 h-8 rounded-lg font-mono text-xs font-black ${
                telemetry.gear === g
                  ? g === 'R'
                    ? 'bg-rose-500 text-white'
                    : g === 'P'
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-sky-400 text-slate-950'
                  : 'text-slate-400 bg-slate-900'
              }`}
            >
              {g}
            </button>
          ))}
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              toggleHandbrake();
            }}
            className={`px-2.5 h-8 rounded-lg text-[11px] font-bold border ${
              telemetry.handbrake
                ? 'bg-rose-600 border-rose-300 text-white'
                : 'bg-slate-900 border-slate-700 text-slate-300'
            }`}
          >
            手掣
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              liveTouchInput.steer = 1;
              setSteerDir(1);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              liveTouchInput.steer = 0;
              setSteerDir(0);
            }}
            onPointerCancel={() => {
              liveTouchInput.steer = 0;
              setSteerDir(0);
            }}
            className={`w-16 h-16 rounded-2xl border-2 flex items-center justify-center shadow-xl ${
              steerDir === 1
                ? 'bg-sky-400 border-white text-slate-950 scale-95'
                : 'bg-slate-950/80 border-slate-500 text-white'
            }`}
            aria-label="左轉"
          >
            <ArrowLeft className="w-7 h-7" />
          </button>
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              liveTouchInput.steer = -1;
              setSteerDir(-1);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              liveTouchInput.steer = 0;
              setSteerDir(0);
            }}
            onPointerCancel={() => {
              liveTouchInput.steer = 0;
              setSteerDir(0);
            }}
            className={`w-16 h-16 rounded-2xl border-2 flex items-center justify-center shadow-xl ${
              steerDir === -1
                ? 'bg-sky-400 border-white text-slate-950 scale-95'
                : 'bg-slate-950/80 border-slate-500 text-white'
            }`}
            aria-label="右轉"
          >
            <ArrowRight className="w-7 h-7" />
          </button>
        </div>
      </div>

      {/* Bottom-Center: Compact Speed Readout on Mobile */}
      <div className="pointer-events-none mb-1 px-3 py-1.5 rounded-xl bg-slate-950/85 border border-slate-700 text-center">
        <div className="text-xl font-black font-mono text-white leading-none">
          {telemetry.speedKmh}
        </div>
        <div className="text-[9px] text-slate-400 font-semibold">km/h</div>
      </div>

      {/* Bottom-Right: Brake & Gas Pedals + Exit Vehicle [F] */}
      <div className="pointer-events-auto flex flex-col items-end gap-2">
        <button
          onPointerDown={(e) => {
            e.stopPropagation();
            triggerInteraction();
          }}
          className="px-3 py-1.5 rounded-full bg-teal-500/90 active:scale-95 border border-white text-slate-950 text-xs font-extrabold flex items-center gap-1 shadow-xl"
        >
          <Footprints className="w-3.5 h-3.5" />
          <span>下車 F</span>
        </button>

        <div className="flex items-end gap-2.5">
          {/* Foot Brake Pedal */}
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              liveTouchInput.brake = 1;
              setBrakeHeld(true);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              liveTouchInput.brake = 0;
              setBrakeHeld(false);
            }}
            onPointerCancel={() => {
              liveTouchInput.brake = 0;
              setBrakeHeld(false);
            }}
            className={`w-16 h-16 px-3 rounded-2xl border-2 flex flex-col items-center justify-center text-xs font-extrabold shadow-xl ${
              brakeHeld
                ? 'bg-rose-500 border-white text-white scale-95'
                : 'bg-slate-950/80 border-rose-400/70 text-rose-200'
            }`}
          >
            <ArrowDown className="w-5 h-5" />
            <span>煞車</span>
          </button>

          {/* Gas Pedal */}
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              liveTouchInput.throttle = 1;
              setGasHeld(true);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              liveTouchInput.throttle = 0;
              setGasHeld(false);
            }}
            onPointerCancel={() => {
              liveTouchInput.throttle = 0;
              setGasHeld(false);
            }}
            className={`w-16 h-20 rounded-2xl border-2 flex flex-col items-center justify-center text-xs font-extrabold shadow-xl ${
              gasHeld
                ? 'bg-emerald-400 border-white text-slate-950 scale-95'
                : 'bg-slate-950/85 border-emerald-400/80 text-emerald-200'
            }`}
          >
            <ArrowUp className="w-5 h-5" />
            <span>油門</span>
          </button>
        </div>
      </div>
    </div>
  );
};
