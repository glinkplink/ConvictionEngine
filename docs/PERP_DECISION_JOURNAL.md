# Perp Decision Journal

The Decision Journal is an append-only record of deterministic CE decisions. It is the evidence source for future contemporaneous review.

## Identity and validity

A record requires:

- unique decision ID;
- account;
- exact market identity;
- explicit `LONG` or `SHORT`;
- optional campaign identity;
- decision timestamp and `valid_from`;
- deterministic expiry and cancellation conditions;
- strategy and strategy-config versions.

Matching uses `account + market + side + version + validity`. A LONG decision can never bind to a SHORT campaign.

## Immutable lifecycle

The journal only inserts. Reusing an ID with different content is an error. A changed action, setup, zone, invalidation, risk context, macro permission, campaign state, or expired decision creates a new row.

Decision-relevant content has a stable fingerprint. An identical poll while the prior decision remains valid is suppressed. Polling status itself is not journal history.

Cancellation conditions are deterministic named codes. A decision is invalid when expired, explicitly cancelled, or when a stored cancellation condition appears in the evaluated condition set.

## Stored context

Records can retain action, setup, entry zone, momentum trigger, stop, structural invalidation, targets, partial percentage, account/position/campaign/book/incremental risk, market-state snapshot, macro state, reason codes, blocking codes, and response window. Missing fields remain null.

## Trade linkage

When fill events are reconstructed, the service links an event to the latest decision that was valid at the event timestamp and matches account, market, and side. Links are append-only. An unmatched event can receive reconstructed review later, but never the contemporaneous label.

## API

`PUT /api/trade-review` accepts structured decisions only. The response includes dashboard data plus:

```json
{ "journal": { "inserted": 1, "suppressed": 0 } }
```

No prose is interpreted and no trade is sent.

After each successful live Hyperliquid account refresh, open positions are
evaluated through the same shared evaluator and journaled. Under the current
open-policy v1 configuration the legal action is `MANUAL_REVIEW`; identical
30-second polls are suppressed, and a fresh record is eligible after the
five-minute validity window expires.
