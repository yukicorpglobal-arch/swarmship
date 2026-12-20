import type { ShipConcept, StateStore, SwarmConfig, TrendSignal } from '@swarmship/core';
import type { LlmClient } from '../llm.js';

const MOCK_CONCEPTS = [
  {
    name: 'Beacon Vessel',
    symbol: 'BCON',
    description:
      'First curated SwarmShip vessel celebrating transparent 70/30 on-chain fee sharing and open-source Solana craft. No spam, one ship at a time.',
    launchAngle: 'Transparency beats black-box swarms.',
    rationale: 'Clean nautical fit with $SSHIP brand and verifiable anti-spam narrative.',
  },
  {
    name: 'Keel Protocol',
    symbol: 'KEEL',
    description:
      'Built for stability in turbulent memecoin waters. Paired with $SSHIP under strict 1-launch/day guardrails and public code.',
    launchAngle: 'Stability and public code in the trenches.',
    rationale: 'Strong metaphor contrasting disciplined launches against 10-minute rug spammers.',
  },
  {
    name: 'Ledger Buoy',
    symbol: 'BUOY',
    description:
      'An open-telemetry ship marking verifiable on-chain splits and capped AI compute spend inside the SwarmShip fleet.',
    launchAngle: 'Every SOL accounted for, every tx linked on Solscan.',
    rationale: 'Resonates with developers and skeptical traders.',
  },
];

function sanitizeTicker(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return cleaned.slice(0, 6) || 'SHIP';
}

export class ArchitectAgent {
  constructor(
    private readonly config: SwarmConfig,
    private readonly llm: LlmClient,
    private readonly store: StateStore
  ) {}

  async run(
    signal: TrendSignal,
    cycleNumber: number
  ): Promise<{ concept: ShipConcept; imageBuffer: Buffer }> {
    this.store.setAgentStatus('architect', 'running', 'Designing Ship concept & mascot...');

    const existingTickers = new Set(
      this.store.getState().shippedTokens.map((t) => t.symbol.toUpperCase())
    );

    const mockFallback =
      MOCK_CONCEPTS[(cycleNumber - 1) % MOCK_CONCEPTS.length] ?? MOCK_CONCEPTS[0]!;

    const result = await this.llm.generateJson<{
      name: string;
      symbol: string;
      description: string;
      launchAngle: string;
      rationale: string;
      mascotPrompt: string;
    }>({
      model: this.config.geminiWorkerModel,
      systemInstruction:
        'You are Architect, the brand and creative agent of SwarmShip ($SSHIP) by YUKI CORP. Write STRICTLY in English. Design ONE original, memorable, honest child token ("Ship") concept inspired by the selected signal and the YUKI CORP universe (e.g., Yukina AI navigator, original cyber-angelic/guardian personas with fresh non-copyrighted names like Albina/Seraphina/Nyx, Sakura Atelier AI tools, or open-source Solana fleet tech). Every child token is paired directly with the mother $SSHIP pool so liquidity and creator fees consolidate into one shared pool. Never copy copyrighted anime names verbatim, never promise financial returns, keep ticker 3-6 uppercase letters.',
      prompt: `Signal: "${signal.title}" — ${signal.summary}\nExisting tickers to avoid: ${[...existingTickers].join(', ') || 'none'}.\nDesign a coherent SwarmShip child coin.`,
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          symbol: { type: 'string' },
          description: { type: 'string' },
          launchAngle: { type: 'string' },
          rationale: { type: 'string' },
          mascotPrompt: { type: 'string' },
        },
        required: ['name', 'symbol', 'description', 'launchAngle', 'rationale', 'mascotPrompt'],
      },
      estimatedCostUsd: 0.004,
      mockResponse: () => ({
        ...mockFallback,
        mascotPrompt: `Minimalist geometric cyber-vessel emblem for ${mockFallback.name} ($${mockFallback.symbol}), dark navy background, crisp neon accent, clean vector logo style, no text.`,
      }),
    });

    const symbol = sanitizeTicker(result.data.symbol);
    const mascot = await this.llm.generateMascot({
      name: result.data.name,
      symbol,
      prompt: result.data.mascotPrompt,
    });

    const concept: ShipConcept = {
      name: result.data.name.slice(0, 32),
      symbol,
      description: result.data.description.slice(0, 280),
      launchAngle: result.data.launchAngle.slice(0, 140),
      rationale: result.data.rationale,
      sourceSignalTitle: signal.title,
      mascotPrompt: result.data.mascotPrompt,
      mascotMimeType: mascot.mimeType,
      mascotSvg: mascot.svg,
      mascotBase64: mascot.base64,
    };

    this.store.setAgentStatus(
      'architect',
      'ok',
      `Drafted ${concept.name} ($${concept.symbol})`
    );
    this.store.emitEvent(
      'architect',
      'info',
      `Architect drafted ${concept.name} ($${concept.symbol}) with ${mascot.mimeType} mascot`,
      {
        symbol: concept.symbol,
        modelUsed: result.modelUsed,
        mascotUsedMock: mascot.usedMock,
      }
    );

    return { concept, imageBuffer: mascot.buffer };
  }
}
