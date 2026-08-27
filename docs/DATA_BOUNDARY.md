# Data Boundary — Source vs Private Runtime Data

This document governs the boundary between portable repository content and private runtime data. Machine-specific paths and services are documented separately in `docs/agents/LOCAL_RUNTIME.md`.

## Separation model

```
Conviction Engine repository (portable, version controlled)
    application and deterministic engine source
    schemas and migrations
    collectors and importers
    tests and sanitized fixtures
    documentation
    bundled canonical seed snapshot (not live portfolio data)

        ↓ reads/writes at runtime

private runtime data (never committed)
    native SQLite database or legacy D1 runtime state
    snapshots and application settings
    imported IRA holdings and CE metadata
    Hyperliquid public-address configuration and last-good account snapshot
    Trade Review fills, candles, decisions, links, and reviews
    brokerage PDF exports and other personal imports
    secrets and local configuration
```

## What belongs in Git

- Application, engine, collector, calculator, and importer source code
- Database schemas and migrations (`db/`, `drizzle/`)
- Bundled seed snapshot in `data/canonical.ts` (seed state, not personal positions)
- Sanitized examples and test fixtures that contain no personal account data
- Documentation and `.env.example` variable names without values or secrets

Schemas and import logic are portable source. The records produced by them from a real account are private runtime data.

## What must never be committed

- `.env`, `.env.local`, `.env.*.local`, `.dev.vars`
- API keys, bearer tokens, private keys, seed phrases, agent keys, account credentials, or signing material
- Live personal portfolio databases (`*.db`, `*.sqlite`, `*.sqlite3`, WAL/SHM files)
- Brokerage PDFs, personal position exports, or unencrypted personal backups
- `.wrangler/` local Miniflare/D1 state
- `.sites-runtime/` install/build cache and temporary files
- `private-data/`, `runtime-data/`, or `local-data/` directories

A Hyperliquid public address is not a signing secret, but its saved value and associated account snapshot are still runtime configuration/data and do not belong in source fixtures unless explicitly sanitized.

## Current baseline behavior

| Data | Canonical runtime location | In Git? |
|------|----------------------------|---------|
| Bundled first-run signal snapshot | `data/canonical.ts` | Yes (seed only) |
| Refreshed snapshot history | Native SQLite `snapshots`; legacy D1 when `CE_PERSISTENCE=d1` | No |
| SWVXX override, manual conviction positions, manual evidence | `application_state` | No |
| Hyperliquid public-address configuration and last-good snapshot | `application_state` | No |
| IRA import audit, holdings, asset metadata, position metadata | Native SQLite portfolio tables | No |
| Trade Review fills, campaigns, candles, decisions, links, and reviews | Runtime persistence tables | No |
| Schwab Account Summary PDFs | Private import directory | No |
| Legacy browser `localStorage` copies | Migration/backup only; server state remains authoritative | No |

Native SQLite is the canonical self-hosted persistence mode. Cloudflare D1/Miniflare remains a legacy Sites-compatible mode; neither runtime store is repository content.

**The live personal data store and personal imports are not committed to this repository.**

## Optional private vault

A separate private research/vault repository may hold selected human-readable Markdown or JSON exports if the user explicitly creates one. It must not become the live runtime database or secret store.
