import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from '@solana/web3.js';
import { randomUUID } from 'node:crypto';
import type { ShipConcept, ShippedToken, SwarmConfig } from '@swarmship/core';
import {
  ESTIMATED_DEPLOY_NETWORK_FEE_SOL,
  pumpFunCoinUrl,
  solscanTxUrl,
} from './constants.js';
import { buildFeeSharingSpec, computeFeeSplit, type FeeSharingSpec } from './feeSharing.js';
import { uploadMetadataToIpfs } from './ipfs.js';
import { assertValidPublicKey, WalletManager } from './wallet.js';

export interface DeployTokenInput {
  concept: ShipConcept;
  imageBuffer: Buffer;
  quoteMint?: string | null;
  devBuySol?: number;
  gatekeeperScore: number;
  isMother?: boolean;
}

export interface DeployTokenResult {
  token: ShippedToken;
  feeSharingSpec: FeeSharingSpec;
}

export interface ClaimCreatorFeesResult {
  claimed: boolean;
  dryRun: boolean;
  reason?: string;
  claimedSol: number;
  devShareSol: number;
  holderRewardsSol: number;
  agentShareSol: number;
  signature: string | null;
  devTransferSignature?: string | null;
}

export class PumpGuardrailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PumpGuardrailError';
  }
}

export class PumpClient {
  private readonly walletManager: WalletManager;

  constructor(private readonly config: SwarmConfig, walletManager?: WalletManager) {
    this.walletManager = walletManager ?? new WalletManager(config);
  }

  async deployToken(input: DeployTokenInput): Promise<DeployTokenResult> {
    const devBuySol = input.devBuySol ?? 0;
    if (devBuySol < 0) {
      throw new PumpGuardrailError('devBuySol cannot be negative.');
    }
    if (devBuySol > this.config.maxSolPerLaunch) {
      throw new PumpGuardrailError(
        `devBuySol (${devBuySol} SOL) exceeds MAX_SOL_PER_LAUNCH (${this.config.maxSolPerLaunch} SOL).`
      );
    }

    const quoteMint = input.quoteMint ?? this.config.motherMint;
    if (quoteMint) {
      assertValidPublicKey(quoteMint, 'quoteMint');
    }

    const feeSharingSpec = buildFeeSharingSpec(this.config);
    const nowIso = new Date().toISOString();

    if (this.config.dryRun) {
      const simulatedMint = Keypair.generate().publicKey.toBase58();
      const simulatedSig = `dryrun-${randomUUID().replace(/-/g, '')}`;
      const ipfs = await uploadMetadataToIpfs(input.concept, input.imageBuffer, this.config);

      return {
        token: {
          id: randomUUID(),
          name: input.concept.name,
          symbol: input.concept.symbol,
          mint: simulatedMint,
          quoteMint: quoteMint ?? null,
          description: input.concept.description,
          signature: simulatedSig,
          metadataUri: ipfs.metadataUri,
          dryRun: true,
          isMother: Boolean(input.isMother),
          estimatedCostSol: Number((ESTIMATED_DEPLOY_NETWORK_FEE_SOL + devBuySol).toFixed(4)),
          devBuySol,
          gatekeeperScore: input.gatekeeperScore,
          launchedAt: nowIso,
          solscanUrl: solscanTxUrl(simulatedSig),
          pumpFunUrl: pumpFunCoinUrl(simulatedMint),
          feeSplit: {
            devBps: this.config.devFeeShareBps,
            holderBps: this.config.holderRewardsBps,
            agentBps: this.config.agentFeeShareBps,
          },
        },
        feeSharingSpec,
      };
    }

    // Live Mainnet path: local signing ONLY (private key never leaves this machine)
    const signer = this.walletManager.loadSignerForMainnet();
    const mintKeypair = Keypair.generate();
    const ipfs = await uploadMetadataToIpfs(input.concept, input.imageBuffer, this.config);

    const payload: Record<string, unknown> = {
      publicKey: signer.publicKey.toBase58(),
      action: 'create',
      tokenMetadata: {
        name: input.concept.name,
        symbol: input.concept.symbol,
        uri: ipfs.metadataUri,
      },
      mint: mintKeypair.publicKey.toBase58(),
      denominatedInSol: 'true',
      amount: devBuySol,
      slippage: 10,
      priorityFee: 0.0005,
      pool: 'pump',
    };
    if (quoteMint) {
      payload.quoteMint = quoteMint;
    }

    const buildRes = await fetch(this.config.pumpPortalApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!buildRes.ok) {
      throw new Error(
        `PumpPortal local tx build failed (${buildRes.status}): ${await buildRes.text()}`
      );
    }

    const txBytes = new Uint8Array(await buildRes.arrayBuffer());
    const tx = VersionedTransaction.deserialize(txBytes);
    tx.sign([mintKeypair, signer]);

    const connection = this.walletManager.getConnection();
    const sim = await connection.simulateTransaction(tx, { sigVerify: true });
    if (sim.value.err) {
      throw new Error(`Mainnet transaction simulation failed: ${JSON.stringify(sim.value.err)}`);
    }

    const signature = await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      maxRetries: 3,
    });
    await connection.confirmTransaction(signature, 'confirmed');

    const mintAddress = mintKeypair.publicKey.toBase58();
    return {
      token: {
        id: randomUUID(),
        name: input.concept.name,
        symbol: input.concept.symbol,
        mint: mintAddress,
        quoteMint: quoteMint ?? null,
        description: input.concept.description,
        signature,
        metadataUri: ipfs.metadataUri,
        dryRun: false,
        isMother: Boolean(input.isMother),
        estimatedCostSol: Number((ESTIMATED_DEPLOY_NETWORK_FEE_SOL + devBuySol).toFixed(4)),
        devBuySol,
        gatekeeperScore: input.gatekeeperScore,
        launchedAt: nowIso,
        solscanUrl: solscanTxUrl(signature),
        pumpFunUrl: pumpFunCoinUrl(mintAddress),
        feeSplit: {
          devBps: this.config.devFeeShareBps,
          holderBps: this.config.holderRewardsBps,
          agentBps: this.config.agentFeeShareBps,
        },
      },
      feeSharingSpec,
    };
  }

  async claimCreatorFees(params: {
    currentClaimableSol: number;
  }): Promise<ClaimCreatorFeesResult> {
    const claimable = Math.max(0, params.currentClaimableSol);
    if (claimable < this.config.feeClaimMinSol) {
      return {
        claimed: false,
        dryRun: this.config.dryRun,
        reason: `Claimable fees (${claimable.toFixed(4)} SOL) below FEE_CLAIM_MIN_SOL (${this.config.feeClaimMinSol} SOL). Skipping to save gas.`,
        claimedSol: 0,
        devShareSol: 0,
        holderRewardsSol: 0,
        agentShareSol: 0,
        signature: null,
        devTransferSignature: null,
      };
    }

    const split = computeFeeSplit(
      claimable,
      this.config.devFeeShareBps,
      this.config.holderRewardsBps,
      this.config.agentFeeShareBps
    );

    if (this.config.dryRun) {
      return {
        claimed: true,
        dryRun: true,
        claimedSol: claimable,
        devShareSol: split.devShareSol,
        holderRewardsSol: split.holderRewardsSol,
        agentShareSol: split.agentShareSol,
        signature: `dryrun-claim-${randomUUID().replace(/-/g, '')}`,
        devTransferSignature: `dryrun-devxfer-${randomUUID().replace(/-/g, '')}`,
      };
    }

    const signer = this.walletManager.loadSignerForMainnet();
    const buildRes = await fetch(this.config.pumpPortalApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        publicKey: signer.publicKey.toBase58(),
        action: 'collectCreatorFee',
        priorityFee: 0.0001,
      }),
    });
    if (!buildRes.ok) {
      throw new Error(
        `PumpPortal fee claim build failed (${buildRes.status}): ${await buildRes.text()}`
      );
    }

    const txBytes = new Uint8Array(await buildRes.arrayBuffer());
    const tx = VersionedTransaction.deserialize(txBytes);
    tx.sign([signer]);

    const connection = this.walletManager.getConnection();
    const sim = await connection.simulateTransaction(tx, { sigVerify: true });
    if (sim.value.err) {
      throw new Error(`Fee claim simulation failed: ${JSON.stringify(sim.value.err)}`);
    }

    const signature = await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      maxRetries: 3,
    });
    await connection.confirmTransaction(signature, 'confirmed');

    // Automatically forward the 70% dev share directly on-chain to FeeSciame
    let devTransferSignature: string | null = null;
    if (this.config.devFeePublicKey && split.devShareSol > 0.001) {
      const devPubkey = new PublicKey(this.config.devFeePublicKey);
      const lamports = Math.floor(split.devShareSol * LAMPORTS_PER_SOL);
      const { blockhash, lastValidBlockHeight } =
        await connection.getLatestBlockhash('confirmed');
      const xferTx = new Transaction({
        feePayer: signer.publicKey,
        blockhash,
        lastValidBlockHeight,
      }).add(
        SystemProgram.transfer({
          fromPubkey: signer.publicKey,
          toPubkey: devPubkey,
          lamports,
        })
      );
      xferTx.sign(signer);
      devTransferSignature = await connection.sendRawTransaction(xferTx.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
      });
      await connection.confirmTransaction(devTransferSignature, 'confirmed');
    }

    return {
      claimed: true,
      dryRun: false,
      claimedSol: claimable,
      devShareSol: split.devShareSol,
      holderRewardsSol: split.holderRewardsSol,
      agentShareSol: split.agentShareSol,
      signature,
      devTransferSignature,
    };
  }
}
