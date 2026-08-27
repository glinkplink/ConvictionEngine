# Conviction Engine — Agent Instructions

Conviction Engine (CE) is a personal deterministic portfolio/macro decision system. It translates rigorous underlying state and evidence into a highly human-readable decision interface.

This file is the universal bootstrap for **how any coding agent should work on CE**: local Cursor agents, Cursor Cloud Agents, agents spawned by Grokbots, and one-off implementation or debugging agents.

Canonical branch: `master` (not `main`). Canonical repository: `https://github.com/glinkplink/ConvictionEngine.git`.

This file does not outrank the Thesis Canon or other governing documents below.

## Authority

In order:

1. **Thesis Canon** — thesis, state, signal, evidence, conviction, mania, capital-policy, and decision semantics: `docs/1929_2026_Thesis_Operating_Model_v1.5_CANONICAL.md`
2. **Explicit CE contracts** — subsystem governing docs listed in `docs/agents/CONTEXT_INDEX.md` (for example Perp Strategy Canon and `docs/DATA_BOUNDARY.md`)
3. **Primary-source semantics** — official meaning of external feeds (FRED, FINRA, NY Fed, Hyperliquid, Schwab export layout, and similar)
4. **Existing code and tests** — implementation evidence, not policy authority

If implementation and a governing document disagree, surface the discrepancy. Do not silently change Canon to match code, and do not silently change code to “simplify” Canon.

## Universal invariants

- Deterministic decision logic is not casually changed.
- Human language is primary in the UI; internal codes belong in diagnostics.
- Missing evidence is not negative evidence.
- Stale evidence is not fresh evidence.
- Raw market telemetry is not automatically a decision-relevant change.
- Do not invent research, theses, catalysts, prices, or evidence.
- Preserve account separation (IRA vs Perps). Do not mix IRA/strategic conviction vocabulary with perp actions.
- Do not replace real positions with fake or example investments in production UI.
- Runtime operation should not require an LLM. An LLM may not choose state, action, or size.
- Prefer free/official data sources where practical.
- Source code and private runtime data remain separate. Secrets, live portfolio databases, credentials, and unencrypted personal backups never enter Git. See `docs/DATA_BOUNDARY.md`.

## Context routing

Before substantive work, consult `docs/agents/CONTEXT_INDEX.md` and read only the governing documents relevant to the subsystem being changed. Do not preload every referenced document.

## Environment

Local-machine runtime details are documented separately and must not be assumed to exist in cloud/sandbox environments. See `docs/agents/LOCAL_RUNTIME.md`.

## Workflow

Use `docs/agents/DEVELOPMENT_WORKFLOW.md` for branch isolation, commands, tests, and PR behavior. Do not merge or push directly to `master` without explicit authorization.

## Grokbot roles

`docs/agents/grokbots/` contains role-specific instructions for persistent Grokbots. These are not universal project instructions. Ordinary coding agents should not load or follow a Grokbot role document unless explicitly assigned that role.

## Product shape

CE V4 is a full-stack dashboard on [vinext](https://github.com/cloudflare/vinext) (Vite + Next.js App Router). Client navigation lives in `components/Dashboard.tsx` (not separate URL routes). Current views: Home, Regime, Mania, Conviction, IRA, Perps, Trade Review, Capital, Data, Research. Deterministic logic lives in `engine/`. Public-data adapters live in `collectors/`. Portable qVWAP and breadth calculators live in `calculators/`. The bundled seed snapshot and signal rules live in `data/canonical.ts`. `data/cockpit.ts` holds mania, capital-policy, and research inputs; quarantined example account rows there are not production UI. Persistence defaults to native SQLite, with a legacy Cloudflare D1 path for Sites-compatible development.

Decision model:

```
MACRO → THEME → ASSET → POSITION → ACTION
```

Macro is portfolio-wide permission (B1/B2/C). B2/C always overrides position-level conviction. IRA/strategic conviction and the sealed perp sleeve use separate engines and vocabularies.

IRA holdings are imported from Schwab Account Summary PDFs. Perps account facts come from a read-only Hyperliquid public-address integration. Optional Perps LLM analysis is a local Codex packet: not a required runtime dependency, and not a decision authority.
