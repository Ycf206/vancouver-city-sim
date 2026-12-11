import React, { useState } from 'react';
import {
  Backpack,
  Check,
  CreditCard,
  Crosshair,
  Heart,
  KeyRound,
  Sparkles,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useGameStore } from '../store/useGameStore';
import { BackpackItem } from '../types/player';

const CATEGORY_META: Record<
  BackpackItem['category'],
  { label: string; icon: React.ComponentType<{ className?: string }>; tone: string }
> = {
  weapon: { label: '武器', icon: Crosshair, tone: 'text-rose-300 bg-rose-500/15 border-rose-400/40' },
  key: { label: '鑰匙', icon: KeyRound, tone: 'text-amber-300 bg-amber-500/15 border-amber-400/35' },
  card: { label: '證件', icon: CreditCard, tone: 'text-sky-300 bg-sky-500/15 border-sky-400/35' },
  supply: { label: '補給', icon: Heart, tone: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35' },
  tool: { label: '工具', icon: Wrench, tone: 'text-purple-300 bg-purple-500/15 border-purple-400/35' },
};

/**
 * GTA-Style Dark Translucent Backpack / Inventory Overlay (Opened via [B] key).
 * - Unlimited slots & no weight restriction!
 * - Includes dedicated Weapons (武器) category tab with equip toggle.
 */
export const BackpackModal: React.FC = () => {
  const show = useGameStore((s) => s.showBackpackModal);
  const setShow = useGameStore((s) => s.setShowBackpackModal);
  const items = useGameStore((s) => s.backpackItems);
  const vitals = useGameStore((s) => s.vitals);
  const compassBalance = useGameStore((s) => s.compassBalance);
  const useBackpackItem = useGameStore((s) => s.useBackpackItem);
  const equipBackpackItem = useGameStore((s) => s.equipBackpackItem);

  const [filter, setFilter] = useState<'all' | BackpackItem['category']>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  if (!show) return null;

  const filtered = filter === 'all' ? items : items.filter((it) => it.category === filter);
  const selected =
    filtered.find((it) => it.id === selectedId) ||
    items.find((it) => it.id === selectedId) ||
    filtered[0] ||
    null;

  return (
    <div
      onClick={() => setShow(false)}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-xl bg-[#0a0e16]/95 border border-white/15 shadow-[0_30px_80px_rgba(0,0,0,0.9)] overflow-hidden text-white"
      >
        {/* GTA Header (No slot/weight limits!) */}
        <div className="px-5 py-3.5 bg-black/75 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Backpack className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-black tracking-wider uppercase">個人背包 · INVENTORY</h2>
              <p className="text-[10.5px] text-zinc-400 font-mono">
                共 {items.length} 項物品 · 按 [B] 關閉
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono text-sm font-black text-emerald-400">
              ${vitals.money.toLocaleString()}
            </span>
            <button
              onClick={() => setShow(false)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-300 hover:text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Category Tabs (with Weapons Tab!) */}
        <div className="px-5 py-2.5 bg-black/40 border-b border-white/10 flex flex-wrap items-center gap-1.5 text-xs">
          {([
            ['all', '全部'],
            ['weapon', '武器'],
            ['supply', '補給品'],
            ['key', '鑰匙'],
            ['card', '證件與卡片'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={`px-3 py-1 rounded font-bold transition ${
                filter === id
                  ? id === 'weapon'
                    ? 'bg-rose-500 text-white'
                    : 'bg-white text-black'
                  : 'bg-white/5 text-zinc-400 hover:text-white hover:bg-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Grid + Detail Split */}
        <div className="grid grid-cols-1 sm:grid-cols-12 min-h-[320px] max-h-[64vh]">
          {/* Left Items List Grid (Unlimited scrolling list, zero slot limit boxes!) */}
          <div className="sm:col-span-7 p-4 overflow-y-auto grid grid-cols-3 sm:grid-cols-4 gap-2 content-start border-b sm:border-b-0 sm:border-r border-white/10">
            {filtered.length === 0 ? (
              <div className="col-span-full py-12 text-center text-xs text-zinc-500">
                此分類目前沒有物品
              </div>
            ) : (
              filtered.map((item) => {
                const meta = CATEGORY_META[item.category];
                const Icon = item.effectKind === 'stamina' ? Zap : meta.icon;
                const isSelected = selected?.id === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    className={`relative aspect-square rounded-lg border p-2 flex flex-col items-center justify-center gap-1.5 transition ${
                      isSelected
                        ? 'bg-white/15 border-white shadow-[0_0_16px_rgba(255,255,255,0.2)]'
                        : 'bg-white/[0.04] border-white/10 hover:bg-white/10 hover:border-white/30'
                    }`}
                  >
                    <div className={`w-8 h-8 rounded-lg border flex items-center justify-center ${meta.tone}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] font-semibold text-zinc-200 truncate w-full text-center">
                      {item.nameZh}
                    </span>
                    {item.equipped && (
                      <span className="absolute top-1 left-1 text-[8.5px] font-black text-black bg-emerald-400 px-1 rounded leading-tight">
                        裝備
                      </span>
                    )}
                    {item.quantity > 1 && (
                      <span className="absolute top-1 right-1 text-[10px] font-mono font-black text-white bg-black/75 px-1 rounded leading-tight">
                        x{item.quantity}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Right Item Inspector */}
          <div className="sm:col-span-5 p-4 flex flex-col justify-between bg-black/35">
            {selected ? (
              <>
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded border ${CATEGORY_META[selected.category].tone}`}
                    >
                      {CATEGORY_META[selected.category].label}
                    </span>
                    <span className="text-[11px] font-mono text-zinc-400">
                      數量 x{selected.quantity}
                    </span>
                  </div>
                  <h3 className="text-base font-black text-white">{selected.nameZh}</h3>
                  <p className="text-xs text-zinc-300 leading-relaxed">{selected.descriptionZh}</p>
                  {selected.id === 'compass_card' && (
                    <div className="p-3 rounded-lg bg-[#005DAA]/35 border border-sky-400/45 flex items-center justify-between">
                      <span className="text-xs font-bold text-sky-200">目前儲值餘額</span>
                      <span className="font-mono text-base font-black text-white">
                        ${compassBalance.toFixed(2)} CAD
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-4 space-y-2">
                  {selected.category === 'weapon' ? (
                    <button
                      onClick={() => equipBackpackItem(selected.id)}
                      disabled={selected.equipped}
                      className={`w-full py-2.5 rounded-lg font-black text-xs flex items-center justify-center gap-1.5 transition ${
                        selected.equipped
                          ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 cursor-default'
                          : 'bg-rose-500 hover:bg-rose-400 text-white'
                      }`}
                    >
                      {selected.equipped ? (
                        <>
                          <Check className="w-4 h-4" />
                          <span>目前已裝備</span>
                        </>
                      ) : (
                        <>
                          <Crosshair className="w-4 h-4" />
                          <span>裝備此武器</span>
                        </>
                      )}
                    </button>
                  ) : selected.usable ? (
                    <button
                      onClick={() => useBackpackItem(selected.id)}
                      className="w-full py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 transition"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>立即使用</span>
                    </button>
                  ) : (
                    <div className="w-full py-2 rounded-lg bg-white/5 border border-white/10 text-center text-[11px] text-zinc-400">
                      隨身攜帶物品（自動生效）
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
                選擇物品查看詳情
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
