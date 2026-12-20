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
import { LlmClient } from '@swarmship/agents';

const YUKI_CA = '9LFdh4TDat9vFFosbrhVruoEnqsbyHN2QfPJk3g3Tx6s';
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
          const delta = postAmt - (preMap.get(owner) ?? 0);
          if (delta > bestYukiGain) {
            bestYukiGain = delta;
            bestBuyer = owner;
          }
        }
        if (!bestBuyer || bestYukiGain <= 0) continue;

        // Calculate net SOL spent by bestBuyer
        const keys = tx.transaction.message.accountKeys;
        const buyerIdx = keys.findIndex((k) => k.pubkey.toBase58() === bestBuyer);
        if (buyerIdx < 0) continue;
        const preLamports = tx.meta.preBalances[buyerIdx] ?? 0;
        const postLamports = tx.meta.postBalances[buyerIdx] ?? 0;
        const solSpent = (preLamports - postLamports) / 1e9;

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
  const llm = new LlmClient(config, store);

  const me = await tgCall<TgUser>(token, 'getMe');
  if (!me) {
    throw new Error('Failed to authenticate Telegram bot token via getMe.');
  }
  const botUsername = (me.username ?? 'YukiCorpSolBot').toLowerCase();
  console.log(`=== Telegram AI Agent LIVE as @${me.username} (id=${me.id}) ===`);
  console.log('Features: Human Captcha (2m), Anti-Scam Shield, Auto X-to-TG Mirroring, Native $YUKI Buy Bot, Gemini English AI.');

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
          });
          continue;
        }

        // 4. Smart AI reply when mentioned, replied to, in private chat, or asked a project question
        const isPrivate = msg.chat.type === 'private';
        const mentionsBot = lower.includes(`@${botUsername}`);
        const repliedToBot = msg.reply_to_message?.from?.id === me.id;
        const looksLikeQuestion =
          text.includes('?') ||
          /\b(ca|contract|yuki|sship|dex|bond|github|fee|agent|roadmap|how|what|when|legit)\b/i.test(
            text
          );

        if (!isPrivate && !mentionsBot && !repliedToBot && !looksLikeQuestion) {
          continue;
        }

        const lastReply = lastReplyByChat.get(chatId) ?? 0;
        if (Date.now() - lastReply < 10_000) continue;

        let replyText = `YukiCorp ($YUKI) CA: ${YUKI_CA} — paired with SwarmShip (SSHIP), 6 real open-source AI agents, 70/20/10 fee split (20% holder rewards), DEX paid after bonding. GitHub: ${GITHUB_URL}`;
        try {
          const gen = await llm.generateJson<{ shouldReply: boolean; reply: string }>({
            model: config.geminiWorkerModel,
            systemInstruction: `You are @${me.username}, the official AI community agent for YUKI CORP ($YUKI) and SwarmShip (SSHIP) on Solana. ALWAYS reply in crisp, friendly, honest English (<= 350 chars). Key facts: Flagship $YUKI CA ${YUKI_CA} (${PUMP_YUKI}), Mother pool SSHIP CA ${SSHIP_CA}, 1st child ship GLASS CA ${GLASS_CA}, 6 real AI agents, max 1 curated Ship/day, 70/20/10 fee model (20% holder rewards), DEX paid right after bonding, 100% open-source at ${GITHUB_URL}, official X ${X_URL}. Never promise financial returns. Set shouldReply=false for casual off-topic chatter or spam.`,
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
          if (!gen.data.shouldReply) continue;
          if (gen.data.reply?.trim()) replyText = gen.data.reply.trim();
        } catch {
          // Clean fallback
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
