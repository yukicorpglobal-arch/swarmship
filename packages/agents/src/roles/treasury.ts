import { randomUUID } from 'node:crypto';
import type { StateStore, SwarmConfig, TreasurySnapshot } from '@swarmship/core';
import { PumpClient, WalletManager } from '@swarmship/solana';

export class TreasuryAgent {
  constructor(
    private readonly config: SwarmConfig,
    private readonly walletManager: WalletManager,
    private readonly pumpClient: PumpClient,
    private readonly store: StateStore
  ) {}

  async run(options?: { simulatedClaimableSol?: number }): Promise<TreasurySnapshot> {
    this.store.setAgentStatus(
      'treasury',
      'running',
      `Checking balance of ${this.config.agentPublicKey.slice(0, 6)}...`
    );

    const balanceCheck = await this.walletManager.getSolBalance(this.config.agentPublicKey);
    const claimableSol = options?.simulatedClaimableSol ?? 0;
    const nowIso = new Date().toISOString();

    const claimResult = await this.pumpClient.claimCreatorFees({
      currentClaimableSol: claimableSol,
    });

    let updatedSnapshot!: TreasurySnapshot;
    this.store.update((draft) => {
      if (claimResult.claimed && claimResult.signature) {
        draft.claims = [
          {
            id: randomUUID(),
            timestamp: nowIso,
            dryRun: claimResult.dryRun,
            claimedSol: claimResult.claimedSol,
            devShareSol: claimResult.devShareSol,
            holderRewardsSol: claimResult.holderRewardsSol,
            agentShareSol: claimResult.agentShareSol,
            signature: claimResult.signature,
            devTransferSignature: claimResult.devTransferSignature,
          },
          ...draft.claims,
        ].slice(0, 100);
        draft.treasury.totalClaimedSol = Number(
          (draft.treasury.totalClaimedSol + claimResult.claimedSol).toFixed(6)
        );
        draft.treasury.totalDevShareSol = Number(
          (draft.treasury.totalDevShareSol + claimResult.devShareSol).toFixed(6)
        );
        draft.treasury.totalHolderRewardsSol = Number(
          ((draft.treasury.totalHolderRewardsSol ?? 0) + claimResult.holderRewardsSol).toFixed(6)
        );
        draft.treasury.totalAgentShareSol = Number(
          (draft.treasury.totalAgentShareSol + claimResult.agentShareSol).toFixed(6)
        );
        draft.treasury.lastClaimAt = nowIso;
      }

      const balText = balanceCheck.rpcReachable
        ? `Live balance: ${balanceCheck.balanceSol} SOL`
        : `RPC offline/unreachable (${balanceCheck.error ?? 'network unavailable'})`;
      const claimText = claimResult.claimed
        ? `Claimed ${claimResult.claimedSol} SOL (${claimResult.devShareSol} FeeSciame / ${claimResult.holderRewardsSol} Holders / ${claimResult.agentShareSol} Sciame)`
        : claimResult.reason ?? 'No claim executed.';

      draft.treasury = {
        ...draft.treasury,
        agentPublicKey: this.config.agentPublicKey,
        balanceSol: balanceCheck.balanceSol,
        claimableSol,
        lastCheckedAt: nowIso,
        rpcReachable: balanceCheck.rpcReachable,
        note: `${balText} · ${claimText}`,
      };
      updatedSnapshot = draft.treasury;
    });

    this.store.setAgentStatus('treasury', 'ok', updatedSnapshot.note);
    this.store.emitEvent(
      'treasury',
      claimResult.claimed ? 'success' : 'info',
      updatedSnapshot.note,
      {
        balanceSol: balanceCheck.balanceSol,
        rpcReachable: balanceCheck.rpcReachable,
        claimed: claimResult.claimed,
      }
    );

    return updatedSnapshot;
  }
}
