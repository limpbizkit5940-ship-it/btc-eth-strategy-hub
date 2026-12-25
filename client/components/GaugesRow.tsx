import React from 'react';
import { Globe2, Newspaper, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import { MacroSnapshot, SymbolId, TechnicalSummary, TickerSnapshot } from '../../shared/types';

interface Props {
  symbol: SymbolId;
  macro: MacroSnapshot;
  technical: TechnicalSummary;
  ticker: TickerSnapshot;
}

/**
 * 通用 180° 半圆指针仪表盘（直接给可视化结果，拒绝枯燥报表）
 */
function SemiGauge({
  value,
  title,
  statusLabel,
  subLabel,
  colorClass,
  idPrefix
}: {
  value: number; // 0..100
  title: string;
  statusLabel: string;
  subLabel: string;
  colorClass: string;
  idPrefix: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  // 0 -> -90deg (左), 50 -> 0deg (上), 100 -> +90deg (右)
  const angleDeg = -90 + (clamped / 100) * 180;

  return (
    <div className="flex flex-col items-center">
      <div className="text-[11px] font-medium text-slate-400">{title}</div>
      <div className="relative mt-0.5 flex h-[84px] w-[162px] items-end justify-center">
        <svg viewBox="0 0 220 125" className="h-full w-full overflow-visible">
          <defs>
            <linearGradient id={`${idPrefix}-grad`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#f43f5e" />
              <stop offset="28%" stopColor="#f97316" />
              <stop offset="50%" stopColor="#eab308" />
              <stop offset="75%" stopColor="#22c55e" />
              <stop offset="100%" stopColor="#10b981" />
            </linearGradient>
          </defs>
          {/* 背景轨道 */}
          <path
            d="M 22 108 A 88 88 0 0 1 198 108"
            fill="none"
            stroke="#1e293b"
            strokeWidth="16"
            strokeLinecap="round"
          />
          {/* 彩色弧段 */}
          <path
            d="M 22 108 A 88 88 0 0 1 198 108"
            fill="none"
            stroke={`url(#${idPrefix}-grad)`}
            strokeWidth="16"
            strokeLinecap="round"
            opacity="0.92"
          />
          {/* 指针 */}
          <g transform={`translate(110, 108) rotate(${angleDeg})`}>
            <polygon points="-4,0 4,0 0,-74" fill="#f8fafc" />
            <circle cx="0" cy="0" r="7" fill="#0f172a" stroke="#f8fafc" strokeWidth="3" />
          </g>
          {/* 左右端点标签 */}
          <text x="16" y="123" fill="#94a3b8" fontSize="10" textAnchor="start">
            极空/恐慌
          </text>
          <text x="204" y="123" fill="#94a3b8" fontSize="10" textAnchor="end">
            极多/贪婪
          </text>
        </svg>
      </div>
      <div className="mt-0.5 flex items-baseline gap-1.5">
        <span className={`text-base font-bold tracking-tight ${colorClass}`}>{statusLabel}</span>
        <span className="tabular-nums text-xs font-semibold text-slate-400">{clamped}/100</span>
      </div>
      <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-400">{subLabel}</p>
    </div>
  );
}

function LightBadge({ status, text }: { status: 'BUY' | 'NEUTRAL' | 'SELL'; text: string }) {
  const styles =
    status === 'BUY'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
      : status === 'SELL'
        ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
        : 'border-slate-700 bg-slate-800/70 text-slate-300';
  const dot =
    status === 'BUY' ? 'bg-emerald-400' : status === 'SELL' ? 'bg-rose-400' : 'bg-amber-400';

  return (
    <div className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${styles}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      <span className="truncate font-medium">{text}</span>
    </div>
  );
}

export const GaugesRow: React.FC<Props> = ({ symbol, macro, technical, ticker }) => {
  const fngVal = macro.fearGreed.value;
  const fngColor =
    fngVal <= 25
      ? 'text-rose-400'
      : fngVal <= 45
        ? 'text-orange-400'
        : fngVal <= 60
          ? 'text-amber-300'
          : 'text-emerald-400';

  const techColor =
    technical.score >= 58
      ? 'text-emerald-400'
      : technical.score <= 42
        ? 'text-rose-400'
        : 'text-amber-300';

  const biasConfig =
    macro.globalBias === 'BULLISH'
      ? {
          badge: '全局偏多',
          cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
          Icon: TrendingUp
        }
      : macro.globalBias === 'BEARISH'
        ? {
            badge: '全局承压偏空',
            cls: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
            Icon: TrendingDown
          }
        : {
            badge: '全局震荡中性',
            cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
            Icon: Minus
          };

  const BiasIcon = biasConfig.Icon;
  const fundingLabel =
    ticker.fundingRate < -0.00005
      ? '空头付费（利多）'
      : ticker.fundingRate > 0.00025
        ? '多头拥挤（防回调）'
        : '资金费率健康';
  const fundingStatus: 'BUY' | 'NEUTRAL' | 'SELL' =
    ticker.fundingRate < -0.00005 ? 'BUY' : ticker.fundingRate > 0.00025 ? 'SELL' : 'NEUTRAL';

  return (
    <section className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      {/* 卡片 1：市场恐慌贪婪表 */}
      <div className="rounded-xl border border-slate-800/80 bg-[#111827]/90 p-3.5 lg:col-span-4">
        <SemiGauge
          idPrefix="fng"
          value={fngVal}
          title="全网恐慌与贪婪程度表"
          statusLabel={macro.fearGreed.labelCn}
          subLabel={`昨日指数 ${macro.fearGreed.previousValue} · ${
            fngVal <= 25 ? '极度恐慌区往往酝酿阶段性低吸' : fngVal >= 75 ? '市场过热谨防追高插针' : '市场情绪处于正常区间'
          }`}
          colorClass={fngColor}
        />
      </div>

      {/* 卡片 2：常用技术指标综合可视化仪表盘 */}
      <div className="rounded-xl border border-slate-800/80 bg-[#111827]/90 p-3.5 lg:col-span-4">
        <SemiGauge
          idPrefix="tech"
          value={technical.score}
          title={`${symbol} 常用技术指标综合仪表盘`}
          statusLabel={technical.ratingCn}
          subLabel={`看多 ${technical.buyCount} · 中性 ${technical.neutralCount} · 看空 ${technical.sellCount}`}
          colorClass={techColor}
        />
        <div className="mt-2 grid grid-cols-2 gap-1">
          {technical.lights.slice(0, 6).map((l) => (
            <LightBadge key={l.name} status={l.status} text={`${l.name}：${l.conclusionCn}`} />
          ))}
        </div>
      </div>

      {/* 卡片 3：全局基本面结论（新闻 + 汇率 + 资金面，直接给结果） */}
      <div className="flex flex-col justify-between rounded-xl border border-slate-800/80 bg-[#111827]/90 p-3.5 lg:col-span-4">
        <div>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-400">全局基本面结论（新闻 · 汇率 · 资金）</span>
            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${biasConfig.cls}`}>
              <BiasIcon className="h-3 w-3" />
              {biasConfig.badge}
            </span>
          </div>

          <p className="mt-2 rounded-lg border border-slate-800 bg-slate-900/80 p-2.5 text-xs leading-relaxed text-slate-200">
            {macro.oneLinerCn}
          </p>
        </div>

        <div className="mt-2 space-y-1.5">
          <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/50 px-2.5 py-1.5 text-[11px]">
            <span className="flex items-center gap-1.5 text-slate-400">
              <Newspaper className="h-3.5 w-3.5 text-cyan-400" />
              国际快讯情绪
            </span>
            <span
              className={`font-semibold ${
                macro.news.sentiment === 'BULLISH'
                  ? 'text-emerald-400'
                  : macro.news.sentiment === 'BEARISH'
                    ? 'text-rose-400'
                    : 'text-amber-300'
              }`}
            >
              {macro.news.sentiment === 'BULLISH' ? '偏利好' : macro.news.sentiment === 'BEARISH' ? '偏利空' : '多空平稳'}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-2 text-xs">
            <span className="flex items-center gap-1.5 text-slate-400">
              <Globe2 className="h-3.5 w-3.5 text-cyan-400" />
              美元强弱 / 汇率
            </span>
            <span
              className={`tabular-nums font-semibold ${
                macro.forex.usdTrend === 'WEAK'
                  ? 'text-emerald-400'
                  : macro.forex.usdTrend === 'STRONG'
                    ? 'text-rose-400'
                    : 'text-slate-200'
              }`}
            >
              {macro.forex.usdTrend === 'WEAK' ? '美元偏弱(利多)' : macro.forex.usdTrend === 'STRONG' ? '美元偏强(承压)' : '汇率平稳'} · 离岸 {macro.forex.usdCny.toFixed(2)}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-2 text-xs">
            <span className="text-slate-400">欧易合约资金面</span>
            <LightBadge status={fundingStatus} text={fundingLabel} />
          </div>
        </div>
      </div>
    </section>
  );
};
