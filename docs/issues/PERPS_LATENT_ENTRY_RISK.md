# Deferred: Latent Entry Risk (Hyper Core)

**Status:** Not implemented — follow-up issue.

## Problem

Non-reduce-only entry orders on markets with no currently open position can remain live after a position is closed. CE currently attaches open orders only to markets with non-zero positions, so these resting bids are fetched and then dropped.

Example: FARTCOIN resting bids after the position was closed.

## Scope for future fix

- Detect non-reduce-only entry orders on **Hyper Core / native DEX only** (not every HIP-3 DEX).
- Surface as **LATENT ENTRY RISK** — separate from stop-path risk and collateral stress.
- Do not include in exact current stop-path risk when no deterministic prospective stop exists for the future position.
- Do not pretend the order is protected.

## Out of scope for collateral stress PR

This issue is independent of Unified Account Ratio / collateral stress modeling.
