import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  SocialRateGuard,
  type BudgetLedger,
  type SwarmConfig,
} from '@swarmship/core';
import { buildOAuth1Header } from './oauth1.js';

const X_TWEETS_URL = 'https://api.x.com/2/tweets';
const X_USERS_ME_URL = 'https://api.x.com/2/users/me';
const X_OAUTH2_TOKEN_URL = 'https://api.x.com/2/oauth2/token';
const MAX_TWEET_LENGTH = 280;

export interface XMention {
  id: string;
  text: string;
  authorId: string;
  conversationId?: string;
  createdAt?: string;
}

export interface XDirectMessage {
  id: string;
  text: string;
  senderId: string;
  conversationId: string;
  createdAt?: string;
}

export interface XSearchTweet {
  id: string;
  text: string;
  authorId: string;
  authorUsername?: string;
  likes: number;
  replies: number;
  retweets: number;
  createdAt?: string;
}

export interface XAccountMetrics {
  id: string;
  username: string;
  followers: number;
  following: number;
  tweetCount: number;
}

export interface XPostResult {
  ok: boolean;
  dryRun: boolean;
  skipped?: boolean;
  reason?: string;
  tweetId?: string;
  text: string;
  updatedLedger: BudgetLedger;
}

export function enforceSingleCashtag(text: string): string {
  let seenCashtag = false;
  return text.replace(/\$([A-Za-z][A-Za-z0-9]{1,9})\b/g, (match, sym: string) => {
    if (!seenCashtag) {
      seenCashtag = true;
      return match;
    }
    return sym;
  });
}

export function clampTweetText(text: string): string {
  const cleaned = enforceSingleCashtag(text.trim());
  if (cleaned.length <= MAX_TWEET_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_TWEET_LENGTH - 1)}…`;
}

export class XClient {
  private readonly rateGuard: SocialRateGuard;
  private accessToken: string | null;
  private refreshToken: string | null;

  constructor(private readonly config: SwarmConfig) {
    this.rateGuard = new SocialRateGuard(
      config.maxXPostsPerDay,
      config.maxXPostsPerMonth
    );
    this.accessToken = config.xOAuth2AccessToken;
    this.refreshToken = config.xOAuth2RefreshToken;
  }

  hasCredentials(): boolean {
    return Boolean(
      this.accessToken ||
        (this.config.xApiKey &&
          this.config.xApiSecret &&
          this.config.xAccessToken &&
          this.config.xAccessSecret)
    );
  }

  private canRefreshOAuth2(): boolean {
    return Boolean(this.refreshToken && this.config.xOAuth2ClientId);
  }

  private persistTokensToEnv(newAccess: string, newRefresh?: string): void {
    try {
      const envPath = resolve(process.cwd(), '.env');
      if (!existsSync(envPath)) return;
      let content = readFileSync(envPath, 'utf8');
      content = content.replace(
        /^X_OAUTH2_ACCESS_TOKEN=.*$/m,
        `X_OAUTH2_ACCESS_TOKEN=${newAccess}`
      );
      if (newRefresh) {
        content = content.replace(
          /^X_OAUTH2_REFRESH_TOKEN=.*$/m,
          `X_OAUTH2_REFRESH_TOKEN=${newRefresh}`
        );
      }
      writeFileSync(envPath, content, 'utf8');
    } catch {
      // Non-fatal if .env is not writable
    }
  }

  private reloadTokensFromEnv(): void {
    try {
      const envPath = resolve(process.cwd(), '.env');
      if (!existsSync(envPath)) return;
      const content = readFileSync(envPath, 'utf8');
      const acc = content.match(/^X_OAUTH2_ACCESS_TOKEN=(.*)$/m)?.[1]?.trim();
      const ref = content.match(/^X_OAUTH2_REFRESH_TOKEN=(.*)$/m)?.[1]?.trim();
      if (acc) this.accessToken = acc;
      if (ref) this.refreshToken = ref;
    } catch {
      // Non-fatal
    }
  }

  async refreshOAuth2Token(): Promise<boolean> {
    const prevAccess = this.accessToken;
    this.reloadTokensFromEnv();
    // If another live process already refreshed .env, reuse the new access token first
    if (this.accessToken && this.accessToken !== prevAccess) {
      return true;
    }
    if (!this.canRefreshOAuth2()) return false;
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: this.refreshToken!,
      client_id: this.config.xOAuth2ClientId!,
    });
    const headers: Record<string, string> = {
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    if (this.config.xOAuth2ClientSecret) {
      const basic = Buffer.from(
        `${this.config.xOAuth2ClientId}:${this.config.xOAuth2ClientSecret}`
      ).toString('base64');
      headers.Authorization = `Basic ${basic}`;
    }

    const res = await fetch(X_OAUTH2_TOKEN_URL, {
      method: 'POST',
      headers,
      body: body.toString(),
    });
    if (!res.ok) return false;

    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
    };
    if (!data.access_token) return false;

    this.accessToken = data.access_token;
    if (data.refresh_token) {
      this.refreshToken = data.refresh_token;
    }
    this.persistTokensToEnv(data.access_token, data.refresh_token);
    return true;
  }

  private async sendTweetRequest(text: string, replyToTweetId?: string): Promise<Response> {
    const authHeader = this.accessToken
      ? `Bearer ${this.accessToken}`
      : buildOAuth1Header({
          method: 'POST',
          url: X_TWEETS_URL,
          credentials: {
            consumerKey: this.config.xApiKey!,
            consumerSecret: this.config.xApiSecret!,
            accessToken: this.config.xAccessToken!,
            accessTokenSecret: this.config.xAccessSecret!,
          },
        });

    const payload: Record<string, unknown> = { text };
    if (replyToTweetId) {
      payload.reply = { in_reply_to_tweet_id: replyToTweetId };
    }

    return fetch(X_TWEETS_URL, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  private async fetchAuthedGet(url: string): Promise<Response> {
    const doFetch = () =>
      fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
        },
      });

    let res = await doFetch();
    if (res.status === 401 && this.canRefreshOAuth2()) {
      const refreshed = await this.refreshOAuth2Token();
      if (refreshed) {
        res = await doFetch();
      }
    }
    return res;
  }

  async getAuthenticatedUser(): Promise<{ id: string; username: string } | null> {
    if (!this.accessToken || this.config.dryRun) return null;
    const res = await this.fetchAuthedGet(X_USERS_ME_URL);
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { id: string; username: string } };
    return json.data ?? null;
  }

  async getRecentMentions(userId: string, sinceId?: string): Promise<XMention[]> {
    if (!this.accessToken || this.config.dryRun) return [];
    const params = new URLSearchParams({
      max_results: '10',
      'tweet.fields': 'author_id,created_at,conversation_id',
    });
    if (sinceId) params.set('since_id', sinceId);
    const url = `https://api.x.com/2/users/${encodeURIComponent(userId)}/mentions?${params.toString()}`;
    const res = await this.fetchAuthedGet(url);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{
        id: string;
        text: string;
        author_id: string;
        conversation_id?: string;
        created_at?: string;
      }>;
    };
    return (json.data ?? []).map((t) => ({
      id: t.id,
      text: t.text,
      authorId: t.author_id,
      conversationId: t.conversation_id,
      createdAt: t.created_at,
    }));
  }

  async getRecentDirectMessages(maxResults = 20): Promise<{
    ok: boolean;
    status: number;
    messages: XDirectMessage[];
    error?: string;
  }> {
    if (!this.accessToken) {
      return { ok: false, status: 401, messages: [], error: 'Missing OAuth 2.0 access token' };
    }
    const params = new URLSearchParams({
      event_types: 'MessageCreate',
      'dm_event.fields': 'id,text,sender_id,dm_conversation_id,created_at',
      max_results: String(Math.min(100, Math.max(1, maxResults))),
    });
    const url = `https://api.x.com/2/dm_events?${params.toString()}`;
    const res = await this.fetchAuthedGet(url);
    if (!res.ok) {
      const errBody = await res.text();
      return { ok: false, status: res.status, messages: [], error: errBody };
    }
    const json = (await res.json()) as {
      data?: Array<{
        id: string;
        text?: string;
        sender_id?: string;
        dm_conversation_id?: string;
        created_at?: string;
      }>;
    };
    const messages: XDirectMessage[] = (json.data ?? [])
      .filter((d) => d.id && d.sender_id && d.dm_conversation_id)
      .map((d) => ({
        id: d.id,
        text: d.text ?? '',
        senderId: d.sender_id!,
        conversationId: d.dm_conversation_id!,
        createdAt: d.created_at,
      }));
    return { ok: true, status: res.status, messages };
  }

  async sendDirectMessage(
    conversationId: string,
    text: string
  ): Promise<{ ok: boolean; status: number; eventId?: string; error?: string }> {
    if (!this.accessToken) {
      return { ok: false, status: 401, error: 'Missing OAuth 2.0 access token' };
    }
    const url = `https://api.x.com/2/dm_conversations/${encodeURIComponent(conversationId)}/messages`;
    const sendOnce = () =>
      fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text }),
      });

    let res = await sendOnce();
    if (res.status === 401 && this.canRefreshOAuth2()) {
      const refreshed = await this.refreshOAuth2Token();
      if (refreshed) {
        res = await sendOnce();
      }
    }
    if (!res.ok) {
      const errBody = await res.text();
      return { ok: false, status: res.status, error: errBody };
    }
    const json = (await res.json()) as { data?: { dm_event_id?: string } };
    return { ok: true, status: res.status, eventId: json.data?.dm_event_id };
  }

  async getAccountMetrics(): Promise<XAccountMetrics | null> {
    if (!this.accessToken) return null;
    const res = await this.fetchAuthedGet(
      `${X_USERS_ME_URL}?user.fields=public_metrics`
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        id?: string;
        username?: string;
        public_metrics?: {
          followers_count?: number;
          following_count?: number;
          tweet_count?: number;
        };
      };
    };
    if (!json.data?.id || !json.data.username) return null;
    return {
      id: json.data.id,
      username: json.data.username,
      followers: json.data.public_metrics?.followers_count ?? 0,
      following: json.data.public_metrics?.following_count ?? 0,
      tweetCount: json.data.public_metrics?.tweet_count ?? 0,
    };
  }

  async searchRecentTweets(query: string, maxResults = 15): Promise<XSearchTweet[]> {
    if (!this.accessToken) return [];
    const params = new URLSearchParams({
      query,
      max_results: String(Math.min(100, Math.max(10, maxResults))),
      'tweet.fields': 'public_metrics,created_at,author_id',
      expansions: 'author_id',
      'user.fields': 'username',
    });
    const url = `https://api.x.com/2/tweets/search/recent?${params.toString()}`;
    const res = await this.fetchAuthedGet(url);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{
        id: string;
        text: string;
        author_id: string;
        created_at?: string;
        public_metrics?: {
          like_count?: number;
          reply_count?: number;
          retweet_count?: number;
        };
      }>;
      includes?: {
        users?: Array<{ id: string; username: string }>;
      };
    };
    const userMap = new Map<string, string>();
    for (const u of json.includes?.users ?? []) {
      userMap.set(u.id, u.username);
    }
    return (json.data ?? []).map((t) => ({
      id: t.id,
      text: t.text,
      authorId: t.author_id,
      authorUsername: userMap.get(t.author_id),
      likes: t.public_metrics?.like_count ?? 0,
      replies: t.public_metrics?.reply_count ?? 0,
      retweets: t.public_metrics?.retweet_count ?? 0,
      createdAt: t.created_at,
    }));
  }

  async postTweet(
    rawText: string,
    ledger: BudgetLedger,
    now: Date = new Date(),
    options?: { replyToTweetId?: string }
  ): Promise<XPostResult> {
    const text = clampTweetText(rawText);
    const guard = this.rateGuard.canPost(ledger, now);
    if (!guard.allowed) {
      return {
        ok: false,
        dryRun: this.config.dryRun,
        skipped: true,
        reason: guard.reason,
        text,
        updatedLedger: ledger,
      };
    }

    if (this.config.dryRun || !this.hasCredentials()) {
      const reason = this.config.dryRun
        ? 'DRY_RUN=true: simulated X post without network call.'
        : 'X API credentials not configured: simulated X post.';
      return {
        ok: true,
        dryRun: true,
        reason,
        tweetId: `dryrun-${randomUUID().slice(0, 12)}`,
        text,
        updatedLedger: this.rateGuard.recordPost(ledger, now),
      };
    }

    let res = await this.sendTweetRequest(text, options?.replyToTweetId);
    if (res.status === 401 && this.canRefreshOAuth2()) {
      const refreshed = await this.refreshOAuth2Token();
      if (refreshed) {
        res = await this.sendTweetRequest(text, options?.replyToTweetId);
      }
    }

    if (!res.ok) {
      const errBody = await res.text();
      return {
        ok: false,
        dryRun: false,
        reason: `X API error (${res.status}): ${errBody}`,
        text,
        updatedLedger: ledger,
      };
    }

    const payload = (await res.json()) as { data?: { id?: string } };
    return {
      ok: true,
      dryRun: false,
      tweetId: payload.data?.id ?? randomUUID(),
      text,
      updatedLedger: this.rateGuard.recordPost(ledger, now),
    };
  }
}
