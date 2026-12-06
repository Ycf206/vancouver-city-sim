import React from 'react';
import { CheckSquare, ClipboardList, RotateCcw, Square, X } from 'lucide-react';
import { ICBC_CRITERIA, ICBCCriterionDef, ICBCSection } from '../../types/icbc';
import { useSimStore } from '../../store/useSimStore';

const SECTION_META: Array<{ id: ICBCSection; titleEn: string; titleZh: string }> = [
  { id: 'leftTurn', titleEn: 'Left Turn', titleZh: '左轉評分' },
  { id: 'rightTurn', titleEn: 'Right Turn', titleZh: '右轉評分' },
  { id: 'roadPosition', titleEn: 'Road Position', titleZh: '行車位置與規則' },
  { id: 'vehicleHandling', titleEn: 'Vehicle Handling', titleZh: '車輛操控與泊車' },
];

export const ICBCReportModal: React.FC = () => {
  const show = useSimStore((s) => s.showICBCReport);
  const setShow = useSimStore((s) => s.setShowICBCReport);
  const icbc = useSimStore((s) => s.icbc);
  const resetICBCTest = useSimStore((s) => s.resetICBCTest);
  const activeMap = useSimStore((s) => s.activeMap);

  if (!show) return null;

  const renderSection = (sectionId: ICBCSection, titleEn: string, titleZh: string) => {
    const items = ICBC_CRITERIA.filter((c) => c.section === sectionId);
    const sectionTotal = items.reduce(
      (sum, item) => sum + (icbc.marksByItem[item.key] ?? 0) * item.demeritPerMark,
      0
    );

    const renderBoxes = (item: ICBCCriterionDef) => {
      const marks = icbc.marksByItem[item.key] ?? 0;
      const boxCount = sectionId === 'vehicleHandling' ? 5 : 4;
      return Array.from({ length: boxCount }).map((_, idx) => {
        const isCutoffBox = item.maxMarksBeforeFail !== null && idx + 1 === item.maxMarksBeforeFail;
        const marked = idx < marks;
        return (
          <td
            key={idx}
            className={`w-6 h-6 text-center text-[11px] font-bold border border-slate-400 ${
              marked
                ? isCutoffBox
                  ? 'bg-rose-600 text-white'
                  : 'bg-amber-200 text-rose-700'
                : isCutoffBox
                  ? 'bg-slate-100 text-slate-500'
                  : 'bg-white text-slate-400'
            }`}
          >
            {marked ? '✗' : isCutoffBox ? 'F' : ''}
          </td>
        );
      });
    };

    return (
      <div key={sectionId} className="border-2 border-slate-800 bg-white text-slate-900 rounded-sm overflow-hidden">
        <div className="bg-slate-800 text-white px-2.5 py-1 flex items-center justify-between text-xs font-bold">
          <span>
            {titleEn} <span className="font-normal text-slate-300 ml-1">({titleZh})</span>
          </span>
          <span className="font-mono text-amber-300">TOTAL: {sectionTotal}</span>
        </div>
        <table className="w-full border-collapse text-[11px]">
          <tbody>
            {items.map((item) => (
              <tr key={item.key} className="border-b border-slate-300 last:border-b-0">
                <td className="px-2 py-0.5 leading-tight">
                  <div className="font-medium text-slate-900">{item.labelEn}</div>
                  <div className="text-[10px] text-slate-500">{item.labelZh}</div>
                </td>
                <td className="w-8 text-center font-mono font-bold border-x border-slate-400 bg-slate-50">
                  {item.demeritPerMark}
                </td>
                {renderBoxes(item)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl bg-slate-100 text-slate-900 shadow-2xl border border-slate-300">
        {/* Top Action Strip */}
        <div className="sticky top-0 z-10 bg-slate-900 text-white px-5 py-3 flex items-center justify-between border-b border-slate-700">
          <div className="flex items-center gap-2.5">
            <ClipboardList className="w-5 h-5 text-sky-400" />
            <div>
              <h2 className="text-sm font-bold">ICBC 路試評分表 (Road Test Evaluation Form)</h2>
              <p className="text-[11px] text-slate-400">{activeMap.title}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                resetICBCTest();
              }}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 border border-slate-600"
            >
              <RotateCcw className="w-3.5 h-3.5" /> 重新計分
            </button>
            <button
              onClick={() => setShow(false)}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5">
          {/* Official Form Test Result Header (Matching Uploaded Image) */}
          <div className="bg-slate-200/80 border-2 border-slate-800 p-4 rounded-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              {/* Left: DEMERITS / PASS / FAIL boxes */}
              <div className="flex items-center gap-3">
                <div className="text-center">
                  <div className="text-[10px] font-bold tracking-wider uppercase mb-1">DEMERITS</div>
                  <div className="w-16 h-14 bg-white border-2 border-slate-800 flex items-center justify-center font-mono text-2xl font-extrabold">
                    {icbc.totalDemerits}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] font-bold tracking-wider uppercase mb-1">PASS</div>
                  <div
                    className={`w-14 h-14 border-2 border-slate-800 flex items-center justify-center text-2xl font-black ${
                      icbc.passed ? 'bg-emerald-500 text-white' : 'bg-white text-slate-300'
                    }`}
                  >
                    {icbc.passed ? '✓' : ''}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] font-bold tracking-wider uppercase mb-1">FAIL</div>
                  <div
                    className={`w-14 h-14 border-2 border-slate-800 flex items-center justify-center text-2xl font-black ${
                      !icbc.passed ? 'bg-rose-600 text-white' : 'bg-white text-slate-300'
                    }`}
                  >
                    {!icbc.passed ? '✗' : ''}
                  </div>
                </div>
              </div>

              {/* Center: FAIL REASON checkboxes */}
              <div className="flex-1 min-w-[230px] text-xs space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-700">
                  FAIL REASON (不合格原因):
                </div>
                <div className="flex items-center gap-1.5">
                  {icbc.failReasons.exceedsDemerits ? (
                    <CheckSquare className="w-4 h-4 text-rose-600" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500" />
                  )}
                  <span className={icbc.failReasons.exceedsDemerits ? 'font-bold text-rose-700' : ''}>
                    Exceeds 95 demerits / cutoff reached (超過 95 分或達單項上限)
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {icbc.failReasons.dangerousAction ? (
                    <CheckSquare className="w-4 h-4 text-rose-600" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500" />
                  )}
                  <span className={icbc.failReasons.dangerousAction ? 'font-bold text-rose-700' : ''}>
                    Dangerous Action (DA) — 危險行為 ({icbc.dangerousActions} 次)
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {icbc.failReasons.violation ? (
                    <CheckSquare className="w-4 h-4 text-rose-600" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500" />
                  )}
                  <span className={icbc.failReasons.violation ? 'font-bold text-rose-700' : ''}>
                    Violation (V) — 交通違例 ({icbc.violations} 次)
                  </span>
                </div>
              </div>

              {/* Right: Official Retest Wait Time Table */}
              <div className="text-[11px]">
                <div className="text-[10px] font-bold uppercase mb-1">NEXT ROAD TEST NOT BEFORE</div>
                <table className="border-collapse border border-slate-800 bg-white text-center">
                  <thead>
                    <tr className="bg-slate-900 text-white text-[10px]">
                      <th className="px-2 py-0.5 border border-slate-700">Attempt</th>
                      <th className="px-2 py-0.5 border border-slate-700">Retest wait time</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="bg-slate-900 text-white font-bold px-2 py-0.5 border border-slate-700">1st</td>
                      <td className="px-3 py-0.5 border border-slate-400">14 days</td>
                    </tr>
                    <tr>
                      <td className="bg-slate-900 text-white font-bold px-2 py-0.5 border border-slate-700">2nd</td>
                      <td className="px-3 py-0.5 border border-slate-400">30 days</td>
                    </tr>
                    <tr>
                      <td className="bg-slate-900 text-white font-bold px-2 py-0.5 border border-slate-700">3rd+</td>
                      <td className="px-3 py-0.5 border border-slate-400">60 days</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* 4-Quadrant ICBC Evaluation Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {SECTION_META.map((sec) => renderSection(sec.id, sec.titleEn, sec.titleZh))}
          </div>

          {/* Detailed Timestamped Coaching & Incident Log */}
          <div className="border-2 border-slate-800 bg-white rounded-sm overflow-hidden">
            <div className="bg-slate-800 text-white px-3 py-1.5 text-xs font-bold flex items-center justify-between">
              <span>NOTES & 實時扣分紀錄與溫哥華考牌改進建議 ({icbc.incidents.length} 項)</span>
            </div>
            {icbc.incidents.length === 0 ? (
              <div className="p-4 text-xs text-emerald-700 font-medium bg-emerald-50">
                目前零扣分！保持良好觀察習慣、留意限速與雙黃線，即可順利通過 ICBC 路試。
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-56 overflow-y-auto">
                {icbc.incidents.map((inc) => (
                  <div key={inc.id} className="px-3 py-2 text-xs flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                            inc.severity === 'dangerous_action'
                              ? 'bg-rose-600 text-white'
                              : inc.severity === 'violation'
                                ? 'bg-red-600 text-white'
                                : inc.severity === 'major'
                                  ? 'bg-orange-500 text-white'
                                  : 'bg-amber-400 text-slate-950'
                          }`}
                        >
                          {inc.severity === 'dangerous_action'
                            ? 'DA'
                            : inc.severity === 'violation'
                              ? 'V'
                              : `-${inc.demerits}`}
                        </span>
                        <span className="font-bold text-slate-900">{inc.titleZh}</span>
                        <span className="text-[10px] text-slate-500 font-mono">
                          @ {inc.location}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5">{inc.tipZh}</p>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {new Date(inc.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
