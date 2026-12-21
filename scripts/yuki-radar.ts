/**
 * YUKI CORP — Morning Radar & 24h X Analytics Tracker
 *
 * Inspired by the 80/20 organic growth playbook:
 *  - Scans X every 6 hours for high-engagement builder/AI/Solana threads
 *  - Drafts concise, natural human replies (ZERO CA spam — pure builder insight)
 *  - Logs daily X follower/tweet metrics to data/x-analytics.json
 *  - Sends the actionable radar brief + clickable tweet links straight to the
 *    founder's private Telegram DM with @YukiCorpSolBot (once linked via /linkme)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig, parseDotEnv, StateStore } from '@swarmship/core';
import { XClient, type XAccountMetrics, type XSearchTweet } from '@swarmship/social';
import { LlmClient } from '@swarmship/agents';

const RADAR_INTERVAL_MS = 6 * 60 * 60 * 1000; // every 6 hours

export interface AnalyticsSnapshot {
  timestamp: string;
  followers: number;
  following: number;
  tweetCount: number;
}

export interface RadarOpportunity {
  tweetId: string;
  url: string;
  author: string;
  likes: number;
  replies: number;
  snippet: string;
  suggestedReply: string;
}

export function getFounderChatId(dataDir: string): number | null {
  const path = join(dataDir, 'tg-founder.json');
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { chatId?: number };
    return typeof parsed.chatId === 'number' ? parsed.chatId : null;
  } catch {
    return null;
  }
}

export function saveFounderChatId(dataDir: string, chatId: number, name?: string): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(
    join(dataDir, 'tg-founder.json'),
    JSON.stringify({ chatId, name: name ?? 'Founder', linkedAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
}

export async function collectAndLogXMetrics(
  xClient: XClient,
  dataDir: string
): Promise<{ current: XAccountMetrics | null; deltaFollowers: number; deltaTweets: number }> {
  const current = await xClient.getAccountMetrics();
  if (!current) return { current: null, deltaFollowers: 0, deltaTweets: 0 };

  mkdirSync(dataDir, { recursive: true });
  const filePath = join(dataDir, 'x-analytics.json');
  let history: AnalyticsSnapshot[] = [];
  if (existsSync(filePath)) {
    try {
      history = JSON.parse(readFileSync(filePath, 'utf8')) as AnalyticsSnapshot[];
    } catch {
      history = [];
    }
  }
  const prev = history.length > 0 ? history[history.length - 1] : null;
  const deltaFollowers = prev ? current.followers - prev.followers : 0;
  const deltaTweets = prev ? current.tweetCount - prev.tweetCount : 0;

  history.push({
    timestamp: new Date().toISOString(),
    followers: current.followers,
    following: current.following,
    tweetCount: current.tweetCount,
  });
  if (history.length > 120) history = history.slice(-120);
  writeFileSync(filePath, JSON.stringify(history, null, 2), 'utf8');

  return { current, deltaFollowers, deltaTweets };
}

export async function runRadarScan(
  xClient: XClient,
  llm: LlmClient,
  workerModel: string
): Promise<RadarOpportunity[]> {
  const queries = [
    '("build in public" OR "open source") ("AI agent" OR "AI agents") -is:retweet lang:en',
    '(solana OR "local AI") ("AI agent" OR "open source") -is:retweet -airdrop -giveaway lang:en',
  ];

  const collected: XSearchTweet[] = [];
  const seenIds = new Set<string>();
  for (const q of queries) {
    const batch = await xClient.searchRecentTweets(q, 15);
    for (const t of batch) {
      if (seenIds.has(t.id)) continue;
      if (t.authorUsername?.toLowerCase() === 'yukicorptek') continue;
      // Skip obvious spam/giveaways
      if (/(airdrop|giveaway|dm me|1000x|whitelist|presale)/i.test(t.text)) continue;
      seenIds.add(t.id);
      collected.push(t);
    }
  }

  // Pick top 5 by engagement (likes + 2*replies)
  const top5 = collected
    .sort((a, b) => b.likes + b.replies * 2 - (a.likes + a.replies * 2))
    .slice(0, 5);

  const results: RadarOpportunity[] = [];
  for (const t of top5) {
    const author = t.authorUsername ? `@${t.authorUsername}` : `user_${t.authorId.slice(-4)}`;
    const url = t.authorUsername
      ? `https://x.com/${t.authorUsername}/status/${t.id}`
      : `https://x.com/i/web/status/${t.id}`;
    const snippet = t.text.replace(/\s+/g, ' ').slice(0, 140);

    let suggestedReply =
      'Totally agree — shipping real open-source AI tools in public beats empty hype every time. Running local+API hybrid agents has been a game changer for us too.';
    try {
      const gen = await llm.generateJson<{ reply: string }>({
        model: workerModel,
        systemInstruction:
          'You are a European indie founder building YUKI CORP (open-source AI agents & local+API hybrid tools). Write ONE short, natural, human X reply (<= 160 chars, English) to this tweet. Add genuine builder insight or a thoughtful question. NEVER drop any token ticker, contract address, or self-promo link — pure organic value so people click your profile naturally.',
        prompt: `Tweet by ${author}: "${t.text.slice(0, 350)}"`,
        schema: {
          type: 'object',
          properties: { reply: { type: 'string' } },
          required: ['reply'],
        },
        estimatedCostUsd: 0.002,
        mockResponse: () => ({ reply: suggestedReply }),
      });
      if (gen.data.reply?.trim()) suggestedReply = gen.data.reply.trim();
    } catch {
      // use clean fallback
    }

    results.push({
      tweetId: t.id,
      url,
      author,
      likes: t.likes,
      replies: t.replies,
      snippet,
      suggestedReply,
    });
  }

  return results;
}

export function formatRadarMessage(
  opportunities: RadarOpportunity[],
  metrics: { current: XAccountMetrics | null; deltaFollowers: number; deltaTweets: number }
): string {
  const lines: string[] = ['🛰️ YUKI MORNING RADAR — Top Organic Reply Targets', ''];
  if (metrics.current) {
    const fSign = metrics.deltaFollowers >= 0 ? `+${metrics.deltaFollowers}` : `${metrics.deltaFollowers}`;
    lines.push(
      `📊 @${metrics.current.username}: ${metrics.current.followers} followers (${fSign}) · ${metrics.current.tweetCount} posts`
    );
    lines.push('');
  }
  if (opportunities.length === 0) {
    lines.push('No high-signal threads matched right now — try /radar again in a bit.');
    return lines.join('\n');
  }
  opportunities.forEach((op, i) => {
    lines.push(`${i + 1}. ${op.author} (${op.likes}❤️ · ${op.replies}💬)`);
    lines.push(`   "${op.snippet}"`);
    lines.push(`   💡 Bozza risposta (copia & personalizza):`);
    lines.push(`   ${op.suggestedReply}`);
    lines.push(`   🔗 ${op.url}`);
    lines.push('');
  });
  lines.push('Tip: 0 link CA nelle risposte altrui — chi legge clicca il tuo profilo @yukicorptek da solo!');
  return lines.join('\n');
}

async function sendTelegramPrivate(token: string, chatId: number, text: string): Promise<void> {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    }),
  });
}

async function main(): Promise<void> {
  const config = loadConfig();
  const envPath = resolve(process.cwd(), '.env');
  const fileEnv = existsSync(envPath) ? parseDotEnv(readFileSync(envPath, 'utf8')) : {};
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN ?? fileEnv.TELEGRAM_BOT_TOKEN ?? '').trim();

  const store = new StateStore(config.dataDir, config.agentPublicKey);
  const xClient = new XClient(config);
  const llm = new LlmClient(config, store);

  console.log('=== YUKI Morning Radar & 24h Analytics Tracker LIVE ===');
  console.log('Schedule: every 6 hours · Logs to data/x-analytics.json · Sends briefs to linked founder Telegram DM.');

  const runCycle = async () => {
    try {
      const metrics = await collectAndLogXMetrics(xClient, config.dataDir);
      const opportunities = await runRadarScan(xClient, llm, config.geminiWorkerModel);
      console.log(
        `[Radar] ${new Date().toISOString()} · Followers=${metrics.current?.followers ?? '?'} · Found ${opportunities.length} reply targets.`
      );
      const founderChatId = getFounderChatId(config.dataDir);
      if (tgToken && founderChatId) {
        const msg = formatRadarMessage(opportunities, metrics);
        await sendTelegramPrivate(tgToken, founderChatId, msg);
        console.log(`[Radar] Sent brief to founder Telegram chat ${founderChatId}.`);
      } else {
        console.log('[Radar] Founder phone not linked yet — send /linkme in private DM to @YukiCorpSolBot.');
      }
    } catch (err) {
      console.error('[Radar] Cycle error:', err instanceof Error ? err.message : err);
    }
  };

  await runCycle();
  const timer = setInterval(() => void runCycle(), RADAR_INTERVAL_MS);
  const shutdown = () => {
    clearInterval(timer);
    console.log('[Radar] Stopping...');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isCli =
  process.argv[1] &&
  resolve(process.argv[1]).toLowerCase() ===
    resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).toLowerCase();

if (isCli) {
  main().catch((err) => {
    console.error('Yuki Radar error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
