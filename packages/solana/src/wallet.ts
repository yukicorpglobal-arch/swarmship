import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import type { SwarmConfig } from '@swarmship/core';

export class WalletCustodyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WalletCustodyError';
  }
}

export function assertValidPublicKey(address: string, label = 'wallet'): PublicKey {
  try {
    return new PublicKey(address);
  } catch {
    throw new WalletCustodyError(`Invalid Solana public key for ${label}: "${address}"`);
  }
}

export class WalletManager {
  private readonly connection: Connection;
  private readonly agentPubkey: PublicKey;

  constructor(private readonly config: SwarmConfig) {
    this.agentPubkey = assertValidPublicKey(
      config.agentPublicKey,
      'SWARMSHIP_AGENT_PUBLIC_KEY'
    );
    this.connection = new Connection(config.solanaRpcUrl, 'confirmed');
  }

  getConnection(): Connection {
    return this.connection;
  }

  getAgentPublicKey(): PublicKey {
    return this.agentPubkey;
  }

  getAgentAddress(): string {
    return this.agentPubkey.toBase58();
  }

  loadSignerForMainnet(): Keypair {
    if (this.config.dryRun) {
      throw new WalletCustodyError(
        'Refusing to decode private key while DRY_RUN=true. Keep private keys offline in dry-run mode.'
      );
    }
    if (!this.config.agentPrivateKey) {
      throw new WalletCustodyError(
        'SWARMSHIP_AGENT_PRIVATE_KEY is missing in local environment.'
      );
    }
    let secretKey: Uint8Array;
    try {
      secretKey = bs58.decode(this.config.agentPrivateKey);
    } catch {
      throw new WalletCustodyError(
        'SWARMSHIP_AGENT_PRIVATE_KEY is not valid base58.'
      );
    }
    let keypair: Keypair;
    try {
      keypair = Keypair.fromSecretKey(secretKey);
    } catch {
      throw new WalletCustodyError(
        'SWARMSHIP_AGENT_PRIVATE_KEY could not construct a valid Ed25519 Solana keypair.'
      );
    }
    const derived = keypair.publicKey.toBase58();
    const expected = this.agentPubkey.toBase58();
    if (derived !== expected) {
      throw new WalletCustodyError(
        `Public key lock triggered! Private key derives ${derived}, which does NOT match SWARMSHIP_AGENT_PUBLIC_KEY (${expected}). Aborting.`
      );
    }
    return keypair;
  }

  async getSolBalance(
    pubkey: string = this.getAgentAddress()
  ): Promise<{ balanceSol: number | null; rpcReachable: boolean; error?: string }> {
    const pk = assertValidPublicKey(pubkey);
    try {
      const lamports = await this.connection.getBalance(pk, 'confirmed');
      return {
        balanceSol: Number((lamports / LAMPORTS_PER_SOL).toFixed(6)),
        rpcReachable: true,
      };
    } catch (error) {
      return {
        balanceSol: null,
        rpcReachable: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
