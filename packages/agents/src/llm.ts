import { GoogleGenAI } from '@google/genai';
import {
  BudgetGuard,
  StateStore,
  type SwarmConfig,
} from '@swarmship/core';

export interface JsonGenerationRequest<T> {
  model: string;
  systemInstruction: string;
  prompt: string;
  schema: Record<string, unknown>;
  estimatedCostUsd: number;
  mockResponse: () => T;
}

export interface JsonGenerationResult<T> {
  data: T;
  modelUsed: string;
  estimatedCostUsd: number;
  usedMock: boolean;
}

export interface MascotResult {
  buffer: Buffer;
  mimeType: 'image/svg+xml' | 'image/png';
  svg?: string;
  base64?: string;
  usedMock: boolean;
}

function hashHue(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 31 + seed.charCodeAt(i)) % 360;
  }
  return Math.abs(h);
}

export function buildDeterministicMascotSvg(name: string, symbol: string): string {
  const hue = hashHue(`${name}:${symbol}`);
  const accent = `hsl(${hue}, 82%, 62%)`;
  const accentDark = `hsl(${(hue + 28) % 360}, 70%, 36%)`;
  const safeSymbol = symbol.replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase();
  const safeName = name.replace(/[<>&"']/g, '').slice(0, 22);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">`,
    `  <defs>`,
    `    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">`,
    `      <stop offset="0%" stop-color="#0b1020"/>`,
    `      <stop offset="100%" stop-color="#17223b"/>`,
    `    </linearGradient>`,
    `    <linearGradient id="hull" x1="0%" y1="0%" x2="0%" y2="100%">`,
    `      <stop offset="0%" stop-color="${accent}"/>`,
    `      <stop offset="100%" stop-color="${accentDark}"/>`,
    `    </linearGradient>`,
    `  </defs>`,
    `  <rect width="512" height="512" rx="64" fill="url(#bg)"/>`,
    `  <circle cx="256" cy="230" r="148" fill="${accent}" opacity="0.12"/>`,
    `  <polygon points="256,88 344,268 292,296 256,268 220,296 168,268" fill="url(#hull)" stroke="#e2e8f0" stroke-width="6" stroke-linejoin="round"/>`,
    `  <circle cx="256" cy="184" r="24" fill="#0b1020" stroke="#f8fafc" stroke-width="6"/>`,
    `  <circle cx="256" cy="184" r="8" fill="${accent}"/>`,
    `  <polygon points="234,284 256,348 278,284" fill="#fbbf24" opacity="0.9"/>`,
    `  <text x="256" y="408" text-anchor="middle" font-family="ui-monospace,monospace" font-size="44" font-weight="700" fill="#f8fafc">$${safeSymbol}</text>`,
    `  <text x="256" y="446" text-anchor="middle" font-family="system-ui,sans-serif" font-size="22" fill="#94a3b8">${safeName}</text>`,
    `  <text x="256" y="482" text-anchor="middle" font-family="ui-monospace,monospace" font-size="14" fill="#64748b">SWARMSHIP · 70/30 FEE SHARE</text>`,
    `</svg>`,
  ].join('\n');
}

export class LlmClient {
  private readonly ai: GoogleGenAI | null;
  private readonly aiBeta: GoogleGenAI | null;
  private readonly budgetGuard: BudgetGuard;

  constructor(
    private readonly config: SwarmConfig,
    private readonly store: StateStore
  ) {
    this.budgetGuard = new BudgetGuard(config.dailyAiBudgetUsd);
    this.ai = config.geminiApiKey
      ? new GoogleGenAI({ apiKey: config.geminiApiKey })
      : null;
    this.aiBeta = config.geminiApiKey
      ? new GoogleGenAI({ apiKey: config.geminiApiKey, apiVersion: 'v1beta' })
      : null;
  }

  isLive(): boolean {
    return this.ai !== null;
  }

  async generateJson<T>(
    request: JsonGenerationRequest<T>
  ): Promise<JsonGenerationResult<T>> {
    if (!this.ai) {
      return {
        data: request.mockResponse(),
        modelUsed: `mock:${request.model}`,
        estimatedCostUsd: 0,
        usedMock: true,
      };
    }

    const currentLedger = this.store.getState().ledger;
    this.budgetGuard.assertCanSpend(currentLedger, request.estimatedCostUsd);

    const modelsToTry =
      request.model !== this.config.geminiWorkerModel
        ? [request.model, this.config.geminiWorkerModel]
        : [request.model];

    let lastError: unknown;
    let interaction: Awaited<ReturnType<GoogleGenAI['interactions']['create']>> | null = null;
    let actualModel = request.model;

    for (const candidateModel of modelsToTry) {
      const maxAttempts = candidateModel === this.config.geminiWorkerModel ? 2 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          interaction = await this.ai.interactions.create(
            {
              model: candidateModel,
              system_instruction: request.systemInstruction,
              input: request.prompt,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: request.schema,
              },
            },
            { timeout: 20_000 }
          );
          actualModel = candidateModel;
          break;
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message : String(err);
          const isTransient = /\b(503|429|500|overloaded|high demand|timeout|aborted)\b/i.test(
            msg
          );
          if (!isTransient) throw err;
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        }
      }
      if (interaction) break;
    }

    if (!interaction) {
      throw lastError instanceof Error
        ? lastError
        : new Error(`Gemini request failed for ${request.model}: ${String(lastError)}`);
    }

    const rawText = interaction.output_text;
    if (!rawText) {
      throw new Error(`Gemini model ${actualModel} returned empty output_text.`);
    }

    const parsed = JSON.parse(rawText) as T;
    this.store.update((draft) => {
      draft.ledger = this.budgetGuard.recordSpend(draft.ledger, request.estimatedCostUsd);
    });

    return {
      data: parsed,
      modelUsed: actualModel,
      estimatedCostUsd: request.estimatedCostUsd,
      usedMock: false,
    };
  }

  async generateMascot(params: {
    name: string;
    symbol: string;
    prompt: string;
    estimatedCostUsd?: number;
  }): Promise<MascotResult> {
    const costUsd = params.estimatedCostUsd ?? 0.02;
    if (this.aiBeta && this.config.enableImageGen && !this.config.dryRun) {
      const currentLedger = this.store.getState().ledger;
      if (this.budgetGuard.canSpend(currentLedger, costUsd)) {
        try {
          const interaction = await this.aiBeta.interactions.create({
            model: this.config.geminiImageModel,
            response_modalities: ['image'],
            input: params.prompt,
          });
          const img = interaction.output_image;
          if (img?.data) {
            this.store.update((draft) => {
              draft.ledger = this.budgetGuard.recordSpend(draft.ledger, costUsd);
            });
            return {
              buffer: Buffer.from(img.data, 'base64'),
              mimeType: 'image/png',
              base64: img.data,
              usedMock: false,
            };
          }
        } catch {
          // Graceful fallback (e.g. Free Tier 429 on image model) so launches never crash
        }
      }
    }

    const svg = buildDeterministicMascotSvg(params.name, params.symbol);
    return {
      buffer: Buffer.from(svg, 'utf8'),
      mimeType: 'image/svg+xml',
      svg,
      usedMock: true,
    };
  }
}
