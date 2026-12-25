import React from 'react';
import { Zap } from 'lucide-react';

const QUICK_LEVS = [5, 10, 20, 50, 100];

export function StrategyControlBar({ title, hint, leverage, onLeverageChange, onGenerate, loading, lastGeneratedAt }: {
  title: string;
  hint: string;
  leverage: number;
  onLeverageChange: (value: number) => void;
  onGenerate: () => void;
  loading: boolean;
  lastGeneratedAt?: number;
}) {
  return (
      <div className="space-y-2 border-b border-slate-800/80 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-white">{title}</span>
            <span
              className={`tabular-nums rounded px-1.5 py-0.5 text-[11px] font-extrabold ${
                leverage >= 50
                  ? 'bg-rose-500/20 text-rose-300'
                  : leverage >= 20
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-cyan-500/20 text-cyan-300'
              }`}
            >
              {leverage}x
            </span>
          </div>

          <button
            type="button"
            onClick={onGenerate}
            disabled={loading}
            className="flex cursor-pointer items-center gap-1 rounded-lg bg-gradient-to-r from-emerald-500 to-cyan-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 shadow-sm transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
          >
            <Zap className={`h-3.5 w-3.5 fill-slate-950 ${loading ? 'animate-pulse' : ''}`} />
            <span>{loading ? '运算中...' : '一键生成'}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {QUICK_LEVS.map((lv) => {
            const active = leverage === lv;
            return (
              <button
                key={lv}
                type="button"
                onClick={() => onLeverageChange(lv)}
                className={`tabular-nums cursor-pointer rounded-md border px-1.5 py-0.5 text-[10px] font-bold transition ${
                  active
                    ? lv >= 50
                      ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                      : 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-white'
                }`}
              >
                {lv}x
              </button>
            );
          })}
          <input
            type="range"
            min={1}
            max={100}
            value={leverage}
            onChange={(e) => onLeverageChange(Number(e.target.value))}
            aria-label="杠杆倍数"
            className="ml-1 h-1.5 flex-1 cursor-pointer appearance-none rounded bg-slate-800 accent-cyan-400"
          />
        </div>

        {(hint || lastGeneratedAt) && (
          <div className="flex items-center justify-between text-[10px] text-slate-500">
            <span>{hint}</span>
            {lastGeneratedAt && (
              <span className="tabular-nums">
                {new Date(lastGeneratedAt).toLocaleTimeString('zh-CN', { hour12: false })}
              </span>
            )}
          </div>
        )}
      </div>
  );
}
