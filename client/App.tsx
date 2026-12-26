import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CandlestickChart, Check, Copy, Globe, Loader2, Power, Trophy, X, Zap } from 'lucide-react';
import {
  ArenaChampionsResponse,
  Candle,
  DashboardSnapshot,
  GeneratedBundle,
  SymbolId,
  Timeframe,
  TournamentOverview,
  TunnelStatus
} from '../shared/types';
import { ArenaPanel } from './components/ArenaPanel';
import { GaugesRow } from './components/GaugesRow';
import { HeaderBar } from './components/HeaderBar';
import { KlinePanel } from './components/KlinePanel';
import { LiveStrategyPanel } from './components/LiveStrategyPanel';
import { StrategyGrid } from './components/StrategyGrid';
import {
  advanceMinorRound,
  fetchArenaChampions,
  fetchCandles,
  fetchDashboard,
  fetchTournament,
  generateStrategies,
  resetTournament,
  startTunnel,
  stopTunnel
} from './lib/api';

export default function App() {
  const [activeTab, setActiveTab] = useState<'workbench' | 'arena'>('workbench');
  const [mobileTab, setMobileTab] = useState<'strategy' | 'kline' | 'arena'>('strategy');
  const [selectedSymbol, setSelectedSymbol] = useState<SymbolId>('BTC');
  const [chartTimeframe, setChartTimeframe] = useState<Timeframe>('15m');
  const [leverage, setLeverage] = useState<number>(10);

  const [dashboard, setDashboard] = useState<DashboardSnapshot | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [bundle, setBundle] = useState<GeneratedBundle | null>(null);
  const [liveChampions, setLiveChampions] = useState<ArenaChampionsResponse | null>(null);
  const [swappedTimeframes, setSwappedTimeframes] = useState<string[]>([]);
  const [tournament, setTournament] = useState<TournamentOverview | null>(null);
  const [generating, setGenerating] = useState(false);
  const [snapshotError, setSnapshotError] = useState(false);
  const latestGeneration = useRef(0);
  const latestChampionsReq = useRef(0);
  const prevChampionIdsRef = useRef<{ symbol: SymbolId; map: Partial<Record<Timeframe, string | null>> }>({
    symbol: 'BTC',
    map: {}
  });
  const swapClearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [championSignal, setChampionSignal] = useState(0);

  const [tunnelModalOpen, setTunnelModalOpen] = useState(false);
  const [tunnelLoading, setTunnelLoading] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const applyChampionsUpdate = useCallback((next: ArenaChampionsResponse) => {
    setLiveChampions(next);
    const prev = prevChampionIdsRef.current;
    const nextMap: Partial<Record<Timeframe, string | null>> = {};
    const changed: string[] = [];
    for (const row of next.arenaChampions) {
      nextMap[row.timeframe] = row.strategyId;
      if (prev.symbol === next.symbol && row.timeframe in prev.map && prev.map[row.timeframe] !== row.strategyId) {
        changed.push(row.timeframe);
      }
    }
    prevChampionIdsRef.current = { symbol: next.symbol, map: nextMap };
    if (changed.length > 0) {
      setSwappedTimeframes(changed);
      if (swapClearTimer.current) clearTimeout(swapClearTimer.current);
      swapClearTimer.current = setTimeout(() => setSwappedTimeframes([]), 5000);
    }
  }, []);

  const refreshChampions = useCallback(
    async (sym = selectedSymbol, lev = leverage) => {
      const id = ++latestChampionsReq.current;
      try {
        const res = await fetchArenaChampions(sym, lev);
        if (latestChampionsReq.current !== id) return;
        applyChampionsUpdate(res);
      } catch {
        // 静默重试，不影响当前界面展示
      }
    },
    [selectedSymbol, leverage, applyChampionsUpdate]
  );

  const handleGenerate = useCallback(
    async (sym = selectedSymbol, lev = leverage) => {
      const id = ++latestGeneration.current;
      setGenerating(true);
      setSnapshotError(false);
      try {
        const res = await generateStrategies(sym, lev);
        if (latestGeneration.current !== id) return;
        setBundle(res);
        if (res.arenaChampions) {
          applyChampionsUpdate({
            symbol: res.symbol,
            leverage: res.leverage,
            generatedAt: res.generatedAt,
            arenaChampions: res.arenaChampions
          });
        }
      } catch {
        if (latestGeneration.current === id) setSnapshotError(true);
      } finally {
        if (latestGeneration.current === id) setGenerating(false);
      }
    },
    [selectedSymbol, leverage, applyChampionsUpdate]
  );

  // 初始化仪表盘 + WebSocket 实时推送
  useEffect(() => {
    let ws: WebSocket | null = null;
    let alive = true;

    void fetchDashboard().then((snap) => {
      if (alive) setDashboard(snap);
    });

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;

    const connect = () => {
      if (!alive) return;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'dashboard' && msg.data) {
            setDashboard(msg.data as DashboardSnapshot);
          } else if (msg.type === 'champions_updated') {
            setChampionSignal((n) => n + 1);
          } else if (msg.type === 'tickers' && msg.data) {
            setDashboard((prev) =>
              prev
                ? {
                    ...prev,
                    okxConnected: msg.data.okxConnected,
                    tickers: msg.data.tickers,
                    tournamentSummary: msg.data.tournamentSummary,
                    serverTime: msg.data.serverTime
                  }
                : prev
            );
            // 同步更新最新一根 K 线收盘价
            const latestPrice = msg.data.tickers?.[selectedSymbol]?.last;
            if (latestPrice > 0) {
              setCandles((prev) => {
                if (!prev.length) return prev;
                const next = [...prev];
                const last = { ...next[next.length - 1] };
                last.close = latestPrice;
                if (latestPrice > last.high) last.high = latestPrice;
                if (latestPrice < last.low) last.low = latestPrice;
                next[next.length - 1] = last;
                return next;
              });
            }
          }
        } catch {
          // 忽略解析异常
        }
      };
      ws.onclose = () => {
        if (alive) setTimeout(connect, 3000);
      };
    };

    connect();
    return () => {
      alive = false;
      ws?.close();
    };
  }, [selectedSymbol]);

  // 拉取并定期刷新主界面实时 K 线
  useEffect(() => {
    let alive = true;
    const load = () => {
      void fetchCandles(selectedSymbol, chartTimeframe).then((res) => {
        if (alive) setCandles(res.candles);
      });
    };
    load();
    const timer = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [selectedSymbol, chartTimeframe]);

  // 切币种或切杠杆时同步刷新右侧全周期策略
  useEffect(() => {
    void handleGenerate(selectedSymbol, leverage);
  }, [selectedSymbol, leverage, handleGenerate]);

  // 自动静默同步各周期赛马场最新冠军（每 15s + 收到赛马更新事件立即拉取）
  useEffect(() => {
    const timer = setInterval(() => {
      void refreshChampions(selectedSymbol, leverage);
    }, 15_000);
    return () => clearInterval(timer);
  }, [selectedSymbol, leverage, refreshChampions]);

  useEffect(() => {
    if (championSignal === 0) return;
    void refreshChampions(selectedSymbol, leverage);
  }, [championSignal, selectedSymbol, leverage, refreshChampions]);

  useEffect(() => {
    return () => {
      if (swapClearTimer.current) clearTimeout(swapClearTimer.current);
    };
  }, []);

  // 切换到“后台赛马场”时拉取完整赛马战况
  useEffect(() => {
    if (activeTab !== 'arena' && mobileTab !== 'arena') return;
    let alive = true;
    const load = () => {
      void fetchTournament().then((data) => {
        if (alive) setTournament(data);
      });
    };
    load();
    const timer = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activeTab, mobileTab]);

  const handleToggleTunnel = async (enable: boolean) => {
    setTunnelLoading(true);
    try {
      const status: TunnelStatus = enable ? await startTunnel() : await stopTunnel();
      setDashboard((prev) => (prev ? { ...prev, tunnel: status } : prev));
    } finally {
      setTunnelLoading(false);
    }
  };

  const copyText = (url: string) => {
    void navigator.clipboard.writeText(url);
    setCopiedUrl(url);
    setTimeout(() => setCopiedUrl(null), 1600);
  };

  if (!dashboard) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#090D16] text-slate-300">
        <Loader2 className="h-8 w-8 animate-spin text-cyan-400" />
        <p className="text-sm font-medium">正在连接欧易实时行情与多轮淘汰赛后台...</p>
      </div>
    );
  }

  const activeBundle = bundle?.symbol === selectedSymbol && bundle.leverage === leverage ? bundle : null;
  const activeCard = activeBundle?.cards.find((c) => c.timeframe === chartTimeframe) ?? null;
  const activeChampions =
    liveChampions?.symbol === selectedSymbol && liveChampions.leverage === leverage ? liveChampions : null;
  const capture = () => void handleGenerate(selectedSymbol, leverage);
  const livePanel = (
    <LiveStrategyPanel
      symbol={selectedSymbol}
      leverage={leverage}
      onLeverageChange={setLeverage}
      onGenerate={capture}
      snapshot={activeBundle?.currentPriceStrategy ?? null}
      champions={activeChampions?.arenaChampions ?? activeBundle?.arenaChampions ?? []}
      championsAt={activeChampions?.generatedAt ?? activeBundle?.generatedAt}
      swappedTimeframes={swappedTimeframes}
      pending={generating}
      error={snapshotError}
    />
  );
  const curTech = dashboard.technicals[selectedSymbol];
  const fng = dashboard.macro.fearGreed;

  return (
    <div className="min-h-screen bg-[#090D16] pb-20 text-slate-100 lg:pb-6">
      <HeaderBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        selectedSymbol={selectedSymbol}
        onSymbolChange={setSelectedSymbol}
        tickers={dashboard.tickers}
        sparklines={dashboard.sparklines}
        okxConnected={dashboard.okxConnected}
        tunnel={dashboard.tunnel}
        onOpenTunnelModal={() => setTunnelModalOpen(true)}
      />

      {/* ==================== 手机端专属极简竖屏工作台 (< lg) ==================== */}
      <main className="mx-auto mt-2.5 max-w-[680px] space-y-2.5 px-3 lg:hidden">
        {mobileTab === 'strategy' && (
          <>
            {/* 手机顶部极简情绪/技术/宏观一句话胶囊条 */}
            <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-800 bg-[#111827] p-2 text-center text-[11px]">
              <div className="rounded-lg bg-slate-900/80 px-1.5 py-1.5">
                <div className="text-[10px] text-slate-400">恐慌程度</div>
                <div className={`font-extrabold ${fng.value <= 30 ? 'text-rose-400' : fng.value >= 65 ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {fng.labelCn} ({fng.value})
                </div>
              </div>
              <div className="rounded-lg bg-slate-900/80 px-1.5 py-1.5">
                <div className="text-[10px] text-slate-400">技术综合</div>
                <div className={`font-extrabold ${curTech.score >= 58 ? 'text-emerald-400' : curTech.score <= 42 ? 'text-rose-400' : 'text-amber-300'}`}>
                  {curTech.ratingCn}
                </div>
              </div>
              <div className="rounded-lg bg-slate-900/80 px-1.5 py-1.5">
                <div className="text-[10px] text-slate-400">全局宏观</div>
                <div className={`font-extrabold ${dashboard.macro.globalBias === 'BULLISH' ? 'text-emerald-400' : dashboard.macro.globalBias === 'BEARISH' ? 'text-rose-400' : 'text-amber-300'}`}>
                  {dashboard.macro.globalBias === 'BULLISH' ? '整体偏多' : dashboard.macro.globalBias === 'BEARISH' ? '整体偏空' : '震荡中性'}
                </div>
              </div>
            </div>

            {/* 手机直达：杠杆 + 一键生成 + 6 周期点位 */}
            <StrategyGrid
              symbol={selectedSymbol}
              leverage={leverage}
              onLeverageChange={setLeverage}
              onGenerate={capture}
              loading={generating}
              cards={activeBundle?.cards ?? []}
              selectedTimeframe={chartTimeframe}
              onSelectTimeframe={(tf) => {
                setChartTimeframe(tf);
                setMobileTab('kline');
              }}
              lastGeneratedAt={activeBundle?.generatedAt}
            />
            {livePanel}
          </>
        )}

        {mobileTab === 'kline' && (
          <>
            <KlinePanel
              symbol={selectedSymbol}
              timeframe={chartTimeframe}
              onTimeframeChange={setChartTimeframe}
              candles={candles}
              ticker={dashboard.tickers[selectedSymbol]}
              activeStrategyCard={activeCard}
            />
            <GaugesRow
              symbol={selectedSymbol}
              macro={dashboard.macro}
              technical={curTech}
              ticker={dashboard.tickers[selectedSymbol]}
            />
          </>
        )}

        {mobileTab === 'arena' && (
          <ArenaPanel
            symbol={selectedSymbol}
            overview={tournament}
            macro={dashboard.macro}
            onAdvanceRound={async (sym: SymbolId, tf: Timeframe) => {
              await advanceMinorRound(sym, tf);
              const fresh = await fetchTournament();
              setTournament(fresh);
            }}
            onResetAll={async () => {
              const res = await resetTournament();
              if (res.overview) setTournament(res.overview);
            }}
          />
        )}
      </main>

      {/* 手机底部原生 App 风格固定导航栏 */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t border-slate-800 bg-[#0b1120]/95 px-2 py-1.5 backdrop-blur-md lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab('strategy')}
          className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px] font-bold transition ${
            mobileTab === 'strategy' ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400'
          }`}
        >
          <Zap className="h-4 w-4" />
          <span>一键策略</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('kline')}
          className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px] font-bold transition ${
            mobileTab === 'kline' ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400'
          }`}
        >
          <CandlestickChart className="h-4 w-4" />
          <span>实时K线/仪表</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('arena')}
          className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px] font-bold transition ${
            mobileTab === 'arena' ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400'
          }`}
        >
          <Trophy className="h-4 w-4" />
          <span>后台赛马</span>
        </button>
      </nav>

      {/* ==================== 电脑端宽屏工作台 (>= lg) ==================== */}
      <main className="mx-auto mt-3 hidden max-w-[1720px] space-y-3 px-4 sm:px-5 lg:block">
        {activeTab === 'workbench' ? (
          <>
            {/* 主区域：K 线、全周期策略、当下价格与冠军策略。窄桌面时将全周期策略移到 K 线下。 */}
            <section className="grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(340px,1fr)] xl:grid-cols-[minmax(0,1.6fr)_minmax(275px,1fr)_minmax(350px,1.1fr)]">
              <div className="min-w-0 lg:col-start-1 lg:row-start-1">
                <KlinePanel
                  symbol={selectedSymbol}
                  timeframe={chartTimeframe}
                  onTimeframeChange={setChartTimeframe}
                  candles={candles}
                  ticker={dashboard.tickers[selectedSymbol]}
                  activeStrategyCard={activeCard}
                />
              </div>

              <div className="min-w-0 lg:col-start-1 lg:row-start-2 xl:col-start-2 xl:row-start-1">
                <StrategyGrid
                  symbol={selectedSymbol}
                  leverage={leverage}
                  onLeverageChange={setLeverage}
                  onGenerate={capture}
                  loading={generating}
                  cards={activeBundle?.cards ?? []}
                  selectedTimeframe={chartTimeframe}
                  onSelectTimeframe={setChartTimeframe}
                  lastGeneratedAt={activeBundle?.generatedAt}
                />
              </div>
              <div className="min-w-0 lg:col-start-2 lg:row-start-1 lg:row-span-2 xl:col-start-3 xl:row-span-1">{livePanel}</div>
            </section>

            {/* 底部一排：恐慌贪婪表 + 常用技术指标表 + 全局基本面结论 */}
            <GaugesRow
              symbol={selectedSymbol}
              macro={dashboard.macro}
              technical={dashboard.technicals[selectedSymbol]}
              ticker={dashboard.tickers[selectedSymbol]}
            />

            {/* 极简底部状态一行 */}
            <footer className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/60 bg-slate-900/40 px-4 py-2 text-[11px] text-slate-400">
              <span>
                后台 16 套冠军策略静默赛马中：累计模拟成交{' '}
                <strong className="tabular-nums text-slate-200">
                  {dashboard.tournamentSummary.totalSimulatedTrades}
                </strong>{' '}
                笔 · 已完成{' '}
                <strong className="tabular-nums text-slate-200">
                  {dashboard.tournamentSummary.totalMinorRoundsCompleted}
                </strong>{' '}
                小轮（满 {dashboard.tournamentSummary.roundsPerMajorCycle} 小轮淘汰黄牌最多者）
              </span>
              <span className="text-slate-500">
                提示：高杠杆波动剧烈，所有点位基于实时公开数据与模拟盘冠军算法生成，请严格轻仓止损。
              </span>
            </footer>
          </>
        ) : (
          <ArenaPanel
            symbol={selectedSymbol}
            overview={tournament}
            macro={dashboard.macro}
            onAdvanceRound={async (sym: SymbolId, tf: Timeframe) => {
              await advanceMinorRound(sym, tf);
              const fresh = await fetchTournament();
              setTournament(fresh);
            }}
            onResetAll={async () => {
              const res = await resetTournament();
              if (res.overview) setTournament(res.overview);
            }}
          />
        )}
      </main>

      {/* 一键生成临时公网网址弹窗 */}
      {tunnelModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-[#111827] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-bold text-white">
                <Globe className="h-5 w-5 text-cyan-400" />
                访问地址与一键生成临时公网网址
              </h2>
              <button
                type="button"
                onClick={() => setTunnelModalOpen(false)}
                className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-slate-400">本机电脑打开</div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="text-sm font-semibold text-cyan-300">{dashboard.tunnel.localUrl}</code>
                  <button
                    type="button"
                    onClick={() => copyText(dashboard.tunnel.localUrl)}
                    className="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1 text-slate-200 hover:border-cyan-400"
                  >
                    {copiedUrl === dashboard.tunnel.localUrl ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              {dashboard.tunnel.lanUrls.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                  <div className="text-slate-400">同 Wi-Fi 手机/平板直接打开</div>
                  <div className="mt-1 space-y-1.5">
                    {dashboard.tunnel.lanUrls.map((u) => (
                      <div key={u} className="flex items-center justify-between gap-2">
                        <code className="text-sm font-semibold text-emerald-300">{u}</code>
                        <button
                          type="button"
                          onClick={() => copyText(u)}
                          className="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1 text-slate-200 hover:border-emerald-400"
                        >
                          {copiedUrl === u ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-cyan-200">出门手机 5G 临时公网网址</span>
                  {dashboard.tunnel.active && (
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      运行中
                    </span>
                  )}
                </div>

                {dashboard.tunnel.publicUrl ? (
                  <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-3 py-2">
                    <a
                      href={dashboard.tunnel.publicUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="truncate text-sm font-bold text-emerald-300 underline"
                    >
                      {dashboard.tunnel.publicUrl}
                    </a>
                    <button
                      type="button"
                      onClick={() => copyText(dashboard.tunnel.publicUrl!)}
                      className="cursor-pointer rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-emerald-200 hover:bg-emerald-500/25"
                    >
                      {copiedUrl === dashboard.tunnel.publicUrl ? '已复制' : '复制'}
                    </button>
                  </div>
                ) : (
                  <p className="mt-1.5 text-slate-400">
                    点击下方按钮免费生成一条 HTTPS 临时网址，发到手机浏览器就能随时看实时 K 线与策略。
                  </p>
                )}

                {dashboard.tunnel.error && (
                  <p className="mt-2 text-rose-400">{dashboard.tunnel.error}</p>
                )}

                <div className="mt-3 flex items-center gap-2">
                  {!dashboard.tunnel.active ? (
                    <button
                      type="button"
                      disabled={tunnelLoading}
                      onClick={() => void handleToggleTunnel(true)}
                      className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-60"
                    >
                      {tunnelLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Globe className="h-4 w-4" />
                      )}
                      {tunnelLoading ? '正在生成临时公网网址...' : '一键生成临时公网网址'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={tunnelLoading}
                      onClick={() => void handleToggleTunnel(false)}
                      className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-xs font-bold text-rose-300 transition hover:bg-rose-500/25"
                    >
                      <Power className="h-4 w-4" />
                      关闭临时公网网址
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
