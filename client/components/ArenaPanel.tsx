import React, { useState } from 'react';
import {
  FastForward,
  Flag,
  Newspaper,
  RotateCcw,
  Skull,
  Trophy,
  ExternalLink
} from 'lucide-react';
import {
  MacroSnapshot,
  SymbolId,
  TIMEFRAMES,
  TIMEFRAME_LABELS,
  Timeframe,
  TournamentOverview
} from '../../shared/types';
import { formatPrice } from '../lib/api';

interface Props {
  symbol: SymbolId;
  overview: TournamentOverview | null;
  macro: MacroSnapshot;
  onAdvanceRound: (symbol: SymbolId, tf: Timeframe) => Promise<void>;
  onResetAll: () => Promise<void>;
}

export const ArenaPanel: React.FC<Props> = ({
  symbol,
  overview,
  macro,
  onAdvanceRound,
  onResetAll
}) => {
  const [selectedTf, setSelectedTf] = useState<Timeframe>('5m');
  const [busy, setBusy] = useState(false);

  if (!overview) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#111827] p-10 text-center text-slate-400">
        正在加载后台多轮模拟盘赛马数据...
      </div>
    );
  }

  const bucket = overview.buckets.find((b) => b.symbol === symbol && b.timeframe === selectedTf);

  const handleAdvance = async () => {
    setBusy(true);
    try {
      await onAdvanceRound(symbol, selectedTf);
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm('确定要清空所有模拟盘战绩并重新开始第 1 大轮筛选吗？')) return;
    setBusy(true);
    try {
      await onResetAll();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 顶部赛制说明 + 全局计数 */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">后台累计模拟成交笔数</div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold text-white">
            {overview.totalSimulatedTrades.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-emerald-400">使用欧易实时行情全自动撮合</div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">累计完成小轮赛马</div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold text-cyan-300">
            {overview.totalMinorRoundsCompleted} 轮
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            每满 {overview.roundsPerMajorCycle} 小轮 = 1 大轮正式淘汰
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">已正式淘汰策略次数</div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold text-rose-400">
            {overview.totalEliminations} 次
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            每周期最低保留前 {overview.minSurvivors} 强冠军团
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">多轮累计淘汰规则（后台静默运行）</div>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">
            每小轮仅记最后一名 1 张黄牌，不误杀；满 10 小轮后，累计黄牌最多者才真正出局。
          </p>
        </div>
      </section>

      {/* 周期切换与操作栏 */}
      <section className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {TIMEFRAMES.map((tf) => {
              const b = overview.buckets.find((x) => x.symbol === symbol && x.timeframe === tf);
              const active = selectedTf === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setSelectedTf(tf)}
                  className={`cursor-pointer rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                    active
                      ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  <span>{TIMEFRAME_LABELS[tf]}</span>
                  {b && (
                    <span className="tabular-nums ml-1.5 text-[10px] text-slate-400">
                      ({b.activeCount}活)
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleAdvance}
              className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-50"
            >
              <FastForward className="h-3.5 w-3.5" />
              结算当前 1 小轮（演示验证）
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleReset}
              className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置赛马
            </button>
          </div>
        </div>

        {/* 本周期大轮进度条 */}
        {bucket && (
          <div className="mt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-amber-400" />
                <span className="font-bold text-white">
                  {symbol} {bucket.timeframeLabel} · 第 {bucket.majorCycle} 大轮
                </span>
                <span className="rounded-md bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-300">
                  当前冠军：{bucket.championStrategyName}
                </span>
              </div>
              <span className="tabular-nums text-slate-300">
                本大轮进度：<strong>{bucket.minorRound}</strong> / {bucket.roundsPerMajorCycle} 小轮
                （满 {bucket.roundsPerMajorCycle} 轮真淘汰黄牌最多者）
              </span>
            </div>

            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all duration-300"
                style={{ width: `${(bucket.minorRound / bucket.roundsPerMajorCycle) * 100}%` }}
              />
            </div>

            {/* 策略排行榜表 */}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2.5 pr-3">排名</th>
                    <th className="py-2.5 pr-3">策略名称（GitHub 开源源）</th>
                    <th className="py-2.5 pr-3">状态</th>
                    <th className="py-2.5 pr-3">本大轮末位黄牌</th>
                    <th className="py-2.5 pr-3">累计模拟收益</th>
                    <th className="py-2.5 pr-3">胜率 / 笔数</th>
                    <th className="py-2.5 pr-3">最大回撤</th>
                    <th className="py-2.5 pr-3">当前实时持仓</th>
                    <th className="py-2.5 text-right">综合评分</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {bucket.strategies.map((st, idx) => {
                    const isElim = st.status === 'ELIMINATED';
                    return (
                      <tr
                        key={st.strategyId}
                        className={isElim ? 'bg-slate-950/40 opacity-50' : 'hover:bg-slate-900/50'}
                      >
                        <td className="tabular-nums py-3 pr-3 font-bold text-slate-300">
                          {isElim ? '—' : idx === 0 ? '🏆 1' : idx + 1}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-bold text-slate-100">{st.strategyName}</div>
                          <div className="text-[11px] text-slate-500">
                            {st.sourceRepo} · {st.styleTag}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          {isElim ? (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-400">
                              <Skull className="h-3 w-3" />
                              第 {st.eliminatedAtCycle} 轮淘汰
                            </span>
                          ) : (
                            <span className="inline-flex whitespace-nowrap rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] sm:px-2 sm:text-[11px] font-semibold text-emerald-300">
                              <span className="sm:hidden">赛马中</span><span className="hidden sm:inline">存活赛马中</span>
                            </span>
                          )}
                        </td>
                        <td className="tabular-nums py-3 pr-3">
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-bold ${
                              st.bottomStrikes >= 3
                                ? 'bg-rose-500/20 text-rose-300'
                                : st.bottomStrikes >= 1
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            <Flag className="h-3 w-3" />
                            {st.bottomStrikes} 次
                          </span>
                        </td>
                        <td
                          className={`tabular-nums py-3 pr-3 font-bold ${
                            st.totalPnlPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {st.totalPnlPct >= 0 ? '+' : ''}
                          {st.totalPnlPct.toFixed(2)}%
                        </td>
                        <td className="tabular-nums py-3 pr-3 text-slate-300">
                          {st.winRate.toFixed(1)}% ({st.tradesCount}笔)
                        </td>
                        <td className="tabular-nums py-3 pr-3 text-slate-400">
                          -{st.maxDrawdownPct.toFixed(2)}%
                        </td>
                        <td className="tabular-nums py-3 pr-3">
                          {st.openPosition ? (
                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                st.openPosition.side === 'LONG'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {st.openPosition.side === 'LONG' ? '多' : '空'} @{' '}
                              {formatPrice(st.openPosition.entryPrice, symbol)} (
                              {st.openPosition.unrealizedPnlPct >= 0 ? '+' : ''}
                              {st.openPosition.unrealizedPnlPct}%)
                            </span>
                          ) : (
                            <span className="text-slate-500">空仓等待信号</span>
                          )}
                        </td>
                        <td className="tabular-nums py-3 text-right font-bold text-cyan-300">
                          {st.compositeScore.toFixed(1)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* 底部两栏：淘汰记录 & 实时全球快讯/汇率详情 */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <h3 className="text-sm font-bold text-white">大轮淘汰记录 & 最近小轮黄牌</h3>
          <div className="mt-3 space-y-2">
            {bucket && bucket.eliminationLog.length > 0 ? (
              bucket.eliminationLog.map((el, i) => (
                <div
                  key={`${el.majorCycle}-${i}`}
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200"
                >
                  <div className="font-bold">
                    第 {el.majorCycle} 大轮淘汰：{el.eliminatedStrategyName}
                  </div>
                  <div className="mt-0.5 text-rose-300/80">{el.reasonCn}</div>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 text-xs text-slate-400">
                本周期尚未跑满第 1 个 10 小轮，满 10 小轮后将自动淘汰累计黄牌最多者。
              </div>
            )}

            {bucket?.recentMinorHistory.slice(0, 6).map((m, idx) => (
              <div
                key={`${m.majorCycle}-${m.minorRound}-${idx}`}
                className="flex items-center justify-between rounded-xl border border-slate-800/70 bg-slate-900/40 px-3 py-2 text-xs"
              >
                <span className="text-slate-400">
                  大轮 {m.majorCycle} · 第 {m.minorRound} 小轮
                </span>
                <span className="text-amber-300">
                  黄牌末位：<strong>{m.bottomStrategyName}</strong> ({m.bottomRoundPnlPct >= 0 ? '+' : ''}
                  {m.bottomRoundPnlPct}%)
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
              <Newspaper className="h-4 w-4 text-cyan-400" />
              实时全球加密快讯与宏观汇率明细
            </h3>
            <span className="tabular-nums text-xs text-slate-400">
              DXY≈{macro.forex.dxyEstimate} · USD/CNY {macro.forex.usdCny.toFixed(3)}
            </span>
          </div>
          <div className="mt-3 max-h-[300px] space-y-2 overflow-y-auto pr-1">
            {macro.news.items.length === 0 ? (
              <div className="text-xs text-slate-400">暂无快讯条目，后台正在同步国际新闻源...</div>
            ) : (
              macro.news.items.slice(0, 10).map((item, idx) => (
                <a
                  key={idx}
                  href={item.link || '#'}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-start justify-between gap-2 rounded-xl border border-slate-800/70 bg-slate-900/50 p-2.5 text-xs transition hover:border-slate-700"
                >
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 font-medium text-slate-200">{item.title}</div>
                    <div className="mt-1 text-[10px] text-slate-500">{item.source}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        item.sentiment === 'BULLISH'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : item.sentiment === 'BEARISH'
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {item.sentiment === 'BULLISH' ? '利好' : item.sentiment === 'BEARISH' ? '利空' : '中性'}
                    </span>
                    <ExternalLink className="h-3 w-3 text-slate-500" />
                  </div>
                </a>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
