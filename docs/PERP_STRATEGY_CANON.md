# Conviction Engine — Perp Strategy Canon

**Strategy version:** `ce-perps-v1`  
**Status:** Authoritative trading-policy specification for the perp sleeve  
**Effective:** 2026-08-22  
**Scope:** Deterministic recommendation, replay, trade review, and strategy testing  
**This file is policy, not implementation.**

This document is the source of truth for Conviction Engine perp trading behavior. Engines, replay, trade review, and tests must be traceable to a strategy version. Historical recommendations and reviews retain the version that produced them.

Do not call this system Krieger. This is Conviction Engine.

---

## Authority and relationship to other Canons

| Document | Authority |
|---|---|
| `docs/1929_2026_Thesis_Operating_Model_v1.5_CANONICAL.md` | Portfolio-wide thesis, macro state machine, IRA/strategic conviction, sealed-speculation constraints, B2/C override |
| **This file** | Deterministic trading policy **inside** the sealed perp sleeve |
| `docs/HYPERLIQUID_INTEGRATION.md` | Read-only account/market facts; not a trading-policy source |

If this file and the Operating Model disagree, do not silently rewrite either. Record the conflict. The Operating Model governs portfolio-wide permission and sealed-sleeve constraints. This file governs tactical behavior once capital is already inside the sealed perp sleeve.

This Canon does not authorize:

- autonomous order execution;
- an LLM choosing state, action, or size;
- using Hyperliquid JSON, React, SQL, or API routes as policy;
- replacing IRA/strategic conviction vocabulary with perp actions, or vice versa.

The current application includes a deterministic strategy evaluator, Decision Journal, historical replay, and Trade Review. Those implementations remain subordinate to this policy and must not fill open policy questions by inference.

---

## 1. Purpose

The perp sleeve is an **aggressive tactical compounding account**.

Its goals are to:

- grow capital quickly;
- rotate between high-quality opportunities;
- press strong directional campaigns;
- preserve meaningful runners;
- manufacture deployable capital through profitable campaigns;
- accept materially more volatility and failure risk than a conventional portfolio.

This is not uncontrolled risk. All risk must remain explicit and measurable.

The sleeve is intentionally more aggressive than generic conservative trading norms and more aggressive than IRA/strategic-ownership rules. Do not import 1%/2% risk caps, automatic breakeven stops, or “never add to a winner” folklore unless this Canon later adopts them by versioned change.

Operating Model v1.5 already classifies futures/perpetuals as a **sealed tactical sleeve**: collateral is pre-accepted as a total loss; strategic assets are never cross-collateral; there is no recourse to permanent/family capital; a zeroed sleeve is not automatically replenished. This Canon operates inside that seal. It does not convert perps into strategic ownership.

---

## 2. Core operating model

### Thesis

A directional market idea (long or short) that may survive multiple failed entries. A thesis is HTF-governed. It is not invalidated merely because one entry attempt fails.

### Entry attempt

A specific execution: entry location, entry stop, size, and risk-to-stop. Entry-attempt failure is local.

### Campaign

One directional thesis expressed through one or more entries, adds, partials, and re-entries. A campaign is the object that compounds, not a single fill.

### Position

Current aggregate open exposure for that market/direction. Position is a live accounting fact. Campaign is the policy object that may outlive a flat position.

### Partial

A realized reduction that retains campaign exposure.

### Runner

Remaining exposure after meaningful campaign risk and/or profit has already been realized. `RUNNER` is an explicit campaign state, not just “a leftover leftover.”

> **Entry invalidation is not automatically thesis invalidation.**

A stopped entry may leave the campaign re-entry eligible if governing-timeframe structure remains intact. Re-entry is not automatic: it still requires a valid entry, not a cheaper price.

---

## 3. Timeframe hierarchy

### Governing trend

```text
1W = 20%
1D = 40%
4H = 40%
```

These weights describe **relative contribution to directional permission / thesis**, not a confidence score and not an action.

- **1W (20%)** is slower regime permission: whether the larger trend still authorizes the direction.
- **1D (40%)** is the primary campaign-trend vote.
- **4H (40%)** is the swing-structure vote that usually defines campaign location and invalidation.

Together, 1D and 4H dominate because they are the timeframes on which a perp campaign is actually prosecuted. 1W can support or veto, but it does not by itself force an entry.

Exact numeric classification of “bullish / bearish / mixed” on each timeframe is an **OPEN POLICY QUESTION**. The weights are established; the scoring method is not.

Hyperliquid already exposes candles at `15m`, `30m`, `1h`, `4h`, `1d`, and `1w`. `8h` exists as market data and is **not** part of this strategy hierarchy.

### Execution

```text
1H
30m
15m
```

Relationship:

- **HTF (1W / 1D / 4H)** determines directional permission and thesis.
- **LTF (1H / 30m / 15m)** determines execution quality, entry timing, and management.
- **LTF weakness does not automatically overturn aligned HTF structure.**

Example:

```text
1W bullish
1D bullish
4H bullish
1H extended
15m poor entry
```

Normally implies:

```text
HOLD existing exposure
Do not chase
Wait for a better add
```

It does **not** imply:

```text
Bearish thesis
```

---

## 4. Winning thesis is the incumbent

Once a directional thesis is working, the burden of proof is on **invalidation**, not on continuously re-proving the long or short.

Do not treat normal volatility or temporary lower-timeframe weakness as a reason to exit a valid winner.

### PRESSURE versus INVALIDATION

| Class | Meaning | What it may change |
|---|---|---|
| **PRESSURE** | Adverse movement, LTF weakness, extension, crowding, or rising risk while HTF thesis remains intact | Adds, protection, partials, size. Not automatic exit. |
| **INVALIDATION** | Governing structure, thesis, or emergency survival condition has failed | Thesis/position survival. Campaign exit or hard flatten. |

Pressure may justify `HOLD / NO ADD`, `PROTECT`, `BID RETEST`, or `TAKE PARTIAL`.  
Invalidation is required for `EXIT / INVALIDATED`.

A working campaign is not on probation every 15-minute candle.

---

## 5. Structural invalidation

Genuine invalidation candidates:

- governing-timeframe **close** through meaningful structure;
- **sustained acceptance** beyond invalidation, not a single print;
- explicit **structural stop** hit for the relevant stop class;
- **thesis-level** invalidation (the directional idea is no longer supported by HTF);
- major **market-structure failure** on governing timeframes;
- **emergency liquidation / margin** condition that can terminate the position before the thesis resolves.

Established non-invalidation:

- a wick alone is not automatically invalidation;
- one EMA cross is not automatically invalidation;
- one opposing candle is not automatically invalidation;
- one lower-timeframe break is not automatically invalidation;
- percentage drawdown alone has zero action power (Operating Model v1.5; it also applies here).

Exact close-count, acceptance-window, and “meaningful structure” detection rules are **OPEN POLICY QUESTIONS**. Policy is: invalidation is structural and HTF-weighted, not LTF-noisy.

---

## 6. Entry philosophy

Preferred setup:

```text
HTF alignment
+
tight structural invalidation
+
meaningful upside
```

over merely buying or selling a bullish/bearish chart.

Distinguish:

| Object | Meaning |
|---|---|
| **Good thesis** | HTF direction is permitted and the idea can survive failed entries |
| **Good entry** | Location, stop, and reward are valid **now** |
| **Good campaign** | Thesis plus a sequence of valid executions, risk accounting, and management |

A strong trend with poor entry location is not automatically an add.  
A good entry in a failed or unauthorized thesis is not a campaign.  
Repeated valid entries that exhaust campaign/book risk are not automatically more campaign.

---

## 7. No-chase rule

This is a core rule.

When HTF trend is strong but price is materially extended from a structurally attractive entry, prefer:

```text
HOLD
WAIT FOR RETEST
BID LOWER          (or offer higher, if short)
MOMENTUM ADD ONLY AFTER CONFIRMATION
```

rather than chasing.

“Wait for confirmation” is not a legal recommendation by itself. The engine must name a confirmation class and the condition that completes or cancels it.

### Confirmation classes

| Class | Completes when | Cancels when |
|---|---|---|
| **Retest hold** | Price returns to the named zone and holds it as support/resistance for the campaign direction | Zone is accepted through on governing structure |
| **Breakout + acceptance** | Break of named structure **and** acceptance beyond it (not a wick-only break) | Failed break / reclaim against the campaign |
| **Sweep + reclaim** | Trade beyond known structure, failure to accept, then reclaim with confirming response | Acceptance beyond the swept level |
| **Structural repair** | Named damage (broken level, failed HL/LH, etc.) is repaired by a specified reclaim/higher-low or lower-high | Repair fails and damage is accepted |

Exact bar counts, zone widths, and ATR-extension tests that define “materially extended” are **OPEN POLICY QUESTIONS**. The prohibition on chasing without a named class is established.

---

## 8. Adding to winners

Pyramiding is permitted. Do not adopt a blanket rule against adding to winners.

An add to a working campaign is appropriate only when **all** of the following are true:

- thesis intact;
- HTF aligned;
- structure supports continuation;
- add location is valid (not a chase unless `MOMENTUM ADD` confirmation has completed);
- incremental risk is measurable;
- campaign risk after the add remains acceptable;
- book risk after the add remains acceptable;
- macro permission still allows new or incremental risk.

Each add is a new entry attempt with its own stop/invalidation and risk contribution. Prior profit does not make a bad location valid.

Operating Model v1.5 already requires: press evidence, not pain; each add needs its own evidence, invalidation, and contribution to total risk. That principle is adopted here. The Operating Model’s research-default tranche **percentages** (40–55 / 20–30 / 15–25 / 0–15) are **not** imported as perp sizing law. Whether they apply to this sleeve is an **OPEN POLICY QUESTION**.

---

## 9. Averaging down

> **Price falling is not itself an add signal.**

An adverse add generally requires repaired structure. Examples:

- sweep / reclaim;
- retest held;
- support (or resistance, if short) confirmed;
- breakout level regained;
- higher-low / lower-high repair.

Do not add merely because the new price is cheaper (or richer, if short).  
Do not relabel a losing entry attempt as a better average.

This is the perp expression of the Operating Model rule: never add solely because price fell; never repeatedly average an uncontrolled damaged decline.

---

## 10. Campaign entry sequence

Preferred sequence **where the market actually provides it**:

```text
BASE
→ CONFIRMATION
→ REPAIRED CORRECTION
→ optional TERMINAL PRESS
```

> **Press evidence, not pain.**

This is a quality ordering, not a mandatory template. Markets need not print all four stages. Skipping to a chase because the sequence is incomplete is still a no-chase violation.

**Terminal press** in Operating Model v1.5 is A-only, and B1 permits no terminal press. Whether that exact gate applies inside the sealed perp sleeve is an **OPEN POLICY QUESTION**. Until resolved, the engine may not invent a terminal-press recommendation in B1/B2/C.

---

## 11. Support / resistance philosophy

Treat levels as **structural zones** where appropriate.

Prefer:

```text
93.80–94.25 support zone
```

over fake precision such as `93.812`.

Valid sources may include:

- confirmed swing highs / lows;
- repeated reactions;
- breakout / retest levels;
- prior ranges;
- volatility-aware structural context.

Moving averages may **support** a zone. They do not automatically define structure by themselves. An EMA is not a substitute for swing structure.

Exact zone-construction algorithm is an **OPEN POLICY QUESTION**. Fake tick precision is already forbidden.

---

## 12. Wick sweep / reclaim

### SWEEP

Price trades beyond known structure, **fails to accept** beyond it, then reclaims. A valid sweep/reclaim generally involves:

1. trade beyond known structure;
2. failure to accept beyond it;
3. reclaim;
4. confirming response in the campaign direction.

### ACCEPTED BREAKDOWN (or breakout against the campaign)

Price trades beyond structure **and remains accepted** there. That is structural damage, not a sweep.

Do not treat every wick as a sweep.  
Do not treat every wick through a stop area as thesis failure.  
A wick through an **entry stop** may still end that entry attempt while leaving the thesis intact.

Exact wick/acceptance implementation is deferred. The policy distinction is required now.

---

## 13. Stop philosophy

Stops are **structural**, not arbitrary percentage stops.

| Stop class | Function |
|---|---|
| **Entry stop** | Invalidates that specific execution attempt. Does not automatically invalidate the thesis. |
| **Protective stop** | Protects a working campaign after it has become valid. May differ from the original entry stop. |
| **Thesis invalidation** | Larger HTF condition that changes directional conviction. May be beyond the protective stop. |

These may be three different levels. Collapsing them into one number is a policy error unless they happen to coincide.

A tight entry stop can be appropriate to obtain meaningful size **if** the invalidation is truly structural at that location. Repeated ultra-tight stops must be evaluated at **campaign-risk** level: many small “cheap” failures can exceed one planned campaign risk.

---

## 14. Stop management

Do not automatically move stops to breakeven because a position is profitable.

Protection considers:

- governing structure;
- volatility;
- campaign state, including whether it is a runner;
- concentration / book risk.

> **Sometimes reducing size is better than moving a structurally correct stop too tight.**

Valid protection actions:

```text
KEEP STOP
RAISE STOP                 (or lower, if short)
PARTIAL + KEEP WIDER STRUCTURAL STOP
```

A breakeven stop that sits inside normal HTF noise converts a valid winner into a random scratch. That is not required protection.

---

## 15. Risk objects

Do not confuse **notional exposure** with **risk-to-stop**. Both matter. They are different.

| Object | Definition |
|---|---|
| **Entry-attempt risk** | Expected loss if this execution’s entry stop is hit, including fees/slippage assumptions when known |
| **Campaign risk** | Cumulative risk from repeated entries/re-entries/adds under the same thesis, including realized attempt losses plus remaining open risk |
| **Position risk** | Current open risk-to-stop / invalidation on aggregate exposure |
| **Book risk** | Aggregate risk across all open perp campaigns |

Also distinct, and already visible as Hyperliquid **facts** rather than policy:

- notional / account value;
- margin used;
- distance to liquidation.

Liquidation distance is a survival constraint, not a substitute for structural invalidation. A position can be policy-invalidated far from liquidation, or emergency-invalidated near it while the chart thesis is still “intact.”

Every add recommendation must show, where data allows:

```text
incremental risk
campaign risk after add
book risk after add
```

If a required risk figure cannot be computed, the action is `MANUAL REVIEW`, not a guessed size.

Maximum values for **entry-attempt risk** and **campaign risk** remain **OPEN POLICY QUESTIONS** (see OPQ-1 / OPQ-2). They are not silently filled with 1% or 2%.

Operating Model research ranges (10–15% strategic leader, 2–7% satellite, 35–50% correlated-cluster) are explicitly **not personalized capital policy** and are **not** adopted as perp limits.

Live position / book monitoring thresholds are adopted separately in **§15A**. They were introduced under `ce-perps-live-risk-v1` and are currently governed by `ce-perps-live-risk-v5`; neither version rewrites historical `ce-perps-v1` trade reviews or replays.

---

## 15A. Adopted live position and book risk policy (`ce-perps-live-risk-v5`)

**Adopted:** 2026-08-26 as `ce-perps-live-risk-v1`. Current version `ce-perps-live-risk-v5` was adopted 2026-09-27.
**Scope:** Current live-position risk, current book downside at stops, correlated theme concentration, and deterministic risk-posture labels on the Perps risk surface.

This section does **not** resolve entry-attempt sizing (OPQ-1), campaign-risk caps (OPQ-2), macro→risk mapping (OPQ-12), or ADD NOW veto wiring beyond naming measurable live-risk facts. Historical reviews/replays produced under `ce-perps-v1` / `ce-perps-v1-open-policy` must continue to treat those as `POLICY OPEN` unless recomputed under a later strategy version.

### Separate risk objects

These answers must remain distinct:

| Object | Question |
|---|---|
| **Gross downside / max planned stop-path P&L** | What terminal P&L does the live book have at active stops and pending adverse-path adds, measured from the open exposure's entry basis and pending-entry limit prices? Excludes already-realized campaign P&L. |
| **Protected / locked profit** | How much positive remaining stop-path P&L is already defined on open exposure? |
| **Remaining at stops** | Protected profit minus gross stop-path downside |
| **Campaign floor** | Sum of `netPnlAtStops` (realized campaign P&L + remaining modeled stop P&L) when every campaign is reconstructable and the stop book is exactly calculable |
| **Account risk** | Severity of aggregate defined stop-path downside only |
| **Position concentration** | Worst single-position defined stop-path downside vs single-position thresholds |
| **Theme concentration** | Worst recognized correlated-theme defined stop-path downside vs theme thresholds |
| **Risk posture** | Deterministic suggested action from the facts above |

Protected profit, a positive remaining-at-stops result, and a still-profitable campaign floor **do not** erase account, position, or theme concentration severity. Defined stop-path downside remains gross. Realized campaign losses are historical accounting; they must not be added back into current live book downside.

Live monitoring policy version `ce-perps-live-risk-v4` (2026-08-26) recalibrates **position-size labels** to this aggressive mandate. Aggregate book and theme thresholds are unchanged. Giveback, theme concentration, and portfolio risk remain separate objects and are not overridden by the more permissive position labels.

### Single-position thresholds (max planned risk / AV)

These labels apply only to individual defined downside (`max planned loss / account value`). They do **not** classify giveback, theme concentration, or book aggregates.

The implementation boundary is deliberately explicit: `classifyPerpPositionRisk(riskPct)` accepts only the individual position's max planned risk as a percentage of AV. Theme, portfolio, giveback, protection, leverage, and liquidation concerns are evaluated separately; none may alter this position-size band.

```text
LOW         < 0.75% AV
NORMAL      0.75% to < 1.50%
ASSERTIVE   1.50% to < 2.50%
ELEVATED    2.50% to < 4.00%
HIGH        4.00% to < 6.00%
EXTREME     >= 6.00%
```

`ASSERTIVE` is intentional aggressive sizing for this book, not a major warning. A position can be `ASSERTIVE` while still carrying material giveback, and while correlated theme or book risk is independently `ELEVATED` / `HIGH` / `CRITICAL`.

Metals no longer receive a separate individual-position scale. Correlated metal exposure is still one theme bet under the theme thresholds below.

For book-posture mapping, `LOW` / `NORMAL` / `ASSERTIVE` are treated as position-`NORMAL`; `EXTREME` maps to posture `CRITICAL` (`REDUCE CONCENTRATION`). Incomplete stop coverage still forces `PROTECT NOW` independently of these size labels.

### Aggregate book-risk thresholds

```text
NORMAL      <= 10% AV
ELEVATED    >10% to 15%
HIGH        >15% to 25%
CRITICAL    >25%
```

`HIGH` (15–25% defined book downside) is intentionally tolerated for this aggressive tactical sleeve. `CRITICAL` is reserved for genuinely extreme book-level loss exposure.

Account risk is derived **only** from aggregate defined book downside. A single-position `EXTREME` (posture `CRITICAL`) must not rewrite account risk to `CRITICAL`.

### Theme concentration

Severity uses **defined downside risk-to-stop as % of account value**, aggregated from the same reconciled position-risk objects used for single-position risk. Notional is secondary context only.

Recognized themes come from the explicit deterministic registry (Crypto, Memory, Metals, AI / Compute, Energy). The native Hyperliquid perp book (empty DEX) is Crypto. Memory, Metals, AI / Compute, and Energy apply to HIP-3 / namespaced markets through that registry. Unmapped namespaced symbols are `UNCLASSIFIED`.

Do **not** treat all unclassified symbols as one correlated `Other` theme.

```text
NORMAL      <= 5% AV
ELEVATED    >5% to 8%
HIGH        >8% to 12%
CRITICAL    >12%
```

No special relaxed metals theme threshold in this version. Correlated metal exposure remains one theme bet.

Material unclassified downside prevents claiming that theme concentration is fully known and blocks `RISK CAPACITY AVAILABLE`. Zero-risk / protected-profit unclassified artifacts do not poison coverage.

### Campaign floor versus stop-path downside

When every relevant live position is fully covered and stop outcomes are exactly calculable:

```text
riskDollars = sum(max(0, -maxPlannedRiskPnl))
```

That sum is current defined book downside at stops, measured from entry basis. It excludes realized campaign P&L. Mark-to-stop equity giveback is a separate diagnostic and must not be substituted for it.

Campaign floor is separate historical accounting. It is available only when every open campaign is reconstructable **and** the stop book is exactly calculable:

```text
modeledStopBookPnl = sum(netPnlAtStops)
netPnlAtStops = realizedCampaignPnl + remainingModeledStopPnl
```

Otherwise show campaign floor as unavailable. Do not manufacture a floor from partial data. Do not use campaign floor as live book downside. Fees, future funding, slippage, gaps, and execution differences remain excluded/unknown.

Campaign floor is an accounting fact only. It must not receive a live-risk state, a campaign-risk threshold, or an action until a versioned resolution of OPQ-2 explicitly adopts one.

### Deterministic risk posture (not a market signal)

Posture answers portfolio-risk facts only. It must not recommend buys, longs, or market direction.

Precedence:

1. `PROTECT NOW` — unprotected / unknown / incomplete stop data
2. `REDUCE RISK NOW` — account `CRITICAL` (>25% AV) or recognized theme `CRITICAL` (>12% AV)
3. `REDUCE CONCENTRATION` — position `EXTREME` (posture `CRITICAL`) while account/themes are below critical
4. `TAKE PROFITS / TIGHTEN PROTECTION` — account or theme `HIGH` **and** meaningful profitable exposure exists
5. `REDUCE RISK` — account or theme `HIGH` without meaningful profits to harvest
6. `HOLD RISK` — elevated/high-but-subcritical pressure, or incomplete theme classification
7. `RISK CAPACITY AVAILABLE` — all account/theme/position states `NORMAL`, protection complete, calculations exact, theme classification complete

`RISK CAPACITY AVAILABLE` is permission for selective new risk only. An add still requires an independently valid setup, entry, invalidation, and acceptable incremental risk under the strategy engine. Capacity alone never authorizes averaging down.

---

## 16. Aggressive risk philosophy

The strategy is intentionally more aggressive than conventional portfolio-management guidelines.

Risk remains bounded by:

- the sealed-sleeve rule (perp collateral may go to zero without touching IRA/permanent capital);
- explicit, measurable risk objects;
- book-level vetoes;
- macro permission;
- structural location quality.

Aggression is expressed through willingness to press valid campaigns, pyramid winners, and hold runners — not through unmeasured size, chase entries, or averaging pain.

---

## 17. Account growth / compounding

The sleeve’s objective includes active compounding.

The engine must recognize:

- profitable campaigns can create deployable capacity;
- unrealized profit changes account equity and margin;
- new adds still require valid structure;
- “more margin available” is not itself an entry signal.

Seek asymmetric opportunities. Do not require constant deployment. Idle margin in the absence of a valid campaign is compliant.

Operating Model sealed-speculation rule remains in force: a zeroed tactical sleeve is not automatically replenished from permanent/family capital. Compounding happens **inside** remaining sleeve equity, including profits the sleeve has already manufactured.

Transfer of perp profits into permanent capital is a capital-policy/ratchet question owned by the Operating Model, not by this trading Canon. This file does not set a sweep rate.

---

## 18. Profit management

Do not cut winners simply because they are profitable.

An **early partial** may, where appropriate, recover approximately:

```text
campaign risk + 10–15%
```

This is optional, not mandatory for every campaign. The objective is to:

- reduce psychological and financial pressure;
- recover campaign risk;
- preserve large upside via remaining exposure (often then a runner).

When the early partial becomes mandatory versus optional is an **OPEN POLICY QUESTION**. Until resolved, the engine may recommend it as `TAKE PARTIAL` only with a named reason; it may not silently force it on every winner.

---

## 19. Runner policy

`RUNNER` is an explicit campaign state.

A runner should generally remain open while governing thesis and structure remain valid.

Do not close runners solely because:

- the position is up significantly;
- LTF momentum cools;
- one opposing candle prints;
- short-term volatility increases.

Runner exits require a deterministic condition such as:

- structural invalidation;
- a named terminal target;
- thesis invalidation;
- macro / emergency risk override.

Runner-protection thresholds (when a runner’s protective stop may tighten, and how) are an **OPEN POLICY QUESTION**. Default until then: prefer structure over arbitrary lock-in.

---

## 20. Partial profit logic

Partials may be justified by combinations such as:

- campaign-risk recovery;
- structural target reached;
- severe extension;
- major resistance (or support, if short);
- excessive concentration;
- book-risk reduction.

There is no universal mechanical partial rule for every trade unless later adopted by versioned change.

A partial must name:

- the portion or size to reduce;
- the reason class;
- what remains;
- the stop/invalidation that still governs the remainder.

---

## 21. Position management actions

Official CE perp action vocabulary. Do not emit generic BUY / SELL.

IRA/strategic conviction uses a different vocabulary (`ADD ELIGIBLE`, `HOLD`, `HOLD · DON'T ADD`, `STOP ADDING · REVIEW`, `REPLACE / EXIT`, `EXIT`, `MACRO MONETIZATION`). Do not mix them. A later UI may display both, but the engines remain separate.

### ADD NOW

Additional size is valid at the current location.

Must include:

- add zone or price;
- stop / invalidation;
- incremental risk;
- campaign risk after add;
- book risk after add;
- reason.

### BID RETEST

Thesis supports more exposure, but current price must not be chased.

Must include preferred zone and cancellation condition.

### MOMENTUM ADD

Valid only after an explicit breakout/acceptance confirmation class has completed.

Must include the confirmation that completed, the add location, stop, and the three risk figures.

### HOLD

Position healthy; no change required.

### HOLD / NO ADD

Existing position remains valid; adding is not justified (extension, location, risk, or confirmation missing).

### PROTECT

Position remains valid, but risk/profit rules justify improved protection (`KEEP STOP` is not this action; this action means protection should change).

Must include the proposed stop/size change and why it is not an invalidation.

### TAKE PARTIAL

Reduce a defined portion for a named deterministic reason.

### REDUCE RISK

Thesis may remain intact, but position, campaign, or book risk is too high. Distinct from invalidation.

### EXIT / INVALIDATED

Explicit deterministic invalidation exists. Name the invalidation class.

### HOLD / ADD BLOCKED

Position-level add would otherwise be eligible, but a book-level (or macro) veto blocks it. See §23.

### MANUAL REVIEW

Data, structure coverage, or strategy coverage is insufficient. This is the legal output when the engine cannot satisfy §24. It is not a soft “be careful.”

Missing evidence is not negative evidence. Stale evidence is not fresh evidence. If required HTF or risk inputs are missing or stale, emit `MANUAL REVIEW` rather than a guessed action.

---

## 22. Macro permission

Conviction Engine macro state is a portfolio-level permission layer.

```text
Macro
→ allowed perp aggressiveness
→ position / campaign actions
```

Macro may affect:

- whether new risk is permitted;
- allowable aggressiveness;
- campaign / book risk tolerance;
- emergency de-risking.

Ordinary macro caution must **not** automatically liquidate a valid tactical winner.

### What is already established by Operating Model v1.5

| Macro | Portfolio-wide rule that this sleeve must not contradict silently |
|---|---|
| **A** | Aggressive/selective participation; evidence-based pyramiding allowed |
| **B1** | Still risk-on in intact leaders; no new net **marginal-risk heat** in the strategic book; no terminal press; remove callable fragility from the **family/strategic** architecture |
| **B2 / C** | Staged monetization overrides position conviction; pyramiding disabled |
| **D1** | Preserve liquidity; do not buy the announcement |
| **D2** | Staged re-risk only after verified stabilization |

### What is not established for perps

Exact mapping from macro state → perp risk limits, add permission, and whether an open valid campaign is held, reduced, or flattened is an **OPEN POLICY QUESTION**.

Until that mapping exists:

- B2/C may restrict **new** risk and may require `REDUCE RISK` or `MANUAL REVIEW`;
- B2/C must **not** be implemented as an unstated market-order flatten of a still-valid runner without an explicit adopted rule;
- the engine must not invent a B1 “no perps” or “full size” rule.

This is the main unresolved collision between aggressive perp compounding and the Operating Model’s B1 “remove callable fragility / no new net marginal-risk heat” language. Resolve it by versioned policy, not by code inference.

The current live macro state is **B1/YELLOW at the A boundary, strongly risk-on**. That is a fact of the Operating Model, not a perp sizing rule.

---

## 23. Book-level veto

A position can be individually attractive and still blocked at the portfolio level.

Example:

```text
SOL
Position state: ADD ELIGIBLE
Book concentration: excessive
Final action: HOLD / ADD BLOCKED
```

Evaluate in this order:

1. emergency survival (liquidation/margin);
2. macro permission;
3. thesis / HTF invalidation;
4. campaign and position structure;
5. book concentration / correlated risk;
6. local add/hold/partial action.

Position-level `ADD NOW` that fails a book veto becomes `HOLD / ADD BLOCKED`, with the veto named. Do not rewrite the position’s structure state as invalid merely because the book is full.

Correlation/concentration limits are **OPEN POLICY QUESTIONS**. The veto mechanism is established even before numeric limits exist: if limits cannot be computed, do not silently ignore concentration; use `MANUAL REVIEW` when book risk is required and unknown.

---

## 24. Recommendations must be actionable

Any deterministic recommendation engine must never output vague advice such as:

```text
watch closely
wait for confirmation
be careful
```

without specific deterministic conditions.

A recommendation must answer:

```text
What should I do?
Why?
At what level?
What invalidates it?
What changes the recommendation?
What risk does it add or remove?
```

If those cannot be answered from available facts and this Canon, the action is `MANUAL REVIEW`.

This integration remains **advisory**. Operating Model and Hyperliquid integration both forbid autonomous execution. Recommendations are instructions to a human, not orders.

---

## 25. No fake confidence scores

Do not emit opaque scores such as `87% confidence` unless a statistically validated methodology is later adopted by versioned change.

Use explicit states, for example:

```text
HTF: Strong bullish
Entry quality: High
Position risk: Acceptable
Action: BID RETEST
```

The 1W/1D/4H weights are directional-permission weights, not a confidence percentage. Do not display `0.20 * 1W + 0.40 * 1D + 0.40 * 4H = 82% long` as a confidence score.

---

## 26. Process over outcome

Trade Review depends on this rule.

- A strategy-compliant losing trade is **not** automatically a mistake.
- A strategy-violating profitable trade is **not** automatically good process.

Review evaluates the decision against the strategy version in force at recommendation time:

- Was HTF permission present?
- Was the action in the official vocabulary?
- Was location valid, or was it a chase / pain-add?
- Were risk objects computed and within then-adopted limits?
- Was invalidation structural rather than LTF noise?
- Did the operator follow, modify, or ignore the recommendation?

Replay must use the original `ce-perps-v*` rules, not the latest Canon retroactively, unless an explicit research mode says otherwise.

The current Decision Journal, replay, and Trade Review stores retain versioned decisions, inputs, events, reviews, and outcomes as separate persisted objects. Outcome does not overwrite process. See `docs/PERP_DECISION_JOURNAL.md`, `docs/HISTORICAL_PERP_REPLAY.md`, and `docs/TRADE_REVIEW_ENGINE.md` for implementation contracts.

---

## 27. Strategy versioning

Current version: **`ce-perps-v1`**.

Any material change to this Canon increments the strategy version (`ce-perps-v2`, …). Cosmetic clarification that does not change permitted behavior may remain `ce-perps-v1` with a changelog note.

Every later recommendation, replay, and trade review must store `strategy_version`.

Changelog for this version:

| Date | Change |
|---|---|
| 2026-08-22 | Initial Canon. Encodes aggressive tactical compounding policy; leaves numeric risk/structure thresholds open. |
| 2026-08-24 | Adopted live position/book/theme risk monitoring as `ce-perps-live-risk-v1` (§15A). Does not change historical `ce-perps-v1` review grading of still-open entry/campaign OPQs. |
| 2026-08-26 | Live-risk `ce-perps-live-risk-v3`: book/position/theme severity uses max planned stop-path downside, measured from entry basis. Campaign floor remains realized + remaining stop P&L and is not live book downside. Threshold percentages unchanged. |
| 2026-08-26 | Live-risk `ce-perps-live-risk-v4`: recalibrates single-position labels for the aggressive mandate (`LOW` / `NORMAL` / `ASSERTIVE` / `ELEVATED` / `HIGH` / `EXTREME`). Aggregate and theme thresholds unchanged. Giveback and correlation remain separate. |
| 2026-08-27 | Clarified current Decision Journal, replay, Trade Review, and analysis implementation status. No trading behavior or open policy question changed. |
| 2026-09-27 | Live-risk `ce-perps-live-risk-v5`: native Hyperliquid perp markets are Crypto. Memory, Metals, AI / Compute, and Energy apply to namespaced markets. Unmapped HIP-3 symbols stay `UNCLASSIFIED` and are not one correlated theme. Thresholds unchanged. |

---

## 28. Policy versus implementation

This Canon defines:

```text
WHAT the strategy believes
WHAT behavior is permitted
WHAT invalidates a decision
```

It does not define React views, SQL schemas, API routes, TypeScript types, or Hyperliquid payload shapes.

Current implementation facts that constrain later work but are not trading rules:

- Hyperliquid integration is read-only; no order, cancel, leverage, or TP/SL control exists.
- Current Perps UI renders read-only account facts, deterministic live-risk diagnostics, hypothetical TP-path analysis, and optional local LLM analysis. It does not expose execution controls or convert those facts into IRA-style Theme / Asset / Position / Action conclusions.
- Candle intervals needed by this hierarchy already exist on the adapter (`15m`–`1w`) and support analysis packets and historical replay.
- Conviction view currently excludes Hyperliquid positions until Theme/Asset/Position/Action facts are separately maintained.
- `engine/perp-strategy.ts` is the shared deterministic evaluator for live Decision Journal records and historical replay. Trade Review persists evidence-limited process assessments; open policy remains explicit rather than inferred.

---

## 29. Open Policy Questions

Do not resolve these by importing generic best practices. Each needs an explicit user decision before the engine may treat it as a rule.

### OPQ-1 — Maximum entry-attempt risk

**Decision needed:** Maximum fraction (or units) of sleeve equity that one entry attempt may risk to its stop.  
**Controls:** Size of `ADD NOW` / initial entries; whether a tight-stop large size is legal.  
**Plausible options:** (a) no hard cap in v1, only mandatory disclosure; (b) configurable cap, e.g. sleeve-equity percent; (c) cap in R-units relative to a pre-sized campaign budget.

### OPQ-2 — Maximum campaign risk

**Decision needed:** Maximum cumulative risk across attempts under one thesis, including realized scratches.  
**Controls:** When re-entry is blocked even if HTF remains valid; when ultra-tight repeated stops are illegal.  
**Plausible options:** (a) N failed attempts then stand down; (b) cumulative R or equity cap; (c) both.

### OPQ-3 — Maximum total book risk

**Partial adoption (2026-08-24):** Live monitoring severity for aggregate defined downside uses §15A (`NORMAL ≤10%`, `ELEVATED ≤15%`, `HIGH ≤25%`, `CRITICAL >25%`), originally under `ce-perps-live-risk-v1` and currently under `ce-perps-live-risk-v5`.
**Still open:** Whether those same caps hard-block `ADD NOW` / entry sizing, and how campaign-level book risk interacts with live position risk.
**Controls:** `HOLD / ADD BLOCKED` versus `ADD NOW` when several campaigns are live.  
**Plausible remaining options:** (a) monitoring-only labels until entry engine exists; (b) hard veto at CRITICAL; (c) hard veto at HIGH.

### OPQ-4 — Correlation / concentration limits

**Partial adoption (2026-08-24):** Live theme concentration uses the deterministic theme registry and §15A theme thresholds (`NORMAL ≤5%`, `ELEVATED ≤8%`, `HIGH ≤12%`, `CRITICAL >12%`). Unclassified symbols are not treated as one correlated theme.
**Still open:** Whether theme CRITICAL hard-blocks adds; whether additional beta clusters beyond the registry are required; entry-time concentration veto wiring.

### OPQ-5 — HTF score classification thresholds

**Decision needed:** How 1W/1D/4H become Strong bullish / Mixed / Bearish given the 20/40/40 weights.  
**Controls:** Thesis permission; incumbent-winner protection.  
**Plausible options:** (a) qualitative structure labels only, no numeric blend; (b) weighted vote with explicit cut points; (c) veto if 1W disagrees even if 1D+4H agree.

### OPQ-6 — ATR / extension thresholds for no-chase

**Decision needed:** What “materially extended” means.  
**Controls:** `ADD NOW` versus `BID RETEST` / `HOLD / NO ADD`.  
**Plausible options:** (a) distance from named zone in ATR; (b) location in prior range; (c) both, zone-first.

### OPQ-7 — Minimum reward-to-risk

**Decision needed:** Whether a setup with HTF alignment but poor R:R is still legal.  
**Controls:** Rejection of tight-stop / tiny-upside entries.  
**Plausible options:** (a) no numeric floor, require “meaningful upside” qualitatively; (b) minimum R multiple; (c) minimum R plus HTF target.

### OPQ-8 — Swing-confirmation / acceptance parameters

**Decision needed:** Close count, time-in-range, or wick rules that distinguish sweep from accepted break.  
**Controls:** Invalidation, momentum adds, averaging-down repair.  
**Plausible options:** (a) governing-timeframe close only; (b) close plus N subsequent holds; (c) range-acceptance / time-beyond-level.

### OPQ-9 — Early partial: mandatory vs optional

**Decision needed:** When campaign-risk + 10–15% recovery **must** be taken.  
**Controls:** Whether leaving a full winner on is a process error.  
**Plausible options:** (a) always optional; (b) mandatory above a concentration/risk trigger; (c) mandatory after first campaign-risk multiple.

### OPQ-10 — Runner-protection thresholds

**Decision needed:** When a runner’s protective stop may move, and how far.  
**Controls:** Giving back vs getting tagged on HTF noise.  
**Plausible options:** (a) never tighten inside governing structure; (b) trail by HTF swing; (c) trail only after a named terminal target.

### OPQ-11 — Allowed failed entry attempts

**Decision needed:** How many / how costly failed attempts remain legal before the campaign stands down.  
**Controls:** Re-entry eligibility after scratches.  
**Plausible options:** (a) unlimited while HTF intact and campaign-risk cap not hit; (b) hard attempt count; (c) cooldown after a cluster of failures.

### OPQ-12 — Macro-state-to-risk-limit mapping

**Decision needed:** What A / B1 / B2 / C / D1 / D2 do to perp new risk, open winners, and runners.  
**Controls:** The collision with Operating Model “no new net marginal-risk heat” and “remove callable fragility.”  
**Plausible options:** (a) sleeve fully independent inside the seal except B2/C new-risk halt; (b) B1 reduces add permission but holds valid campaigns; (c) B1/B2 flatten or hard-reduce callable exposure even if the tactical thesis is intact.

### OPQ-13 — Terminal press rules for perps

**Decision needed:** Whether Operating Model A-only terminal press applies to this sleeve, and what evidence gate it uses.  
**Controls:** Last-tranche adds into extension.  
**Plausible options:** (a) inherit A-only; (b) forbid terminal press in perps entirely; (c) allow with stricter confirmation than BASE/CONFIRMATION.

### OPQ-14 — Leverage / collateral safety minimums

**Decision needed:** Maximum leverage, minimum distance-to-liquidation, isolated vs cross, and whether cross-DEX book is one sleeve.  
**Controls:** Emergency `EXIT / INVALIDATED` versus structural hold.  
**Plausible options:** (a) no leverage cap, only liquidation-distance floor; (b) hard leverage cap; (c) isolated-only plus distance floor.

### OPQ-15 — Pyramiding tranche sizes

**Decision needed:** Whether Operating Model research defaults (40–55 / 20–30 / 15–25 / 0–15 of pre-sized risk) apply to perps.  
**Controls:** Add sizing after BASE.  
**Plausible options:** (a) do not use percentages; size each add from local R and remaining campaign budget; (b) adopt the research defaults as sleeve defaults; (c) configurable per campaign.

### OPQ-16 — Named terminal targets

**Decision needed:** How a runner’s terminal target is chosen (prior HTF swing, measured move, none).  
**Controls:** Runner exit without invalidation.  
**Plausible options:** (a) no default target; exit only on invalidation; (b) predeclared HTF target at campaign open; (c) optional target, never mandatory.

### OPQ-17 — Direction permission (short vs long) under B1

**Decision needed:** Whether shorts are first-class campaigns in B1’s still-risk-on regime, or only hedges/tactical fades.  
**Controls:** Short-campaign eligibility.  
**Plausible options:** (a) both directions if HTF aligns; (b) longs preferred in A/B1, shorts only as tactical fades; (c) shorts only as B2/C expressions — which would conflict with this sleeve’s tactical purpose and must not be assumed.

### OPQ-18 — Slippage, fees, and funding in risk-to-stop

**Decision needed:** Whether entry-attempt risk must include estimated fees, funding, and gap beyond stop.  
**Controls:** Whether tight-stop size is overstated.  
**Plausible options:** (a) stop distance only until later; (b) stop plus fixed friction haircut; (c) stop plus market-specific gap assumption.

### OPQ-19 — Data freshness gates

**Decision needed:** When missing/stale HTF candles, marks, or account facts force `MANUAL REVIEW`.  
**Controls:** Acting on stale Hyperliquid snapshots (`STALE` status already exists as a fact).  
**Plausible options:** (a) any `STALE`/`ERROR` snapshot → `MANUAL REVIEW`; (b) hold actions allowed on stale, adds blocked; (c) per-timeframe staleness thresholds.

---

## 30. Constraints this Canon already imposes on a future engine

Even with open numeric questions, an implementation of `ce-perps-v1` is already forbidden from:

- chasing extension without a completed confirmation class;
- treating LTF weakness as thesis failure;
- treating a wick, one EMA cross, one candle, or one LTF break as invalidation;
- averaging down on price alone;
- auto-stopping winners to breakeven;
- closing runners for being profitable or for LTF cooldown;
- emitting BUY/SELL, confidence percentages, or vague caution copy;
- adding without disclosing incremental, campaign, and book risk when those can be computed;
- executing orders;
- mixing IRA conviction actions with perp actions;
- silently applying 1%/2% risk caps or Operating Model research heat ranges as personal limits;
- silently flattening valid tactical winners solely because macro is B1.

It is already required to:

- separate thesis, entry attempt, campaign, position, partial, and runner;
- treat entry invalidation ≠ thesis invalidation;
- use the 1W/1D/4H permission weights and LTF execution split;
- treat the working thesis as incumbent;
- distinguish pressure from invalidation, and sweep from accepted break;
- use structural stops in three classes;
- pyramid only into valid location with measurable risk;
- emit official actions that answer what / why / level / invalidation / change-condition / risk;
- apply book vetoes separately from position attractiveness;
- version recommendations as `ce-perps-v1` and review them by process, not outcome.
