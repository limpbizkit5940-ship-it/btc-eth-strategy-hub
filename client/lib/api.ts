import {
  ArenaChampionsResponse,
  Candle,
  DashboardSnapshot,
  GeneratedBundle,
  SymbolId,
  Timeframe,
  TournamentOverview,
  TunnelStatus
} from '../../shared/types';

export async function fetchDashboard(): Promise<DashboardSnapshot> {
  const res = await fetch('/api/dashboard');
  if (!res.ok) throw new Error('拉取实时行情失败');
  return res.json();
}

export async function fetchCandles(
  symbol: SymbolId,
  timeframe: Timeframe
): Promise<{ symbol: SymbolId; timeframe: Timeframe; candles: Candle[]; updatedAt: number }> {
  const res = await fetch(`/api/candles?symbol=${symbol}&timeframe=${timeframe}`);
  if (!res.ok) throw new Error('拉取 K 线失败');
  return res.json();
}

export async function generateStrategies(symbol: SymbolId, leverage: number): Promise<GeneratedBundle> {
  const res = await fetch('/api/strategies/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, leverage })
  });
  if (!res.ok) throw new Error('生成策略失败');
  return res.json();
}

export async function fetchArenaChampions(symbol: SymbolId, leverage: number): Promise<ArenaChampionsResponse> {
  const res = await fetch(`/api/strategies/champions?symbol=${symbol}&leverage=${Math.round(leverage)}`);
  if (!res.ok) throw new Error('拉取最新冠军策略失败');
  return res.json();
}

export async function fetchTournament(): Promise<TournamentOverview> {
  const res = await fetch('/api/tournament');
  if (!res.ok) throw new Error('拉取赛马数据失败');
  return res.json();
}

export async function advanceMinorRound(symbol: SymbolId, timeframe: Timeframe) {
  const res = await fetch('/api/tournament/advance-round', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, timeframe })
  });
  return res.json();
}

export async function resetTournament(): Promise<{ ok: boolean; overview: TournamentOverview }> {
  const res = await fetch('/api/tournament/reset', { method: 'POST' });
  return res.json();
}

export async function startTunnel(): Promise<TunnelStatus> {
  const res = await fetch('/api/tunnel/start', { method: 'POST' });
  return res.json();
}

export async function stopTunnel(): Promise<TunnelStatus> {
  const res = await fetch('/api/tunnel/stop', { method: 'POST' });
  return res.json();
}

export function formatPrice(val: number, symbol: SymbolId): string {
  if (!Number.isFinite(val) || val <= 0) return '--';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: symbol === 'BTC' ? 1 : 2,
    maximumFractionDigits: symbol === 'BTC' ? 1 : 2
  });
}
