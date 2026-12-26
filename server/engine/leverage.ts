import {
  ArenaChampionStrategy,
  Candle,
  CurrentPriceStrategy,
  Direction,
  GeneratedBundle,
  MacroSnapshot,
  StrategySignalCard,
  SymbolId,
  TIMEFRAMES,
  TIMEFRAME_LABELS,
  TakeProfitTarget,
  TickerSnapshot,
  Timeframe,
  TournamentBucketView
} from '../../shared/types.js';
import { buildIndicatorPack } from './indicators.js';
import { STRATEGIES, STRATEGY_MAP } from './strategies.js';

export interface LeverageProfile {
  modeCn: string;
  /** 止损最大不超过强平距离的比例，例如 0.45 表示止损离强平线还有一半以上安全垫 */
  maxSlToLiqRatio: number;
  /** 目标 ATR 止损乘数 */
  atrSlMult: number;
  /** 进场挂单优化偏移比例（高杠杆更强调回调挂单而非市价追高） */
  entryPullbackAtr: number;
  /** TP1/TP2/TP3 盈亏比 */
  rrTargets: [number, number, number];
  /** 建议单笔仓位占比 % */
  recommendedPositionPct: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'EXTREME';
  riskWarningCn: string;
}

export function getLeverageProfile(leverage: number): LeverageProfile {
  const lev = Math.max(1, Math.min(100, Math.round(leverage)));
  if (lev <= 5) {
    return {
      modeCn: `${lev}x 低倍波段模式`,
      maxSlToLiqRatio: 0.35,
      atrSlMult: 2.0,
      entryPullbackAtr: 0.15,
      rrTargets: [1.6, 2.8, 4.2],
      recommendedPositionPct: Math.max(12, Math.round(25 - lev * 2)),
      riskLevel: 'LOW',
      riskWarningCn: '低倍安全垫充足，允许宽止损拿大波段，重点盯紧 1H/4H/1D 趋势'
    };
  }
  if (lev <= 20) {
    return {
      modeCn: `${lev}x 中倍顺势模式`,
      maxSlToLiqRatio: 0.45,
      atrSlMult: 1.35,
      entryPullbackAtr: 0.22,
      rrTargets: [1.5, 2.4, 3.6],
      recommendedPositionPct: Math.max(6, Math.round(15 - lev * 0.4)),
      riskLevel: 'MEDIUM',
      riskWarningCn: '中等杠杆兼顾收益与安全，建议严格带止损并分批止盈'
    };
  }
  if (lev <= 50) {
    return {
      modeCn: `${lev}x 高倍短线风控模式`,
      maxSlToLiqRatio: 0.48,
      atrSlMult: 0.85,
      entryPullbackAtr: 0.3,
      rrTargets: [1.4, 2.1, 3.0],
      recommendedPositionPct: Math.max(2, Math.round(7 - lev * 0.08)),
      riskLevel: 'HIGH',
      riskWarningCn: '高杠杆已自动收紧止损至强平安全区内，切忌市价追涨杀跌，优先回调挂单'
    };
  }
  return {
    modeCn: `${lev}x 超高杠杆狙击模式`,
    maxSlToLiqRatio: 0.44,
    atrSlMult: 0.5,
    entryPullbackAtr: 0.35,
    rrTargets: [1.3, 1.9, 2.6],
    recommendedPositionPct: lev >= 80 ? 1 : 2,
    riskLevel: 'EXTREME',
    riskWarningCn: `${lev}x 反向波动约 ${(92 / lev).toFixed(2)}% 即接近强平！已切换超窄止损狙击位，务必轻仓 ≤${lev >= 80 ? 1 : 2}% 且严禁扛单`
  };
}

function roundPrice(price: number, symbol: SymbolId): number {
  if (!Number.isFinite(price)) return 0;
  return symbol === 'BTC' ? Number(price.toFixed(1)) : Number(price.toFixed(2));
}

/**
 * 估算永续合约逐仓参考强平价（含约 0.5% 维持保证金率缓冲）
 */
export function estimateLiquidationPrice(
  entryPrice: number,
  direction: Direction,
  leverage: number,
  symbol: SymbolId
): number {
  const lev = Math.max(1, Math.min(100, leverage));
  const mmr = 0.005; // 0.5% 维持保证金率近似
  const liqDistanceRatio = Math.max(0.0035, 1 / lev - mmr);
  if (direction === 'SHORT') {
    return roundPrice(entryPrice * (1 + liqDistanceRatio), symbol);
  }
  return roundPrice(entryPrice * (1 - liqDistanceRatio), symbol);
}

function riskAtEntry(entryPrice: number, dirForMath: 'LONG' | 'SHORT', lev: number, symbol: SymbolId, atrVal: number, profile: LeverageProfile) {
  // 强平安全约束：止损绝对不能超过 (强平距离 × maxSlToLiqRatio)
  const liqPrice = estimateLiquidationPrice(entryPrice, dirForMath, lev, symbol);
  const liqDistPct = Math.abs(entryPrice - liqPrice) / entryPrice;
  const maxSafeSlPct = Math.max(0.0022, liqDistPct * profile.maxSlToLiqRatio);

  // 由策略 ATR 算出的自然止损幅度
  const naturalSlPct = (atrVal * profile.atrSlMult) / entryPrice;
  const minSlPct = Math.min(0.0022, maxSafeSlPct * 0.7);
  const finalSlPct = Math.max(minSlPct, Math.min(naturalSlPct, maxSafeSlPct));

  const stopLoss = roundPrice(
    dirForMath === 'LONG' ? entryPrice * (1 - finalSlPct) : entryPrice * (1 + finalSlPct),
    symbol
  );
  const actualSlPct = Math.abs(entryPrice - stopLoss) / entryPrice;
  const leveragedLossPct = Number((actualSlPct * lev * 100).toFixed(1));

  const takeProfits: TakeProfitTarget[] = profile.rrTargets.map((rr, idx) => {
    const tpPct = actualSlPct * rr;
    const tpPrice = roundPrice(
      dirForMath === 'LONG' ? entryPrice * (1 + tpPct) : entryPrice * (1 - tpPct),
      symbol
    );
    return {
      label: `止盈 ${idx + 1}`,
      price: tpPrice,
      pct: Number((tpPct * 100).toFixed(2)),
      leveragedGainPct: Number((tpPct * lev * 100).toFixed(1)),
      rr
    };
  });

  return { stopLoss, stopLossPct: Number((actualSlPct * 100).toFixed(2)), leveragedLossPct, takeProfits, liquidationPrice: liqPrice };
}

/**
 * 按真实杠杆后止损幅度动态反推建议单笔仓位上限（控制单笔止损净值回撤）
 */
function calcDynamicPositionPct(leveragedLossPct: number, leverage: number, direction: Direction): number {
  if (direction === 'WAIT' || !Number.isFinite(leveragedLossPct) || leveragedLossPct <= 0) {
    return 0;
  }
  const lev = Math.max(1, Math.min(100, Math.round(leverage)));
  const riskBudgetPct = lev <= 5 ? 2.5 : lev <= 20 ? 2.0 : lev <= 50 ? 1.2 : lev >= 80 ? 0.35 : 0.6;
  const maxPosCap = lev <= 5 ? 30 : lev <= 20 ? 22 : lev <= 50 ? 8 : lev >= 80 ? 1 : 2;
  const raw = (riskBudgetPct / leveragedLossPct) * 100;
  return Math.max(1, Math.min(maxPosCap, Math.round(raw)));
}

/**
 * 生成单个周期在指定杠杆下的最终可下单策略卡片
 */
export function buildStrategyCard(params: {
  symbol: SymbolId;
  timeframe: Timeframe;
  leverage: number;
  candles: Candle[];
  ticker: TickerSnapshot;
  macro: MacroSnapshot;
  bucket?: TournamentBucketView;
}): StrategySignalCard {
  const { symbol, timeframe, leverage, candles, ticker, macro, bucket } = params;
  const lev = Math.max(1, Math.min(100, Math.round(leverage)));
  const profile = getLeverageProfile(lev);
  const now = Date.now();
  const currentPrice = ticker.last || candles[candles.length - 1]?.close || 0;

  if (candles.length < 30 || currentPrice <= 0) {
    return {
      symbol,
      timeframe,
      timeframeLabel: TIMEFRAME_LABELS[timeframe],
      direction: 'WAIT',
      directionCn: '数据同步中',
      directionBasis: 'unavailable',
      confidence: 0,
      currentPrice,
      entryPrice: 0,
      entryZoneLow: 0,
      entryZoneHigh: 0,
      stopLoss: 0,
      stopLossPct: 0,
      leveragedLossPct: 0,
      takeProfits: [],
      liquidationPrice: 0,
      leverage: lev,
      leverageModeCn: profile.modeCn,
      recommendedPositionPct: 0,
      riskLevel: profile.riskLevel,
      riskWarningCn: profile.riskWarningCn,
      championStrategyId: 'nfi_multi',
      championStrategyName: 'NFI 多因子共振',
      championSourceRepo: 'iterativv/NostalgiaForInfinity',
      championWinRate: 0,
      championPnlPct: 0,
      majorCycle: bucket?.majorCycle ?? 1,
      minorRound: bucket?.minorRound ?? 0,
      roundsPerMajorCycle: bucket?.roundsPerMajorCycle ?? 10,
      activeStrategiesCount: bucket?.activeCount ?? STRATEGIES.length,
      consensus: { long: 0, short: 0, wait: 0 },
      reasonCn: '正在拉取欧易实时 K 线，请稍候片刻...',
      generatedAt: now
    };
  }

  const pack = buildIndicatorPack(candles);
  const lastIdx = candles.length - 1;
  const atrVal = Math.max(pack.atr14[lastIdx] || currentPrice * 0.004, currentPrice * 0.0012);

  // 仅从后台淘汰赛当前【存活】的策略中选取冠军并统计多空投票
  const activeStates = bucket
    ? bucket.strategies.filter((s) => s.status === 'ACTIVE')
    : [];

  const candidateIds = activeStates.length > 0 ? activeStates.map((s) => s.strategyId) : STRATEGIES.map((s) => s.id);

  // 按杠杆偏好加权选出本周期当前最强冠军（高杠杆更偏重高精准、低回撤策略）
  let championState = activeStates[0];
  if (activeStates.length > 0) {
    const scored = activeStates.map((st) => {
      const strat = STRATEGY_MAP.get(st.strategyId);
      const levBonus = lev >= 35 && strat ? strat.highLevAffinity : 1;
      const drawdownPenalty = lev >= 35 ? st.maxDrawdownPct * 1.4 : st.maxDrawdownPct * 0.6;
      return {
        st,
        rankScore: (st.compositeScore + 100) * levBonus - drawdownPenalty
      };
    });
    scored.sort((a, b) => b.rankScore - a.rankScore);
    championState = scored[0].st;
  }

  const championStrat = STRATEGY_MAP.get(championState?.strategyId || 'nfi_multi') || STRATEGIES[0];

  // 计算所有存活策略的实时信号，形成投票共识
  let longVotes = 0;
  let shortVotes = 0;
  let waitVotes = 0;
  let longWeight = 0;
  let shortWeight = 0;

  const evalMap = new Map<string, ReturnType<typeof championStrat.evaluate>>();
  for (const id of candidateIds) {
    const strat = STRATEGY_MAP.get(id);
    if (!strat) continue;
    const res = strat.evaluate({ candles, pack, index: lastIdx, ticker, macro });
    evalMap.set(id, res);
    const stInfo = activeStates.find((s) => s.strategyId === id);
    const weight = Math.max(0.5, 1 + (stInfo?.compositeScore ?? 0) / 100) * (lev >= 35 ? strat.highLevAffinity : 1);
    if (res.direction === 'LONG') {
      longVotes++;
      longWeight += weight;
    } else if (res.direction === 'SHORT') {
      shortVotes++;
      shortWeight += weight;
    } else {
      waitVotes++;
    }
  }

  const champSignal = evalMap.get(championStrat.id) || championStrat.evaluate({ candles, pack, index: lastIdx, ticker, macro });

  // 决定最终方向：优先尊重冠军策略；如果冠军观望但存活精英明显一边倒（叠加宏观方向），则采用精英共识
  let finalDir: Direction = champSignal.direction;
  let directionBasis: StrategySignalCard['directionBasis'] = finalDir === 'WAIT' ? 'unavailable' : 'champion';
  let finalReason = champSignal.reasonCn;
  let finalConf = champSignal.confidence;

  if (finalDir === 'WAIT') {
    const macroBoost = macro.globalScore / 40; // -2.5 .. +2.5
    if (longVotes >= 2 && longWeight + macroBoost > shortWeight * 1.35) {
      directionBasis = 'consensus';
      finalDir = 'LONG';
      finalConf = Math.min(76, 56 + longVotes * 4);
      finalReason = `冠军策略谨慎观望，但本周期 ${longVotes} 套存活策略与宏观共振看多，建议挂单回调低吸`;
    } else if (shortVotes >= 2 && shortWeight - macroBoost > longWeight * 1.35) {
      directionBasis = 'consensus';
      finalDir = 'SHORT';
      finalConf = Math.min(76, 56 + shortVotes * 4);
      finalReason = `冠军策略谨慎观望，但本周期 ${shortVotes} 套存活策略与宏观共振看空，建议反抽高空`;
    } else {
      // 即使整体偏震荡，也根据技术趋势给出明确的倾向性挂单参考（不让用户面对空白）
      const emaBias = pack.ema8[lastIdx] >= pack.ema21[lastIdx];
      const macroBiasBull = macro.globalScore >= 0;
      if (emaBias && macroBiasBull) {
        directionBasis = 'bias';
        finalDir = 'LONG';
        finalConf = 54;
        finalReason = '当前处于震荡蓄势，结合均线与全局情绪偏向低多，建议挂回调位轻仓试单';
      } else if (!emaBias && !macroBiasBull) {
        directionBasis = 'bias';
        finalDir = 'SHORT';
        finalConf = 54;
        finalReason = '当前处于震荡偏弱，结合均线与全局情绪偏向高空，建议挂反抽位轻仓试单';
      } else {
        finalDir = 'WAIT';
        finalConf = 45;
        finalReason = '多空分歧较大且宏观中性，本周期建议先观望，或等待下方支撑/上方压力突破后再动手';
      }
    }
  } else {
    // 若宏观大方向与冠军一致，置信度加分；若相反，提醒高杠杆降仓
    if ((finalDir === 'LONG' && macro.globalBias === 'BULLISH') || (finalDir === 'SHORT' && macro.globalBias === 'BEARISH')) {
      finalConf = Math.min(93, finalConf + 7);
    } else if ((finalDir === 'LONG' && macro.globalBias === 'BEARISH') || (finalDir === 'SHORT' && macro.globalBias === 'BULLISH')) {
      finalConf = Math.max(52, finalConf - 8);
      finalReason += '（注意：与宏观消息/汇率短线偏逆，请严格带止损）';
    }
  }

  // 观望卡片不再强行按做多计算进场/止损/止盈/强平价
  if (finalDir === 'WAIT') {
    return {
      symbol,
      timeframe,
      timeframeLabel: TIMEFRAME_LABELS[timeframe],
      direction: 'WAIT',
      directionBasis,
      directionCn: '观望',
      confidence: Math.round(finalConf),
      currentPrice: roundPrice(currentPrice, symbol),
      entryPrice: 0,
      entryZoneLow: 0,
      entryZoneHigh: 0,
      stopLoss: 0,
      stopLossPct: 0,
      leveragedLossPct: 0,
      takeProfits: [],
      liquidationPrice: 0,
      leverage: lev,
      leverageModeCn: profile.modeCn,
      recommendedPositionPct: 0,
      riskLevel: profile.riskLevel,
      riskWarningCn: profile.riskWarningCn,
      championStrategyId: championStrat.id,
      championStrategyName: championStrat.name,
      championSourceRepo: championStrat.sourceRepo,
      championWinRate: championState?.winRate ?? 0,
      championPnlPct: championState?.totalPnlPct ?? 0,
      majorCycle: bucket?.majorCycle ?? 1,
      minorRound: bucket?.minorRound ?? 0,
      roundsPerMajorCycle: bucket?.roundsPerMajorCycle ?? 10,
      activeStrategiesCount: bucket?.activeCount ?? STRATEGIES.length,
      consensus: {
        long: longVotes,
        short: shortVotes,
        wait: waitVotes
      },
      reasonCn: finalReason,
      generatedAt: now
    };
  }

  // 根据杠杆档位精确计算：进场价、进场挂单区间、止损价、强平价、TP1/TP2/TP3
  const dirForMath: 'LONG' | 'SHORT' = finalDir;

  // 高杠杆下把进场价向更优位置微调（鼓励限价挂单减少滑点）
  const pullbackDelta = Math.min(atrVal * profile.entryPullbackAtr, currentPrice * (0.18 / Math.sqrt(lev)));
  const entryPrice = roundPrice(
    dirForMath === 'LONG' ? currentPrice - pullbackDelta : currentPrice + pullbackDelta,
    symbol
  );
  const zoneHalf = Math.max(atrVal * 0.14, currentPrice * 0.0007);
  const entryZoneLow = roundPrice(entryPrice - zoneHalf, symbol);
  const entryZoneHigh = roundPrice(entryPrice + zoneHalf, symbol);

  const { stopLoss, stopLossPct, leveragedLossPct, takeProfits, liquidationPrice } =
    riskAtEntry(entryPrice, dirForMath, lev, symbol, atrVal, profile);

  return {
    symbol,
    timeframe,
    timeframeLabel: TIMEFRAME_LABELS[timeframe],
    direction: finalDir,
    directionBasis,
    directionCn: finalDir === 'LONG' ? '做多' : '做空',
    confidence: Math.round(finalConf),
    currentPrice: roundPrice(currentPrice, symbol),
    entryPrice,
    entryZoneLow,
    entryZoneHigh,
    stopLoss,
    stopLossPct,
    leveragedLossPct,
    takeProfits,
    liquidationPrice,
    leverage: lev,
    leverageModeCn: profile.modeCn,
    recommendedPositionPct: calcDynamicPositionPct(leveragedLossPct, lev, finalDir),
    riskLevel: profile.riskLevel,
    riskWarningCn: profile.riskWarningCn,
    championStrategyId: championStrat.id,
    championStrategyName: championStrat.name,
    championSourceRepo: championStrat.sourceRepo,
    championWinRate: championState?.winRate ?? 0,
    championPnlPct: championState?.totalPnlPct ?? 0,
    majorCycle: bucket?.majorCycle ?? 1,
    minorRound: bucket?.minorRound ?? 0,
    roundsPerMajorCycle: bucket?.roundsPerMajorCycle ?? 10,
    activeStrategiesCount: bucket?.activeCount ?? STRATEGIES.length,
    consensus: {
      long: longVotes,
      short: shortVotes,
      wait: waitVotes
    },
    reasonCn: finalReason,
    generatedAt: now
  };
}

const MAX_QUOTE_AGE_MS = 30_000;
const MINUTE = 60_000;
const TIMEFRAME_MS: Record<Timeframe, number> = { '5m': 5 * MINUTE, '15m': 15 * MINUTE, '30m': 30 * MINUTE, '1H': 60 * MINUTE, '4H': 240 * MINUTE, '1D': 1440 * MINUTE };

function isFreshTicker(ticker: TickerSnapshot, now: number): boolean {
  return Number.isFinite(ticker.last) && ticker.last > 0 &&
    typeof ticker.marketQuoteAt === 'number' && Number.isFinite(ticker.marketQuoteAt) &&
    now - ticker.marketQuoteAt <= MAX_QUOTE_AGE_MS && ticker.marketQuoteAt <= now + 5_000;
}

function isFreshSeries(candles: Candle[], tf: Timeframe, now: number): boolean {
  const last = candles[candles.length - 1];
  return candles.length >= 30 && !!last && Number.isFinite(last.ts) &&
    last.ts <= now + 5_000 && now - last.ts <= TIMEFRAME_MS[tf] + 2 * MINUTE &&
    [last.open, last.high, last.low, last.close].every(p => Number.isFinite(p) && p > 0);
}

function countTimeframeVotes(directions: Direction[]) {
  return {
    long: directions.filter(d => d === 'LONG').length,
    short: directions.filter(d => d === 'SHORT').length,
    wait: directions.filter(d => d === 'WAIT').length
  };
}

function decideDirection(votes: { long: number; short: number }): Direction {
  return votes.long >= votes.short + 2 ? 'LONG' : votes.short >= votes.long + 2 ? 'SHORT' : 'WAIT';
}

function buildCurrentPriceStrategy(params: {
  symbol: SymbolId;
  leverage: number;
  ticker: TickerSnapshot;
  candlesByTf: Record<Timeframe, Candle[]>;
  cards: StrategySignalCard[];
  overallDirection: Direction;
  now: number;
}): CurrentPriceStrategy {
  const { symbol, leverage, ticker, candlesByTf, cards, overallDirection, now } = params;
  const freshQuote = ticker.symbol === symbol && isFreshTicker(ticker, now);
  const timeframeVotes = countTimeframeVotes(cards.map(c =>
    (c.directionBasis === 'champion' || c.directionBasis === 'consensus') &&
    isFreshSeries(candlesByTf[c.timeframe] ?? [], c.timeframe, now) ? c.direction : 'WAIT'));
  const base: CurrentPriceStrategy = {
    symbol, leverage, generatedAt: now,
    status: 'NO_DATA', direction: 'WAIT', price: freshQuote ? ticker.last : null,
    quotedAt: freshQuote ? ticker.marketQuoteAt ?? null : null,
    stopLoss: null, takeProfits: [], registeredStrategies: STRATEGIES.length, timeframeVotes,
    reasonCn: '目前不能给出完整点位。'
  };
  if (!freshQuote) return { ...base, status: 'NO_QUOTE', reasonCn: '没有 30 秒内的欧易报价，不用 K 线回填价生成点位。' };
  const quickCandles = candlesByTf['5m'] ?? [];
  if (!isFreshSeries(quickCandles, '5m', now)) {
    return { ...base, status: 'NO_DATA', reasonCn: '5 分钟 K 线不足或已过期，无法计算风控点位。' };
  }
  const consensus = decideDirection(timeframeVotes);
  let direction: 'LONG' | 'SHORT';
  let directionSource: NonNullable<CurrentPriceStrategy['directionSource']>;
  let reasonCn: string;
  if (consensus !== 'WAIT' && consensus === overallDirection) {
    direction = consensus;
    directionSource = 'CYCLE_CONSENSUS';
    reasonCn = '综合方向：' + timeframeVotes.long + ' 多 / ' + timeframeVotes.short + ' 空。';
  } else if (timeframeVotes.long !== timeframeVotes.short) {
    direction = timeframeVotes.long > timeframeVotes.short ? 'LONG' : 'SHORT';
    directionSource = 'CYCLE_NET';
    reasonCn = '有效周期净票：' + timeframeVotes.long + ' 多 / ' + timeframeVotes.short + ' 空。';
  } else {
    // Candle timestamps indicate the start of each bar. Avoid using the live, still-moving bar for the tie-break.
    const closed = quickCandles.filter(bar => bar.ts + TIMEFRAME_MS['5m'] <= now);
    if (closed.length < 30) {
      return { ...base, status: 'NO_DATA', reasonCn: '已收盘的 5 分钟 K 线不足，暂不能给出完整点位。' };
    }
    const indicators = buildIndicatorPack(closed);
    const i = closed.length - 1;
    const quick = indicators.ema8[i], slow = indicators.ema21[i];
    if (![quick, slow].every(x => Number.isFinite(x) && x > 0)) {
      return { ...base, status: 'NO_DATA', reasonCn: '已收盘趋势数据不足，暂不能给出完整点位。' };
    }
    direction = quick >= slow ? 'LONG' : 'SHORT';
    directionSource = 'CLOSED_EMA';
    reasonCn = '净票持平，按已收盘 5 分钟 EMA8 ' + (quick >= slow ? '≥' : '<') + ' EMA21。';
  }
  const atr = buildIndicatorPack(quickCandles).atr14[quickCandles.length - 1];
  if (!Number.isFinite(atr) || atr <= 0) {
    return { ...base, status: 'NO_DATA', reasonCn: '有效波动数据不足，无法计算风控点位。' };
  }
  const entry = ticker.last;
  const levels = riskAtEntry(entry, direction, leverage, symbol, Math.max(atr, entry * 0.0012), getLeverageProfile(leverage));
  const isLong = direction === 'LONG';
  if (!Number.isFinite(levels.stopLoss) || levels.stopLoss <= 0 ||
      (isLong ? levels.stopLoss >= entry || levels.stopLoss <= levels.liquidationPrice :
        levels.stopLoss <= entry || levels.stopLoss >= levels.liquidationPrice) ||
      levels.takeProfits.some(p => p.price <= 0 || (isLong ? p.price <= entry : p.price >= entry))) {
    return { ...base, status: 'NO_DATA', reasonCn: '当前价格精度或风控区间无法给出有效点位。' };
  }
  return {
    ...base, status: 'READY', direction, directionSource, stopLoss: levels.stopLoss, takeProfits: levels.takeProfits,
    reasonCn
  };
}

export function buildArenaChampionStrategy(params: {
  symbol: SymbolId; timeframe: Timeframe; candles: Candle[]; ticker: TickerSnapshot;
  macro: MacroSnapshot; bucket?: TournamentBucketView; now?: number; leverage?: number;
}): ArenaChampionStrategy {
  const { symbol, timeframe, candles, ticker, macro, bucket, now = Date.now(), leverage = 10 } = params;
  const fresh = ticker.symbol === symbol && isFreshTicker(ticker, now);
  const referenceEntryPrice = fresh ? ticker.last : null;
  const base: ArenaChampionStrategy = {
    timeframe, timeframeLabel: TIMEFRAME_LABELS[timeframe], strategyId: null, strategyName: null,
    status: 'NO_CHAMPION', direction: 'WAIT', entryPrice: null, stopLoss: null, takeProfit: null,
    referenceEntryPrice, quotedAt: fresh ? ticker.marketQuoteAt ?? null : null,
    reasonCn: '后台本周期尚未形成有效冠军。'
  };
  if (bucket?.symbol !== symbol || bucket.timeframe !== timeframe ||
      (bucket.minorRound === 0 && !bucket.strategies.some(s => s.tradesCount > 0))) return base;
  const state = bucket.strategies.find(s => s.status === 'ACTIVE' && s.strategyId === bucket.championStrategyId);
  const strategy = state ? STRATEGY_MAP.get(state.strategyId) : undefined;
  if (!state || !strategy) return base;
  const named = { ...base, strategyId: state.strategyId, strategyName: state.strategyName };
  if (referenceEntryPrice === null || !isFreshSeries(candles, timeframe, now)) {
    return { ...named, status: 'NO_DATA', reasonCn: '报价或本周期 K 线不足或过期，暂不显示策略点位。' };
  }
  const signal = strategy.evaluate({ candles, pack: buildIndicatorPack(candles), index: candles.length - 1, ticker, macro });
  if (signal.direction === 'WAIT') {
    const duration = TIMEFRAME_MS[timeframe];
    const closed = candles.filter(bar => bar.ts + duration <= now);
    const i = closed.length - 1;
    // Require a recently completed bar; a single current bar does not make old history usable.
    if (closed.length < 30 || now - (closed[i].ts + duration) > duration + 2 * MINUTE) {
      return { ...named, status: 'NO_DATA', nativeDirection: 'WAIT', reasonCn: '本周期已收盘 K 线不足或过期，暂不补算。' };
    }
    const pack = buildIndicatorPack(closed);
    const ema8 = pack.ema8[i], ema21 = pack.ema21[i], atr = pack.atr14[i];
    const lastClose = closed[i].close, previousClose = closed[i - 1].close;
    if (![ema8, ema21, atr, lastClose, previousClose].every(n => Number.isFinite(n) && n > 0)) {
      return { ...named, status: 'NO_DATA', nativeDirection: 'WAIT', reasonCn: '本周期已收盘趋势或波动数据不足，暂不补算。' };
    }
    const delta = ema8 - ema21, epsilon = lastClose * 1e-10;
    const momentum = lastClose - previousClose;
    const tied = Math.abs(delta) <= epsilon;
    const direction: 'LONG' | 'SHORT' = (tied ? momentum : delta) >= 0 ? 'LONG' : 'SHORT';
    const fallbackBasis = tied ?
      (momentum === 0 ? '均线及前后收盘持平，按固定规则取多。' : '均线持平，最新两根已收盘 K 线按收盘涨跌取方向。') :
      '已收盘 EMA8 ' + (delta > 0 ? '>' : '<') + ' EMA21。';
    const levels = riskAtEntry(referenceEntryPrice, direction, leverage, symbol,
      Math.max(atr, referenceEntryPrice * 0.0012), getLeverageProfile(leverage));
    const takeProfit = levels.takeProfits[0]?.price;
    const stopLoss = levels.stopLoss;
    const valid = Number.isFinite(stopLoss) && Number.isFinite(takeProfit) && stopLoss > 0 && takeProfit > 0 &&
      (direction === 'LONG' ? levels.liquidationPrice < stopLoss && stopLoss < referenceEntryPrice && referenceEntryPrice < takeProfit :
        takeProfit < referenceEntryPrice && referenceEntryPrice < stopLoss && stopLoss < levels.liquidationPrice);
    if (!valid) return { ...named, status: 'NO_DATA', nativeDirection: 'WAIT', reasonCn: '现价精度或风控区间不足以给出点位。' };
    return { ...named, status: 'READY', direction, nativeDirection: 'WAIT', directionSource: 'CLOSED_TREND', fallbackBasis,
      entryPrice: referenceEntryPrice, stopLoss, takeProfit, reasonCn: '冠军未给方向。本周期已收盘趋势补算，按当前杠杆风控计算。' };
  }
  const { entryPrice: entry, rawStopLoss: stop, rawTakeProfit: tp } = signal;
  const valid = [entry, stop, tp].every(p => Number.isFinite(p) && p > 0) &&
    (signal.direction === 'LONG' ? stop < entry && entry < tp : tp < entry && entry < stop);
  if (!valid) return { ...named, status: 'NO_DATA', direction: signal.direction, nativeDirection: signal.direction, directionSource: 'CHAMPION', reasonCn: '冠军本次未给出有效的进场、止损和止盈组合。' };
  // Re-anchor the champion's own price ratios, not the combined strategy's leverage profile.
  const stopLoss = roundPrice(referenceEntryPrice * (stop / entry), symbol);
  const takeProfit = roundPrice(referenceEntryPrice * (tp / entry), symbol);
  const rebased = stopLoss > 0 && takeProfit > 0 &&
    (signal.direction === 'LONG' ? stopLoss < referenceEntryPrice && referenceEntryPrice < takeProfit :
      takeProfit < referenceEntryPrice && referenceEntryPrice < stopLoss);
  if (!rebased) return { ...named, status: 'NO_DATA', direction: signal.direction, nativeDirection: signal.direction, directionSource: 'CHAMPION', reasonCn: '现价精度不足以保留冠军原点位比例。' };
  return { ...named, status: 'READY', direction: signal.direction, nativeDirection: signal.direction, directionSource: 'CHAMPION', entryPrice: referenceEntryPrice, stopLoss, takeProfit, reasonCn: signal.reasonCn };
}

export function generateAllTimeframeBundle(params: {
  symbol: SymbolId;
  leverage: number;
  candlesByTf: Record<Timeframe, Candle[]>;
  ticker: TickerSnapshot;
  macro: MacroSnapshot;
  bucketsByTf: Partial<Record<Timeframe, TournamentBucketView>>;
}): GeneratedBundle {
  const { symbol, leverage, candlesByTf, ticker, macro, bucketsByTf } = params;
  const now = Date.now();
  const lev = Math.max(1, Math.min(100, Math.round(leverage)));

  const cards = TIMEFRAMES.map((tf) =>
    buildStrategyCard({
      symbol,
      timeframe: tf,
      leverage: lev,
      candles: candlesByTf[tf] || [],
      ticker,
      macro,
      bucket: bucketsByTf[tf]
    })
  );

  const votes = countTimeframeVotes(cards.map(c => c.direction));
  const { long: longCount, short: shortCount } = votes;
  const overallDirection = decideDirection(votes);

  const overallSummaryCn =
    overallDirection === 'LONG'
      ? `6 大周期中有 ${longCount} 个看多、${shortCount} 个看空，${lev}x 杠杆下优先顺势低吸做多`
      : overallDirection === 'SHORT'
        ? `6 大周期中有 ${shortCount} 个看空、${longCount} 个看多，${lev}x 杠杆下优先顺势反弹做空`
        : `6 大周期多空分歧（${longCount} 多 / ${shortCount} 空），${lev}x 杠杆建议短周期轻仓高抛低吸`;

  return {
    symbol,
    leverage: lev,
    currentPrice: ticker.last,
    overallDirection,
    overallSummaryCn,
    cards,
    currentPriceStrategy: buildCurrentPriceStrategy({ symbol, leverage: lev, ticker, candlesByTf, cards, overallDirection, now }),
    arenaChampions: TIMEFRAMES.map(timeframe => buildArenaChampionStrategy({
      symbol, timeframe, ticker, macro, candles: candlesByTf[timeframe] ?? [], bucket: bucketsByTf[timeframe], now, leverage: lev
    })),
    generatedAt: now
  };
}
