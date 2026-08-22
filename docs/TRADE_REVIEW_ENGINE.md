# Trade Review Engine

Trade Review is the deterministic process-learning layer for the sealed Perps sleeve. It uses one strategy evaluator for live decisions and historical replay. It never executes orders, calls an LLM, infers intent from P/L, or converts missing evidence into compliance.

## Evidence modes

| Mode | Evidence |
|---|---|
| `CONTEMPORANEOUS` | An immutable, direction-matched CE decision was valid before every material action. |
| `RECONSTRUCTED` | The versioned strategy was replayed at each action using only candles closed by that timestamp, and minimum rule coverage was met. |
| `PARTIAL_RECONSTRUCTED` | Causal replay was possible, but open policy, missing data, or pre-coverage origin prevented a full letter grade. |
| `NOT_GRADABLE` | There was not enough data for meaningful causal replay. |

No contemporaneous recommendation is required for reconstructed review. It is only required for the highest-confidence contemporaneous label.

## Campaign and event model

A campaign is exact `account + market + side`. Fill `startPosition`, fill side, and size reconstruct `ENTRY`, `ADD`, `PARTIAL`, `EXIT`, and reversals. A non-zero first observed position marks the campaign as beginning before fill coverage.

Every material event receives its own market snapshot and strategy evaluation. The campaign result aggregates those event reviews; campaign P/L is not an input to compliance.

## Coverage and grades

Every rule family is one of:

`GRADED_COMPLIANT`, `GRADED_DEVIATION`, `POLICY_OPEN`, `DATA_MISSING`, `IMPLEMENTATION_MISSING`, or `NOT_APPLICABLE`.

Missing categories never count as compliant. A letter grade requires at least 50% of applicable rule families to be graded. Below that threshold, the UI shows `PARTIAL REVIEW`; it does not display a misleading letter.

Current `ce-perps-v1` deliberately leaves HTF classification, ATR/no-chase thresholds, swing acceptance, R:R, partial requirements, runner exits, risk caps, and macro mapping open in the Canon. Historical replay records causal market features now, but those families remain `POLICY_OPEN` until a versioned policy decision exists.

## Behavioral grading for historical campaigns

Every reconstructed campaign also receives a separate **Behavioral Grade**: `A`, `B`, `C`, `D`, `F`, or `INSUFFICIENT_EVIDENCE`. This is an evidence-limited execution assessment, not a Canon or Strategy Compliance claim. Valid priced fills normally provide enough evidence for a behavioral grade even when the strict strategy result remains `NOT_GRADABLE`.

The behavioral layer judges only what is observable: priced fill behavior, position expansion/partials/churn, and causal 15-minute candle context when it exists. Historical stops, book risk, and macro permission remain explicitly unavailable and are never penalized. Its deterministic findings are `POSITIVE`, `NEUTRAL`, `MINOR_MISTAKE`, or `MAJOR_MISTAKE` (+1, 0, -1, -2); the score is normalized by applicable observed evidence units. Normalized scores map to `A` at ≥0.50, `B` at ≥0.15, `C` above -0.15, `D` above -0.50, and `F` otherwise. P/L never changes a behavioral grade.

The dashboard derives grade distribution, average grade, recurring positive behavior, common minor/major mistakes, observed price-impact totals, and market/side/size/time cohorts from these individual campaign findings. Observed price impact is descriptive only; it is not causal P/L attribution and is not a grade input.

## Outcome classes

- `VALID_LOSS`
- `COMPLIANT_WIN`
- `PROCESS_VIOLATION_PROFITABLE_OUTCOME`
- `PROCESS_VIOLATION_LOSING_OUTCOME`

Only fully gradeable reviews receive these classifications. Partial reviews keep outcome and process coverage separate.

## Versioning and persistence

Fills, candles, decisions, links, and reviews are distinct persisted objects. `trade_reviews_v2` is append-only and keyed by strategy version, review-engine version, and a deterministic input fingerprint, so recomputing `ce-perps-v2` does not overwrite `ce-perps-v1`.

Run:

```bash
npm run trade-review:replay
npm run trade-review:verify
```

The first command fetches missing public candle windows, persists them, replays every stored campaign, and prints exact coverage. Add `-- --no-fetch` to recompute only from persisted candles.

## Analytics

The dashboard aggregates deviations and strengths only from rule-eligible samples. MAE/MFE use campaign-period 15-minute candles; percentage and ATR normalization are shown where defensible. R normalization is withheld without a historical stop-distance risk unit. Process leak remains null unless a rule-defined counterfactual genuinely traded inside its valid window.

See [Historical Perp Replay](./HISTORICAL_PERP_REPLAY.md) and [Perp Decision Journal](./PERP_DECISION_JOURNAL.md).
