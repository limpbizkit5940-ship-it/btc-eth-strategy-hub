export type SymbolId = 'BTC' | 'ETH';

export type Timeframe = '5m' | '15m' | '30m' | '1H' | '4H' | '1D';

export const TIMEFRAMES: Timeframe[] = ['5m', '15m', '30m', '1H', '4H', '1D'];

export const TIMEFRAME_LABELS: Record<Timeframe, string> = {
  '5m': '5 分钟',
  '15m': '15 分钟',
  '30m': '30 分钟',
  '1H': '1 小时',
  '4H': '4 小时',
  '1D': '1 天'
};

export type Direction = 'LONG' | 'SHORT' | 'WAIT';

export interface Candle {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TickerSnapshot {
  symbol: SymbolId;
  instId: string;
  last: number;
  open24h: number;
  high24h: number;
  low24h: number;
  changePct24h: number;
  volCcy24h: number;
  fundingRate: number;
  nextFundingTime: number;
  marketQuoteAt?: number | null;
  openInterestUsd: number;
  longShortRatio: number;
  updatedAt: number;
}

export interface NewsItem {
  title: string;
  source: string;
  pubDate: string;
  link: string;
  sentiment: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  impactScore: number;
}

export interface MacroSnapshot {
  fearGreed: {
    value: number;
    label: string;
    labelCn: string;
    previousValue: number;
    updatedAt: number;
  };
  forex: {
    usdCny: number;
    eurUsd: number;
    usdJpy: number;
    gbpUsd: number;
    dxyEstimate: number;
    usdTrend: 'STRONG' | 'NEUTRAL' | 'WEAK';
    impactCn: string;
    updatedAt: number;
  };
  news: {
    score: number;
    sentiment: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
    summaryCn: string;
    items: NewsItem[];
    updatedAt: number;
  };
  globalScore: number;
  globalBias: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  oneLinerCn: string;
  updatedAt: number;
}

export interface TechnicalIndicatorLight {
  name: string;
  status: 'BUY' | 'NEUTRAL' | 'SELL';
  conclusionCn: string;
}

export interface TechnicalSummary {
  symbol: SymbolId;
  score: number; // 0..100 (50=中性)
  rating: 'STRONG_SELL' | 'SELL' | 'NEUTRAL' | 'BUY' | 'STRONG_BUY';
  ratingCn: string;
  buyCount: number;
  neutralCount: number;
  sellCount: number;
  lights: TechnicalIndicatorLight[];
  updatedAt: number;
}

export interface TakeProfitTarget {
  label: string;
  price: number;
  pct: number;
  leveragedGainPct: number;
  rr: number;
}

export interface StrategySignalCard {
  symbol: SymbolId;
  timeframe: Timeframe;
  timeframeLabel: string;
  direction: Direction;
  directionBasis?: 'champion' | 'consensus' | 'bias' | 'unavailable';
  directionCn: string;
  confidence: number;
  currentPrice: number;
  entryPrice: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  stopLoss: number;
  stopLossPct: number;
  leveragedLossPct: number;
  takeProfits: TakeProfitTarget[];
  liquidationPrice: number;
  leverage: number;
  leverageModeCn: string;
  recommendedPositionPct: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'EXTREME';
  riskWarningCn: string;
  championStrategyId: string;
  championStrategyName: string;
  championSourceRepo: string;
  championWinRate: number;
  championPnlPct: number;
  majorCycle: number;
  minorRound: number;
  roundsPerMajorCycle: number;
  activeStrategiesCount: number;
  consensus: {
    long: number;
    short: number;
    wait: number;
  };
  reasonCn: string;
  generatedAt: number;
}

export interface CurrentPriceStrategy {
  symbol: SymbolId;
  leverage: number;
  status: 'READY' | 'WAIT' | 'NO_QUOTE' | 'NO_DATA';
  directionSource?: 'CYCLE_CONSENSUS' | 'CYCLE_NET' | 'CLOSED_EMA';
  direction: Direction;
  price: number | null;
  quotedAt: number | null;
  generatedAt: number;
  stopLoss: number | null;
  takeProfits: TakeProfitTarget[];
  registeredStrategies: number;
  timeframeVotes: { long: number; short: number; wait: number };
  reasonCn: string;
}

export interface ArenaChampionStrategy {
  timeframe: Timeframe;
  timeframeLabel: string;
  strategyId: string | null;
  strategyName: string | null;
  status: 'READY' | 'WAIT' | 'NO_CHAMPION' | 'NO_DATA';
  nativeDirection?: Direction;
  directionSource?: 'CHAMPION' | 'CLOSED_TREND';
  fallbackBasis?: string;
  referenceEntryPrice: number | null;
  quotedAt: number | null;
  direction: Direction;
  entryPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  reasonCn: string;
}

export interface GeneratedBundle {
  symbol: SymbolId;
  leverage: number;
  currentPrice: number;
  overallDirection: Direction;
  overallSummaryCn: string;
  currentPriceStrategy?: CurrentPriceStrategy;
  arenaChampions?: ArenaChampionStrategy[];
  cards: StrategySignalCard[];
  generatedAt: number;
}

export interface ArenaChampionsResponse {
  symbol: SymbolId;
  leverage: number;
  generatedAt: number;
  arenaChampions: ArenaChampionStrategy[];
}

export interface SimPosition {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  openedAt: number;
  leverage: number;
  unrealizedPnlPct: number;
}

export interface SimTradeRecord {
  id: string;
  symbol: SymbolId;
  timeframe: Timeframe;
  strategyId: string;
  strategyName: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  pnlPct: number;
  exitReason: 'TP' | 'SL' | 'LIQ' | 'SIGNAL' | 'ROUND_CLOSE';
  openedAt: number;
  closedAt: number;
}

export interface TournamentStrategyState {
  strategyId: string;
  strategyName: string;
  sourceRepo: string;
  styleTag: string;
  status: 'ACTIVE' | 'ELIMINATED';
  eliminatedAtCycle: number | null;
  equity: number;
  roundStartEquity: number;
  currentRoundPnlPct: number;
  totalPnlPct: number;
  tradesCount: number;
  roundTradesCount: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  peakEquity: number;
  compositeScore: number;
  bottomStrikes: number;
  totalBottomStrikes: number;
  openPosition: SimPosition | null;
}

export interface MinorRoundRecord {
  majorCycle: number;
  minorRound: number;
  bottomStrategyId: string;
  bottomStrategyName: string;
  bottomRoundPnlPct: number;
  topStrategyId: string;
  topStrategyName: string;
  topRoundPnlPct: number;
  timestamp: number;
}

export interface EliminationRecord {
  majorCycle: number;
  eliminatedStrategyId: string;
  eliminatedStrategyName: string;
  strikesInCycle: number;
  reasonCn: string;
  timestamp: number;
}

export interface TournamentBucketView {
  symbol: SymbolId;
  timeframe: Timeframe;
  timeframeLabel: string;
  majorCycle: number;
  minorRound: number;
  roundsPerMajorCycle: number;
  activeCount: number;
  eliminatedCount: number;
  championStrategyId: string;
  championStrategyName: string;
  championSourceRepo: string;
  strategies: TournamentStrategyState[];
  recentMinorHistory: MinorRoundRecord[];
  eliminationLog: EliminationRecord[];
}

export interface TournamentOverview {
  runningSince: number;
  totalSimulatedTrades: number;
  totalMinorRoundsCompleted: number;
  totalEliminations: number;
  roundsPerMajorCycle: number;
  minSurvivors: number;
  buckets: TournamentBucketView[];
  recentTrades: SimTradeRecord[];
}

export interface TunnelStatus {
  active: boolean;
  starting: boolean;
  publicUrl: string | null;
  localUrl: string;
  lanUrls: string[];
  error: string | null;
}

export interface DashboardSnapshot {
  okxConnected: boolean;
  tickers: Record<SymbolId, TickerSnapshot>;
  macro: MacroSnapshot;
  technicals: Record<SymbolId, TechnicalSummary>;
  sparklines: Record<SymbolId, number[]>;
  tunnel: TunnelStatus;
  tournamentSummary: {
    totalSimulatedTrades: number;
    totalMinorRoundsCompleted: number;
    totalEliminations: number;
    roundsPerMajorCycle: number;
  };
  serverTime: number;
}
