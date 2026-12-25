import React from 'react';
import { AlertTriangle, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { SymbolId } from '../../shared/types';

interface Props {
  symbol: SymbolId;
  leverage: number;
  onLeverageChange: (lev: number) => void;
  onGenerate: () => void;
  loading: boolean;
  lastGeneratedAt?: number;
  overallSummaryCn?: string;
}

const PRESET_LEVERAGES = [3, 5, 10, 20, 35, 50, 75, 100];

function getRiskMeta(lev: number) {
  if (lev <= 5) {
    return {
      label: '低倍稳健波段',
      badgeCls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
      hint: '宽止损拿大趋势，适合 1H / 4H / 1D 稳健持仓',
      Icon: ShieldCheck
    };
  }
  if (lev <= 20) {
    return {
      label: '中倍顺势合约',
      badgeCls: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
      hint: '收益与容错均衡，自动按周期匹配标准止损与三段止盈',
      Icon: ShieldCheck
    };
  }
  if (lev <= 50) {
    return {
      label: '高倍短线风控',
      badgeCls: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
      hint: '已自动压窄止损至强平安全线内，优先挂回调限价单',
      Icon: AlertTriangle
    };
  }
  return {
    label: '超高杠杆狙击',
    badgeCls: 'border-rose-500/50 bg-rose-500/15 text-rose-300',
    hint: `${lev}x 反向波动约 ${(92 / lev).toFixed(2)}% 逼近强平！自动切换超窄止损狙击位，强烈建议轻仓 ≤2%`,
    Icon: AlertTriangle
  };
}

export const LeverageBar: React.FC<Props> = ({
  symbol,
  leverage,
  onLeverageChange,
  onGenerate,
  loading,
  lastGeneratedAt,
  overallSummaryCn
}) => {
  const risk = getRiskMeta(leverage);
  const RiskIcon = risk.Icon;

  return (
    <section className="rounded-xl border border-slate-800/90 bg-gradient-to-r from-[#111827] via-[#131d31] to-[#10192b] px-4 py-3 shadow-lg shadow-black/20">
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        {/* 左侧杠杆紧凑选择条 */}
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-300">杠杆</span>
            <span className="tabular-nums rounded-md bg-slate-800 px-2 py-0.5 text-sm font-extrabold text-cyan-300">
              {leverage}x
            </span>
            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${risk.badgeCls}`}>
              <RiskIcon className="h-3 w-3" />
              {risk.label}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {PRESET_LEVERAGES.map((preset) => {
              const active = leverage === preset;
              const isHigh = preset >= 50;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onLeverageChange(preset)}
                  className={`tabular-nums cursor-pointer rounded-lg border px-2 py-1 text-[11px] font-bold transition-all ${
                    active
                      ? isHigh
                        ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                        : 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                      : 'border-slate-700/80 bg-slate-900/70 text-slate-400 hover:border-slate-600 hover:text-white'
                  }`}
                >
                  {preset}x
                </button>
              );
            })}
          </div>

          <div className="flex min-w-[110px] max-w-[160px] flex-1 items-center">
            <input
              type="range"
              min={1}
              max={100}
              value={leverage}
              onChange={(e) => onLeverageChange(Number(e.target.value))}
              aria-label="自定义杠杆倍数"
              className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-cyan-400"
            />
          </div>
        </div>

        {/* 右侧紧凑利落的一键生成按钮 */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onGenerate}
            disabled={loading}
            className="group flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow-md shadow-emerald-500/20 transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-70 sm:text-sm"
          >
            <Zap className={`h-4 w-4 fill-slate-950 ${loading ? 'animate-pulse' : ''}`} />
            <span>{loading ? '计算中...' : `一键生成 ${symbol} 策略 (${leverage}x)`}</span>
          </button>
        </div>
      </div>

      {/* 底部极简一行：风控提示 + 综合结论 */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2 text-[11px]">
        <span className="text-slate-400">{risk.hint}</span>
        {overallSummaryCn && (
          <span className="flex items-center gap-1 text-slate-300">
            <Sparkles className="h-3 w-3 shrink-0 text-cyan-400" />
            <span>{overallSummaryCn}</span>
            {lastGeneratedAt && (
              <span className="tabular-nums text-slate-500">
                · {new Date(lastGeneratedAt).toLocaleTimeString('zh-CN', { hour12: false })}
              </span>
            )}
          </span>
        )}
      </div>
    </section>
  );
};
