# PR templates

Fill-in skeletons only. Protocol authority remains `docs/agents/PR_PROTOCOL.md`. Fill each skeleton in the fewest words that satisfy the protocol. Prefer bullets, YES/NO, checkboxes, and `file:line` evidence. Do not write essays.

| Skeleton | Owner | When |
|----------|-------|------|
| PLAN | Engineer | Before `CRITICAL` implementation; for `NORMAL` when a plan is required |
| AUTHOR VERIFY | Engineer | Before requesting independent review |
| CRITICAL REVIEW MATRIX | Reviewer | Every `CRITICAL` review (A, B, and re-review) |
| MERGE READY | Chief | After Reviewer `APPROVE`, before reporting `MERGE READY` |

`MERGE READY: YES` does not authorize the merge.

---

## A. PLAN

```
Risk class: NORMAL | CRITICAL

Governing docs / Canon:


External source semantics (if applicable):
N/A |

Scope:


Expected files:


Intended behavior:


Invariants:


Failure modes / edge cases:


Tests to add:


DONE WHEN:


Known assumptions / ambiguities:
```

---

## B. AUTHOR VERIFY

```
Exact PR / head being verified:


Files changed:


PLAN fidelity:
- Deviations from PLAN: YES | NO
- If YES, each deviation and rationale:


Commands / tests actually run:


DONE WHEN results:


Adversarial cases exercised:


Remaining assumptions:


Known limitations:


Ready for independent review: YES | NO
```

For `CRITICAL` work, PLAN fidelity must be explicit even if the answer is no deviations.

---

## C. CRITICAL REVIEW MATRIX

```
PR / head reviewed:


| # | Category | Status (PASS / FAIL / N/A / UNKNOWN) | Evidence | Finding / rationale |
|---|----------|--------------------------------------|----------|---------------------|
| 1 | Governing rule / Canon | | | |
| 2 | Producer / source input | | | |
| 3 | Parser / validation | | | |
| 4 | Transformation / calculation | | | |
| 5 | Timestamp semantics | | | |
| 6 | Freshness / expiry | | | |
| 7 | Retention / last-known-good behavior | | | |
| 8 | Eligibility to affect deterministic state | | | |
| 9 | Downstream consumer / displayed output | | | |
| 10 | Failure modes / false positives / false negatives | | | |
| 11 | Existing test validity | | | |
| 12 | Missing adversarial tests | | | |

Blocking findings:


Non-blocking findings:


Verdict: APPROVE | REQUEST CHANGES
```

---

## D. MERGE READY

```
Approved PR head SHA:


Current PR head SHA:


Heads match: YES | NO
Required checks green on approved SHA: YES | NO
Mergeable: YES | NO
New commits since approval: YES | NO

Reviewer verdict:


MERGE READY: YES | NO
User merge authorization received: YES | NO
```

`MERGE READY: YES` still requires explicit user authorization before anyone merges.
