import type { BudgetLedger, SwarmConfig, SwarmState } from './types.js';

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BudgetExceededError';
  }
}

export function utcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function utcMonthKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function rollLedger(ledger: BudgetLedger, now: Date = new Date()): BudgetLedger {
  const dateUtc = utcDateKey(now);
  const monthUtc = utcMonthKey(now);
  let next = ledger;
  if (next.dateUtc !== dateUtc) {
    next = {
      ...next,
      dateUtc,
      aiSpentUsd: 0,
      aiCallsCount: 0,
      xPostsToday: 0,
    };
  }
  if (next.monthUtc !== monthUtc) {
    next = {
      ...next,
      monthUtc,
      xPostsThisMonth: 0,
    };
  }
  return next;
}

export class BudgetGuard {
  constructor(private readonly dailyBudgetUsd: number) {}

  canSpend(ledger: BudgetLedger, estimatedUsd: number, now: Date = new Date()): boolean {
    const rolled = rollLedger(ledger, now);
    if (estimatedUsd < 0) return false;
    return rolled.aiSpentUsd + estimatedUsd <= this.dailyBudgetUsd + 1e-9;
  }

  assertCanSpend(ledger: BudgetLedger, estimatedUsd: number, now: Date = new Date()): BudgetLedger {
    const rolled = rollLedger(ledger, now);
    if (rolled.aiSpentUsd + estimatedUsd > this.dailyBudgetUsd + 1e-9) {
      throw new BudgetExceededError(
        `Daily AI budget exceeded: spent $${rolled.aiSpentUsd.toFixed(4)}, requested $${estimatedUsd.toFixed(4)}, limit $${this.dailyBudgetUsd.toFixed(2)}.`
      );
    }
    return rolled;
  }

  recordSpend(ledger: BudgetLedger, spentUsd: number, now: Date = new Date()): BudgetLedger {
    const rolled = rollLedger(ledger, now);
    return {
      ...rolled,
      aiSpentUsd: Number((rolled.aiSpentUsd + Math.max(0, spentUsd)).toFixed(6)),
      aiCallsCount: rolled.aiCallsCount + 1,
    };
  }
}

export interface LaunchGuardDecision {
  allowed: boolean;
  reason?: string;
  code?: 'rate_limit' | 'cooldown';
  launchesToday: number;
  hoursSinceLastLaunch: number | null;
}

export class LaunchRateGuard {
  constructor(
    private readonly maxChildLaunchesPerDay: number,
    private readonly minHoursBetweenLaunches: number
  ) {}

  canLaunchChildToken(state: SwarmState, now: Date = new Date()): LaunchGuardDecision {
    const today = utcDateKey(now);
    const childTokens = state.shippedTokens.filter((t) => !t.isMother);
    const launchesToday = childTokens.filter(
      (t) => t.launchedAt.slice(0, 10) === today
    ).length;

    let hoursSinceLastLaunch: number | null = null;
    if (childTokens.length > 0) {
      const latestMs = Math.max(...childTokens.map((t) => Date.parse(t.launchedAt)));
      hoursSinceLastLaunch = Number(((now.getTime() - latestMs) / 3_600_000).toFixed(2));
    }

    if (launchesToday >= this.maxChildLaunchesPerDay) {
      return {
        allowed: false,
        code: 'rate_limit',
        reason: `Daily child launch limit reached (${launchesToday}/${this.maxChildLaunchesPerDay}). Anti-spam guardrail active.`,
        launchesToday,
        hoursSinceLastLaunch,
      };
    }

    if (
      hoursSinceLastLaunch !== null &&
      hoursSinceLastLaunch < this.minHoursBetweenLaunches
    ) {
      return {
        allowed: false,
        code: 'cooldown',
        reason: `Launch cooldown active (${hoursSinceLastLaunch}h elapsed; minimum ${this.minHoursBetweenLaunches}h required).`,
        launchesToday,
        hoursSinceLastLaunch,
      };
    }

    return {
      allowed: true,
      launchesToday,
      hoursSinceLastLaunch,
    };
  }
}

export interface SocialGuardDecision {
  allowed: boolean;
  reason?: string;
  postsToday: number;
  postsThisMonth: number;
}

export class SocialRateGuard {
  constructor(
    private readonly maxPostsPerDay: number,
    private readonly maxPostsPerMonth: number
  ) {}

  canPost(ledger: BudgetLedger, now: Date = new Date()): SocialGuardDecision {
    const rolled = rollLedger(ledger, now);
    if (rolled.xPostsToday >= this.maxPostsPerDay) {
      return {
        allowed: false,
        reason: `Daily X post cap reached (${rolled.xPostsToday}/${this.maxPostsPerDay}).`,
        postsToday: rolled.xPostsToday,
        postsThisMonth: rolled.xPostsThisMonth,
      };
    }
    if (rolled.xPostsThisMonth >= this.maxPostsPerMonth) {
      return {
        allowed: false,
        reason: `Monthly X Free Tier cap reached (${rolled.xPostsThisMonth}/${this.maxPostsPerMonth}).`,
        postsToday: rolled.xPostsToday,
        postsThisMonth: rolled.xPostsThisMonth,
      };
    }
    return {
      allowed: true,
      postsToday: rolled.xPostsToday,
      postsThisMonth: rolled.xPostsThisMonth,
    };
  }

  recordPost(ledger: BudgetLedger, now: Date = new Date()): BudgetLedger {
    const rolled = rollLedger(ledger, now);
    return {
      ...rolled,
      xPostsToday: rolled.xPostsToday + 1,
      xPostsThisMonth: rolled.xPostsThisMonth + 1,
      xLastPostAt: now.toISOString(),
    };
  }
}

export function createGuardrails(config: SwarmConfig) {
  return {
    budget: new BudgetGuard(config.dailyAiBudgetUsd),
    launches: new LaunchRateGuard(
      config.maxChildLaunchesPerDay,
      config.minHoursBetweenLaunches
    ),
    social: new SocialRateGuard(config.maxXPostsPerDay, config.maxXPostsPerMonth),
  };
}
