import React, { useEffect, useRef, useState } from 'react';
import { CandlestickChart } from 'lucide-react';
import {
  Candle,
  StrategySignalCard,
  SymbolId,
  TIMEFRAMES,
  TIMEFRAME_LABELS,
  TickerSnapshot,
  Timeframe
} from '../../shared/types';
import { formatPrice } from '../lib/api';

interface Props {
  symbol: SymbolId;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  candles: Candle[];
  ticker: TickerSnapshot;
  activeStrategyCard?: StrategySignalCard | null;
}

function calcEma(values: number[], period: number): number[] {
  const out: number[] = [];
  if (!values.length) return out;
  const k = 2 / (period + 1);
  let prev = values[0];
  out.push(prev);
  for (let i = 1; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

function formatCompactUsd(val: number): string {
  if (!val || !Number.isFinite(val)) return '--';
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(1)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

export const KlinePanel: React.FC<Props> = ({
  symbol,
  timeframe,
  onTimeframeChange,
  candles,
  ticker,
  activeStrategyCard
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [hoverCandle, setHoverCandle] = useState<Candle | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const draw = () => {
      const rect = wrap.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = Math.max(280, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      // 仅更新内部像素缓冲区，绝不回写 style.width/height，避免触发 ResizeObserver 无限拉长
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 背景
      ctx.fillStyle = '#0c1220';
      ctx.fillRect(0, 0, width, height);

      if (!candles.length) {
        ctx.fillStyle = '#64748b';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('正在加载欧易实时 K 线...', width / 2, height / 2);
        return;
      }

      const view = candles.slice(-90);
      const padLeft = 10;
      const padRight = 66;
      const padTop = 16;
      const padBottom = 24;
      const volHeight = Math.floor((height - padTop - padBottom) * 0.18);
      const priceHeight = height - padTop - padBottom - volHeight - 10;
      const chartW = width - padLeft - padRight;

      let minP = Infinity;
      let maxP = -Infinity;
      let maxVol = 0;
      for (const c of view) {
        if (c.low < minP) minP = c.low;
        if (c.high > maxP) maxP = c.high;
        if (c.volume > maxVol) maxVol = c.volume;
      }

      // 若叠加当前周期的策略线，把进场/止损/止盈1纳入可视范围（不超过原范围太多）
      const overlay =
        activeStrategyCard && activeStrategyCard.timeframe === timeframe && activeStrategyCard.direction !== 'WAIT'
          ? activeStrategyCard
          : null;
      if (overlay) {
        const span = maxP - minP || 1;
        const candidates = [overlay.entryPrice, overlay.stopLoss, overlay.takeProfits[0]?.price].filter(
          (v): v is number => typeof v === 'number' && v > 0
        );
        for (const p of candidates) {
          if (Math.abs(p - ticker.last) < span * 2.2) {
            if (p < minP) minP = p;
            if (p > maxP) maxP = p;
          }
        }
      }

      const range = maxP - minP || 1;
      minP -= range * 0.05;
      maxP += range * 0.05;
      const fullRange = maxP - minP;

      const yOf = (price: number) => padTop + ((maxP - price) / fullRange) * priceHeight;
      const step = chartW / view.length;
      const bodyW = Math.max(2, Math.min(9, step * 0.65));

      // 网格横线与右侧价格刻度
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
      ctx.lineWidth = 1;
      ctx.fillStyle = '#64748b';
      ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'left';

      const gridLines = 5;
      for (let g = 0; g <= gridLines; g++) {
        const py = padTop + (priceHeight * g) / gridLines;
        const priceVal = maxP - (fullRange * g) / gridLines;
        ctx.beginPath();
        ctx.moveTo(padLeft, py);
        ctx.lineTo(width - padRight, py);
        ctx.stroke();
        ctx.fillText(formatPrice(priceVal, symbol), width - padRight + 6, py + 3);
      }

      // 成交量柱
      const volBaseY = height - padBottom;
      for (let i = 0; i < view.length; i++) {
        const c = view[i];
        const x = padLeft + i * step + step / 2;
        const vh = maxVol > 0 ? (c.volume / maxVol) * volHeight : 0;
        const up = c.close >= c.open;
        ctx.fillStyle = up ? 'rgba(16, 185, 129, 0.25)' : 'rgba(244, 63, 94, 0.25)';
        ctx.fillRect(x - bodyW / 2, volBaseY - vh, bodyW, vh);
      }

      // 蜡烛实体与上下影线
      for (let i = 0; i < view.length; i++) {
        const c = view[i];
        const x = padLeft + i * step + step / 2;
        const up = c.close >= c.open;
        const color = up ? '#10b981' : '#f43f5e';
        const yHigh = yOf(c.high);
        const yLow = yOf(c.low);
        const yOpen = yOf(c.open);
        const yClose = yOf(c.close);

        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yHigh);
        ctx.lineTo(x, yLow);
        ctx.stroke();

        ctx.fillStyle = color;
        const top = Math.min(yOpen, yClose);
        const h = Math.max(1.5, Math.abs(yClose - yOpen));
        ctx.fillRect(x - bodyW / 2, top, bodyW, h);
      }

      // EMA7 & EMA25 均线
      const closes = view.map((c) => c.close);
      const ema7 = calcEma(closes, 7);
      const ema25 = calcEma(closes, 25);

      const drawLine = (arr: number[], stroke: string) => {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        arr.forEach((v, i) => {
          const x = padLeft + i * step + step / 2;
          const y = yOf(v);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      };
      drawLine(ema7, '#f59e0b');
      drawLine(ema25, '#38bdf8');

      // 若叠加当前周期的策略进场/止损/止盈1参考线（带半透明深色底框与防重叠错位）
      if (overlay) {
        const refItems: Array<{ price: number; color: string; label: string }> = [
          { price: overlay.entryPrice, color: '#38bdf8', label: `进场 ${formatPrice(overlay.entryPrice, symbol)}` },
          { price: overlay.stopLoss, color: '#f43f5e', label: `止损 ${formatPrice(overlay.stopLoss, symbol)}` }
        ];
        if (overlay.takeProfits[0]) {
          refItems.push({
            price: overlay.takeProfits[0].price,
            color: '#10b981',
            label: `止盈1 ${formatPrice(overlay.takeProfits[0].price, symbol)}`
          });
        }

        const visibleRefs = refItems
          .filter((item) => item.price >= minP && item.price <= maxP)
          .map((item) => ({ ...item, y: yOf(item.price), labelY: yOf(item.price) }));

        for (const item of visibleRefs) {
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = item.color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(padLeft, item.y);
          ctx.lineTo(width - padRight, item.y);
          ctx.stroke();
          ctx.restore();
        }

        // 防纵向重叠：按 y 排序并保持至少 18px 间距，同时限制在价格绘图区内
        visibleRefs.sort((a, b) => a.labelY - b.labelY);
        const minGap = 18;
        const minLabelY = padTop + 10;
        const maxLabelY = padTop + priceHeight - 10;
        for (let i = 0; i < visibleRefs.length; i++) {
          if (visibleRefs[i].labelY < minLabelY) visibleRefs[i].labelY = minLabelY;
          if (i > 0 && visibleRefs[i].labelY - visibleRefs[i - 1].labelY < minGap) {
            visibleRefs[i].labelY = visibleRefs[i - 1].labelY + minGap;
          }
        }
        for (let i = visibleRefs.length - 1; i >= 0; i--) {
          if (visibleRefs[i].labelY > maxLabelY) visibleRefs[i].labelY = maxLabelY;
          if (i < visibleRefs.length - 1 && visibleRefs[i + 1].labelY - visibleRefs[i].labelY < minGap) {
            visibleRefs[i].labelY = Math.max(minLabelY, visibleRefs[i + 1].labelY - minGap);
          }
        }

        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'left';
        const pillH = 16;
        const pillPadX = 6;
        for (const item of visibleRefs) {
          const textW = ctx.measureText(item.label).width;
          const boxW = textW + pillPadX * 2;
          const boxX = padLeft + 4;
          const boxY = item.labelY - pillH / 2;

          ctx.save();
          ctx.fillStyle = 'rgba(9, 13, 22, 0.88)';
          ctx.strokeStyle = item.color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(boxX, boxY, boxW, pillH, 4);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = item.color;
          ctx.textBaseline = 'middle';
          ctx.fillText(item.label, boxX + pillPadX, item.labelY + 0.5);
          ctx.restore();
        }
      }

      // 当前实时价水平虚线与右侧标签
      const curPrice = ticker.last || view[view.length - 1].close;
      const curY = Math.max(padTop, Math.min(padTop + priceHeight, yOf(curPrice)));
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, curY);
      ctx.lineTo(width - padRight, curY);
      ctx.stroke();
      ctx.restore();

      const tagColor = ticker.changePct24h >= 0 ? '#10b981' : '#f43f5e';
      ctx.fillStyle = tagColor;
      ctx.fillRect(width - padRight + 2, curY - 9, padRight - 4, 18);
      ctx.fillStyle = '#090d16';
      ctx.font = 'bold 10px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(formatPrice(curPrice, symbol), width - padRight + 5, curY + 3.5);

      // 底部时间刻度（5 个点）
      ctx.fillStyle = '#64748b';
      ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'center';
      const labelStep = Math.max(1, Math.floor(view.length / 5));
      for (let i = 0; i < view.length; i += labelStep) {
        const x = padLeft + i * step + step / 2;
        const d = new Date(view[i].ts);
        const txt =
          timeframe === '1D'
            ? `${d.getMonth() + 1}/${d.getDate()}`
            : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        ctx.fillText(txt, x, height - 6);
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [candles, ticker, symbol, timeframe, activeStrategyCard]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!candles.length || !wrapRef.current) return;
    const view = candles.slice(-90);
    const rect = wrapRef.current.getBoundingClientRect();
    const chartW = rect.width - 76;
    const relX = e.clientX - rect.left - 10;
    const idx = Math.floor((relX / Math.max(1, chartW)) * view.length);
    if (idx >= 0 && idx < view.length) {
      setHoverCandle(view[idx]);
    }
  };

  const pos = ticker.changePct24h >= 0;
  const shown = hoverCandle || candles[candles.length - 1];

  return (
    <section className="flex h-full flex-col rounded-xl border border-slate-800/90 bg-[#111827]/95 p-3.5">
      {/* 顶部基本盘面实时数据条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
        <div className="flex flex-wrap items-baseline gap-3">
          <div className="flex items-center gap-1.5">
            <CandlestickChart className="h-4 w-4 text-cyan-400" />
            <span className="text-sm font-extrabold text-white">{symbol}-USDT 永续</span>
          </div>
          <span className={`tabular-nums text-xl font-extrabold ${pos ? 'text-emerald-400' : 'text-rose-400'}`}>
            ${formatPrice(ticker.last, symbol)}
          </span>
          <span
            className={`tabular-nums rounded px-1.5 py-0.5 text-xs font-bold ${
              pos ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
            }`}
          >
            {pos ? '+' : ''}
            {ticker.changePct24h.toFixed(2)}%
          </span>
        </div>

        {/* 基本盘面核心 5 项数据 */}
        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          <div>
            <span className="text-slate-500">24h高 </span>
            <span className="tabular-nums font-semibold text-slate-200">{formatPrice(ticker.high24h, symbol)}</span>
          </div>
          <div>
            <span className="text-slate-500">24h低 </span>
            <span className="tabular-nums font-semibold text-slate-200">{formatPrice(ticker.low24h, symbol)}</span>
          </div>
          <div>
            <span className="text-slate-500">资金费率 </span>
            <span
              className={`tabular-nums font-semibold ${
                ticker.fundingRate >= 0 ? 'text-amber-300' : 'text-emerald-300'
              }`}
            >
              {(ticker.fundingRate * 100).toFixed(4)}%
            </span>
          </div>
          <div>
            <span className="text-slate-500">持仓量 </span>
            <span className="tabular-nums font-semibold text-slate-200">{formatCompactUsd(ticker.openInterestUsd)}</span>
          </div>
          <div>
            <span className="text-slate-500">多空比 </span>
            <span className="tabular-nums font-semibold text-cyan-300">{ticker.longShortRatio.toFixed(2)}</span>
          </div>
        </div>
      </div>

      {/* K 线周期切换条 + 悬浮 OHLC 读数 */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="grid w-full grid-cols-6 gap-1 sm:flex sm:w-auto sm:items-center">
          {TIMEFRAMES.map((tf) => {
            const active = tf === timeframe;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => onTimeframeChange(tf)}
                aria-label={TIMEFRAME_LABELS[tf]}
                aria-pressed={active}
                className={`cursor-pointer whitespace-nowrap rounded-lg px-0.5 py-2 text-[11px] font-bold transition sm:px-2.5 sm:py-1 ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/50'
                    : 'bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                <span className="sm:hidden">{TIMEFRAME_LABELS[tf].replace(" ", "").replace("分钟", "分")}</span><span className="hidden sm:inline">{TIMEFRAME_LABELS[tf]}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[10px] text-slate-400">
          {shown && (
            <>
              <span className="tabular-nums">
                开 <strong className="text-slate-200">{formatPrice(shown.open, symbol)}</strong>
              </span>
              <span className="tabular-nums">
                高 <strong className="text-emerald-300">{formatPrice(shown.high, symbol)}</strong>
              </span>
              <span className="tabular-nums">
                低 <strong className="text-rose-300">{formatPrice(shown.low, symbol)}</strong>
              </span>
              <span className="tabular-nums">
                收 <strong className="text-slate-200">{formatPrice(shown.close, symbol)}</strong>
              </span>
            </>
          )}
          <span className="text-amber-400">● EMA7</span>
          <span className="text-sky-400">● EMA25</span>
        </div>
      </div>

      {/* 实时 K 线画布（固定高度 + 绝对定位画布，彻底杜绝无限拉长） */}
      <div
        ref={wrapRef}
        className="relative mt-2 h-[330px] w-full overflow-hidden rounded-lg border border-slate-800/80 bg-[#0c1220] lg:h-[520px]"
      >
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverCandle(null)}
          className="absolute inset-0 block h-full w-full cursor-crosshair"
        />
      </div>
    </section>
  );
};
