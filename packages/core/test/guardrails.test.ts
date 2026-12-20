import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BudgetExceededError,
  BudgetGuard,
  ConfigError,
  LaunchRateGuard,
  SocialRateGuard,
  createInitialState,
  loadConfig,
  validateMainnetConfig,
  type ShippedToken,
} from '../src/index.js';

const PUB_AGENT = 'AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj';
const PUB_DEV = '55XZh2giaWXX3E8uPbp2YeX4M2WBonxWov8YnR7G5HMc';

describe('core config & guardrails', () => {
  it('loads default 70/30 split and pre-configured SwarmShip agent wallet', () => {
    const cfg = loadConfig({});
    assert.equal(cfg.dryRun, true);
    assert.equal(cfg.tradingEnabled, false);
    assert.equal(cfg.devFeeShareBps, 7000);
    assert.equal(cfg.holderRewardsBps, 2000);
    assert.equal(cfg.agentFeeShareBps, 1000);
    assert.equal(cfg.agentPublicKey, PUB_AGENT);
    assert.equal(cfg.maxChildLaunchesPerDay, 1);
    assert.equal(cfg.dailyAiBudgetUsd, 0.5);
  });

  it('rejects fee sharing BPS splits that do not sum to 10000', () => {
    assert.throws(
      () =>
        loadConfig({
          DEV_FEE_SHARE_BPS: '7000',
          AGENT_FEE_SHARE_BPS: '4000',
        }),
      ConfigError
    );
  });

  it('rejects mainnet mode without private key and distinct dev payout wallet', () => {
    const missingKey = loadConfig({
      DRY_RUN: 'false',
      SWARMSHIP_DEV_FEE_PUBLIC_KEY: PUB_DEV,
    });
    assert.throws(() => validateMainnetConfig(missingKey), ConfigError);

    const sameWallet = loadConfig({
      DRY_RUN: 'false',
      SWARMSHIP_AGENT_PRIVATE_KEY: 'dummy-local-only',
      SWARMSHIP_DEV_FEE_PUBLIC_KEY: PUB_AGENT,
    });
    assert.throws(() => validateMainnetConfig(sameWallet), ConfigError);
  });

  it('enforces BudgetGuard daily AI spend cap and UTC rollover', () => {
    const guard = new BudgetGuard(0.5);
    const day1 = new Date('2026-12-20T12:00:00Z');
    const day2 = new Date('2026-12-21T01:00:00Z');

    let ledger = createInitialState(PUB_AGENT, day1).ledger;
    ledger = guard.recordSpend(ledger, 0.45, day1);
    assert.equal(guard.canSpend(ledger, 0.05, day1), true);
    assert.equal(guard.canSpend(ledger, 0.06, day1), false);
    assert.throws(() => guard.assertCanSpend(ledger, 0.1, day1), BudgetExceededError);

    // Next UTC day resets spend cap
    assert.equal(guard.canSpend(ledger, 0.49, day2), true);
  });

  it('enforces LaunchRateGuard 1 launch/day and 18h cooldown', () => {
    const guard = new LaunchRateGuard(1, 18);
    const now = new Date('2026-12-20T14:00:00Z');
    const state = createInitialState(PUB_AGENT, now);

    assert.equal(guard.canLaunchChildToken(state, now).allowed, true);

    const token: ShippedToken = {
      id: 't1',
      name: 'Beacon Vessel',
      symbol: 'BCON',
      mint: '11111111111111111111111111111111',
      quoteMint: null,
      description: 'Test ship',
      signature: 'dryrun-1',
      metadataUri: 'ipfs://dryrun',
      dryRun: true,
      isMother: false,
      estimatedCostSol: 0.035,
      devBuySol: 0.01,
      gatekeeperScore: 85,
      launchedAt: '2026-12-20T12:00:00Z',
      solscanUrl: 'https://solscan.io/tx/dryrun-1',
      pumpFunUrl: 'https://pump.fun/coin/11111111111111111111111111111111',
      feeSplit: { devBps: 7000, holderBps: 2000, agentBps: 1000 },
    };
    state.shippedTokens.push(token);

    const sameDay = guard.canLaunchChildToken(state, now);
    assert.equal(sameDay.allowed, false);
    assert.equal(sameDay.code, 'rate_limit');

    const nextDayEarly = guard.canLaunchChildToken(state, new Date('2026-12-21T01:00:00Z'));
    assert.equal(nextDayEarly.allowed, false);
    assert.equal(nextDayEarly.code, 'cooldown');

    const afterCooldown = guard.canLaunchChildToken(state, new Date('2026-12-21T07:00:00Z'));
    assert.equal(afterCooldown.allowed, true);
  });

  it('enforces SocialRateGuard daily and monthly X Free Tier caps', () => {
    const guard = new SocialRateGuard(2, 3);
    const t1 = new Date('2026-12-20T10:00:00Z');
    const t2 = new Date('2026-12-21T10:00:00Z');

    let ledger = createInitialState(PUB_AGENT, t1).ledger;
    ledger = guard.recordPost(ledger, t1);
    ledger = guard.recordPost(ledger, t1);
    assert.equal(guard.canPost(ledger, t1).allowed, false);

    // Day 2 resets daily cap, allows 1 more until monthly cap (3)
    assert.equal(guard.canPost(ledger, t2).allowed, true);
    ledger = guard.recordPost(ledger, t2);
    assert.equal(guard.canPost(ledger, t2).allowed, false);
  });
});
