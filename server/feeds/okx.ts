import WebSocket from 'ws';
import { Candle, SymbolId, TIMEFRAMES, TickerSnapshot, Timeframe } from '../../shared/types.js';
import { getWsProxyAgent } from '../netProxy.js';

const OKX_REST = 'https://www.okx.com';
const OKX_WS_PUBLIC = 'wss://ws.okx.com/ws/v5/public';

const INST_IDS: Record<SymbolId, string> = {
  BTC: 'BTC-USDT-SWAP',
  ETH: 'ETH-USDT-SWAP'
};

type TickerListener = (symbol: SymbolId, ticker: TickerSnapshot) => void;

export class OkxFeedService {
  private tickers: Record<SymbolId, TickerSnapshot>;
  private candles: Record<SymbolId, Record<Timeframe, Candle[]>>;
  private ws: WebSocket | null = null;
  private connected = false;
  private listeners = new Set<TickerListener>();
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private tickerPollTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;

  constructor() {
    const now = Date.now();
    this.tickers = {
      BTC: this.makeEmptyTicker('BTC', now),
      ETH: this.makeEmptyTicker('ETH', now)
    };
    this.candles = {
      BTC: { '5m': [], '15m': [], '30m': [], '1H': [], '4H': [], '1D': [] },
      ETH: { '5m': [], '15m': [], '30m': [], '1H': [], '4H': [], '1D': [] }
    };
  }

  private makeEmptyTicker(symbol: SymbolId, now: number): TickerSnapshot {
    return {
      symbol,
      instId: INST_IDS[symbol],
      last: 0,
      open24h: 0,
      high24h: 0,
      low24h: 0,
      changePct24h: 0,
      volCcy24h: 0,
      fundingRate: 0,
      nextFundingTime: now + 3600_000,
      openInterestUsd: 0,
      longShortRatio: 1,
      updatedAt: now
    };
  }

  public onTicker(fn: TickerListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public getTickers(): Record<SymbolId, TickerSnapshot> {
    return {
      BTC: { ...this.tickers.BTC },
      ETH: { ...this.tickers.ETH }
    };
  }

  public getTicker(symbol: SymbolId): TickerSnapshot {
    return { ...this.tickers[symbol] };
  }

  public getCandles(symbol: SymbolId, tf: Timeframe): Candle[] {
    return this.candles[symbol][tf];
  }

  public getSparkline(symbol: SymbolId): number[] {
    const list = this.candles[symbol]['15m'];
    if (!list.length) return [];
    return list.slice(-48).map((c) => c.close);
  }

  public async start(): Promise<void> {
    await this.refreshAllRest();
    this.connectWs();

    // 每 3.5 秒轻量拉一次 Ticker，兜底保障价格实时跳动
    this.tickerPollTimer = setInterval(() => {
      void Promise.all([this.refreshTickerRest('BTC'), this.refreshTickerRest('ETH')]);
    }, 3500);

    // 定期刷新 K 线、资金费率、多空比与持仓量
    this.pollTimer = setInterval(() => {
      void this.refreshCandlesAndDerivatives();
    }, 30_000);
  }

  public stop(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.tickerPollTimer) clearInterval(this.tickerPollTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
  }

  private async fetchJson<T>(path: string): Promise<T | null> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const res = await fetch(`${OKX_REST}${path}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'btc-eth-strategy-hub/1.0' }
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  }

  public async refreshAllRest(): Promise<void> {
    // 分批错峰请求，避免触发 OKX 公共接口短时并发限流
    await Promise.all([
      this.refreshTickerRest('BTC'),
      this.refreshTickerRest('ETH'),
      this.refreshDerivatives('BTC'),
      this.refreshDerivatives('ETH')
    ]);
    await this.refreshAllCandles('BTC');
    await this.refreshAllCandles('ETH');
    // 若个别 ticker 超时，再补拉一次确保最新价准确
    if (this.tickers.BTC.last <= 0 || this.tickers.ETH.last <= 0) {
      await Promise.all([this.refreshTickerRest('BTC'), this.refreshTickerRest('ETH')]);
    }
  }

  private async refreshCandlesAndDerivatives(): Promise<void> {
    await Promise.all([this.refreshDerivatives('BTC'), this.refreshDerivatives('ETH')]);
    await this.refreshAllCandles('BTC');
    await this.refreshAllCandles('ETH');
  }

  private async refreshTickerRest(symbol: SymbolId): Promise<void> {
    const instId = INST_IDS[symbol];
    const json = await this.fetchJson<{ data?: Array<Record<string, string>> }>(
      `/api/v5/market/ticker?instId=${instId}`
    );
    const row = json?.data?.[0];
    if (!row) return;
    this.applyTickerRow(symbol, row);
  }

  private applyTickerRow(symbol: SymbolId, row: Record<string, string>): void {
    const last = Number(row.last || 0);
    const open24h = Number(row.open24h || last || 1);
    const high24h = Number(row.high24h || last);
    const low24h = Number(row.low24h || last);
    const volCcy24h = Number(row.volCcy24h || 0);
    const changePct24h = open24h > 0 ? ((last - open24h) / open24h) * 100 : 0;

    if (!Number.isFinite(last) || last <= 0) return;

    const marketQuoteAt = Number(row.ts);
    this.tickers[symbol] = {
      ...this.tickers[symbol],
      last,
      open24h,
      high24h,
      low24h,
      changePct24h,
      volCcy24h,
      marketQuoteAt: Number.isFinite(marketQuoteAt) && marketQuoteAt > 0 ? marketQuoteAt : null,
      updatedAt: Date.now()
    };

    // 同步更新当前最新 K 线的收盘价，让策略引擎实时感知盘中变化
    for (const tf of TIMEFRAMES) {
      const arr = this.candles[symbol][tf];
      if (arr.length > 0) {
        const latest = arr[arr.length - 1];
        latest.close = last;
        if (last > latest.high) latest.high = last;
        if (last < latest.low) latest.low = last;
      }
    }

    const snap = { ...this.tickers[symbol] };
    for (const fn of this.listeners) {
      try {
        fn(symbol, snap);
      } catch {
        // 忽略单个监听错误
      }
    }
  }

  private async refreshDerivatives(symbol: SymbolId): Promise<void> {
    const instId = INST_IDS[symbol];
    const [fr, oi, ls] = await Promise.all([
      this.fetchJson<{ data?: Array<{ fundingRate: string; nextFundingTime: string }> }>(
        `/api/v5/public/funding-rate?instId=${instId}`
      ),
      this.fetchJson<{ data?: Array<{ oiUsd?: string; oiCcy?: string }> }>(
        `/api/v5/public/open-interest?instType=SWAP&instId=${instId}`
      ),
      this.fetchJson<{ data?: Array<[string, string]> }>(
        `/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${symbol}&period=1H`
      )
    ]);

    const t = this.tickers[symbol];
    if (fr?.data?.[0]) {
      t.fundingRate = Number(fr.data[0].fundingRate || 0);
      t.nextFundingTime = Number(fr.data[0].nextFundingTime || Date.now() + 3600_000);
    }
    if (oi?.data?.[0]) {
      const usd = Number(oi.data[0].oiUsd || 0);
      if (usd > 0) t.openInterestUsd = usd;
    }
    if (ls?.data?.[0]) {
      const ratio = Number(ls.data[0][1] || 1);
      if (Number.isFinite(ratio) && ratio > 0) t.longShortRatio = ratio;
    }
  }

  private async refreshAllCandles(symbol: SymbolId): Promise<void> {
    const instId = INST_IDS[symbol];
    await Promise.all(
      TIMEFRAMES.map(async (tf) => {
        const json = await this.fetchJson<{ data?: string[][] }>(
          `/api/v5/market/candles?instId=${instId}&bar=${tf}&limit=240`
        );
        if (!json?.data || json.data.length === 0) return;
        // OKX 返回倒序（最新在前），反转为按时间升序
        const parsed: Candle[] = json.data
          .map((row) => ({
            ts: Number(row[0]),
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: Number(row[5] || 0)
          }))
          .filter((c) => Number.isFinite(c.close) && c.close > 0)
          .reverse();

        if (parsed.length > 0) {
          this.candles[symbol][tf] = parsed;
          // 兜底：若 ticker 尚未就绪，使用 5m 最新 K 线价格回填
          if (tf === '5m' && this.tickers[symbol].last <= 0) {
            const latest = parsed[parsed.length - 1];
            this.tickers[symbol].last = latest.close;
            this.tickers[symbol].open24h = latest.open;
            this.tickers[symbol].high24h = latest.high;
            this.tickers[symbol].low24h = latest.low;
            this.tickers[symbol].updatedAt = Date.now();
          }
        }
      })
    );
  }

  private connectWs(): void {
    try {
      const agent = getWsProxyAgent();
      const ws = new WebSocket(OKX_WS_PUBLIC, agent ? { agent } : undefined);
      this.ws = ws;

      ws.on('open', () => {
        this.connected = true;
        ws.send(
          JSON.stringify({
            op: 'subscribe',
            args: [
              { channel: 'tickers', instId: INST_IDS.BTC },
              { channel: 'tickers', instId: INST_IDS.ETH }
            ]
          })
        );
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, 20_000);
      });

      ws.on('message', (raw) => {
        const text = raw.toString();
        if (text === 'pong') return;
        try {
          const msg = JSON.parse(text) as {
            arg?: { instId?: string };
            data?: Array<Record<string, string>>;
          };
          const instId = msg.arg?.instId;
          const row = msg.data?.[0];
          if (!instId || !row) return;
          if (instId === INST_IDS.BTC) this.applyTickerRow('BTC', row);
          if (instId === INST_IDS.ETH) this.applyTickerRow('ETH', row);
        } catch {
          // 忽略非 JSON 心跳帧
        }
      });

      ws.on('close', () => {
        this.connected = false;
        this.scheduleReconnect();
      });

      ws.on('error', () => {
        this.connected = false;
      });
    } catch {
      this.connected = false;
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectWs();
    }, 4000);
  }
}
