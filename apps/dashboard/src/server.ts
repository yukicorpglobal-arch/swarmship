import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadConfig,
  toPublicConfig,
  utcDateKey,
  type SwarmConfig,
  type SwarmEvent,
} from '@swarmship/core';
import { SwarmOrchestrator } from '@swarmship/agents';
import { PUMP_FEES_PROGRAM_ID, solscanAccountUrl } from '@swarmship/solana';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_HTML_PATH = join(__dirname, '..', 'public', 'index.html');

export interface DashboardServerOptions {
  config?: SwarmConfig;
  orchestrator?: SwarmOrchestrator;
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function buildPublicPayload(config: SwarmConfig, orchestrator: SwarmOrchestrator) {
  const state = orchestrator.store.getState();
  const today = utcDateKey();
  const launchesToday = state.shippedTokens.filter(
    (t) => !t.isMother && t.launchedAt.slice(0, 10) === today
  ).length;

  return {
    config: toPublicConfig(config),
    feeSharingProgram: PUMP_FEES_PROGRAM_ID,
    solscanAgentUrl: solscanAccountUrl(config.agentPublicKey),
    solscanDevUrl: config.devFeePublicKey ? solscanAccountUrl(config.devFeePublicKey) : null,
    solscanFeeProgramUrl: solscanAccountUrl(PUMP_FEES_PROGRAM_ID),
    launchesToday,
    state,
  };
}

export function createDashboardServer(options: DashboardServerOptions = {}): {
  server: Server;
  config: SwarmConfig;
  orchestrator: SwarmOrchestrator;
} {
  const config = options.config ?? loadConfig();
  const orchestrator = options.orchestrator ?? new SwarmOrchestrator(config);
  let cycleInFlight = false;

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? 'GET';
    const rawUrl = req.url ?? '/';
    const url = new URL(rawUrl, `http://${req.headers.host ?? '127.0.0.1'}`);
    const pathname = url.pathname;

    try {
      if (method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'swarmship-dashboard',
          mode: config.dryRun ? 'dry-run' : 'mainnet',
          agentPublicKey: config.agentPublicKey,
        });
        return;
      }

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = readFileSync(PUBLIC_HTML_PATH, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, buildPublicPayload(config, orchestrator));
        return;
      }

      if (method === 'GET' && pathname === '/api/events/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, ts: new Date().toISOString() })}\n\n`);

        const onEvent = (event: SwarmEvent) => {
          res.write(`event: swarm-event\ndata: ${JSON.stringify(event)}\n\n`);
        };
        const onState = () => {
          res.write(
            `event: state-update\ndata: ${JSON.stringify(buildPublicPayload(config, orchestrator))}\n\n`
          );
        };

        const offEvent = orchestrator.store.onEvent(onEvent);
        const offState = orchestrator.store.onState(onState);
        const heartbeat = setInterval(() => {
          res.write(': keepalive\n\n');
        }, 15_000);

        req.on('close', () => {
          clearInterval(heartbeat);
          offEvent();
          offState();
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/cycle/run') {
        if (cycleInFlight) {
          sendJson(res, 409, { ok: false, error: 'A SwarmShip cycle is already running.' });
          return;
        }
        cycleInFlight = true;
        try {
          const report = await orchestrator.runCycle();
          sendJson(res, 200, {
            ok: true,
            report,
            snapshot: buildPublicPayload(config, orchestrator),
          });
        } finally {
          cycleInFlight = false;
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/treasury/check') {
        const treasury = await orchestrator.checkTreasury();
        sendJson(res, 200, {
          ok: true,
          treasury,
          snapshot: buildPublicPayload(config, orchestrator),
        });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return { server, config, orchestrator };
}

const isDirectEntry =
  process.argv[1] &&
  fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();

if (isDirectEntry) {
  const { server, config } = createDashboardServer();
  server.listen(config.port, config.host, () => {
    const mode = config.dryRun ? 'DRY-RUN SAFE MODE' : 'MAINNET';
    console.log(
      `SwarmShip Command Center (${mode}) listening at http://${config.host}:${config.port}`
    );
    console.log(`Operational wallet: ${config.agentPublicKey}`);
    console.log(
      `Fee sharing split: ${config.devFeeShareBps / 100}% dev / ${config.agentFeeShareBps / 100}% agent`
    );
  });
}
