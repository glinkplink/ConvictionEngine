# Local runtime

Cloud/sandbox agents must not assume user-local paths, services, databases, ports, or runtime state are available. Use the machine-specific details below only when explicitly working on the user's local environment.

Do not put secrets in this file.

## Repository truth

Portable architecture that exists in the checkout everywhere:

| Fact | Current code |
|------|----------------|
| Default persistence | Native SQLite (`CE_PERSISTENCE` unset or `sqlite`) |
| Legacy persistence | Cloudflare D1 / Miniflare (`CE_PERSISTENCE=d1`) |
| SQLite path override | `CE_DB_PATH` (`~` expanded in Node) |
| Import-directory override | `CE_IMPORTS_PATH` (`~` expanded in Node) |
| Snapshot store | `db/snapshots-store.ts` → `db/sqlite-store.ts` or `db/d1-store.ts` |
| App state | `db/app-state-store.ts` (`application_state`) |
| Canonical local commands | `npm run dev:local`, `npm run build:local`, `npm run start:local` |
| Legacy Sites commands | `npm run dev`, `npm run build`, `npm run start` |
| Native bind | `0.0.0.0` (Vite in `vite.config.ts`; `start:local` via vinext) |
| Vite dev port | `3000` with `strictPort: true` |
| Node | `>=22.13.0` |

SQLite seeding inserts the bundled snapshot only when the database is genuinely empty. Existing snapshot rows are never replaced on startup. Server `application_state` is authoritative for SWVXX %, manual positions, and manual evidence; browser `localStorage` keys are legacy migration/backup only (`docs/BROWSER_STATE_MIGRATION.md`).

Failed public collectors preserve the last verified observation. Hosted user portfolio data is not in this Git repository.

Optional Perps LLM analysis shells out to a locally authenticated Codex CLI. The dashboard must run without it. Do not add API keys for that feature.

Legacy Sites/D1 remains in the tree (`db/index.ts`, `.openai/hosting.json`, `@cloudflare/vite-plugin`, wrangler, `app/chatgpt-auth.ts` unused by the V4 dashboard). Canonical self-hosted persistence is native SQLite. Do not opportunistically rip that plumbing out during unrelated work.

## User local-machine configuration

These values are this user's machine. Seeing them in source does not mean they exist in a cloud agent, CI, or another checkout.

| Item | This machine |
|------|----------------|
| Runtime data root | `/home/q/Documents/Data/conviction-engine-v4/` |
| Default SQLite path (also `db/config.ts` `DEFAULT_DB_PATH`) | `/home/q/Documents/Data/conviction-engine-v4/db/conviction.sqlite` |
| Default imports path (also `importers/config.ts`) | `/home/q/Documents/Data/conviction-engine-v4/imports/` |
| Always-on service | User systemd unit `conviction-engine.service` from `deploy/conviction-engine.service` |
| Boot persistence | `systemctl --user enable conviction-engine` plus `loginctl enable-linger q` (linger already on) |
| Service bind | port `3000`, `0.0.0.0`, `CE_PERSISTENCE=sqlite` |
| Startup bootstrap | `deploy/start-production.sh` runs `npm ci`, native rebuild, and `build:local` when artifacts are missing |
| Hostnames in Vite `allowedHosts` | `theimp`, `TheImp`, `terminal.local` |
| Production-local URL | `http://theimp:3000/` |
| Working directory in the unit | `/home/q/Documents/Projects/conviction-engine-v4` |

Rebuild, then `systemctl --user restart conviction-engine` when updating the always-on process. Do not run `dev:local` while that service owns port 3000.

`.env` / `.env.local` stay untracked. See `.env.example` for variable names only.
