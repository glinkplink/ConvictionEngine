# Historical Perp Replay

## Architecture

```text
stored fills
  -> exact campaign/event reconstruction
  -> cached Hyperliquid candles
  -> causal market snapshot at each event T
  -> evaluatePerpState(..., strategy version)
  -> rule-family coverage and findings
  -> immutable versioned campaign review
```

`engine/perp-strategy.ts` is the shared pure evaluator. Historical replay, future live recommendations, fixtures, and later backtests use the same input/output contract.

## No-lookahead guarantee

`buildReplayMarketState` rejects every candle whose `closedAt` is later than the action timestamp. ATR, EMA, prior-range telemetry, and recent-candle state are calculated only after that filter. Campaign outcome candles are used separately for MAE/MFE and never enter the decision snapshot.

The regression test mutates a future candle radically and requires the earlier decision to remain byte-for-byte identical.

## Candle collection and caching

Replay requests 120 bars of lookback for 1W, 1D, 4H, 1H, 30m, and 15m around material events. Campaign-period 15m windows support MAE/MFE. Overlapping market/timeframe windows are merged and long spans are chunked below the exchange response cap. Closed candles are cached by `market + interval + started_at`.

Failures are recorded per window. A failed market or timeframe reduces coverage; it does not fabricate candles or prevent unrelated campaigns from replaying.

## Strategy versions

Every replay stores `strategy_version`, `strategy_config_version`, and an input fingerprint. A later policy version creates another review row. Dashboard selection prefers the current strategy version, while older review rows remain auditable.

For trades predating CE, the UI says reconstructed using the selected version; it never claims CE issued that decision live.

## Current limitations

- Historical fills do not provide stop/TP amendments or cancelled unfilled orders.
- Exact account/book risk and contemporaneous macro permission are not available for the imported history.
- Several process rules remain open policy in `PERP_STRATEGY_CANON.md`; replay stores features but does not invent thresholds.
- Hyperliquid candle availability can vary by old or delisted market.
- MAE/MFE are outcome analytics, not evidence that an action was compliant.
