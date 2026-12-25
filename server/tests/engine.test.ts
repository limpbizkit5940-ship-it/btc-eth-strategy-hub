import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Candle, MacroSnapshot, TickerSnapshot } from '../../shared/types.js';
import { buildIndicatorPack, computeTechnicalSummary } from '../engine/indicators.js';
import { buildStrategyCard, estimateLiquidationPrice, getLeverageProfile } from '../engine/leverage.js';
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
