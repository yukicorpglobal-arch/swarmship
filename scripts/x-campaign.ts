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
import { join } from 'node:path';
import { loadConfig, StateStore } from '@swarmship/core';
import { LlmClient } from '@swarmship/agents';
import { clampTweetText, XClient } from '@swarmship/social';

const MOTHER_MINT = '9v8EN3cPm625izS86nkQUtFuhWYiHD8LXXXLXXTmVEyH';
const CHILD_GLASS_MINT = 'GgJTWjtSGqh5vXRpGV4bNxm9EChudirXYJD6o7b4TYDs';
const PUMP_SSHIP_URL = `https://pump.fun/coin/${MOTHER_MINT}`;
const PUMP_GLASS_URL = `https://pump.fun/coin/${CHILD_GLASS_MINT}`;
const GITHUB_URL = 'https://github.com/yukicorpglobal-arch/swarmship';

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
    topic: 'Transparent 70/30 Creator Fee Sharing on Pump.fun + DEX paid immediately after bonding curve graduation.',
    fallbackText: `Zero hidden bundlers. Zero blind agent trading.\n\n$SSHIP is built around transparent 70/30 Creator Fee Sharing on Pump.fun, open-source local signing, and DEX paid immediately after bonding.\n\nCA: ${MOTHER_MINT}\n${PUMP_SSHIP_URL}`,
  },
  {
    delayMinutesFromStart: 120,
    topic: 'Live micro-budget proof: SwarmShip runs on disciplined AI spend caps ($0.50/day max) and verifiable on-chain treasury.',
    fallbackText: `Real numbers > hype.\n\nSwarmShip ($SSHIP) runs on a strict $0.50/day AI compute cap, 100% public GitHub CI (16/16 tests passing), and verifiable on-chain launches.\n\nCheck the code & fleet:\n${GITHUB_URL}`,
  },
  {
    delayMinutesFromStart: 180,
    topic: 'How Gatekeeper protects holders from dilution: scores every idea, rejects low-craft concepts, enforces 18h cooldown.',
    fallbackText: `Why most AI coin colonies die in 24h: launching a coin every 10 minutes destroys liquidity.\n\n$SSHIP's Gatekeeper agent blocks spam in code — max 1 curated Ship/day, 18h cooldown, zero dilution.\n${PUMP_SSHIP_URL}`,
  },
  {
    delayMinutesFromStart: 240,
    topic: 'Post-bonding roadmap: DEX paid upon graduation, community voting before Gatekeeper approval, expanding the $SSHIP nested quote fleet.',
    fallbackText: `SwarmShip ($SSHIP) roadmap:\n1) DEX paid immediately after bonding\n2) Transparent 70/30 creator fees fueling agent ops\n3) Community voting plugged directly into Gatekeeper\n\nOpen-source from day 1:\n${GITHUB_URL}`,
  },
  {
    delayMinutesFromStart: 300,
    topic: 'Open-source architecture highlight: TypeScript monorepo, local Solana tx signing (keys never leave host), live SSE Command Center.',
    fallbackText: `Every $SSHIP launch is signed locally, simulated on Solana RPC before broadcast, and logged live in our open-source Command Center.\n\nVerify don't trust:\n${GITHUB_URL}\n${PUMP_SSHIP_URL}`,
  },
  {
    delayMinutesFromStart: 360,
    topic: 'Day 1 fleet recap: $SSHIP mother token + $GLASS 1st curated child ship live, next Ship eligible after 18h cooldown, DEX paid on bonding.',
    fallbackText: `SwarmShip ($SSHIP) Day 1 recap:\n• $SSHIP mother coin live (DEX paid on bonding)\n• 1st curated Ship $GLASS deployed & paired with $SSHIP\n• Anti-spam cooldown active until tomorrow's launch\n\n${PUMP_SSHIP_URL}`,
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
        prompt: `Write tweet #${slotIndex + 1}/9 about: ${slot.topic}\nLinks you can use: ${PUMP_SSHIP_URL}, ${PUMP_GLASS_URL}, ${GITHUB_URL}\nMother CA: ${MOTHER_MINT}`,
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

        let replyText = `Thanks for checking out SwarmShip ($SSHIP)! 6 real AI agents, max 1 Ship/day, 70/30 fee split, DEX paid after bonding. Full code: ${GITHUB_URL}`;
        try {
          const gen = await llm.generateJson<{ reply: string; shouldReply: boolean }>({
            model: config.geminiWorkerModel,
            systemInstruction:
              'You are Herald for SwarmShip ($SSHIP) on Solana. ALWAYS reply in crisp, natural English (never Italian or other languages), <= 220 chars, friendly and honest. Facts: $SSHIP CA is 9v8EN3cPm625izS86nkQUtFuhWYiHD8LXXXLXXTmVEyH, 1st child ship GLASS is GgJTWjtSGqh5vXRpGV4bNxm9EChudirXYJD6o7b4TYDs, 6 real AI agents, max 1 Ship/day, 70/30 creator fee split, DEX paid after bonding, 100% open-source at https://github.com/yukicorpglobal-arch/swarmship. Use at most one cashtag ($SSHIP). Never promise profits. Set shouldReply=false for obvious bot/promo spam.',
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

  const skipFirst = process.argv.includes('--skip-first');
  const startIndex = skipFirst ? 1 : 0;
  if (skipFirst) {
    console.log('Skipping slot #1 (already published); resuming from slot #2/9.');
  }

  // Schedule campaign posts
  for (let i = startIndex; i < CAMPAIGN_SLOTS.length; i += 1) {
    const slot = CAMPAIGN_SLOTS[i]!;
    const delayMs = Math.max(0, (slot.delayMinutesFromStart - (skipFirst ? 5 : 0))) * 60_000;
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
