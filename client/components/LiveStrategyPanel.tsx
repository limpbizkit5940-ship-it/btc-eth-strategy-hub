import React from 'react';
import { ArrowDownRight, ArrowUpRight, Crown, PauseCircle } from 'lucide-react';
import type { ArenaChampionStrategy, CurrentPriceStrategy, Direction, SymbolId } from '../../shared/types';
import { formatPrice } from '../lib/api';
import { StrategyControlBar } from './StrategyControlBar';

const formatTime = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
});
const dirName = (direction: Direction) => direction === 'LONG' ? '做多' : direction === 'SHORT' ? '做空' : '观望';
function DirectionBadge({ direction, unavailable }: { direction: Direction; unavailable?: string }) {
  const color = unavailable ? 'bg-slate-800 text-slate-300' : direction === 'LONG' ? 'bg-emerald-500 text-slate-950' : direction === 'SHORT' ? 'bg-rose-500 text-white' : 'bg-amber-500/20 text-amber-300';
  const Icon = direction === 'LONG' ? ArrowUpRight : direction === 'SHORT' ? ArrowDownRight : PauseCircle;
  return <span className={'inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-extrabold ' + color}>
    <Icon className="h-3 w-3 stroke-[2.8]" />{unavailable ?? dirName(direction)}
  </span>;
}

export function LiveStrategyPanel({
  symbol,
  leverage,
  onLeverageChange,
  onGenerate,
  snapshot,
  champions,
  championsAt,
  swappedTimeframes = [],
  pending,
  error
}: {
  symbol: SymbolId;
  leverage: number;
  onLeverageChange: (value: number) => void;
  onGenerate: () => void;
  snapshot: CurrentPriceStrategy | null;
  champions: ArenaChampionStrategy[];
  championsAt?: number;
  swappedTimeframes?: string[];
  pending: boolean;
  error: boolean;
}) {
  const price = snapshot?.status === 'NO_QUOTE' ? null : (snapshot?.price ?? null);
  const referencePrice = price !== null && Number.isFinite(price) && price > 0 ? price : null;
  const championQuoteTime = championsAt ? champions.find(row => row.quotedAt !== null && row.quotedAt !== undefined)?.quotedAt : null;
  return (
    <aside aria-label="当前价格与冠军策略" className="min-w-0 space-y-2.5 rounded-xl border border-slate-800/90 bg-[#111827]/95 p-3 xl:h-full">
      <section aria-label="当下价格策略">
        <StrategyControlBar
          title="当下价格策略"
          hint=""
          leverage={leverage}
          onLeverageChange={onLeverageChange}
          onGenerate={onGenerate}
          loading={pending}
          lastGeneratedAt={snapshot?.generatedAt}
        />
        {error && <p role="alert" className="mt-2 text-[11px] text-rose-300">这次生成失败，没有新快照。可重试。</p>}
        {!snapshot && !error && (
          <p className="mt-2 text-[11px] text-slate-400">
            {pending ? '正在按当前杠杆自动计算当下价格策略...' : '暂无当下价格策略快照。'}
          </p>
        )}
        {snapshot && (
          <div className="mt-2 space-y-1.5 rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-2 text-[10px] text-slate-300">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <dl>
                <dt className="text-[11px] font-semibold text-slate-300">参考进场价</dt>
                <dd className="text-base font-bold tabular-nums text-white">
                  {referencePrice === null ? '—' : formatPrice(referencePrice, symbol) + ' USDT'}
                </dd>
              </dl>
              <DirectionBadge direction={snapshot.direction} unavailable={snapshot.status === 'READY' ? undefined : '无方向'} />
            </div>
            <p className="tabular-nums text-slate-400">生成时杠杆 {snapshot.leverage}x · {formatTime.format(snapshot.generatedAt)}
              {snapshot.quotedAt ? ' · 报价 ' + formatTime.format(snapshot.quotedAt) : ''}
            </p>
            {referencePrice !== null && snapshot.status === 'READY' && snapshot.stopLoss !== null && (
              <dl className="grid grid-cols-2 gap-1.5 tabular-nums">
                <div className="rounded bg-rose-500/[0.08] px-1.5 py-1"><dt className="text-[9px] text-rose-300/80">止损</dt><dd className="font-bold text-rose-300">{formatPrice(snapshot.stopLoss, symbol)}</dd></div>
                {snapshot.takeProfits.map(p => (
                  <div key={p.label} className="rounded bg-emerald-500/[0.08] px-1.5 py-1"><dt className="text-[9px] text-emerald-300/80">{p.label}</dt><dd className="font-bold text-emerald-300">{formatPrice(p.price, symbol)}</dd></div>
                ))}
              </dl>
            )}
            {referencePrice === null ? <p role="status" className="text-amber-200">未取得有效的新鲜报价，无法给出参考进场价。请再点「一键生成」。</p> :
              snapshot.status !== 'READY' ? <p className="text-amber-200">报价已锁定；策略数据不足，不显示止损或止盈。</p> :
              snapshot.directionSource === 'CYCLE_NET' || snapshot.directionSource === 'CLOSED_EMA' ? <p className="text-amber-200"><strong>信号较弱</strong> · {snapshot.reasonCn}</p> :
              <p className="text-slate-400">仅供模拟研究。</p>}
          </div>
        )}
      </section>
      <section aria-label="赛马场冠军策略" className="border-t border-slate-800 pt-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-1">
          <h2 className="text-xs font-extrabold text-white">赛马场冠军策略</h2>
          {championQuoteTime && <span className="tabular-nums text-[10px] text-slate-400">共同报价 {formatTime.format(championQuoteTime)}</span>}
        </div>
        <p className="mt-1 text-[10px] text-slate-400">自动同步各期榜首（换冠自动替换）；未给方向时按本周期已收盘趋势补算。</p>
        {champions.length === 0 ? (
          <p className="mt-2 text-[11px] text-slate-400">暂未取得冠军列表。</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {champions.map(row => {
              const justSwapped = swappedTimeframes.includes(row.timeframe);
              return (
              <li
                key={row.timeframe}
                data-timeframe={row.timeframe}
                className={`rounded-lg border px-2.5 py-2 text-[10px] text-slate-300 transition ${
                  justSwapped ? 'border-amber-400/80 bg-amber-500/[0.08]' : 'border-slate-800/80 bg-slate-900/70'
                }`}
              >
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className="shrink-0 font-semibold text-cyan-200">{row.timeframeLabel}</span>
                  <strong className="flex min-w-0 items-center gap-0.5 break-words text-amber-300/90"><Crown className="h-2.5 w-2.5 shrink-0" />{row.strategyName ?? '尚无有效冠军'}</strong>
                  {justSwapped && <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-200">已换新榜首</span>}
                  {championsAt && row.strategyName && <DirectionBadge direction={row.direction} unavailable={row.direction !== 'WAIT' ? undefined : row.status === 'WAIT' ? '冠军未给方向' : '数据不足'} />}
                </div>
                {championsAt && (
                  <dl className="mt-1.5 grid grid-cols-3 gap-1 tabular-nums">
                    <div className="rounded bg-slate-950/70 px-1.5 py-1">
                      <dt className="text-[9px] text-slate-400">参考进场价</dt>
                      <dd className="font-bold text-white">{typeof row.referenceEntryPrice === 'number' ? formatPrice(row.referenceEntryPrice, symbol) : '—'}</dd>
                    </div>
                    {row.status === 'READY' && row.stopLoss !== null && row.takeProfit !== null && <>
                      <div className="rounded bg-rose-500/[0.08] px-1.5 py-1"><dt className="text-[9px] text-rose-300/80">止损</dt><dd className="font-bold text-rose-300">{formatPrice(row.stopLoss, symbol)}</dd></div>
                      <div className="rounded bg-emerald-500/[0.08] px-1.5 py-1"><dt className="text-[9px] text-emerald-300/80">止盈</dt><dd className="font-bold text-emerald-300">{formatPrice(row.takeProfit, symbol)}</dd></div>
                    </>}
                  </dl>
                )}
                {championsAt && row.directionSource === 'CLOSED_TREND' && <p className="mt-1 text-amber-200" title={row.fallbackBasis}>信号较弱 · 周期趋势补算</p>}
                {championsAt && row.status === 'NO_DATA' && row.direction !== 'WAIT' && <p className="mt-1 text-amber-200">保留方向，暂无有效止损或止盈。</p>}
              </li>
              );
            })}
          </ul>
        )}
      </section>
    </aside>
  );
}
