# Hyperliquid read-only integration

## Security and configuration

Conviction Engine uses only a public Hyperliquid account address. It never reads
or requests a private key, seed phrase, agent key, signing authority, or any
trading permission. The integration contains no endpoint or UI control for
orders, cancellations, leverage changes, transfers, withdrawals, or TP/SL
modification.

The Perps tab accepts a 42-character Ethereum-style public address and stores
it server-side in the existing `application_state` SQLite/D1 table under
`hyperliquid_master_address`. For local bootstrap only, it also recognizes
`HL_MASTER_ADDRESS`, `HYPERLIQUID_MASTER_ADDRESS`, or
`HYPERLIQUID_WALLET_ADDRESS`; a saved address takes precedence over that
environment fallback. The public address is configuration, not a repository
secret, but `.env` remains untracked.

## Official API boundary

All live reads are HTTPS `POST` requests to Hyperliquid's official
`https://api.hyperliquid.xyz/info` endpoint. The server-side adapter uses:

- `userRole` to reject an agent-wallet address;
- `subAccounts` to discover actual account addresses automatically;
- `perpDexs`, `clearinghouseState`, and `metaAndAssetCtxs` for standard and
  HIP-3 account/market facts;
- `frontendOpenOrders` for existing limit, reduce-only, trigger, TP, SL, and
  position-TP/SL orders;
- `userFills` and `portfolio` for limited recent context and available account
  P/L periods;
- `candleSnapshot` for current analysis packets and causal historical replay; and
- typed `l2Book` and `recentTrades` methods for future market-microstructure
  ingestion.

The React UI receives only normalized facts. Raw request/response shapes remain
inside `lib/hyperliquid-client.ts`, rather than becoming a UI contract.

## Accounts, DEXes, and market identity

The configured address is treated as the master account. Discovered
subaccounts use the `subAccountUser` address returned by Hyperliquid for every
subsequent account query. The adapter never substitutes an agent wallet.

Each account is queried across the standard perp DEX and every DEX named by
`perpDexs` so HIP-3 **positions** keep a namespaced market identity. Overview
equity does **not** sum HIP-3 DEX clearinghouse balances. Unified and
portfolio-margin accounts use Hyperliquid's portfolio-day `accountValueHistory`
minus staking-account HYPE (delegated, undelegated, and pending-to-spot
balances) as Account Value. Spot HYPE remains included so Account Value tracks
Hyperliquid Portfolio Value for the tradable spot balance. USDC Balance is
`spotClearinghouseState` USDC `total`. Available Balance is
`tokenToAvailableAfterMaintenance` for USDC — not `withdrawable` and not
USDC `total - hold`. Non-USDC spot tokens are not treated as USDC perp
collateral. Standard-mode accounts use the native (empty-string DEX)
clearinghouse only.

A position preserves all of:

- account identity and name;
- DEX;
- Hyperliquid coin;
- canonical CE market ID; and
- display symbol.

For a HIP-3 DEX, the canonical market ID is namespaced, for example
`xyz:XYZ100`. This makes equal display symbols on different DEXes distinct and
is also the identifier supplied to `candleSnapshot` for HIP-3 candles.

## Normalized facts

The current snapshot contains account value, notional, margin used,
withdrawable balance, open-position count, positions, DEX/account breakdown,
current market context, account P/L history, associated orders, and recent
unambiguous fills. A position carries its signed direction, absolute size,
entry, mark, value, unrealized P/L, return on equity, leverage/margin mode,
liquidation price, funding, open interest, previous-day price, daily notional
volume, and fact-derived risk display metrics.

Optional `latentEntryOrders` on every successful fresh snapshot lists
native perp resting entries on flat markets for that account: account ID,
order ID, market ID, side, order type, limit and trigger prices, remaining
size, limit notional (non-trigger limits only), and trigger flag. Trigger
orders retain unknown fill economics; limit notional is `limitPx × sz` at the
resting bound. Native membership comes from the `meta` universe independently
of price-context availability. Incomplete native order coverage, unknown
eligibility flags, invalid native position sizes, or a candidate missing from
the native universe abort the fresh snapshot. Spot, outcome, and namespaced
markets are excluded from candidate verification.
Cached snapshots without the field leave UI coverage
unavailable rather than confirmed empty.

Open order normalization preserves Hyperliquid's explicit `isTrigger`,
`triggerCondition`, `isPositionTpsl`, order type, side, market, reduce-only flag,
price, and quantity. Only matching closing-side reduce-only or position TP/SL
orders are eligible for exit classification. Native TP and stop triggers retain
their types; a reduce-only limit on the favorable side of the current mark is a
maker TP, while an otherwise untyped trigger on the protective side is a stop.
Trigger orders use trigger price. A trigger with zero size or position TP/SL
metadata closes the remaining exposure in the relevant waterfall. Resting
limit orders use their limit price and explicit quantity.
Fill association fails closed when a non-namespaced symbol is ambiguous
across DEXes.

The HTTP integration supplies account and market facts only; it is not a
trading-policy source. Downstream deterministic engines use those normalized
facts for live-risk diagnostics, Decision Journal records, replay, and review,
without converting the adapter itself into a Theme, Asset, Position-state, or
Action authority.

## Read-only risk and payoff analysis

The Perps surface computes deterministic diagnostics from the normalized
snapshot without sending orders:

- active stops and pending adverse-path entries feed stop-path risk;
- recent fills support bounded current-campaign reconstruction and Trade Review;
- persisted fill history also refreshes on Perps and Trade Review loads and after **Refresh account**, keeping closed-campaign performance aligned with actual fills without background polling;
- active take-profit orders are sorted along the favorable path and shown with
  quantity, percent-of-open-position, and cumulative residual size;
- projected realized P/L and campaign floor after a TP fill are explicitly
  hypothetical scenarios.

Stops consume exposure in adverse-price order, including pending adds encountered
before each stop. When either a whole-position or fixed-size stop flattens
exposure, later reduce-only stops cannot cover a deeper pending add. If such an
add reopens exposure, the terminal outcome is unavailable. Stop-limit execution
is not guaranteed.
Pending take profits do not alter the live campaign floor until a fill occurs.
If TP quantities exceed the current open position, the UI exposes a data-quality
warning rather than treating the overlapping or stale quantities as executable
coverage. Missing campaign history or an unmodelable residual stop path leaves
the projected floor unavailable.

## Refresh, cache, and status

The dashboard hydrates Hyperliquid on application mount with `GET
/api/hyperliquid`, so IRA, Perps, Home, and Conviction can read account facts
without opening the Perps tab first. Unconfigured accounts return immediately
without calling the public Info API.

The Perps tab provides a manual **Refresh Hyperliquid** button (`POST
/api/hyperliquid`). There is no background polling while the tab is open or
while other tabs are active. A manual refresh reloads the Perps closed-campaign
performance card because fill sync runs on the performance read triggered by
that refresh.

Perps closed-campaign performance and the Trade Review campaign list sync public
fill history on `GET /api/trade-review/performance` and `GET /api/trade-review`.
Every successful fill sync re-derives stored campaigns from the full stored fill
set before those rows can affect performance or Trade Review. A failed fill sync
keeps the last stored campaigns and marks that history `STALE` rather than
presenting it as a current complete record. `userFills`
returns the newest 2,000 fills. `userFillsByTime` returns the oldest fills in
range first, at most 2,000 per response, and Hyperliquid documents a retained
window of roughly 10,000 fills per account (live windows can exceed that cap).
Paging advances `startTime` to the last returned timestamp, inclusive, and
dedupes fills that share that millisecond. Full import and incremental refresh
both start from the newest `userFills` page before backfilling older retained
rows. If paging hits the service safety cap or cannot advance past a same-
millisecond full page without dropping interior rows, sync fails closed instead
of upserting a truncated slice as current history.
Paging continues from the exchange’s raw 2,000-row page size. Incremental sync
still backfills older retained fills when only the newest page overlaps what is
already stored. If stored fills no longer overlap the retained window, or
paging collects the newest `userFills` page plus older
`userFillsByTime` pages without those pages sharing fill IDs, sync fails closed
instead of splicing a gap. An empty first `userFillsByTime` page after a full
newest `userFills` page is incomplete, not window exhaustion. A fill with a
missing or unparseable timestamp also fails closed rather than dropping the
row and treating the remaining history as complete.
The **Import + replay history** action on Trade Review remains the heavier path:
it pages through all retained fills when needed and fetches replay candles.
Import uses the same fail-closed overlap rule as incremental GET: it does not
upsert or rebuild campaigns when stored fills and the retained window share no
fill IDs. A failed import keeps last-known-good history and reports `STALE`.

Decision Journal writes (`recordLiveSnapshotDecisions`) run on **POST only**
(user-initiated refresh). Mount hydration and ordinary GET reads do not append
journal entries.

Every successful normalized snapshot is stored in `application_state` as
`hyperliquid_last_good_snapshot`. If a subsequent API request fails, the API
returns that matching-account snapshot as `STALE`, with the failure explanation
and the last successful refresh time. A failure never replaces a non-empty
cache with an empty or incomplete portfolio: failure to retrieve any required
account/DEX state falls back to the last complete snapshot. With no cache, the
Perps UI reports `ERROR` and does not render fake values.

`LIVE` means the current request normalized successfully. `STALE` means cached
facts are shown after a failed fresh read. `ERROR` means no usable live or
cached account snapshot exists.

## WebSocket and future market feeds

This phase intentionally uses HTTP first; no WebSocket subscription is active.
The next optimization can add Hyperliquid's account/order/fill/context streams
behind the same normalized adapter.

`HyperliquidClient.getL2Book()` emits a time-stamped normalized bid/ask
snapshot, and `getRecentTrades()` emits normalized public trade facts. A later
append-only collector can retain their history without changing
`HyperliquidPosition`; order-book strategy logic is deliberately out of scope.

## Known limitations

- Manual refresh is HTTP, not WebSocket, so numbers can move between refreshes.
- Portfolio P/L history is retained per actual account. Overview Account Value
  uses portfolio-day equity minus staking-account HYPE rather than summed HIP-3 DEX
  clearinghouse states or USDC-plus-reconstructed-P/L. Available Balance uses
  `tokenToAvailableAfterMaintenance`, not `withdrawable`.
- Every refresh issues one native (`dex: ""`) open-order request per
  discovered account so flat resting native entries are not dropped. HIP-3
  open-order requests remain limited to DEX/account pairs with non-zero
  positions. Eligible native entry orders on markets with no open native
  position are normalized into `latentEntryOrders` and shown in **LATENT ENTRY
  RISK**; they are not merged into `positions` or CE stop-path risk.
- Recent fills support bounded campaign reconstruction and Trade Review. Incremental
  fill sync reads the newest `userFills` page and, when needed, pages
  `userFillsByTime` forward through Hyperliquid’s retained window; it does not
  provide complete lifetime history or a tax-lot accounting engine.
- No trade recommendation, position sizing, or CE action state is generated
  from this integration. Unified-account collateral stress (UAR) is computed
  separately for display; see below.

## Collateral stress (Unified Account Ratio)

For unified / portfolio-margin accounts, the Perps **Risk & Concentration** panel
computes **Collateral Stress** separately from CE stop-path risk:

```
availableCollateral = spotTotal(token) - isolatedMarginUsed(token)
tokenUAR            = crossMaintenanceMarginUsed(token) / availableCollateral
account UAR         = max(tokenUAR across collateral tokens)
```

`crossMaintenanceMarginUsed` is aggregated across all perp DEXes sharing unified
collateral (`overview.maintenanceMarginUsed`). The current snapshot builder is
USDC-only; AAM uses `tokenToAvailableAfterMaintenance`, not `withdrawable`.
Collateral stress does not override CE posture logic.

## Perps display estimates

Position-card TP, stop, and campaign-floor displays deduct estimated exit fees
(0.015% maker, 0.045% taker). The integration does not fetch account fee tiers;
these are assumptions, not confirmed fees. Historical fill fees and future
funding are not included. Existing decision and portfolio-risk engine outputs
remain gross of execution fees. Funding projection assumes the current hourly
rate and current notional persist for 24 hours. Elevated payment rates get a
warning tone based on the position side. Funding receipts use a neutral tone.

The position risk percentage and stop-protection state use gross engine
results. The compact portfolio's open profit locked sums positive fee-adjusted
stop-path P&L for fully covered open exposure. The combined campaign floor
also includes realized P&L and requires a terminal floor for every position.
Modeled trigger stops use the taker fee assumption. Explicit stop limits
remain unsupported for terminal stop-path P&L.

Resting closing-side reduce-only limits require a current mark to classify as
take-profit orders. When the mark is missing and those limits are present,
the cumulative TP path and aggregate coverage are unavailable. Explicit TP
triggers remain identifiable in the order facts.

Stop rail quantity labels attribute reductions to the original exposure first
(FIFO), then to projected adds. Both percentages use the original open quantity
as the denominator. P&L uses the weighted-average entry basis.

The compact cross-maintenance display uses a single unified account's USDC
collateral less isolated margin, and exchange margin tiers from market metadata.
Post-adds assumes all same-direction resting limit adds attached to current
positions fill, while mark and collateral remain fixed. It is unavailable for
multiple independent accounts, unsupported account modes, isolated adds, or
missing tier data. An unknown position margin mode makes both ratios
unavailable. An explicit malformed margin table is unusable. For an absent
table, CE only uses the exchange's implicit flat tier when its ID is below
50 and matches the descriptor's maximum leverage. Other pending orders, price
movement and add fees are outside the estimate.
