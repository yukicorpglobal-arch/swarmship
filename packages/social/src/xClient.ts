import { randomUUID } from 'node:crypto';
import {
  SocialRateGuard,
  type BudgetLedger,
  type SwarmConfig,
} from '@swarmship/core';
import { buildOAuth1Header } from './oauth1.js';

const X_TWEETS_URL = 'https://api.x.com/2/tweets';
const MAX_TWEET_LENGTH = 280;

export interface XPostResult {
  ok: boolean;
  dryRun: boolean;
  skipped?: boolean;
  reason?: string;
  tweetId?: string;
  text: string;
  updatedLedger: BudgetLedger;
}

export function clampTweetText(text: string): string {
  const cleaned = text.trim();
  if (cleaned.length <= MAX_TWEET_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_TWEET_LENGTH - 1)}…`;
}

export class XClient {
  private readonly rateGuard: SocialRateGuard;

  constructor(private readonly config: SwarmConfig) {
    this.rateGuard = new SocialRateGuard(
      config.maxXPostsPerDay,
      config.maxXPostsPerMonth
    );
  }

  hasCredentials(): boolean {
    return Boolean(
      this.config.xOAuth2AccessToken ||
        (this.config.xApiKey &&
          this.config.xApiSecret &&
          this.config.xAccessToken &&
          this.config.xAccessSecret)
    );
  }

  async postTweet(
    rawText: string,
    ledger: BudgetLedger,
    now: Date = new Date()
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

    const authHeader = this.config.xOAuth2AccessToken
      ? `Bearer ${this.config.xOAuth2AccessToken}`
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

    const res = await fetch(X_TWEETS_URL, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text }),
    });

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
