# Conviction Engine V2 change log

## Changed

- Replaced the dense five-view research layout with nine decision-focused views: Home, Regime, Mania, Conviction, IRA, Perps, Capital, Data, and Research.
- Added cadence-aware presentation freshness (`FRESH`, `AGING`, `STALE`, `UNKNOWN`) without changing canonical observations or votes.
- Added explicit transition-gate observations, thresholds, distance/blockers, and freshness effects.
- Added a provisional Mania Heat methodology. It remains `NOT CLASSIFIED` until at least three eligible fresh pillars exist.
- Added the SWVXX one-way reserve, 15% floor, 25% base winner-profit sweep, and regime/Mania escalation map.
- Added visibly labeled dummy IRA and Perps account surfaces, position roles, expiry-buffer fields, causal-cluster heat, and deterministic stress scenarios.
- Turned Conviction into an operational Macro → Theme → Asset → Position → Action matrix.
- Added a first-class Data Health and Data Debt surface.
- Added a source-research assessment for ten candidate inputs.
- Added an in-product audit, source assessment, clearing clock, state history, and change log under Research.

## Canonical rules not changed

- All 14 Operating Model v1.5 signal thresholds.
- A, B1, B2, C, D0/D1/D2, T0/T1, C-M, and C-S logic.
- B2 slow-distribution and fast-shock requirements.
- Hysteresis and the rule that stale/missing inputs cast no positive vote.
- The separation between objective macro state and personalized portfolio decisions.

## New source candidates

- Cboe options market statistics.
- SEC EDGAR/Companyfacts and BDC datasets.
- New York Fed repo operations and reference-rate stack.
- FINRA TRACE issuer credit observations.
- CFTC Commitments of Traders.
- Circle and Tether issuer transparency surfaces.
- Census/BEA/Federal Reserve AI-buildout context.

These are research candidates and interfaces, not new canonical state inputs. Any v1.5 state-rule change still requires explicit approval.

## Unresolved data gaps

- Normalized point-in-time low-quality/unprofitable equity universe.
- Clean leveraged-product creations/redemptions across issuers.
- Frozen AI issuer basket with reliable marks and breadth.
- Private-credit tender/redemption extraction across vehicles.
- Warehouse, covenant, recontracting, and GPU residual-value dark data.
- Cross-venue crypto leverage history.
- More than one stored snapshot for true 24-hour, 7-day, and since-state-change deltas.

## Later local migration

- Keep macro signals, Mania observations, capital-policy decisions, and account data in separate normalized stores.
- Add `HyperliquidAdapter`, `SchwabAdapter`, CSV import, and local SQLite behind the existing UI contracts.
- Persist cadence calendars, source versions, and refresh attempts.
- Keep deterministic math outside LLM calls and keep personal holdings out of macro-state evaluation.
