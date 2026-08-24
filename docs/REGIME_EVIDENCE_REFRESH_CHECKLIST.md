# Regime evidence refresh checklist

Status: investigation and execution order only — no engine, Canon, runtime, or data changes are made by this document.

Goal: get trustworthy Regime evidence quickly without weakening Canon. This is deliberately ordered by dependencies and time-to-value: repair existing feeds, make the inexpensive manual gate real, restore the tractable funding facts, then build issuer-credit plumbing.

Non-negotiable: never turn missing, stale, or partial evidence into `Not triggered`. A gate needs evidence complete enough for the conclusion it makes; verified adverse event paths remain valid even when a broader calm/clear conclusion is unavailable.

## Findings behind the order

- Signals 2, 4, and 5 already collect public data. Their misleading stale labels come from clock-based freshness, not missing collectors.
- Signal 2 cannot simply move from `Hourly` to `Daily close`: FRED's DEXJPUS is a daily-observation series published through the Federal Reserve's H.10 release cadence. Its freshness must be release-aware, so a Friday observation is not made stale over a normal weekend merely by elapsed clock time. [FRED DEXJPUS](https://fred.stlouisfed.org/series/DEXJPUS)
- Signal 3 requests `TGCR`, but the official FRED ID is `TGCRRATE`. The remaining funding gaps are real: DTCC fails, three-year history, and dealer/prime evidence. [TGCR data](https://www.newyorkfed.org/markets/reference-rates/tgcr)
- Signal 9 is the fastest genuine coverage win: a current, verified seven-issuer review can make its evidence useful without a new market-data collector.
- Signal 7 is the larger workstream: its basket requires matched-maturity issuer-credit spreads, a frozen 63-session comparison, at least three fresh issuers for the basket path, and a separate verified credit-event path.

## Priority 0 — Correct false stale/unknown states

- [ ] Add `released_at`/`available_at` to Signal 2 evidence only, preserving its existing `observed_at` and `checked_at` fields.

- [ ] Make Signal 2 fresh through the next expected H.10 release plus a small documented grace period; do not use a generic hourly or daily-duration expiry for DEXJPUS.

- [ ] Add one Signal 2 regression test: a valid Friday DEXJPUS observation remains usable through the normal weekend, becomes stale only after the expected release/grace window, and rejects an impossible availability order.

- [ ] Replace the funding collector's `TGCR` FRED ID with `TGCRRATE`.

- [ ] Add one TGCR collector regression test that asserts the requested ID and retains the returned observation date.

- [ ] Preserve each Signal 3 component's unexpired last-known-good observation after an individual source failure; record the failed attempt without replacing that component's evidence.

- [ ] Reject a funding component with impossible timing (`observed_at > released_at`, when known, or `released_at > checked_at`); it must not contribute to the aggregate.

- [ ] Define and test Signal 3 aggregation: all required current components can be `FULL`; an unexpired but incomplete set is `PARTIAL`; expired, missing, or impossible required evidence is `UNKNOWN` and displays `Waiting for data`.

- [ ] Give Signals 4 and 5 a market-session availability rule with a short publication grace period, so the prior completed bar does not turn stale while the next completed bar is still propagating.

## Priority 1 — Make Signal 9 a real current gate

- [ ] Add the required seven-issuer coverage list to a Signal 9 `NO_EVENT` review: ORCL, CRWV, APLD, NBIS, IREN, EQIX, and DLR.

- [ ] Reject a Signal 9 `NO_EVENT` conclusion that omits a covered issuer or its filing/credit-exhibit source.

- [ ] Perform and verify the first complete Signal 9 review; save the real source URLs, observation/check dates, review expiry, and `NO_EVENT`, `WATCH`, or `THRESHOLD_MET` conclusion.

## Priority 2 — Finish the tractable Signal 3 work

- [ ] Add a DTCC Treasury-fails adapter for the public CSV and retain raw date, Treasury value, source URL, release/availability time when available, and check time. [DTCC Treasury fails](https://www.dtcc.com/charts/daily-total-us-treasury-trade-fails?s=09)

- [ ] Calculate only the supported Canon fact from that source: five-day Treasury fails versus its one-year median.

- [ ] Identify and record the approved source for the separate Canon three-year Treasury-fails percentile; the public DTCC download alone cannot satisfy it.

- [ ] Add a dedicated, reviewed `dealer/prime reduction` fact with its own source, dates, review expiry, and conclusion; pass it directly to `evaluateFundingGate` rather than using generic manual evidence as a proxy.

- [ ] Mark Signal 3 `FULL` only when rates, DTCC fails, facility operations, the three-year comparison, and the reviewed dealer/prime fact are current and valid. Leave it honestly `PARTIAL` while the one-year DTCC work is useful but incomplete.

## Priority 3 — Build Signal 7 issuer-credit evidence

- [ ] Freeze the Signal 7 issuer/bond map: issuer, exact instrument identifier, maturity, eligibility, and source URL. Do not select instruments dynamically.

- [ ] Add a TRACE collector that retains the dated inputs necessary to reproduce each issuer's matched-maturity credit spread; do not store only a final median.

- [ ] Implement the frozen basket calculation: matched-maturity issuer-credit spread change over the Canon's 63-session comparison window, with at least three fresh issuers required for a basket-based conclusion.

- [ ] Add incomplete-basket tests: fewer than three fresh issuers cannot emit a basket-based `Not triggered` or clear conclusion.

- [ ] Preserve Signal 7's independent OR event path: a verified downgrade, failed financing, covenant/guarantee event, or lender loss can qualify even when TRACE basket coverage is incomplete.

- [ ] Perform the first complete Signal 7 review from the frozen basket and verified filing/rating events, with actual observation, check, and expiry dates.

## Priority 4 — Validate the integrated result

- [ ] After each completed workstream, run the existing manual snapshot refresh once and confirm it uses the latest source-available observation; do not add a scheduler in this work.

- [ ] Add the relevant E2E freshness/coverage case as each workstream lands, rather than deferring all UI coverage to the end.

- [ ] Finish the six-signal E2E test for IDs `2, 3, 4, 5, 7, 9`: every displayed `Fresh`/`Aging` conclusion must have valid `observed_at <= released_at <= checked_at <= snapshot_at` where release time is known, an unexpired source-aware window, and sufficient coverage for that conclusion.

- [ ] Confirm the Regime UI distinguishes `Not triggered`, `Watching`, `Confirmed`, and `Waiting for data` exactly as the evidence-completeness and expiry result requires.

## Done means

The tab may show `Not triggered`, `Watching`, or `Confirmed` only when its evidence is current and complete enough for that conclusion. A verified adverse event can still promote its event path with incomplete basket coverage. `Waiting for data` remains correct whenever the missing evidence would be required to claim a calm or non-triggered state.

Out of scope: changing Canon thresholds or state transitions, substituting proxy sources, scheduled/background collectors, bulk historical research, production refreshes, and deployment.
