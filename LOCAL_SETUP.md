# Conviction Engine V4 — Local Setup

This archive contains the exact application source published as Conviction Engine V4, plus this local setup guide. It does not include Git history, installed dependencies, build output, credentials, or temporary runtime files.

## Requirements

- Linux
- Node.js 22.13 or newer
- npm
- `flock`, `curl`, and GNU `timeout`

## Run locally

From the extracted `conviction-engine-v4` directory:

```bash
npm run install:ci
npm run dev
```

Open the local URL printed by Vite. Stop the server with `Ctrl+C`.

## Verify the project

```bash
npm test
npm run lint
```

`npm run install:ci` performs the locked `npm ci` installation inside a writable project-scoped environment. `npm test` performs a production build and runs the deterministic calculator, snapshot-inheritance, rendered-home, and interface-copy regression tests.

## Where the important pieces live

- `components/Dashboard.tsx` — all nine dashboard views and their interactions
- `app/globals.css` — complete responsive visual system
- `app/api/snapshots/route.ts` — refresh API and snapshot persistence boundary
- `data/canonical.ts` — canonical bundled signal snapshot and rules
- `data/cockpit.ts` — Mania, account-placeholder, capital, and research data
- `engine/` — deterministic macro, conviction, evidence, and snapshot logic
- `calculators/` — portable qVWAP and breadth calculators
- `collectors/` — portable public-data adapters and collector registry
- `manual-evidence/` — normalized human-evidence model
- `drizzle/` and `db/` — D1-compatible persistence schema and adapter
- `tests/` — regression suite

## Local data behavior

- The bundled canonical snapshot provides the initial dashboard state.
- SWVXX allocation, manually entered positions, and Manual Evidence Inbox entries are stored in that browser's local storage.
- The refresh button calls the included `/api/snapshots` endpoint and requires internet access for public market and FRED collectors.
- Failed collectors preserve the last verified observation and its original timestamp.
- IRA and Perps intentionally remain demo placeholders until real local account data is connected.

## Production build

```bash
npm run build
npm run start
```

The application is a Vinext/Cloudflare-compatible full-stack project. The deterministic calculators and engines are ordinary TypeScript modules and can be moved behind another Linux scheduler, database, or web server without changing their policy logic.
