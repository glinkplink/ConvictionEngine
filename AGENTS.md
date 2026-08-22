# Conviction Engine — Agent Instructions

This file is the canonical project-context entry point for all coding agents working on Conviction Engine. If duplicated project guidance conflicts, **this file wins**.

## Context hierarchy

| Document | Role |
|----------|------|
| `AGENTS.md` (this file) | How agents should work on the project |
| `docs/CANON.md` | Operating specification for deterministic engine behavior |
| `docs/1929_2026_THESIS.md` | Macro thesis and research foundation |
| `docs/DATA_BOUNDARY.md` | Source vs. private runtime data separation |

Read `docs/CANON.md` before changing states, signals, transitions, evidence semantics, conviction logic, mania logic, or capital-policy logic. Read `docs/1929_2026_THESIS.md` when working on macro interpretation, historical analogues, thesis validity, research, signal design, or proposed Canon changes. If implementation and Canon disagree, surface the discrepancy rather than silently changing the Canon.

## Product purpose

Conviction Engine is a personal deterministic portfolio/macro decision system. The application translates rigorous underlying state and evidence into a highly human-readable decision interface.

## Product architecture

This checkout is **Conviction Engine V4**, a full-stack application on [vinext](https://github.com/cloudflare/vinext) (Vite + Next.js App Router on Cloudflare Workers).

### Stack

- **Frontend**: React 19, client-heavy single-page dashboard in `components/Dashboard.tsx`
- **Routing**: One Next.js page (`app/page.tsx`) with nine client-side views (not separate URL routes)
- **API**: `app/api/snapshots/route.ts` — refresh endpoint and D1 snapshot persistence boundary
- **Engine**: `engine/` — deterministic macro, conviction, evidence, and snapshot logic (plain TypeScript)
- **Calculators**: `calculators/` — portable qVWAP and breadth calculators
- **Collectors**: `collectors/` — public-data adapters (FRED, market, crypto) and registry
- **Data**: `data/canonical.ts` (bundled signal snapshot and rules), `data/cockpit.ts` (mania, account placeholders, capital, research)
- **Manual evidence**: `manual-evidence/` — normalized human-evidence model
- **Persistence**: Cloudflare D1 via Drizzle (`db/schema.ts`, `drizzle/`) — snapshots table
- **Worker**: `worker/index.ts` — Cloudflare Worker entry with D1 binding
- **Local dev**: `vite.config.ts` simulates D1/R2 bindings via Miniflare (`@cloudflare/vite-plugin`)

### Hosted bindings

Declared in `.openai/hosting.json`: D1 binding `DB`, no R2. Local dev uses a placeholder D1 database ID in `vite.config.ts`.

## Page responsibilities

Navigation is client-side inside `Dashboard.tsx`. Views:

| View | Responsibility |
|------|----------------|
| **HOME** | Overall book posture and what matters now |
| **REGIME** | Why the macro state is what it is and what changes it |
| **MANIA** | Speculative excess and its effect on profit permanence |
| **IRA** | Actual IRA holdings/account management (demo placeholder until real local data connected) |
| **PERPS** | Actual perp holdings/account management (demo placeholder) |
| **CONVICTION** | Cross-account attention/action queue; position detail drill-down via selected row |
| **CAPITAL** | Reserve/profit-saving policy (SWVXX ratchet) |
| **DATA** | Evidence quality and data-pipeline truth |
| **RESEARCH** | Supporting research/evidence workflow |

## Core decision model

```
MACRO → THEME → ASSET → POSITION → ACTION
```

- **Macro** is portfolio-wide permission/posture (B1/B2/C state machine).
- **Theme** evaluates the broader investment thesis.
- **Asset** evaluates the specific company/token.
- **Position** evaluates the exact instrument/entry/risk structure.
- **Action** is the human-facing result (`engine/conviction.ts`).

B2/C always overrides position-level conviction.

## Non-negotiable product principles

- Deterministic engine logic is not casually changed.
- Human language is primary in the UI.
- Internal codes belong in diagnostics, not normal UI.
- Missing evidence is not negative evidence.
- Stale evidence is not fresh evidence.
- Raw market telemetry is not automatically a decision-relevant change.
- Real positions must not be replaced with fake/example investments in production UI (IRA/Perps remain explicitly labeled demo placeholders).
- Do not invent research, theses, catalysts, prices, or evidence.
- Preserve account separation (IRA vs Perps).
- Prefer free/official data sources where practical.
- Runtime operation should not require an LLM.
- The eventual target is self-hosted Linux.

## Data/privacy rule

Application source and personal runtime data are separate concerns. The Git repository must never contain:

- API keys, `.env` secrets, authentication tokens
- Live personal portfolio databases
- Private account credentials
- Generated runtime database files
- Unencrypted personal backups

Schemas, migrations, fixture data, and explicitly sanitized examples are allowed. See `docs/DATA_BOUNDARY.md`.

## Git workflow

- **Canonical repository**: `https://github.com/glinkplink/ConvictionEngine.git`
- **Canonical branch**: `master` (not `main`)

## Development commands

Verified on this checkout (Node 22.13+ required):

| Command | Purpose |
|---------|---------|
| `npm run install:ci` | Locked `npm ci` via `scripts/install-ci.sh` |
| `npm run dev` | Vite/Vinext dev server (default `http://localhost:5173/`) |
| `npm run build` | Production build + Sites artifact validation |
| `npm run start` | Start built Vinext application |
| `npm test` | Build + 6 regression tests (calculators, snapshot inheritance, rendered home, copy) |
| `npm run lint` | ESLint |
| `npm run db:generate` | Generate Drizzle migrations after schema changes |
| `npm run validate:artifact` | Recheck existing artifact manifest |

Writable project-scoped paths during install/build use `scripts/sites-env.sh` and `.sites-runtime/`.

## Local persistence (current baseline)

| Layer | Mechanism | Survives restart? |
|-------|-----------|-------------------|
| Initial dashboard state | Bundled `seedSnapshot` in `data/canonical.ts` | Yes (source) |
| SWVXX %, manual positions, manual evidence | Browser `localStorage` (`ce-v4-*` keys) | Yes (same browser) |
| Snapshot history | Cloudflare D1 (`snapshots` table) via `/api/snapshots` | Yes (Miniflare local D1 in dev) |
| IRA/Perps account data | Demo placeholders in `data/cockpit.ts` | N/A (not real data) |

Hosted user portfolio data is **not** in this source export. Refresh calls public collectors (FRED, market); failed collectors preserve last verified observation.

## Migration status

This baseline preserves the exported vinext/Cloudflare D1 runtime architecture. **Do not opportunistically perform** during unrelated tasks:

- D1 → SQLite/local DB migration
- Provider-neutral collector rewrite
- Scheduled local collectors
- Personal-data migration from hosted environment
- Acceptance/UX test expansion
- ChatGPT Sites-specific auth removal (optional `app/chatgpt-auth.ts` present but unused in V4 dashboard)

Future target: self-hosted Linux with true local persistent storage.

## Cloudflare / ChatGPT Sites dependencies still present

- vinext + `@cloudflare/vite-plugin` + wrangler for dev/build
- D1 binding via `cloudflare:workers` env in `db/index.ts`
- `.openai/hosting.json` for Sites deployment metadata
- Optional `app/chatgpt-auth.ts` for ChatGPT SIWC (not used by V4 dashboard)
- Sites lifecycle scripts in `scripts/` (`install-ci.sh`, `build-verified.sh`, `sites-env.sh`)

These are intentional for this baseline; removal is a future migration task.
