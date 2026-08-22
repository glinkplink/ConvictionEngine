# Phase 2 — Native SQLite Migration Plan

Planning document for moving Conviction Engine V4 persistence from Cloudflare D1 (Miniflare locally) to ordinary native SQLite on Linux.

**Status:** implemented in Phase 3 (native SQLite snapshot store).

**Scope:** server-side snapshot persistence (`/api/snapshots`). Browser `localStorage` is inventoried but explicitly out of scope for Phase 2/3.

### Phase 3 implementation notes

- **Canonical runtime data root:** `/home/q/Documents/Data/conviction-engine-v4/`
- **Canonical DB path:** `/home/q/Documents/Data/conviction-engine-v4/db/conviction.sqlite` (override with `CE_DB_PATH`)
- **Driver:** `better-sqlite3` + Drizzle (`drizzle-orm/better-sqlite3`)
- **Store boundary:** `db/snapshots-store.ts` with SQLite (`db/sqlite-store.ts`) and legacy D1 (`db/d1-store.ts`) backends selected by `CE_PERSISTENCE`
- **Native local commands:** `npm run dev:local`, `npm run start:local`
- **Legacy Sites command:** `npm run dev` (`CE_PERSISTENCE=d1`, Miniflare D1)
- **Miniflare D1 row migration:** intentionally skipped — the local Miniflare database contained only one `seed-import` row equivalent to first-run seeding; native SQLite initializes from the canonical seed instead

---

## 1. Current D1 surface area

### Binding creation and configuration

| Location | Role |
|----------|------|
| `.openai/hosting.json` | Declares D1 binding name `DB` for Sites deployment |
| `vite.config.ts` | `localBindingConfig.d1_databases` — Miniflare D1 with placeholder `database_id` and binding `DB` |
| `worker/index.ts` | Worker `Env` interface types `DB: D1Database`; does not perform snapshot queries |
| `db/index.ts` | `getDb()` — Drizzle over `drizzle-orm/d1` via `cloudflare:workers` `env.DB` |

### Database access modules

| File | Uses D1? | Notes |
|------|----------|-------|
| `app/api/snapshots/route.ts` | **Yes (primary)** | Raw D1 API: `getD1()`, `db.prepare().bind().all()/run()` |
| `db/index.ts` | Yes | Drizzle D1 driver — **not used by main app** |
| `examples/d1/app/api/notes/route.ts` | Yes | Example only; uses `getDb()` + Drizzle |
| `examples/d1/db/schema.ts` | — | Example `notes` table (separate from production snapshots) |

**Important:** The V4 dashboard persistence path does **not** use `db/index.ts` or Drizzle today. All production snapshot SQL lives in `app/api/snapshots/route.ts`.

### SQL executed (production path)

All in `app/api/snapshots/route.ts`:

```sql
-- ensureSchema()
CREATE TABLE IF NOT EXISTS snapshots ( ... );
CREATE INDEX IF NOT EXISTS snapshots_snapshot_at_idx ON snapshots(snapshot_at DESC);

-- rows()
SELECT id, snapshot_at, previous_snapshot_at, trigger, payload_json, created_at
FROM snapshots ORDER BY id DESC LIMIT ?;

-- insert()
INSERT INTO snapshots (snapshot_at, previous_snapshot_at, trigger, payload_json, created_at)
VALUES (?, ?, ?, ?, ?);
```

### API endpoints using the database

| Endpoint | File | DB operations |
|----------|------|---------------|
| `GET /api/snapshots` | `app/api/snapshots/route.ts` | `rows()`, seed insert if empty |
| `POST /api/snapshots` | `app/api/snapshots/route.ts` | `rows(1)`, `collect()`, `insert()` |

### Schema and migrations

| File | Role |
|------|------|
| `db/schema.ts` | Drizzle definition: `snapshots` table (mirrors runtime SQL) |
| `drizzle/0000_red_thing.sql` | Generated migration — `CREATE TABLE snapshots` only (no index) |
| `drizzle.config.ts` | `dialect: "sqlite"` |
| `drizzle/meta/*` | Drizzle journal/snapshot metadata |

Runtime `ensureSchema()` also creates index `snapshots_snapshot_at_idx`, which is **not** in the Drizzle migration file.

### Initialization and seed behavior

| Location | Behavior |
|----------|----------|
| `data/canonical.ts` | `seedSnapshot` — bundled canonical snapshot (source constant, not DB) |
| `app/page.tsx` | Passes `seedSnapshot` to `Dashboard` as `initialSnapshot` (SSR/hydration default) |
| `app/api/snapshots/route.ts` `GET` | If `rows()` is empty → `insert(seedSnapshot, "seed-import")` |
| `app/api/snapshots/route.ts` `GET` catch | On DB failure → JSON with `latest: seedSnapshot`, `persistence: "unavailable"` |
| `app/api/snapshots/route.ts` `POST` | If no history → uses `seedSnapshot` as `previous` for first refresh (does not insert until refresh completes) |
| `components/Dashboard.tsx` | On mount, fetches `/api/snapshots`; on failure retains bundled snapshot in UI |

### Snapshot creation, reads, refresh, history

| Operation | Implementation |
|-----------|----------------|
| Create | `insert()` after `POST` refresh or first `GET` seed-import |
| Read latest | `rows()` → `history[0].payload_json` |
| History list | `GET` maps all `rows()` to `{ id, snapshot_at, trigger, created_at, snapshot }` |
| Refresh | `POST` → `collect(previous)` → new snapshot → `insert(..., "manual-portable-refresh")` |
| Copy-forward logic | `engine/snapshot.ts` `copyForwardSnapshot()` — no DB (pure TS) |

### Tests touching persistence

| File | Persistence? |
|------|----------------|
| `tests/snapshot.test.mts` | **No** — tests `copyForwardSnapshot` only |
| `tests/rendered-html.test.mjs` | **No** — worker HTML render without DB env |
| `tests/calculators.test.mts` | No |
| `tests/user-facing-copy.test.mts` | No |

**No existing test exercises D1, Miniflare, or `/api/snapshots` persistence.**

### Local D1 storage (Miniflare)

| Path | Role |
|------|------|
| `.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite` | Actual SQLite file backing local D1 |
| `.wrangler/state/v3/d1/miniflare-D1DatabaseObject/metadata.sqlite` | Miniflare D1 metadata |

---

## 2. Current schema

### Table: `snapshots`

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | |
| `snapshot_at` | TEXT | NOT NULL | ISO-ish timestamp string |
| `previous_snapshot_at` | TEXT | nullable | |
| `trigger` | TEXT | NOT NULL, default `'seed'` | e.g. `seed-import`, `manual-portable-refresh` |
| `payload_json` | TEXT | NOT NULL | Full `Snapshot` JSON |
| `created_at` | TEXT | NOT NULL | `new Date().toISOString()` at insert |

### Index (runtime only)

- `snapshots_snapshot_at_idx` on `snapshot_at DESC` — created by `ensureSchema()`, absent from `drizzle/0000_red_thing.sql`

### Miniflare extra table

- `_cf_METADATA` — Cloudflare D1 internal metadata; **not** part of application schema

### SQLite compatibility assessment

| Aspect | Finding |
|--------|---------|
| SQL dialect | Ordinary SQLite 3 — no D1-specific SQL syntax in app queries |
| D1-specific APIs | `cloudflare:workers` import + D1 `prepare/bind/all/run` in snapshots route |
| Drizzle driver | `drizzle-orm/d1` in `db/index.ts` — D1-specific; swap to `drizzle-orm/better-sqlite3` for native |
| Transactions | None used today — single-statement reads/writes only |
| Migration tooling | Drizzle already `dialect: "sqlite"` — migrations are standard SQLite DDL |
| IDs/defaults | `AUTOINCREMENT`, text timestamps — standard SQLite |
| Schema redesign needed? | **No** — table is already portable SQLite |

---

## 3. Minimum-change SQLite adapter recommendation

### Recommendation: `better-sqlite3` + Drizzle (`drizzle-orm/better-sqlite3`)

**Why not `node:sqlite` alone?**

- Node 22.23.2 includes experimental `node:sqlite` (`DatabaseSync`).
- Drizzle has a mature `better-sqlite3` driver; no `node:sqlite` driver in drizzle-orm 0.45.2.
- Using `node:sqlite` would require a custom Drizzle driver or staying on raw SQL outside Drizzle.

**Why `better-sqlite3` fits this repo:**

- `drizzle.config.ts` already uses `dialect: "sqlite"`.
- `db/schema.ts` already defines `snapshots` with `drizzle-orm/sqlite-core`.
- `drizzle-orm` already lists `better-sqlite3` as optional peer.
- Project scripts already target Linux (`install-ci.sh`, GNU `timeout`).
- Sync API aligns with current route code style (no async transaction patterns).

**Recommended architecture:**

1. **New** `db/snapshots-store.ts` (or refactor `db/index.ts`) — single module owning:
   - DB path resolution (`CE_DB_PATH`)
   - `better-sqlite3` connection (singleton per process)
   - Drizzle client over native SQLite
   - `ensureSchema()`, `listSnapshots(limit)`, `insertSnapshot()` — moved from route
2. **Refactor** `app/api/snapshots/route.ts` — replace `getD1()` + raw SQL with store module; keep `collect()` and response shapes identical.
3. **Runtime adapter** — detect execution context:
   - **Node** (`vinext start`, future Linux): native SQLite via `better-sqlite3`
   - **Worker** (`npm run dev` with `@cloudflare/vite-plugin`): keep D1 path temporarily **OR** migrate dev to Node path (see risks)

**Alternative considered:** Thin D1 API shim over `better-sqlite3` to avoid changing SQL strings in the route. Rejected as longer-term debt — consolidating into Drizzle/store module is ~same effort with cleaner boundary.

### Expected dependency changes

| Package | Action |
|---------|--------|
| `better-sqlite3` | Add (runtime dependency) |
| `@types/better-sqlite3` | Add (devDependency) |
| `drizzle-orm` | Keep — switch import from `/d1` to `/better-sqlite3` in `db/index.ts` |

### Estimated file scope

| File | Change |
|------|--------|
| `app/api/snapshots/route.ts` | Refactor DB calls to store module (~medium) |
| `db/index.ts` | Rewrite for `better-sqlite3` + path config |
| **New** `db/path.ts` or `db/config.ts` | `CE_DB_PATH` resolution |
| **New** `db/snapshots-store.ts` | Optional — query helpers if not folded into `index.ts` |
| `drizzle.config.ts` | Add `dbCredentials` for `drizzle-kit` against file path |
| `package.json` | Add `better-sqlite3` |
| **New** `.env.example` | Document `CE_DB_PATH` |
| **New** `tests/persistence.test.mts` | Persistence regression tests |
| **New** `scripts/import-miniflare-d1.mjs` | Optional one-time migration helper |
| `vite.config.ts` | **Later commit** — optional `dev:local` without D1, or keep dual-runtime |
| `AGENTS.md` | Update persistence section after implementation |

**Approximate count:** 8–12 files touched (5–7 if store logic lives in `db/index.ts` only).

**Out of scope for Phase 2:** `examples/d1/*`, `worker/index.ts` DB typing (can remain for hosted Worker deploy until full self-host cutover).

---

## 4. Local database path recommendation

### Principles

- Must live **outside** `.wrangler/` and ideally outside the git checkout.
- Must survive restart, reboot, `git pull`, and `npm ci`.
- Must be gitignored (already covered by `local-data/`, `*.sqlite`, etc.).

### Recommended default

```text
${CE_DATA_DIR:-$HOME/.local/share/conviction-engine}/ce.db
```

With optional override:

```text
CE_DB_PATH=/absolute/path/to/ce.db
```

Resolution order:

1. `CE_DB_PATH` if set (file path)
2. `CE_DATA_DIR/ce.db` if `CE_DATA_DIR` set
3. Default: `~/.local/share/conviction-engine/ce.db`

Create parent directory on first open (`mkdir -p`).

### Project-local dev alternative (documented, not default)

```text
./local-data/ce.db
```

Already gitignored via `local-data/`. Useful for isolated dev on TheImp without touching user home. Set via `CE_DB_PATH=./local-data/ce.db` in a local `.env` (not committed).

### Config surface

| Mechanism | Purpose |
|-----------|---------|
| `CE_DB_PATH` | Explicit DB file path (primary) |
| `CE_DATA_DIR` | Directory; app uses `ce.db` inside |
| `.env.example` | Document variables; **no secrets** |

Do not use `.wrangler/` as the authoritative Linux runtime location.

---

## 5. Seed behavior and protection invariant

### Current behavior

| Event | Action |
|-------|--------|
| First `GET /api/snapshots` with empty table | `insert(seedSnapshot, "seed-import")` |
| Subsequent `GET` | Read existing rows only |
| `ensureSchema()` | `CREATE TABLE IF NOT EXISTS` — never deletes data |
| DB unavailable | Return bundled `seedSnapshot` in JSON (no write) |
| `POST` with empty table | Uses `seedSnapshot` as logical `previous` for collector; inserts **new** row after refresh |

### Required invariant (must enforce in native SQLite)

```text
IF COUNT(snapshots) = 0
  THEN allow one-time seed insert (trigger = 'seed-import')
ELSE
  NEVER insert or replace from bundled seedSnapshot on startup or GET
```

**Normal startup must NEVER reset existing state to the bundled seed.**

### Implementation rules

1. Seed only inside `GET` handler when `listSnapshots()` returns zero rows — same as today.
2. `ensureSchema()` may only use `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`.
3. No `DROP`, `DELETE`, or `TRUNCATE` on startup.
4. No migration script that re-seeds when rows exist.
5. Tests must assert: create row → restart connection → row still present; second init does not add duplicate seed-import unless table was empty.

### First-ever vs normal startup

| State | Expected behavior |
|-------|-------------------|
| DB file missing | Create file + schema; first GET seeds one `seed-import` row |
| DB file exists, empty table | First GET seeds once |
| DB file exists, has rows | GET returns persisted history; **no seed insert** |
| DB error | Fallback JSON with bundled snapshot (unchanged API contract) |

---

## 6. Existing Miniflare D1 state migration

### Verified local state (TheImp, Aug 2026)

Inspected `.wrangler/state/v3/d1/miniflare-D1DatabaseObject/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite`:

- Format: **SQLite 3.x** (standard)
- Tables: `snapshots`, `sqlite_sequence`, `_cf_METADATA`
- Rows: **1** snapshot (`trigger = 'seed-import'`, `id = 1`)
- Schema matches application `snapshots` columns

### Is data worth preserving?

Low immediate value — single seed-import row equivalent to first GET on empty DB. Still useful to validate migration tooling and to preserve any future refresh history accumulated before cutover.

### Direct file copy vs logical export

| Approach | Verdict |
|----------|---------|
| **Copy entire Miniflare `.sqlite` file** | Risky — includes `_cf_METADATA` and Miniflare-specific state; path/hash naming is tooling-specific |
| **Copy only `snapshots` table via SQL** | **Preferred** — `INSERT INTO ... SELECT` or export JSON rows |
| **Logical export/import** | Safest — read rows from Miniflare DB, insert into new `ce.db` via app store API or script |

### Recommended migration procedure (one-time, optional)

1. **Do not modify** `.wrangler/` (per instruction).
2. Run `scripts/import-miniflare-d1.mjs` (to be written) that:
   - Opens Miniflare sqlite **read-only** via `node:sqlite` or `better-sqlite3`
   - Reads all rows from `snapshots`
   - Opens target `CE_DB_PATH` (empty or new)
   - Runs `ensureSchema()`
   - Inserts rows only if target `COUNT(*) = 0` OR merges by `id`/`snapshot_at` without duplicate keys
3. Skip `_cf_METADATA` entirely.

Direct copy of the Miniflare sqlite file to `ce.db` may work technically but is **not recommended** due to extra tables and tooling coupling.

---

## 7. Browser `localStorage` inventory (planning only — not migrated in Phase 2)

| Key | Contents | Used by |
|-----|----------|---------|
| `ce-v4-swvxx-pct` | String — user-entered SWVXX reserve percentage | `Dashboard.tsx` — Capital view input; read on mount, written on change |
| `ce-v3-swvxx-pct` | Legacy string — old SWVXX key | `Dashboard.tsx` — read-only fallback on mount if v4 key absent |
| `ce-v4-positions` | JSON array of `PortfolioPosition` — manual IRA/Perps positions for Conviction view | `Dashboard.tsx` — Conviction view matrix, position detail, manual input form |
| `ce-v4-manual-evidence` | JSON array of `ManualEvidenceEntry` — human-verified evidence inbox entries | `Dashboard.tsx` — Data view manual evidence inbox (`manual-evidence/model.ts` shape) |

**Future server migration candidates:** all four keys (v3 read-only fallback can be dropped when server stores SWVXX).

---

## 8. What native SQLite migration removes (vs what stays)

### Database layer — can eventually remove (after cutover complete)

| Item | File/location |
|------|---------------|
| `getD1()` / `cloudflare:workers` in snapshots route | `app/api/snapshots/route.ts` |
| `drizzle-orm/d1` driver | `db/index.ts` |
| Miniflare D1 local state dependency for snapshots | `.wrangler/state/v3/d1/` (runtime artifact, not source) |
| `d1_databases` in Vite local binding config | `vite.config.ts` — when dev no longer needs Worker D1 |
| `d1` field in hosting metadata | `.openai/hosting.json` — only when hosted Sites deploy is abandoned |

### Application/build/runtime — **still required** after DB migration

| Item | Why it remains |
|------|----------------|
| `vinext` | App framework, build, `vinext start` production server |
| `vite` | Dev and build toolchain |
| `@cloudflare/vite-plugin` | Currently required for `npm run dev` Worker/RSC environment (until optional `dev:local` mode) |
| `wrangler` | Cloudflare plugin dependency; Worker build artifact |
| `worker/index.ts` | Worker entry for Cloudflare/Sites production artifact |
| `.openai/hosting.json` | Sites deployment metadata (until self-host only) |
| `app/chatgpt-auth.ts` | Optional SIWC helpers (unused by V4 dashboard) |
| `scripts/install-ci.sh`, etc. | Sites lifecycle tooling |

**Database dependency ≠ application runtime dependency.** Removing D1 does not remove Vinext/Cloudflare build plumbing until a separate self-host runtime migration.

---

## 9. Verification tests required before/after migration

### New tests to add (`tests/persistence.test.mts`)

Use temp DB path (`CE_DB_PATH` in temp dir) and `better-sqlite3` / store module directly (or HTTP against `vinext start` in integration variant).

| # | Test | Assertion |
|---|------|-----------|
| P1 | **Persistence** | Insert snapshot → close DB → reopen → same row count and `payload_json` |
| P2 | **History** | Insert 3 snapshots → `listSnapshots(20)` returns descending order with all fields |
| P3 | **Seed protection** | Pre-populate 1 row → init/GET path → still 1 row, not duplicate `seed-import` |
| P4 | **Empty initialization** | Empty DB → seed path → exactly 1 row with `trigger = 'seed-import'` |
| P5 | **API GET shape** | `GET /api/snapshots` returns `schema_version`, `rules`, `latest`, `history[]` |
| P6 | **API POST refresh** | `POST` after seed → new row, `latest` updated, `changed`/`report` present |

### Existing suite (must still pass)

| Command | Expectation |
|---------|-------------|
| `npm test` | 6 existing tests + new persistence tests |
| `npm run build` | Sites artifact still validates |
| `npm run lint` | Clean |

### Manual verification checklist

1. Start CE with native SQLite (`CE_DB_PATH` set).
2. `GET /api/snapshots` — history present.
3. `POST /api/snapshots` — refresh creates new history entry.
4. Stop process; restart.
5. History and latest snapshot unchanged.
6. Delete DB file only → first GET re-seeds once.

---

## 10. Proposed implementation commits

Adapted to actual code layout (snapshots route owns SQL today; `db/index.ts` unused by main app).

### Commit 1 — `feat(db): add native SQLite path config and connection`

- Add `better-sqlite3`, `@types/better-sqlite3`
- Add `db/config.ts` (`resolveDbPath()`)
- Add `.env.example` with `CE_DB_PATH`
- Rewrite `db/index.ts` for `drizzle-orm/better-sqlite3`
- Update `drizzle.config.ts` with file `dbCredentials`
- No route changes yet; no runtime switch

### Commit 2 — `refactor(db): centralize snapshot store operations`

- Add `db/snapshots-store.ts`: `ensureSchema`, `listSnapshots`, `insertSnapshot`
- Move SQL from `app/api/snapshots/route.ts`
- Add index creation to Drizzle migration (align migration with runtime)

### Commit 3 — `test: add snapshot persistence regression tests`

- `tests/persistence.test.mts` covering P1–P4 against temp `CE_DB_PATH`

### Commit 4 — `feat(api): use native SQLite store in snapshots route`

- Replace `getD1()` in `app/api/snapshots/route.ts` with store module
- Preserve GET/POST JSON shapes and seed/fallback behavior
- Runtime: use native SQLite when `CE_DB_PATH` / Node context; document dev behavior

### Commit 5 — `feat(scripts): optional Miniflare D1 import helper`

- `scripts/import-miniflare-d1.mjs` — logical row copy, read-only source

### Commit 6 — `chore(runtime): reduce D1 dev dependency` (optional, separate decision)

- Option A: Add `npm run dev:local` — Vite + vinext **without** `@cloudflare/vite-plugin` so dev uses same SQLite as production
- Option B: Keep `npm run dev` on Miniflare D1 until Phase 3; use `npm run start` + SQLite for Linux validation
- Remove `d1_databases` from `vite.config.ts` only when dev path no longer needs Worker D1

### Commit 7 — `docs: update AGENTS.md persistence section`

- Document `CE_DB_PATH`, native SQLite as Linux default, dev dual-runtime if retained

---

## 11. Risks and blockers

| Risk | Severity | Notes |
|------|----------|-------|
| **Worker vs Node runtime split** | **High** | `npm run dev` with `@cloudflare/vite-plugin` runs API routes inside workerd. `better-sqlite3` native bindings **do not run in Workers**. Native SQLite works in `vinext start` (Node `prod-server.js`). Plan must either accept dual-runtime during transition or add dev mode without Cloudflare plugin. |
| `better-sqlite3` native build | Low | Linux target is fine; aligns with existing Linux-only scripts. |
| `node:sqlite` experimental status | Low | Not recommended as primary driver given Drizzle integration gap. |
| Seed double-insert race | Low | Two concurrent first GETs could double-seed; rare; mitigate with transaction or `INSERT` only when count=0 in one transaction. |
| Index missing from migration | Low | Align Drizzle migration with runtime index before cutover. |
| Hosted Sites still on D1 | Medium | Production Sites deploy may still need D1 until full self-host; adapter may need dual backend longer than local-only migration. |
| `cloudflare:workers` import in route | Medium | Must be fully removed from snapshots path for native-only builds; dynamic import try/catch works for transition. |

### Blockers before self-hosting phase (beyond SQLite)

- Browser `localStorage` still holds user state
- Collectors still network-dependent on refresh
- IRA/Perps still demo placeholders
- Optional ChatGPT Sites / Worker deploy path may still need D1 binding

---

## Summary

| Question | Answer |
|----------|--------|
| **Recommended migration approach** | Centralize snapshot SQL in a `db` store module using **Drizzle + `better-sqlite3`**; configurable `CE_DB_PATH` defaulting to `~/.local/share/conviction-engine/ce.db`; refactor `app/api/snapshots/route.ts` only; optional Miniflare row import; defer `localStorage` and UI changes. |
| **Expected complexity** | **Medium** — small schema and query surface, but Worker/Node runtime split complicates dev/prod parity. |
| **Approximate files affected** | **8–12** |
| **Biggest risk** | API routes run in **workerd** during `npm run dev` — native SQLite cannot replace D1 there without a dev-mode change or accepting dual persistence during transition. |
| **Can existing schema remain unchanged?** | **Yes** |
| **Can existing API behavior remain unchanged?** | **Yes** — same GET/POST JSON, same seed-on-empty-only rule, same error fallback to bundled snapshot. |
