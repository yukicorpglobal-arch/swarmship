export const PUMP_PROGRAM_ID = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const PUMP_FEES_PROGRAM_ID = 'pfeecUb2rBoZQddahu8RPgtLKvmjSLKCJ3oWgDF347d';
export const SOLSCAN_BASE_URL = 'https://solscan.io';
export const PUMPFUN_BASE_URL = 'https://pump.fun';
export const ESTIMATED_DEPLOY_NETWORK_FEE_SOL = 0.025;

export function solscanAccountUrl(pubkey: string): string {
  return `${SOLSCAN_BASE_URL}/account/${pubkey}`;
}

export function solscanTxUrl(signature: string): string {
  return `${SOLSCAN_BASE_URL}/tx/${signature}`;
}

export function pumpFunCoinUrl(mint: string): string {
  return `${PUMPFUN_BASE_URL}/coin/${mint}`;
}
