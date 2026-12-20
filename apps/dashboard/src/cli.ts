import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from '@swarmship/core';
import { SwarmOrchestrator, SwarmScheduler } from '@swarmship/agents';
import { createDashboardServer } from './server.js';

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'status';
  const config = loadConfig();
  const orchestrator = new SwarmOrchestrator(config);

  if (command === 'cycle') {
    const report = await orchestrator.runCycle();
    console.log(
      JSON.stringify(
        {
          cycleNumber: report.cycleNumber,
          mode: report.dryRun ? 'DRY-RUN' : 'MAINNET',
          selectedSignal: report.selectedSignal?.title ?? null,
          concept: report.concept
            ? `${report.concept.name} ($${report.concept.symbol})`
            : null,
          gatekeeper: report.verdict
            ? {
                approved: report.verdict.approved,
                score: report.verdict.score,
                blockedBy: report.verdict.blockedBy ?? null,
                reasons: report.verdict.reasons,
              }
            : null,
          deployedToken: report.deployedToken
            ? {
                mint: report.deployedToken.mint,
                symbol: report.deployedToken.symbol,
                estimatedCostSol: report.deployedToken.estimatedCostSol,
                feeSplit: report.deployedToken.feeSplit,
              }
            : null,
          xPost: report.xPostResult
            ? {
                ok: report.xPostResult.ok,
                dryRun: report.xPostResult.dryRun,
                skipped: report.xPostResult.skipped ?? false,
                tweetId: report.xPostResult.tweetId ?? null,
                text: report.xPostResult.text ?? null,
              }
            : null,
          treasury: report.treasury,
        },
        null,
        2
      )
    );
    return;
  }

  if (command === 'treasury') {
    const snapshot = await orchestrator.checkTreasury();
    console.log(JSON.stringify(snapshot, null, 2));
    return;
  }

  if (command === 'launch-mother') {
    const devBuyArg = process.argv.find((a) => a.startsWith('--dev-buy='));
    const rawDevBuy = devBuyArg
      ? Number(devBuyArg.split('=')[1])
      : Number(process.env.MOTHER_DEV_BUY_SOL ?? '0.05');
    const devBuySol = Number.isFinite(rawDevBuy) ? rawDevBuy : 0.05;
    const result = await orchestrator.launchMotherToken({ devBuySol });
    console.log(
      JSON.stringify(
        {
          mode: result.token.dryRun ? 'DRY-RUN' : 'MAINNET',
          token: `${result.token.name} ($${result.token.symbol})`,
          motherMint: result.token.mint,
          signature: result.token.signature,
          estimatedCostSol: result.token.estimatedCostSol,
          pumpFunUrl: result.token.pumpFunUrl,
          solscanUrl: result.token.solscanUrl,
          wallets: {
            [config.devWalletLabel]: `${config.devFeePublicKey ?? 'NOT_SET'} (${config.devFeeShareBps / 100}% / ${config.devFeeShareBps} BPS)`,
            [config.agentWalletLabel]: `${config.agentPublicKey} (${config.agentFeeShareBps / 100}% / ${config.agentFeeShareBps} BPS)`,
          },
          feeSharingSpec: result.feeSharingSpec,
          treasury: result.treasury,
          nextStep: result.token.dryRun
            ? 'Dry-run complete. When ready for mainnet, add SWARMSHIP_AGENT_PRIVATE_KEY + API keys to .env, set DRY_RUN=false, and re-run npm run launch:mother.'
            : `Copy motherMint (${result.token.mint}) into SWARMSHIP_MOTHER_MINT in .env and verify Creator Fee Sharing on Pump Fees (${result.feeSharingSpec.programId}).`,
        },
        null,
        2
      )
    );
    return;
  }

  if (command === 'daemon') {
    const { server } = createDashboardServer({ config, orchestrator });
    const scheduler = new SwarmScheduler(config, orchestrator);

    await new Promise<void>((resolve) => {
      server.listen(config.port, config.host, resolve);
    });

    const mode = config.dryRun ? 'DRY-RUN SAFE MODE' : 'MAINNET';
    console.log(
      `SwarmShip Daemon (${mode}) running at http://${config.host}:${config.port}`
    );
    console.log(
      `Wallets: ${config.agentWalletLabel}=${config.agentPublicKey} (${config.agentFeeShareBps / 100}%) | ${config.devWalletLabel}=${config.devFeePublicKey ?? 'NOT_SET'} (${config.devFeeShareBps / 100}%)`
    );
    console.log(
      `Scheduler: every ${config.schedulerIntervalMinutes}m (hard cap: ${config.maxChildLaunchesPerDay} child launch/day)`
    );

    scheduler.start({ runImmediately: true });

    const shutdown = () => {
      scheduler.stop();
      server.close(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  if (command === 'launch-themed') {
    const getArg = (prefix: string) =>
      process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
    const name = getArg('--name=') ?? 'Yukina Core';
    const symbol = (getArg('--symbol=') ?? 'YUKINA').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    const description =
      getArg('--desc=') ??
      `${name} ($${symbol}) — YUKI CORP flagship AI navigator Ship, paired directly into the $SSHIP mother pool so liquidity and 70/30 creator fees stay unified. 100% open-source.`;
    const force = process.argv.includes('--force');

    const concept = {
      name,
      symbol,
      description,
      launchAngle: `YUKI CORP fleet expansion: ${name} (${symbol}) paired directly with $SSHIP.`,
      rationale: 'User-directed YUKI CORP universe Ship consolidated into the $SSHIP quote pool.',
      sourceSignalTitle: `YUKI CORP Theme: ${name}`,
      mascotPrompt: `Minimalist futuristic cyber-navigator emblem for ${name} (${symbol}) by YUKI CORP, dark midnight navy background, glowing cyan and emerald accents, crisp vector icon, NO text.`,
      mascotMimeType: 'image/svg+xml' as 'image/svg+xml' | 'image/png',
    };

    const verdict = force
      ? {
          approved: true,
          score: 95,
          reasons: ['Explicit user-approved YUKI CORP themed launch.'],
          modelUsed: 'manual:override',
          evaluatedAt: new Date().toISOString(),
        }
      : await orchestrator.gatekeeper.run(concept);

    const logoArg = getArg('--logo=');
    const logoPath = logoArg ? resolve(process.cwd(), logoArg) : null;
    let imageBuffer: Buffer;
    if (logoPath && existsSync(logoPath)) {
      imageBuffer = readFileSync(logoPath);
      concept.mascotMimeType = 'image/png';
    } else {
      const mascot = await orchestrator.llm.generateMascot({
        name: concept.name,
        symbol: concept.symbol,
        prompt: concept.mascotPrompt,
      });
      imageBuffer = mascot.buffer;
      concept.mascotMimeType = mascot.mimeType;
    }
    const deployedToken = await orchestrator.shipyard.run(concept, imageBuffer, verdict);
    const xPostResult = await orchestrator.herald.run(deployedToken, verdict);
    const treasury = await orchestrator.checkTreasury();

    console.log(
      JSON.stringify(
        {
          mode: config.dryRun ? 'DRY-RUN' : 'MAINNET',
          quotePoolMotherMint: config.motherMint,
          verdict,
          deployedToken,
          xPostResult,
          treasury,
        },
        null,
        2
      )
    );
    return;
  }

  if (command === 'status') {
    const state = orchestrator.store.getState();
    console.log(
      JSON.stringify(
        {
          token: `${config.tokenName} ($${config.tokenSymbol})`,
          mode: config.dryRun ? 'DRY-RUN' : 'MAINNET',
          agentPublicKey: config.agentPublicKey,
          feeSplit: `${config.devFeeShareBps / 100}% dev / ${config.agentFeeShareBps / 100}% agent`,
          guardrails: {
            maxChildLaunchesPerDay: config.maxChildLaunchesPerDay,
            minHoursBetweenLaunches: config.minHoursBetweenLaunches,
            maxSolPerLaunch: config.maxSolPerLaunch,
            feeClaimMinSol: config.feeClaimMinSol,
            dailyAiBudgetUsd: config.dailyAiBudgetUsd,
            maxXPostsPerDay: config.maxXPostsPerDay,
          },
          cyclesCompleted: state.cyclesCompleted,
          shippedTokensCount: state.shippedTokens.length,
          ledger: state.ledger,
        },
        null,
        2
      )
    );
    return;
  }

  console.error(`Unknown command "${command}". Use: cycle | launch-mother | launch-themed | daemon | treasury | status`);
  process.exit(1);
}

main().catch((err) => {
  console.error('SwarmShip CLI error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
