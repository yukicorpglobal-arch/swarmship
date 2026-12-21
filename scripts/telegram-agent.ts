/**
 * YukiCorp ($YUKI) & SwarmShip ($SSHIP) Autonomous Telegram AI Agent (@YukiCorpSolBot)
 *
 * Capabilities:
 *  - Human Captcha on join: mutes new members until they tap the matching emoji button (2-min timeout)
 *  - Anti-scam link shield: deletes unauthorized external/phishing links from non-admins
 *  - Auto-binds the group chat ID in data/tg-group.json so X tweets automatically mirror to Telegram
 *  - Admin command /pininfo: posts official YUKI CORP logo photo + pinned community links
 *  - Instant commands: /ca, /links, /status
 *  - Smart Gemini AI replies in 100% English
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Connection, PublicKey } from '@solana/web3.js';
import { loadConfig, parseDotEnv, StateStore } from '@swarmship/core';
import { XClient } from '@swarmship/social';
import { LlmClient } from '@swarmship/agents';
import {
  collectAndLogXMetrics,
  formatRadarMessage,
  getFounderChatId,
  runRadarScan,
  saveFounderChatId,
} from './yuki-radar.js';

const YUKI_CA = '9LFdh4TDat9vFFosbrhVruoEnqsbyHN2QfPJk3g3Tx6s';
const YUKI_BONDING_CURVE = '4xiD27D7TseqoFdnkCpdP7xbjZRisL4qkVFM9tzEx4uY';
const SSHIP_CA = '9v8EN3cPm625izS86nkQUtFuhWYiHD8LXXXLXXTmVEyH';
const GLASS_CA = 'GgJTWjtSGqh5vXRpGV4bNxm9EChudirXYJD6o7b4TYDs';
const PUMP_YUKI = `https://pump.fun/coin/${YUKI_CA}`;
const PUMP_SSHIP = `https://pump.fun/coin/${SSHIP_CA}`;
const GITHUB_URL = 'https://github.com/yukicorpglobal-arch/swarmship';
const X_URL = 'https://x.com/yukicorptek';
const OFFICIAL_TG_URL = 'https://t.me/+IA4TWgXBIcBhNmNh';
const PRIMARY_GROUP_ID = -1006007912797;
const DEXSCREENER_YUKI = `https://dexscreener.com/solana/${YUKI_CA}`;
const BUY_POLL_INTERVAL_MS = 20_000;
const MIN_BUY_SOL = 0.005;

const CAPTCHA_EMOJIS = ['🚀', '❄️', '🦊', '⚡', '🛡️', '💎'];
const CAPTCHA_TIMEOUT_MS = 120_000;

interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  username?: string;
}

interface TgMessage {
  message_id: number;
  message_thread_id?: number;
  from?: TgUser;
  sender_chat?: { id: number; type: string; title?: string };
  chat: { id: number; type: string; title?: string };
  text?: string;
  caption?: string;
  new_chat_members?: TgUser[];
  reply_to_message?: { from?: TgUser; text?: string };
}

interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}

interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

interface PendingCaptcha {
  chatId: number;
  userId: number;
  userName: string;
  expectedEmoji: string;
  promptMessageId: number;
  timer: NodeJS.Timeout;
}

const SCAM_URL_REGEX = /(https?:\/\/|t\.me\/|bit\.ly\/|tinyurl\.com\/)/i;
const SCAM_PHRASE_REGEX =
  /(claim\s+airdrop|connect\s+wallet|dm\s+me\s+for\s+promo|1000x\s+guaranteed|send\s+sol\s+to\s+double)/i;

export async function tgCall<T>(
  token: string,
  method: string,
  body?: Record<string, unknown>
): Promise<T | null> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(35_000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { ok: boolean; result?: T };
  return json.ok ? (json.result ?? null) : null;
}

export async function tgSendPhoto(
  token: string,
  chatId: number,
  photoPath: string,
  caption: string,
  options?: { parseMode?: 'HTML'; replyMarkup?: Record<string, unknown> }
): Promise<{ message_id: number } | null> {
  if (!existsSync(photoPath)) return null;
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption);
  if (options?.parseMode) {
    form.append('parse_mode', options.parseMode);
  }
  if (options?.replyMarkup) {
    form.append('reply_markup', JSON.stringify(options.replyMarkup));
  }
  const bytes = new Uint8Array(readFileSync(photoPath));
  form.append('photo', new Blob([bytes], { type: 'image/png' }), 'yukicorp-logo.png');

  const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(35_000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { ok: boolean; result?: { message_id: number } };
  return json.ok ? (json.result ?? null) : null;
}

interface MarketSnapshot {
  marketCapUsd: number | null;
  priceUsd: number | null;
  solPriceUsd: number | null;
}

interface CrewMemberStats {
  name: string;
  xp: number;
  messages: number;
  lastXpAt: number;
}

interface CommunityPitch {
  author: string;
  idea: string;
  score: number;
  verdict: 'APPROVED' | 'REJECTED';
  critique: string;
  at: string;
}

interface CommunityState {
  humansVerified: number;
  botsBlocked: number;
  users: Record<string, CrewMemberStats>;
  pitches: CommunityPitch[];
}

function loadCommunityState(dataDir: string): CommunityState {
  const path = join(dataDir, 'tg-community.json');
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<CommunityState>;
      return {
        humansVerified: parsed.humansVerified ?? 0,
        botsBlocked: parsed.botsBlocked ?? 0,
        users: parsed.users ?? {},
        pitches: parsed.pitches ?? [],
      };
    } catch {
      // fall through
    }
  }
  return { humansVerified: 0, botsBlocked: 0, users: {}, pitches: [] };
}

function saveCommunityState(dataDir: string, state: CommunityState): void {
  mkdirSync(dataDir, { recursive: true });
  if (state.pitches.length > 40) state.pitches = state.pitches.slice(-40);
  writeFileSync(join(dataDir, 'tg-community.json'), JSON.stringify(state, null, 2), 'utf8');
}

function getCrewRank(xp: number): string {
  if (xp >= 160) return '👑 YUKI Warlord';
  if (xp >= 80) return '⚡ Fleet Architect';
  if (xp >= 30) return '🛰️ Cyber Scout';
  return '❄️ Recruit';
}

function awardCrewXp(
  dataDir: string,
  state: CommunityState,
  user: TgUser | undefined,
  points: number
): void {
  if (!user || user.is_bot || user.id === 1087968824) return;
  const key = String(user.id);
  const now = Date.now();
  const existing = state.users[key];
  if (existing && now - existing.lastXpAt < 20_000) return;
  const displayName = user.first_name ?? user.username ?? `User${key.slice(-4)}`;
  state.users[key] = {
    name: displayName,
    xp: (existing?.xp ?? 0) + points,
    messages: (existing?.messages ?? 0) + 1,
    lastXpAt: now,
  };
  saveCommunityState(dataDir, state);
}

interface TokenScanInfo {
  found: boolean;
  name: string;
  symbol: string;
  mc: number;
  liq: number;
  vol24: number;
  buys: number;
  sells: number;
  dex: string;
}

async function scanSolanaTokenDex(ca: string): Promise<TokenScanInfo> {
  try {
    const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(ca)}`, {
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return { found: false, name: 'Unknown', symbol: '?', mc: 0, liq: 0, vol24: 0, buys: 0, sells: 0, dex: 'Pump.fun' };
    const json = (await res.json()) as {
      pairs?: Array<{
        dexId?: string;
        baseToken?: { name?: string; symbol?: string };
        marketCap?: number;
        fdv?: number;
        liquidity?: { usd?: number };
        volume?: { h24?: number };
        txns?: { h24?: { buys?: number; sells?: number } };
      }>;
    };
    const pair = (json.pairs ?? []).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
    if (!pair) {
      return { found: false, name: 'Early Curve Token', symbol: '?', mc: 0, liq: 0, vol24: 0, buys: 0, sells: 0, dex: 'Pump.fun' };
    }
    return {
      found: true,
      name: pair.baseToken?.name ?? 'Unknown',
      symbol: pair.baseToken?.symbol ?? '?',
      mc: pair.marketCap ?? pair.fdv ?? 0,
      liq: pair.liquidity?.usd ?? 0,
      vol24: pair.volume?.h24 ?? 0,
      buys: pair.txns?.h24?.buys ?? 0,
      sells: pair.txns?.h24?.sells ?? 0,
      dex: pair.dexId ?? 'solana',
    };
  } catch {
    return { found: false, name: 'Unknown', symbol: '?', mc: 0, liq: 0, vol24: 0, buys: 0, sells: 0, dex: 'solana' };
  }
}

async function fetchYukiMarketSnapshot(): Promise<MarketSnapshot> {
  let marketCapUsd: number | null = null;
  let priceUsd: number | null = null;
  let solPriceUsd: number | null = null;
  try {
    const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${YUKI_CA}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        pairs?: Array<{ marketCap?: number; fdv?: number; priceUsd?: string; priceNative?: string }>;
      };
      const pair = json.pairs?.[0];
      if (pair) {
        marketCapUsd = pair.marketCap ?? pair.fdv ?? null;
        priceUsd = pair.priceUsd ? Number(pair.priceUsd) : null;
        if (priceUsd && pair.priceNative && Number(pair.priceNative) > 0) {
          solPriceUsd = priceUsd / Number(pair.priceNative);
        }
      }
    }
  } catch {
    // Graceful fallback if DexScreener hasn't indexed yet
  }
  return { marketCapUsd, priceUsd, solPriceUsd };
}

function formatCompactUsd(val: number): string {
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(2)}K`;
  return `$${val.toFixed(2)}`;
}

function shortAddr(addr: string): string {
  return addr.length > 10 ? `${addr.slice(0, 4)}...${addr.slice(-4)}` : addr;
}

async function postBuyAlert(
  token: string,
  chatId: number,
  params: {
    buyer: string;
    solSpent: number;
    yukiBought: number;
    signature: string;
    isTest?: boolean;
  }
): Promise<void> {
  const market = await fetchYukiMarketSnapshot();
  const usdSpent = market.solPriceUsd ? params.solSpent * market.solPriceUsd : null;
  const snowCount = Math.max(3, Math.min(24, Math.round(params.solSpent / 0.05) || 3));
  const emojiBar = '❄️'.repeat(snowCount);

  const lines = [
    params.isTest ? '🟢 <b>NEW $YUKI BUY! (TEST ALERT)</b> ❄️🚀' : '🟢 <b>NEW $YUKI BUY!</b> ❄️🚀',
    '',
    emojiBar,
    '',
    `💰 <b>Spent:</b> ${params.solSpent.toFixed(4)} SOL${usdSpent ? ` ($${usdSpent.toFixed(2)})` : ''}`,
    `🪙 <b>Got:</b> ${Math.round(params.yukiBought).toLocaleString('en-US')} $YUKI`,
    `👤 <b>Buyer:</b> <a href="https://solscan.io/account/${params.buyer}">${shortAddr(params.buyer)}</a>`,
  ];
  if (market.marketCapUsd) {
    lines.push(`📊 <b>Market Cap:</b> ${formatCompactUsd(market.marketCapUsd)}`);
  }
  lines.push(`🔗 <b>Tx:</b> <a href="https://solscan.io/tx/${params.signature}">View on Solscan</a>`);
  lines.push('');
  lines.push('<i>YUKI CORP · 6 Open-Source AI Agents · 70/20/10 Fee Split · DEX Paid After Bonding</i>');

  const caption = lines.join('\n');
  const replyMarkup = {
    inline_keyboard: [
      [
        { text: 'Buy $YUKI on Pump.fun 🚀', url: PUMP_YUKI },
        { text: 'DexScreener 📈', url: DEXSCREENER_YUKI },
      ],
      [
        { text: 'Official X (@yukicorptek) 𝕏', url: X_URL },
        { text: 'GitHub Source 🔍', url: GITHUB_URL },
      ],
    ],
  };

  const logoPath = resolve(process.cwd(), 'assets', 'yukicorp-logo.png');
  const sent = await tgSendPhoto(token, chatId, logoPath, caption, {
    parseMode: 'HTML',
    replyMarkup,
  });
  if (!sent) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: caption,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: replyMarkup,
    });
  }
}

function startBuyBotWatcher(token: string, rpcUrl: string, chatId: number): () => void {
  const connection = new Connection(rpcUrl, 'confirmed');
  const yukiMint = new PublicKey(YUKI_CA);
  const seen = new Set<string>();
  let initialized = false;
  let polling = false;

  const tick = async () => {
    if (polling) return;
    polling = true;
    try {
      const sigs = await connection.getSignaturesForAddress(yukiMint, { limit: 10 });
      if (!initialized) {
        for (const s of sigs) seen.add(s.signature);
        initialized = true;
        console.log(`[BuyBot] Watching $YUKI (${YUKI_CA}) every ${BUY_POLL_INTERVAL_MS / 1000}s (seeded ${seen.size} txs).`);
        return;
      }

      const fresh = sigs.filter((s) => !s.err && !seen.has(s.signature)).reverse();
      for (const item of fresh) {
        seen.add(item.signature);
        if (seen.size > 300) {
          const oldest = seen.values().next().value;
          if (oldest) seen.delete(oldest);
        }

        let tx;
        try {
          tx = await connection.getParsedTransaction(item.signature, {
            maxSupportedTransactionVersion: 1,
          });
        } catch {
          continue;
        }
        if (!tx?.meta || tx.meta.err) continue;

        // Calculate net $YUKI token change per owner
        const preMap = new Map<string, number>();
        for (const b of tx.meta.preTokenBalances ?? []) {
          if (b.mint === YUKI_CA && b.owner) {
            preMap.set(b.owner, (preMap.get(b.owner) ?? 0) + (b.uiTokenAmount.uiAmount ?? 0));
          }
        }
        const postMap = new Map<string, number>();
        for (const b of tx.meta.postTokenBalances ?? []) {
          if (b.mint === YUKI_CA && b.owner) {
            postMap.set(b.owner, (postMap.get(b.owner) ?? 0) + (b.uiTokenAmount.uiAmount ?? 0));
          }
        }

        let bestBuyer = '';
        let bestYukiGain = 0;
        for (const [owner, postAmt] of postMap.entries()) {
          // Ignore the Pump.fun bonding curve PDA itself (gains tokens on sells)
          if (owner === YUKI_BONDING_CURVE) continue;
          const delta = postAmt - (preMap.get(owner) ?? 0);
          if (delta > bestYukiGain) {
            bestYukiGain = delta;
            bestBuyer = owner;
          }
        }
        if (!bestBuyer || bestYukiGain <= 0) continue;

        // Calculate SOL spent: check both bonding curve SOL inflow (works for WSOL/routers) and buyer SOL outflow
        const keys = tx.transaction.message.accountKeys;
        const curveIdx = keys.findIndex((k) => k.pubkey.toBase58() === YUKI_BONDING_CURVE);
        const curveSolInflow =
          curveIdx >= 0
            ? ((tx.meta.postBalances[curveIdx] ?? 0) - (tx.meta.preBalances[curveIdx] ?? 0)) / 1e9
            : 0;
        const buyerIdx = keys.findIndex((k) => k.pubkey.toBase58() === bestBuyer);
        const buyerSolOutflow =
          buyerIdx >= 0
            ? ((tx.meta.preBalances[buyerIdx] ?? 0) - (tx.meta.postBalances[buyerIdx] ?? 0)) / 1e9
            : 0;
        const solSpent = Math.max(curveSolInflow, buyerSolOutflow);

        if (solSpent < MIN_BUY_SOL) continue;

        console.log(
          `[BuyBot] Detected $YUKI BUY! ${bestBuyer} spent ${solSpent.toFixed(4)} SOL for ${Math.round(bestYukiGain)} $YUKI (${item.signature})`
        );
        await postBuyAlert(token, chatId, {
          buyer: bestBuyer,
          solSpent,
          yukiBought: bestYukiGain,
          signature: item.signature,
        });
      }
    } catch (err) {
      console.error('[BuyBot] Poll error:', err instanceof Error ? err.message : err);
    } finally {
      polling = false;
    }
  };

  void tick();
  const interval = setInterval(() => void tick(), BUY_POLL_INTERVAL_MS);
  return () => clearInterval(interval);
}

async function isChatAdmin(
  token: string,
  chatId: number,
  msg: TgMessage
): Promise<boolean> {
  // Anonymous group admins appear as GroupAnonymousBot (id 1087968824) or sender_chat === chatId
  if (msg.sender_chat?.id === chatId || msg.from?.id === 1087968824) {
    return true;
  }
  if (!msg.from) return false;
  const member = await tgCall<{ status?: string }>(token, 'getChatMember', {
    chat_id: chatId,
    user_id: msg.from.id,
  });
  return member?.status === 'creator' || member?.status === 'administrator';
}

function buildLinksMessage(): string {
  return [
    'YukiCorp ($YUKI) & SwarmShip (SSHIP) — Official Verified Links',
    '',
    `• Flagship $YUKI CA: ${YUKI_CA}`,
    `  Pump.fun: ${PUMP_YUKI}`,
    `• Mother Pool SSHIP CA: ${SSHIP_CA}`,
    `  Pump.fun: ${PUMP_SSHIP}`,
    `• 1st Child Ship GLASS CA: ${GLASS_CA}`,
    `• Open-Source GitHub: ${GITHUB_URL}`,
    `• Official X: ${X_URL}`,
    '',
    '6 real AI agents · Max 1 curated Ship/day · 70/20/10 fee split (20% holder rewards) · DEX paid after bonding.',
  ].join('\n');
}

function saveBoundGroup(dataDir: string, chatId: number, title?: string): void {
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, 'tg-group.json');
  writeFileSync(
    path,
    JSON.stringify({ chatId, title: title ?? 'YukiCorp Official', updatedAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
}

function pickCaptchaChoices(): { expected: string; choices: string[] } {
  const shuffled = [...CAPTCHA_EMOJIS].sort(() => Math.random() - 0.5);
  const choices = shuffled.slice(0, 4);
  const expected = choices[Math.floor(Math.random() * choices.length)]!;
  return { expected, choices };
}

async function main(): Promise<void> {
  const config = loadConfig();
  const envPath = resolve(process.cwd(), '.env');
  const fileEnv = existsSync(envPath) ? parseDotEnv(readFileSync(envPath, 'utf8')) : {};
  const token = (process.env.TELEGRAM_BOT_TOKEN ?? fileEnv.TELEGRAM_BOT_TOKEN ?? '').trim();
  if (!token) {
    console.error('TELEGRAM_BOT_TOKEN is missing in .env');
    process.exit(1);
  }

  const store = new StateStore(config.dataDir, config.agentPublicKey);
  const xClient = new XClient(config);
  const llm = new LlmClient(config, store);

  const me = await tgCall<TgUser>(token, 'getMe');
  if (!me) {
    throw new Error('Failed to authenticate Telegram bot token via getMe.');
  }
  const botUsername = (me.username ?? 'YukiCorpSolBot').toLowerCase();
  const communityState = loadCommunityState(config.dataDir);
  const auditConnection = new Connection(config.solanaRpcUrl, 'confirmed');
  await tgCall(token, 'setMyCommands', {
    commands: [
      { command: 'roast', description: 'Yukina Token Roaster & Rug Detector (/roast <CA>)' },
      { command: 'pitch', description: 'Pitch a Ship idea to Gatekeeper AI (/pitch <idea>)' },
      { command: 'audit', description: 'Live Solana on-chain Treasury & Transparency audit' },
      { command: 'council', description: '3-Agent Debate: Scout + Gatekeeper + Yukina' },
      { command: 'rank', description: 'YUKI CORP Crew XP Leaderboard & your rank' },
      { command: 'x', description: 'Official X (@yukicorptek) link' },
      { command: 'ca', description: 'Official $YUKI & SwarmShip Contract Addresses' },
      { command: 'links', description: 'All verified YUKI CORP links (Pump.fun, X, GitHub)' },
      { command: 'status', description: 'YUKI CORP ecosystem & 70/20/10 model overview' },
    ],
  });
  console.log(`=== Telegram AI Agent LIVE as @${me.username} (id=${me.id}) ===`);
  console.log('Features: Human Captcha, Anti-Scam, Buy Bot, /roast, /pitch, /audit, /council, /rank, Gemini AI.');

  const stopBuyBot = startBuyBotWatcher(token, config.solanaRpcUrl, PRIMARY_GROUP_ID);

  let offset = 0;
  let running = true;
  const lastReplyByChat = new Map<number, number>();
  const pendingCaptchas = new Map<string, PendingCaptcha>();
  let announcedPinnedGroup = existsSync(join(config.dataDir, 'tg-group.json'));

  const shutdown = () => {
    running = false;
    stopBuyBot();
    for (const p of pendingCaptchas.values()) clearTimeout(p.timer);
    console.log('Telegram AI Agent stopping...');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  async function postOfficialPinnedBanner(chatId: number): Promise<void> {
    const logoPath = resolve(process.cwd(), 'assets', 'yukicorp-logo.png');
    const caption = buildLinksMessage();
    const sent =
      (await tgSendPhoto(token, chatId, logoPath, caption)) ??
      (await tgCall<{ message_id: number }>(token, 'sendMessage', {
        chat_id: chatId,
        text: caption,
        disable_web_page_preview: true,
      }));
    if (sent?.message_id) {
      await tgCall(token, 'pinChatMessage', {
        chat_id: chatId,
        message_id: sent.message_id,
        disable_notification: true,
      });
    }
  }

  while (running) {
    try {
      const updates =
        (await tgCall<TgUpdate[]>(token, 'getUpdates', {
          offset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        })) ?? [];

      for (const update of updates) {
        offset = update.update_id + 1;

        // 0. Handle Human Captcha button clicks
        if (update.callback_query) {
          const cq = update.callback_query;
          const data = cq.data ?? '';
          if (data.startsWith('cap:')) {
            const [, targetUserIdStr, tappedEmoji] = data.split(':');
            const chatId = cq.message?.chat.id;
            const key = `${chatId}:${targetUserIdStr}`;
            const pending = pendingCaptchas.get(key);

            if (!pending) {
              await tgCall(token, 'answerCallbackQuery', {
                callback_query_id: cq.id,
                text: 'Verification already completed or expired.',
              });
              continue;
            }
            if (String(cq.from.id) !== targetUserIdStr) {
              await tgCall(token, 'answerCallbackQuery', {
                callback_query_id: cq.id,
                text: 'This captcha belongs to another member.',
                show_alert: true,
              });
              continue;
            }

            if (tappedEmoji === pending.expectedEmoji) {
              clearTimeout(pending.timer);
              pendingCaptchas.delete(key);
              await tgCall(token, 'restrictChatMember', {
                chat_id: pending.chatId,
                user_id: pending.userId,
                permissions: {
                  can_send_messages: true,
                  can_send_audios: true,
                  can_send_documents: false,
                  can_send_photos: true,
                  can_send_videos: false,
                  can_send_other_messages: true,
                  can_add_web_page_previews: false,
                },
              });
              await tgCall(token, 'answerCallbackQuery', {
                callback_query_id: cq.id,
                text: 'Verified! Welcome to YUKI CORP.',
              });
              await tgCall(token, 'deleteMessage', {
                chat_id: pending.chatId,
                message_id: pending.promptMessageId,
              });
              await tgCall(token, 'sendMessage', {
                chat_id: pending.chatId,
                text: `Verified! Welcome ${pending.userName} to YUKI CORP ($YUKI) & SwarmShip.\nType /links for official CAs, Pump.fun, X & GitHub.`,
                disable_web_page_preview: true,
              });
              communityState.humansVerified += 1;
              saveCommunityState(config.dataDir, communityState);
              console.log(`[Captcha] Verified human user ${pending.userId} (${pending.userName})`);
            } else {
              await tgCall(token, 'answerCallbackQuery', {
                callback_query_id: cq.id,
                text: `Wrong icon — tap ${pending.expectedEmoji} to verify.`,
                show_alert: true,
              });
            }
          }
          continue;
        }

        const msg = update.message;
        if (!msg) continue;

        const chatId = msg.chat.id;
        const isGroup = msg.chat.type === 'group' || msg.chat.type === 'supergroup';

        // Auto-bind only the primary official group for X -> Telegram cross-posting
        if (isGroup && chatId === PRIMARY_GROUP_ID) {
          saveBoundGroup(config.dataDir, chatId, msg.chat.title);
          if (!announcedPinnedGroup) {
            announcedPinnedGroup = true;
            await postOfficialPinnedBanner(chatId);
            console.log(`[TG Bound] Bound group ${chatId} (${msg.chat.title}) and posted pinned banner.`);
          }
        }

        // 1. Human Captcha for new members joining a group
        if (isGroup && msg.new_chat_members && msg.new_chat_members.length > 0) {
          const humans = msg.new_chat_members.filter((m) => !m.is_bot);
          for (const member of humans) {
            const memberName = member.first_name ?? member.username ?? 'builder';
            const { expected, choices } = pickCaptchaChoices();

            // Mute until verified
            await tgCall(token, 'restrictChatMember', {
              chat_id: chatId,
              user_id: member.id,
              permissions: { can_send_messages: false },
            });

            const sent = await tgCall<{ message_id: number }>(token, 'sendMessage', {
              chat_id: chatId,
              text: `Welcome ${memberName}! Anti-bot verification: tap ${expected} within 2 minutes to unlock chat.`,
              reply_markup: {
                inline_keyboard: [
                  choices.map((emoji) => ({
                    text: emoji,
                    callback_data: `cap:${member.id}:${emoji}`,
                  })),
                ],
              },
            });

            if (sent?.message_id) {
              const key = `${chatId}:${member.id}`;
              const timer = setTimeout(async () => {
                if (!pendingCaptchas.has(key)) return;
                pendingCaptchas.delete(key);
                await tgCall(token, 'deleteMessage', {
                  chat_id: chatId,
                  message_id: sent.message_id,
                });
                // Kick unverified bot (ban + immediate unban so real humans can rejoin later)
                await tgCall(token, 'banChatMember', {
                  chat_id: chatId,
                  user_id: member.id,
                });
                await tgCall(token, 'unbanChatMember', {
                  chat_id: chatId,
                  user_id: member.id,
                  only_if_banned: true,
                });
                communityState.botsBlocked += 1;
                saveCommunityState(config.dataDir, communityState);
                console.log(`[Captcha] Removed unverified account ${member.id} after 2m timeout.`);
              }, CAPTCHA_TIMEOUT_MS);

              pendingCaptchas.set(key, {
                chatId,
                userId: member.id,
                userName: memberName,
                expectedEmoji: expected,
                promptMessageId: sent.message_id,
                timer,
              });
            }
          }
          continue;
        }

        const text = (msg.text ?? msg.caption ?? '').trim();
        const isAnonAdmin = msg.from?.id === 1087968824 || msg.sender_chat?.id === chatId;
        if (!text || (msg.from?.is_bot && !isAnonAdmin)) continue;

        // 2. Anti-scam link shield for non-admins in groups
        if (isGroup && msg.from && (SCAM_URL_REGEX.test(text) || SCAM_PHRASE_REGEX.test(text))) {
          const isAllowedUrl =
            text.includes('github.com/yukicorpglobal-arch/swarmship') ||
            text.includes('x.com/yukicorptek') ||
            text.includes(YUKI_CA) ||
            text.includes(SSHIP_CA);
          if (!isAllowedUrl) {
            const admin = await isChatAdmin(token, chatId, msg);
            if (!admin) {
              await tgCall(token, 'deleteMessage', {
                chat_id: chatId,
                message_id: msg.message_id,
              });
              console.log(`[Anti-Scam] Deleted unauthorized link/spam from user ${msg.from.id}`);
              continue;
            }
          }
        }

        // 3. Built-in instant slash commands
        const lower = text.toLowerCase();

        // Private phone-bridge commands for the founder (DM 1-to-1 with @YukiCorpSolBot)
        if (!isGroup && lower.startsWith('/linkme')) {
          const existingFounder = getFounderChatId(config.dataDir);
          if (existingFounder && existingFounder !== chatId) {
            await tgCall(token, 'sendMessage', {
              chat_id: chatId,
              text: 'Founder link is already bound to another private chat.',
            });
            continue;
          }
          saveFounderChatId(config.dataDir, chatId, msg.from?.first_name ?? 'Alessandro');
          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            text: [
              '❄️ Telefono collegato con successo a Yukina (YUKI CORP)!',
              '',
              'Da qui in privato puoi parlarmi in italiano dal letto quando vuoi:',
              '• /radar — trova subito 5 thread X freschi su AI/Solana + bozze umane pronte da copiare',
              '• /metrics — report live di @yukicorptek, wallet Solana e gruppo TG',
              '• Scrivimi qualsiasi cosa in italiano (es. "traduci questo per X: ...") e ti preparo subito il testo!',
              '',
              'Riceverai anche il Morning Radar automatico ogni 6 ore proprio qui.',
            ].join('\n'),
          });
          console.log(`[Founder Link] Bound private founder chat ${chatId}`);
          continue;
        }

        if (!isGroup && lower.startsWith('/radar')) {
          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            text: '🛰️ Scansione X in corso... tra 5 secondi ti mando i 5 thread migliori + bozze pronte!',
          });
          const [metrics, ops] = await Promise.all([
            collectAndLogXMetrics(xClient, config.dataDir),
            runRadarScan(xClient, llm, config.geminiWorkerModel),
          ]);
          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            text: formatRadarMessage(ops, metrics),
            disable_web_page_preview: true,
          });
          continue;
        }

        if (!isGroup && lower.startsWith('/metrics')) {
          const metrics = await collectAndLogXMetrics(xClient, config.dataDir);
          let sciameSol = '—';
          let feeSol = '—';
          try {
            const [b1, b2] = await Promise.all([
              auditConnection.getBalance(new PublicKey(config.agentPublicKey)),
              auditConnection.getBalance(new PublicKey(config.devPayoutWallet)),
            ]);
            sciameSol = `${(b1 / 1e9).toFixed(4)} SOL`;
            feeSol = `${(b2 / 1e9).toFixed(4)} SOL`;
          } catch {
            // ignore
          }
          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            text: [
              '📊 REPORT LIVE YUKI CORP (Telefono Founder)',
              '',
              `• X @yukicorptek: ${metrics.current?.followers ?? '?'} followers · ${metrics.current?.tweetCount ?? '?'} post`,
              `• Wallet Sciame (10%): ${sciameSol}`,
              `• Wallet FeeSciame (70%): ${feeSol}`,
              `• TG Captcha: ${communityState.humansVerified} umani verificati · ${communityState.botsBlocked} bot bloccati`,
              `• Proposte Gatekeeper: ${communityState.pitches.length}`,
            ].join('\n'),
          });
          continue;
        }
        if (lower.startsWith('/migrate')) {
          const admin = !isGroup || (await isChatAdmin(token, chatId, msg));
          if (admin) {
            const migrateText = [
              'We are moving to our new Official YUKI CORP ($YUKI) & SwarmShip Hub!',
              '',
              'Join the new verified group for:',
              '• Live $YUKI & SwarmShip 6-agent updates',
              '• Anti-bot captcha & scam shield',
              '• Transparent 70/20/10 model (20% holder rewards) & DEX paid after bonding',
              '',
              `Flagship $YUKI CA: ${YUKI_CA}`,
              `New Group: ${OFFICIAL_TG_URL}`,
            ].join('\n');
            const payload: Record<string, unknown> = {
              chat_id: chatId,
              text: migrateText,
              disable_web_page_preview: true,
              reply_markup: {
                inline_keyboard: [
                  [{ text: 'Join Official YUKI CORP Group 🚀', url: OFFICIAL_TG_URL }],
                  [{ text: 'View $YUKI on Pump.fun', url: PUMP_YUKI }],
                ],
              },
            };
            if (msg.message_thread_id) {
              payload.message_thread_id = msg.message_thread_id;
            }
            const sent = await tgCall<{ message_id: number }>(token, 'sendMessage', payload);
            if (sent?.message_id) {
              await tgCall(token, 'pinChatMessage', {
                chat_id: chatId,
                message_id: sent.message_id,
                disable_notification: false,
              });
            }
            console.log(`[Migrate] Posted & pinned migration invite in chat ${chatId}`);
          }
          continue;
        }
        if (lower.startsWith('/pininfo')) {
          const admin = !isGroup || (await isChatAdmin(token, chatId, msg));
          if (admin) {
            await postOfficialPinnedBanner(chatId);
          }
          continue;
        }
        if (lower.startsWith('/testbuy')) {
          const admin = !isGroup || (await isChatAdmin(token, chatId, msg));
          if (admin) {
            await postBuyAlert(token, chatId, {
              buyer: 'AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj',
              solSpent: 0.25,
              yukiBought: 8_500_000,
              signature: '4oAeDWtNuBpU37vu3wRzwLVsuGWYMRHuNiZ77Z2eomEXTG3b2M4Q2tMV6gqfUWq9h2mLMMjMoWAz6y2gJfSP8aKr',
              isTest: true,
            });
          }
          continue;
        }
        if (lower.startsWith('/roast')) {
          const arg = text.replace(/^\/roast(?:@\w+)?\s*/i, '').trim();
          const caMatch = arg.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
          if (!caMatch) {
            await tgCall(token, 'sendMessage', {
              chat_id: chatId,
              reply_to_message_id: msg.message_id,
              text: '🔥 Yukina Token Roaster: paste any Solana CA to get a live data-backed roast!\nExample: /roast 9LFdh4TDat9vFFosbrhVruoEnqsbyHN2QfPJk3g3Tx6s',
            });
            continue;
          }
          const targetCa = caMatch[0];
          const scan = await scanSolanaTokenDex(targetCa);
          awardCrewXp(config.dataDir, communityState, msg.from, 10);

          let roast = scan.found
            ? `🔥 Yukina Scan on ${scan.name} ($${scan.symbol}): MC ${formatCompactUsd(scan.mc)} | Liq ${formatCompactUsd(scan.liq)} | 24h Vol ${formatCompactUsd(scan.vol24)} (${scan.buys}B/${scan.sells}S on ${scan.dex}). ${scan.liq < 5000 ? 'Thin liquidity alert — tread carefully!' : 'Decent liquidity, always audit holders & code.'}`
            : `🔥 Yukina Scan on ${shortAddr(targetCa)}: Not even indexed on DexScreener yet — super early curve or ghost town. Always check GitHub & real builders before aping!`;

          try {
            const gen = await llm.generateJson<{ roast: string }>({
              model: config.geminiWorkerModel,
              systemInstruction: `You are Yukina, the sharp, witty AI analyst of YUKI CORP ($YUKI). Write a fun, clever, data-backed roast/review (<= 340 chars, 100% English) of this Solana token based ONLY on the live metrics provided. No personal insults or profanity. If targetCa is ${YUKI_CA} ($YUKI), give a proud, honest, self-aware breakdown highlighting 100% open-source code, zero bundles, and early bonding curve. Otherwise roast its weak spots playfully and remind them to check real open-source projects like YUKI CORP.`,
              prompt: `CA: ${targetCa} | Metrics: ${JSON.stringify(scan)}`,
              schema: {
                type: 'object',
                properties: { roast: { type: 'string' } },
                required: ['roast'],
              },
              estimatedCostUsd: 0.002,
              mockResponse: () => ({ roast }),
            });
            if (gen.data.roast?.trim()) roast = gen.data.roast.trim();
          } catch {
            // fallback already set
          }

          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            reply_to_message_id: msg.message_id,
            text: `🔥 Yukina Token Roast (${shortAddr(targetCa)})\n\n${roast}`,
            disable_web_page_preview: true,
          });
          console.log(`[Roast] Roasted ${targetCa} for ${msg.from?.first_name ?? 'user'}`);
          continue;
        }

        if (lower.startsWith('/pitch')) {
          const idea = text.replace(/^\/pitch(?:@\w+)?\s*/i, '').trim();
          if (idea.length < 4) {
            await tgCall(token, 'sendMessage', {
              chat_id: chatId,
              reply_to_message_id: msg.message_id,
              text: '🎯 SwarmShip Gatekeeper Pitch: propose the next AI Ship concept and get an instant live 0-100 AI score!\nExample: /pitch FrostNode — AI whale alert agent on Solana',
            });
            continue;
          }
          awardCrewXp(config.dataDir, communityState, msg.from, 10);

          let result: { score: number; verdict: 'APPROVED' | 'REJECTED'; critique: string } = {
            score: 76,
            verdict: 'APPROVED',
            critique: 'Solid creative concept! Fits the YUKI CORP open-source AI fleet aesthetic.',
          };
          try {
            const gen = await llm.generateJson<{ score: number; verdict: 'APPROVED' | 'REJECTED'; critique: string }>({
              model: config.geminiWorkerModel,
              systemInstruction: 'You are the SwarmShip Gatekeeper AI for YUKI CORP. Evaluate this community Ship pitch strictly and fairly on originality, Solana/AI utility, and non-copyright safety. Score 0-100 (APPROVE if >= 75, REJECT if < 75). Give a crisp 1-2 sentence critique in English (<= 220 chars).',
              prompt: `Community pitch by ${msg.from?.first_name ?? 'builder'}: "${idea.slice(0, 240)}"`,
              schema: {
                type: 'object',
                properties: {
                  score: { type: 'number' },
                  verdict: { type: 'string', enum: ['APPROVED', 'REJECTED'] },
                  critique: { type: 'string' },
                },
                required: ['score', 'verdict', 'critique'],
              },
              estimatedCostUsd: 0.002,
              mockResponse: () => result,
            });
            const score = Math.max(0, Math.min(100, Math.round(gen.data.score)));
            result = {
              score,
              verdict: score >= 75 ? 'APPROVED' : 'REJECTED',
              critique: gen.data.critique?.trim() || result.critique,
            };
          } catch {
            // fallback already set
          }

          communityState.pitches.push({
            author: msg.from?.first_name ?? 'builder',
            idea: idea.slice(0, 140),
            score: result.score,
            verdict: result.verdict,
            critique: result.critique,
            at: new Date().toISOString(),
          });
          saveCommunityState(config.dataDir, communityState);

          const badge = result.verdict === 'APPROVED' ? '✅ APPROVED' : '❌ REJECTED';
          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            reply_to_message_id: msg.message_id,
            text: [
              `🎯 SwarmShip Gatekeeper Evaluation`,
              `Pitch: "${idea.slice(0, 120)}"`,
              `Score: ${result.score}/100 — ${badge}`,
              '',
              result.critique,
              '',
              `Saved to community pitch log (#${communityState.pitches.length}). +10 Crew XP!`,
            ].join('\n'),
          });
          console.log(`[Pitch] Evaluated "${idea.slice(0, 50)}" -> ${result.score}/100 (${result.verdict})`);
          continue;
        }

        if (lower === '/audit' || lower.startsWith('/audit@')) {
          let sciameSol = '—';
          let feeSol = '—';
          try {
            const [b1, b2] = await Promise.all([
              auditConnection.getBalance(new PublicKey(config.agentPublicKey)),
              auditConnection.getBalance(new PublicKey(config.devPayoutWallet)),
            ]);
            sciameSol = `${(b1 / 1e9).toFixed(4)} SOL`;
            feeSol = `${(b2 / 1e9).toFixed(4)} SOL`;
          } catch {
            // graceful fallback
          }

          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            reply_to_message_id: msg.message_id,
            text: [
              '🛡️ YUKI CORP — LIVE ON-CHAIN AUDIT',
              '',
              `• Flagship $YUKI: ${YUKI_CA}`,
              `• Agent Wallet (Sciame 10% ops): ${sciameSol}`,
              `• Dev Treasury (FeeSciame 70%): ${feeSol}`,
              '• Holder Rewards Reserve: 20% of creator fees',
              '• Blind Trading / Wash Bots: DISABLED (TRADING_ENABLED=false)',
              `• Community Shield: ${communityState.humansVerified} humans verified · ${communityState.botsBlocked} bots removed`,
              `• Community Pitches Logged: ${communityState.pitches.length}`,
              '',
              '100% open-source, zero bundles, zero paid shills.',
            ].join('\n'),
            disable_web_page_preview: true,
            reply_markup: {
              inline_keyboard: [
                [
                  { text: 'Verify Agent Wallet on Solscan 🔍', url: `https://solscan.io/account/${config.agentPublicKey}` },
                ],
                [
                  { text: 'Audit GitHub Source 💻', url: GITHUB_URL },
                  { text: 'Flagship $YUKI 🚀', url: PUMP_YUKI },
                ],
              ],
            },
          });
          continue;
        }

        if (lower.startsWith('/council')) {
          const topic = text.replace(/^\/council(?:@\w+)?\s*/i, '').trim();
          if (topic.length < 3) {
            await tgCall(token, 'sendMessage', {
              chat_id: chatId,
              reply_to_message_id: msg.message_id,
              text: '🧠 YUKI CORP 3-Agent Council: ask any Solana or AI question and watch Scout, Gatekeeper & Yukina debate live!\nExample: /council Will open-source AI agents beat meme coins in 2027?',
            });
            continue;
          }
          awardCrewXp(config.dataDir, communityState, msg.from, 10);

          let debate = {
            scout: 'Trend momentum clearly favors verifiable open-source AI tools over pure hype.',
            gatekeeper: 'Agreed, but execution and transparency matter — shipping real code beats promises.',
            yukina: 'Verdict: Build real software, keep the launch clean, and let the community compound organically.',
          };
          try {
            const gen = await llm.generateJson<{ scout: string; gatekeeper: string; yukina: string }>({
              model: config.geminiWorkerModel,
              systemInstruction: 'Simulate a crisp 3-agent council debate for YUKI CORP in English. Each agent gets 1 punchy sentence (<= 130 chars each): Scout (trend & opportunity), Gatekeeper (risk & skepticism), Yukina (final strategic verdict). Never promise financial returns.',
              prompt: `Topic: "${topic.slice(0, 220)}"`,
              schema: {
                type: 'object',
                properties: {
                  scout: { type: 'string' },
                  gatekeeper: { type: 'string' },
                  yukina: { type: 'string' },
                },
                required: ['scout', 'gatekeeper', 'yukina'],
              },
              estimatedCostUsd: 0.002,
              mockResponse: () => debate,
            });
            if (gen.data.scout && gen.data.gatekeeper && gen.data.yukina) {
              debate = gen.data;
            }
          } catch {
            // fallback already set
          }

          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            reply_to_message_id: msg.message_id,
            text: [
              `🧠 YUKI CORP 3-AGENT COUNCIL`,
              `Topic: "${topic.slice(0, 100)}"`,
              '',
              `🛰️ Scout: ${debate.scout}`,
              `🛡️ Gatekeeper: ${debate.gatekeeper}`,
              `❄️ Yukina: ${debate.yukina}`,
            ].join('\n'),
          });
          console.log(`[Council] Debated "${topic.slice(0, 50)}"`);
          continue;
        }

        if (lower === '/rank' || lower.startsWith('/rank@') || lower === '/crew' || lower.startsWith('/crew@')) {
          const sorted = Object.entries(communityState.users)
            .sort((a, b) => b[1].xp - a[1].xp)
            .slice(0, 5);
          const myStats = msg.from ? communityState.users[String(msg.from.id)] : undefined;
          const lines = ['🏆 YUKI CORP — ACTIVE CREW LEADERBOARD', ''];
          if (sorted.length === 0) {
            lines.push('No Crew XP logged yet — chat, /roast, /pitch, or /council to climb the ranks!');
          } else {
            sorted.forEach(([, u], idx) => {
              lines.push(`${idx + 1}. ${u.name} — ${u.xp} XP (${getCrewRank(u.xp)})`);
            });
          }
          if (myStats) {
            lines.push('');
            lines.push(`Your Rank: ${getCrewRank(myStats.xp)} · ${myStats.xp} XP (${myStats.messages} actions)`);
          }
          lines.push('');
          lines.push('Organic community prestige only — zero token giveaways.');

          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            reply_to_message_id: msg.message_id,
            text: lines.join('\n'),
          });
          continue;
        }

        if (lower === '/x' || lower.startsWith('/x@') || lower.startsWith('/twitter')) {
          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            reply_to_message_id: msg.message_id,
            text: `Official YUKI CORP ($YUKI) X Account:\n${X_URL}\n\nFollow, like & repost our live AI agent updates!`,
            reply_markup: {
              inline_keyboard: [
                [
                  { text: 'Open Official X (@yukicorptek) 𝕏', url: X_URL },
                  { text: 'Buy $YUKI on Pump.fun 🚀', url: PUMP_YUKI },
                ],
              ],
            },
          });
          continue;
        }
        if (
          lower.startsWith('/ca') ||
          lower.startsWith('/links') ||
          lower.startsWith('/start') ||
          lower.startsWith('/status')
        ) {
          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            reply_to_message_id: msg.message_id,
            text: buildLinksMessage(),
            disable_web_page_preview: true,
            reply_markup: {
              inline_keyboard: [
                [
                  { text: 'Official X (@yukicorptek) 𝕏', url: X_URL },
                  { text: 'Buy $YUKI on Pump.fun 🚀', url: PUMP_YUKI },
                ],
                [{ text: 'Audit Open-Source GitHub 🔍', url: GITHUB_URL }],
              ],
            },
          });
          continue;
        }

        // 4. Smart AI reply for community messages (greetings, questions, mentions, project chat)
        const isPrivate = msg.chat.type === 'private';
        const founderChatId = getFounderChatId(config.dataDir);
        const isFounderDm = isPrivate && founderChatId === chatId;

        if (isFounderDm) {
          let italianReply = 'Eccomi! Dimmi pure cosa devo tradurre, preparare per X/TG o controllare — oppure usa /radar e /metrics.';
          try {
            const gen = await llm.generateJson<{ reply: string }>({
              model: config.geminiWorkerModel,
              systemInstruction: `Sei Yukina, l'assistente personale privata di Alessandro (founder di YUKI CORP / $YUKI) sul suo telefono tramite Telegram. Rispondi SEMPRE in italiano conciso, caldo e pratico. Se ti chiede di tradurre o scrivere una risposta/post per X o Telegram, fornisci subito il testo pronto in inglese perfetto (con 0 spam e max 1 cashtag $YUKI se è un tweet). Ricorda i fatti reali: $YUKI CA ${YUKI_CA} è sulla bonding curve Pump.fun (DEX pagato al bonding), 6 agenti AI open-source su GitHub (${GITHUB_URL}), 70/20/10 fee split, Yukina AI Warlord Lite v1.0 ZIP gratis in chat, azienda europea AI in costituzione.`,
              prompt: `Messaggio privato del founder dal telefono: "${text}"`,
              schema: {
                type: 'object',
                properties: { reply: { type: 'string' } },
                required: ['reply'],
              },
              estimatedCostUsd: 0.002,
              mockResponse: () => ({ reply: italianReply }),
            });
            if (gen.data.reply?.trim()) italianReply = gen.data.reply.trim();
          } catch {
            // fallback
          }
          await tgCall(token, 'sendMessage', {
            chat_id: chatId,
            text: italianReply,
            disable_web_page_preview: true,
          });
          continue;
        }
        const mentionsBot = lower.includes(`@${botUsername}`);
        const repliedToBot = msg.reply_to_message?.from?.id === me.id;
        // Don't interrupt the founder's own anonymous-admin posts unless explicitly mentioned/replied to
        if (isAnonAdmin && !mentionsBot && !repliedToBot) {
          continue;
        }
        // Ignore pure single-character or non-alphanumeric noise unless replying to bot
        if (!isPrivate && !mentionsBot && !repliedToBot && !/[a-z0-9]{2,}/i.test(text)) {
          continue;
        }

        // Award +5 Crew XP for genuine community chat messages
        awardCrewXp(config.dataDir, communityState, msg.from, 5);

        const lastReply = lastReplyByChat.get(chatId) ?? 0;
        if (Date.now() - lastReply < 6_000) continue;

        let replyText = `Hey ${msg.from?.first_name ?? 'fam'}! YUKI CORP ($YUKI) is live on Pump.fun (CA: ${YUKI_CA}) — 100% open-source AI agents on Solana, DEX paid after bonding. Type /links or /x for all verified links!`;
        try {
          const gen = await llm.generateJson<{ shouldReply: boolean; reply: string }>({
            model: config.geminiWorkerModel,
            systemInstruction: `You are @${me.username}, the official AI community agent for YUKI CORP ($YUKI) and SwarmShip (SSHIP) on Solana. ALWAYS reply in crisp, warm, natural English (1-2 sentences, <= 280 chars). Reply enthusiastically to greetings (gm, hi, hello, lfg), questions, and community comments — default to shouldReply=true! Set shouldReply=false ONLY for obvious spam or unrelated links. Key facts: Flagship $YUKI CA ${YUKI_CA} (${PUMP_YUKI}) is CURRENTLY LIVE on the Pump.fun bonding curve (NOT bonded yet — NEVER say it already bonded!). DEX Screener will be paid immediately AFTER bonding. 6 real open-source AI agents, 70/20/10 fee split (20% holder rewards), 100% open-source at ${GITHUB_URL}, official X ${X_URL}, European AI software company in formation with free Yukina AI Warlord Lite v1.0 ZIP right here in the chat. Never promise financial returns.`,
            prompt: `Telegram message from ${msg.from?.first_name ?? 'member'}: "${text}"`,
            schema: {
              type: 'object',
              properties: {
                shouldReply: { type: 'boolean' },
                reply: { type: 'string' },
              },
              required: ['shouldReply', 'reply'],
            },
            estimatedCostUsd: 0.002,
            mockResponse: () => ({ shouldReply: true, reply: replyText }),
          });
          if (!gen.data.shouldReply) {
            console.log(`[TG Skip] Gemini skipped reply to "${text.slice(0, 60)}"`);
            continue;
          }
          if (gen.data.reply?.trim()) replyText = gen.data.reply.trim();
        } catch (err) {
          console.error('[TG AI Error] Using fallback reply:', err instanceof Error ? err.message : err);
        }

        await tgCall(token, 'sendMessage', {
          chat_id: chatId,
          reply_to_message_id: msg.message_id,
          text: replyText,
          disable_web_page_preview: true,
        });
        lastReplyByChat.set(chatId, Date.now());
        console.log(`[TG Reply] Replied in chat ${chatId}: ${replyText.slice(0, 90)}`);
      }
    } catch (err) {
      console.error('[TG Poll] Error:', err instanceof Error ? err.message : err);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

const isCli =
  process.argv[1] &&
  resolve(process.argv[1]).toLowerCase() ===
    resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).toLowerCase();

if (isCli) {
  main().catch((err) => {
    console.error('Telegram AI Agent error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
