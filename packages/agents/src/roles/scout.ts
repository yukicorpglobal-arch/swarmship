import { randomUUID } from 'node:crypto';
import type { StateStore, SwarmConfig, TrendSignal } from '@swarmship/core';
import type { LlmClient } from '../llm.js';

const CURATED_DRY_RUN_SIGNALS: Omit<TrendSignal, 'id' | 'fetchedAt'>[] = [
  {
    title: 'YUKI CORP autonomous AI navigators: Yukina co-pilot & sovereign agent fleet on Solana',
    source: 'yukicorp:lore',
    summary:
      'YUKI CORP builds real AI tools and autonomous agents; launching original character-driven AI fleet tokens (Yukina, cyber-angelic guardians with original names, Atelier Labs) paired directly into the $SSHIP pool.',
    momentumScore: 88,
  },
  {
    title: 'Transparent fee-sharing agent launches gaining traction over opaque bundlers',
    source: 'curated:solana-meta',
    summary:
      'Traders increasingly reward open-source Solana launches with verifiable on-chain fee splits and strict anti-spam limits instead of rapid-fire token farms.',
    momentumScore: 84,
  },
  {
    title: 'Sakura & cyber-navigator AI personas unifying builder culture with Solana pools',
    source: 'yukicorp:lore',
    summary:
      'Original futuristic AI personas and open-source desktop workspaces resonate with Solana builders when every child launch funnels liquidity and fees back into one mother $SSHIP pool.',
    momentumScore: 86,
  },
  {
    title: 'Open-source command centers replace black-box AI swarm hype',
    source: 'curated:github-ai',
    summary:
      'Developers are publishing real-time logs, spending caps, and reproducible multi-agent orchestrators as the antidote to fake 30-agent dashboards.',
    momentumScore: 79,
  },
  {
    title: 'Micro-budget AI shipyards compete on craft instead of coin volume',
    source: 'curated:x-signal',
    summary:
      'Single-launch-per-day curated ships build stronger holder retention and deeper quote-pair liquidity than 10-minute automated deployments.',
    momentumScore: 81,
  },
];

async function fetchFeedSignals(urls: string[]): Promise<TrendSignal[]> {
  const signals: TrendSignal[] = [];
  const fetchedAt = new Date().toISOString();

  for (const url of urls.slice(0, 3)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) continue;
      const text = await res.text();
      const titleMatches = [...text.matchAll(/<title[^>]*>(?:<!\[CDATA\[)?([^<\]]+)(?:\]\]>)?<\/title>/gi)]
        .map((m) => m[1]?.trim())
        .filter((t): t is string => Boolean(t && t.length > 6))
        .slice(1, 4);

      for (const title of titleMatches) {
        signals.push({
          id: randomUUID(),
          title,
          source: new URL(url).hostname,
          summary: `Headline observed from ${new URL(url).hostname}.`,
          url,
          momentumScore: 72,
          fetchedAt,
        });
      }
    } catch {
      // Ignore unreachable feed URLs gracefully
    }
  }
  return signals;
}

export class ScoutAgent {
  constructor(
    private readonly config: SwarmConfig,
    private readonly llm: LlmClient,
    private readonly store: StateStore
  ) {}

  async run(cycleNumber: number): Promise<TrendSignal> {
    this.store.setAgentStatus('scout', 'running', 'Scanning trend signals...');

    const nowIso = new Date().toISOString();
    let candidates: TrendSignal[] = [];

    if (!this.config.dryRun && this.config.signalFeedUrls.length > 0) {
      candidates = await fetchFeedSignals(this.config.signalFeedUrls);
    }

    if (candidates.length === 0) {
      candidates = CURATED_DRY_RUN_SIGNALS.map((item) => ({
        ...item,
        id: randomUUID(),
        fetchedAt: nowIso,
      }));
    }

    const fallbackIndex = (cycleNumber - 1) % candidates.length;
    const fallbackSignal = candidates[Math.max(0, fallbackIndex)]!;

    const result = await this.llm.generateJson<{
      selectedIndex: number;
      rationale: string;
    }>({
      model: this.config.geminiWorkerModel,
      systemInstruction:
        'You are Scout, the research agent of SwarmShip ($SSHIP). Pick the single strongest, most original Solana/AI narrative for one high-craft token launch. Avoid spam or misleading promises.',
      prompt: `Select the best signal index (0..${candidates.length - 1}) from:\n${candidates
        .map((s, i) => `[${i}] ${s.title} (${s.source}, score ${s.momentumScore}): ${s.summary}`)
        .join('\n')}`,
      schema: {
        type: 'object',
        properties: {
          selectedIndex: { type: 'integer' },
          rationale: { type: 'string' },
        },
        required: ['selectedIndex', 'rationale'],
      },
      estimatedCostUsd: 0.002,
      mockResponse: () => ({
        selectedIndex: Math.max(0, fallbackIndex),
        rationale: `Selected strongest narrative for cycle #${cycleNumber} (${fallbackSignal.source}).`,
      }),
    });

    const chosen =
      candidates[result.data.selectedIndex] ?? fallbackSignal;

    this.store.setAgentStatus(
      'scout',
      'ok',
      `Selected signal: "${chosen.title.slice(0, 64)}"`
    );
    this.store.emitEvent('scout', 'info', `Scout selected signal "${chosen.title}"`, {
      source: chosen.source,
      modelUsed: result.modelUsed,
      rationale: result.data.rationale,
    });

    return chosen;
  }
}
