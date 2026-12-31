# Agent context index

Routing table only. Read the documents named for the subsystem you are changing. Do not preload this list.

Role-specific Grokbot contracts under `docs/agents/grokbots/` are **not** standard prerequisites. Load them only when you are assigned that role.

## Global decision semantics

**Authority**

- `docs/1929_2026_Thesis_Operating_Model_v1.5_CANONICAL.md` — Thesis Canon (v1.5)

**Read when** modifying states, macro posture, evidence semantics, conviction, capital policy, mania logic, historical analogues, thesis validity, or signal definitions.

## Macro / regime / evidence

**Authority**

- Thesis Canon
- Primary-source pages and release calendars for the feed being changed (FRED, FINRA, NY Fed, and similar)

**Operational, not policy**

- `docs/REGIME_EVIDENCE_REFRESH_CHECKLIST.md` — current refresh workstream order

**Read when** touching `collectors/`, `calculators/`, `engine/macro.ts`, `engine/evidence.ts`, related signal engines, snapshot refresh (`app/api/snapshots/route.ts`, `engine/snapshot.ts`), freshness/timestamps, or manual evidence (`manual-evidence/`).

## PERPS

**Authority**

- `docs/PERP_STRATEGY_CANON.md` — sealed-sleeve trading policy
- Thesis Canon — portfolio-wide permission and sealed-speculation constraints
- `docs/HYPERLIQUID_INTEGRATION.md` — read-only account/market facts, normalized order semantics, and downstream analysis boundaries; not a trading-policy source

**Implementation contracts (not policy)**

- `docs/TRADE_REVIEW_ENGINE.md`
- `docs/HISTORICAL_PERP_REPLAY.md`
- `docs/PERP_DECISION_JOURNAL.md`
- `docs/issues/PERPS_LATENT_ENTRY_RISK.md` — native resting entry exposure when flat; UI and snapshot contract

**Read when** touching perp positions, risk, campaigns, Hyperliquid data, pending orders, TP/payoff paths, LLM analysis packets, position sizing, risk classification, trade review, or replay.

## 1000x Lab

**Authority**

- `docs/1000X_LAB.md` — Lab contract

**Read when** touching the 1000x Lab.

## IRA

There is no separate IRA strategy canon. Strategic conviction remains the Thesis Canon.

**Import / account-fact contract**

- `docs/BROKERAGE_IMPORT.md`

**Read when** touching Schwab import, IRA holdings, allocation/dry powder, IRA position detail, or option exit planning.

## Data / privacy

**Authority**

- `docs/DATA_BOUNDARY.md` — source vs private runtime data

**Related contracts**

- `docs/BROWSER_STATE_MIGRATION.md` — server `application_state` vs legacy browser keys
- `docs/SQLITE_MIGRATION_PLAN.md` — historical SQLite migration plan; not live feature status

**Read when** touching persistence, secrets, imports on disk, or anything that could put private portfolio data in Git.

## UI

No dedicated UI architecture document exists.

**Inspect when changing views or layout**

- `components/Dashboard.tsx`
- `app/globals.css`

Human-readable language is primary. Internal codes belong in diagnostics.

## Runtime

- `docs/agents/LOCAL_RUNTIME.md`

Cloud/sandbox agents must not assume user-local paths, services, or databases exist.

## Development workflow

- `docs/agents/DEVELOPMENT_WORKFLOW.md` — branch isolation, commands, tests
- `docs/agents/PR_PROTOCOL.md` — mandatory PR-state protocol (risk class, gates, review, merge-ready, role economy)
- `docs/agents/PR_TEMPLATES.md` — fill-in skeletons for PLAN, AUTHOR VERIFY, CRITICAL review matrix, and MERGE READY

Load `PR_PROTOCOL.md` before opening, reviewing, or advancing a pull request. Load `PR_TEMPLATES.md` only for the stage you own: Engineer uses PLAN and AUTHOR VERIFY; Reviewer uses the CRITICAL REVIEW MATRIX; Chief uses MERGE READY.

## Grokbot roles

- `docs/agents/grokbots/README.md`

Load a role document only if you are that persistent Grokbot or were explicitly assigned the role. Ordinary local Cursor agents should ignore this directory.
