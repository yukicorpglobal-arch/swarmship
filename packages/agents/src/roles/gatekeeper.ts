import {
  LaunchRateGuard,
  type GatekeeperVerdict,
  type ShipConcept,
  type StateStore,
  type SwarmConfig,
} from '@swarmship/core';
import type { LlmClient } from '../llm.js';

const BANNED_TERMS = ['guaranteed', '100x', 'anthropic', 'free money', 'risk-free'];

export class GatekeeperAgent {
  private readonly launchGuard: LaunchRateGuard;

  constructor(
    private readonly config: SwarmConfig,
    private readonly llm: LlmClient,
    private readonly store: StateStore
  ) {
    this.launchGuard = new LaunchRateGuard(
      config.maxChildLaunchesPerDay,
      config.minHoursBetweenLaunches
    );
  }

  async run(concept: ShipConcept, now: Date = new Date()): Promise<GatekeeperVerdict> {
    this.store.setAgentStatus('gatekeeper', 'running', `Evaluating $${concept.symbol}...`);
    const state = this.store.getState();

    // 1. Hard programmatic daily limit & cooldown check (cannot be bypassed by LLM)
    const rateDecision = this.launchGuard.canLaunchChildToken(state, now);
    if (!rateDecision.allowed) {
      const verdict: GatekeeperVerdict = {
        approved: false,
        score: 0,
        reasons: [rateDecision.reason ?? 'Launch blocked by rate guard.'],
        blockedBy: rateDecision.code ?? 'rate_limit',
        modelUsed: 'guard:LaunchRateGuard',
        evaluatedAt: now.toISOString(),
      };
      this.store.setAgentStatus('gatekeeper', 'blocked', verdict.reasons[0]!);
      this.store.emitEvent('gatekeeper', 'warn', `Blocked $${concept.symbol}: ${verdict.reasons[0]}`, {
        blockedBy: verdict.blockedBy,
      });
      return verdict;
    }

    // 2. Duplicate ticker check
    const duplicate = state.shippedTokens.some(
      (t) => t.symbol.toUpperCase() === concept.symbol.toUpperCase()
    );
    if (duplicate) {
      const verdict: GatekeeperVerdict = {
        approved: false,
        score: 0,
        reasons: [`Duplicate ticker $${concept.symbol} already exists in SwarmShip history.`],
        blockedBy: 'duplicate_ticker',
        modelUsed: 'guard:DuplicateCheck',
        evaluatedAt: now.toISOString(),
      };
      this.store.setAgentStatus('gatekeeper', 'blocked', verdict.reasons[0]!);
      this.store.emitEvent('gatekeeper', 'warn', verdict.reasons[0]!, {
        blockedBy: verdict.blockedBy,
      });
      return verdict;
    }

    // 3. Policy check for prohibited hype/impersonation claims
    const haystack = `${concept.name} ${concept.description} ${concept.launchAngle}`.toLowerCase();
    const matchedBan = BANNED_TERMS.find((term) => haystack.includes(term));
    if (matchedBan) {
      const verdict: GatekeeperVerdict = {
        approved: false,
        score: 20,
        reasons: [`Rejected for prohibited/misleading term: "${matchedBan}".`],
        blockedBy: 'policy',
        modelUsed: 'guard:PolicyFilter',
        evaluatedAt: now.toISOString(),
      };
      this.store.setAgentStatus('gatekeeper', 'blocked', verdict.reasons[0]!);
      this.store.emitEvent('gatekeeper', 'warn', verdict.reasons[0]!, {
        blockedBy: verdict.blockedBy,
      });
      return verdict;
    }

    // 4. Quality review via Gatekeeper model (gemini-4-hydrogen)
    const review = await this.llm.generateJson<{
      score: number;
      reasons: string[];
    }>({
      model: this.config.geminiGatekeeperModel,
      systemInstruction:
        'You are Gatekeeper, the strict anti-spam quality reviewer for SwarmShip ($SSHIP). Score the token concept 0-100 on originality, honesty, brand coherence, and non-spam quality. Only genuinely strong ideas deserve >= 70.',
      prompt: `Review candidate:\nName: ${concept.name}\nTicker: $${concept.symbol}\nDescription: ${concept.description}\nAngle: ${concept.launchAngle}\nSource signal: ${concept.sourceSignalTitle}`,
      schema: {
        type: 'object',
        properties: {
          score: { type: 'integer' },
          reasons: { type: 'array', items: { type: 'string' } },
        },
        required: ['score', 'reasons'],
      },
      estimatedCostUsd: 0.01,
      mockResponse: () => ({
        score: 86,
        reasons: [
          'Original brand-aligned Ship concept with zero misleading claims.',
          'Passes daily cap (0/1) and 18h cooldown anti-spam policy.',
        ],
      }),
    });

    const clampedScore = Math.max(0, Math.min(100, Math.round(review.data.score)));
    const approved = clampedScore >= this.config.gatekeeperMinScore;

    const verdict: GatekeeperVerdict = {
      approved,
      score: clampedScore,
      reasons: review.data.reasons,
      blockedBy: approved ? undefined : 'quality_score',
      modelUsed: review.modelUsed,
      evaluatedAt: now.toISOString(),
    };

    const msg = approved
      ? `Approved $${concept.symbol} (score ${clampedScore}/100)`
      : `Rejected $${concept.symbol} (score ${clampedScore}/${this.config.gatekeeperMinScore} min)`;

    this.store.setAgentStatus('gatekeeper', approved ? 'ok' : 'blocked', msg);
    this.store.emitEvent('gatekeeper', approved ? 'success' : 'warn', msg, {
      score: clampedScore,
      modelUsed: review.modelUsed,
      reasons: verdict.reasons,
    });

    return verdict;
  }
}
