import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { loadConfig } from '@swarmship/core';
import { createDashboardServer } from '../src/server.js';

describe('Dashboard HTTP server', () => {
  it('serves UI, health, sanitized state without secrets, and triggers dry-run cycle', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'swarmship-dash-'));
    const secretSentinel = 'SUPER_SECRET_KEY_NEVER_EXPOSE_999';
    const cfg = loadConfig({
      DRY_RUN: 'true',
      TRADING_ENABLED: 'false',
      SWARMSHIP_DATA_DIR: tempDir,
      SWARMSHIP_AGENT_PRIVATE_KEY: secretSentinel,
      GEMINI_API_KEY: '', // keep $0 mock mode
      PINATA_JWT: secretSentinel,
      X_API_SECRET: secretSentinel,
      SOLANA_RPC_URL: 'http://127.0.0.1:1',
    });

    const { server } = createDashboardServer({ config: cfg });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      const healthRes = await fetch(`${base}/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { ok: boolean; mode: string };
      assert.equal(health.ok, true);
      assert.equal(health.mode, 'dry-run');

      const htmlRes = await fetch(`${base}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /SwarmShip Command Center/);

      const stateRes = await fetch(`${base}/api/state`);
      assert.equal(stateRes.status, 200);
      const stateText = await stateRes.text();
      assert.equal(stateText.includes(secretSentinel), false, 'Secrets must NEVER appear in /api/state');
      const statePayload = JSON.parse(stateText) as {
        config: {
          agentPublicKey: string;
          devFeeShareBps: number;
          agentFeeShareBps: number;
        };
      };
      assert.equal(
        statePayload.config.agentPublicKey,
        'AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj'
      );
      assert.equal(statePayload.config.devFeeShareBps, 7000);
      assert.equal(statePayload.config.agentFeeShareBps, 1000);

      const cycleRes = await fetch(`${base}/api/cycle/run`, { method: 'POST' });
      assert.equal(cycleRes.status, 200);
      const cyclePayload = (await cycleRes.json()) as {
        ok: boolean;
        report: { deployedToken: { symbol: string } | null };
      };
      assert.equal(cyclePayload.ok, true);
      assert.ok(cyclePayload.report.deployedToken);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
