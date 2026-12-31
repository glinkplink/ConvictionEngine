# Latent Entry Risk (Hyper Core)

**Status:** Implemented in the Hyperliquid snapshot and Perps UI (`latentEntryOrders`, **LATENT ENTRY RISK** panel).

## Problem

Non-reduce-only entry orders on native perp markets with no currently open position can remain live after a position is closed. Without a separate surface, resting bids on flat accounts were fetched for position association but never shown.

## Shipped behavior

- One native (`dex: ""`) `frontendOpenOrders` read per discovered account, including flat accounts; HIP-3 order reads remain active-position-only.
- Eligible orders: explicit non-reduce-only, non-position-TP/SL, native perp universe membership, no non-zero native position on the **same account**.
- Surfaced as **LATENT ENTRY RISK** above Open Positions; excluded from `positions`, stop-path risk, campaign accounting, UAR/post-adds stress, and CE posture.
- Failed native order reads or required native metadata for verification abort a fresh snapshot (`STALE` / `ERROR` per cache rules). Older snapshots without `latentEntryOrders` show unavailable coverage, not confirmed empty.

## Out of scope

Unified USDC / cross unrealized P&L collateral baseline (see Hyperliquid SDK issue #346) remains a separate stress follow-up.
