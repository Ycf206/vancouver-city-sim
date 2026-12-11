import React, { useState } from 'react';
import {
  Clock,
  CloudRain,
  Eye,
  Gamepad2,
  Keyboard,
  Mountain,
  RotateCcw,
  Settings,
  Sliders,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useGameStore } from '../store/useGameStore';
import { DrivingCameraMode, OnFootCameraMode, TouchControlsMode } from '../types/player';
import { TimeMode } from '../world/utils/dayNightCycle';

type SettingsTab = 'controls' | 'physics' | 'seat_mirrors' | 'keys';

export const SettingsModal: React.FC = () => {
  const show = useGameStore((s) => s.showSettingsModal);
  const setShow = useGameStore((s) => s.setShowSettingsModal);
  const settings = useGameStore((s) => s.settings);
  const dayNight = useGameStore((s) => s.dayNight);
  const updateSettings = useGameStore((s) => s.updateSettings);
  const resetSettings = useGameStore((s) => s.resetSettings);

  const transmission = useGameStore((s) => s.telemetry.transmission);
  const setTransmission = useGameStore((s) => s.setTransmission);
  const drivingCameraMode = useGameStore((s) => s.drivingCameraMode);
  const setDrivingCameraMode = useGameStore((s) => s.setDrivingCameraMode);
  const onFootCameraMode = useGameStore((s) => s.onFootCameraMode);
  const setOnFootCameraMode = useGameStore((s) => s.setOnFootCameraMode);

  const seat = useGameStore((s) => s.seat);
  const updateSeat = useGameStore((s) => s.updateSeat);
  const resetSeat = useGameStore((s) => s.resetSeat);
  const mirrors = useGameStore((s) => s.mirrors);
  const updateMirrorAngle = useGameStore((s) => s.updateMirrorAngle);
  const toggleMirrorsEnabled = useGameStore((s) => s.toggleMirrorsEnabled);
  const resetMirrors = useGameStore((s) => s.resetMirrors);

  const [tab, setTab] = useState<SettingsTab>('controls');

  if (!show) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-2xl max-h-[88vh] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Settings className="w-5 h-5 text-teal-400" />
            <div>
              <h2 className="text-sm font-bold">系統設定中心 (Vancouver City Sim)</h2>
              <p className="text-[11px] text-slate-400">所有設定會自動儲存於瀏覽器本地</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={resetSettings}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1 border border-slate-700"
            >
              <RotateCcw className="w-3.5 h-3.5" /> 恢復預設
            </button>
            <button
              onClick={() => setShow(false)}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-5 pt-3 bg-slate-900/90 border-b border-slate-800 flex items-center gap-1.5 sm:gap-2 overflow-x-auto">
          {([
            ['controls', '操控與觸控', Gamepad2],
            ['physics', '時間光暗與地形', Mountain],
            ['seat_mirrors', '車內座椅與後視鏡', Sliders],
            ['keys', '快捷鍵總覽', Keyboard],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-2 text-xs font-semibold border-b-2 flex items-center gap-1.5 transition whitespace-nowrap ${
                tab === id
                  ? 'border-teal-400 text-teal-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {tab === 'controls' && (
            <>
              {/* Mobile / Touch Virtual Controls Setting */}
              <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                <div className="text-xs font-semibold text-teal-300 flex items-center gap-1.5 mb-2">
                  <Smartphone className="w-4 h-4" /> 手機／平板虛擬觸控介面
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {([
                    ['auto', '自動偵測（推薦）'],
                    ['always', '總是顯示觸控鍵'],
                    ['off', '關閉（純鍵鼠）'],
                  ] as Array<[TouchControlsMode, string]>).map(([modeId, label]) => (
                    <button
                      key={modeId}
                      onClick={() => updateSettings({ touchControlsMode: modeId })}
                      className={`py-2 px-2 rounded-lg text-xs font-semibold border transition ${
                        settings.touchControlsMode === modeId
                          ? 'bg-teal-500/20 border-teal-400 text-teal-100'
                          : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                  <div className="flex justify-between text-xs mb-2">
                    <span className="font-semibold text-slate-200">方向盤轉向靈敏度</span>
                    <span className="font-mono text-sky-400">{settings.steeringSensitivity.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={1.5}
                    step={0.05}
                    value={settings.steeringSensitivity}
                    onChange={(e) => updateSettings({ steeringSensitivity: parseFloat(e.target.value) })}
                    className="w-full accent-sky-400"
                  />
                </div>

                <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                  <div className="flex justify-between text-xs mb-2">
                    <span className="font-semibold text-slate-200">滑鼠／觸控視角靈敏度</span>
                    <span className="font-mono text-sky-400">{settings.mouseLookSensitivity.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={1.8}
                    step={0.1}
                    value={settings.mouseLookSensitivity}
                    onChange={(e) => updateSettings({ mouseLookSensitivity: parseFloat(e.target.value) })}
                    className="w-full accent-sky-400"
                  />
                </div>
              </div>

              <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                <div className="flex justify-between text-xs mb-2">
                  <span className="font-semibold text-slate-200">畫面視角廣度 (Camera FOV)</span>
                  <span className="font-mono text-sky-400">{settings.cameraFov}°</span>
                </div>
                <input
                  type="range"
                  min={58}
                  max={82}
                  step={1}
                  value={settings.cameraFov}
                  onChange={(e) => updateSettings({ cameraFov: parseInt(e.target.value, 10) })}
                  className="w-full accent-sky-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                  <div className="text-xs font-semibold text-slate-200 mb-2">波箱模式 (Transmission)</div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setTransmission('auto')}
                      className={`py-2 rounded-lg text-xs font-semibold border ${
                        transmission === 'auto'
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      自動波 (P/R/N/D)
                    </button>
                    <button
                      onClick={() => setTransmission('manual')}
                      className={`py-2 rounded-lg text-xs font-semibold border ${
                        transmission === 'manual'
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      手動波 (1-5 + Ctrl)
                    </button>
                  </div>
                </div>

                <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 space-y-2">
                  <div className="text-xs font-semibold text-slate-200">預設視角 & 音效</div>
                  <div className="flex items-center gap-2">
                    <select
                      value={drivingCameraMode}
                      onChange={(e) => setDrivingCameraMode(e.target.value as DrivingCameraMode)}
                      className="flex-1 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                    >
                      <option value="chase">開車：第三人稱 (GTA)</option>
                      <option value="cockpit">開車：駕駛艙</option>
                      <option value="topdown">開車：高空俯視</option>
                    </select>
                    <select
                      value={onFootCameraMode}
                      onChange={(e) => setOnFootCameraMode(e.target.value as OnFootCameraMode)}
                      className="flex-1 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                    >
                      <option value="third_person">步行：第三人稱</option>
                      <option value="first_person">步行：第一人稱</option>
                    </select>
                  </div>
                  <button
                    onClick={() => updateSettings({ soundEnabled: !settings.soundEnabled })}
                    className={`w-full px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                      settings.soundEnabled
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    {settings.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                    {settings.soundEnabled ? '遊戲音效：開啟' : '遊戲音效：靜音'}
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'physics' && (
            <div className="space-y-4">
              {/* GTA-Speed & Real-Time Day/Night Cycle Settings */}
              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <Clock className="w-4 h-4" /> 時間流速與晝夜系統（預設 GTA 流速：2秒=1分）
                  </div>
                  <span className="text-xs font-mono text-white px-2 py-0.5 rounded bg-slate-800">
                    {dayNight.clockText} · {dayNight.phaseLabelZh}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {([
                    ['gta_cycle', 'GTA 流速 (預設)'],
                    ['realtime_local', '本機現實時間'],
                    ['realtime_vancouver', '溫哥華時間'],
                    ['custom', '手動預覽時段'],
                  ] as Array<[TimeMode, string]>).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => updateSettings({ timeMode: id })}
                      className={`py-2 px-2 rounded-lg text-xs font-semibold border transition ${
                        settings.timeMode === id
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {settings.timeMode === 'custom' && (
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-300">預覽時間（24 小時制）</span>
                      <span className="font-mono text-amber-300">{dayNight.clockText}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={23.9}
                      step={0.25}
                      value={settings.customHour}
                      onChange={(e) => updateSettings({ customHour: parseFloat(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </div>
                )}
              </div>

              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                      <Mountain className="w-4 h-4" /> 溫哥華 1 米等高線真實地形與坡度重力
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      開啟後車輛與步行皆貼合溫哥華真實海拔起伏與高架橋樑坡度。
                    </p>
                  </div>
                  <button
                    onClick={() => updateSettings({ enableHills: !settings.enableHills })}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                      settings.enableHills
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                        : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    {settings.enableHills ? '已開啟' : '已關閉'}
                  </button>
                </div>

                {settings.enableHills && (
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-300">地形起伏強度</span>
                      <span className="font-mono text-emerald-300">{settings.slopeIntensity.toFixed(1)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={1.5}
                      step={0.1}
                      value={settings.slopeIntensity}
                      onChange={(e) => updateSettings({ slopeIntensity: parseFloat(e.target.value) })}
                      className="w-full accent-emerald-400"
                    />
                  </div>
                )}
              </div>

              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800">
                <div className="text-xs font-bold text-sky-300 flex items-center gap-1.5 mb-2">
                  <CloudRain className="w-4 h-4" /> 路面抓地力模擬
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    onClick={() => updateSettings({ roadCondition: 'dry' })}
                    className={`p-3 rounded-xl border text-left transition ${
                      settings.roadCondition === 'dry'
                        ? 'bg-sky-500/20 border-sky-400 text-sky-100'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <div className="text-xs font-bold">☀️ 乾燥柏油路面</div>
                    <div className="text-[10.5px] opacity-80 mt-0.5">標準煞車距離與 100% 抓地力</div>
                  </button>
                  <button
                    onClick={() => updateSettings({ roadCondition: 'wet_rain' })}
                    className={`p-3 rounded-xl border text-left transition ${
                      settings.roadCondition === 'wet_rain'
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <div className="text-xs font-bold">🌧️ 溫哥華雨天濕滑路面</div>
                    <div className="text-[10.5px] opacity-80 mt-0.5">72% 濕滑摩擦係數</div>
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'seat_mirrors' && (
            <div className="space-y-4">
              <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-sky-300">第一人稱駕駛座椅高低 / 前後</span>
                  <button onClick={resetSeat} className="text-[11px] text-slate-400 hover:text-white">
                    重設座椅
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span>高低</span>
                      <span className="font-mono text-sky-300">{Math.round(seat.height * 100)} cm</span>
                    </div>
                    <input
                      type="range"
                      min={-0.14}
                      max={0.2}
                      step={0.01}
                      value={seat.height}
                      onChange={(e) => updateSeat({ height: parseFloat(e.target.value) })}
                      className="w-full accent-sky-400"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span>前後</span>
                      <span className="font-mono text-sky-300">{Math.round(seat.foreAft * 100)} cm</span>
                    </div>
                    <input
                      type="range"
                      min={-0.25}
                      max={0.25}
                      step={0.01}
                      value={seat.foreAft}
                      onChange={(e) => updateSeat({ foreAft: parseFloat(e.target.value) })}
                      className="w-full accent-sky-400"
                    />
                  </div>
                </div>
              </div>

              <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5" /> 駕駛模式三面即時後視鏡
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={toggleMirrorsEnabled}
                      className="text-[11px] px-2 py-0.5 rounded bg-slate-800 border border-slate-600"
                    >
                      {mirrors.enabled ? '鏡面已開 (L)' : '鏡面已關 (L)'}
                    </button>
                    <button onClick={resetMirrors} className="text-[11px] text-slate-400 hover:text-white">
                      重設
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {([
                    ['left', '左側鏡'],
                    ['center', '中央倒後鏡'],
                    ['right', '右側鏡'],
                  ] as const).map(([key, label]) => (
                    <div key={key} className="bg-slate-900 p-2.5 rounded-lg border border-slate-800 space-y-1.5">
                      <div className="text-[11px] font-semibold text-white">{label}</div>
                      <div className="text-[10px] text-slate-400 flex justify-between">
                        <span>左右</span>
                        <span className="font-mono">{mirrors[key].yawDeg}°</span>
                      </div>
                      <input
                        type="range"
                        min={-25}
                        max={25}
                        value={mirrors[key].yawDeg}
                        onChange={(e) =>
                          updateMirrorAngle(key, parseInt(e.target.value, 10), mirrors[key].pitchDeg)
                        }
                        className="w-full accent-emerald-400"
                      />
                      <div className="text-[10px] text-slate-400 flex justify-between">
                        <span>上下</span>
                        <span className="font-mono">{mirrors[key].pitchDeg}°</span>
                      </div>
                      <input
                        type="range"
                        min={-15}
                        max={15}
                        value={mirrors[key].pitchDeg}
                        onChange={(e) =>
                          updateMirrorAngle(key, mirrors[key].yawDeg, parseInt(e.target.value, 10))
                        }
                        className="w-full accent-emerald-400"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'keys' && (
            <div className="space-y-3 text-xs">
              <div className="bg-slate-950/60 p-4 rounded-xl border border-teal-500/30 grid grid-cols-2 gap-y-2 gap-x-4">
                <div className="col-span-2 text-teal-300 font-bold pb-1 border-b border-slate-800">
                  🚶 步行探索與通用互動 (PC & Mobile)
                </div>
                <span className="text-slate-400">通用互動鍵（上下車／未來 ATM、購物等）</span>
                <span className="font-mono text-teal-300 font-bold">F（手機：互動 F 鈕）</span>
                <span className="text-slate-400">地面自由行走（依鏡頭方向）</span>
                <span className="font-mono text-white font-semibold">W / A / S / D（手機：左搖桿）</span>
                <span className="text-slate-400">跑步衝刺（消耗體力值）／跳躍</span>
                <span className="font-mono text-sky-300 font-bold">Shift 跑步 · Space 跳躍</span>
                <span className="text-slate-400">360° 旋轉視角</span>
                <span className="font-mono text-white">滑鼠／單指拖曳畫面 或 Q / E</span>
                <span className="text-slate-400">呼叫個人座駕到附近路面</span>
                <span className="font-mono text-sky-300 font-bold">G</span>
                <span className="text-slate-400">手機（含 BC Geocoder 召車）／個人背包</span>
                <span className="font-mono text-amber-300 font-bold">M (手機) · B (背包)</span>
                <span className="text-slate-400">切換視角 / 全城大地圖 / 重設起點</span>
                <span className="font-mono text-fuchsia-300 font-bold">V (視角) · Tab (地圖) · R (起點)</span>
              </div>

              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800 grid grid-cols-2 gap-y-2 gap-x-4">
                <div className="col-span-2 text-sky-300 font-bold pb-1 border-b border-slate-800">
                  🚗 車輛駕駛控制（維持原版踏板操作）
                </div>
                <span className="text-slate-400">油門 / 腳掣煞車</span>
                <span className="font-mono text-emerald-300 font-bold">Shift 油門 · Space 煞車</span>
                <span className="text-slate-400">左右轉向 / 手掣</span>
                <span className="font-mono text-white font-semibold">A / D 轉向 · P 手掣</span>
                <span className="text-slate-400">指揮燈 / 死火燈</span>
                <span className="font-mono text-amber-300 font-bold">Q (左) · E (右) · H (死火燈)</span>
                <span className="text-slate-400">快速轉波 / 鏡面開關</span>
                <span className="font-mono text-white">1-4 (P/R/N/D) · L (開關鏡)</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
