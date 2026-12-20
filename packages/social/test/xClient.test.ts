import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, loadConfig, toPublicConfig } from '@swarmship/core';
import { XClient } from '../src/index.js';

describe('XClient OAuth 2.0 & rate limits', () => {
  it('recognizes X_OAUTH2_ACCESS_TOKEN without exposing it in public config', async () => {
    const token = 'test-oauth2-secret-token-never-leak';
    const cfg = loadConfig({
      DRY_RUN: 'true',
      X_OAUTH2_ACCESS_TOKEN: token,
    });

    const pub = toPublicConfig(cfg);
    assert.equal(pub.xConfigured, true);
    assert.equal(JSON.stringify(pub).includes(token), false);

    const client = new XClient(cfg);
    assert.equal(client.hasCredentials(), true);

    const ledger = createInitialState(cfg.agentPublicKey).ledger;
    const res = await client.postTweet('SwarmShip OAuth2 test', ledger);
    assert.equal(res.ok, true);
    assert.equal(res.dryRun, true);
    assert.equal(res.updatedLedger.xPostsToday, 1);
  });
});
