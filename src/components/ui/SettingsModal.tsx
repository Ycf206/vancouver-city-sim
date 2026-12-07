import React, { useState } from 'react';
import {
  CloudRain,
  Eye,
  Gamepad2,
  Keyboard,
  Mountain,
  RotateCcw,
  Settings,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useSimStore } from '../../store/useSimStore';

type SettingsTab = 'controls' | 'physics' | 'seat_mirrors' | 'keys';

export const SettingsModal: React.FC = () => {
  const show = useSimStore((s) => s.showSettingsModal);
  const setShow = useSimStore((s) => s.setShowSettingsModal);
  const settings = useSimStore((s) => s.settings);
  const updateSettings = useSimStore((s) => s.updateSettings);
  const resetSettings = useSimStore((s) => s.resetSettings);

  const transmission = useSimStore((s) => s.telemetry.transmission);
  const setTransmission = useSimStore((s) => s.setTransmission);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const setCameraMode = useSimStore((s) => s.setCameraMode);

  const seat = useSimStore((s) => s.seat);
  const updateSeat = useSimStore((s) => s.updateSeat);
  const resetSeat = useSimStore((s) => s.resetSeat);
  const mirrors = useSimStore((s) => s.mirrors);
  const updateMirrorAngle = useSimStore((s) => s.updateMirrorAngle);
  const toggleMirrorsEnabled = useSimStore((s) => s.toggleMirrorsEnabled);
  const resetMirrors = useSimStore((s) => s.resetMirrors);

  const [tab, setTab] = useState<SettingsTab>('controls');

  if (!show) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[88vh] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Settings className="w-5 h-5 text-sky-400" />
            <div>
              <h2 className="text-sm font-bold">系統設定中心 (Driving Simulator Settings)</h2>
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
        <div className="px-5 pt-3 bg-slate-900/90 border-b border-slate-800 flex items-center gap-2">
          {([
            ['controls', '操控與視角', Gamepad2],
            ['physics', '坡度物理與路面', Mountain],
            ['seat_mirrors', '座椅與三面後視鏡', Sliders],
            ['keys', '快捷鍵總覽', Keyboard],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-2 text-xs font-semibold border-b-2 flex items-center gap-1.5 transition ${
                tab === id
                  ? 'border-sky-400 text-sky-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {tab === 'controls' && (
            <>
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
                  <p className="text-[10.5px] text-slate-400 mt-1">
                    數值較低時高速直線微調更穩定；預設 0.95x 已針對鍵盤順滑轉向優化。
                  </p>
                </div>

                <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                  <div className="flex justify-between text-xs mb-2">
                    <span className="font-semibold text-slate-200">滑鼠盲點視角靈敏度</span>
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
                  <p className="text-[10.5px] text-slate-400 mt-1">
                    控制按住滑鼠拖曳觀察前後左右盲點時的轉頭速度。
                  </p>
                </div>
              </div>

              <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                <div className="flex justify-between text-xs mb-2">
                  <span className="font-semibold text-slate-200">駕駛視角廣度 (Camera FOV)</span>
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
                      手動波 (1-5 + Ctrl離合)
                    </button>
                  </div>
                </div>

                <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                  <div className="text-xs font-semibold text-slate-200 mb-2">視角模式 & 音效</div>
                  <div className="flex items-center gap-2">
                    <select
                      value={cameraMode}
                      onChange={(e) => setCameraMode(e.target.value as 'cockpit' | 'chase' | 'topdown')}
                      className="flex-1 px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                    >
                      <option value="cockpit">駕駛艙第一人稱</option>
                      <option value="chase">車尾第三人稱</option>
                      <option value="topdown">俯視泊車輔助</option>
                    </select>
                    <button
                      onClick={() => updateSettings({ soundEnabled: !settings.soundEnabled })}
                      className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${
                        settings.soundEnabled
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      {settings.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                      {settings.soundEnabled ? '音效開' : '靜音'}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'physics' && (
            <div className="space-y-4">
              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                      <Mountain className="w-4 h-4" /> 溫哥華真實上下坡地形與重力物理
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      開啟後：上斜不加油門車速會自然下降甚至溜後、下斜不踏煞車會自然加速，車身視角亦會隨坡度俯仰。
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
                      <span className="text-slate-300">坡度起伏強度 (Slope Intensity)</span>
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
                  <CloudRain className="w-4 h-4" /> 溫哥華路面抓地力模擬 (Road Friction)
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
                    <div className="text-[10.5px] opacity-80 mt-0.5">模擬 72% 濕滑摩擦係數，煞車距離拉長</div>
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'seat_mirrors' && (
            <div className="space-y-4">
              <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-sky-300">駕駛座椅高低 / 前後</span>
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
                    <Eye className="w-3.5 h-3.5" /> 左/中/右後視鏡角度微調
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={toggleMirrorsEnabled}
                      className="text-[11px] px-2 py-0.5 rounded bg-slate-800 border border-slate-600"
                    >
                      {mirrors.enabled ? '鏡面已開 (M)' : '鏡面已關'}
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
            <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800 grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
              <span className="text-slate-400">油門 (D 波前進 · R 波倒車)</span>
              <span className="font-mono text-emerald-300 font-bold">Shift (左/右 Shift)</span>
              <span className="text-slate-400">腳掣剎車 (Foot Brake)</span>
              <span className="font-mono text-rose-300 font-bold">Spacebar (空白鍵)</span>
              <span className="text-slate-400">左右轉向 (W/S 不加速不煞車)</span>
              <span className="font-mono text-white font-semibold">A / D 或 ← / →</span>
              <span className="text-slate-400">手掣 (Handbrake)</span>
              <span className="font-mono text-amber-300 font-bold">B</span>
              <span className="text-slate-400">左 / 右指揮燈 / 死火燈</span>
              <span className="font-mono text-amber-300 font-bold">Q (左) · E (右) · H (死火燈)</span>
              <span className="text-slate-400">三方盲點觀察 (按住)</span>
              <span className="font-mono text-emerald-300 font-bold">Z (左盲點) · X (望車尾) · C (右盲點)</span>
              <span className="text-slate-400">滑鼠自由望前後左右</span>
              <span className="font-mono text-white">按住滑鼠左/右鍵拖曳（鬆開回正）</span>
              <span className="text-slate-400">展開互動導航大地圖</span>
              <span className="font-mono text-fuchsia-300 font-bold">Tab 或點擊右下角小地圖</span>
              <span className="text-slate-400">轉波 (自動 P/R/N/D 或手波 1-5)</span>
              <span className="font-mono text-white">1 / 2 / 3 / 4 或 F / G</span>
              <span className="text-slate-400">手波離合器 / 死火著車</span>
              <span className="font-mono text-white">Ctrl 離合 · K 重新著車</span>
              <span className="text-slate-400">切換視角 / 後視鏡 / 重設起點</span>
              <span className="font-mono text-white">V (視角) · M (開關鏡) · R (重設)</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
