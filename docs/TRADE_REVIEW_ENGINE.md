# Trade Review Engine

## Purpose and boundary

Trade Review is Conviction Engine's deterministic Perps process-review layer. It evaluates observed actions against versioned CE recommendations recorded at the time. It does not infer intent from P/L, use an LLM, or edit `PERP_STRATEGY_CANON.md`.

```text
Hyperliquid fills + stored CE recommendations
  -> deterministic campaign reconstruction
  -> reason codes and fixed values
  -> persisted review
  -> fixed UI templates
```

Observed fills, recorded recommendations, and review conclusions are separate persisted objects. A later result never rewrites the action or recommendation that existed at the time.

## Campaign reconstruction

A campaign is one account + exact Hyperliquid market identity + direction. It starts when a fill changes a signed position from flat to long or short and ends when it returns to flat or reverses. Entries, adds, partials, exits, and reversals derive from Hyperliquid `startPosition`, fill side, and size.

When the first available fill has a non-zero `startPosition`, the engine marks the campaign as starting before coverage. It remains partial rather than being falsely presented as a complete thesis. HIP-3 market names remain namespaced; the importer does not associate a closed fill with a current lookalike symbol.

## Historical coverage

The importer uses the official `userFills` newest page plus one `userFillsByTime` page immediately before it. Each response is capped at 2,000 fills, so V1 imports at most two pages per discovered master/subaccount. A full older page is recorded as partial coverage, not all-time history.

Hyperliquid retains only the newest 10,000 fills through the timed endpoint. Historical orders are a separate capped endpoint and are not used as a stand-in for stop-change history. The adapter has candle access, but V1 does not persist campaign-period candles.

## Contemporary versus reconstructed review

`CONTEMPORANEOUS` requires every material campaign action to match a stored CE recommendation with one strategy version. These campaigns can receive a process grade.

`RECONSTRUCTED` means fills were rebuilt after the fact. Without a stored recommendation, state, stop, risk policy, and market state, it cannot prove compliance or non-compliance. It displays `INSUFFICIENT HISTORICAL CONTEXT` and `NOT GRADED`.

## Recommendation record

The future recommendation engine writes an immutable structured record with account/market identity, strategy version, timestamp and expiry, official action, setup class, entry zone, structural stop, risk values where adopted, macro state, reason codes, and response window. Missing values stay missing; the review never substitutes generic 1%/2% risk or ATR assumptions.

## V1 deterministic taxonomy

| Classification | Required evidence |
|---|---|
| `CHASED_ENTRY` / `CHASED_ADD` | Entry/add against `HOLD / NO ADD`, `HOLD / ADD BLOCKED`, or outside a stored `BID RETEST` zone |
| `ADDED_WITHOUT_REPAIR` | Add plus stored `STRUCTURAL_REPAIR_REQUIRED` reason code |
| `IGNORED_INVALIDATION` | Stored `EXIT / INVALIDATED` and no campaign exit inside its response window |
| `VALID_STRUCTURAL_ENTRY` | Entry/add follows stored `ADD NOW` or `MOMENTUM ADD` context |
| `GOOD_RETEST_ENTRY` / `GOOD_SWEEP_RECLAIM_ENTRY` | Stored setup class plus compliant entry/add |
| `GOOD_RISK_CONTROL` | Stored action includes a structural stop and entry-risk value |
| `GOOD_PARTIAL` / `RESPECTED_INVALIDATION` | Matching stored `TAKE PARTIAL` or `EXIT / INVALIDATED` action |
| `VALID_LOSS` | Full recommendation coverage, no deviations, closed negative-result campaign |

The model reserves the full Canon taxonomy, including stop-tightening, risk, R:R, runner, HTF, macro-veto, and protection classes. V1 does not emit them until the Canon's open numeric rules and required historical observations exist.

## Grade, adherence, and strategy health

| Grade | Meaning |
|---|---|
| A | No deterministic deviations |
| B | One deviation |
| C | Two deviations |
| D | Three deviations |
| F | Four or more deviations |
| NOT GRADED | Missing context, recommendation coverage, or one strategy version |

Rule adherence shows eligible events, compliant events, and deviations; it never shows a denominator-free percentage. Rule performance aggregates fully reviewed, compliant campaigns by stored setup class. Negative average R is a `POSSIBLE STRATEGY PROBLEM` only at ten or more compliant campaigns and never auto-tunes the strategy.

## Process leak, MAE, and MFE

V1 intentionally withholds estimated process leak. It has no rule-defined counterfactual market replay or persisted campaign-period candle history, so a number would be hindsight. MAE/MFE are similarly unavailable until the appropriate candles are persisted and linked to each campaign interval.

## Persistence and recomputation

SQLite/D1 tables retain normalized fills, reconstructed campaigns, recommendations, reviews, and a sync audit log. Campaigns and reviews are derived and replaced after a requested history import or recommendation write. Historical recommendations retain their strategy version, so a later version cannot silently rewrite prior compliance.

## No-LLM verification

There is no model call, prompt, generated prose, or autonomous execution path in the importer, reconstruction engine, review engine, API, or UI. Human explanations are fixed templates driven by reason codes and stored values.

## V1 limits

- No historical CE recommendation store existed before this feature, so legacy behavior is normally reconstructed and ungraded.
- Existing Hyperliquid integration retained one current account snapshot; this importer is the first durable fill-history collector.
- Historical orders, stop amendments, account equity at each fill, HTF state, macro permission at each fill, and candle replay are not backfilled.
- Numeric risk caps, extension/ATR threshold, stop volatility tolerance, required partials, runner rules, and macro-perp mapping remain open policy questions in `PERP_STRATEGY_CANON.md`.
