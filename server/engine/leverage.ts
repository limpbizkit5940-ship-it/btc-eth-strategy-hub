import {
  Candle,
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
      confidence: 0,
      currentPrice,
      entryPrice: currentPrice,
      entryZoneLow: currentPrice,
      entryZoneHigh: currentPrice,
      stopLoss: currentPrice,
      stopLossPct: 0,
      leveragedLossPct: 0,
      takeProfits: [],
      liquidationPrice: currentPrice,
      leverage: lev,
      leverageModeCn: profile.modeCn,
      recommendedPositionPct: profile.recommendedPositionPct,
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
  let finalReason = champSignal.reasonCn;
  let finalConf = champSignal.confidence;

  if (finalDir === 'WAIT') {
    const macroBoost = macro.globalScore / 40; // -2.5 .. +2.5
    if (longVotes >= 2 && longWeight + macroBoost > shortWeight * 1.35) {
      finalDir = 'LONG';
      finalConf = Math.min(76, 56 + longVotes * 4);
      finalReason = `冠军策略谨慎观望，但本周期 ${longVotes} 套存活策略与宏观共振看多，建议挂单回调低吸`;
    } else if (shortVotes >= 2 && shortWeight - macroBoost > longWeight * 1.35) {
      finalDir = 'SHORT';
      finalConf = Math.min(76, 56 + shortVotes * 4);
      finalReason = `冠军策略谨慎观望，但本周期 ${shortVotes} 套存活策略与宏观共振看空，建议反抽高空`;
    } else {
      // 即使整体偏震荡，也根据技术趋势给出明确的倾向性挂单参考（不让用户面对空白）
      const emaBias = pack.ema8[lastIdx] >= pack.ema21[lastIdx];
      const macroBiasBull = macro.globalScore >= 0;
      if (emaBias && macroBiasBull) {
        finalDir = 'LONG';
        finalConf = 54;
        finalReason = '当前处于震荡蓄势，结合均线与全局情绪偏向低多，建议挂回调位轻仓试单';
      } else if (!emaBias && !macroBiasBull) {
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

  // 根据杠杆档位精确计算：进场价、进场挂单区间、止损价、强平价、TP1/TP2/TP3
  const dirForMath: 'LONG' | 'SHORT' = finalDir === 'SHORT' ? 'SHORT' : 'LONG';

  // 高杠杆下把进场价向更优位置微调（鼓励限价挂单减少滑点）
  const pullbackDelta = Math.min(atrVal * profile.entryPullbackAtr, currentPrice * (0.18 / Math.sqrt(lev)));
  const entryPrice = roundPrice(
    dirForMath === 'LONG' ? currentPrice - pullbackDelta : currentPrice + pullbackDelta,
    symbol
  );
  const zoneHalf = Math.max(atrVal * 0.14, currentPrice * 0.0007);
  const entryZoneLow = roundPrice(entryPrice - zoneHalf, symbol);
  const entryZoneHigh = roundPrice(entryPrice + zoneHalf, symbol);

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

  return {
    symbol,
    timeframe,
    timeframeLabel: TIMEFRAME_LABELS[timeframe],
    direction: finalDir,
    directionCn: finalDir === 'LONG' ? '做多' : finalDir === 'SHORT' ? '做空' : '观望',
    confidence: Math.round(finalConf),
    currentPrice: roundPrice(currentPrice, symbol),
    entryPrice,
    entryZoneLow,
    entryZoneHigh,
    stopLoss,
    stopLossPct: Number((actualSlPct * 100).toFixed(2)),
    leveragedLossPct,
    takeProfits,
    liquidationPrice: liqPrice,
    leverage: lev,
    leverageModeCn: profile.modeCn,
    recommendedPositionPct: profile.recommendedPositionPct,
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

export function generateAllTimeframeBundle(params: {
  symbol: SymbolId;
  leverage: number;
  candlesByTf: Record<Timeframe, Candle[]>;
  ticker: TickerSnapshot;
  macro: MacroSnapshot;
  bucketsByTf: Partial<Record<Timeframe, TournamentBucketView>>;
}): GeneratedBundle {
  const { symbol, leverage, candlesByTf, ticker, macro, bucketsByTf } = params;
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

  const longCount = cards.filter((c) => c.direction === 'LONG').length;
  const shortCount = cards.filter((c) => c.direction === 'SHORT').length;
  let overallDirection: Direction = 'WAIT';
  if (longCount >= shortCount + 2) overallDirection = 'LONG';
  else if (shortCount >= longCount + 2) overallDirection = 'SHORT';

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
    generatedAt: Date.now()
  };
}
