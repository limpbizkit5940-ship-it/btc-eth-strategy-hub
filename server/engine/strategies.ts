import { Candle, Direction, MacroSnapshot, TickerSnapshot } from '../../shared/types.js';
import { IndicatorPack, detectSmcAt } from './indicators.js';

export interface StrategyMetadata {
  id: string;
  name: string;
  sourceRepo: string;
  styleTag: string;
  /** 对高杠杆（50x-100x）的天然适配加权系数 */
  highLevAffinity: number;
}

export interface RawStrategySignal {
  direction: Direction;
  confidence: number; // 0..100
  entryPrice: number;
  rawStopLoss: number;
  rawTakeProfit: number;
  reasonCn: string;
}

export interface StrategyContext {
  candles: Candle[];
  pack: IndicatorPack;
  index: number;
  ticker?: TickerSnapshot;
  macro?: MacroSnapshot;
}

export interface QuantStrategy extends StrategyMetadata {
  evaluate: (ctx: StrategyContext) => RawStrategySignal;
}

function makeWait(price: number, reasonCn: string): RawStrategySignal {
  return {
    direction: 'WAIT',
    confidence: 35,
    entryPrice: price,
    rawStopLoss: price * 0.99,
    rawTakeProfit: price * 1.015,
    reasonCn
  };
}

/**
 * 10 套来自 GitHub 第一梯队高星开源项目的核心策略
 */
export const STRATEGIES: QuantStrategy[] = [
  {
    id: 'nfi_multi',
    name: 'NFI 多因子共振',
    sourceRepo: 'iterativv/NostalgiaForInfinity',
    styleTag: '多指标共振',
    highLevAffinity: 1.15,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const r = pack.rsi14[index];
      const rPrev = pack.rsi14[Math.max(0, index - 1)];
      const e8 = pack.ema8[index];
      const e21 = pack.ema21[index];
      const e50 = pack.ema50[index];
      const bbLow = pack.bb.lower[index];
      const bbUp = pack.bb.upper[index];

      // 多头：趋势不破 + RSI 超跌回勾 或 顺势回踩均线
      if ((c.close <= bbLow * 1.006 && r > rPrev && r < 42) || (e8 > e21 && e21 >= e50 && r > 44 && r < 66 && c.close >= e21)) {
        const entry = Math.min(c.close, e8 > 0 ? (c.close + e8) / 2 : c.close);
        return {
          direction: 'LONG',
          confidence: r < 42 ? 78 : 72,
          entryPrice: entry,
          rawStopLoss: entry - atr * 1.5,
          rawTakeProfit: entry + atr * 2.8,
          reasonCn: r < 42 ? 'NFI 超跌下轨回勾，短线反弹共振' : 'NFI 均线多头排列且 RSI 处于健康拉升区'
        };
      }

      if ((c.close >= bbUp * 0.994 && r < rPrev && r > 58) || (e8 < e21 && e21 <= e50 && r < 56 && r > 34 && c.close <= e21)) {
        const entry = Math.max(c.close, e8 > 0 ? (c.close + e8) / 2 : c.close);
        return {
          direction: 'SHORT',
          confidence: r > 58 ? 78 : 72,
          entryPrice: entry,
          rawStopLoss: entry + atr * 1.5,
          rawTakeProfit: entry - atr * 2.8,
          reasonCn: r > 58 ? 'NFI 冲高上轨拐头，空头压制共振' : 'NFI 均线空头压制且反弹乏力'
        };
      }
      return makeWait(c.close, 'NFI 多因子条件未完全共振，等待回踩');
    }
  },
  {
    id: 'binh_cluc',
    name: 'BinH+Cluc 抄底反弹',
    sourceRepo: 'freqtrade/freqtrade-strategies',
    styleTag: '布林均值回归',
    highLevAffinity: 1.12,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const bbLow = pack.bb.lower[index];
      const bbUp = pack.bb.upper[index];
      const bbMid = pack.bb.mid[index];
      const r = pack.rsi14[index];

      if (c.low <= bbLow * 1.004 && c.close > c.open * 0.998 && r < 45) {
        return {
          direction: 'LONG',
          confidence: 76,
          entryPrice: c.close,
          rawStopLoss: Math.min(c.low, c.close - atr * 1.3),
          rawTakeProfit: Math.max(bbMid, c.close + atr * 2.2),
          reasonCn: 'BinH+Cluc 捕捉到布林下轨止跌企稳信号'
        };
      }
      if (c.high >= bbUp * 0.996 && c.close < c.open * 1.002 && r > 55) {
        return {
          direction: 'SHORT',
          confidence: 76,
          entryPrice: c.close,
          rawStopLoss: Math.max(c.high, c.close + atr * 1.3),
          rawTakeProfit: Math.min(bbMid, c.close - atr * 2.2),
          reasonCn: 'BinH+Cluc 捕捉到布林上轨滞涨回落信号'
        };
      }
      return makeWait(c.close, '价格位于布林带中段，未触及极值反转位');
    }
  },
  {
    id: 'supertrend_atr',
    name: 'Supertrend 超级趋势',
    sourceRepo: 'freqtrade/SupertrendStrategy',
    styleTag: '顺势趋势跟踪',
    highLevAffinity: 0.95,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const stTrend = pack.supertrend.trend[index];
      const stPrev = pack.supertrend.trend[Math.max(0, index - 1)];
      const stLine = pack.supertrend.line[index];
      const hist = pack.macd.hist[index];

      if (stTrend === 1 && (stPrev === -1 || hist > 0)) {
        const dist = Math.max(atr * 1.1, Math.min(c.close - stLine, atr * 2.5));
        return {
          direction: 'LONG',
          confidence: stPrev === -1 ? 82 : 70,
          entryPrice: c.close,
          rawStopLoss: c.close - dist,
          rawTakeProfit: c.close + dist * 2.1,
          reasonCn: stPrev === -1 ? 'Supertrend 刚刚翻多，启动上涨波段' : 'Supertrend 持续多头通道且 MACD 配合'
        };
      }
      if (stTrend === -1 && (stPrev === 1 || hist < 0)) {
        const dist = Math.max(atr * 1.1, Math.min(stLine - c.close, atr * 2.5));
        return {
          direction: 'SHORT',
          confidence: stPrev === 1 ? 82 : 70,
          entryPrice: c.close,
          rawStopLoss: c.close + dist,
          rawTakeProfit: c.close - dist * 2.1,
          reasonCn: stPrev === 1 ? 'Supertrend 刚刚翻空，启动下跌波段' : 'Supertrend 持续空头通道且动能向下'
        };
      }
      return makeWait(c.close, 'Supertrend 方向与 MACD 存在背离，暂不追单');
    }
  },
  {
    id: 'smc_orderblock',
    name: 'SMC 机构订单块 & 扫损',
    sourceRepo: 'joshyattridge/smart-money-concepts',
    styleTag: '机构订单流',
    highLevAffinity: 1.25,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const smc = detectSmcAt(candles, index);
      const nearDemand = c.close <= smc.demandZone * 1.004 && c.close >= smc.swingLow * 0.998;
      const nearSupply = c.close >= smc.supplyZone * 0.996 && c.close <= smc.swingHigh * 1.002;

      if (smc.bullSweep || (smc.bullFvg && c.close > pack.ema21[index]) || (nearDemand && c.close > c.open)) {
        const sl = Math.min(smc.swingLow - atr * 0.25, c.close - atr * 1.1);
        return {
          direction: 'LONG',
          confidence: smc.bullSweep ? 84 : 74,
          entryPrice: c.close,
          rawStopLoss: sl,
          rawTakeProfit: c.close + Math.abs(c.close - sl) * 2.4,
          reasonCn: smc.bullSweep
            ? 'SMC 出现下插针扫流动性收回，机构买盘护盘明显'
            : 'SMC 回踩下方需求订单块并收阳确认'
        };
      }

      if (smc.bearSweep || (smc.bearFvg && c.close < pack.ema21[index]) || (nearSupply && c.close < c.open)) {
        const sl = Math.max(smc.swingHigh + atr * 0.25, c.close + atr * 1.1);
        return {
          direction: 'SHORT',
          confidence: smc.bearSweep ? 84 : 74,
          entryPrice: c.close,
          rawStopLoss: sl,
          rawTakeProfit: c.close - Math.abs(sl - c.close) * 2.4,
          reasonCn: smc.bearSweep
            ? 'SMC 出现上插针猎杀止损后回落，机构压制明显'
            : 'SMC 触及上方供给订单块受阻收阴'
        };
      }
      return makeWait(c.close, 'SMC 尚未触发关键订单块或扫流动性结构');
    }
  },
  {
    id: 'ema_adx_momentum',
    name: 'EMA 丝带 + ADX 动能',
    sourceRepo: 'freqtrade/freqtrade-strategies',
    styleTag: '强趋势动能',
    highLevAffinity: 1.0,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const adxVal = pack.adx14.adx[index];
      const pDi = pack.adx14.plusDi[index];
      const mDi = pack.adx14.minusDi[index];
      const e8 = pack.ema8[index];
      const e21 = pack.ema21[index];
      const e50 = pack.ema50[index];

      if (adxVal >= 20 && pDi > mDi && e8 > e21 && c.close > e50) {
        return {
          direction: 'LONG',
          confidence: Math.min(86, Math.round(62 + adxVal * 0.5)),
          entryPrice: c.close,
          rawStopLoss: Math.min(e21 - atr * 0.6, c.close - atr * 1.4),
          rawTakeProfit: c.close + atr * 2.8,
          reasonCn: 'ADX 趋势强度达标，EMA 丝带多头发散顺势看多'
        };
      }
      if (adxVal >= 20 && mDi > pDi && e8 < e21 && c.close < e50) {
        return {
          direction: 'SHORT',
          confidence: Math.min(86, Math.round(62 + adxVal * 0.5)),
          entryPrice: c.close,
          rawStopLoss: Math.max(e21 + atr * 0.6, c.close + atr * 1.4),
          rawTakeProfit: c.close - atr * 2.8,
          reasonCn: 'ADX 下跌动能明确，EMA 丝带空头发散顺势看空'
        };
      }
      return makeWait(c.close, 'ADX 趋势强度不足，盘面偏横盘整理');
    }
  },
  {
    id: 'bb_rsi_reversal',
    name: '布林带 + RSI 极值反转',
    sourceRepo: 'freqtrade/BbandRsi',
    styleTag: '超买超卖反转',
    highLevAffinity: 1.1,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const r = pack.rsi14[index];
      const bbLow = pack.bb.lower[index];
      const bbUp = pack.bb.upper[index];

      if (r <= 34 && c.close <= bbLow * 1.008) {
        return {
          direction: 'LONG',
          confidence: 77,
          entryPrice: c.close,
          rawStopLoss: c.close - atr * 1.35,
          rawTakeProfit: pack.bb.mid[index] > c.close ? pack.bb.mid[index] : c.close + atr * 2.4,
          reasonCn: 'RSI 进入超卖区间且逼近布林下轨，高胜率反弹位'
        };
      }
      if (r >= 66 && c.close >= bbUp * 0.992) {
        return {
          direction: 'SHORT',
          confidence: 77,
          entryPrice: c.close,
          rawStopLoss: c.close + atr * 1.35,
          rawTakeProfit: pack.bb.mid[index] < c.close ? pack.bb.mid[index] : c.close - atr * 2.4,
          reasonCn: 'RSI 进入超买区间且逼近布林上轨，短线回落概率大'
        };
      }
      return makeWait(c.close, 'RSI 与布林带均在常态区间，未出现超买超卖极值');
    }
  },
  {
    id: 'vwap_reversion',
    name: 'VWAP 机构均价回归',
    sourceRepo: 'jesse-ai/jesse',
    styleTag: '机构成本线',
    highLevAffinity: 1.2,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const vwap = pack.vwap.vwap[index];
      const std = pack.vwap.std[index] || atr * 0.8;
      const z = std > 0 ? (c.close - vwap) / std : 0;

      if (z <= -1.35 || (c.low <= vwap && c.close > vwap && pack.ema8[index] > pack.ema21[index])) {
        return {
          direction: 'LONG',
          confidence: z <= -1.35 ? 76 : 70,
          entryPrice: c.close,
          rawStopLoss: c.close - atr * 1.25,
          rawTakeProfit: z <= -1.35 ? Math.max(vwap, c.close + atr * 2.0) : c.close + atr * 2.3,
          reasonCn: z <= -1.35 ? '价格大幅低于机构 VWAP 成本线，存在强均值回归' : '回踩机构 VWAP 均价获支撑反弹'
        };
      }
      if (z >= 1.35 || (c.high >= vwap && c.close < vwap && pack.ema8[index] < pack.ema21[index])) {
        return {
          direction: 'SHORT',
          confidence: z >= 1.35 ? 76 : 70,
          entryPrice: c.close,
          rawStopLoss: c.close + atr * 1.25,
          rawTakeProfit: z >= 1.35 ? Math.min(vwap, c.close - atr * 2.0) : c.close - atr * 2.3,
          reasonCn: z >= 1.35 ? '价格显著偏离机构 VWAP 上方，获利盘回吐压力大' : '反抽机构 VWAP 成本线受阻回落'
        };
      }
      return makeWait(c.close, '价格紧贴 VWAP 机构均价附近，无明显偏离优势');
    }
  },
  {
    id: 'ichimoku_cloud',
    name: '一目均衡云突破',
    sourceRepo: 'freqtrade/Ichimoku',
    styleTag: '云层趋势',
    highLevAffinity: 0.92,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const tenkan = pack.ichimoku.tenkan[index];
      const kijun = pack.ichimoku.kijun[index];
      const cloudTop = Math.max(pack.ichimoku.spanA[index], pack.ichimoku.spanB[index]);
      const cloudBot = Math.min(pack.ichimoku.spanA[index], pack.ichimoku.spanB[index]);

      if (c.close > cloudTop && tenkan >= kijun) {
        return {
          direction: 'LONG',
          confidence: 74,
          entryPrice: c.close,
          rawStopLoss: Math.min(kijun - atr * 0.4, c.close - atr * 1.6),
          rawTakeProfit: c.close + atr * 3.0,
          reasonCn: '站稳一目均衡云层上方且转换线金叉基准线，中线看涨'
        };
      }
      if (c.close < cloudBot && tenkan <= kijun) {
        return {
          direction: 'SHORT',
          confidence: 74,
          entryPrice: c.close,
          rawStopLoss: Math.max(kijun + atr * 0.4, c.close + atr * 1.6),
          rawTakeProfit: c.close - atr * 3.0,
          reasonCn: '跌破一目均衡云层下方且转换线死叉基准线，中线承压'
        };
      }
      return makeWait(c.close, '价格处于一目均衡云层内部，属于震荡区');
    }
  },
  {
    id: 'donchian_turtle',
    name: 'Donchian 海龟突破',
    sourceRepo: 'freqtrade/TurtleBreakout',
    styleTag: '通道突破',
    highLevAffinity: 0.9,
    evaluate({ candles, pack, index }) {
      if (index < 2) return makeWait(candles[index].close, '样本不足');
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const prevHigh = pack.donchian20.high[index - 1];
      const prevLow = pack.donchian20.low[index - 1];
      const mid = (prevHigh + prevLow) / 2;

      if (c.close >= prevHigh * 0.999 && pack.rsi14[index] > 52) {
        return {
          direction: 'LONG',
          confidence: 75,
          entryPrice: c.close,
          rawStopLoss: Math.max(mid, c.close - atr * 1.6),
          rawTakeProfit: c.close + atr * 3.1,
          reasonCn: '放量突破近 20 根 K 线海龟上轨，顺势追击波段'
        };
      }
      if (c.close <= prevLow * 1.001 && pack.rsi14[index] < 48) {
        return {
          direction: 'SHORT',
          confidence: 75,
          entryPrice: c.close,
          rawStopLoss: Math.min(mid, c.close + atr * 1.6),
          rawTakeProfit: c.close - atr * 3.1,
          reasonCn: '跌破近 20 根 K 线海龟下轨，顺势空头延续'
        };
      }
      return makeWait(c.close, '未突破 20 周期海龟高低轨，保持观望');
    }
  },
  {
    id: 'macro_funding_agent',
    name: '全局新闻+汇率+资金费率',
    sourceRepo: 'TauricResearch/TradingAgents',
    styleTag: '全局宏观情绪',
    highLevAffinity: 1.05,
    evaluate({ candles, pack, index, ticker, macro }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      let score = 0;

      // 技术底色
      if (pack.ema8[index] > pack.ema21[index]) score += 20;
      else score -= 20;
      if (pack.macd.hist[index] > 0) score += 15;
      else score -= 15;

      // 叠加实时宏观：恐慌贪婪、国际新闻情绪、美元强弱、资金费率与多空比
      if (macro) {
        score += macro.globalScore * 0.55;
      }
      if (ticker) {
        if (ticker.fundingRate < -0.00005) score += 14;
        else if (ticker.fundingRate > 0.00025) score -= 14;
        if (ticker.longShortRatio < 0.9) score += 10;
        else if (ticker.longShortRatio > 1.9) score -= 10;
      }

      if (score >= 18) {
        return {
          direction: 'LONG',
          confidence: Math.min(88, Math.round(58 + score * 0.45)),
          entryPrice: c.close,
          rawStopLoss: c.close - atr * 1.5,
          rawTakeProfit: c.close + atr * 2.7,
          reasonCn: '融合资金费率、美元汇率、国际新闻与技术面，全局因子偏多'
        };
      }
      if (score <= -18) {
        return {
          direction: 'SHORT',
          confidence: Math.min(88, Math.round(58 + Math.abs(score) * 0.45)),
          entryPrice: c.close,
          rawStopLoss: c.close + atr * 1.5,
          rawTakeProfit: c.close - atr * 2.7,
          reasonCn: '融合资金费率、美元汇率、国际新闻与技术面，全局因子承压偏空'
        };
      }
      return makeWait(c.close, '新闻、汇率与资金面信号暂时中性，无单边宏观优势');
    }
  },
  {
    id: 'e0v1e_ewo',
    name: 'E0V1E 波浪动量合约',
    sourceRepo: 'ssssi/freqtrade_strs',
    styleTag: '合约冠军波段',
    highLevAffinity: 1.22,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const ewoVal = pack.ewo[index];
      const r = pack.rsi14[index];
      const e21 = pack.ema21[index];

      // 经典 E0V1E：强动量回踩均线低吸 或 深度超跌反弹
      if ((c.close < e21 * 0.996 && ewoVal > 0.25 && r < 52) || (ewoVal < -0.65 && r < 34 && c.close > c.open)) {
        return {
          direction: 'LONG',
          confidence: 80,
          entryPrice: c.close,
          rawStopLoss: c.close - atr * 1.3,
          rawTakeProfit: c.close + atr * 2.7,
          reasonCn: 'E0V1E 波浪动量与均线偏离共振，合约低吸窗口明确'
        };
      }
      if ((c.close > e21 * 1.004 && ewoVal < -0.25 && r > 48) || (ewoVal > 0.65 && r > 66 && c.close < c.open)) {
        return {
          direction: 'SHORT',
          confidence: 80,
          entryPrice: c.close,
          rawStopLoss: c.close + atr * 1.3,
          rawTakeProfit: c.close - atr * 2.7,
          reasonCn: 'E0V1E 波浪动量转弱且价格超涨偏离，合约高空优势明显'
        };
      }
      return makeWait(c.close, 'E0V1E 动量与均线偏离暂未达标');
    }
  },
  {
    id: 'ttm_squeeze_pro',
    name: 'TTM 波动挤压爆发',
    sourceRepo: 'jicheolha/crypto-trading-bot',
    styleTag: '合约突破暴击',
    highLevAffinity: 1.18,
    evaluate({ candles, pack, index }) {
      if (index < 2) return makeWait(candles[index].close, '样本不足');
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      // 前一根处于挤压（布林带缩进肯特纳通道内），当前动量发力
      const prevSqueeze =
        pack.bb.upper[index - 1] <= pack.keltner20.upper[index - 1] * 1.003 &&
        pack.bb.lower[index - 1] >= pack.keltner20.lower[index - 1] * 0.997;
      const hist = pack.macd.hist[index];
      const prevHist = pack.macd.hist[index - 1];

      if ((prevSqueeze || pack.adx14.adx[index] > 18) && hist > 0 && hist > prevHist && c.close > pack.keltner20.mid[index]) {
        return {
          direction: 'LONG',
          confidence: prevSqueeze ? 85 : 73,
          entryPrice: c.close,
          rawStopLoss: Math.min(pack.keltner20.mid[index] - atr * 0.4, c.close - atr * 1.35),
          rawTakeProfit: c.close + atr * 3.0,
          reasonCn: prevSqueeze ? 'TTM 缩口挤压向上爆发，合约主升浪启动' : '肯特纳中轨上方动能加速看多'
        };
      }
      if ((prevSqueeze || pack.adx14.adx[index] > 18) && hist < 0 && hist < prevHist && c.close < pack.keltner20.mid[index]) {
        return {
          direction: 'SHORT',
          confidence: prevSqueeze ? 85 : 73,
          entryPrice: c.close,
          rawStopLoss: Math.max(pack.keltner20.mid[index] + atr * 0.4, c.close + atr * 1.35),
          rawTakeProfit: c.close - atr * 3.0,
          reasonCn: prevSqueeze ? 'TTM 缩口挤压向下破位，合约空头加速' : '肯特纳中轨下方动能加速看空'
        };
      }
      return makeWait(c.close, '波动率仍在蓄力整理，等待挤压放量突破');
    }
  },
  {
    id: 'chandelier_zlsma',
    name: '吊灯止损 + ZLSMA 零延迟',
    sourceRepo: 'freqtrade/ChandelierExit-ZLSMA',
    styleTag: '零延迟趋势合约',
    highLevAffinity: 1.24,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const tr = pack.chandelier.trend[index];
      const prevTr = pack.chandelier.trend[Math.max(0, index - 1)];
      const zl = pack.zlsma21[index];

      if (tr === 1 && c.close >= zl) {
        const sl = Math.max(pack.chandelier.longStop[index], c.close - atr * 1.6);
        return {
          direction: 'LONG',
          confidence: prevTr === -1 ? 84 : 75,
          entryPrice: c.close,
          rawStopLoss: sl < c.close ? sl : c.close - atr * 1.2,
          rawTakeProfit: c.close + atr * 2.6,
          reasonCn: prevTr === -1 ? '吊灯信号刚翻多且站稳 ZLSMA 零延迟均线' : 'ZLSMA 多头护航，合约顺势延续'
        };
      }
      if (tr === -1 && c.close <= zl) {
        const sl = Math.min(pack.chandelier.shortStop[index], c.close + atr * 1.6);
        return {
          direction: 'SHORT',
          confidence: prevTr === 1 ? 84 : 75,
          entryPrice: c.close,
          rawStopLoss: sl > c.close ? sl : c.close + atr * 1.2,
          rawTakeProfit: c.close - atr * 2.6,
          reasonCn: prevTr === 1 ? '吊灯信号刚翻空且跌破 ZLSMA 零延迟均线' : 'ZLSMA 空头压制，合约顺势看空'
        };
      }
      return makeWait(c.close, '吊灯趋势与 ZLSMA 方向未同步，暂不进场');
    }
  },
  {
    id: 'sma_offset_protect',
    name: 'SMA 偏离保护抄底/摸顶',
    sourceRepo: 'thierryjmartin/SMAOffsetProtectOptV1',
    styleTag: '合约防插针均值',
    highLevAffinity: 1.2,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const e21 = pack.ema21[index];
      const devPct = e21 > 0 ? ((c.close - e21) / e21) * 100 : 0;
      const r = pack.rsi14[index];

      if (devPct <= -0.55 && r < 42 && c.close > c.low + (c.high - c.low) * 0.35) {
        return {
          direction: 'LONG',
          confidence: 78,
          entryPrice: c.close,
          rawStopLoss: c.close - atr * 1.2,
          rawTakeProfit: Math.max(e21, c.close + atr * 2.1),
          reasonCn: 'SMAOffset 捕捉到下方超跌偏离与下影线承接，回归均线胜率高'
        };
      }
      if (devPct >= 0.55 && r > 58 && c.close < c.high - (c.high - c.low) * 0.35) {
        return {
          direction: 'SHORT',
          confidence: 78,
          entryPrice: c.close,
          rawStopLoss: c.close + atr * 1.2,
          rawTakeProfit: Math.min(e21, c.close - atr * 2.1),
          reasonCn: 'SMAOffset 捕捉到上方超涨偏离与上影线抛压，回落均线胜率高'
        };
      }
      return makeWait(c.close, '价格贴近均线中枢，未出现有效偏离套利空间');
    }
  },
  {
    id: 'passivbot_band',
    name: 'Passivbot 永续弹性接针',
    sourceRepo: 'enarjord/passivbot',
    styleTag: '永续合约逆向接针',
    highLevAffinity: 1.26,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const mid = (pack.ema8[index] + pack.ema50[index]) / 2;
      const lowerBand = mid - atr * 1.35;
      const upperBand = mid + atr * 1.35;

      if (c.low <= lowerBand && c.close > lowerBand * 0.998) {
        return {
          direction: 'LONG',
          confidence: 79,
          entryPrice: c.close,
          rawStopLoss: c.close - atr * 1.15,
          rawTakeProfit: Math.max(mid, c.close + atr * 2.0),
          reasonCn: 'Passivbot 弹性下轨成功接针，顺势吃回抽中枢利润'
        };
      }
      if (c.high >= upperBand && c.close < upperBand * 1.002) {
        return {
          direction: 'SHORT',
          confidence: 79,
          entryPrice: c.close,
          rawStopLoss: c.close + atr * 1.15,
          rawTakeProfit: Math.min(mid, c.close - atr * 2.0),
          reasonCn: 'Passivbot 弹性上轨遇阻回落，顺势吃回抽中枢空单'
        };
      }
      return makeWait(c.close, '未触及 Passivbot 永续弹性接针上下轨');
    }
  },
  {
    id: 'ema200_stoch_scalp',
    name: 'EMA200 + StochRSI 高频剥头皮',
    sourceRepo: 'freqtrade/EMA200-StochRSI-Scalp',
    styleTag: '高倍合约王牌',
    highLevAffinity: 1.32,
    evaluate({ candles, pack, index }) {
      const c = candles[index];
      const atr = pack.atr14[index] || c.close * 0.005;
      const e200 = pack.ema200[index];
      const k = pack.stochRsi.k[index];
      const d = pack.stochRsi.d[index];
      const prevK = pack.stochRsi.k[Math.max(0, index - 1)];

      if (c.close >= e200 && k <= 35 && k >= d && k > prevK) {
        return {
          direction: 'LONG',
          confidence: 83,
          entryPrice: c.close,
          rawStopLoss: c.close - atr * 1.05,
          rawTakeProfit: c.close + atr * 2.2,
          reasonCn: 'EMA200 大势看多 + StochRSI 低位金叉，高倍合约精准顺势回调位'
        };
      }
      if (c.close <= e200 && k >= 65 && k <= d && k < prevK) {
        return {
          direction: 'SHORT',
          confidence: 83,
          entryPrice: c.close,
          rawStopLoss: c.close + atr * 1.05,
          rawTakeProfit: c.close - atr * 2.2,
          reasonCn: 'EMA200 大势偏空 + StochRSI 高位死叉，高倍合约精准反抽空点'
        };
      }
      return makeWait(c.close, 'EMA200 顺势区间内等待 StochRSI 回调金叉/死叉');
    }
  }
];

export const STRATEGY_MAP = new Map<string, QuantStrategy>(STRATEGIES.map((s) => [s.id, s]));
