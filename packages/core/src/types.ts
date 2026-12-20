export type AgentRole =
  | 'scout'
  | 'architect'
  | 'gatekeeper'
  | 'shipyard'
  | 'herald'
  | 'treasury';

export type AgentStateLabel = 'idle' | 'running' | 'ok' | 'blocked' | 'error';

export type EventLevel = 'info' | 'success' | 'warn' | 'error';

export interface SwarmConfig {
  dryRun: boolean;
  tradingEnabled: boolean;
  tokenName: string;
  tokenSymbol: string;
  motherMint: string | null;
  agentWalletLabel: string;
  devWalletLabel: string;
  agentPublicKey: string;
  agentPrivateKey: string | null;
  devFeePublicKey: string | null;
  devFeeShareBps: number;
  holderRewardsBps: number;
  agentFeeShareBps: number;
  maxChildLaunchesPerDay: number;
  minHoursBetweenLaunches: number;
  schedulerIntervalMinutes: number;
  maxSolPerLaunch: number;
  feeClaimMinSol: number;
  dailyAiBudgetUsd: number;
  totalProjectBudgetEur: number;
  gatekeeperMinScore: number;
  maxXPostsPerDay: number;
  maxXPostsPerMonth: number;
  enableImageGen: boolean;
  geminiApiKey: string | null;
  geminiWorkerModel: string;
  geminiGatekeeperModel: string;
  geminiImageModel: string;
  solanaRpcUrl: string;
  pumpPortalApiUrl: string;
  pinataJwt: string | null;
  xOAuth2AccessToken: string | null;
  xOAuth2RefreshToken: string | null;
  xOAuth2ClientId: string | null;
  xOAuth2ClientSecret: string | null;
  xApiKey: string | null;
  xApiSecret: string | null;
  xAccessToken: string | null;
  xAccessSecret: string | null;
  signalFeedUrls: string[];
  port: number;
  host: string;
  dataDir: string;
}

export interface PublicSwarmConfig {
  dryRun: boolean;
  tradingEnabled: boolean;
  tokenName: string;
  tokenSymbol: string;
  motherMint: string | null;
  agentWalletLabel: string;
  devWalletLabel: string;
  agentPublicKey: string;
  devFeePublicKey: string | null;
  devFeeShareBps: number;
  holderRewardsBps: number;
  agentFeeShareBps: number;
  maxChildLaunchesPerDay: number;
  minHoursBetweenLaunches: number;
  schedulerIntervalMinutes: number;
  maxSolPerLaunch: number;
  feeClaimMinSol: number;
  dailyAiBudgetUsd: number;
  totalProjectBudgetEur: number;
  gatekeeperMinScore: number;
  maxXPostsPerDay: number;
  maxXPostsPerMonth: number;
  enableImageGen: boolean;
  geminiConfigured: boolean;
  geminiWorkerModel: string;
  geminiGatekeeperModel: string;
  geminiImageModel: string;
  pinataConfigured: boolean;
  xConfigured: boolean;
}

export interface AgentStatus {
  role: AgentRole;
  displayName: string;
  summary: string;
  status: AgentStateLabel;
  lastRunAt: string | null;
  lastMessage: string;
}

export interface SwarmEvent {
  id: string;
  timestamp: string;
  role: AgentRole | 'orchestrator';
  level: EventLevel;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface TrendSignal {
  id: string;
  title: string;
  source: string;
  summary: string;
  url?: string;
  momentumScore: number;
  fetchedAt: string;
}

export interface ShipConcept {
  name: string;
  symbol: string;
  description: string;
  launchAngle: string;
  rationale: string;
  sourceSignalTitle: string;
  mascotPrompt: string;
  mascotMimeType: string;
  mascotSvg?: string;
  mascotBase64?: string;
}

export interface GatekeeperVerdict {
  approved: boolean;
  score: number;
  reasons: string[];
  blockedBy?: 'rate_limit' | 'cooldown' | 'duplicate_ticker' | 'quality_score' | 'policy';
  modelUsed: string;
  evaluatedAt: string;
}

export interface FeeShareRecipient {
  label: string;
  address: string;
  bps: number;
  percent: number;
}

export interface ShippedToken {
  id: string;
  name: string;
  symbol: string;
  mint: string;
  quoteMint: string | null;
  description: string;
  signature: string;
  metadataUri: string;
  dryRun: boolean;
  isMother: boolean;
  estimatedCostSol: number;
  devBuySol: number;
  gatekeeperScore: number;
  launchedAt: string;
  solscanUrl: string;
  pumpFunUrl: string;
  feeSplit: {
    devBps: number;
    holderBps: number;
    agentBps: number;
  };
}

export interface TreasuryClaimRecord {
  id: string;
  timestamp: string;
  dryRun: boolean;
  claimedSol: number;
  devShareSol: number;
  holderRewardsSol: number;
  agentShareSol: number;
  signature: string;
  devTransferSignature?: string | null;
}

export interface TreasurySnapshot {
  agentPublicKey: string;
  balanceSol: number | null;
  claimableSol: number;
  totalClaimedSol: number;
  totalDevShareSol: number;
  totalHolderRewardsSol: number;
  totalAgentShareSol: number;
  lastCheckedAt: string | null;
  lastClaimAt: string | null;
  rpcReachable: boolean;
  note: string;
}

export interface BudgetLedger {
  dateUtc: string;
  aiSpentUsd: number;
  aiCallsCount: number;
  monthUtc: string;
  xPostsToday: number;
  xPostsThisMonth: number;
  xLastPostAt: string | null;
}

export interface SwarmState {
  version: number;
  startedAt: string;
  cyclesCompleted: number;
  lastCycleAt: string | null;
  agents: Record<AgentRole, AgentStatus>;
  shippedTokens: ShippedToken[];
  claims: TreasuryClaimRecord[];
  treasury: TreasurySnapshot;
  ledger: BudgetLedger;
  recentEvents: SwarmEvent[];
}

export interface CycleReport {
  cycleNumber: number;
  dryRun: boolean;
  selectedSignal: TrendSignal | null;
  concept: ShipConcept | null;
  verdict: GatekeeperVerdict | null;
  deployedToken: ShippedToken | null;
  xPostResult: {
    ok: boolean;
    dryRun: boolean;
    skipped?: boolean;
    reason?: string;
    tweetId?: string;
    text?: string;
  } | null;
  treasury: TreasurySnapshot;
  startedAt: string;
  finishedAt: string;
}
