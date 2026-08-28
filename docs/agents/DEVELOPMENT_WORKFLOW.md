# Development workflow

Applies to local Cursor agents and to Grokbot-spawned engineers. This is not a role contract.

## Repository and branch

- Canonical repository: `https://github.com/glinkplink/ConvictionEngine.git`
- Canonical branch: `master` (not `main`)
- Fetch and inspect current `origin/master` before starting new work; do not assume a local `master` is current.
- One workstream per feature branch and isolated worktree where practical, especially when agents run in parallel on one filesystem.
- Do not merge or push directly to `master` without explicit authorization.
- Rebase or merge latest `master` only when needed, and without trampling another workstream's files.
- Parallel agents must avoid unnecessary shared-file churn. If two workstreams would edit the same files, stop and split or serialize the work.

## Commands

Node `>=22.13.0`. Writable project-scoped install/build paths use `scripts/sites-env.sh` and `.sites-runtime/`.

**Canonical native/local (SQLite)**

| Command | Purpose |
|---------|---------|
| `npm run install:ci` | Locked `npm ci` via `scripts/install-ci.sh` |
| `npm run dev:local` | Dev server, `CE_PERSISTENCE=sqlite` |
| `npm run build:local` | Native local production build |
| `npm run start:local` | Built native app, SQLite (run `build:local` first) |

**Legacy Sites / workerd (D1)**

| Command | Purpose |
|---------|---------|
| `npm run dev` | Miniflare D1, `CE_PERSISTENCE=d1` |
| `npm run build` | Production build + Sites artifact validation |
| `npm run start` | Built Vinext app (prefer `start:local` for SQLite) |
| `npm run validate:artifact` | Recheck an existing artifact manifest |

**Validation**

| Command | Purpose |
|---------|---------|
| `npm test` | Production `build` plus regression tests under `tests/` |
| `npm run lint -- --max-warnings 0` | Strict ESLint |
| `npm run build:local` | Native local production build |
| `git diff --check origin/master...HEAD` | CI whitespace check |
| `npm run db:generate` | Drizzle migrations after schema changes |

Trade-review helpers: `npm run trade-review:replay` and `npm run trade-review:verify` when that subsystem is in scope.

`npm test` is a full Sites build plus tests. Use it before claiming a change is verified; it is necessary, not proof of Canon correctness.

## Pull requests

PR-state progression is `docs/agents/PR_PROTOCOL.md`. That file is authoritative for risk class, gates, role boundaries, review, re-review, and `MERGE READY`. This section does not replace it.

- Open or update a PR against `master`.
- Describe why the change exists and what was verified.
- Add meaningful regression tests for behavior you change.
- Complete author verification before requesting independent review. Author QA is not independent review.
- `APPROVE`, `MERGE READY`, and merged are distinct states. Reviewer may `APPROVE` or `REQUEST CHANGES`. The author cannot declare `MERGE READY`. When Chief is in the loop, only Chief reports it, and only after the protocol's mergeability checks on the exact approved head.
- Do not merge unless explicitly authorized.
- Do not treat green CI as semantic correctness.

Machine-specific runtimes: `docs/agents/LOCAL_RUNTIME.md`.
