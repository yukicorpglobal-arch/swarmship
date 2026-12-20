import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '@swarmship/core';
import { SwarmOrchestrator } from '../src/index.js';

describe('SwarmOrchestrator 6-agent pipeline', () => {
  it('runs a full dry-run cycle and blocks a 2nd launch on the same day', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'swarmship-orch-'));
    try {
      const cfg = loadConfig({
        DRY_RUN: 'true',
        TRADING_ENABLED: 'false',
        SWARMSHIP_DATA_DIR: tempDir,
        SOLANA_RPC_URL: 'http://127.0.0.1:1', // fail fast offline in tests
      });
      const orch = new SwarmOrchestrator(cfg);
      const now = new Date('2026-12-20T14:00:00Z');

      const cycle1 = await orch.runCycle(now);
      assert.equal(cycle1.cycleNumber, 1);
      assert.equal(cycle1.dryRun, true);
      assert.equal(cycle1.verdict?.approved, true);
      assert.ok(cycle1.deployedToken);
      assert.equal(cycle1.deployedToken?.feeSplit.devBps, 7000);
      assert.equal(cycle1.deployedToken?.feeSplit.holderBps, 2000);
      assert.equal(cycle1.deployedToken?.feeSplit.agentBps, 1000);
      assert.equal(cycle1.xPostResult?.ok, true);
      assert.equal(cycle1.xPostResult?.dryRun, true);

      // Run a 2nd cycle 5 minutes later: Gatekeeper must block spam!
      const cycle2 = await orch.runCycle(new Date('2026-12-20T14:05:00Z'));
      assert.equal(cycle2.cycleNumber, 2);
      assert.equal(cycle2.verdict?.approved, false);
      assert.equal(cycle2.verdict?.blockedBy, 'rate_limit');
      assert.equal(cycle2.deployedToken, null);

      const finalState = orch.store.getState();
      assert.equal(finalState.shippedTokens.length, 1);
      assert.equal(finalState.ledger.xPostsToday, 2);
      assert.ok(finalState.recentEvents.length >= 6);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
