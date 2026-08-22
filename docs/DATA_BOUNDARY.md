# Data Boundary — Source vs Private Runtime Data

## Separation model

```
ConvictionEngine repository (this Git repo)
    application source
    deterministic engine
    schemas & migrations
    collectors (adapters)
    tests
    documentation
    bundled canonical seed snapshot (not live portfolio data)

        ↓ reads/writes at runtime

private local data (never committed)
    portfolio database (future local SQLite / current Miniflare D1 state)
    theses (user-entered)
    manual evidence
    catalysts
    snapshots/history (runtime D1 rows)
    user settings (SWVXX %, positions in localStorage)
    secrets / configuration (.env, API keys)
```

## What belongs in Git

- Application source code
- Drizzle schema and migration files (`db/`, `drizzle/`)
- Bundled seed snapshot in `data/canonical.ts` (canonical signal state, not personal positions)
- Demo/placeholder account data in `data/cockpit.ts` (explicitly labeled EXAMPLE/demo)
- Sanitized test fixtures
- `.env.example` if present (no secrets)

## What must never be committed

- `.env`, `.env.local`, `.env.*.local`, `.dev.vars`
- API keys, bearer tokens, private keys, account credentials
- Live personal portfolio databases (`*.db`, `*.sqlite`, `*.sqlite3`, WAL/SHM files)
- `.wrangler/` (local Miniflare/D1 state)
- `.sites-runtime/` (install cache and temp)
- `private-data/`, `runtime-data/`, `local-data/` directories
- Personal position exports not part of sanitized fixtures

## Current baseline behavior

| Data | Where it lives | In Git? |
|------|----------------|---------|
| Canonical seed snapshot | `data/canonical.ts` | Yes (seed, not live) |
| Demo IRA/Perps placeholders | `data/cockpit.ts` | Yes (labeled demo) |
| User SWVXX %, positions, evidence | Server SQLite (`application_state`) | No |
| Snapshot history from refresh | D1 `snapshots` table (Miniflare locally) | No |
| Hosted production D1 data | Cloudflare (not in export) | No |

**The live personal data store is not committed to this repository.**

## Future optional private vault

A separate optional private research/vault repository may hold selected human-readable Markdown/JSON exports. It must not become the live runtime database or secret store. That repository is not implemented in this bootstrap task.
