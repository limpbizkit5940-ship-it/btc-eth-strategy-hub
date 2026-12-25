import fs from 'node:fs';
import path from 'node:path';
import {
  Candle,
  EliminationRecord,
  MacroSnapshot,
  MinorRoundRecord,
  SimPosition,
  SimTradeRecord,
  SymbolId,
  TIMEFRAMES,
  TIMEFRAME_LABELS,
  TickerSnapshot,
  Timeframe,
  TournamentBucketView,
  TournamentOverview,
  TournamentStrategyState
} from '../../shared/types.js';
import { buildIndicatorPack } from './indicators.js';
import { STRATEGIES, STRATEGY_MAP } from './strategies.js';

const INITIAL_EQUITY = 10_000;
const SIM_LEVERAGE = 10; // 后台统一在 10x 标准化合约口径下公平赛马
const FEE_ROUNDTRIP_PCT = 0.001; // 双边手续费+滑点约 0.1%（乘杠杆前）

interface InternalBucket {
  symbol: SymbolId;
  timeframe: Timeframe;
  majorCycle: number;
  minorRound: number;
  roundsPerMajorCycle: number;
  strategies: Record<string, TournamentStrategyState>;
  recentMinorHistory: MinorRoundRecord[];
  eliminationLog: EliminationRecord[];
  roundOpenedAt: number;
  roundClosedTrades: number;
  lastSignalCandleTs: number;
}

interface PersistedState {
  version: number;
  runningSince: number;
  roundsPerMajorCycle: number;
  minSurvivors: number;
  totalSimulatedTrades: number;
  totalMinorRoundsCompleted: number;
  totalEliminations: number;
  buckets: Record<string, InternalBucket>;
  recentTrades: SimTradeRecord[];
}

function bucketKey(symbol: SymbolId, tf: Timeframe): string {
  return `${symbol}_${tf}`;
}

function roundNum(v: number, digits = 2): number {
  return Number(v.toFixed(digits));
}

function computeCompositeScore(st: TournamentStrategyState): number {
  const pnlScore = st.totalPnlPct * 1.4;
  const winBonus = (st.winRate - 45) * 0.45;
  const pfBonus = Math.min(25, (st.profitFactor - 1) * 12);
  const ddPenalty = st.maxDrawdownPct * 1.15;
  const tradeConfidence = Math.min(1, st.tradesCount / 8);
  return roundNum((pnlScore + winBonus + pfBonus - ddPenalty) * (0.4 + 0.6 * tradeConfidence), 2);
}

function makeInitialStrategyState(s: (typeof STRATEGIES)[number]): TournamentStrategyState {
  return {
    strategyId: s.id,
    strategyName: s.name,
    sourceRepo: s.sourceRepo,
    styleTag: s.styleTag,
    status: 'ACTIVE',
    eliminatedAtCycle: null,
    equity: INITIAL_EQUITY,
    roundStartEquity: INITIAL_EQUITY,
    currentRoundPnlPct: 0,
    totalPnlPct: 0,
    tradesCount: 0,
    roundTradesCount: 0,
    wins: 0,
    losses: 0,
    winRate: 0,
    profitFactor: 1,
    maxDrawdownPct: 0,
    peakEquity: INITIAL_EQUITY,
    compositeScore: 0,
    bottomStrikes: 0,
    totalBottomStrikes: 0,
    openPosition: null
  };
}

export class TournamentEngine {
  private state: PersistedState;
  private persistPath: string;
  private saveTimer: NodeJS.Timeout | null = null;
  private grossProfitMap = new Map<string, number>();
  private grossLossMap = new Map<string, number>();
  private tradeSeq = 1;

  constructor(options?: {
    persistPath?: string;
    roundsPerMajorCycle?: number;
    minSurvivors?: number;
  }) {
    this.persistPath = options?.persistPath || path.resolve(process.cwd(), 'data', 'tournament-state.json');
    const roundsPerMajorCycle = options?.roundsPerMajorCycle ?? 10;
    const minSurvivors = options?.minSurvivors ?? 3;

    const loaded = this.tryLoadFromDisk();
    if (loaded) {
      this.state = loaded;
    } else {
      this.state = this.createFreshState(roundsPerMajorCycle, minSurvivors);
    }
  }

  private createFreshState(roundsPerMajorCycle: number, minSurvivors: number): PersistedState {
    const now = Date.now();
    const buckets: Record<string, InternalBucket> = {};
    const symbols: SymbolId[] = ['BTC', 'ETH'];
    for (const symbol of symbols) {
      for (const tf of TIMEFRAMES) {
        const strategies: Record<string, TournamentStrategyState> = {};
        for (const s of STRATEGIES) {
          strategies[s.id] = makeInitialStrategyState(s);
        }
        buckets[bucketKey(symbol, tf)] = {
          symbol,
          timeframe: tf,
          majorCycle: 1,
          minorRound: 0,
          roundsPerMajorCycle,
          strategies,
          recentMinorHistory: [],
          eliminationLog: [],
          roundOpenedAt: now,
          roundClosedTrades: 0,
          lastSignalCandleTs: 0
        };
      }
    }

    return {
      version: 2,
      runningSince: now,
      roundsPerMajorCycle,
      minSurvivors,
      totalSimulatedTrades: 0,
      totalMinorRoundsCompleted: 0,
      totalEliminations: 0,
      buckets,
      recentTrades: []
    };
  }

  private tryLoadFromDisk(): PersistedState | null {
    try {
      if (!fs.existsSync(this.persistPath)) return null;
      const raw = fs.readFileSync(this.persistPath, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed && parsed.version === 2 && parsed.buckets) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 3000);
  }

  public saveNow(): void {
    try {
      const dir = path.dirname(this.persistPath);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.persistPath, JSON.stringify(this.state, null, 2), 'utf-8');
    } catch {
      // 忽略落盘异常
    }
  }

  public resetAll(roundsPerMajorCycle = this.state.roundsPerMajorCycle): void {
    this.grossProfitMap.clear();
    this.grossLossMap.clear();
    this.state = this.createFreshState(roundsPerMajorCycle, this.state.minSurvivors);
    this.saveNow();
  }

  /**
   * 首次冷启动热身：用欧易真实历史 K 线切分多小轮回放，立刻建立真实的多轮战绩与冠军排序
   */
  public warmupFromHistoricalCandles(
    symbol: SymbolId,
    tf: Timeframe,
    candles: Candle[],
    ticker?: TickerSnapshot,
    macro?: MacroSnapshot
  ): void {
    const bucket = this.state.buckets[bucketKey(symbol, tf)];
    if (!bucket || bucket.minorRound > 0 || bucket.majorCycle > 1 || this.getBucketTotalTrades(bucket) > 0) {
      return; // 已有历史战绩不重复热身
    }
    if (candles.length < 80) return;

    const pack = buildIndicatorPack(candles);
    const startIdx = 52;
    const totalBars = candles.length - startIdx;
    // 把历史 K 线分成 6 个小轮热身（留给实时市场继续跑第 7~10 小轮并见证大轮真淘汰）
    const warmupRounds = 6;
    const barsPerRound = Math.max(12, Math.floor(totalBars / warmupRounds));

    let currentRoundBoundary = startIdx + barsPerRound;

    for (let i = startIdx; i < candles.length; i++) {
      const bar = candles[i];

      // 1. 先检查所有持仓是否在这根 K 线内触发止盈/止损/爆仓
      for (const st of Object.values(bucket.strategies)) {
        if (st.status !== 'ACTIVE' || !st.openPosition) continue;
        this.checkPositionAgainstBar(bucket, st, bar);
      }

      // 2. 给空仓的存活策略评估开仓信号
      for (const st of Object.values(bucket.strategies)) {
        if (st.status !== 'ACTIVE' || st.openPosition) continue;
        const strat = STRATEGY_MAP.get(st.strategyId);
        if (!strat) continue;
        const sig = strat.evaluate({ candles, pack, index: i, ticker, macro });
        if (sig.direction === 'LONG' || sig.direction === 'SHORT') {
          this.openSimPosition(st, sig.direction, bar.close, sig.rawStopLoss, sig.rawTakeProfit, bar.ts);
        }
      }

      // 3. 到达一个小轮边界时，结算小轮（记录本小轮最后一名黄牌，不淘汰）
      if (i >= currentRoundBoundary && bucket.minorRound < warmupRounds) {
        this.settleMinorRound(bucket, bar.close, bar.ts);
        currentRoundBoundary += barsPerRound;
      }
    }

    bucket.lastSignalCandleTs = candles[candles.length - 1].ts;
    this.scheduleSave();
  }

  private getBucketTotalTrades(bucket: InternalBucket): number {
    return Object.values(bucket.strategies).reduce((acc, s) => acc + s.tradesCount, 0);
  }

  /**
   * 实时行情 tick 驱动：毫秒级检查止盈/止损/强平与实时浮盈更新
   */
  public onLivePriceTick(symbol: SymbolId, price: number): void {
    if (!Number.isFinite(price) || price <= 0) return;
    const now = Date.now();
    let changed = false;

    for (const tf of TIMEFRAMES) {
      const bucket = this.state.buckets[bucketKey(symbol, tf)];
      if (!bucket) continue;

      for (const st of Object.values(bucket.strategies)) {
        if (st.status !== 'ACTIVE' || !st.openPosition) continue;
        const pos = st.openPosition;
        const rawPct =
          pos.side === 'LONG'
            ? (price - pos.entryPrice) / pos.entryPrice
            : (pos.entryPrice - price) / pos.entryPrice;
        pos.unrealizedPnlPct = roundNum(rawPct * pos.leverage * 100, 2);

        const hitTp = pos.side === 'LONG' ? price >= pos.takeProfit : price <= pos.takeProfit;
        const hitSl = pos.side === 'LONG' ? price <= pos.stopLoss : price >= pos.stopLoss;
        const hitLiq = rawPct * pos.leverage <= -0.92;

        if (hitLiq) {
          this.closeSimPosition(bucket, st, price, 'LIQ', now);
          changed = true;
        } else if (hitTp) {
          this.closeSimPosition(bucket, st, pos.takeProfit, 'TP', now);
          changed = true;
        } else if (hitSl) {
          this.closeSimPosition(bucket, st, pos.stopLoss, 'SL', now);
          changed = true;
        }
      }

      // 检查是否满足本小轮自动结算门槛（尽量多笔成交后结算）
      const minTradesForRound = tf === '5m' ? 12 : tf === '15m' ? 10 : 8;
      const minMsForRound =
        tf === '5m'
          ? 12 * 60_000
          : tf === '15m'
            ? 25 * 60_000
            : tf === '30m'
              ? 45 * 60_000
              : 90 * 60_000;

      if (
        bucket.roundClosedTrades >= minTradesForRound ||
        (bucket.roundClosedTrades >= 4 && now - bucket.roundOpenedAt >= minMsForRound)
      ) {
        this.settleMinorRound(bucket, price, now);
        changed = true;
      }
    }

    if (changed) {
      this.scheduleSave();
    }
  }

  /**
   * 定期扫描实时 K 线，为空仓存活策略高频模拟开仓，或反向信号平仓反手
   */
  public evaluateLiveSignals(
    symbol: SymbolId,
    tf: Timeframe,
    candles: Candle[],
    ticker: TickerSnapshot,
    macro: MacroSnapshot
  ): void {
    const bucket = this.state.buckets[bucketKey(symbol, tf)];
    if (!bucket || candles.length < 40 || ticker.last <= 0) return;

    const pack = buildIndicatorPack(candles);
    const lastIdx = candles.length - 1;
    const price = ticker.last;
    const now = Date.now();
    let changed = false;

    for (const st of Object.values(bucket.strategies)) {
      if (st.status !== 'ACTIVE') continue;
      const strat = STRATEGY_MAP.get(st.strategyId);
      if (!strat) continue;

      const sig = strat.evaluate({ candles, pack, index: lastIdx, ticker, macro });

      if (st.openPosition) {
        // 如果持仓超过 2 根对应周期 K 线且出现明确反向信号，平仓并反手以增加样本效率
        const holdMs = now - st.openPosition.openedAt;
        if (
          holdMs >= 60_000 &&
          ((st.openPosition.side === 'LONG' && sig.direction === 'SHORT') ||
            (st.openPosition.side === 'SHORT' && sig.direction === 'LONG'))
        ) {
          this.closeSimPosition(bucket, st, price, 'SIGNAL', now);
          this.openSimPosition(st, sig.direction, price, sig.rawStopLoss, sig.rawTakeProfit, now);
          changed = true;
        }
      } else if (sig.direction === 'LONG' || sig.direction === 'SHORT') {
        this.openSimPosition(st, sig.direction, price, sig.rawStopLoss, sig.rawTakeProfit, now);
        changed = true;
      }
    }

    bucket.lastSignalCandleTs = candles[lastIdx].ts;
    if (changed) this.scheduleSave();
  }

  /**
   * 手动推进某池子的 1 个小轮（方便用户测试观察 10 轮累计淘汰效果）
   */
  public forceAdvanceMinorRound(symbol: SymbolId, tf: Timeframe, currentPrice: number): TournamentBucketView | null {
    const bucket = this.state.buckets[bucketKey(symbol, tf)];
    if (!bucket) return null;
    this.settleMinorRound(bucket, currentPrice, Date.now());
    this.saveNow();
    return this.toBucketView(bucket);
  }

  private openSimPosition(
    st: TournamentStrategyState,
    side: 'LONG' | 'SHORT',
    entryPrice: number,
    rawSl: number,
    rawTp: number,
    ts: number
  ): void {
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) return;

    // 限制合理的止损止盈范围（避免异常极值）
    const maxSlRatio = 0.035;
    const minSlRatio = 0.003;
    let slDist = Math.abs(entryPrice - rawSl) / entryPrice;
    if (!Number.isFinite(slDist) || slDist < minSlRatio) slDist = 0.008;
    if (slDist > maxSlRatio) slDist = maxSlRatio;

    let tpDist = Math.abs(rawTp - entryPrice) / entryPrice;
    if (!Number.isFinite(tpDist) || tpDist < slDist * 1.2) tpDist = slDist * 1.9;
    if (tpDist > maxSlRatio * 2.5) tpDist = maxSlRatio * 2.5;

    const stopLoss = side === 'LONG' ? entryPrice * (1 - slDist) : entryPrice * (1 + slDist);
    const takeProfit = side === 'LONG' ? entryPrice * (1 + tpDist) : entryPrice * (1 - tpDist);

    const pos: SimPosition = {
      side,
      entryPrice,
      stopLoss,
      takeProfit,
      openedAt: ts,
      leverage: SIM_LEVERAGE,
      unrealizedPnlPct: 0
    };
    st.openPosition = pos;
  }

  private checkPositionAgainstBar(bucket: InternalBucket, st: TournamentStrategyState, bar: Candle): void {
    const pos = st.openPosition;
    if (!pos) return;

    if (pos.side === 'LONG') {
      const hitSl = bar.low <= pos.stopLoss;
      const hitTp = bar.high >= pos.takeProfit;
      // 保守原则：同根 K 线同时触及止损止盈时，按先止损计
      if (hitSl) this.closeSimPosition(bucket, st, pos.stopLoss, 'SL', bar.ts);
      else if (hitTp) this.closeSimPosition(bucket, st, pos.takeProfit, 'TP', bar.ts);
    } else {
      const hitSl = bar.high >= pos.stopLoss;
      const hitTp = bar.low <= pos.takeProfit;
      if (hitSl) this.closeSimPosition(bucket, st, pos.stopLoss, 'SL', bar.ts);
      else if (hitTp) this.closeSimPosition(bucket, st, pos.takeProfit, 'TP', bar.ts);
    }
  }

  private closeSimPosition(
    bucket: InternalBucket,
    st: TournamentStrategyState,
    exitPrice: number,
    reason: SimTradeRecord['exitReason'],
    closedAt: number
  ): void {
    const pos = st.openPosition;
    if (!pos) return;

    const rawRet =
      pos.side === 'LONG'
        ? (exitPrice - pos.entryPrice) / pos.entryPrice
        : (pos.entryPrice - exitPrice) / pos.entryPrice;

    // 每次仅用 20% 资金作为单笔保证金，控制模拟曲线平滑真实
    const marginFraction = 0.2;
    const netRetOnMargin = Math.max(-0.98, (rawRet - FEE_ROUNDTRIP_PCT) * pos.leverage);
    const equityDeltaPct = netRetOnMargin * marginFraction;
    const tradePnlPct = roundNum(netRetOnMargin * 100, 2);

    st.equity = Math.max(500, roundNum(st.equity * (1 + equityDeltaPct), 2));
    if (st.equity > st.peakEquity) st.peakEquity = st.equity;
    const dd = st.peakEquity > 0 ? ((st.peakEquity - st.equity) / st.peakEquity) * 100 : 0;
    if (dd > st.maxDrawdownPct) st.maxDrawdownPct = roundNum(dd, 2);

    st.tradesCount += 1;
    st.roundTradesCount += 1;
    if (tradePnlPct > 0) st.wins += 1;
    else st.losses += 1;

    const pfKey = `${bucket.symbol}_${bucket.timeframe}_${st.strategyId}`;
    if (tradePnlPct > 0) {
      this.grossProfitMap.set(pfKey, (this.grossProfitMap.get(pfKey) || 0) + tradePnlPct);
    } else {
      this.grossLossMap.set(pfKey, (this.grossLossMap.get(pfKey) || 0) + Math.abs(tradePnlPct));
    }
    const gp = this.grossProfitMap.get(pfKey) || 0;
    const gl = this.grossLossMap.get(pfKey) || 0;
    st.profitFactor = gl > 0 ? roundNum(gp / gl, 2) : gp > 0 ? 3.0 : 1.0;

    st.winRate = st.tradesCount > 0 ? roundNum((st.wins / st.tradesCount) * 100, 1) : 0;
    st.totalPnlPct = roundNum(((st.equity - INITIAL_EQUITY) / INITIAL_EQUITY) * 100, 2);
    st.currentRoundPnlPct = roundNum(((st.equity - st.roundStartEquity) / Math.max(1, st.roundStartEquity)) * 100, 2);
    st.compositeScore = computeCompositeScore(st);
    st.openPosition = null;

    bucket.roundClosedTrades += 1;
    this.state.totalSimulatedTrades += 1;

    const rec: SimTradeRecord = {
      id: `T${Date.now()}_${this.tradeSeq++}`,
      symbol: bucket.symbol,
      timeframe: bucket.timeframe,
      strategyId: st.strategyId,
      strategyName: st.strategyName,
      side: pos.side,
      entryPrice: pos.entryPrice,
      exitPrice,
      pnlPct: tradePnlPct,
      exitReason: reason,
      openedAt: pos.openedAt,
      closedAt
    };

    this.state.recentTrades.unshift(rec);
    if (this.state.recentTrades.length > 80) {
      this.state.recentTrades.length = 80;
    }
  }

  /**
   * 结算 1 个小轮：只记录本小轮最后一名（黄牌 +1），不立即淘汰！
   * 当本大轮跑满 roundsPerMajorCycle（默认 10 小轮）后，真淘汰累计黄牌最多者！
   */
  public settleMinorRound(bucket: InternalBucket, markPrice: number, ts: number): void {
    const activeList = Object.values(bucket.strategies).filter((s) => s.status === 'ACTIVE');
    if (activeList.length === 0) return;

    // 计算每个存活策略本小轮的含浮盈收益率
    const scored = activeList.map((st) => {
      let markEquity = st.equity;
      if (st.openPosition && markPrice > 0) {
        const pos = st.openPosition;
        const rawRet =
          pos.side === 'LONG'
            ? (markPrice - pos.entryPrice) / pos.entryPrice
            : (pos.entryPrice - markPrice) / pos.entryPrice;
        const floatPct = Math.max(-0.95, rawRet * pos.leverage) * 0.2;
        markEquity = st.equity * (1 + floatPct);
      }
      const roundPnlPct = roundNum(((markEquity - st.roundStartEquity) / Math.max(1, st.roundStartEquity)) * 100, 2);
      st.currentRoundPnlPct = roundPnlPct;
      // 小轮排名综合：本小轮收益率占主导，辅以综合得分区分平手
      const minorScore = roundPnlPct * 3 + st.compositeScore * 0.25 - st.maxDrawdownPct * 0.15;
      return { st, roundPnlPct, minorScore };
    });

    scored.sort((a, b) => b.minorScore - a.minorScore);
    const top = scored[0];
    const bottom = scored[scored.length - 1];

    // 记录本小轮最后一名（发一张末位黄牌，先不踢出局！）
    bottom.st.bottomStrikes += 1;
    bottom.st.totalBottomStrikes += 1;

    bucket.minorRound += 1;
    this.state.totalMinorRoundsCompleted += 1;

    bucket.recentMinorHistory.unshift({
      majorCycle: bucket.majorCycle,
      minorRound: bucket.minorRound,
      bottomStrategyId: bottom.st.strategyId,
      bottomStrategyName: bottom.st.strategyName,
      bottomRoundPnlPct: bottom.roundPnlPct,
      topStrategyId: top.st.strategyId,
      topStrategyName: top.st.strategyName,
      topRoundPnlPct: top.roundPnlPct,
      timestamp: ts
    });
    if (bucket.recentMinorHistory.length > 30) {
      bucket.recentMinorHistory.length = 30;
    }

    // 重置下一小轮基准
    for (const st of activeList) {
      st.roundStartEquity = st.equity;
      st.currentRoundPnlPct = 0;
      st.roundTradesCount = 0;
    }
    bucket.roundOpenedAt = ts;
    bucket.roundClosedTrades = 0;

    // 判断是否跑满一个大轮（默认 10 小轮）：累计黄牌最多者正式淘汰！
    if (bucket.minorRound >= bucket.roundsPerMajorCycle) {
      this.finalizeMajorCycleElimination(bucket, ts);
    }
  }

  private finalizeMajorCycleElimination(bucket: InternalBucket, ts: number): void {
    const activeList = Object.values(bucket.strategies).filter((s) => s.status === 'ACTIVE');

    if (activeList.length > this.state.minSurvivors) {
      // 按本大轮累计末位黄牌数降序；若次数相同，按综合得分升序（最差者出局）
      const rankedForExit = [...activeList].sort((a, b) => {
        if (b.bottomStrikes !== a.bottomStrikes) return b.bottomStrikes - a.bottomStrikes;
        if (a.compositeScore !== b.compositeScore) return a.compositeScore - b.compositeScore;
        return a.totalPnlPct - b.totalPnlPct;
      });

      const loser = rankedForExit[0];
      loser.status = 'ELIMINATED';
      loser.eliminatedAtCycle = bucket.majorCycle;
      loser.openPosition = null;
      this.state.totalEliminations += 1;

      const reasonCn = `第 ${bucket.majorCycle} 大轮（共 ${bucket.roundsPerMajorCycle} 小轮）中被记末位 ${loser.bottomStrikes} 次（全场最多），累计收益 ${loser.totalPnlPct >= 0 ? '+' : ''}${loser.totalPnlPct}%，正式淘汰`;
      bucket.eliminationLog.unshift({
        majorCycle: bucket.majorCycle,
        eliminatedStrategyId: loser.strategyId,
        eliminatedStrategyName: loser.strategyName,
        strikesInCycle: loser.bottomStrikes,
        reasonCn,
        timestamp: ts
      });
    }

    // 进入下一大轮，清空存活者的本大轮黄牌计数
    bucket.majorCycle += 1;
    bucket.minorRound = 0;
    for (const st of Object.values(bucket.strategies)) {
      if (st.status === 'ACTIVE') {
        st.bottomStrikes = 0;
      }
    }
  }

  private toBucketView(bucket: InternalBucket): TournamentBucketView {
    const list = Object.values(bucket.strategies).map((s) => ({
      ...s,
      openPosition: s.openPosition ? { ...s.openPosition } : null
    }));

    // 存活策略排前面，按综合得分降序；已淘汰策略排后面
    list.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'ACTIVE' ? -1 : 1;
      if (a.status === 'ACTIVE') {
        if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
        return b.totalPnlPct - a.totalPnlPct;
      }
      return (b.eliminatedAtCycle || 0) - (a.eliminatedAtCycle || 0);
    });

    const active = list.filter((s) => s.status === 'ACTIVE');
    const champ = active[0] || list[0];

    return {
      symbol: bucket.symbol,
      timeframe: bucket.timeframe,
      timeframeLabel: TIMEFRAME_LABELS[bucket.timeframe],
      majorCycle: bucket.majorCycle,
      minorRound: bucket.minorRound,
      roundsPerMajorCycle: bucket.roundsPerMajorCycle,
      activeCount: active.length,
      eliminatedCount: list.length - active.length,
      championStrategyId: champ.strategyId,
      championStrategyName: champ.strategyName,
      championSourceRepo: champ.sourceRepo,
      strategies: list,
      recentMinorHistory: bucket.recentMinorHistory.slice(0, 12),
      eliminationLog: bucket.eliminationLog.slice(0, 12)
    };
  }

  public getBucketView(symbol: SymbolId, tf: Timeframe): TournamentBucketView {
    return this.toBucketView(this.state.buckets[bucketKey(symbol, tf)]);
  }

  public getBucketsBySymbol(symbol: SymbolId): Record<Timeframe, TournamentBucketView> {
    const out = {} as Record<Timeframe, TournamentBucketView>;
    for (const tf of TIMEFRAMES) {
      out[tf] = this.getBucketView(symbol, tf);
    }
    return out;
  }

  public getOverview(): TournamentOverview {
    const buckets: TournamentBucketView[] = [];
    for (const sym of ['BTC', 'ETH'] as SymbolId[]) {
      for (const tf of TIMEFRAMES) {
        buckets.push(this.getBucketView(sym, tf));
      }
    }
    return {
      runningSince: this.state.runningSince,
      totalSimulatedTrades: this.state.totalSimulatedTrades,
      totalMinorRoundsCompleted: this.state.totalMinorRoundsCompleted,
      totalEliminations: this.state.totalEliminations,
      roundsPerMajorCycle: this.state.roundsPerMajorCycle,
      minSurvivors: this.state.minSurvivors,
      buckets,
      recentTrades: this.state.recentTrades.slice(0, 40)
    };
  }

  public getSummary() {
    return {
      totalSimulatedTrades: this.state.totalSimulatedTrades,
      totalMinorRoundsCompleted: this.state.totalMinorRoundsCompleted,
      totalEliminations: this.state.totalEliminations,
      roundsPerMajorCycle: this.state.roundsPerMajorCycle
    };
  }
}
