/**
 * 100% OFFLINE seed phrase -> Solana Base58 private key importer for SwarmShip.
 * - Makes ZERO network calls.
 * - Never prints your seed phrase or private key to the terminal.
 * - Automatically finds the exact Phantom derivation path matching SWARMSHIP_AGENT_PUBLIC_KEY.
 * - Writes SWARMSHIP_AGENT_PRIVATE_KEY directly into your local gitignored `.env`.
 */
import { createHmac, pbkdf2Sync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';

const HARDENED_OFFSET = 0x80000000;

export function mnemonicToSeed(mnemonic: string, passphrase = ''): Buffer {
  const normalizedMnemonic = mnemonic.trim().normalize('NFKD').replace(/\s+/g, ' ');
  const salt = `mnemonic${passphrase.normalize('NFKD')}`;
  return pbkdf2Sync(normalizedMnemonic, salt, 2048, 64, 'sha512');
}

export function deriveEd25519Path(seed: Buffer, path: string): Buffer {
  let digest = createHmac('sha512', 'ed25519 seed').update(seed).digest();
  let key = digest.subarray(0, 32);
  let chainCode = digest.subarray(32, 64);

  const segments = path
    .replace(/^m\/?/, '')
    .split('/')
    .filter(Boolean);

  for (const segment of segments) {
    const clean = segment.replace(/'$/, '');
    const index = Number.parseInt(clean, 10);
    if (!Number.isInteger(index) || index < 0) {
      throw new Error(`Invalid derivation path segment: ${segment}`);
    }
    const indexBuf = Buffer.alloc(4);
    indexBuf.writeUInt32BE((index + HARDENED_OFFSET) >>> 0, 0);
    const data = Buffer.concat([Buffer.from([0x00]), key, indexBuf]);
    digest = createHmac('sha512', chainCode).update(data).digest();
    key = digest.subarray(0, 32);
    chainCode = digest.subarray(32, 64);
  }

  return Buffer.from(key);
}

export function findMatchingKeypair(
  mnemonic: string,
  expectedPublicKey: string,
  passphrase = ''
): { keypair: Keypair; path: string } | null {
  const seed = mnemonicToSeed(mnemonic, passphrase);

  const candidatePaths: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    candidatePaths.push(`m/44'/501'/${i}'/0'`);
  }
  for (let i = 0; i < 20; i += 1) {
    candidatePaths.push(`m/44'/501'/${i}'`);
  }
  for (let i = 0; i < 10; i += 1) {
    candidatePaths.push(`m/44'/501'/0'/0'/${i}'`);
  }

  for (const path of candidatePaths) {
    const derivedSeed = deriveEd25519Path(seed, path);
    const kp = Keypair.fromSeed(derivedSeed);
    if (kp.publicKey.toBase58() === expectedPublicKey) {
      return { keypair: kp, path };
    }
  }

  // Fallback: direct 32-byte root seed (legacy Sollet/CLI style)
  const rootKp = Keypair.fromSeed(seed.subarray(0, 32));
  if (rootKp.publicKey.toBase58() === expectedPublicKey) {
    return { keypair: rootKp, path: 'root-seed-32' };
  }

  return null;
}

async function main(): Promise<void> {
  const envPath = resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) {
    console.error('Errore: file .env non trovato nella cartella corrente.');
    process.exit(1);
  }

  const envContent = readFileSync(envPath, 'utf8');
  const match = envContent.match(/^SWARMSHIP_AGENT_PUBLIC_KEY=(.+)$/m);
  const expectedPubkey = match?.[1]?.trim();
  if (!expectedPubkey) {
    console.error('Errore: SWARMSHIP_AGENT_PUBLIC_KEY mancante nel .env.');
    process.exit(1);
  }

  console.log('=== SwarmShip Offline Seed Importer (100% locale, zero rete) ===');
  console.log(`Target wallet (Sciame): ${expectedPubkey}`);
  console.log('Incolla le 12 o 24 parole separate da uno spazio e premi Invio.');
  console.log('(La frase e la chiave privata NON verranno mai stampate ne inviate in rete.)\n');

  const rl = createInterface({ input, output });
  try {
    const mnemonic = (await rl.question('Frase di recupero (12/24 parole): ')).trim();
    const wordCount = mnemonic.split(/\s+/).filter(Boolean).length;
    if (wordCount !== 12 && wordCount !== 24) {
      console.error(`Attenzione: rilevate ${wordCount} parole (attese 12 o 24). Riprova.`);
      process.exit(1);
    }

    const found = findMatchingKeypair(mnemonic, expectedPubkey);
    if (!found) {
      console.error(
        `Nessun account derivato da questa frase corrisponde a ${expectedPubkey}.`
      );
      console.error(
        'Controlla di aver copiato le parole giuste (in minuscolo, separate da spazio) del wallet Sciame.'
      );
      process.exit(1);
    }

    const base58Key = bs58.encode(found.keypair.secretKey);
    const updatedEnv = /^SWARMSHIP_AGENT_PRIVATE_KEY=.*$/m.test(envContent)
      ? envContent.replace(
          /^SWARMSHIP_AGENT_PRIVATE_KEY=.*$/m,
          `SWARMSHIP_AGENT_PRIVATE_KEY=${base58Key}`
        )
      : `${envContent.trimEnd()}\nSWARMSHIP_AGENT_PRIVATE_KEY=${base58Key}\n`;

    writeFileSync(envPath, updatedEnv, 'utf8');
    console.log(`\nOK! Trovato match esatto su path ${found.path}.`);
    console.log(`SWARMSHIP_AGENT_PRIVATE_KEY salvata nel tuo .env locale (chiave verificata su ${expectedPubkey}).`);
  } finally {
    rl.close();
  }
}

const isCli =
  process.argv[1] &&
  resolve(process.argv[1]).toLowerCase() ===
    resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).toLowerCase();

if (isCli) {
  main().catch((err) => {
    console.error('Errore:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
