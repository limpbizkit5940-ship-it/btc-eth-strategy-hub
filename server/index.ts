import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { DashboardSnapshot, SymbolId, TIMEFRAMES, Timeframe } from '../shared/types.js';
import { computeTechnicalSummary } from './engine/indicators.js';
import { buildArenaChampionStrategy, generateAllTimeframeBundle } from './engine/leverage.js';
import { TournamentEngine } from './engine/tournament.js';
import { MacroFeedService } from './feeds/macro.js';
import { OkxFeedService } from './feeds/okx.js';
import { setupSystemProxy } from './netProxy.js';
import { TunnelManager } from './tunnel.js';

setupSystemProxy();

const PORT = Number(process.env.PORT || 3888);

const app = express();
app.use(cors());
app.use(express.json());

const okx = new OkxFeedService();
const macro = new MacroFeedService();
const tournament = new TournamentEngine({ roundsPerMajorCycle: 10, minSurvivors: 3 });
const tunnel = new TunnelManager(PORT);

function parseSymbol(raw: unknown): SymbolId {
  return String(raw).toUpperCase() === 'ETH' ? 'ETH' : 'BTC';
}

function parseTimeframe(raw: unknown): Timeframe {
  const s = String(raw);
  return (TIMEFRAMES as string[]).includes(s) ? (s as Timeframe) : '5m';
}

function buildDashboardSnapshot(): DashboardSnapshot {
  const tickers = okx.getTickers();
  macro.recomputeGlobal(tickers.BTC);

  const technicals = {
    BTC: computeTechnicalSummary(
      'BTC',
      okx.getCandles('BTC', '15m'),
      okx.getCandles('BTC', '1H'),
      okx.getCandles('BTC', '4H')
    ),
    ETH: computeTechnicalSummary(
      'ETH',
      okx.getCandles('ETH', '15m'),
      okx.getCandles('ETH', '1H'),
      okx.getCandles('ETH', '4H')
    )
  };

  return {
    okxConnected: okx.isConnected(),
    tickers,
    macro: macro.getSnapshot(),
    technicals,
    sparklines: {
      BTC: okx.getSparkline('BTC'),
      ETH: okx.getSparkline('ETH')
    },
    tunnel: tunnel.getStatus(),
    tournamentSummary: tournament.getSummary(),
    serverTime: Date.now()
  };
}

// 1. 仪表盘实时快照（BTC/ETH价格 + 恐慌贪婪 + 技术仪表盘 + 新闻汇率宏观 + 隧道状态）
app.get('/api/dashboard', (_req, res) => {
  res.json(buildDashboardSnapshot());
});

// 1b. 实时 K 线数据（直接读取欧易实时缓存，用于主界面 K 线图）
app.get('/api/candles', (req, res) => {
  const symbol = parseSymbol(req.query.symbol);
  const tf = parseTimeframe(req.query.timeframe);
  const list = okx.getCandles(symbol, tf);
  res.json({
    symbol,
    timeframe: tf,
    candles: list.slice(-120),
    updatedAt: Date.now()
  });
});

// 2. 一键生成全周期（5m/15m/30m/1H/4H/1D）+ 指定杠杆（1x~100x）策略点位
app.post('/api/strategies/generate', (req, res) => {
  const symbol = parseSymbol(req.body?.symbol);
  const leverage = Math.max(1, Math.min(100, Number(req.body?.leverage || 10)));
  const ticker = okx.getTicker(symbol);
  macro.recomputeGlobal(okx.getTicker('BTC'));

  const candlesByTf = {
    '5m': okx.getCandles(symbol, '5m'),
    '15m': okx.getCandles(symbol, '15m'),
    '30m': okx.getCandles(symbol, '30m'),
    '1H': okx.getCandles(symbol, '1H'),
    '4H': okx.getCandles(symbol, '4H'),
    '1D': okx.getCandles(symbol, '1D')
  };

  const bundle = generateAllTimeframeBundle({
    symbol,
    leverage,
    candlesByTf,
    ticker,
    macro: macro.getSnapshot(),
    bucketsByTf: tournament.getBucketsBySymbol(symbol)
  });

  res.json(bundle);
});

// 2b. 自动同步各周期最新赛马场冠军策略（供前端静默刷新自动换榜首）
app.get('/api/strategies/champions', (req, res) => {
  const symbol = parseSymbol(req.query.symbol);
  const leverage = Math.max(1, Math.min(100, Math.round(Number(req.query.leverage || 10))));
  const ticker = okx.getTicker(symbol);
  const macroSnap = macro.getSnapshot();
  const bucketsByTf = tournament.getBucketsBySymbol(symbol);
  const now = Date.now();

  const arenaChampions = TIMEFRAMES.map((timeframe) =>
    buildArenaChampionStrategy({
      symbol,
      timeframe,
      candles: okx.getCandles(symbol, timeframe),
      ticker,
      macro: macroSnap,
      bucket: bucketsByTf[timeframe],
      now,
      leverage
    })
  );

  res.json({ symbol, leverage, generatedAt: now, arenaChampions });
});

// 3. 后台赛马与 10 轮累计末位淘汰完整数据
app.get('/api/tournament', (_req, res) => {
  res.json(tournament.getOverview());
});

// 4. 手动推进某池子 1 小轮（便于观察与验收 10 小轮累计淘汰效果）
app.post('/api/tournament/advance-round', (req, res) => {
  const symbol = parseSymbol(req.body?.symbol);
  const tf = parseTimeframe(req.body?.timeframe);
  const price = okx.getTicker(symbol).last;
  const view = tournament.forceAdvanceMinorRound(symbol, tf, price);
  broadcast({ type: 'champions_updated', data: { symbol, timeframe: tf, at: Date.now() } });
  res.json({ ok: Boolean(view), bucket: view });
});

// 5. 重置全部模拟盘赛马并重新基于欧易实时 K 线热身
app.post('/api/tournament/reset', (_req, res) => {
  tournament.resetAll(10);
  const macroSnap = macro.getSnapshot();
  for (const sym of ['BTC', 'ETH'] as SymbolId[]) {
    const ticker = okx.getTicker(sym);
    for (const tf of TIMEFRAMES) {
      tournament.warmupFromHistoricalCandles(sym, tf, okx.getCandles(sym, tf), ticker, macroSnap);
    }
  }
  broadcast({ type: 'champions_updated', data: { at: Date.now() } });
  res.json({ ok: true, overview: tournament.getOverview() });
});

// 6. 一键生成/关闭临时公网网址（Cloudflare Tunnel）
app.get('/api/tunnel', (_req, res) => {
  res.json(tunnel.getStatus());
});

app.post('/api/tunnel/start', async (_req, res) => {
  const status = await tunnel.startTunnel();
  res.json(status);
});

app.post('/api/tunnel/stop', (_req, res) => {
  res.json(tunnel.stopTunnel());
});

// 托管构建后的前端单页应用
const clientDistDir = path.resolve(process.cwd(), 'dist', 'client');
if (fs.existsSync(clientDistDir)) {
  app.use(express.static(clientDistDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
    res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload: unknown): void {
  const str = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(str);
    }
  }
}

wss.on('connection', (socket) => {
  socket.send(JSON.stringify({ type: 'dashboard', data: buildDashboardSnapshot() }));
});

// 欧易实时价格跳动驱动：推送前端 + 驱动模拟盘止盈止损撮合
let lastBroadcastTs = 0;
okx.onTicker((symbol, ticker) => {
  tournament.onLivePriceTick(symbol, ticker.last);
  const now = Date.now();
  if (now - lastBroadcastTs >= 900) {
    lastBroadcastTs = now;
    broadcast({
      type: 'tickers',
      data: {
        okxConnected: okx.isConnected(),
        tickers: okx.getTickers(),
        tournamentSummary: tournament.getSummary(),
        serverTime: now
      }
    });
  }
});

async function bootstrap(): Promise<void> {
  console.log('[启动] 正在连接欧易 OKX 实时行情与全球宏观/新闻/汇率数据源...');
  await Promise.all([okx.start(), macro.start()]);
  macro.recomputeGlobal(okx.getTicker('BTC'));

  // 首次冷启动自动使用欧易历史真实 K 线跑热身赛
  const macroSnap = macro.getSnapshot();
  for (const sym of ['BTC', 'ETH'] as SymbolId[]) {
    const ticker = okx.getTicker(sym);
    for (const tf of TIMEFRAMES) {
      tournament.warmupFromHistoricalCandles(sym, tf, okx.getCandles(sym, tf), ticker, macroSnap);
    }
  }

  // 每 25 秒后台静默扫描全周期信号并自动模拟下单
  setInterval(() => {
    const curMacro = macro.getSnapshot();
    for (const sym of ['BTC', 'ETH'] as SymbolId[]) {
      const ticker = okx.getTicker(sym);
      for (const tf of TIMEFRAMES) {
        tournament.evaluateLiveSignals(sym, tf, okx.getCandles(sym, tf), ticker, curMacro);
      }
    }
  }, 25_000);

  // 每 15 秒同步一次完整仪表盘到前端（包含技术面仪表盘与宏观结论）
  setInterval(() => {
    broadcast({ type: 'dashboard', data: buildDashboardSnapshot() });
  }, 15_000);

  server.listen(PORT, '0.0.0.0', () => {
    const status = tunnel.getStatus();
    console.log(`\n✅ BTC / ETH 策略工作台已启动！`);
    console.log(`   本机打开: ${status.localUrl}`);
    if (status.lanUrls.length > 0) {
      console.log(`   局域网打开: ${status.lanUrls.join(' , ')}`);
    }
  });
}

process.on('SIGINT', () => {
  tournament.saveNow();
  tunnel.stopTunnel();
  okx.stop();
  macro.stop();
  process.exit(0);
});

void bootstrap();
