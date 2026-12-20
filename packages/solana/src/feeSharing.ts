import type { FeeShareRecipient, SwarmConfig } from '@swarmship/core';
import { PUMP_FEES_PROGRAM_ID, solscanAccountUrl } from './constants.js';
import { assertValidPublicKey } from './wallet.js';

export interface FeeSharingSpec {
  programId: string;
  instruction: 'create_fee_sharing_config';
  totalBps: number;
  recipients: FeeShareRecipient[];
  verificationUrls: {
    program: string;
    agentWallet: string;
    devWallet: string | null;
  };
  readyForMainnet: boolean;
  disclosure: string;
}

export class FeeSharingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeeSharingError';
  }
}

export function computeFeeSplit(
  amountSol: number,
  devBps: number,
  holderBps: number,
  agentBps: number
): { devShareSol: number; holderRewardsSol: number; agentShareSol: number } {
  const total = devBps + holderBps + agentBps;
  if (total !== 10000) {
    throw new FeeSharingError(`Fee split BPS must sum to 10000 (got ${total}).`);
  }
  const safeAmount = Math.max(0, amountSol);
  const devShareSol = Number(((safeAmount * devBps) / 10000).toFixed(6));
  const holderRewardsSol = Number(((safeAmount * holderBps) / 10000).toFixed(6));
  const agentShareSol = Number((safeAmount - devShareSol - holderRewardsSol).toFixed(6));
  return { devShareSol, holderRewardsSol, agentShareSol };
}

export function buildFeeSharingSpec(
  config: Pick<
    SwarmConfig,
    | 'agentPublicKey'
    | 'devFeePublicKey'
    | 'devFeeShareBps'
    | 'holderRewardsBps'
    | 'agentFeeShareBps'
    | 'dryRun'
  >
): FeeSharingSpec {
  assertValidPublicKey(config.agentPublicKey, 'SWARMSHIP_AGENT_PUBLIC_KEY');

  const totalBps =
    config.devFeeShareBps + config.holderRewardsBps + config.agentFeeShareBps;
  if (
    config.devFeeShareBps < 0 ||
    config.holderRewardsBps < 0 ||
    config.agentFeeShareBps < 0 ||
    totalBps !== 10000
  ) {
    throw new FeeSharingError(
      `Invalid fee sharing split: ${config.devFeeShareBps} + ${config.holderRewardsBps} + ${config.agentFeeShareBps} = ${totalBps} (expected 10000).`
    );
  }

  let devAddress = config.devFeePublicKey;
  let readyForMainnet = false;

  if (devAddress) {
    assertValidPublicKey(devAddress, 'SWARMSHIP_DEV_FEE_PUBLIC_KEY');
    if (devAddress === config.agentPublicKey) {
      throw new FeeSharingError(
        'Dev payout wallet must be distinct from the agent operational wallet.'
      );
    }
    readyForMainnet = true;
  } else if (!config.dryRun) {
    throw new FeeSharingError(
      'SWARMSHIP_DEV_FEE_PUBLIC_KEY is required in mainnet mode to configure automated 70/20/10 fee forwarding.'
    );
  } else {
    devAddress = 'PENDING_DEV_WALLET_CONFIG';
  }

  const devPercent = config.devFeeShareBps / 100;
  const holderPercent = config.holderRewardsBps / 100;
  const agentPercent = config.agentFeeShareBps / 100;

  return {
    programId: PUMP_FEES_PROGRAM_ID,
    instruction: 'create_fee_sharing_config',
    totalBps,
    recipients: [
      {
        label: 'FeeSciame (Developer payout wallet)',
        address: devAddress,
        bps: config.devFeeShareBps,
        percent: devPercent,
      },
      {
        label: 'Holder Rewards Reserve (distributed to $SSHIP holders >= 0.5 SOL)',
        address: config.agentPublicKey,
        bps: config.holderRewardsBps,
        percent: holderPercent,
      },
      {
        label: 'Sciame (Agent gas & AI operations)',
        address: config.agentPublicKey,
        bps: config.agentFeeShareBps,
        percent: agentPercent,
      },
    ],
    verificationUrls: {
      program: solscanAccountUrl(PUMP_FEES_PROGRAM_ID),
      agentWallet: solscanAccountUrl(config.agentPublicKey),
      devWallet: readyForMainnet ? solscanAccountUrl(devAddress) : null,
    },
    readyForMainnet,
    disclosure: `Creator fees split ${devPercent}% FeeSciame / ${holderPercent}% $SSHIP Holder Rewards / ${agentPercent}% Sciame ops (automated on claim).`,
  };
}
