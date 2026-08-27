# Macro / economic / market-context data audit

**Branch:** `feature/macro-data-pipeline`
**Audit date:** 2026-08-27 (UTC)
**Scope:** Collectors, evidence freshness, snapshot refresh orchestration, canonical seed schema, engine gates, DATA/REGIME consumers (data layer only).
**Out of scope:** PERPS/IRA, Regime UI redesign, schedulers, paid APIs, DTCC/TRACE/issuer-credit expansion (checklist items are reference only).

This audit is independent of `docs/REGIME_EVIDENCE_REFRESH_CHECKLIST.md`. Checklist items appear below only where the code audit confirms them.

---

## 1. Architecture (preserve vs repair)

### Preserve

| Layer | Location | Role |
|-------|----------|------|
| Collector adapters | `collectors/*.ts` | Provider-specific fetch + parse; thin wrappers |
| Evidence semantics | `engine/evidence.ts` | Cadence expiry, H.10 release windows, VIX session lag, market-session rules, timeline guards |
| Gate evaluation | `engine/fast-funding.ts`, `engine/funding-components.ts`, `engine/stablecoin.ts`, `calculators/*` | Deterministic Canon logic on normalized series |
| Refresh orchestration | `app/api/snapshots/route.ts` | `POST` manual refresh; `copyForwardSnapshot` on failure |
| Persistence | `db/snapshots-store.ts`, `db/app-state-store.ts` | SQLite snapshot history + manual evidence inbox |
| Registry | `collectors/registry.ts` | Signal → cadence → implementation metadata |
| Seed schema | `data/canonical.ts` | Bundled `seedSnapshot` + signal shape |

**Refresh path:** `POST /api/snapshots` → `collect(previous)` → copy-forward base → parallel collector attempts → signal stamping → `applyCanonicalTransition` → `rebuildSnapshotDerivedFields` → persist. **No scheduler** (confirmed).

**Failure model:** Failed collector attempts record `FAILED` in `refresh_report`; prior signal observations and `funding_components` are retained (`copyForwardSnapshot`, `retainFundingComponent`). This matches Canon data-integrity rules.

### Repair (audit-justified)

| Issue | Location | Severity |
|-------|----------|----------|
| NY Fed repo parser reads deprecated `totalAmt`; API now exposes `totalAmtAccepted` / `totalAmtSubmitted` → **0 operations ingested** | `collectors/nyfed.ts` | **Broken** |
| Daily Yahoo market tickers always stamped `freshness: "LIVE"` regardless of session age | `app/api/snapshots/route.ts` | **Stale-risk / misleading** |
| Redundant `^VIX` Yahoo job fails (no volume on index); FRED `VIXCLS` already feeds Signal 2 and `market.VIX` | `app/api/snapshots/route.ts`, `collectors/market.ts` | **Broken / noisy** |

### Defer (documented gaps, not audit-justified repairs)

- DTCC Treasury fails adapter (not implemented; public CSV URL returns HTML, not CSV)
- Three-year fails percentile source (Canon requires separate source; P2-2 decision pending)
- Dealer/prime reduction fact (human-reviewed; not automated)
- Signal 7 TRACE frozen basket / issuer panel
- Signal 9 first live seven-issuer review (**user-gated — requires Billy**; do not start)
- Signal 12 ETF/derivatives panel
- Signal 10 second comparable dataset

---

## 2. Inventory (automated collectors)

Live checks run 2026-08-27 ~14:17 UTC from cloud agent (`scripts/audit-live-check.mts`, ephemeral). HTTP status and latest observations recorded below.

### 2.1 FRED (`collectors/fred.ts`)

**Method:** `fredgraph.csv?id={series}` (no API key).
**Transform:** `rejectFutureObservations`, `observationInstant(date)` → `T20:00:00.000Z`.
**Failure:** throws; refresh preserves prior observation.

| Series ID | Signal(s) | Latest obs (live) | History | Cadence | Consumer |
|-----------|-----------|-------------------|---------|---------|----------|
| `DEXJPUS` | 2 | 2026-08-21, 158.91 | 14,515 rows | H.10 weekly release-aware | `refreshFastFundingSignals` → yen gate |
| `VIXCLS` | 2 | 2026-08-26, 15.21 | 9,562 rows | VIX session lag rules | Signal 2 + `market.VIX` |
| `SOFR` | 3 | 2026-08-26, 3.64% | 2,192 rows | Daily T+1 | Funding components + spread facts |
| `SOFR25` | 3 | 2026-08-26, 3.62% | 2,192 rows | Daily | Dispersion fact |
| `SOFR99` | 3 | 2026-08-26, 3.72% | 2,192 rows | Daily | Dispersion fact |
| `TGCRRATE` | 3 | 2026-08-26, 3.62% | 2,193 rows | Daily | Spread fact (was `TGCR`, fixed P0-1) |
| `IORB` | 3 | 2026-08-26, 3.65% | 1,855 rows | Daily | Spread fact |
| `BAMLC0A4CBBB` | 6 | 2026-08-25, 1.00% | 794 rows (from 2023-08-28) | Daily T+1 | 63-obs change |
| `BAMLH0A0HYM2` | 6 | 2026-08-25, 2.70% | 794 rows | Daily T+1 | 63-obs change |
| `BAA10Y` | 6 | 2026-08-25, 1.62% | 10,604 rows | Daily T+1 | 63-obs change |

**Status:** All series HTTP 200; observations sane. ICE BBB/HY series have ~2 years history (sufficient for 63-session window).

### 2.2 NY Fed repo (`collectors/nyfed.ts`)

**URL:** `https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json`
**Signal:** 3 (`srf_facility` component, SRF stress fact)
**Live:** HTTP 200, **31 operations** in JSON.
**SRF identification (live schema):** `operationType` "Repo" + `operationMethod` "Full Allotment"; legacy `Standing Repo Facility` type string also matches. `Reverse Repo` (ON RRP) never counts as SRF. Amounts use accepted only (`totalAmtAccepted ?? totalAmt`).
**Thesis Canon (funding yellow, quoted):** “nonroutine SRF ≥$5B or primary credit/swaps/FIMA +$10B WoW; documented dealer/prime haircut or gross reduction. Exclude calendar technicals unless they persist.”
**Collector behavior (implementation, not Canon):** NY Fed may publish multiple qualifying SRF operations on one business day; accepted usage is summed by `operationDate`. The `srf_facility` fact votes on the latest knowable US business session as of `checkedAt` (~08:30 ET); present as-of rows vote SUM vs $5B, absent rows are incomplete/NA (not synthetic $0). Signal 3 escalation persistence remains `evaluateFundingGate()`, not the NY Fed collector.

### 2.3 Yahoo daily (`collectors/market.ts`)

**URL:** `query1.finance.yahoo.com/v8/finance/chart/{symbol}?interval=1d&range={range}`
**Signals:** 4 (QQQ, SOXX), 5 (SPY, RSP). No Yahoo `^VIX` job; `market.VIX` comes from FRED VIXCLS via `collectors/fast-funding.ts`.

| Symbol | Route labels (current code) |
|--------|-----------------------------|
| QQQ, SOXX, SPY, RSP | `CURRENT` / `STALE` / `UNKNOWN` via `dailyMarketTickerFreshness()` |
| VIX (`market.VIX`) | FRED VIXCLS daily close — `CURRENT` / `STALE` / `UNKNOWN`, not `LIVE` |

Signals 4/5 use `marketSessionExpiresAt` on the **signal**; `snapshot.market.*` uses session-aware freshness for completed daily bars.

### 2.4 Coinbase BTC (`collectors/crypto.ts`)

**URL:** `api.coinbase.com/v2/prices/BTC-USD/spot`
**Signal:** 12 (spot only; ETF/derivatives partial)
**Live:** HTTP 200, $79,554.79, `observedAt` = request time.
**Status:** Works. Correctly `LIVE` / partial coverage.

### 2.5 Stablecoin (`collectors/stablecoin.ts`)

| Source | Signal | Live result |
|--------|--------|-------------|
| DefiLlama USDT/USDC supply | 13 | OK; latest 2026-08-26 (~$183B USDT, ~$74B USDC) |
| Kraken USDT/USDC OHLC | 13 | OK (hourly peg VWAP) |
| Bitstamp USDT/USDC trades | 13 | OK |
| Tether transparency JSON | 13 | OK; report through 2026-06-30, **CURRENT** |
| Circle transparency HTML scrape | 13 | OK parse; report through 2026-06-26, **STALE** (>10-day weekly cadence) — correct engine behavior |

### 2.6 Underlying intraday quotes (`collectors/underlying-quote.ts`)

**Not part of regime refresh**; used for IRA/position UI with 2-minute cache and session-aware `mapUnderlyingQuoteStatus`. Separate from snapshot refresh.

### 2.7 Human-verified / not implemented (registry)

| Signal | Name | Path | Refresh |
|--------|------|------|---------|
| 1 | Runnable leverage | HUMAN_VERIFIED | FINRA monthly manual |
| 7 | AI issuer credit | PARTIAL | Filings/TRACE — basket incomplete |
| 8 | Semi-liquid private credit | HUMAN_VERIFIED | Filing review |
| 9 | Warehouse / revolver | HUMAN_VERIFIED | **First live review blocked on Billy (P1-2)** |
| 10 | Same-gen compute | PARTIAL | Second dataset missing |
| 11 | Physical clearing | HUMAN_VERIFIED | CBRE/JLL quarterly |
| 14 | Intervention | HUMAN_VERIFIED | Official releases |

Manual evidence merges via `/api/app-state` → `mergeVerifiedManualEvidence` on refresh.

---

## 3. Gap classification

### Broken

1. **NY Fed repo operation amounts** — `totalAmt` field absent; facility component always empty despite live API data (`collectors/nyfed.ts`).
2. **Yahoo `^VIX` daily job** — fails on volume filter; redundant with FRED `VIXCLS` path.

### Stale-risk (appearing current)

1. **`snapshot.market` daily tickers labeled `LIVE`** — completed daily bars should use session-aware `CURRENT`/`STALE` (`evaluateMarketSessionObservationStatus`). Research backlog in `data/cockpit.ts` notes similar LIVE mislabeling.

### Missing (design expects, not yet implemented)

1. DTCC one-year Treasury fails (`treasury_fails_one_year` — `implemented: false`)
2. Three-year fails percentile source (`treasury_fails_three_year`)
3. Dealer/prime reduction reviewed fact
4. Signal 7 frozen TRACE basket
5. Signal 12 ETF/derivatives confirmation
6. Signal 10 second dataset

*Not prioritized for this workstream unless independent audit finds breakage; checklist P2/P3 are reference only.*

### Inconsistent

1. **VIX dual source** — Signal 2 uses FRED `VIXCLS`; refresh also attempts Yahoo `^VIX` (fails). `market.VIX` ultimately from FRED when fast-funding succeeds.
2. **Signal 2 seed cadence "Hourly"** vs H.10 daily reality — refresh overwrites with release-aware fields; seed metadata stale but not decision-affecting after refresh.
3. **Circle reserves STALE, Tether CURRENT** — asymmetric issuer cadence (10 vs 100 days); engine handles correctly; Signal 13 remains PARTIAL.

### Valuable macro gaps (disciplined)

No additional economic series (CPI/NFP/etc.) recommended — not in Canon v1.5 signal set. Highest-value **future** work (not this PR): DTCC fails when an authoritative CSV/API is confirmed; Signal 9 human review when Billy is available.

---

## 4. Consumer map

| Consumer | Data used |
|----------|-----------|
| `app/api/snapshots/route.ts` | All automated refresh |
| `engine/macro.ts` | B2 transition demotion via `evidenceCanConfirmGate` |
| `engine/snapshot.ts` | `data_quality`, vetoes, `b2.*` nearest sync |
| `components/Dashboard.tsx` | HOME/REGIME/DATA views read `snapshot.signals`, `market`, `refresh_report` |
| `tests/fast-funding.test.mts` | Signals 2–3 pipeline |
| `tests/p1a-pipeline.test.mts` | Gate blocking, data quality, session freshness |
| `tests/stablecoin.test.mts` | Signal 13 |
| `tests/market-timestamps.test.mts` | Future-date rejection |
| `tests/persistence.test.mts` | SQLite + POST refresh |

---

## 5. Test coverage (macro-relevant)

| Area | Tests |
|------|-------|
| FRED parse / future rejection | `market-timestamps.test.mts`, `fast-funding.test.mts` |
| H.10 / VIX session / market session | `fast-funding.test.mts`, `evidence-timeline.test.mts`, `p1a-pipeline.test.mts` |
| Funding component retention | `fast-funding.test.mts` |
| Stablecoin gate | `stablecoin.test.mts` |
| Snapshot copy-forward | `snapshot.test.mts` |
| Persistence + POST refresh | `persistence.test.mts` |
| NY Fed repo parsing / SRF identification | `nyfed-repo.test.mts` |
| Market ticker freshness labeling | `market-freshness.test.mts`, `macro-p4-refresh.test.mts` |

---

## 6. Proposed sequence (smallest sensible)

| Priority | Item | Justification |
|----------|------|---------------|
| **1** | Fix NY Fed `totalAmtAccepted`/`totalAmtSubmitted` parsing | Broken live provider; Signal 3 facility component |
| **2** | Session-aware freshness for `snapshot.market` daily tickers | Misleading LIVE labels on completed bars |
| **3** | Remove redundant failing Yahoo `^VIX` job | Noise; FRED path is canonical for VIX |
| — | Document audit (this file) | Required deliverable |
| **Defer** | DTCC / TRACE / Signal 9 review / P4 UI | Not supported as immediate data-layer repairs |
| **Defer** | Circle scrape hardening | Works; STALE is correct given report age |

---

## 7. User / Chief of Staff actions

| Item | Owner |
|------|-------|
| Signal 9 first complete seven-issuer filing review (P1-2) | **Billy** — user-gated; do not start |
| DTCC three-year fails approved source (P2-2) | Chief of Staff / Canon owner |
| DTCC public CSV endpoint verification | Data workstream when prioritized |

---

## 8. Source / API limitations

- FRED CSV mirror: free, no key; lag varies by series (H.10 weekly for DEXJPUS).
- Yahoo Finance chart API: unofficial; no volume on indices (`^VIX`).
- NY Fed JSON: `totalAmtAccepted` (and legacy `totalAmt`) for accepted usage; `totalAmtSubmitted` is not interchangeable.
- DTCC: chart page HTTP 200; candidate CSV URL returns HTML (not usable without further research).
- Circle transparency: HTML scrape fragile; currently functional.
- DefiLlama / Kraken / Bitstamp / Coinbase: free public endpoints; subject to rate limits.
- No scheduler: manual `POST /api/snapshots` only.

---

## 9. Implementation log (this branch)

See commits on `feature/macro-data-pipeline`:

1. `docs(macro): add independent macro data layer audit`
2. `fix(macro): parse NY Fed repo accepted amounts for facility component`
3. `fix(macro): use session-aware freshness for daily market tickers`
4. `fix(macro): drop redundant failing Yahoo VIX market job`
5. `fix(macro): strip trailing whitespace in macro data audit`
6. `fix(macro): use NY Fed accepted amounts only for SRF usage`
7. `fix(macro): keep FRED VIX daily close as CURRENT not LIVE`
8. `test(macro): document P4-1 manual snapshot refresh`

---

## 10. P4-1 manual snapshot refresh (no scheduler)

**Deterministic CI test:** `tests/macro-p4-refresh.test.mts` mocks all external providers; normal `npm test` / CI does not call live FRED, Yahoo, NY Fed, Coinbase, DefiLlama, Kraken, Bitstamp, Tether, or Circle endpoints.

**Manual live verification:** `npm run macro-p4:live-refresh` (`scripts/run-macro-p4-live-refresh.ts`) runs `POST /api/snapshots` against live public endpoints in a temp SQLite database. Not part of the normal test suite.

**Command:** `POST /api/snapshots` via `app/api/snapshots/route.ts` (`collect()` / manual portable refresh).

**Recorded run:** 2026-08-27T14:41:18.604Z (cloud agent, temp SQLite DB, live endpoints).

| Check | Result |
|-------|--------|
| Collectors succeeded | 26 / 26 automated attempts; 0 failed |
| Latest daily observations | QQQ/SOXX/SPY/RSP 2026-08-26; DEXJPUS 2026-08-21; VIXCLS/SOFR/funding 2026-08-26; credit BBB/HY 2026-08-26, Baa 2026-08-25 |
| NY Fed facility component | 30 accepted operations ingested (submitted-only rows excluded) |
| `market.VIX` freshness | `CURRENT` (FRED VIXCLS daily close, not `LIVE`) |
| Daily market tickers | `CURRENT` (session-aware, not `LIVE`) |
| BTC spot | `LIVE` (intraday Coinbase spot — correct) |
| Signal 13 | `STALE` on Circle reserve report age (expected per issuer cadence) |

**Limitation:** Run uses live public endpoints; observation dates match source availability at run time and may lag calendar day on H.10 weekly series (DEXJPUS). No scheduler added.
