Risk class: CRITICAL

Governing docs / Canon:
- `docs/PERP_STRATEGY_CANON.md` §15A theme registry and §22 / OPQ-12 (B2/C may block new risk; no invented B1 map; no unstated flatten)
- `docs/HYPERLIQUID_INTEGRATION.md` (namespaced HIP-3 market identity; read-only; not a trading-policy source)
- `docs/DATA_BOUNDARY.md` (disposable Lab SQLite only; no live portfolio DB mutation)
- `docs/1000X_LAB.md` (manual-only, live ARM blocked, JEV shadow-only)
- `docs/agents/DEVELOPMENT_WORKFLOW.md`

External source semantics (if applicable):
- Hyperliquid standard perp identity is the empty-string DEX. A non-empty DEX is a namespaced market (`dex:coin`). This release does not adopt shared-collateral or HIP-3 risk treatment.

Scope:
- Concurrent paper ARM slot race, Lab theme identity, namespaced-market workflow, and macro-permission wording. No threshold changes, no live trading, no scheduler, no LLM authority.

Expected files:
- `db/sqlite-thousandx-lab-store.ts`
- `engine/thousandx-lab/macro.ts` (new)
- `engine/thousandx-lab/policy.ts`
- `engine/thousandx-lab/risk.ts`
- `engine/thousandx-lab/validation.ts`
- `lib/thousandx-lab/service.ts`
- `data/thousandx-lab.ts`
- `components/ThousandXLab.tsx`
- `components/thousandx-lab/PlanEditor.tsx`
- `components/thousandx-lab/RiskCheck.tsx`
- `components/thousandx-lab/ManualTicket.tsx`
- `tests/1000x-lab-arm-child.mts`
- `tests/1000x-lab-service.test.mts`
- `tests/1000x-lab-domain.test.mts`
- `tests/1000x-lab-ui.test.mts`
- `docs/1000X_LAB.md`
- this plan

Intended behavior:
- Two real processes race the last campaign slot. Exactly one ARM commits. The persisted `ARMED` count is the two fillers plus that one winner. Child failure reports include exit code, signal, stdout, and stderr.
- Lab book/theme risk uses `classifyPerpTheme` on the coin. Submitted `correlated_theme` is not a capacity key. ETH resolves to Crypto. `UNCLASSIFIED` blocks new Lab risk with `THEME_CLASSIFICATION_INCOMPLETE`, no planned size, and no ARM. No Other bucket.
- `dex !== ""` may be snapshotted. Check, size, and ARM are blocked with the standard-perps-only reason.
- With no server-side fresh macro fact, the result says CE macro permission is NOT EVALUATED and is a setup/risk calculation only. A supplied fresh `B2` or `C*` code vetoes new risk only. No B1 map. No flatten. Live ARM stays blocked.
- JEV remains collection-only and is not read by check or ARM.

Invariants:
- Manual ticket only. No signing, orders, or wallet access.
- Live-account ARM stays blocked.
- Risk fractions stay 2% pre-validation; 4% and 6% are not enabled.
- Deterministic engine. No LLM decision. No scheduler.
- Prior paper P&L, terminal outcome, revision, target, receipt, BTC benchmark, and selection-binding fixes stay.

Failure modes / edge cases:
- SQLite writer contention must not be serialized in the test, mocked, skipped, or retried until green.
- A user label such as `crypto-beta-2` must not split Crypto exposure.
- An unclassified coin labeled `Crypto` must not become Crypto.
- Reserved unclassified material downside blocks a new capacity claim.
- Fresh B1 must not be treated as permission. Stale B2 must not be treated as fresh.
- Namespaced GOLD must not receive a paper-eligible ticket.

Tests to add:
- Keep the two-process last-slot ARM test; extend its failure record.
- Adversarial theme labels versus Crypto aggregation; unclassified block and no ARM.
- Standard perp versus `dex !== ""` snapshot/check/ARM.
- Macro NOT EVALUATED by default; fresh B2/C veto without flattening; fresh B1 and stale B2 do not invent a map.
- UI copy: no unqualified “Eligible hypothetical”; no editable theme identity; namespaced markets called inspection-only.

DONE WHEN:
- Focused Lab tests pass, including the real concurrent ARM case.
- Focused ESLint on changed Lab files passes.
- `npm run build:local` passes.
- JEV still cannot change check output.
- The unwired macro-snapshot choice is documented as an owner decision.

Known assumptions / ambiguities:
- A fresh canonical CE macro snapshot is not wired. Choosing the snapshot row and the freshness bar would be an unadopted policy decision (OPQ-12 plus Lab owner decision 2). The veto function exists only for an explicit server-side fact. Production Lab checks receive no fact and stay NOT EVALUATED.
- Isolated runs of the current ARM test passed here. `{ok:false,error:""}` is the harness result when a child exits with no captured bytes, because the closer discards exit code and signal. The store’s manual `BEGIN` / `ROLLBACK` can throw a second error from `ROLLBACK` and lose the first. The fix uses better-sqlite3’s immediate transaction and reports the child process result. It does not weaken the one-winner assertion.
