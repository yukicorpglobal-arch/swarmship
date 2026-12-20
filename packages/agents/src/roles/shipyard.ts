import type {
  GatekeeperVerdict,
  ShipConcept,
  ShippedToken,
  StateStore,
  SwarmConfig,
} from '@swarmship/core';
import { PumpClient } from '@swarmship/solana';

export class ShipyardAgent {
  constructor(
    private readonly config: SwarmConfig,
    private readonly pumpClient: PumpClient,
    private readonly store: StateStore
  ) {}

  async run(
    concept: ShipConcept,
    imageBuffer: Buffer,
    verdict: GatekeeperVerdict
  ): Promise<ShippedToken | null> {
    if (!verdict.approved) {
      this.store.setAgentStatus(
        'shipyard',
        'idle',
        `No launch executed: Gatekeeper blocked $${concept.symbol}.`
      );
      return null;
    }

    const modeLabel = this.config.dryRun ? 'DRY-RUN' : 'MAINNET';
    this.store.setAgentStatus(
      'shipyard',
      'running',
      `Preparing ${modeLabel} launch for $${concept.symbol}...`
    );

    const devBuySol = this.config.dryRun ? Math.min(0.01, this.config.maxSolPerLaunch) : 0;

    const result = await this.pumpClient.deployToken({
      concept,
      imageBuffer,
      quoteMint: this.config.motherMint,
      devBuySol,
      gatekeeperScore: verdict.score,
      isMother: false,
    });

    this.store.update((draft) => {
      draft.shippedTokens = [result.token, ...draft.shippedTokens];
    });

    const msg = `${modeLabel} launched ${result.token.name} ($${result.token.symbol}) — est. ${result.token.estimatedCostSol} SOL`;
    this.store.setAgentStatus('shipyard', 'ok', msg);
    this.store.emitEvent('shipyard', 'success', msg, {
      mint: result.token.mint,
      signature: result.token.signature,
      dryRun: result.token.dryRun,
      feeDisclosure: result.feeSharingSpec.disclosure,
      solscanUrl: result.token.solscanUrl,
    });

    return result.token;
  }
}
