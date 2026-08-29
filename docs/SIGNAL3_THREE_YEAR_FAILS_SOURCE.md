# Signal 3 — three-year Treasury-fails source decision

Status: **DEFERRED** (no approved free/official three-year source).
Verified: 2026-08-29. Docs-only. No collector, percentile math, or Signal 3 coverage change.

This record answers P2-2. It does not change Thesis Canon, thresholds, or `evaluateFundingGate`. Missing or partial evidence remains incomplete; it is not `Not triggered`.

## Canon fact that needs a source

Thesis Canon funding yellow includes, as one repo fact:

> five-day Treasury fails above 3× one-year median **and** three-year 95th percentile

Signal 3's named fails source is DTCC Treasury fails (daily). P2-1 (#36) already uses the public DTCC CSV for the **one-year median** leg only. The three-year 95th percentile is a **separate** comparison on the **same** DTCC Treasury-fails definition. A different fails series is a proxy and is not acceptable.

## Decision

**No free official source publishes the Canon DTCC daily Treasury-fails series with three years of history. Remain DEFERRED.**

Do not stretch the public one-year CSV into a three-year percentile. Do not substitute NY Fed / OFR primary-dealer fails, FRED Z.1 clearing balances, Treasury Fiscal Data, or SEC equity fails-to-deliver.

## Required fields

| Field | Record |
|---|---|
| Official name | None approved. The only matching public series is DTCC / FICC **Daily Total U.S. Treasury Trade Fails**, and its public download is a rolling one-year window. |
| URL | Public chart: [https://www.dtcc.com/charts/daily-total-us-treasury-trade-fails](https://www.dtcc.com/charts/daily-total-us-treasury-trade-fails). Public CSV used by P2-1: [https://www.dtcc.com/data/failsdata.csv](https://www.dtcc.com/data/failsdata.csv). |
| Series / field | CSV columns `Date`, `Treasury Fails Amount` (USD). Agency column is out of scope. |
| History length actually available | **250** settlement dates from **2025-08-28** through **2026-08-28** (365 calendar days). Trailer record `TRAILER,250`. Measured from the live CSV on 2026-08-29 (`Last-Modified: Sat, 29 Aug 2026 01:44:08 GMT`). |
| Release / availability lag | CSV `Last-Modified` was the calendar day after the latest settlement date. Canon already records fails as same-day to T+1. NY Fed Liberty Street Economics (2014) describes DTCC posting the prior day's totals each morning. DTCC does not publish a documented clock on the CSV itself. |
| License / access | Free public download of the rolling file. No login. Chart HTML was 403 from this research fetch; the CSV returned 200. |
| Can it compute a three-year 95th percentile of Treasury fails? | **No.** One year of daily observations cannot form a three-year percentile. |
| Why the public DTCC CSV is insufficient | The issuer's public product is a rolling one-year window. The live file matches that claim (365 days, 250 rows). A later P2-1 adapter cannot invent the missing two years. |

## Why the public DTCC CSV cannot be stretched

1. **Measured length.** The 2026-08-29 download is one calendar year, not three.
2. **Issuer window.** The official chart FAQ, as published on the DTCC Daily Total U.S. Treasury Trade Fails page, states that the downloadable chart data go back **one year from the most recent date**, and that the charts cover the previous day, week, month, or **previous 12 months**.
3. **Independent official description.** [NY Fed Liberty Street Economics, 19 Sep 2014](https://libertystreeteconomics.newyorkfed.org/2014/09/measuring-settlement-fails/) : "Fails data for the most recent year are available from DTCC’s website."
4. **Definition match.** That public series is the Canon DTCC / FICC GSD daily Treasury total. The defect is history length, not the field name.

A one-year sample used as if it were a three-year 95th percentile would be a fabricated threshold.

## Candidates checked and rejected

None of these is an approved three-year source for the Canon DTCC fact.

| Candidate | Official page | What it actually is | History (from the source) | Why rejected |
|---|---|---|---|---|
| DTCC public Treasury/Agency fails CSV | [failsdata.csv](https://www.dtcc.com/data/failsdata.csv), [chart](https://www.dtcc.com/charts/daily-total-us-treasury-trade-fails) | Daily FICC GSD `Treasury Fails Amount` (gross fails among netting members) | 250 dates, 2025-08-28–2026-08-28 | Matching definition; **insufficient length** |
| NY Fed Primary Dealer Statistics (FR 2004) | [Primary Dealer Statistics](https://www.newyorkfed.org/markets/counterparties/primary-dealers-statistics), [FR 2004 fails primer](https://www.newyorkfed.org/markets/pridealers_failsprimer.html) | Weekly **cumulative** fails to deliver / receive for **primary dealers only** | Tool states data from **28 Jan 1998** to present; primer states aggregated Treasury fails collected since **July 1990**. Release: Thursdays ~16:15 with the prior week's statistics | Official and long enough, but a **different definition** (weekly cumulative, dealer-only). Not a DTCC daily total. Not a proxy. |
| OFR Short-term Funding Monitor `nypd` | [OFR NYPD dataset](https://www.financialresearch.gov/short-term-funding-monitor/datasets/nypd/) | Republishes NY Fed primary-dealer statistics | Same weekly FR 2004 family. Treasury examples: `NYPD-PD_AFtD_T-A`, `NYPD-PD_AFtR_T-A` | Same different definition as NY Fed |
| FRED | [FRED](https://fred.stlouisfed.org/) | No DTCC / FICC daily Treasury-fails series found. Nearby hits are Z.1 clearing-party Treasury holdings and instrument discrepancies, not settlement fails | N/A for this fact | Wrong concept. Direct search of `treasury fails` / `settlement fails` did not return a FRED series ID for DTCC Treasury fails |
| Treasury Fiscal Data | [Dataset catalog](https://fiscaldata.treasury.gov/datasets/) | Debt, interest, and fiscal series | Catalog page retrieved 2026-08-29 had **no** matches for fail, settlement fail, DTCC, or FICC | Not a Treasury-fails feed |
| DTCC Treasury Kinetics | DTCC Data Services factsheet / learning page | FICC GSD **repo** activity, not settlement fails | Factsheet cites repo history back to 2011 | Different product |
| SEC fails-to-deliver | SEC equity FTD files | Listed-equity FTD | Multi-year | Different market and definition |

A licensed DTCC archive of the **same** daily `Treasury Fails Amount` series was not found as a free public download, and its history length was not verified from an official page. It is not approved here.

## What would lift DEFERRED

A later workstream may approve a source only if all of the following are true and documented from the issuer:

- official DTCC / FICC daily Treasury fails (same `Treasury Fails Amount` definition as the public CSV);
- at least three years of dated observations actually available at retrieval time;
- stated license/access (prefer free/official);
- stated release/availability lag.

Until then, `treasury_fails_three_year` stays unimplemented. Signal 3 stays honestly `PARTIAL`. Partial evidence cannot certify calm or `Not triggered`.

## Out of scope (this PR)

- Collector, percentile math, or wiring into `evaluateFundingGate`
- Changing Signal 3 coverage from `PARTIAL` to `FULL`
- Dealer/prime facts (P2-3)
- Edits to Thesis Canon, `docs/REGIME_EVIDENCE_REFRESH_CHECKLIST.md`, `collectors/dtcc.ts`, `collectors/fast-funding.ts`, or `engine/fast-funding.ts`
