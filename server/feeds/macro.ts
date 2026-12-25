import { MacroSnapshot, NewsItem, TickerSnapshot } from '../../shared/types.js';

const BULLISH_KEYWORDS = [
  'etf', 'inflow', 'approval', 'approve', 'rally', 'surge', 'breakout', 'bull', 'bullish',
  'adopt', 'adoption', 'institutional', 'record high', 'ath', 'buy', 'accumulate', 'whale',
  'rate cut', 'dovish', 'upgrade', 'partnership', 'launch', 'rebound', 'soar', 'gain',
  'boost', 'treasury', 'reserve', 'spot etf', 'blackrock', 'fidelity'
];

const BEARISH_KEYWORDS = [
  'hack', 'exploit', 'ban', 'lawsuit', 'sec sues', 'crash', 'plunge', 'dump', 'bear', 'bearish',
  'liquidation', 'outflow', 'bankrupt', 'insolvency', 'fraud', 'investigation', 'crackdown',
  'rate hike', 'hawkish', 'recession', 'tariff', 'war', 'sell-off', 'selloff', 'drop', 'fall',
  'fud', 'warning', 'delay', 'reject', 'delist', 'scam'
];

function translateFearGreedLabel(value: number): string {
  if (value <= 20) return '极度恐慌';
  if (value <= 40) return '恐慌偏弱';
  if (value <= 60) return '中性观望';
  if (value <= 78) return '市场贪婪';
  return '极度贪婪';
}

function parseRssItems(xml: string, sourceName: string): NewsItem[] {
  const items: NewsItem[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null && items.length < 10) {
    const block = match[1];
    const titleRaw = (block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i)?.[1] ||
      block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ||
      '').trim();
    const link = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').trim();
    const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '').trim();
    if (!titleRaw) continue;

    const title = titleRaw
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');

    const lower = title.toLowerCase();
    let score = 0;
    for (const kw of BULLISH_KEYWORDS) {
      if (lower.includes(kw)) score += 18;
    }
    for (const kw of BEARISH_KEYWORDS) {
      if (lower.includes(kw)) score -= 20;
    }
    score = Math.max(-100, Math.min(100, score));
    const sentiment: NewsItem['sentiment'] =
      score >= 12 ? 'BULLISH' : score <= -12 ? 'BEARISH' : 'NEUTRAL';

    items.push({
      title,
      source: sourceName,
      pubDate,
      link,
      sentiment,
      impactScore: score
    });
  }
  return items;
}

export class MacroFeedService {
  private snapshot: MacroSnapshot;
  private pollTimer: NodeJS.Timeout | null = null;
  private prevDxy = 101.5;

  constructor() {
    const now = Date.now();
    this.snapshot = {
      fearGreed: {
        value: 50,
        label: 'Neutral',
        labelCn: '中性观望',
        previousValue: 50,
        updatedAt: now
      },
      forex: {
        usdCny: 7.0,
        eurUsd: 1.08,
        usdJpy: 150.0,
        gbpUsd: 1.26,
        dxyEstimate: 101.5,
        usdTrend: 'NEUTRAL',
        impactCn: '美元与主流汇率平稳，对加密资产影响中性',
        updatedAt: now
      },
      news: {
        score: 0,
        sentiment: 'NEUTRAL',
        summaryCn: '正在聚合全球加密快讯...',
        items: [],
        updatedAt: now
      },
      globalScore: 0,
      globalBias: 'NEUTRAL',
      oneLinerCn: '宏观与情绪数据初始化中...',
      updatedAt: now
    };
  }

  public getSnapshot(): MacroSnapshot {
    return this.snapshot;
  }

  public async start(): Promise<void> {
    await this.refreshAll();
    // 每 3 分钟更新一次恐慌贪婪、汇率与全球新闻
    this.pollTimer = setInterval(() => {
      void this.refreshAll();
    }, 180_000);
  }

  public stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
  }

  public async refreshAll(btcTicker?: TickerSnapshot): Promise<MacroSnapshot> {
    await Promise.all([this.fetchFearGreed(), this.fetchForex(), this.fetchNews()]);
    this.recomputeGlobal(btcTicker);
    return this.snapshot;
  }

  public recomputeGlobal(btcTicker?: TickerSnapshot): void {
    const fng = this.snapshot.fearGreed.value;
    // 恐慌贪婪逆向+顺势混合分：极度恐慌(<20)存在超跌反弹机会但短线情绪偏弱，温和贪婪(55-72)偏多，极度贪婪(>82)防过热
    let fngScore = 0;
    if (fng <= 18) fngScore = -22; // 市场极度恐慌，顺势偏空但也孕育抄底
    else if (fng <= 38) fngScore = -12;
    else if (fng <= 62) fngScore = 6;
    else if (fng <= 78) fngScore = 24;
    else fngScore = -10; // 过热防回撤

    // 美元强弱对加密通常负相关（美元走强压制 BTC，美元走弱利好 BTC）
    const fxScore =
      this.snapshot.forex.usdTrend === 'WEAK'
        ? 18
        : this.snapshot.forex.usdTrend === 'STRONG'
          ? -18
          : 0;

    const newsScore = this.snapshot.news.score * 0.45;

    // 结合欧易资金费率与多空比（如果已传入）
    let derivScore = 0;
    if (btcTicker && btcTicker.last > 0) {
      if (btcTicker.fundingRate < -0.0001) derivScore += 14; // 空头付钱，存在轧空利多
      else if (btcTicker.fundingRate > 0.0003) derivScore -= 14; // 多头过热拥挤
      if (btcTicker.longShortRatio > 2.0) derivScore -= 10; // 散户扎堆做多防杀多
      else if (btcTicker.longShortRatio < 0.85) derivScore += 10; // 散户偏空易反弹
    }

    const total = Math.max(-100, Math.min(100, Math.round(fngScore + fxScore + newsScore + derivScore)));
    const bias: MacroSnapshot['globalBias'] =
      total >= 10 ? 'BULLISH' : total <= -10 ? 'BEARISH' : 'NEUTRAL';

    const fngPart = `市场处于「${this.snapshot.fearGreed.labelCn}(${fng})」`;
    const newsPart =
      this.snapshot.news.sentiment === 'BULLISH'
        ? '国际快讯偏利好'
        : this.snapshot.news.sentiment === 'BEARISH'
          ? '国际快讯偏利空'
          : '消息面相对平稳';
    const fxPart =
      this.snapshot.forex.usdTrend === 'STRONG'
        ? '美元偏强略压制风险资产'
        : this.snapshot.forex.usdTrend === 'WEAK'
          ? '美元偏弱利于资金回流币圈'
          : '汇率平稳';

    const actionHint =
      bias === 'BULLISH'
        ? '综合宏观偏多，回调低吸胜率更高'
        : bias === 'BEARISH'
          ? '综合宏观承压，高空或轻仓严控止损'
          : '宏观信号分歧震荡，以关键支撑阻力高抛低吸为主';

    this.snapshot = {
      ...this.snapshot,
      globalScore: total,
      globalBias: bias,
      oneLinerCn: `${fngPart}，${newsPart}，${fxPart}；${actionHint}。`,
      updatedAt: Date.now()
    };
  }

  private async fetchWithTimeout(url: string, timeoutMs = 9000): Promise<Response | null> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 btc-eth-strategy-hub/1.0' }
      });
      clearTimeout(timer);
      return res.ok ? res : null;
    } catch {
      return null;
    }
  }

  private async fetchFearGreed(): Promise<void> {
    const res = await this.fetchWithTimeout('https://api.alternative.me/fng/?limit=2');
    if (!res) return;
    try {
      const json = (await res.json()) as {
        data?: Array<{ value: string; value_classification: string }>;
      };
      const cur = json.data?.[0];
      const prev = json.data?.[1];
      if (!cur) return;
      const value = Number(cur.value);
      const previousValue = prev ? Number(prev.value) : value;
      this.snapshot.fearGreed = {
        value,
        label: cur.value_classification,
        labelCn: translateFearGreedLabel(value),
        previousValue,
        updatedAt: Date.now()
      };
    } catch {
      // 保持缓存
    }
  }

  private async fetchForex(): Promise<void> {
    const res = await this.fetchWithTimeout('https://open.er-api.com/v6/latest/USD');
    if (!res) return;
    try {
      const json = (await res.json()) as { rates?: Record<string, number> };
      const r = json.rates;
      if (!r || !r.EUR || !r.JPY || !r.GBP || !r.CAD || !r.SEK || !r.CHF) return;
      const eurUsd = 1 / r.EUR;
      const gbpUsd = 1 / r.GBP;
      const usdJpy = r.JPY;
      const usdCad = r.CAD;
      const usdSek = r.SEK;
      const usdChf = r.CHF;
      const usdCny = r.CNY || 7.0;

      // ICE 官方美元指数 DXY 篮子加权公式
      const dxy =
        50.14348112 *
        Math.pow(eurUsd, -0.576) *
        Math.pow(usdJpy, 0.136) *
        Math.pow(gbpUsd, -0.119) *
        Math.pow(usdCad, 0.091) *
        Math.pow(usdSek, 0.042) *
        Math.pow(usdChf, 0.036);

      const dxyRounded = Number(dxy.toFixed(2));
      let usdTrend: 'STRONG' | 'NEUTRAL' | 'WEAK' = 'NEUTRAL';
      if (dxyRounded >= 104.5 || dxyRounded - this.prevDxy >= 0.35) usdTrend = 'STRONG';
      else if (dxyRounded <= 98.5 || dxyRounded - this.prevDxy <= -0.35) usdTrend = 'WEAK';
      this.prevDxy = dxyRounded;

      const impactCn =
        usdTrend === 'STRONG'
          ? `美元指数估算 ${dxyRounded}（偏强），对 BTC/ETH 略有压制`
          : usdTrend === 'WEAK'
            ? `美元指数估算 ${dxyRounded}（偏弱），利好加密风险资产`
            : `美元指数估算 ${dxyRounded}（平稳），USD/CNY ${usdCny.toFixed(3)}`;

      this.snapshot.forex = {
        usdCny: Number(usdCny.toFixed(4)),
        eurUsd: Number(eurUsd.toFixed(4)),
        usdJpy: Number(usdJpy.toFixed(2)),
        gbpUsd: Number(gbpUsd.toFixed(4)),
        dxyEstimate: dxyRounded,
        usdTrend,
        impactCn,
        updatedAt: Date.now()
      };
    } catch {
      // 保持缓存
    }
  }

  private async fetchNews(): Promise<void> {
    const sources = [
      { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
      { name: 'Decrypt', url: 'https://decrypt.co/feed' }
    ];

    const collected: NewsItem[] = [];
    await Promise.all(
      sources.map(async (src) => {
        const res = await this.fetchWithTimeout(src.url, 9000);
        if (!res) return;
        try {
          const xml = await res.text();
          collected.push(...parseRssItems(xml, src.name));
        } catch {
          // 忽略单个新闻源故障
        }
      })
    );

    if (collected.length === 0) return;

    const topItems = collected.slice(0, 12);
    const avgScore = Math.round(
      topItems.reduce((acc, it) => acc + it.impactScore, 0) / topItems.length
    );
    const bullishCount = topItems.filter((i) => i.sentiment === 'BULLISH').length;
    const bearishCount = topItems.filter((i) => i.sentiment === 'BEARISH').length;
    const sentiment: MacroSnapshot['news']['sentiment'] =
      avgScore >= 6 || bullishCount >= bearishCount + 3
        ? 'BULLISH'
        : avgScore <= -6 || bearishCount >= bullishCount + 3
          ? 'BEARISH'
          : 'NEUTRAL';

    const summaryCn =
      sentiment === 'BULLISH'
        ? `近 ${topItems.length} 条国际快讯整体偏利好（利好 ${bullishCount} / 利空 ${bearishCount}）`
        : sentiment === 'BEARISH'
          ? `近 ${topItems.length} 条国际快讯整体偏利空（利空 ${bearishCount} / 利好 ${bullishCount}）`
          : `近 ${topItems.length} 条国际快讯多空交织（利好 ${bullishCount} / 利空 ${bearishCount}）`;

    this.snapshot.news = {
      score: avgScore,
      sentiment,
      summaryCn,
      items: topItems,
      updatedAt: Date.now()
    };
  }
}
