import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '@swarmship/core';
import { SwarmOrchestrator, SwarmScheduler } from '../src/index.js';

const PUB_DEV = '7GwLy6j236fm1cRVKaJrFSJ2HYUZNvNuwDBsJiUAm4zt';

describe('mother token launcher & autonomous scheduler', () => {
  it('prepares mother $SSHIP launch in dry-run with 70/30 FeeSciame/Sciame split', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'swarmship-mother-'));
    try {
      const cfg = loadConfig({
        DRY_RUN: 'true',
        TRADING_ENABLED: 'false',
        SWARMSHIP_DEV_FEE_PUBLIC_KEY: PUB_DEV,
        SWARMSHIP_DATA_DIR: tempDir,
        SOLANA_RPC_URL: 'http://127.0.0.1:1',
      });
      const orch = new SwarmOrchestrator(cfg);
      const res = await orch.launchMotherToken();

      assert.equal(res.token.isMother, true);
      assert.equal(res.token.quoteMint, null);
      assert.equal(res.token.symbol, 'SSHIP');
      assert.equal(res.token.dryRun, true);
      assert.deepEqual(res.token.feeSplit, { devBps: 7000, holderBps: 2000, agentBps: 1000 });
      assert.equal(res.feeSharingSpec.readyForMainnet, true);
      assert.equal(res.feeSharingSpec.recipients[0]?.address, PUB_DEV);
      assert.equal(orch.store.getState().shippedTokens.length, 1);
      assert.equal(cfg.agentWalletLabel, 'Sciame');
      assert.equal(cfg.devWalletLabel, 'FeeSciame');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('runs a scheduled cycle and stops cleanly with no hanging timer', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'swarmship-sched-'));
    try {
      const cfg = loadConfig({
        DRY_RUN: 'true',
        TRADING_ENABLED: 'false',
        SWARMSHIP_DEV_FEE_PUBLIC_KEY: PUB_DEV,
        SWARMSHIP_DATA_DIR: tempDir,
        SOLANA_RPC_URL: 'http://127.0.0.1:1',
      });
      const orch = new SwarmOrchestrator(cfg);
      const scheduler = new SwarmScheduler(cfg, orch);

      scheduler.start({ runImmediately: true, intervalMsOverride: 60_000 });
      await scheduler.waitForActiveRun();

      const statusRunning = scheduler.getStatus();
      assert.equal(statusRunning.running, true);
      assert.equal(statusRunning.cyclesTriggered, 1);
      assert.equal(statusRunning.lastError, null);
      assert.ok(statusRunning.nextRunAt);

      scheduler.stop();
      const statusStopped = scheduler.getStatus();
      assert.equal(statusStopped.running, false);
      assert.equal(statusStopped.nextRunAt, null);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
