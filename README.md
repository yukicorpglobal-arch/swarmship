# YUKI CORP (`$YUKI`) & SwarmShip (`$SSHIP`)

> ### ❄️ FREE OPEN-SOURCE RELEASE: Yukina AI Warlord Lite v1.0 — Keep Your RAM. Run AI on Your Own PC.
> While closed-source AI giants tell consumers their RAM belongs in corporate data centers, lock new models behind enterprise-only invites, and hit paying subscribers with opaque usage walls and automated bot rejections, **YUKI CORP builds in the open — for real users.**
>
> **Download Free Community Edition (`300 KB`, 100% Pure HTML/JS):**
> - **[Direct Download: `YukiCorp-Warlord-Lite-v1.0.zip`](https://github.com/yukicorpglobal-arch/swarmship/raw/main/releases/YukiCorp-Warlord-Lite-v1.0.zip)**
> - **Zero `.exe`, zero Python/Node install, zero Windows Firewall ports** — unzip & double-click `yuki-warlord-lite.html`
> - **Windows Defender Verified:** `0 threats` · **SHA-256:** `D31DC64872478B6F2B75EC6003A4C428CF5649BA4F2D61DF7672D2F21A8E8ED2`
> - **Live Features:** Solana Token Radar & Liquidity Scanner (no wallet needed) + Yukina Warlord Single-Agent Tactical Chat (works offline + optional free Gemini 3.5 Flash Lite key)
> - **Official Links:** [Flagship `$YUKI` on Pump.fun](https://pump.fun/coin/9LFdh4TDat9vFFosbrhVruoEnqsbyHN2QfPJk3g3Tx6s) · [Official Telegram](https://t.me/+IA4TWgXBIcBhNmNh) · [Official X (`@yukicorptek`)](https://x.com/yukicorptek)

---

**6 real specialized AI agents. Hard anti-spam guardrails. Transparent 70/20/10 Creator Fee Sharing on Solana & Pump.fun.**

SwarmShip is an open-source response to closed-source "30-agent" token spammers. Instead of calling one prompt under 30 aliases and flooding Pump.fun every 10 minutes with dead coins, SwarmShip runs **6 distinct agents** with strict on-chain and programmatic limits, full transparency, and a live Command Center dashboard.

> **Safety notice:** `DRY_RUN=true` and `TRADING_ENABLED=false` are enabled by default. All code paths are testable at `$0` cost without API keys or funded wallets. Experimental crypto software carries financial risk — no profits are guaranteed.

---

## Transparent 70/30 Creator Fee Sharing

Configured via Pump.fun's official on-chain **Pump Fees** program (`pfeecUb2rBoZQddahu8RPgtLKvmjSLKCJ3oWgDF347d`):

| Recipient | Share (BPS) | Share (%) | Purpose |
| :--- | :---: | :---: | :--- |
| Developer payout wallet (`SWARMSHIP_DEV_FEE_PUBLIC_KEY`) | `7000` | **70%** | Maintenance, infra, and founder compensation — no need to dump tokens |
| Agent operational wallet (`AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj`) | `3000` | **30%** | Gas fees, approved child launches, and capped AI compute |

Auto-claims are skipped whenever claimable rewards are below `FEE_CLAIM_MIN_SOL` (default `0.05 SOL`) to avoid wasting transaction fees.

---

## Architecture: 6 Real Agents

```
Scout -> Architect -> Gatekeeper -> Shipyard -> Herald -> Treasury
```

1. **Scout (`scout`)** — Evaluates live trend feeds (or curated dry-run signals) using `gemini-3.5-flash-lite` and ranks candidate narratives.
2. **Architect (`architect`)** — Produces one cohesive child token ("Ship") concept: name, ticker, description, X launch angle, and deterministic SVG mascot (or optional `gemini-3.1-flash-lite-image` PNG when enabled).
3. **Gatekeeper (`gatekeeper`)** — Uses `gemini-4-hydrogen` plus hard-coded `LaunchRateGuard` rules (`MAX_CHILD_LAUNCHES_PER_DAY=1`, `MIN_HOURS_BETWEEN_LAUNCHES=18`, `GATEKEEPER_MIN_SCORE=70`, duplicate ticker check) to block spam and weak concepts.
4. **Shipyard (`shipyard`)** — Builds, simulates, and deploys Pump.fun tokens (paired with `$SSHIP` mother mint as quote asset when configured) via local transaction signing (`PumpPortal /api/trade-local`). Enforces `MAX_SOL_PER_LAUNCH=0.05`.
5. **Herald (`herald`)** — Publishes concise, transparent updates to X API v2 (OAuth 1.0a HMAC-SHA1) with explicit 70/30 disclosure and Solscan links. Enforces free-tier caps (`MAX_X_POSTS_PER_DAY=6`, `MAX_X_POSTS_PER_MONTH=450`).
6. **Treasury (`treasury`)** — Monitors live SOL balance of `AWboMT5AVm5gVAXngjsk5ECWFKxLo82YFzuajTi1XhNj`, checks `FEE_CLAIM_MIN_SOL`, executes fee claims, and logs exact 70/30 accounting.

---

## Workspace Structure

```text
swarmship/
├── packages/
│   ├── core/        # Types, strict config validator, budget/launch/social guards, atomic JSON + JSONL store
│   ├── solana/      # WalletManager (pubkey lock), 70/30 fee-sharing spec, IPFS uploader, PumpClient
│   ├── social/      # Pure Node crypto OAuth 1.0a signer + rate-limited X API v2 client
│   └── agents/      # @google/genai Interactions client + 6 specialized agents + SwarmOrchestrator
├── apps/
│   └── dashboard/   # Live Command Center (HTTP + SSE) and CLI (cycle, treasury, status)
├── docs/
│   └── SETUP_GUIDE_IT.md
├── scripts/
│   └── setup-github.ps1
└── .github/workflows/ci.yml
```

---

## Hard Guardrails (Defaults)

| Guardrail | Default | Purpose |
| :--- | :---: | :--- |
| `DRY_RUN` | `true` | Blocks real mainnet broadcasts, IPFS uploads, and X posts |
| `TRADING_ENABLED` | `false` | Disables speculative agent coin trading in v1 |
| `MAX_CHILD_LAUNCHES_PER_DAY` | `1` | Prevents liquidity dilution & token spam |
| `MIN_HOURS_BETWEEN_LAUNCHES` | `18` | Cooldown between approved launches |
| `MAX_SOL_PER_LAUNCH` | `0.05 SOL` | Caps dev buy exposure per launch |
| `FEE_CLAIM_MIN_SOL` | `0.05 SOL` | Skips unprofitable dust claims |
| `DAILY_AI_BUDGET_USD` | `$0.50` | Hard daily cap before every Gemini API call |
| `MAX_X_POSTS_PER_DAY` / `MONTH` | `6` / `450` | Stays safely inside X API Free Tier limits |

---

## Quickstart (Local, `$0` Cost)

Requires **Node.js >= 22** (tested on Node 24).

```bash
npm install
cp .env.example .env

# Run typecheck and automated test suite
npm run typecheck
npm test

# Run one full 6-agent dry-run cycle (no API keys or SOL required)
npm run cycle:dry

# Run a second time immediately to watch Gatekeeper block same-day spam
npm run cycle:dry

# Start the live Command Center dashboard on http://127.0.0.1:3456
npm run dashboard
```

---

## Dashboard Endpoints

- `GET /` — Live SwarmShip Command Center UI (dark mode, SSE stream)
- `GET /health` — Health check (`{ ok: true, mode }`)
- `GET /api/state` — Public colony state, agent statuses, 70/30 fee config, shipped tokens (never exposes secrets)
- `GET /api/events/stream` — Real-time Server-Sent Events feed
- `POST /api/cycle/run` — Trigger one orchestrator cycle
- `POST /api/treasury/check` — Inspect wallet balance & fee-claim eligibility

---

## Roadmap

- [x] Monorepo, 6-agent orchestrator, hard guardrails, 70/30 fee-sharing spec, local signing
- [x] Live Command Center dashboard + SSE + CLI + CI + automated tests
- [ ] Publish GitHub repo & X developer account
- [ ] Deploy mother `$SSHIP` token with on-chain 70/30 Creator Fee Sharing
- [ ] Enable controlled 1-launch/day mainnet Ship pipeline
- [ ] Community voting before Gatekeeper approval

See [SECURITY.md](./SECURITY.md) for custody details and [docs/SETUP_GUIDE_IT.md](./docs/SETUP_GUIDE_IT.md) for the Italian setup guide.

## License

MIT
