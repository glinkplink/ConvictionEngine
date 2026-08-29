# Regime evidence refresh checklist

Status: investigation, execution order, and PR batching — no engine, Canon, runtime, or data changes are made by this document.

Goal: get trustworthy Regime evidence quickly without weakening Canon. This is deliberately ordered by dependencies and time-to-value: repair existing feeds, make the inexpensive manual gate real, restore the tractable funding facts, then build issuer-credit plumbing.

Non-negotiable: never turn missing, stale, or partial evidence into `Not triggered`. A gate needs evidence complete enough for the conclusion it makes; verified adverse event paths remain valid even when a broader calm/clear conclusion is unavailable.

## PR batching

Batch by **dependency and review surface**, not one PR per checkbox. Tightly coupled bullets in the same signal path land together. Operational steps (first verified review, manual refresh confirmation) ship in the same PR when they validate that PR's code, or immediately after when they require live data.

Cross-priority rule: merge each PR only after its own tests pass; run the P4 per-workstream checks before closing the PR.

## Findings behind the order

- Signals 2, 4, and 5 already collect public data. Their misleading stale labels come from clock-based freshness, not missing collectors.
- Signal 2 cannot simply move from `Hourly` to `Daily close`: FRED's DEXJPUS is a daily-observation series published through the Federal Reserve's H.10 release cadence. Its freshness must be release-aware, so a Friday observation is not made stale over a normal weekend merely by elapsed clock time. [FRED DEXJPUS](https://fred.stlouisfed.org/series/DEXJPUS)
- Signal 3 requests `TGCR`, but the official FRED ID is `TGCRRATE`. The remaining funding gaps are real: DTCC fails, three-year history, and dealer/prime evidence. [TGCR data](https://www.newyorkfed.org/markets/reference-rates/tgcr)
- Signal 9 is the fastest genuine coverage win: a current, verified seven-issuer review can make its evidence useful without a new market-data collector.
- Signal 7 is the larger workstream: its basket requires matched-maturity issuer-credit spreads, a frozen 63-session comparison, at least three fresh issuers for the basket path, and a separate verified credit-event path.

CHECK OFF EACH TO-DO AND CROSS OUT EACH PR ONCE COMPLETE.

## Priority 0 — Correct false stale/unknown states

~~Four PRs. Ship **P0-1** first (standalone hotfix); **P0-2** is ready to merge; **P0-3** and **P0-4** can follow in order or in parallel.~~

### ~~PR P0-1 — TGCR FRED ID fix~~ ✅ merged ([#8](https://github.com/glinkplink/ConvictionEngine/pull/8))

- [x] Replace the funding collector's `TGCR` FRED ID with `TGCRRATE`.
- [x] Add one TGCR collector regression test that asserts the requested ID and retains the returned observation date.

### ~~PR P0-2 — Signal 2 H.10 release-aware freshness~~ ✅ merged ([#9](https://github.com/glinkplink/ConvictionEngine/pull/9))

- [x] Add `released_at`/`available_at` to Signal 2 evidence only, preserving its existing `observed_at` and `checked_at` fields.
- [x] Make Signal 2 fresh through the next expected H.10 release plus a small documented grace period; do not use a generic hourly or daily-duration expiry for DEXJPUS.
- [x] Add one Signal 2 regression test: a valid Friday DEXJPUS observation remains usable through the normal weekend, becomes stale only after the expected release/grace window, and rejects an impossible availability order.

### ~~PR P0-3 — Signal 3 component retention and aggregation~~ ✅ merged ([#12](https://github.com/glinkplink/ConvictionEngine/pull/12))

- [x] Preserve each Signal 3 component's unexpired last-known-good observation after an individual source failure; record the failed attempt without replacing that component's evidence.
- [x] Reject a funding component with impossible timing (`observed_at > released_at`, when known, or `released_at > checked_at`); it must not contribute to the aggregate.
- [x] Define and test Signal 3 aggregation: all required current components can be `FULL`; an unexpired but incomplete set is `PARTIAL`; expired, missing, or impossible required evidence is `UNKNOWN` and displays `Waiting for data`.

### ~~PR P0-4 — Signals 4 and 5 market-session freshness~~ ✅ merged ([#15](https://github.com/glinkplink/ConvictionEngine/pull/15))

- [x] Give Signals 4 and 5 a market-session availability rule with a short publication grace period, so the prior completed bar does not turn stale while the next completed bar is still propagating.

## Priority 1 — Make Signal 9 a real current gate

Two PRs. **P1-1** is code; **P1-2** is the first live review that proves the gate.

### ~~PR P1-1 — Signal 9 coverage validation~~ ✅ merged ([#17](https://github.com/glinkplink/ConvictionEngine/pull/17))

- [x] Add the required seven-issuer coverage list to a Signal 9 `NO_EVENT` review: ORCL, CRWV, APLD, NBIS, IREN, EQIX, and DLR.
- [x] Reject a Signal 9 `NO_EVENT` conclusion that omits a covered issuer or its filing/credit-exhibit source.

### PR P1-2 — First complete Signal 9 review

- [ ] Perform and verify the first complete Signal 9 review; save the real source URLs, observation/check dates, review expiry, and `NO_EVENT`, `WATCH`, or `THRESHOLD_MET` conclusion.

## Priority 2 — Finish the tractable Signal 3 work

Three PRs. **P2-1** and **P2-2** can proceed in parallel; **P2-3** depends on both plus P0-3.

### ~~PR P2-1 — DTCC one-year Treasury-fails fact~~ ✅ merged ([#36](https://github.com/glinkplink/ConvictionEngine/pull/36))

- [x] Add a DTCC Treasury-fails adapter for the public CSV and retain raw date, Treasury value, source URL, release/availability time when available, and check time. [DTCC Treasury fails](https://www.dtcc.com/charts/daily-total-us-treasury-trade-fails?s=09)
- [x] Calculate only the supported Canon fact from that source: five-day Treasury fails versus its one-year median.

### PR P2-2 — Three-year fails source decision

- [ ] Identify and record the approved source for the separate Canon three-year Treasury-fails percentile; the public DTCC download alone cannot satisfy it.

### PR P2-3 — Dealer/prime fact and Signal 3 FULL rule

- [ ] Add a dedicated, reviewed `dealer/prime reduction` fact with its own source, dates, review expiry, and conclusion; pass it directly to `evaluateFundingGate` rather than using generic manual evidence as a proxy.
- [ ] Mark Signal 3 `FULL` only when rates, DTCC fails, facility operations, the three-year comparison, and the reviewed dealer/prime fact are current and valid. Leave it honestly `PARTIAL` while the one-year DTCC work is useful but incomplete.

## Priority 3 — Build Signal 7 issuer-credit evidence

Three PRs. **P3-1** → **P3-2** → **P3-3** (review is last).

### PR P3-1 — Frozen basket map and TRACE collector

- [ ] Freeze the Signal 7 issuer/bond map: issuer, exact instrument identifier, maturity, eligibility, and source URL. Do not select instruments dynamically.
- [ ] Add a TRACE collector that retains the dated inputs necessary to reproduce each issuer's matched-maturity credit spread; do not store only a final median.

### PR P3-2 — Basket calculation and conclusion guards

- [ ] Implement the frozen basket calculation: matched-maturity issuer-credit spread change over the Canon's 63-session comparison window, with at least three fresh issuers required for a basket-based conclusion.
- [ ] Add incomplete-basket tests: fewer than three fresh issuers cannot emit a basket-based `Not triggered` or clear conclusion.
- [ ] Preserve Signal 7's independent OR event path: a verified downgrade, failed financing, covenant/guarantee event, or lender loss can qualify even when TRACE basket coverage is incomplete.

### PR P3-3 — First complete Signal 7 review

- [ ] Perform the first complete Signal 7 review from the frozen basket and verified filing/rating events, with actual observation, check, and expiry dates.

## Priority 4 — Validate the integrated result

Three PRs, but **P4-1** is ongoing with every priority above; **P4-2** and **P4-3** close the workstream.

### PR P4-1 — Per-workstream refresh and E2E (ongoing)

Run before merging each P0–P3 PR.

- [ ] After each completed workstream, run the existing manual snapshot refresh once and confirm it uses the latest source-available observation; do not add a scheduler in this work.
- [ ] Add the relevant E2E freshness/coverage case as each workstream lands, rather than deferring all UI coverage to the end.

### PR P4-2 — Six-signal E2E integration test

Land after P0, P1, P2, and P3 code PRs are merged.

- [ ] Finish the six-signal E2E test for IDs `2, 3, 4, 5, 7, 9`: every displayed `Fresh`/`Aging` conclusion must have valid `observed_at <= released_at <= checked_at <= snapshot_at` where release time is known, an unexpired source-aware window, and sufficient coverage for that conclusion.

### PR P4-3 — Regime UI gate-label confirmation

Land with or immediately after P4-2.

- [ ] Confirm the Regime UI distinguishes `Not triggered`, `Watching`, `Confirmed`, and `Waiting for data` exactly as the evidence-completeness and expiry result requires.

## Done means

The tab may show `Not triggered`, `Watching`, or `Confirmed` only when its evidence is current and complete enough for that conclusion. A verified adverse event can still promote its event path with incomplete basket coverage. `Waiting for data` remains correct whenever the missing evidence would be required to claim a calm or non-triggered state.

Out of scope: changing Canon thresholds or state transitions, substituting proxy sources, scheduled/background collectors, bulk historical research, production refreshes, and deployment.
