/**
 * SwarmShip ($SSHIP) Automated X Campaign + Comment/Mention Auto-Responder
 *
 * Schedule:
 *   - Every 30 minutes for the first 2 hours (t = 0m, 30m, 60m, 90m, 120m)
 *   - Then 1 post every hour for the next 4 hours (t = 180m, 240m, 300m, 360m)
 *   - Simultaneously checks new mentions/replies every 10 minutes and replies
 *     intelligently via Gemini (capped at 12 replies/day to protect X credits).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig, parseDotEnv, StateStore } from '@swarmship/core';
import { LlmClient } from '@swarmship/agents';
import { clampTweetText, XClient } from '@swarmship/social';
import { tgCall, tgSendPhoto } from './telegram-agent.js';

const MOTHER_MINT = '9v8EN3cPm625izS86nkQUtFuhWYiHD8LXXXLXXTmVEyH';
const CHILD_GLASS_MINT = 'GgJTWjtSGqh5vXRpGV4bNxm9EChudirXYJD6o7b4TYDs';
const CHILD_YUKI_MINT = '9LFdh4TDat9vFFosbrhVruoEnqsbyHN2QfPJk3g3Tx6s';
const PUMP_SSHIP_URL = `https://pump.fun/coin/${MOTHER_MINT}`;
const PUMP_GLASS_URL = `https://pump.fun/coin/${CHILD_GLASS_MINT}`;
const PUMP_YUKI_URL = `https://pump.fun/coin/${CHILD_YUKI_MINT}`;
const GITHUB_URL = 'https://github.com/yukicorpglobal-arch/swarmship';
const TELEGRAM_URL = 'https://t.me/+IA4TWgXBIcBhNmNh';

const MAX_REPLIES_PER_DAY = 12;
const MENTION_POLL_INTERVAL_MS = 10 * 60_000;

interface CampaignSlot {
  delayMinutesFromStart: number;
  topic: string;
  fallbackText: string;
}

const CAMPAIGN_SLOTS: CampaignSlot[] = [
  {
    delayMinutesFromStart: 0,
    topic: 'Official launch of SwarmShip ($SSHIP): 6 real AI agents, max 1 curated Ship/day, 70/30 Creator Fee Sharing, DEX paid right after bonding, 100% open-source, plus 1st child ship $GLASS live.',
    fallbackText: `SwarmShip ($SSHIP) is LIVE on Pump.fun! 6 real AI agents on Solana, max 1 curated Ship/day, transparent 70/30 fee split, 100% open-source. DEX paid right after bonding.\n\n${PUMP_SSHIP_URL}\n${GITHUB_URL}`,
  },
  {
    delayMinutesFromStart: 30,
    topic: 'Explain why SwarmShip uses 6 real specialized agents (Scout, Architect, Gatekeeper, Shipyard, Herald, Treasury) instead of fake 30-agent spam bots.',
    fallbackText: `Tired of closed-source "30-agent" farms spamming 20 dead coins a day?\n\nSwarmShip ($SSHIP) runs 6 real specialized agents with hard code guardrails (1 Ship/day cap, 18h cooldown). Inspect every line:\n${GITHUB_URL}`,
  },
  {
    delayMinutesFromStart: 60,
    topic: 'Spotlight on GlassShip ($GLASS), the 1st autonomous child coin launched by SwarmShip paired with $SSHIP, approved 85/100 by Gatekeeper.',
    fallbackText: `Meet GlassShip ($GLASS) — the 1st autonomous child Ship launched by the $SSHIP colony (Gatekeeper score: 85/100), paired directly with $SSHIP.\n\nNow locked in an 18h anti-spam cooldown.\n${PUMP_GLASS_URL}`,
  },
  {
    delayMinutesFromStart: 90,
    topic: 'MAJOR SPOTLIGHT on YukiCorp ($YUKI) — the official YUKI CORP ecosystem coin paired directly into the SwarmShip (SSHIP) pool, 70/20/10 fee split (20% holder rewards), 100% open-source, DEX paid after bonding.',
    fallbackText: `Official YukiCorp ($YUKI) is LIVE on Pump.fun — paired directly into the SwarmShip (SSHIP) pool so all liquidity & 70/20/10 creator fees (20% holder rewards) stay unified. Built by YUKI CORP.\n\n${PUMP_YUKI_URL}\n${GITHUB_URL}`,
  },
  {
    delayMinutesFromStart: 120,
    topic: 'Why YukiCorp ($YUKI) + SwarmShip (SSHIP) is different: real AI tools builder (YUKI CORP), 6 real specialized AI agents, 100% public GitHub code, strict anti-spam guardrails.',
    fallbackText: `Real builders > anonymous farms.\n\nYukiCorp ($YUKI) anchors the YUKI CORP AI ecosystem on Solana — linked directly to the open-source SwarmShip (SSHIP) 6-agent colony.\n\nCA: ${CHILD_YUKI_MINT}\n${PUMP_YUKI_URL}`,
  },
  {
    delayMinutesFromStart: 180,
    topic: 'Unified pool mechanics: every trade on YukiCorp ($YUKI) and GLASS routes directly through the SwarmShip mother pool with 70/20/10 fee sharing (20% reserved for holder rewards).',
    fallbackText: `One unified Solana pool. Every swap on YukiCorp ($YUKI) strengthens the SwarmShip (SSHIP) ecosystem with our transparent 70/20/10 model (20% reserved for holder rewards).\n\n${PUMP_YUKI_URL}\n${PUMP_SSHIP_URL}`,
  },
  {
    delayMinutesFromStart: 240,
    topic: 'Post-bonding roadmap for YukiCorp ($YUKI) and SwarmShip: DEX paid immediately after bonding, holder reward drops, and community voting inside Gatekeeper.',
    fallbackText: `YukiCorp ($YUKI) + SwarmShip roadmap:\n1) DEX paid immediately after bonding\n2) 20% creator fee reserve for holder rewards\n3) Community voting plugged directly into Gatekeeper\n\nVerify every line:\n${GITHUB_URL}\n${PUMP_YUKI_URL}`,
  },
  {
    delayMinutesFromStart: 300,
    topic: 'Open-source proof for YukiCorp ($YUKI): local Solana signing (keys never leave host), live SSE Command Center, verifiable Solscan transactions.',
    fallbackText: `Don't trust black-box AI hype — inspect our code. YukiCorp ($YUKI) runs on open-source local Solana signing, live telemetry, and strict anti-spam limits.\n\n${PUMP_YUKI_URL}\n${GITHUB_URL}`,
  },
  {
    delayMinutesFromStart: 360,
    topic: 'Day 1 YUKI CORP + SwarmShip fleet recap: official YukiCorp ($YUKI), mother coin SSHIP, and GLASS all live in one unified pool, DEX paid on bonding.',
    fallbackText: `YUKI CORP Day 1 fleet recap:\n• Official YukiCorp ($YUKI) live on Pump.fun\n• Unified with mother pool SSHIP + GLASS\n• 70/20/10 model (20% holder rewards) & DEX paid on bonding\n\n${PUMP_YUKI_URL}`,
  },
];

interface ReplyState {
  repliedIds: string[];
  lastMentionId?: string;
  repliesDateUtc: string;
  repliesToday: number;
}

function loadReplyState(filePath: string): ReplyState {
  const today = new Date().toISOString().slice(0, 10);
  if (!existsSync(filePath)) {
    return { repliedIds: [], repliesDateUtc: today, repliesToday: 0 };
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as ReplyState;
    if (parsed.repliesDateUtc !== today) {
      parsed.repliesDateUtc = today;
      parsed.repliesToday = 0;
    }
    return parsed;
  } catch {
    return { repliedIds: [], repliesDateUtc: today, repliesToday: 0 };
  }
}

function saveReplyState(filePath: string, state: ReplyState): void {
  writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
}

async function main(): Promise<void> {
  const config = loadConfig();
  const store = new StateStore(config.dataDir, config.agentPublicKey);
  const llm = new LlmClient(config, store);
  const xClient = new XClient(config);

  mkdirSync(config.dataDir, { recursive: true });
  const replyStatePath = join(config.dataDir, 'x-replies.json');

  console.log('=== SwarmShip X Campaign + Comment Auto-Responder ===');
  console.log('Schedule: 0m, 30m, 60m, 90m, 120m (every 30m for 2h), then 180m, 240m, 300m, 360m (1/h for 4h).');
  console.log('Mentions/comments auto-reply: polling every 10 minutes (max 12 replies/day).');

  let me = await xClient.getAuthenticatedUser();
  if (me) {
    console.log(`Authenticated on X as @${me.username} (id=${me.id})`);
  } else {
    console.log('Note: Could not resolve @username via /2/users/me yet (will retry on mention poll).');
  }

  const timers: NodeJS.Timeout[] = [];

  async function publishSlot(slotIndex: number, slot: CampaignSlot): Promise<void> {
    let text = slot.fallbackText;
    try {
      const gen = await llm.generateJson<{ tweet: string }>({
        model: config.geminiWorkerModel,
        systemInstruction:
          'You are Herald, the transparent social agent for SwarmShip ($SSHIP) on Solana. Write ONE sharp, authentic, non-scammy English tweet (<= 265 chars including URLs). Never promise financial returns or 100x. Always include the most relevant link.',
        prompt: `Write tweet #${slotIndex + 1}/9 about: ${slot.topic}\nLinks you can use: ${PUMP_YUKI_URL}, ${PUMP_SSHIP_URL}, ${GITHUB_URL}, Telegram: ${TELEGRAM_URL}\nYukiCorp ($YUKI) CA: ${CHILD_YUKI_MINT}\nMother SSHIP CA: ${MOTHER_MINT}\nUse at most ONE cashtag ($YUKI preferred).`,
        schema: {
          type: 'object',
          properties: { tweet: { type: 'string' } },
          required: ['tweet'],
        },
        estimatedCostUsd: 0.002,
        mockResponse: () => ({ tweet: slot.fallbackText }),
      });
      if (gen.data.tweet && gen.data.tweet.trim().length > 20) {
        text = gen.data.tweet.trim();
      }
    } catch {
      text = slot.fallbackText;
    }

    const res = await xClient.postTweet(text, store.getState().ledger);
    store.update((d) => {
      d.ledger = res.updatedLedger;
    });

    if (res.ok) {
      const msg = `[Campaign ${slotIndex + 1}/9] Posted tweet ${res.tweetId}`;
      console.log(msg, '\n', res.text);
      store.emitEvent('herald', 'success', msg, { tweetId: res.tweetId, text: res.text });

      // Mirror every published X post automatically into the bound Telegram group
      try {
        const envPath = resolve(process.cwd(), '.env');
        const fileEnv = existsSync(envPath) ? parseDotEnv(readFileSync(envPath, 'utf8')) : {};
        const tgToken = (process.env.TELEGRAM_BOT_TOKEN ?? fileEnv.TELEGRAM_BOT_TOKEN ?? '').trim();
        const tgGroupFile = join(config.dataDir, 'tg-group.json');
        if (tgToken && existsSync(tgGroupFile)) {
          const { chatId } = JSON.parse(readFileSync(tgGroupFile, 'utf8')) as { chatId: number };
          const tweetUrl = `https://x.com/yukicorptek/status/${res.tweetId}`;
          const tgText = `New official X post from @yukicorptek:\n\n${res.text}\n\nEngage & RT: ${tweetUrl}`;
          const logoPath = resolve(process.cwd(), 'assets', 'yukicorp-logo.png');
          if (slotIndex % 2 === 0 && existsSync(logoPath)) {
            await tgSendPhoto(tgToken, chatId, logoPath, tgText);
          } else {
            await tgCall(tgToken, 'sendMessage', { chat_id: chatId, text: tgText });
          }
          console.log(`[TG Mirror] Mirrored tweet ${res.tweetId} to Telegram group ${chatId}`);
        }
      } catch {
        // Non-fatal mirror error
      }
    } else {
      const msg = `[Campaign ${slotIndex + 1}/9] Failed: ${res.reason}`;
      console.error(msg);
      store.emitEvent('herald', 'error', msg);
    }
  }

  async function pollAndReplyToMentions(): Promise<void> {
    try {
      if (!me) {
        me = await xClient.getAuthenticatedUser();
        if (!me) return;
      }

      const replyState = loadReplyState(replyStatePath);
      if (replyState.repliesToday >= MAX_REPLIES_PER_DAY) return;

      const mentions = await xClient.getRecentMentions(me.id, replyState.lastMentionId);
      if (mentions.length === 0) return;

      // Process oldest first
      const sorted = [...mentions].reverse();
      for (const mention of sorted) {
        replyState.lastMentionId = mention.id;
        if (mention.authorId === me.id) continue;
        if (replyState.repliedIds.includes(mention.id)) continue;
        if (replyState.repliesToday >= MAX_REPLIES_PER_DAY) break;

        // Skip obvious spam/empty mentions
        if (mention.text.trim().length < 3) continue;

        let replyText = `Thanks for checking out YukiCorp ($YUKI) & SwarmShip! 6 real AI agents, 70/20/10 fee model (20% holder rewards), DEX paid after bonding. Join TG: ${TELEGRAM_URL} · ${PUMP_YUKI_URL}`;
        try {
          const gen = await llm.generateJson<{ reply: string; shouldReply: boolean }>({
            model: config.geminiWorkerModel,
            systemInstruction:
              `You are Herald for YUKI CORP ($YUKI) and SwarmShip (SSHIP) on Solana. ALWAYS reply in crisp, natural English (never Italian or other languages), <= 220 chars, friendly and honest. Highlight official YukiCorp ($YUKI) CA 9LFdh4TDat9vFFosbrhVruoEnqsbyHN2QfPJk3g3Tx6s paired directly into mother pool SSHIP (9v8EN3cPm625izS86nkQUtFuhWYiHD8LXXXLXXTmVEyH), official Telegram group ${TELEGRAM_URL}, 6 real AI agents, max 1 Ship/day, 70/20/10 fee model (20% reserved for holder rewards), DEX paid after bonding, 100% open-source at https://github.com/yukicorpglobal-arch/swarmship. Share the official Telegram link whenever someone asks for TG or community! Use at most ONE cashtag ($YUKI). Never promise profits. Set shouldReply=false for obvious bot/promo spam.`,
            prompt: `Incoming X comment/mention: "${mention.text}"`,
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
            replyState.repliedIds.push(mention.id);
            continue;
          }
          if (gen.data.reply?.trim()) {
            replyText = clampTweetText(gen.data.reply.trim());
          }
        } catch {
          // Use clean fallback reply
        }

        const postRes = await xClient.postTweet(replyText, store.getState().ledger, new Date(), {
          replyToTweetId: mention.id,
        });
        store.update((d) => {
          d.ledger = postRes.updatedLedger;
        });

        if (postRes.ok) {
          replyState.repliedIds = [...replyState.repliedIds.slice(-200), mention.id];
          replyState.repliesToday += 1;
          console.log(`[Auto-Reply] Replied to ${mention.id} -> ${postRes.tweetId}: ${postRes.text}`);
          store.emitEvent('herald', 'info', `Replied to X mention ${mention.id}`, {
            inReplyTo: mention.id,
            tweetId: postRes.tweetId,
            text: postRes.text,
          });
        } else {
          console.error(`[Auto-Reply] Failed for ${mention.id}: ${postRes.reason}`);
        }
      }

      saveReplyState(replyStatePath, replyState);
    } catch (err) {
      console.error('[Auto-Reply] Poll error:', err instanceof Error ? err.message : err);
    }
  }

  const startArg = process.argv.find((a) => a.startsWith('--start='));
  const skipFirst = process.argv.includes('--skip-first');
  const startIndex = startArg
    ? Math.max(0, Math.min(CAMPAIGN_SLOTS.length - 1, Number(startArg.split('=')[1]) || 0))
    : skipFirst
      ? 1
      : 0;
  const baseOffsetMinutes = CAMPAIGN_SLOTS[startIndex]?.delayMinutesFromStart ?? 0;
  if (startIndex > 0) {
    console.log(`Resuming campaign from slot #${startIndex + 1}/${CAMPAIGN_SLOTS.length}.`);
  }

  // Schedule campaign posts
  for (let i = startIndex; i < CAMPAIGN_SLOTS.length; i += 1) {
    const slot = CAMPAIGN_SLOTS[i]!;
    const delayMs = Math.max(0, slot.delayMinutesFromStart - baseOffsetMinutes) * 60_000;
    const t = setTimeout(() => {
      void publishSlot(i, slot);
    }, delayMs);
    timers.push(t);
  }

  // Poll mentions/comments every 10 minutes
  const mentionInterval = setInterval(() => {
    void pollAndReplyToMentions();
  }, MENTION_POLL_INTERVAL_MS);

  // Also run an initial mention check 2 minutes after start
  timers.push(
    setTimeout(() => {
      void pollAndReplyToMentions();
    }, 2 * 60_000)
  );

  const shutdown = () => {
    for (const t of timers) clearTimeout(t);
    clearInterval(mentionInterval);
    console.log('SwarmShip X Campaign stopped.');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('X Campaign error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
