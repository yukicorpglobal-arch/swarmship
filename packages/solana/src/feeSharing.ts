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
  agentBps: number
): { devShareSol: number; agentShareSol: number } {
  if (devBps + agentBps !== 10000) {
    throw new FeeSharingError(`Fee split BPS must sum to 10000 (got ${devBps + agentBps}).`);
  }
  const safeAmount = Math.max(0, amountSol);
  const devShareSol = Number(((safeAmount * devBps) / 10000).toFixed(6));
  const agentShareSol = Number((safeAmount - devShareSol).toFixed(6));
  return { devShareSol, agentShareSol };
}

export function buildFeeSharingSpec(
  config: Pick<
    SwarmConfig,
    'agentPublicKey' | 'devFeePublicKey' | 'devFeeShareBps' | 'agentFeeShareBps' | 'dryRun'
  >
): FeeSharingSpec {
  assertValidPublicKey(config.agentPublicKey, 'SWARMSHIP_AGENT_PUBLIC_KEY');

  const totalBps = config.devFeeShareBps + config.agentFeeShareBps;
  if (config.devFeeShareBps < 0 || config.agentFeeShareBps < 0 || totalBps !== 10000) {
    throw new FeeSharingError(
      `Invalid fee sharing split: ${config.devFeeShareBps} + ${config.agentFeeShareBps} = ${totalBps} (expected 10000).`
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
      'SWARMSHIP_DEV_FEE_PUBLIC_KEY is required in mainnet mode to configure on-chain 70/30 Creator Fee Sharing.'
    );
  } else {
    devAddress = 'PENDING_DEV_WALLET_CONFIG';
  }

  const devPercent = config.devFeeShareBps / 100;
  const agentPercent = config.agentFeeShareBps / 100;

  return {
    programId: PUMP_FEES_PROGRAM_ID,
    instruction: 'create_fee_sharing_config',
    totalBps,
    recipients: [
      {
        label: 'Developer payout wallet',
        address: devAddress,
        bps: config.devFeeShareBps,
        percent: devPercent,
      },
      {
        label: 'SwarmShip agent operational wallet',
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
    disclosure: `Creator fees split ${devPercent}% dev / ${agentPercent}% agent ops on-chain via Pump Fees (${PUMP_FEES_PROGRAM_ID}).`,
  };
}
