# Security Policy & Custody Model

SwarmShip is designed to be transparent about custody, spending limits, and failure modes.

## Key Custody Rules

1. **Zero secrets in Git:** `.env`, `*.key`, `*.pem`, `id.json`, and `keypair*.json` are gitignored. Never paste private keys into source code, issues, PRs, or chat logs.
2. **Public key lock:** When `DRY_RUN=false`, `WalletManager.loadSignerForMainnet()` decodes `SWARMSHIP_AGENT_PRIVATE_KEY` locally and **aborts immediately** if the derived public key does not match `SWARMSHIP_AGENT_PUBLIC_KEY`.
3. **Local signing only:** When broadcasting via PumpPortal's Local Transaction API (`/api/trade-local`), unsigned transactions are returned to this process, signed locally, simulated via Solana RPC, and broadcast directly. Private keys are never transmitted over the network.
4. **Separate payout wallet:** The 70% developer fee share is routed to a separate cold/personal wallet (`SWARMSHIP_DEV_FEE_PUBLIC_KEY`) via Pump.fun's on-chain Creator Fee Sharing config (`pfeecUb2rBoZQddahu8RPgtLKvmjSLKCJ3oWgDF347d`). It must be distinct from the agent operational wallet.

## Default Safe Modes

- `DRY_RUN=true` by default: no mainnet broadcasts, no Pinata uploads, no X API posts.
- `TRADING_ENABLED=false` by default: blind autonomous memecoin trading is disabled in v1.
- `ENABLE_IMAGE_GEN=false` by default: deterministic SVG mascots are used at `$0` cost unless explicitly enabled.

## Reporting Issues

If you discover a vulnerability or secret exposure, open a private security advisory on GitHub instead of a public issue. Rotate any exposed keys immediately.
