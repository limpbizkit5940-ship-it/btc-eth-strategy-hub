import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Candle, Direction, MacroSnapshot, TickerSnapshot, Timeframe, TIMEFRAMES, TournamentBucketView } from '../../shared/types.js';
import { buildIndicatorPack, computeTechnicalSummary } from '../engine/indicators.js';
import { buildArenaChampionStrategy, buildStrategyCard, estimateLiquidationPrice, generateAllTimeframeBundle, getLeverageProfile } from '../engine/leverage.js';
import { STRATEGIES } from '../engine/strategies.js';
import { TournamentEngine } from '../engine/tournament.js';

function makeSyntheticCandles(count = 200, base = 50000): Candle[] {
  const out: Candle[] = [];
  let price = base;
  const start = Date.now() - count * 5 * 60_000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 8) * 180 + (i % 13 === 0 ? -140 : 40);
    const open = price;
    const close = Math.max(1000, open + wave);
    const high = Math.max(open, close) + 120;
    const low = Math.min(open, close) - 120;
    out.push({
      ts: start + i * 5 * 60_000,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 20) * 15
    });
    price = close;
  }
  return out;
}

const mockTicker: TickerSnapshot = {
  symbol: 'BTC',
  instId: 'BTC-USDT-SWAP',
  last: 52000,
  open24h: 51000,
  high24h: 52500,
  low24h: 50500,
  changePct24h: 1.96,
  volCcy24h: 90000,
  fundingRate: -0.00012,
  nextFundingTime: Date.now() + 3600_000,
  openInterestUsd: 1_800_000_000,
  longShortRatio: 1.15,
  updatedAt: Date.now()
};

const mockMacro: MacroSnapshot = {
  fearGreed: { value: 25, label: 'Fear', labelCn: '恐慌偏弱', previousValue: 22, updatedAt: Date.now() },
  forex: {
    usdCny: 6.72,
    eurUsd: 1.1,
    usdJpy: 148,
    gbpUsd: 1.28,
    dxyEstimate: 99.8,
    usdTrend: 'WEAK',
    impactCn: '美元偏弱',
    updatedAt: Date.now()
  },
  news: {
    score: 24,
    sentiment: 'BULLISH',
    summaryCn: '快讯偏利好',
    items: [],
    updatedAt: Date.now()
  },
  globalScore: 22,
  globalBias: 'BULLISH',
  oneLinerCn: '综合宏观偏多',
  updatedAt: Date.now()
};

test('16 套 GitHub 第一梯队与永续合约冠军策略全部能稳定运行并输出有效信号', () => {
  assert.equal(STRATEGIES.length, 16);
  const candles = makeSyntheticCandles(160);
  const pack = buildIndicatorPack(candles);

  for (const s of STRATEGIES) {
    const sig = s.evaluate({
      candles,
      pack,
      index: candles.length - 1,
      ticker: mockTicker,
      macro: mockMacro
    });
    assert.ok(['LONG', 'SHORT', 'WAIT'].includes(sig.direction));
    assert.ok(sig.entryPrice > 0);
    assert.ok(sig.reasonCn.length > 0);
  }

  const tech = computeTechnicalSummary('BTC', candles, candles, candles);
  assert.ok(tech.score >= 0 && tech.score <= 100);
  assert.equal(tech.lights.length, 6);
});

test('不同杠杆倍数（10x vs 100x）动态切换策略止损宽度且绝不超出强平线', () => {
  const candles = makeSyntheticCandles(160, 51500);
  const card10 = buildStrategyCard({
    symbol: 'BTC',
    timeframe: '15m',
    leverage: 10,
    candles,
    ticker: mockTicker,
    macro: mockMacro
  });
  const card100 = buildStrategyCard({
    symbol: 'BTC',
    timeframe: '15m',
    leverage: 100,
    candles,
    ticker: mockTicker,
    macro: mockMacro
  });

  // 100x 止损百分比必须明显窄于 10x，且严格在预估强平价安全区内
  assert.ok(card100.stopLossPct < card10.stopLossPct);
  assert.ok(card100.stopLossPct < 0.55);
  assert.equal(card100.riskLevel, 'EXTREME');
  assert.ok(card100.recommendedPositionPct <= 2);
  assert.equal(card100.takeProfits.length, 3);

  const liqLong100 = estimateLiquidationPrice(50000, 'LONG', 100, 'BTC');
  assert.ok(liqLong100 < 50000 && liqLong100 > 49500);
  assert.equal(getLeverageProfile(100).riskLevel, 'EXTREME');
});

test('多轮累计淘汰赛制：前 9 小轮只记黄牌不淘汰，满 10 小轮正式淘汰黄牌最多者', () => {
  const tmpFile = path.join(os.tmpdir(), `tournament-test-${Date.now()}.json`);
  try {
    const engine = new TournamentEngine({
      persistPath: tmpFile,
      roundsPerMajorCycle: 10,
      minSurvivors: 3
    });

    const candles = makeSyntheticCandles(200, 50000);
    engine.warmupFromHistoricalCandles('BTC', '5m', candles, mockTicker, mockMacro);

    let bucket = engine.getBucketView('BTC', '5m');
    // 热身 6 小轮后：不应有人被淘汰，但应该已经有黄牌记录
    assert.equal(bucket.majorCycle, 1);
    assert.equal(bucket.minorRound, 6);
    assert.equal(bucket.activeCount, 16);
    assert.equal(bucket.eliminatedCount, 0);
    const totalStrikesAfter6 = bucket.strategies.reduce((acc, s) => acc + s.bottomStrikes, 0);
    assert.equal(totalStrikesAfter6, 6);

    // 再推进 3 小轮（共 9 小轮）：仍不淘汰
    for (let k = 0; k < 3; k++) {
      engine.forceAdvanceMinorRound('BTC', '5m', 51000 + k * 50);
    }
    bucket = engine.getBucketView('BTC', '5m');
    assert.equal(bucket.minorRound, 9);
    assert.equal(bucket.activeCount, 16);
    assert.equal(bucket.eliminatedCount, 0);

    // 推进第 10 小轮：触发大轮真淘汰！淘汰累计黄牌最多者，进入第 2 大轮，剩余黄牌清零
    engine.forceAdvanceMinorRound('BTC', '5m', 51200);
    bucket = engine.getBucketView('BTC', '5m');
    assert.equal(bucket.majorCycle, 2);
    assert.equal(bucket.minorRound, 0);
    assert.equal(bucket.activeCount, 15);
    assert.equal(bucket.eliminatedCount, 1);
    assert.equal(bucket.eliminationLog.length, 1);
    // 存活者的本大轮黄牌必须已清零
    for (const st of bucket.strategies.filter((s) => s.status === 'ACTIVE')) {
      assert.equal(st.bottomStrikes, 0);
    }
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('手动价格快照只使用新鲜欧易报价；多空锚定原风控、净票和平票能给完整点位', () => {
  const now = Date.now();
  const candles = makeSyntheticCandles(170);
  const byTimeframe = Object.fromEntries(TIMEFRAMES.map(tf => [tf, candles])) as Record<Timeframe, Candle[]>;
  const ticker = { ...mockTicker, last: 50346, marketQuoteAt: now - 100 };
  const all = STRATEGIES.map(strategy => strategy.evaluate);
  const use = (direction: Direction) => STRATEGIES.forEach(s => {
    s.evaluate = () => ({ direction, confidence: 70, entryPrice: 50000, rawStopLoss: 49000, rawTakeProfit: 52000, reasonCn: '验收模拟' });
  });
  const generate = (quote = ticker, data = byTimeframe) => generateAllTimeframeBundle({
    symbol: 'BTC', leverage: 10, candlesByTf: data, ticker: quote,
    macro: mockMacro, bucketsByTf: {}
  });
  try {
    for (const direction of ['LONG', 'SHORT'] as const) {
      use(direction);
      const result = generate();
      assert.equal(result.cards.length, 6);
      const card = result.currentPriceStrategy!;
      assert.equal(card.price, 50346);
      assert.equal(card.quotedAt, now - 100);
      assert.equal(card.direction, direction);
      assert.equal(card.status, 'READY');
      assert.equal(card.registeredStrategies, 16);
      assert.equal(direction === 'LONG' ? card.timeframeVotes.long : card.timeframeVotes.short, 6);
      assert.equal(card.takeProfits.length, 3);
      const stopDistance = Math.abs(50346 - card.stopLoss!);
      assert.ok(direction === 'LONG' ? card.stopLoss! < 50346 : card.stopLoss! > 50346);
      assert.ok(Math.abs(Math.abs(card.takeProfits[0].price - 50346) - stopDistance * 1.5) < 0.11);
    }
    for (const quote of [{ ...ticker, marketQuoteAt: now - 31_000 }, { ...ticker, marketQuoteAt: undefined },
      { ...ticker, last: 0 }, { ...ticker, marketQuoteAt: now + 10_000 }]) {
      const card = generate(quote as typeof ticker).currentPriceStrategy!;
      assert.equal(card.status, 'NO_QUOTE');
      assert.equal(card.price, null);
      assert.equal(card.stopLoss, null);
      assert.equal(card.takeProfits.length, 0);
    }
    const noCandles = generate(ticker, { ...byTimeframe, '5m': [] }).currentPriceStrategy!;
    assert.equal(noCandles.status, 'NO_DATA');
    const staleCandles = candles.map(c => ({ ...c, ts: c.ts - 4 * 60 * 60_000 }));
    assert.equal(generate(ticker, { ...byTimeframe, '5m': staleCandles }).currentPriceStrategy?.status, 'NO_DATA');
    const datasets = Object.fromEntries(TIMEFRAMES.map(tf => [tf, [...candles]])) as Record<Timeframe, Candle[]>;
    STRATEGIES.forEach(s => {
      s.evaluate = ({ candles: current }) => ({
        direction: current === datasets['5m'] || current === datasets['15m'] ? 'LONG' : current === datasets['30m'] ? 'SHORT' : 'WAIT',
        confidence: 70, entryPrice: 50000, rawStopLoss: 49000, rawTakeProfit: 52000, reasonCn: '验收模拟'
      });
    });
    const net = generate(ticker, datasets).currentPriceStrategy!;
    assert.deepEqual(net.timeframeVotes, { long: 2, short: 1, wait: 3 });
    assert.equal(net.directionSource, 'CYCLE_NET');
    assert.equal(net.status, 'READY');
    assert.equal(net.direction, 'LONG');
    assert.equal(net.price, 50346);
    assert.ok(net.stopLoss! < 50346 && net.takeProfits.every(p => p.price > 50346));
    assert.equal(net.takeProfits.length, 3);
    use('WAIT');
    const quiet = generate().currentPriceStrategy!;
    assert.deepEqual(quiet.timeframeVotes, { long: 0, short: 0, wait: 6 });
    assert.equal(quiet.status, 'READY');
    assert.equal(quiet.directionSource, 'CLOSED_EMA');
    const closed = candles.filter(bar => bar.ts + 5 * 60_000 <= quiet.generatedAt);
    const ind = buildIndicatorPack(closed);
    const i = closed.length - 1;
    assert.equal(quiet.direction, ind.ema8[i] >= ind.ema21[i] ? 'LONG' : 'SHORT');
    assert.equal(quiet.price, 50346);
    assert.equal(quiet.takeProfits.length, 3);
  } finally {
    STRATEGIES.forEach((s, i) => { s.evaluate = all[i]; });
  }
});

test('六池独立读取后台第一名，区别于高杠杆重排；再次生成反映冠军更换', () => {
  const now = Date.now();
  const candles = makeSyntheticCandles(160);
  const minute = 60_000;
  const durations: Record<Timeframe, number> = { '5m':5*minute, '15m':15*minute, '30m':30*minute, '1H':60*minute, '4H':240*minute, '1D':1440*minute };
  const byTimeframe = Object.fromEntries(TIMEFRAMES.map(tf => [tf, candles.map((x, i) => ({
    ...x, ts: now - (candles.length - i) * durations[tf]
  }))])) as Record<Timeframe, Candle[]>;
  const ticker = { ...mockTicker, marketQuoteAt: now - 100 };
  const tour = new TournamentEngine({ persistPath: path.join(os.tmpdir(), 'btc-champion-fixture-' + now + '.json') });
  const a = STRATEGIES.find(s => s.id === 'supertrend_atr')!;
  const b = STRATEGIES.find(s => s.id === 'nfi_multi')!;
  const evals = [a.evaluate, b.evaluate];
  a.evaluate = () => ({ direction: 'SHORT', confidence: 60, reasonCn: '冠军 A 的专属信号', entryPrice: 50100, rawStopLoss: 50500, rawTakeProfit: 49350 });
  b.evaluate = () => ({ direction: 'WAIT', confidence: 50, reasonCn: '冠军 B 暂时观望', entryPrice: 51000, rawStopLoss: 49900, rawTakeProfit: 52300 });
  const bucket = (tf: Timeframe, champion: typeof a): TournamentBucketView => {
    const base = tour.getBucketView('BTC', tf);
    const first = base.strategies.find(s => s.strategyId === champion.id)!;
    const second = base.strategies.find(s => s.strategyId === (champion.id === a.id ? b.id : a.id))!;
    return {
      ...base, minorRound: 2, activeCount: 2, championStrategyId: first.strategyId,
      championStrategyName: first.strategyName, championSourceRepo: first.sourceRepo,
      strategies: [{ ...first, compositeScore: 1 }, { ...second, compositeScore: 0 }]
    };
  };
  const generate = (bucketsByTf: Record<Timeframe, TournamentBucketView>, quote = ticker) => generateAllTimeframeBundle({
    symbol: 'BTC', leverage: 50, candlesByTf: byTimeframe, ticker: quote, macro: mockMacro, bucketsByTf
  });
  try {
    const buckets = Object.fromEntries(TIMEFRAMES.map((tf, i) => [tf, bucket(tf, i % 2 === 0 ? a : b)])) as Record<Timeframe, TournamentBucketView>;
    const first = generate(buckets);
    assert.notEqual(first.cards[0].championStrategyId, a.id);
    const champions = first.arenaChampions!;
    assert.deepEqual(champions.map(c => c.timeframe), TIMEFRAMES);
    assert.deepEqual(champions.map(c => c.strategyId), [a.id, b.id, a.id, b.id, a.id, b.id]);
    const round = (n: number) => Number(n.toFixed(1));
    assert.deepEqual([champions[0].direction, champions[0].entryPrice, champions[0].stopLoss, champions[0].takeProfit],
      ['SHORT', ticker.last, round(ticker.last * (50500 / 50100)), round(ticker.last * (49350 / 50100))]);
    assert.equal(champions[0].directionSource, 'CHAMPION');
    for (const i of [1, 3, 5]) {
      const c = champions[i];
      assert.equal(c.nativeDirection, 'WAIT');
      assert.equal(c.status, 'READY');
      assert.equal(c.directionSource, 'CLOSED_TREND');
      assert.equal(c.entryPrice, ticker.last);
      assert.ok(c.fallbackBasis);
      assert.ok(c.direction === 'LONG' ? c.stopLoss! < ticker.last && c.takeProfit! > ticker.last :
        c.direction === 'SHORT' && c.stopLoss! > ticker.last && c.takeProfit! < ticker.last);
    }
    const flat = byTimeframe['15m'].map(bar => ({ ...bar, open: 52000, close: 52000, low: 51900, high: 52100 }));
    const slowLeverage = buildArenaChampionStrategy({ symbol: 'BTC', timeframe: '15m', candles: flat, ticker,
      macro: mockMacro, leverage: 10, bucket: buckets['15m'], now });
    const fastLeverage = buildArenaChampionStrategy({ symbol: 'BTC', timeframe: '15m', candles: flat, ticker,
      macro: mockMacro, leverage: 100, bucket: buckets['15m'], now });
    assert.equal(slowLeverage.direction, 'LONG');
    assert.match(slowLeverage.fallbackBasis ?? '', /均线及前后收盘持平/);
    assert.ok(Math.abs(fastLeverage.stopLoss! - ticker.last) < Math.abs(slowLeverage.stopLoss! - ticker.last));
    const closedMissing = buildArenaChampionStrategy({ symbol: 'BTC', timeframe: '15m', candles: byTimeframe['15m'].slice(-30).map(bar => ({
      ...bar, ts: bar.ts + 1000
    })), ticker, macro: mockMacro, bucket: buckets['15m'], now });
    assert.equal(closedMissing.status, 'NO_DATA');
    assert.equal(closedMissing.takeProfit, null);
    assert.ok(champions.every(row => row.referenceEntryPrice === first.currentPriceStrategy?.price
      && row.quotedAt === first.currentPriceStrategy?.quotedAt));
    const swapped = generate({ ...buckets, '5m': bucket('5m', b), '15m': bucket('15m', a) }).arenaChampions!;
    assert.equal(swapped[0].strategyId, b.id);
    assert.equal(swapped[1].strategyId, a.id);
    assert.equal(swapped[0].referenceEntryPrice, ticker.last);
    b.evaluate = () => ({ direction: 'LONG', confidence: 65, reasonCn: '新冠军做多', entryPrice: 50000, rawStopLoss: 49700, rawTakeProfit: 50700 });
    const nextQuote = { ...ticker, last: 50346, marketQuoteAt: now };
    const next = generate({ ...buckets, '5m': bucket('5m', b), '15m': bucket('15m', a) }, nextQuote);
    assert.ok(next.arenaChampions?.every(row => row.referenceEntryPrice === 50346 && row.quotedAt === nextQuote.marketQuoteAt));
    const newWinner = next.arenaChampions![0];
    assert.deepEqual([newWinner.strategyId, newWinner.direction, newWinner.entryPrice, newWinner.stopLoss, newWinner.takeProfit],
      [b.id, 'LONG', 50346, round(50346 * (49700 / 50000)), round(50346 * (50700 / 50000))]);
    assert.ok(next.arenaChampions![1].stopLoss! > 50346 && next.arenaChampions![1].takeProfit! < 50346);
    const noHistory = buildArenaChampionStrategy({ symbol: 'BTC', timeframe: '5m', candles: [], ticker: nextQuote,
      macro: mockMacro, bucket: buckets['5m'], now });
    assert.equal(noHistory.status, 'NO_DATA');
    assert.equal(noHistory.referenceEntryPrice, 50346);
    assert.equal(noHistory.stopLoss, null);
    const none = generate({ ...buckets, '5m': buckets['15m'] }).arenaChampions![0];
    assert.equal(none.status, 'NO_CHAMPION');
    assert.equal(none.strategyId, null);
    const cold = generate({ ...buckets, '5m': tour.getBucketView('BTC', '5m') }).arenaChampions![0];
    assert.equal(cold.status, 'NO_CHAMPION');
    const staleQuote = buildArenaChampionStrategy({ symbol: 'BTC', timeframe: '5m', candles, ticker: { ...ticker, marketQuoteAt: now - 40_000 },
      macro: mockMacro, bucket: buckets['5m'], now });
    assert.equal(staleQuote.status, 'NO_DATA');
    assert.equal(staleQuote.strategyId, a.id);
    assert.equal(staleQuote.takeProfit, null);
    assert.equal(staleQuote.referenceEntryPrice, null);
    assert.equal(staleQuote.quotedAt, null);
  } finally {
    [a.evaluate, b.evaluate] = evals;
  }
});

test('观望卡片不强行按做多计算点位；建议仓位按真实止损幅度动态调整', () => {
  const flatCandles = makeSyntheticCandles(160, 52000).map((bar) => ({
    ...bar,
    open: 52000,
    close: 52000,
    high: 52020,
    low: 51980
  }));
  const neutralMacro: MacroSnapshot = { ...mockMacro, globalScore: -1, globalBias: 'NEUTRAL' };
  const all = STRATEGIES.map((s) => s.evaluate);
  try {
    STRATEGIES.forEach((s) => {
      s.evaluate = () => ({
        direction: 'WAIT',
        confidence: 45,
        entryPrice: 52000,
        rawStopLoss: 51000,
        rawTakeProfit: 54000,
        reasonCn: '模拟震荡观望'
      });
    });
    const waitCard = buildStrategyCard({
      symbol: 'BTC',
      timeframe: '15m',
      leverage: 10,
      candles: flatCandles,
      ticker: mockTicker,
      macro: neutralMacro
    });
    assert.equal(waitCard.direction, 'WAIT');
    assert.equal(waitCard.entryPrice, 0);
    assert.equal(waitCard.stopLoss, 0);
    assert.equal(waitCard.stopLossPct, 0);
    assert.equal(waitCard.leveragedLossPct, 0);
    assert.equal(waitCard.liquidationPrice, 0);
    assert.equal(waitCard.takeProfits.length, 0);
    assert.equal(waitCard.recommendedPositionPct, 0);

    // 动态仓位：相同 10x 杠杆下，窄波动（窄止损）比宽波动（宽止损）给出更高的建议仓位
    STRATEGIES.forEach((s) => {
      s.evaluate = () => ({
        direction: 'LONG',
        confidence: 70,
        entryPrice: 52000,
        rawStopLoss: 51000,
        rawTakeProfit: 54000,
        reasonCn: '模拟做多'
      });
    });
    const narrowCandles = makeSyntheticCandles(160, 52000).map((bar, i) => ({
      ...bar,
      open: 52000,
      close: 52000 + (i % 2 === 0 ? 40 : -40),
      high: 52120,
      low: 51880
    }));
    const wideCandles = makeSyntheticCandles(160, 52000).map((bar, i) => ({
      ...bar,
      open: 52000,
      close: 52000 + (i % 2 === 0 ? 400 : -400),
      high: 53600,
      low: 50400
    }));
    const narrowCard = buildStrategyCard({
      symbol: 'BTC',
      timeframe: '5m',
      leverage: 10,
      candles: narrowCandles,
      ticker: mockTicker,
      macro: mockMacro
    });
    const wideCard = buildStrategyCard({
      symbol: 'BTC',
      timeframe: '1D',
      leverage: 10,
      candles: wideCandles,
      ticker: mockTicker,
      macro: mockMacro
    });
    assert.ok(narrowCard.leveragedLossPct < wideCard.leveragedLossPct);
    assert.ok(narrowCard.recommendedPositionPct > wideCard.recommendedPositionPct);
    assert.ok(narrowCard.recommendedPositionPct <= 22 && wideCard.recommendedPositionPct >= 1);
  } finally {
    STRATEGIES.forEach((s, i) => {
      s.evaluate = all[i];
    });
  }
});
