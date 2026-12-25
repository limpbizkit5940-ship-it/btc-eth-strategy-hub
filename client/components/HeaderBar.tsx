import React from 'react';
import { Activity, Globe, LayoutDashboard, Trophy, Wifi, WifiOff } from 'lucide-react';
import { SymbolId, TickerSnapshot, TunnelStatus } from '../../shared/types';
import { formatPrice } from '../lib/api';

interface Props {
  activeTab: 'workbench' | 'arena';
  onTabChange: (tab: 'workbench' | 'arena') => void;
  selectedSymbol: SymbolId;
  onSymbolChange: (sym: SymbolId) => void;
  tickers: Record<SymbolId, TickerSnapshot>;
  sparklines: Record<SymbolId, number[]>;
  okxConnected: boolean;
  tunnel: TunnelStatus;
  onOpenTunnelModal: () => void;
}

function MiniSparkline({ data, positive }: { data: number[]; positive: boolean }) {
  if (!data || data.length < 2) return null;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const w = 64;
  const h = 22;
  const points = data
    .map((v, idx) => {
      const x = (idx / (data.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} className="overflow-visible">
      <polyline
        fill="none"
        stroke={positive ? '#10b981' : '#f43f5e'}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

export const HeaderBar: React.FC<Props> = ({
  activeTab,
  onTabChange,
  selectedSymbol,
  onSymbolChange,
  tickers,
  sparklines,
  okxConnected,
  tunnel,
  onOpenTunnelModal
}) => {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090D16]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* 左侧品牌 + 页面切换 */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-500 text-slate-950 shadow-lg shadow-emerald-500/20">
              <Activity className="h-5 w-5 stroke-[2.5]" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">BTC / ETH 策略工作台</h1>
              <p className="text-[11px] text-slate-400">欧易实时数据 · 多轮淘汰赛冠军输出</p>
            </div>
          </div>

          <nav className="ml-2 hidden items-center rounded-xl border border-slate-800 bg-slate-900/80 p-1 lg:flex">
            <button
              type="button"
              onClick={() => onTabChange('workbench')}
              className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-all ${
                activeTab === 'workbench'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LayoutDashboard className="h-4 w-4" />
              极简策略台
            </button>
            <button
              type="button"
              onClick={() => onTabChange('arena')}
              className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-all ${
                activeTab === 'arena'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Trophy className="h-4 w-4" />
              后台赛马场
            </button>
          </nav>
        </div>

        {/* 中间 BTC / ETH 实时价格切换器 */}
        <div className="flex items-center gap-2.5">
          {(['BTC', 'ETH'] as SymbolId[]).map((sym) => {
            const t = tickers[sym];
            const isSelected = selectedSymbol === sym;
            const pos = (t?.changePct24h ?? 0) >= 0;
            return (
              <button
                key={sym}
                type="button"
                onClick={() => onSymbolChange(sym)}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2 text-left transition-all ${
                  isSelected
                    ? 'border-cyan-500/70 bg-cyan-500/10 shadow-[0_0_20px_-6px_rgba(6,182,212,0.5)]'
                    : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold tracking-wide text-white">{sym}</span>
                    <span className="rounded bg-slate-800 px-1 py-0.5 text-[10px] text-slate-400">永续</span>
                    <span
                      className={`tabular-nums text-[11px] font-semibold ${
                        pos ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {pos ? '+' : ''}
                      {(t?.changePct24h ?? 0).toFixed(2)}%
                    </span>
                  </div>
                  <div className="tabular-nums text-base font-bold text-white">
                    ${formatPrice(t?.last ?? 0, sym)}
                  </div>
                </div>
                <div className="hidden sm:block">
                  <MiniSparkline data={sparklines[sym]} positive={pos} />
                </div>
              </button>
            );
          })}
        </div>

        {/* 右侧状态与一键临时公网网址 */}
        <div className="hidden items-center gap-2.5 sm:flex">
          <div
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
              okxConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            {okxConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            <span>{okxConnected ? '欧易实时' : 'REST 同步'}</span>
          </div>

          <button
            type="button"
            onClick={onOpenTunnelModal}
            className={`flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all ${
              tunnel.active
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:border-cyan-500/50 hover:text-white'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>{tunnel.active ? '临时网址已开启' : '生成临时网址'}</span>
          </button>
        </div>
      </div>
    </header>
  );
};
