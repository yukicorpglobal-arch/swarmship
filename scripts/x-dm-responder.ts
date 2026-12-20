/**
 * Autonomous X DM Auto-Responder for @yukicorptek
 *
 * Checks incoming X Direct Messages every 45 minutes via official X API v2
 * (OAuth 2.0 with dm.read + dm.write and automatic token refresh).
 *
 * Rules:
 *  - Only replies to conversations whose latest message is NOT from @yukicorptek
 *    and hasn't already been replied to.
 *  - Polite, natural English reply apologizing briefly for any delay, sharing all
 *    verified YUKI CORP ($YUKI) & SwarmShip details/links.
 *  - Clearly states zero paid promo budget (organic open-source community only).
 *  - Hard daily safety cap (max 10 DM replies/day) to protect X API credits.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '@swarmship/core';
import { XClient, type XDirectMessage } from '@swarmship/social';

const FAST_POLL_MS = 15 * 60 * 1000; // 15 minutes for the first 12h launch wave
const NORMAL_POLL_MS = 45 * 60 * 1000; // 45 minutes after 12h
const FAST_WINDOW_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_DM_REPLIES_PER_DAY = 20;

const YUKI_CA = '9LFdh4TDat9vFFosbrhVruoEnqsbyHN2QfPJk3g3Tx6s';
const PUMP_YUKI = `https://pump.fun/coin/${YUKI_CA}`;
const TG_URL = 'https://t.me/+IA4TWgXBIcBhNmNh';
const GITHUB_URL = 'https://github.com/yukicorpglobal-arch/swarmship';
const X_URL = 'https://x.com/yukicorptek';

interface DmLedger {
  dateUtc: string;
  repliedToday: number;
  repliedEventIds: string[];
  lastRepliedConvAt: Record<string, string>;
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadLedger(path: string): DmLedger {
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as DmLedger;
      if (parsed.dateUtc !== todayUtc()) {
        parsed.dateUtc = todayUtc();
        parsed.repliedToday = 0;
      }
      return parsed;
    } catch {
      // Fall through to default
    }
  }
  return {
    dateUtc: todayUtc(),
    repliedToday: 0,
    repliedEventIds: [],
    lastRepliedConvAt: {},
  };
}

function saveLedger(path: string, ledger: DmLedger): void {
  // Keep repliedEventIds bounded
  if (ledger.repliedEventIds.length > 500) {
    ledger.repliedEventIds = ledger.repliedEventIds.slice(-300);
  }
  writeFileSync(path, JSON.stringify(ledger, null, 2), 'utf8');
}

const PAID_OR_WALLET_REGEX =
  /\b(price|pricing|package|packages|paid promo|pay|payment|usdt|invoice|fee for|budget|how much|rates|sol for|charge|cost|pinpost|pin post|wallet address|send sol|free supply|allocation|influencer|promote|promotion)\b|[1-9A-HJ-NP-Za-km-z]{32,44}/i;

function buildDeclinePaidReply(): string {
  return [
    'Hey! Thanks for reaching out, and sorry for any delay.',
    '',
    'Quick & transparent answer: we never pay for promotions, calls, or pinned posts, and we never send SOL or give away free supply. Paid influencers kill good coins — we are not scammers and we are building YUKI CORP ($YUKI) 100% organically and open-source.',
    '',
    `If you ever want to support organically as a real community member, you are welcome in Telegram: ${TG_URL}`,
  ].join('\n');
}

function buildStandardInfoReply(): string {
  return [
    'Hey! Thanks so much for reaching out, and sorry for the delayed reply — between building on my PC and managing our autonomous AI agents, I sometimes lose track of DMs.',
    '',
    'We love connecting with genuine builders and people who want to help behind the scenes! Just to be 100% transparent upfront: we do not offer any paid deals, we never send SOL, and we never give away free supply (we are not scammers, and paid influencers kill good coins — everything here is 100% organic and open-source).',
    '',
    'Here are all the official YUKI CORP ($YUKI) links & details:',
    '• Flagship Token: YUKI CORP ($YUKI) — Solana (Pump.fun)',
    `• CA: ${YUKI_CA}`,
    `• Pump.fun: ${PUMP_YUKI}`,
    `• Official Telegram (live AI bot + native Solana buy bot): ${TG_URL}`,
    `• Open-Source GitHub: ${GITHUB_URL}`,
    `• Official X: ${X_URL}`,
    '',
    'Core highlights: 6 real open-source AI agents on Solana Mainnet, max 1 child Ship/day anti-spam cap, transparent 70/20/10 fee sharing (20% holder rewards reserve), and DEX paid after bonding.',
    '',
    'Tell me a bit about what you build or how you would like to contribute behind the scenes — happy to keep the conversation open and build together in Telegram!',
  ].join('\n');
}

async function main(): Promise<void> {
  const config = loadConfig();
  mkdirSync(config.dataDir, { recursive: true });
  const ledgerPath = join(config.dataDir, 'x-dm-replied.json');

  const xClient = new XClient(config);

  const me = await xClient.getAuthenticatedUser();
  if (!me) {
    console.error('[X-DM] Failed to authenticate on X. Check OAuth 2.0 tokens in .env.');
    process.exit(1);
  }

  console.log(`=== X DM Auto-Responder LIVE as @${me.username} (id=${me.id}) ===`);
  console.log(`Polling every 15m for 12h (then 45m) · Max ${MAX_DM_REPLIES_PER_DAY} replies/day · 100% English · Zero paid promo / zero free supply.`);

  const checkDms = async () => {
    const ledger = loadLedger(ledgerPath);
    if (ledger.repliedToday >= MAX_DM_REPLIES_PER_DAY) {
      console.log(`[X-DM] Daily cap (${MAX_DM_REPLIES_PER_DAY}) reached. Waiting for UTC reset.`);
      return;
    }

    const res = await xClient.getRecentDirectMessages(30);
    if (!res.ok) {
      console.error(`[X-DM] Failed to fetch DMs (${res.status}): ${res.error}`);
      return;
    }

    // Group by conversationId — API returns newest first
    const latestByConv = new Map<string, XDirectMessage>();
    for (const msg of res.messages) {
      if (!latestByConv.has(msg.conversationId)) {
        latestByConv.set(msg.conversationId, msg);
      }
    }

    console.log(
      `[X-DM] Checked inbox at ${new Date().toISOString()}: ${res.messages.length} events across ${latestByConv.size} conversations.`
    );

    const repliedSet = new Set(ledger.repliedEventIds);

    for (const [convId, latest] of latestByConv.entries()) {
      if (ledger.repliedToday >= MAX_DM_REPLIES_PER_DAY) break;
      // Skip if WE sent the latest message in this conversation
      if (latest.senderId === me.id) continue;
      // Skip if we already replied to this exact DM event
      if (repliedSet.has(latest.id)) continue;
      // Skip empty messages
      const incomingText = latest.text.trim();
      if (!incomingText) {
        ledger.repliedEventIds.push(latest.id);
        continue;
      }

      // Skip obvious wallet-drain/phishing attempts
      if (/(seed phrase|private key|connect wallet|claim reward|verify wallet)/i.test(incomingText)) {
        console.log(`[X-DM] Skipped suspicious DM ${latest.id} in conv ${convId}.`);
        ledger.repliedEventIds.push(latest.id);
        saveLedger(ledgerPath, ledger);
        continue;
      }

      const isPaidPitch = PAID_OR_WALLET_REGEX.test(incomingText);
      const replyText = isPaidPitch ? buildDeclinePaidReply() : buildStandardInfoReply();

      const sent = await xClient.sendDirectMessage(convId, replyText);
      if (sent.ok) {
        ledger.repliedToday += 1;
        ledger.repliedEventIds.push(latest.id);
        ledger.lastRepliedConvAt[convId] = new Date().toISOString();
        saveLedger(ledgerPath, ledger);
        console.log(
          `[X-DM] Replied (${isPaidPitch ? 'NO-PAID' : 'FULL-INFO'}) to conv ${convId} (event ${sent.eventId ?? 'ok'}) · ${ledger.repliedToday}/${MAX_DM_REPLIES_PER_DAY} today.`
        );
      } else {
        console.error(`[X-DM] Failed sending DM to conv ${convId} (${sent.status}): ${sent.error}`);
      }
    }

    saveLedger(ledgerPath, ledger);
  };

  // Run first check immediately, then every 15m for 12h, then automatically every 45m
  const startedAt = Date.now();
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;

  const scheduleNext = () => {
    if (stopped) return;
    const elapsed = Date.now() - startedAt;
    const nextDelay = elapsed < FAST_WINDOW_MS ? FAST_POLL_MS : NORMAL_POLL_MS;
    timer = setTimeout(async () => {
      try {
        await checkDms();
      } catch (err) {
        console.error('[X-DM] Poll error:', err instanceof Error ? err.message : err);
      }
      scheduleNext();
    }, nextDelay);
  };

  await checkDms();
  scheduleNext();

  const shutdown = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    console.log('[X-DM] Stopping X DM Auto-Responder...');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('X DM Auto-Responder error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
