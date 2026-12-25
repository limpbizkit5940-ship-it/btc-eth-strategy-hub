import { Candle, SymbolId, TechnicalIndicatorLight, TechnicalSummary } from '../../shared/types.js';

export function sma(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length === 0 || period <= 0) return out;
  const k = 2 / (period + 1);
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(values: number[], period = 14): number[] {
  const out = new Array<number>(values.length).fill(50);
  if (values.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function macd(values: number[], fast = 12, slow = 26, signal = 9) {
  const emaFast = ema(values, fast);
  const emaSlow = ema(values, slow);
  const line = values.map((_, i) => emaFast[i] - emaSlow[i]);
  const signalLine = ema(line, signal);
  const hist = line.map((v, i) => v - signalLine[i]);
  return { line, signalLine, hist };
}

export function bollingerBands(values: number[], period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper = new Array<number>(values.length).fill(NaN);
  const lower = new Array<number>(values.length).fill(NaN);
  for (let i = period - 1; i < values.length; i++) {
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = values[j] - mid[i];
      variance += diff * diff;
    }
    const std = Math.sqrt(variance / period);
    upper[i] = mid[i] + mult * std;
    lower[i] = mid[i] - mult * std;
  }
  return { upper, mid, lower };
}

export function atr(candles: Candle[], period = 14): number[] {
  const tr = new Array<number>(candles.length).fill(0);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i === 0) {
      tr[i] = c.high - c.low;
    } else {
      const prevClose = candles[i - 1].close;
      tr[i] = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
    }
  }
  const out = new Array<number>(candles.length).fill(0);
  if (candles.length === 0) return out;
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    if (i < period) {
      sum += tr[i];
      out[i] = sum / (i + 1);
    } else {
      out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
    }
  }
  return out;
}

export function adx(candles: Candle[], period = 14): { adx: number[]; plusDi: number[]; minusDi: number[] } {
  const n = candles.length;
  const adxArr = new Array<number>(n).fill(20);
  const plusDi = new Array<number>(n).fill(20);
  const minusDi = new Array<number>(n).fill(20);
  if (n <= period + 1) return { adx: adxArr, plusDi, minusDi };

  const atrArr = atr(candles, period);
  const smoothPlus = new Array<number>(n).fill(0);
  const smoothMinus = new Array<number>(n).fill(0);
  const dx = new Array<number>(n).fill(0);

  for (let i = 1; i < n; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    const pDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const mDm = downMove > upMove && downMove > 0 ? downMove : 0;

    if (i === 1) {
      smoothPlus[i] = pDm;
      smoothMinus[i] = mDm;
    } else {
      smoothPlus[i] = (smoothPlus[i - 1] * (period - 1) + pDm) / period;
      smoothMinus[i] = (smoothMinus[i - 1] * (period - 1) + mDm) / period;
    }

    const curAtr = atrArr[i] || 1e-8;
    plusDi[i] = (100 * smoothPlus[i]) / curAtr;
    minusDi[i] = (100 * smoothMinus[i]) / curAtr;
    const denom = plusDi[i] + minusDi[i];
    dx[i] = denom === 0 ? 0 : (100 * Math.abs(plusDi[i] - minusDi[i])) / denom;
    adxArr[i] = i <= period ? dx[i] : (adxArr[i - 1] * (period - 1) + dx[i]) / period;
  }

  return { adx: adxArr, plusDi, minusDi };
}

export function supertrend(candles: Candle[], period = 10, mult = 3) {
  const n = candles.length;
  const atrArr = atr(candles, period);
  const upperBand = new Array<number>(n).fill(0);
  const lowerBand = new Array<number>(n).fill(0);
  const trend = new Array<1 | -1>(n).fill(1);
  const line = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + mult * atrArr[i];
    const basicLower = hl2 - mult * atrArr[i];

    if (i === 0) {
      upperBand[i] = basicUpper;
      lowerBand[i] = basicLower;
      trend[i] = 1;
      line[i] = lowerBand[i];
      continue;
    }

    upperBand[i] =
      basicUpper < upperBand[i - 1] || candles[i - 1].close > upperBand[i - 1]
        ? basicUpper
        : upperBand[i - 1];
    lowerBand[i] =
      basicLower > lowerBand[i - 1] || candles[i - 1].close < lowerBand[i - 1]
        ? basicLower
        : lowerBand[i - 1];

    if (trend[i - 1] === 1) {
      trend[i] = candles[i].close < lowerBand[i] ? -1 : 1;
    } else {
      trend[i] = candles[i].close > upperBand[i] ? 1 : -1;
    }
    line[i] = trend[i] === 1 ? lowerBand[i] : upperBand[i];
  }
  return { trend, line };
}

export function rollingVwap(candles: Candle[], window = 24): { vwap: number[]; std: number[] } {
  const n = candles.length;
  const vwap = new Array<number>(n).fill(0);
  const std = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - window + 1);
    let pvSum = 0;
    let vSum = 0;
    for (let j = start; j <= i; j++) {
      const typical = (candles[j].high + candles[j].low + candles[j].close) / 3;
      const vol = Math.max(candles[j].volume, 1e-6);
      pvSum += typical * vol;
      vSum += vol;
    }
    const mean = vSum > 0 ? pvSum / vSum : candles[i].close;
    vwap[i] = mean;

    let varSum = 0;
    for (let j = start; j <= i; j++) {
      const typical = (candles[j].high + candles[j].low + candles[j].close) / 3;
      varSum += (typical - mean) * (typical - mean);
    }
    std[i] = Math.sqrt(varSum / Math.max(1, i - start + 1));
  }

  return { vwap, std };
}

export function donchian(candles: Candle[], period = 20): { high: number[]; low: number[] } {
  const n = candles.length;
  const high = new Array<number>(n).fill(0);
  const low = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    let h = -Infinity;
    let l = Infinity;
    for (let j = start; j <= i; j++) {
      if (candles[j].high > h) h = candles[j].high;
      if (candles[j].low < l) l = candles[j].low;
    }
    high[i] = h;
    low[i] = l;
  }
  return { high, low };
}

export function ichimoku(candles: Candle[]) {
  const midpoint = (idx: number, len: number) => {
    const start = Math.max(0, idx - len + 1);
    let h = -Infinity;
    let l = Infinity;
    for (let j = start; j <= idx; j++) {
      if (candles[j].high > h) h = candles[j].high;
      if (candles[j].low < l) l = candles[j].low;
    }
    return (h + l) / 2;
  };
  const tenkan: number[] = [];
  const kijun: number[] = [];
  const spanA: number[] = [];
  const spanB: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    const t = midpoint(i, 9);
    const k = midpoint(i, 26);
    tenkan.push(t);
    kijun.push(k);
    spanA.push((t + k) / 2);
    spanB.push(midpoint(i, 52));
  }
  return { tenkan, kijun, spanA, spanB };
}

/** 肯特纳通道（用于 TTM Squeeze 波动率挤压爆发） */
export function keltnerChannel(candles: Candle[], period = 20, mult = 1.5) {
  const closes = candles.map((c) => c.close);
  const mid = ema(closes, period);
  const atrArr = atr(candles, period);
  const upper = mid.map((m, i) => m + mult * atrArr[i]);
  const lower = mid.map((m, i) => m - mult * atrArr[i]);
  return { upper, mid, lower };
}

/** EWO 艾略特波浪震荡器（E0V1E 策略核心：(EMA5 - EMA35) / Close * 100） */
export function ewo(closes: number[], fast = 5, slow = 35): number[] {
  const ef = ema(closes, fast);
  const es = ema(closes, slow);
  return closes.map((c, i) => (c > 0 ? ((ef[i] - es[i]) / c) * 100 : 0));
}

/** ZLSMA 零延迟线性回归近似均线（2 * EMA - EMA(EMA)） */
export function zlsma(closes: number[], period = 21): number[] {
  const e1 = ema(closes, period);
  const e2 = ema(e1, period);
  return e1.map((v, i) => 2 * v - e2[i]);
}

/** StochRSI（高频合约顺势回调剥头皮核心指标） */
export function stochRsi(closes: number[], rsiPeriod = 14, stochPeriod = 14) {
  const r = rsi(closes, rsiPeriod);
  const k = new Array<number>(closes.length).fill(50);
  for (let i = 0; i < closes.length; i++) {
    const start = Math.max(0, i - stochPeriod + 1);
    let minR = Infinity;
    let maxR = -Infinity;
    for (let j = start; j <= i; j++) {
      if (r[j] < minR) minR = r[j];
      if (r[j] > maxR) maxR = r[j];
    }
    const span = maxR - minR;
    k[i] = span > 1e-6 ? ((r[i] - minR) / span) * 100 : 50;
  }
  const d = sma(k, 3).map((v, i) => (Number.isFinite(v) ? v : k[i]));
  return { k, d };
}

/** Chandelier Exit 吊灯止损翻转趋势 */
export function chandelierExit(candles: Candle[], period = 22, mult = 2.6) {
  const n = candles.length;
  const atrArr = atr(candles, period);
  const trend = new Array<1 | -1>(n).fill(1);
  const longStop = new Array<number>(n).fill(0);
  const shortStop = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = start; j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    const curLong = hh - mult * atrArr[i];
    const curShort = ll + mult * atrArr[i];

    if (i === 0) {
      longStop[i] = curLong;
      shortStop[i] = curShort;
      trend[i] = 1;
      continue;
    }

    longStop[i] = candles[i - 1].close > longStop[i - 1] ? Math.max(curLong, longStop[i - 1]) : curLong;
    shortStop[i] = candles[i - 1].close < shortStop[i - 1] ? Math.min(curShort, shortStop[i - 1]) : curShort;

    if (candles[i].close > shortStop[i - 1]) trend[i] = 1;
    else if (candles[i].close < longStop[i - 1]) trend[i] = -1;
    else trend[i] = trend[i - 1];
  }
  return { trend, longStop, shortStop };
}

export interface SmcStructure {
  swingLow: number;
  swingHigh: number;
  bullSweep: boolean;
  bearSweep: boolean;
  bullFvg: boolean;
  bearFvg: boolean;
  demandZone: number;
  supplyZone: number;
}

export function detectSmcAt(candles: Candle[], idx: number): SmcStructure {
  const c = candles[idx];
  const lookbackStart = Math.max(0, idx - 24);
  let swingLow = Infinity;
  let swingHigh = -Infinity;
  for (let j = lookbackStart; j < idx; j++) {
    if (candles[j].low < swingLow) swingLow = candles[j].low;
    if (candles[j].high > swingHigh) swingHigh = candles[j].high;
  }
  if (!Number.isFinite(swingLow)) swingLow = c.low;
  if (!Number.isFinite(swingHigh)) swingHigh = c.high;

  // 流动性扫损：下影线刺破前低后收盘拉回前低之上（或反之）
  const bullSweep = c.low < swingLow && c.close > swingLow;
  const bearSweep = c.high > swingHigh && c.close < swingHigh;

  // FVG 公允价值缺口（3 根 K 线缺口）
  let bullFvg = false;
  let bearFvg = false;
  if (idx >= 2) {
    bullFvg = candles[idx].low > candles[idx - 2].high;
    bearFvg = candles[idx].high < candles[idx - 2].low;
  }

  return {
    swingLow,
    swingHigh,
    bullSweep,
    bearSweep,
    bullFvg,
    bearFvg,
    demandZone: swingLow + (c.close - swingLow) * 0.25,
    supplyZone: swingHigh - (swingHigh - c.close) * 0.25
  };
}

export interface IndicatorPack {
  closes: number[];
  ema8: number[];
  ema21: number[];
  ema50: number[];
  ema200: number[];
  rsi14: number[];
  macd: ReturnType<typeof macd>;
  bb: ReturnType<typeof bollingerBands>;
  atr14: number[];
  adx14: ReturnType<typeof adx>;
  supertrend: ReturnType<typeof supertrend>;
  vwap: ReturnType<typeof rollingVwap>;
  donchian20: ReturnType<typeof donchian>;
  ichimoku: ReturnType<typeof ichimoku>;
  keltner20: ReturnType<typeof keltnerChannel>;
  ewo: number[];
  zlsma21: number[];
  stochRsi: ReturnType<typeof stochRsi>;
  chandelier: ReturnType<typeof chandelierExit>;
}

export function buildIndicatorPack(candles: Candle[]): IndicatorPack {
  const closes = candles.map((c) => c.close);
  return {
    closes,
    ema8: ema(closes, 8),
    ema21: ema(closes, 21),
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    rsi14: rsi(closes, 14),
    macd: macd(closes, 12, 26, 9),
    bb: bollingerBands(closes, 20, 2),
    atr14: atr(candles, 14),
    adx14: adx(candles, 14),
    supertrend: supertrend(candles, 10, 3),
    vwap: rollingVwap(candles, 24),
    donchian20: donchian(candles, 20),
    ichimoku: ichimoku(candles),
    keltner20: keltnerChannel(candles, 20, 1.5),
    ewo: ewo(closes, 5, 35),
    zlsma21: zlsma(closes, 21),
    stochRsi: stochRsi(closes, 14, 14),
    chandelier: chandelierExit(candles, 22, 2.6)
  };
}

export function computeTechnicalSummary(
  symbol: SymbolId,
  candles15m: Candle[],
  candles1H: Candle[],
  candles4H: Candle[]
): TechnicalSummary {
  const refCandles = candles1H.length >= 30 ? candles1H : candles15m;
  if (refCandles.length < 30) {
    return {
      symbol,
      score: 50,
      rating: 'NEUTRAL',
      ratingCn: '数据同步中',
      buyCount: 0,
      neutralCount: 6,
      sellCount: 0,
      lights: [],
      updatedAt: Date.now()
    };
  }

  const pack = buildIndicatorPack(refCandles);
  const i = refCandles.length - 1;
  const price = refCandles[i].close;

  const pack4h = candles4H.length >= 30 ? buildIndicatorPack(candles4H) : null;
  const i4 = candles4H.length - 1;

  const lights: TechnicalIndicatorLight[] = [];
  let points = 0;

  // 1. 均线多空排列
  const emaBull = pack.ema8[i] > pack.ema21[i] && pack.ema21[i] > pack.ema50[i];
  const emaBear = pack.ema8[i] < pack.ema21[i] && pack.ema21[i] < pack.ema50[i];
  if (emaBull) {
    points += 18;
    lights.push({ name: '均线结构', status: 'BUY', conclusionCn: '多头向上排列' });
  } else if (emaBear) {
    points -= 18;
    lights.push({ name: '均线结构', status: 'SELL', conclusionCn: '空头向下压制' });
  } else {
    lights.push({ name: '均线结构', status: 'NEUTRAL', conclusionCn: '均线交织震荡' });
  }

  // 2. SuperTrend 趋势通道
  if (pack.supertrend.trend[i] === 1) {
    points += 16;
    lights.push({ name: '超级趋势', status: 'BUY', conclusionCn: '处于上涨通道' });
  } else {
    points -= 16;
    lights.push({ name: '超级趋势', status: 'SELL', conclusionCn: '处于下跌通道' });
  }

  // 3. MACD 动能
  const hist = pack.macd.hist[i];
  const prevHist = pack.macd.hist[Math.max(0, i - 1)];
  if (hist > 0 && hist >= prevHist) {
    points += 14;
    lights.push({ name: 'MACD 动能', status: 'BUY', conclusionCn: '多头动能增强' });
  } else if (hist < 0 && hist <= prevHist) {
    points -= 14;
    lights.push({ name: 'MACD 动能', status: 'SELL', conclusionCn: '空头动能放大' });
  } else {
    lights.push({ name: 'MACD 动能', status: 'NEUTRAL', conclusionCn: '动能走平蓄势' });
  }

  // 4. RSI 强弱
  const r = pack.rsi14[i];
  if (r <= 32) {
    points += 10;
    lights.push({ name: 'RSI 强弱', status: 'BUY', conclusionCn: '超卖区孕育反弹' });
  } else if (r >= 68) {
    points -= 10;
    lights.push({ name: 'RSI 强弱', status: 'SELL', conclusionCn: '超买区防回落' });
  } else if (r > 54) {
    points += 8;
    lights.push({ name: 'RSI 强弱', status: 'BUY', conclusionCn: '买盘力量占优' });
  } else if (r < 46) {
    points -= 8;
    lights.push({ name: 'RSI 强弱', status: 'SELL', conclusionCn: '卖盘力量偏强' });
  } else {
    lights.push({ name: 'RSI 强弱', status: 'NEUTRAL', conclusionCn: '多空力量均衡' });
  }

  // 5. 布林带位置
  const upper = pack.bb.upper[i];
  const lower = pack.bb.lower[i];
  const mid = pack.bb.mid[i];
  if (price <= lower * 1.003) {
    points += 12;
    lights.push({ name: '布林通道', status: 'BUY', conclusionCn: '触及下轨支撑区' });
  } else if (price >= upper * 0.997) {
    points -= 12;
    lights.push({ name: '布林通道', status: 'SELL', conclusionCn: '触及上轨压力区' });
  } else if (price > mid) {
    points += 6;
    lights.push({ name: '布林通道', status: 'BUY', conclusionCn: '运行在中轨上方' });
  } else {
    points -= 6;
    lights.push({ name: '布林通道', status: 'SELL', conclusionCn: '运行在中轨下方' });
  }

  // 6. 大级别 4H 趋势共振
  if (pack4h) {
    if (pack4h.supertrend.trend[i4] === 1 && pack4h.ema21[i4] >= pack4h.ema50[i4]) {
      points += 16;
      lights.push({ name: '4H 大势', status: 'BUY', conclusionCn: '大级别趋势偏多' });
    } else if (pack4h.supertrend.trend[i4] === -1 && pack4h.ema21[i4] <= pack4h.ema50[i4]) {
      points -= 16;
      lights.push({ name: '4H 大势', status: 'SELL', conclusionCn: '大级别趋势偏空' });
    } else {
      lights.push({ name: '4H 大势', status: 'NEUTRAL', conclusionCn: '大级别方向未明' });
    }
  } else {
    lights.push({ name: '机构均价', status: price >= pack.vwap.vwap[i] ? 'BUY' : 'SELL', conclusionCn: price >= pack.vwap.vwap[i] ? '站稳机构成本线上' : '承压于机构成本线下' });
  }

  const score = Math.max(0, Math.min(100, Math.round(50 + points * 0.55)));
  let rating: TechnicalSummary['rating'] = 'NEUTRAL';
  let ratingCn = '中性震荡';
  if (score >= 74) {
    rating = 'STRONG_BUY';
    ratingCn = '强烈看多';
  } else if (score >= 58) {
    rating = 'BUY';
    ratingCn = '偏多买入';
  } else if (score <= 26) {
    rating = 'STRONG_SELL';
    ratingCn = '强烈看空';
  } else if (score <= 42) {
    rating = 'SELL';
    ratingCn = '偏空卖出';
  }

  return {
    symbol,
    score,
    rating,
    ratingCn,
    buyCount: lights.filter((l) => l.status === 'BUY').length,
    neutralCount: lights.filter((l) => l.status === 'NEUTRAL').length,
    sellCount: lights.filter((l) => l.status === 'SELL').length,
    lights,
    updatedAt: Date.now()
  };
}
