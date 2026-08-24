# Conviction Engine — Agent Instructions

This file is the canonical project-context entry point for all coding agents working on Conviction Engine. If duplicated project guidance conflicts, **this file wins**.

## Context hierarchy

| Document | Role |
|----------|------|
| `AGENTS.md` (this file) | How agents should work on the project |
| `docs/1929_2026_Thesis_Operating_Model_v1.5_CANONICAL.md` | Authoritative Canon, thesis, and operating model (v1.5) |
| `docs/DATA_BOUNDARY.md` | Source vs. private runtime data separation |

Read `docs/1929_2026_Thesis_Operating_Model_v1.5_CANONICAL.md` before changing states, signals, transitions, evidence semantics, conviction logic, mania logic, capital-policy logic, macro interpretation, historical analogues, thesis validity, research, or signal design. If implementation and Canon disagree, surface the discrepancy rather than silently changing the Canon.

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
| `npm run dev:local` | **Canonical** native local dev server with SQLite (`CE_PERSISTENCE=sqlite`) |
| `npm run build:local` | Native local production build (no Sites Worker artifact validation) |
| `npm run start:local` | **Canonical** built native local app with SQLite (run `build:local` first) |
| `npm run dev` | Legacy Sites/workerd dev server with Miniflare D1 (`CE_PERSISTENCE=d1`) |
| `npm run build` | Production build + Sites artifact validation |
| `npm run start` | Start built Vinext application (legacy; prefer `start:local` for SQLite) |
| `npm test` | Build + 19 regression tests (calculators, snapshot inheritance, persistence, app state, rendered home, copy) |
| `npm run lint` | ESLint |
| `npm run db:generate` | Generate Drizzle migrations after schema changes |
| `npm run validate:artifact` | Recheck existing artifact manifest |

Writable project-scoped paths during install/build use `scripts/sites-env.sh` and `.sites-runtime/`.

## Local persistence (current baseline)

| Layer | Mechanism | Survives restart? |
|-------|-----------|-------------------|
| Initial dashboard state | Bundled `seedSnapshot` in `data/canonical.ts` | Yes (source) |
| SWVXX %, manual positions, manual evidence | Server SQLite (`application_state` table) via `/api/app-state` | Yes (`/home/q/Documents/Data/conviction-engine-v4/db/conviction.sqlite`) |
| Snapshot history | Native SQLite (`snapshots` table) via `/api/snapshots` | Yes (`/home/q/Documents/Data/conviction-engine-v4/db/conviction.sqlite`) |
| IRA/Perps account data | Demo placeholders in `data/cockpit.ts` | N/A (not real data) |

### Native local runtime (canonical)

| Setting | Default / value |
|---------|-----------------|
| Runtime data root | `/home/q/Documents/Data/conviction-engine-v4/` |
| Database path | `/home/q/Documents/Data/conviction-engine-v4/db/conviction.sqlite` |
| Override | `CE_DB_PATH` (supports `~`; expanded in Node) |
| Persistence mode | `CE_PERSISTENCE=sqlite` (default when unset) |
| Dev command | `npm run dev:local` (binds `0.0.0.0`, Tailscale-accessible) |
| Prod command | `npm run build:local` then `npm run start:local` (binds `0.0.0.0`) |
| Always-on (TheImp) | User systemd unit `conviction-engine.service` on port 3000 (`http://theimp:3000/`). Linger enabled. Rebuild then `systemctl --user restart conviction-engine`. Do not run `dev:local` while the service owns port 3000. |

The native local path uses `better-sqlite3` behind `db/snapshots-store.ts` and `db/app-state-store.ts`. On first database open, the server logs the resolved SQLite path. Snapshot seeding happens only when the database is genuinely empty (first `GET /api/snapshots`); existing rows are never replaced on startup. Application state (SWVXX %, manual positions, manual evidence) is authoritative on the server; browser `localStorage` keys are legacy migration/backup only (see `docs/BROWSER_STATE_MIGRATION.md`).

### Legacy Sites / workerd runtime

| Command | Persistence |
|---------|-------------|
| `npm run dev` | Miniflare D1 (`CE_PERSISTENCE=d1`) |
| `npm run start` | Built Vinext app (no `CE_PERSISTENCE` set — use `start:local` for SQLite) |

Legacy Cloudflare D1 remains available for Sites-compatible development. **Canonical self-hosted persistence is native SQLite.**

Hosted user portfolio data is **not** in this source export. Refresh calls public collectors (FRED, market); failed collectors preserve last verified observation.

## Migration status

Phase 3 (native SQLite snapshot persistence) and Phase 4 (server-side application state) are complete. **Do not opportunistically perform** during unrelated tasks:

- Provider-neutral collector rewrite
- Scheduled local collectors
- Personal-data migration from hosted environment
- Acceptance/UX test expansion
- ChatGPT Sites-specific auth removal (optional `app/chatgpt-auth.ts` present but unused in V4 dashboard)
- Full removal of Cloudflare/Vinext Sites build plumbing

## Cloudflare / ChatGPT Sites dependencies still present

- vinext + `@cloudflare/vite-plugin` + wrangler for dev/build
- D1 binding via `cloudflare:workers` env in `db/index.ts`
- `.openai/hosting.json` for Sites deployment metadata
- Optional `app/chatgpt-auth.ts` for ChatGPT SIWC (not used by V4 dashboard)
- Sites lifecycle scripts in `scripts/` (`install-ci.sh`, `build-verified.sh`, `sites-env.sh`)

These are intentional for this baseline; removal is a future migration task.
