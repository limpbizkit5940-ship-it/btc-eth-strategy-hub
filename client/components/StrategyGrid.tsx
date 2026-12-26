import React, { useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Copy,
  Crown,
  PauseCircle
} from 'lucide-react';
import { StrategySignalCard, SymbolId, Timeframe } from '../../shared/types';
import { formatPrice } from '../lib/api';
import { StrategyControlBar } from './StrategyControlBar';

interface Props {
  symbol: SymbolId;
  leverage: number;
  onLeverageChange: (lev: number) => void;
  onGenerate: () => void;
  loading: boolean;
  cards: StrategySignalCard[];
  selectedTimeframe: Timeframe;
  onSelectTimeframe: (tf: Timeframe) => void;
  lastGeneratedAt?: number;
}

export const StrategyGrid: React.FC<Props> = ({
  symbol,
  leverage,
  onLeverageChange,
  onGenerate,
  loading,
  cards,
  selectedTimeframe,
  onSelectTimeframe,
  lastGeneratedAt
}) => {
  const [copiedTf, setCopiedTf] = useState<string | null>(null);

  const handleCopy = (e: React.MouseEvent, card: StrategySignalCard) => {
    e.stopPropagation();
    const sym = card.symbol;
    let text: string;
    if (card.direction === 'WAIT') {
      text = [
        `【${sym} ${card.timeframeLabel} · ${card.leverage}x】方向: ${card.directionCn}`,
        `当前建议观望，暂不开仓（无进场/止损/止盈/强平点位）`,
        `说明: ${card.reasonCn}`,
        `冠军: ${card.championStrategyName}`
      ].join('\n');
    } else {
      const tpText = card.takeProfits
        .map((t) => `${t.label}: ${formatPrice(t.price, sym)} (+${t.leveragedGainPct}% / 现货${t.pct}%)`)
        .join(' | ');
      text = [
        `【${sym} ${card.timeframeLabel} · ${card.leverage}x】方向: ${card.directionCn}`,
        `进场: ${formatPrice(card.entryPrice, sym)} | 止损: ${formatPrice(card.stopLoss, sym)} (-${card.leveragedLossPct}% / 现货${card.stopLossPct}%)`,
        `止盈: ${tpText}`,
        `强平参考: ${formatPrice(card.liquidationPrice, sym)} | 仓位≤${card.recommendedPositionPct}%`,
        `冠军: ${card.championStrategyName}`
      ].join('\n');
    }

    void navigator.clipboard.writeText(text);
    setCopiedTf(card.timeframe);
    setTimeout(() => setCopiedTf(null), 1500);
  };

  return (
    <aside className="flex h-full flex-col rounded-xl border border-slate-800/90 bg-[#111827]/95 p-3">
      {/* 顶部极简控制条：杠杆选择 + 小巧一键生成按钮 */}
      <StrategyControlBar
        title="全周期策略"
        hint="点任意周期可在左侧 K 线叠加点位线"
        leverage={leverage}
        onLeverageChange={onLeverageChange}
        onGenerate={onGenerate}
        loading={loading}
        lastGeneratedAt={lastGeneratedAt}
      />
      {/* 竖排超紧凑 6 周期策略列表 */}
      <div className="mt-2 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
        {cards.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
            点击上方「一键生成」获取 {symbol} 全周期策略
          </div>
        ) : (
          cards.map((card) => {
            const isLong = card.direction === 'LONG';
            const isShort = card.direction === 'SHORT';
            const isWait = card.direction === 'WAIT';
            const isSelected = card.timeframe === selectedTimeframe;
            const sym = card.symbol;

            const dirBadge = isLong
              ? 'bg-emerald-500 text-slate-950'
              : isShort
                ? 'bg-rose-500 text-white'
                : 'bg-amber-500/20 text-amber-300';

            return (
              <div
                key={card.timeframe}
                role="button"
                tabIndex={0}
                onClick={() => onSelectTimeframe(card.timeframe)}
                onKeyDown={(e) => e.key === 'Enter' && onSelectTimeframe(card.timeframe)}
                className={`cursor-pointer rounded-lg border px-2.5 py-2 transition-all ${
                  isSelected
                    ? 'border-cyan-500/70 bg-cyan-500/[0.08]'
                    : 'border-slate-800/80 bg-slate-900/70 hover:border-slate-700'
                }`}
              >
                {/* 第一行：周期 + 方向 + 冠军名 + 置信度 + 复制 */}
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 text-xs font-extrabold text-white">{card.timeframeLabel}</span>
                    <span
                      className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-extrabold ${dirBadge}`}
                    >
                      {isLong ? (
                        <ArrowUpRight className="h-3 w-3 stroke-[2.8]" />
                      ) : isShort ? (
                        <ArrowDownRight className="h-3 w-3 stroke-[2.8]" />
                      ) : (
                        <PauseCircle className="h-3 w-3" />
                      )}
                      {card.directionCn}
                    </span>
                    <span className="flex min-w-0 items-center gap-0.5 truncate text-[10px] text-amber-300/90">
                      <Crown className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate">{card.championStrategyName}</span>
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <span className="tabular-nums text-[10px] text-slate-400">置信度 {card.confidence}%</span>
                    <button
                      type="button"
                      onClick={(e) => handleCopy(e, card)}
                      title="复制点位"
                      className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      {copiedTf === card.timeframe ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                </div>

                {isWait ? (
                  <div className="mt-1.5 rounded bg-slate-950/60 px-2 py-1.5 text-[10px] leading-relaxed text-amber-200/90">
                    暂不开仓（无进场/止损/止盈/强平价）：{card.reasonCn}
                  </div>
                ) : (
                  <>
                    {/* 第二行：进场 / 止损 / 止盈1 / 止盈2（统一为杠杆后盈亏%，小字标现货波动%） */}
                    <div className="mt-1.5 grid grid-cols-4 gap-1 text-[10px]">
                      <div className="rounded bg-slate-950/70 px-1.5 py-1">
                        <div className="text-[9px] text-slate-500">进场</div>
                        <div className="tabular-nums font-bold text-white">{formatPrice(card.entryPrice, sym)}</div>
                      </div>
                      <div className="rounded bg-rose-500/[0.08] px-1.5 py-1">
                        <div className="text-[9px] leading-tight text-rose-300/85">
                          止损 -{card.leveragedLossPct}%
                          <span className="block text-[8px] font-normal text-rose-300/55">
                            (现货{card.stopLossPct}%)
                          </span>
                        </div>
                        <div className="tabular-nums font-bold text-rose-400">{formatPrice(card.stopLoss, sym)}</div>
                      </div>
                      <div className="rounded bg-emerald-500/[0.08] px-1.5 py-1">
                        <div className="text-[9px] leading-tight text-emerald-300/85">
                          盈1 +{card.takeProfits[0]?.leveragedGainPct ?? 0}%
                          {card.takeProfits[0] && (
                            <span className="block text-[8px] font-normal text-emerald-300/55">
                              (现货{card.takeProfits[0].pct}%)
                            </span>
                          )}
                        </div>
                        <div className="tabular-nums font-bold text-emerald-300">
                          {card.takeProfits[0] ? formatPrice(card.takeProfits[0].price, sym) : '--'}
                        </div>
                      </div>
                      <div className="rounded bg-emerald-500/[0.05] px-1.5 py-1">
                        <div className="text-[9px] leading-tight text-emerald-300/75">
                          盈2 +{card.takeProfits[1]?.leveragedGainPct ?? 0}%
                          {card.takeProfits[1] && (
                            <span className="block text-[8px] font-normal text-emerald-300/50">
                              (现货{card.takeProfits[1].pct}%)
                            </span>
                          )}
                        </div>
                        <div className="tabular-nums font-bold text-emerald-400">
                          {card.takeProfits[1] ? formatPrice(card.takeProfits[1].price, sym) : '--'}
                        </div>
                      </div>
                    </div>

                    {/* 第三行：极简风控小字 */}
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                      <span className="tabular-nums">
                        强平 <strong className="text-slate-300">{formatPrice(card.liquidationPrice, sym)}</strong> · 仓位≤
                        <strong className="text-cyan-300">{card.recommendedPositionPct}%</strong>
                      </span>
                      <span className="tabular-nums text-slate-500">
                        盈3 {card.takeProfits[2] ? formatPrice(card.takeProfits[2].price, sym) : '--'}
                      </span>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
