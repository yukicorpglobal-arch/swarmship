import type {
  GatekeeperVerdict,
  ShippedToken,
  StateStore,
  SwarmConfig,
} from '@swarmship/core';
import { clampTweetText, type XClient } from '@swarmship/social';

export class HeraldAgent {
  constructor(
    private readonly config: SwarmConfig,
    private readonly xClient: XClient,
    private readonly store: StateStore
  ) {}

  async run(
    deployedToken: ShippedToken | null,
    verdict: GatekeeperVerdict
  ): Promise<{
    ok: boolean;
    dryRun: boolean;
    skipped?: boolean;
    reason?: string;
    tweetId?: string;
    text?: string;
  }> {
    this.store.setAgentStatus('herald', 'running', 'Drafting transparent X update...');

    const devPct = this.config.devFeeShareBps / 100;
    const agentPct = this.config.agentFeeShareBps / 100;

    let draftText: string;
    if (deployedToken) {
      const modeTag = deployedToken.dryRun ? '[DRY-RUN] ' : '';
      draftText = clampTweetText(
        `${modeTag}[Shipyard] Launched ${deployedToken.name} ($${deployedToken.symbol}) — Gatekeeper ${deployedToken.gatekeeperScore}/100. ` +
          `Cap: ${this.config.maxChildLaunchesPerDay}/day. Creator fees split ${devPct}% dev / ${agentPct}% agent ops. ` +
          `Tx: ${deployedToken.solscanUrl}`
      );
    } else {
      draftText = clampTweetText(
        `[Gatekeeper] Cycle complete — no token deployed. Reason: ${verdict.reasons[0] ?? 'Anti-spam guardrail active.'} ` +
          `Quality over spam. 70/30 open-source colony.`
      );
    }

    const ledger = this.store.getState().ledger;
    const result = await this.xClient.postTweet(draftText, ledger);

    this.store.update((draft) => {
      draft.ledger = result.updatedLedger;
    });

    if (result.skipped) {
      this.store.setAgentStatus('herald', 'blocked', result.reason ?? 'X rate cap reached.');
      this.store.emitEvent('herald', 'warn', `Herald skipped post: ${result.reason}`);
    } else if (result.ok) {
      const label = result.dryRun ? 'Simulated X post' : 'Published X post';
      this.store.setAgentStatus('herald', 'ok', `${label}: ${result.tweetId}`);
      this.store.emitEvent('herald', 'info', `${label} (${result.tweetId})`, {
        text: result.text,
        dryRun: result.dryRun,
      });
    } else {
      this.store.setAgentStatus('herald', 'error', result.reason ?? 'X post failed.');
      this.store.emitEvent('herald', 'error', `Herald failed: ${result.reason}`);
    }

    return {
      ok: result.ok,
      dryRun: result.dryRun,
      skipped: result.skipped,
      reason: result.reason,
      tweetId: result.tweetId,
      text: result.text,
    };
  }
}
