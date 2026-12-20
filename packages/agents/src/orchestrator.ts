import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  StateStore,
  validateMainnetConfig,
  type CycleReport,
  type ShipConcept,
  type ShippedToken,
  type SwarmConfig,
  type TreasurySnapshot,
} from '@swarmship/core';
import { XClient } from '@swarmship/social';
import { PumpClient, WalletManager, type FeeSharingSpec } from '@swarmship/solana';
import { LlmClient } from './llm.js';
import { ArchitectAgent } from './roles/architect.js';
import { GatekeeperAgent } from './roles/gatekeeper.js';
import { HeraldAgent } from './roles/herald.js';
import { ScoutAgent } from './roles/scout.js';
import { ShipyardAgent } from './roles/shipyard.js';
import { TreasuryAgent } from './roles/treasury.js';

export class SwarmOrchestrator {
  public readonly store: StateStore;
  public readonly walletManager: WalletManager;
  public readonly pumpClient: PumpClient;
  public readonly xClient: XClient;
  public readonly llm: LlmClient;
  public readonly scout: ScoutAgent;
  public readonly architect: ArchitectAgent;
  public readonly gatekeeper: GatekeeperAgent;
  public readonly shipyard: ShipyardAgent;
  public readonly herald: HeraldAgent;
  public readonly treasury: TreasuryAgent;

  constructor(private readonly config: SwarmConfig, store?: StateStore) {
    this.store = store ?? new StateStore(config.dataDir, config.agentPublicKey);
    this.walletManager = new WalletManager(config);
    this.pumpClient = new PumpClient(config, this.walletManager);
    this.xClient = new XClient(config);
    this.llm = new LlmClient(config, this.store);

    this.scout = new ScoutAgent(config, this.llm, this.store);
    this.architect = new ArchitectAgent(config, this.llm, this.store);
    this.gatekeeper = new GatekeeperAgent(config, this.llm, this.store);
    this.shipyard = new ShipyardAgent(config, this.pumpClient, this.store);
    this.herald = new HeraldAgent(config, this.xClient, this.store);
    this.treasury = new TreasuryAgent(
      config,
      this.walletManager,
      this.pumpClient,
      this.store
    );
  }

  async runCycle(now: Date = new Date()): Promise<CycleReport> {
    const startedAt = now.toISOString();
    const cycleNumber = this.store.getState().cyclesCompleted + 1;

    this.store.emitEvent(
      'orchestrator',
      'info',
      `Starting SwarmShip cycle #${cycleNumber} (${this.config.dryRun ? 'DRY-RUN' : 'MAINNET'})`
    );

    const selectedSignal = await this.scout.run(cycleNumber);
    const { concept, imageBuffer } = await this.architect.run(
      selectedSignal,
      cycleNumber
    );
    const verdict = await this.gatekeeper.run(concept, now);
    const deployedToken = await this.shipyard.run(concept, imageBuffer, verdict);
    const xPostResult = await this.herald.run(deployedToken, verdict);
    const treasury = await this.treasury.run();

    const finishedAt = new Date().toISOString();
    this.store.update((draft) => {
      draft.cyclesCompleted = cycleNumber;
      draft.lastCycleAt = finishedAt;
    });

    this.store.emitEvent(
      'orchestrator',
      verdict.approved ? 'success' : 'warn',
      verdict.approved
        ? `Cycle #${cycleNumber} finished: launched $${deployedToken?.symbol} (${this.config.dryRun ? 'dry-run' : 'mainnet'}).`
        : `Cycle #${cycleNumber} finished: launch skipped (${verdict.reasons[0]}).`
    );

    return {
      cycleNumber,
      dryRun: this.config.dryRun,
      selectedSignal,
      concept,
      verdict,
      deployedToken,
      xPostResult,
      treasury,
      startedAt,
      finishedAt,
    };
  }

  async checkTreasury(): Promise<TreasurySnapshot> {
    return this.treasury.run();
  }

  async launchMotherToken(options?: { devBuySol?: number }): Promise<{
    token: ShippedToken;
    feeSharingSpec: FeeSharingSpec;
    treasury: TreasurySnapshot;
  }> {
    if (!this.config.dryRun) {
      validateMainnetConfig(this.config);
    }

    const devPct = this.config.devFeeShareBps / 100;
    const agentPct = this.config.agentFeeShareBps / 100;
    const modeLabel = this.config.dryRun ? 'DRY-RUN' : 'MAINNET';

    this.store.setAgentStatus(
      'shipyard',
      'running',
      `Preparing ${modeLabel} mother launch for ${this.config.tokenName} ($${this.config.tokenSymbol})...`
    );

    const concept: ShipConcept = {
      name: this.config.tokenName,
      symbol: this.config.tokenSymbol,
      description:
        `${this.config.tokenName} ($${this.config.tokenSymbol}) — 6 real AI agents on Solana with hard anti-spam limits (${this.config.maxChildLaunchesPerDay} child Ship/day). ` +
        `Open-source colony with transparent ${devPct}/${agentPct} creator fee split (${this.config.devWalletLabel} ${devPct}% / ${this.config.agentWalletLabel} ${agentPct}%).`,
      launchAngle: '6 real agents, open-source code, transparent 70/30 fee split.',
      rationale: 'Mother colony token anchoring nested quote pairs and creator fee flows.',
      sourceSignalTitle: 'SwarmShip Mother Launch',
      mascotPrompt: `Minimalist futuristic flagship emblem for ${this.config.tokenName} ($${this.config.tokenSymbol}), dark navy background, electric cyan and emerald hull, clean vector badge, no text.`,
      mascotMimeType: 'image/svg+xml',
    };

    const customLogoPath = resolve(process.cwd(), 'assets', 'swarmship-logo.png');
    let imageBuffer: Buffer;
    if (existsSync(customLogoPath)) {
      imageBuffer = readFileSync(customLogoPath);
      concept.mascotMimeType = 'image/png';
    } else {
      const mascot = await this.llm.generateMascot({
        name: concept.name,
        symbol: concept.symbol,
        prompt: concept.mascotPrompt,
      });
      imageBuffer = mascot.buffer;
      concept.mascotMimeType = mascot.mimeType;
      concept.mascotSvg = mascot.svg;
      concept.mascotBase64 = mascot.base64;
    }

    const devBuySol = options?.devBuySol ?? 0;
    const result = await this.pumpClient.deployToken({
      concept,
      imageBuffer,
      quoteMint: null,
      devBuySol,
      gatekeeperScore: 100,
      isMother: true,
    });

    this.store.update((draft) => {
      draft.shippedTokens = [result.token, ...draft.shippedTokens];
    });

    const msg = `${modeLabel} mother token ready: ${result.token.name} ($${result.token.symbol}) — mint ${result.token.mint}`;
    this.store.setAgentStatus('shipyard', 'ok', msg);
    this.store.emitEvent('shipyard', 'success', msg, {
      isMother: true,
      mint: result.token.mint,
      signature: result.token.signature,
      dryRun: result.token.dryRun,
      feeSplit: `${devPct}/${agentPct}`,
      agentWalletLabel: this.config.agentWalletLabel,
      devWalletLabel: this.config.devWalletLabel,
      feeSharingProgram: result.feeSharingSpec.programId,
    });

    const treasury = await this.treasury.run();
    return { token: result.token, feeSharingSpec: result.feeSharingSpec, treasury };
  }
}
