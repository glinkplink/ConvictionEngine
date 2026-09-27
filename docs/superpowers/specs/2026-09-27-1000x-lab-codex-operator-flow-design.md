# 1000x Lab: Deterministic Trade Skeleton + Codex Qualitative Operator Flow Design

## 1. Overview & Objective

The goal of this feature is to automate the operator planning workflow in the 1000x Lab:
1. The operator selects a capital scope and ticker symbol, then clicks **Analyze**.
2. Conviction Engine (CE) takes a snapshot and classifies the market as ACTIONABLE, DEVELOPING, or NO_SETUP. Only ACTIONABLE builds a trade skeleton, saves a plan, runs check, and can reach ARM. DEVELOPING and NO_SETUP still return a deterministic assessment and may ask Codex for a bounded analysis narrative. Codex cannot promote the state or change levels. Incomplete candles or unknown ATR stay insufficient and do not invent an assessment.
3. If structure is valid, CE builds a **deterministic trade skeleton** containing all pricing, stops, exits (3R/5R at 25/25), runner fraction (50%), 6-bar expiry, and mandatory cancellation rules.
4. Optional Codex enrichment (running via the local read-only CLI with strict JSON schema) is passed the snapshot facts and the deterministic trade skeleton. Codex fills strictly qualitative narrative and contextual fields (`thesis`, `strongest_bear_case`, `positioning_assessment`, `evidence_for`, `evidence_against`, `unknowns`, `factual_invalidation`, `contextual_notes`) while echoing the complete immutable envelope. Disabled, unavailable, timed-out, malformed, or rejected enrichment uses the deterministic narrative fallback; no model is required to save, check, or ARM.
5. The server strictly verifies the immutable echo. Any discrepancy triggers `MODEL_BOUND_VIOLATION`; the model output is discarded and the deterministic fallback remains usable.
6. The combined proposal is saved as a `DRAFT` plan revision, and the deterministic server-side `check()` is run. Only passing `check()` transitions the campaign to `VALIDATED`.
7. At **ARM** time, a fresh market and risk check is re-run against the displayed, explicitly confirmed ticket before locking the contract. Changed terms require a new preview and confirmation.
8. In parallel, JEV executes a shadow classification query against TypeSafe SystemOne (answering 5 structured classification questions) strictly logged to the journal without influencing risk, check, or ARM.

---

## 2. System Boundaries & Authority Matrix

| Component | Responsibility | Authority | Discretion |
|---|---|---|---|
| **Deterministic Detector** | Swing detection, Setup A/B detection, `NO_STRUCTURE` gate | CE Engine | Zero |
| **Deterministic Trade Skeleton** | Side, Setup, Reference, Support Zone, Entries, Stop, 3R/5R Targets, Target Weights (25/25), Runner (50%), Expiry (6 bars), Mandatory Cancellation Rules | CE Engine | Zero |
| **Codex (via local CLI)** | Narrative, thesis, bear case, positioning interpretation, evidence for/against, unknowns, thesis invalidation explanation | Codex 5.6 | Qualitative context only (cannot alter skeleton) |
| **CE Server-side Check (`check()`)** | Account equity, R0, risk %, book/theme limits, notional caps, margin, transition `DRAFT` → `VALIDATED` | CE Engine | Deterministic risk gate |
| **ARM Check** | Fresh market facts + fresh account balance re-verification right before arming receipt lock | CE Engine | Deterministic gate |
| **JEV (Shadow)** | Setup integrity, positioning quality, false-break risk, evidence conflict, continuation quality | TypeSafe SystemOne | Shadow journal only |

### Policy amendment and activation

This design proposes a new Lab policy, `1000x-lab-operator-v2`; it does not describe the currently active `1000x-lab-day0-v1` contract. Before enabling the new flow, implementation must amend `docs/1000X_LAB.md` in the same change and version the policy/config digests. The amendment must explicitly replace the current measured-target-only exit rule and unresolved runner/cancellation/expiry behavior with the rules below. Until then, retain the existing measured-fields-only Analyze behavior.

The nearest opposing confirmed swing remains a separate eligibility fact: it must exist and provide at least 3R structural room. Never skip a nearer obstructing swing. The 3R/5R exits are prescribed v2 execution targets, not measured swings; a 5R exit does not assert 5R of unobstructed structural room. Preserve the measured swing and room in diagnostics.

Existing scopes, plans, checks, and receipts retain their original policy identity. No silent migration or reinterpretation of v1 plans is allowed. The initial v2 flow uses newly created paper scopes; historical v1 records remain readable. Live-read ARM remains blocked with `Live Lab policy adoption required`; this design does not resolve the live-policy owner decisions or amend the sealed Perp sleeve.

### Explicit Precedence Hierarchy (included in Codex prompt)
```text
PRECEDENCE:
1. Thesis Canon: portfolio-wide permission and sealed-speculation constraints.
2. docs/1000X_LAB.md: active, versioned Lab policy.
3. Server-supplied snapshot facts and immutable terms implementing that policy.

The general Perp Strategy Canon is not the Lab's pricing policy.
Never modify server terms or choose action, size, or state.
Report a policy/fact conflict as a diagnostic; do not resolve it by rewriting terms.
The server must reject a policy-version mismatch before model execution.
```

---

## 3. Deterministic Trade Skeleton (`engine/thousandx-lab/skeleton.ts`)

When a fresh snapshot is taken:
1. **Setup A / B Detection**:
   - If neither setup matches, or both match ambiguously: the skeleton returns `NO_STRUCTURE` and no plan is saved. Analyze still returns the market assessment. Codex may explain that assessment and cannot turn it into a trade.
2. **Deterministic Trade Skeleton Construction**:
   - **Side**: `LONG` or `SHORT`
   - **Setup**: `A` or `B`
   - **Reference Level**: Measured swing high/low
   - **Support Zone**: Measured base or swing range `{ low, high }`
   - **Entry Rung 1**: Retest level (Setup A: `reference ± 0.1 ATR`; Setup B: trigger bar close) with `risk_weight: 1.0`
   - **Structural Stop**: Setup A/B zone extreme `∓ 0.25 ATR`
   - **Prescribed v2 execution targets (after the measured structural-room gate passes)**:
     - Target 1: Exactly **3R** (`price = entry ± 3 * distance`, `fraction: 0.25`)
     - Target 2: Exactly **5R** (`price = entry ± 5 * distance`, `fraction: 0.25`)
     - where `distance = Math.abs(entry - stop)`
   - **Runner Fraction**: Exactly **0.50** (ensuring $0.25 + 0.25 + 0.50 = 1.0$)
   - **Expiry**: The exclusive UTC close boundary of the latest completed trigger candle plus six 4H intervals (`triggerCloseBoundary + 24 hours`). Normalize inclusive venue close timestamps to that boundary. Snapshot fetch time `asOf` never anchors or extends expiry. A trigger closing at 08:00 UTC expires at 08:00 UTC the next day even if fetched at 09:17 UTC. Missing, misaligned, stale, or incomplete trigger candles return `NO_STRUCTURE`.
   - **Mandatory Cancellation Rules**:
     - Setup A:
       - `"Mark breaches structural stop before fill"`
       - `"Price extends beyond 1.5 ATR through reference before retest fill"`
       - `"4H bar closes beyond support zone before fill"`
       - `"Unfilled after 6 4H bars"`
     - Setup B:
       - `"Mark breaches structural stop before fill"`
       - `"4H bar closes outside pullback zone before fill"`
       - `"Unfilled after 6 4H bars"`

Cancellation text must be rendered from versioned predicates, not parsed back into executable rules. Stop breach is mark at/below stop for LONG and at/above stop for SHORT; Setup A extension is strictly more than 1.5 snapshot ATR through reference in the trade direction. Zone invalidation is a completed close below zone low for LONG or above zone high for SHORT (not a favorable exit from the zone). Expiry is reached at `now >= expiry`. Keep the original plan's ATR, zone, trigger, and expiry fixed on refresh. Evaluate available fresh facts before ARM; do not claim a historical stop touch from a current mark alone. Missing evidence needed for a predicate blocks ARM with an explicit reason. After ARM these remain manual cancellation instructions; there is no background monitor, venue cancellation, or automatic risk release.

---

## 4. Codex Execution & Strict Immutable Echo Verification

### Endpoint: `POST /api/1000x-lab/analyze/llm`
1. **Payload**:
   ```json
   {
     "scopeId": "string",
     "snapshotId": "string",
     "coin": "string"
   }
   ```
2. **Prompt & Context Assembly**:
   - Injects snapshot facts (regime, ATR, mark, funding, OI, relative returns).
   - Injects the deterministic trade skeleton in an `immutable` block.
   - Passes the mandatory precedence rules.
3. **Optional execution via local Codex CLI**:
   - Read-only sandbox (`--sandbox read-only`), strict JSON schema (`--output-schema`), bounded execution timeout, and no automatic retry loop.
   - Enrichment is optional and defaults to a deterministic narrative when disabled or unsuccessful. Preserve measured one-sentence thesis, bear case, and invalidation; unknown positioning stays unknown. Display `Qualitative analysis unavailable` with the reason when enrichment fails.
   - The output has exactly two objects: `qualitative` and `immutable_confirmation`, with additional properties prohibited recursively.
   - `qualitative` allows only `thesis`, `strongest_bear_case`, `positioning_assessment`, `evidence_for`, `evidence_against`, `unknowns`, `factual_invalidation`, and `contextual_notes`. Claims must be grounded in supplied facts; missing evidence must remain unknown. Narrative is never parsed into risk, permission, or execution terms.
   - `immutable_confirmation` echoes the complete server envelope: scope/network/market identity, symbol, side, setup, snapshot ID/digest, policy ID/digest, config digest, trigger close boundary, reference, measured opposing swing/structural room, support zone, entry rungs including risk weights, structural stop, every target including type/price/R multiple/fraction, runner fraction, expiry, cancellation predicates and rendered strings, and deterministic proposal fields described below.
4. **Server verification and proposal assembly**:
   - Bind the request to the stored snapshot's scope, network, market/coin, digest, and policy. Reject identity mismatches or invalid evidence before invoking Codex; never use browser-supplied market or account facts.
   - Validate the entire output schema. Compare the complete echo against the canonical server envelope, ignoring object-key order only. Require exact strings/enums/UTC timestamps, finite numeric equality without epsilon tolerance, and exact array membership/order. Missing, extra, or changed fields fail with `MODEL_BOUND_VIOLATION` (malformed JSON/schema has its own diagnostic).
   - Never copy terms from the echo. Build `PlannerProposal` from the original server skeleton and an explicit qualitative allowlist. Store `contextual_notes`, diagnostics, and provenance separately because the existing proposal parser rejects extra fields.
   - Explicitly supply all required proposal fields: server provider/timestamp/model metadata; server `decision: ENTER` for the eligible candidate (permission still requires `check()`); benchmark and derived theme; measured `consolidation_bars`, `pullback_bars`, and `fresh_4h_signal`; and policy-defined `next_review` and `event_blackout`. For v2, `next_review` remains `null` unless supplied by deterministic policy, and `event_blackout` retains existing deterministic policy/default behavior; neither is model-controlled. The candidate decision and these policy fields are included in the immutable envelope. Run `parseProposal` and existing ingest validation before saving.
   - Attach provenance separately: `snapshot_id`, `snapshot_digest`, `asOf`, actual model/reasoning settings when available, `prompt_version`, `policy_version`, and enrichment status (`AVAILABLE`, `DISABLED`, `UNAVAILABLE`, `TIMEOUT`, or `REJECTED`). Fallback records must not pretend model-generated analysis exists.
   - A timeout, missing CLI/credentials, malformed output, or bound violation discards all model fields and uses the deterministic fallback. These failures cannot alter the skeleton, bypass a failed deterministic gate, or block an otherwise valid deterministic workflow.
   - Bind completion to the original scope, snapshot, policy, and expected plan revision. Late output must never overwrite a newer plan or an armed contract. Enrichment completing after persistence is journal-only; retrying analysis is an explicit new revision, not an automatic plan mutation.

---

## 5. State Flow & ARM Fresh Re-Verification

```
[User clicks Analyze]
        ↓
1. Snapshot + assessment
   (ACTIONABLE → skeleton and plan; DEVELOPING or NO_SETUP → assessment and narrative, no plan)
        ↓
2. Deterministic narrative + optional bounded Codex enrichment
   (complete echo verification; fallback on failure)
        ↓
3. Save as DRAFT revision (planId)
        ↓
4. labClient.check(campaignId, { snapshotId })
   - Evaluates risk, sizing, limits
   - If PASS: state becomes VALIDATED, checked ticket preview rendered
   - ARM is available only for an eligible paper scope with current confirmation terms
   - If FAIL: state stays DRAFT, reasons displayed, ARM disabled
```

### ARM Fresh Re-Verification
The initial check may find the snapshot stale after model execution. Report that failure honestly and require refresh/re-check; never renew source timestamps or extend the plan's expiry. Refresh re-evaluates the frozen proposal, not a silently regenerated skeleton.

When the user clicks **ARM**:
1. Preserve the existing request contract: `checkId`, confirmation of the displayed `ticketDigest`, and `idempotencyKey`. Reject live-read scopes with the existing live adoption block.
2. Verify both market and account source evidence are no more than 90 seconds old and not future-dated. When either requires refresh, collect outside the SQLite transaction and run a new explicit check. A new check invalidates the previous check: return its preview/check ID/digest and require the operator to confirm it before any lock, even if the rounded ticket is unchanged.
3. When the confirmed check's evidence is still fresh, use the internal deterministic evaluator inside ARM's transaction. Do not call the public mutating `check()` from ARM and thereby invalidate the check being confirmed.
4. Re-evaluate risk, original expiry, and applicable setup/cancellation predicates against the frozen plan and current account/book state. Do not use a generic “mark moved past entry” test: Setup A intentionally waits for a retest from beyond entry. Use side-aware setup/extension rules. Account changes trigger reassessment; changed ticket terms or failed bounds require a new check and confirmation.
5. Require the check to remain valid and bound to the current plan revision, policy/config, scope, and snapshot digest. Compare the re-evaluated rounded ticket digest to the displayed confirmed digest. Any mismatch or failing gate rejects ARM without a receipt; show the reason and offer refresh/re-check.
6. Preserve the existing single SQLite transaction, optimistic revision checks, reservation updates, tamper checks, and receipt idempotency. Concurrent plan/account/book changes must be serialized or cause a conflict, never lock against obsolete terms. Keep duplicate-confirmation behavior bound to the original receipt/check.
7. Only after these checks write the receipt and lock the manual ticket, recording the exact checked snapshot, policy, proposal, assessment, and ticket. Tickets retain `MANUAL ONLY — nothing submitted.`

---

## 6. JEV Shadow Classification & Journaling

Update `lib/thousandx-lab/jev.ts` to ask the SystemOne model the 5 specific classification questions on the frozen snapshot:
1. `setup_integrity`: `STRONG` | `ACCEPTABLE` | `DEGRADED` | `INVALID`
2. `positioning_quality`: `SUPPORTIVE` | `NEUTRAL` | `CROWDED` | `DANGEROUS`
3. `false_break_risk`: `LOW` | `MODERATE` | `HIGH` | `EXTREME`
4. `evidence_conflict`: `YES` | `NO`
5. `continuation_quality`: `POOR` | `ACCEPTABLE` | `STRONG` | `EXCEPTIONAL`

- Stores `{ snapshot_hash, providerVersion, answers, confidence, createdAt }` in `lab1000x_jev_collections`.
- Displayed only in the JEV diagnostics panel / journal.
- Never feeds into `check()`, `validate()`, or `arm()`. Missing credentials, timeout, malformed output, and provider failure are journal statuses, never workflow gates. Keep account addresses, portfolios, and credentials out of the provider payload; send only the market/structure facts needed for these questions.

---

## 7. Verification & Success Criteria

1. **Deterministic Skeleton Unit Tests**:
   - Verifies 3R and 5R targets calculated accurately with 0.25 fractions.
   - Verifies 0.50 runner fraction.
   - Verifies candle-boundary expiry, inclusive-close normalization, and rejection at the exact expiry boundary; refreshing never extends it.
   - Verifies A-only and B-only acceptance, neither/both rejection, and the retained nearest-swing structural-room gate.
   - Verifies v1 behavior remains unchanged and v2 requires its amended contract and matching policy/config digests.
   - Verifies mandatory cancellation condition generation.
2. **Strict Echo & Bound Violation Tests**:
   - Matching confirmation passes verification.
   - Mutating any immutable field (including identity, side/setup, expiry, fractions, weights, cancellations, and policy/snapshot bindings) fails with `MODEL_BOUND_VIOLATION`.
   - Missing/extra fields, non-finite numbers, and malformed output are rejected; numeric changes smaller than 1e-6 are not accepted.
   - Assembled proposals pass the existing strict parser; metadata and contextual notes remain separate.
   - Disabled/missing/timed-out/rejected Codex yields the same deterministic terms and risk outcome as successful enrichment; late results cannot overwrite newer or locked plans.
3. **State Transition Tests**:
   - Model response cannot directly transition state to `VALIDATED`.
   - Only `check()` transitions state to `VALIDATED` on pass, or keeps `DRAFT` on fail.
4. **ARM Fresh Check Tests**:
   - Stale/future market or account evidence blocks; refresh creates a new preview requiring confirmation.
   - Changed terms/check IDs cannot reuse an old confirmation, even if a refreshed rounded ticket happens to match.
   - Valid Setup A retest waiting is not rejected merely because mark is beyond entry; cancellation and expiry breaches block.
   - Concurrent plan/account/book changes, duplicate ARM requests, tampered terms, and live-read scopes preserve existing protection and idempotency.
   - Valid fresh check successfully issues receipt and locks ticket.
5. **Shadow isolation**:
   - JEV results and all provider failure modes leave deterministic check/ARM outcomes unchanged and expose no account data.
6. **Full Suite & Linter**:
   - All tests pass with zero warnings.
   - TypeScript compilation and ESLint pass cleanly.

## Implementation checklist

Accepted while implementing:

- Day-0 text above remains the contract for scopes stamped `1000x-lab-day0-v1`. Operator v2 is the contract for newly created paper scopes. New live-read scopes stay on day 0. Live ARM stays blocked.
- Frozen plan facts are sealed to the plan id, revision, and proposal hash. Check and ARM recompute the digest. A miss or mismatch blocks v2. The receipt includes that digest.
- The nearest-swing ≥3R gate runs inside every v2 create and revise, including manual import.
- Geometry stays frozen. Fresh mark, completed bars, account evidence, expiry, and the cancellation predicates still run. An expired plan does not stay eligible.
- Each policy id matches only its own policy digest and config digest.
- ARM reads an existing receipt before it refreshes stale evidence. A duplicate success returns that receipt.
- Trigger close is the stored candle open plus 4 hours. An open that is off the 4H boundary is rejected.
- Day-0 level-reader tests stay. UI copy follows the selected scope's policy.
