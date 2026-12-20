import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { loadConfig } from '@swarmship/core';
import {
  PUMP_FEES_PROGRAM_ID,
  PumpClient,
  PumpGuardrailError,
  WalletCustodyError,
  WalletManager,
  buildFeeSharingSpec,
  computeFeeSplit,
} from '../src/index.js';

const PUB_AGENT = 'AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj';
const PUB_DEV = '55XZh2giaWXX3E8uPbp2YeX4M2WBonxWov8YnR7G5HMc';

describe('solana custody, fee sharing & pump client', () => {
  it('rejects invalid agent public key', () => {
    const cfg = loadConfig({ SWARMSHIP_AGENT_PUBLIC_KEY: 'not-a-valid-pubkey' });
    assert.throws(() => new WalletManager(cfg), WalletCustodyError);
  });

  it('refuses to decode private key during DRY_RUN=true', () => {
    const kp = Keypair.generate();
    const cfg = loadConfig({
      DRY_RUN: 'true',
      SWARMSHIP_AGENT_PUBLIC_KEY: kp.publicKey.toBase58(),
      SWARMSHIP_AGENT_PRIVATE_KEY: bs58.encode(kp.secretKey),
    });
    const wm = new WalletManager(cfg);
    assert.throws(() => wm.loadSignerForMainnet(), WalletCustodyError);
  });

  it('aborts if private key does not match configured public key', () => {
    const kpA = Keypair.generate();
    const kpB = Keypair.generate();
    const cfg = loadConfig({
      DRY_RUN: 'false',
      SWARMSHIP_AGENT_PUBLIC_KEY: kpA.publicKey.toBase58(),
      SWARMSHIP_AGENT_PRIVATE_KEY: bs58.encode(kpB.secretKey),
      SWARMSHIP_DEV_FEE_PUBLIC_KEY: PUB_DEV,
    });
    const wm = new WalletManager(cfg);
    assert.throws(() => wm.loadSignerForMainnet(), /Public key lock triggered/);
  });

  it('builds exact 7000/2000/1000 BPS automated fee sharing spec', () => {
    const cfg = loadConfig({
      SWARMSHIP_AGENT_PUBLIC_KEY: PUB_AGENT,
      SWARMSHIP_DEV_FEE_PUBLIC_KEY: PUB_DEV,
      DEV_FEE_SHARE_BPS: '7000',
      HOLDER_REWARDS_BPS: '2000',
      AGENT_FEE_SHARE_BPS: '1000',
    });
    const spec = buildFeeSharingSpec(cfg);
    assert.equal(spec.programId, PUMP_FEES_PROGRAM_ID);
    assert.equal(spec.totalBps, 10000);
    assert.equal(spec.readyForMainnet, true);
    assert.equal(spec.recipients[0]?.bps, 7000);
    assert.equal(spec.recipients[0]?.address, PUB_DEV);
    assert.equal(spec.recipients[1]?.bps, 2000);
    assert.equal(spec.recipients[2]?.bps, 1000);
    assert.equal(spec.recipients[2]?.address, PUB_AGENT);

    const split = computeFeeSplit(0.1, 7000, 2000, 1000);
    assert.equal(split.devShareSol, 0.07);
    assert.equal(split.holderRewardsSol, 0.02);
    assert.equal(split.agentShareSol, 0.01);
  });

  it('enforces MAX_SOL_PER_LAUNCH and FEE_CLAIM_MIN_SOL threshold', async () => {
    const cfg = loadConfig({
      DRY_RUN: 'true',
      MAX_SOL_PER_LAUNCH: '0.05',
      FEE_CLAIM_MIN_SOL: '0.05',
    });
    const client = new PumpClient(cfg);

    await assert.rejects(
      () =>
        client.deployToken({
          concept: {
            name: 'Too Expensive',
            symbol: 'EXP',
            description: 'Exceeds max dev buy',
            launchAngle: 'Angle',
            rationale: 'Test',
            sourceSignalTitle: 'Signal',
            mascotPrompt: 'Prompt',
            mascotMimeType: 'image/svg+xml',
          },
          imageBuffer: Buffer.from('<svg></svg>'),
          devBuySol: 0.2,
          gatekeeperScore: 80,
        }),
      PumpGuardrailError
    );

    const skipped = await client.claimCreatorFees({ currentClaimableSol: 0.04 });
    assert.equal(skipped.claimed, false);
    assert.match(skipped.reason ?? '', /below FEE_CLAIM_MIN_SOL/);

    const claimed = await client.claimCreatorFees({ currentClaimableSol: 0.06 });
    assert.equal(claimed.claimed, true);
    assert.equal(claimed.dryRun, true);
    assert.equal(claimed.devShareSol, 0.042);
    assert.equal(claimed.holderRewardsSol, 0.012);
    assert.equal(claimed.agentShareSol, 0.006);
  });
});
