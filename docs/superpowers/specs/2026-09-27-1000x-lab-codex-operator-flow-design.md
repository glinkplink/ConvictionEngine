# 1000x Lab: Deterministic Trade Skeleton + Codex Qualitative Operator Flow Design

## 1. Overview & Objective

The goal of this feature is to automate the operator planning workflow in the 1000x Lab:
1. The operator selects a capital scope and ticker symbol, then clicks **Analyze**.
2. Conviction Engine (CE) takes a snapshot and evaluates the deterministic Setup A / Setup B level detector. If no valid structure exists, it halts immediately with `NO_STRUCTURE` and explains the failed predicate (Codex is not invoked).
3. If structure is valid, CE builds a **deterministic trade skeleton** containing all pricing, stops, exits (3R/5R at 25/25), runner fraction (50%), 6-bar expiry, and mandatory cancellation rules.
4. Codex (running via the local read-only CLI with strict JSON schema) is passed the snapshot facts and the deterministic trade skeleton. Codex fills strictly qualitative narrative and contextual fields (`thesis`, `strongest_bear_case`, `positioning_assessment`, `evidence_for`, `evidence_against`, `unknowns`, `factual_invalidation`, `contextual_notes`) while echoing the immutable skeleton.
5. The server strictly verifies the immutable echo. Any discrepancy triggers `MODEL_BOUND_VIOLATION` and is rejected.
6. The combined proposal is saved as a `DRAFT` plan revision, and the deterministic server-side `check()` is run. Only passing `check()` transitions the campaign to `VALIDATED`.
7. At **ARM** time, a fresh market and risk check is re-run before locking the contract and rendering the manual ticket.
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

### Explicit Precedence Hierarchy (included in Codex prompt)
```text
PRECEDENCE:
1. Deterministic facts and immutable bounds supplied in this request.
2. docs/1000X_LAB.md
3. docs/PERP_STRATEGY_CANON.md

If the general Perp Strategy Canon conflicts with 1000x Lab rules, 1000X_LAB wins.
Never modify a deterministic price, parameter, or setup classification to match general Canon.
```

---

## 3. Deterministic Trade Skeleton (`engine/thousandx-lab/skeleton.ts`)

When a fresh snapshot is taken:
1. **Setup A / B Detection**:
   - If either setup fails all predicates, or both match ambiguously: returns `NO_STRUCTURE` with the exact failed predicate. Execution halts immediately—Codex is **not** called.
2. **Deterministic Trade Skeleton Construction**:
   - **Side**: `LONG` or `SHORT`
   - **Setup**: `A` or `B`
   - **Reference Level**: Measured swing high/low
   - **Support Zone**: Measured base or swing range `{ low, high }`
   - **Entry Rung 1**: Retest level (Setup A: `reference ± 0.1 ATR`; Setup B: trigger bar close) with `risk_weight: 1.0`
   - **Structural Stop**: Setup A/B zone extreme `∓ 0.25 ATR`
   - **Targets**:
     - Target 1: Exactly **3R** (`price = entry ± 3 * distance`, `fraction: 0.25`)
     - Target 2: Exactly **5R** (`price = entry ± 5 * distance`, `fraction: 0.25`)
     - where `distance = Math.abs(entry - stop)`
   - **Runner Fraction**: Exactly **0.50** (ensuring $0.25 + 0.25 + 0.50 = 1.0$)
   - **Expiry**: Exactly **six completed 4H bars** from the snapshot bar (`asOf + 6 * 4 hours`)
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
3. **Execution via local Codex CLI**:
   - Read-only sandbox (`--sandbox read-only`).
   - JSON schema enforced via `--output-schema`.
   - Output Schema expects:
     ```json
     {
       "symbol": "string",
       "side": "LONG" | "SHORT",
       "setup": "A" | "B",
       "thesis": "string",
       "strongest_bear_case": "string",
       "positioning_assessment": "string",
       "evidence_for": ["string"],
       "evidence_against": ["string"],
       "unknowns": ["string"],
       "factual_invalidation": "string",
       "contextual_notes": "string",
       "immutable_confirmation": {
         "reference_level": number,
         "support_low": number,
         "support_high": number,
         "entry_price": number,
         "structural_stop": number,
         "tp1_price": number,
         "tp2_price": number,
         "runner_fraction": number,
         "expiry": "string"
       }
     }
     ```
4. **Server Verification**:
   - The server verifies each numeric value in `immutable_confirmation` matches the engine's deterministic trade skeleton within tolerance ($10^{-6}$).
   - If any value was altered: rejects with `MODEL_BOUND_VIOLATION`, discards the generation, and surfaces the failure diagnostic.
   - Merges the deterministic skeleton with the valid qualitative fields into a complete `PlannerProposal`.
   - Attaches provenance metadata: `snapshot_id`, `snapshot_digest`, `asOf`, `model`, `reasoning_effort`, `prompt_version`, `policy_version`.

---

## 5. State Flow & ARM Fresh Re-Verification

```
[User clicks Analyze]
        ↓
1. Snapshot + Deterministic Skeleton
   (if NO_STRUCTURE → halt & report predicate)
        ↓
2. Codex Generates Qualitative Narrative
   (verified against immutable echo)
        ↓
3. Save as DRAFT revision (planId)
        ↓
4. labClient.check(campaignId, { snapshotId })
   - Evaluates risk, sizing, limits
   - If PASS: state becomes VALIDATED, view rendered, ARM enabled
   - If FAIL: state stays DRAFT, reasons displayed, ARM disabled
```

### ARM Fresh Re-Verification
When the user clicks **ARM**:
- Before writing the ARM receipt and locking the ticket:
  1. Captures fresh snapshot (or enforces that existing snapshot is within `STALE_SECONDS` = 90s).
  2. Re-runs `check()` with the fresh market and account state.
  3. If mark moved past entry, stop was hit, account balance shifted, or risk bounds violated: rejects ARM with clear explanation.
  4. Only if fresh re-verification passes is the manual ticket locked and generated.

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
- Never feeds into `check()`, `validate()`, or `arm()`.

---

## 7. Verification & Success Criteria

1. **Deterministic Skeleton Unit Tests**:
   - Verifies 3R and 5R targets calculated accurately with 0.25 fractions.
   - Verifies 0.50 runner fraction.
   - Verifies 6 4H bar expiry calculation.
   - Verifies mandatory cancellation condition generation.
2. **Strict Echo & Bound Violation Tests**:
   - Matching confirmation passes verification.
   - Altered price, stop, target, runner fraction, or expiry fails with `MODEL_BOUND_VIOLATION`.
3. **State Transition Tests**:
   - Model response cannot directly transition state to `VALIDATED`.
   - Only `check()` transitions state to `VALIDATED` on pass, or keeps `DRAFT` on fail.
4. **ARM Fresh Check Tests**:
   - Stale or moved mark halts ARM with re-check required.
   - Valid fresh check successfully issues receipt and locks ticket.
5. **Full Suite & Linter**:
   - All tests pass with zero warnings.
   - TypeScript compilation and ESLint pass cleanly.
