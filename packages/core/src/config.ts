import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PublicSwarmConfig, SwarmConfig } from './types.js';

export const DEFAULT_AGENT_PUBLIC_KEY =
  'AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function parseDotEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function readEnvFile(envPath: string): Record<string, string> {
  if (!existsSync(envPath)) return {};
  return parseDotEnv(readFileSync(envPath, 'utf8'));
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  throw new ConfigError(`Invalid boolean value: "${value}"`);
}

function parseNum(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new ConfigError(`Invalid numeric value for ${name}: "${value}"`);
  }
  return parsed;
}

function optionalStr(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function loadConfig(
  envOverride?: Record<string, string | undefined>,
  options?: { envFilePath?: string }
): SwarmConfig {
  const fileEnv = envOverride
    ? {}
    : readEnvFile(options?.envFilePath ?? resolve(process.cwd(), '.env'));
  const source: Record<string, string | undefined> = envOverride ?? {
    ...fileEnv,
    ...process.env,
  };

  const config: SwarmConfig = {
    dryRun: parseBool(source.DRY_RUN, true),
    tradingEnabled: parseBool(source.TRADING_ENABLED, false),
    tokenName: optionalStr(source.SWARMSHIP_TOKEN_NAME) ?? 'SwarmShip',
    tokenSymbol: (optionalStr(source.SWARMSHIP_TOKEN_SYMBOL) ?? 'SSHIP').toUpperCase(),
    motherMint: optionalStr(source.SWARMSHIP_MOTHER_MINT),
    agentWalletLabel: optionalStr(source.SWARMSHIP_AGENT_LABEL) ?? 'Sciame',
    devWalletLabel: optionalStr(source.SWARMSHIP_DEV_LABEL) ?? 'FeeSciame',
    agentPublicKey:
      optionalStr(source.SWARMSHIP_AGENT_PUBLIC_KEY) ?? DEFAULT_AGENT_PUBLIC_KEY,
    agentPrivateKey: optionalStr(source.SWARMSHIP_AGENT_PRIVATE_KEY),
    devFeePublicKey: optionalStr(source.SWARMSHIP_DEV_FEE_PUBLIC_KEY),
    devFeeShareBps: Math.trunc(parseNum('DEV_FEE_SHARE_BPS', source.DEV_FEE_SHARE_BPS, 7000)),
    holderRewardsBps: Math.trunc(
      parseNum('HOLDER_REWARDS_BPS', source.HOLDER_REWARDS_BPS, 2000)
    ),
    agentFeeShareBps: Math.trunc(
      parseNum('AGENT_FEE_SHARE_BPS', source.AGENT_FEE_SHARE_BPS, 1000)
    ),
    maxChildLaunchesPerDay: Math.trunc(
      parseNum('MAX_CHILD_LAUNCHES_PER_DAY', source.MAX_CHILD_LAUNCHES_PER_DAY, 1)
    ),
    minHoursBetweenLaunches: parseNum(
      'MIN_HOURS_BETWEEN_LAUNCHES',
      source.MIN_HOURS_BETWEEN_LAUNCHES,
      18
    ),
    schedulerIntervalMinutes: Math.trunc(
      parseNum('SCHEDULER_INTERVAL_MINUTES', source.SCHEDULER_INTERVAL_MINUTES, 30)
    ),
    maxSolPerLaunch: parseNum('MAX_SOL_PER_LAUNCH', source.MAX_SOL_PER_LAUNCH, 0.05),
    feeClaimMinSol: parseNum('FEE_CLAIM_MIN_SOL', source.FEE_CLAIM_MIN_SOL, 0.05),
    dailyAiBudgetUsd: parseNum('DAILY_AI_BUDGET_USD', source.DAILY_AI_BUDGET_USD, 0.5),
    totalProjectBudgetEur: parseNum(
      'TOTAL_PROJECT_BUDGET_EUR',
      source.TOTAL_PROJECT_BUDGET_EUR,
      50
    ),
    gatekeeperMinScore: parseNum('GATEKEEPER_MIN_SCORE', source.GATEKEEPER_MIN_SCORE, 70),
    maxXPostsPerDay: Math.trunc(parseNum('MAX_X_POSTS_PER_DAY', source.MAX_X_POSTS_PER_DAY, 6)),
    maxXPostsPerMonth: Math.trunc(
      parseNum('MAX_X_POSTS_PER_MONTH', source.MAX_X_POSTS_PER_MONTH, 450)
    ),
    enableImageGen: parseBool(source.ENABLE_IMAGE_GEN, false),
    geminiApiKey: optionalStr(source.GEMINI_API_KEY),
    geminiWorkerModel:
      optionalStr(source.GEMINI_WORKER_MODEL) ?? 'gemini-3.5-flash-lite',
    geminiGatekeeperModel:
      optionalStr(source.GEMINI_GATEKEEPER_MODEL) ?? 'gemini-4-hydrogen',
    geminiImageModel:
      optionalStr(source.GEMINI_IMAGE_MODEL) ?? 'gemini-3.1-flash-lite-image',
    solanaRpcUrl:
      optionalStr(source.SOLANA_RPC_URL) ?? 'https://api.mainnet-beta.solana.com',
    pumpPortalApiUrl:
      optionalStr(source.PUMPPORTAL_API_URL) ?? 'https://pumpportal.fun/api/trade-local',
    pinataJwt: optionalStr(source.PINATA_JWT),
    xOAuth2AccessToken: optionalStr(source.X_OAUTH2_ACCESS_TOKEN),
    xOAuth2RefreshToken: optionalStr(source.X_OAUTH2_REFRESH_TOKEN),
    xOAuth2ClientId: optionalStr(source.X_OAUTH2_CLIENT_ID),
    xOAuth2ClientSecret: optionalStr(source.X_OAUTH2_CLIENT_SECRET),
    xApiKey: optionalStr(source.X_API_KEY),
    xApiSecret: optionalStr(source.X_API_SECRET),
    xAccessToken: optionalStr(source.X_ACCESS_TOKEN),
    xAccessSecret: optionalStr(source.X_ACCESS_SECRET),
    signalFeedUrls: (source.SIGNAL_FEED_URLS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    port: Math.trunc(parseNum('PORT', source.PORT, 3456)),
    host: optionalStr(source.HOST) ?? '127.0.0.1',
    dataDir: resolve(process.cwd(), optionalStr(source.SWARMSHIP_DATA_DIR) ?? './data'),
  };

  validateConfig(config);
  return config;
}

export function validateConfig(config: SwarmConfig): void {
  if (config.devFeeShareBps < 0 || config.holderRewardsBps < 0 || config.agentFeeShareBps < 0) {
    throw new ConfigError('Fee share BPS values cannot be negative.');
  }
  const totalFeeBps =
    config.devFeeShareBps + config.holderRewardsBps + config.agentFeeShareBps;
  if (totalFeeBps !== 10000) {
    throw new ConfigError(
      `Fee share BPS must sum strictly to 10000 (got ${config.devFeeShareBps} + ${config.holderRewardsBps} + ${config.agentFeeShareBps} = ${totalFeeBps}).`
    );
  }
  if (config.maxChildLaunchesPerDay < 0 || config.maxChildLaunchesPerDay > 3) {
    throw new ConfigError(
      `MAX_CHILD_LAUNCHES_PER_DAY must be between 0 and 3 to prevent spam (got ${config.maxChildLaunchesPerDay}).`
    );
  }
  if (config.minHoursBetweenLaunches < 0) {
    throw new ConfigError('MIN_HOURS_BETWEEN_LAUNCHES cannot be negative.');
  }
  if (config.schedulerIntervalMinutes < 5) {
    throw new ConfigError(
      `SCHEDULER_INTERVAL_MINUTES must be at least 5 minutes (got ${config.schedulerIntervalMinutes}).`
    );
  }
  if (config.maxSolPerLaunch <= 0 || config.maxSolPerLaunch > 1) {
    throw new ConfigError(
      `MAX_SOL_PER_LAUNCH must be > 0 and <= 1 SOL (got ${config.maxSolPerLaunch}).`
    );
  }
  if (config.dailyAiBudgetUsd <= 0) {
    throw new ConfigError('DAILY_AI_BUDGET_USD must be greater than 0.');
  }
  if (config.feeClaimMinSol < 0.01) {
    throw new ConfigError(
      `FEE_CLAIM_MIN_SOL must be at least 0.01 SOL to avoid wasting gas (got ${config.feeClaimMinSol}).`
    );
  }
  if (config.gatekeeperMinScore < 0 || config.gatekeeperMinScore > 100) {
    throw new ConfigError('GATEKEEPER_MIN_SCORE must be between 0 and 100.');
  }
  if (config.maxXPostsPerDay < 0 || config.maxXPostsPerMonth < 0) {
    throw new ConfigError('X post limits cannot be negative.');
  }
}

export function validateMainnetConfig(config: SwarmConfig): void {
  validateConfig(config);
  if (config.dryRun) return;

  if (!config.agentPrivateKey) {
    throw new ConfigError(
      'Mainnet mode (DRY_RUN=false) requires SWARMSHIP_AGENT_PRIVATE_KEY in local .env.'
    );
  }
  if (!config.devFeePublicKey) {
    throw new ConfigError(
      'Mainnet mode (DRY_RUN=false) requires SWARMSHIP_DEV_FEE_PUBLIC_KEY for the 70% fee share.'
    );
  }
  if (config.devFeePublicKey === config.agentPublicKey) {
    throw new ConfigError(
      'SWARMSHIP_DEV_FEE_PUBLIC_KEY must be a distinct payout wallet from SWARMSHIP_AGENT_PUBLIC_KEY.'
    );
  }
}

export function toPublicConfig(config: SwarmConfig): PublicSwarmConfig {
  return {
    dryRun: config.dryRun,
    tradingEnabled: config.tradingEnabled,
    tokenName: config.tokenName,
    tokenSymbol: config.tokenSymbol,
    motherMint: config.motherMint,
    agentWalletLabel: config.agentWalletLabel,
    devWalletLabel: config.devWalletLabel,
    agentPublicKey: config.agentPublicKey,
    devFeePublicKey: config.devFeePublicKey,
    devFeeShareBps: config.devFeeShareBps,
    holderRewardsBps: config.holderRewardsBps,
    agentFeeShareBps: config.agentFeeShareBps,
    maxChildLaunchesPerDay: config.maxChildLaunchesPerDay,
    minHoursBetweenLaunches: config.minHoursBetweenLaunches,
    schedulerIntervalMinutes: config.schedulerIntervalMinutes,
    maxSolPerLaunch: config.maxSolPerLaunch,
    feeClaimMinSol: config.feeClaimMinSol,
    dailyAiBudgetUsd: config.dailyAiBudgetUsd,
    totalProjectBudgetEur: config.totalProjectBudgetEur,
    gatekeeperMinScore: config.gatekeeperMinScore,
    maxXPostsPerDay: config.maxXPostsPerDay,
    maxXPostsPerMonth: config.maxXPostsPerMonth,
    enableImageGen: config.enableImageGen,
    geminiConfigured: Boolean(config.geminiApiKey),
    geminiWorkerModel: config.geminiWorkerModel,
    geminiGatekeeperModel: config.geminiGatekeeperModel,
    geminiImageModel: config.geminiImageModel,
    pinataConfigured: Boolean(config.pinataJwt),
    xConfigured: Boolean(
      config.xOAuth2AccessToken ||
        (config.xApiKey && config.xApiSecret && config.xAccessToken && config.xAccessSecret)
    ),
  };
}
