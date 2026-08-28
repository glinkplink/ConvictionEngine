# PR protocol

Mandatory for every Conviction Engine pull request. Authoritative for PR-state progression only. Canon, `CONTEXT_INDEX.md`, and other governing docs still outrank this file for product semantics.

Role contracts define who acts. This file defines the states, gates, and risk classes. Do not skip stages. Do not collapse roles.

When Grokbot roles are not in the loop, the same states still apply. The author cannot approve their own work. Independent review must come from a different agent or the user. Merge still requires explicit user authorization.

## Role separation

| Role | May | Must not |
|------|-----|----------|
| Chief of Staff | Orchestrate, classify, assign, route, verify mergeability, report `MERGE READY` | Implement, semantically review, substitute for Reviewer, merge |
| Engineer | Plan, implement, author-verify, fix | Approve own work, review as if independent, merge |
| Reviewer | Review, request changes, approve | Implement or silently fix the branch, declare `MERGE READY`, merge |
| User | Authorize merge | — |

Chief owns workflow progression: which stage is current, and whether a gate has been met. Inspecting SHA, CI, and mergeability is orchestration, not semantic review.

Persistent Grokbots are coordinators for their role. Where the environment can launch isolated coding or review agents, they should delegate the substantive work of that role and keep the role boundary. Model choice is an environment decision, not repo policy. Independence of context and objective is the rule.

## Risk class

Classify before implementation. If uncertain, classify `CRITICAL`. Chief classifies at `SPEC`. Engineer must reclassify to `CRITICAL` if the work touches a critical surface. Reviewer must escalate `NORMAL` → `CRITICAL` if a critical surface appears.

### NORMAL

Ordinary UI, copy, low-risk refactors, styling, straightforward tests, or changes that cannot materially alter deterministic portfolio state, calculations, evidence, account facts, risk, or recommendations.

Flow:

`SPEC → PLAN when needed → IMPLEMENT → AUTHOR VERIFY → REVIEW → MERGE READY`

One independent reviewer pass is enough unless that reviewer escalates.

Skip `PLAN` only for trivial copy, styling, or similarly obvious work. Produce `PLAN` if behavior, files, or invariants are non-obvious, or if Chief asks.

### CRITICAL

Automatically `CRITICAL` if the PR touches any of:

- `collectors/`
- deterministic engine / state logic
- Canon semantics
- risk or position sizing
- portfolio/account calculations
- evidence qualification
- freshness, timestamps, release/availability semantics
- external APIs or data parsers
- persistence or migrations
- imports of financial/account data
- privacy/security boundaries
- code capable of changing a displayed recommendation, state, action, risk classification, or deterministic vote

Flow:

`SPEC → PLAN → IMPLEMENT → AUTHOR VERIFY → INDEPENDENT REVIEW A → ADVERSARIAL REVIEW B → FIX if needed → RE-REVIEW FROM NEW HEAD → MERGE READY`

If work is reclassified to `CRITICAL` after implementation has started: stop further implementation until `PLAN` artifacts exist. Critical review cannot proceed without that plan.

## States

| State | Owner | Gate |
|-------|-------|------|
| `SPEC` | Chief | Bounded workstream, risk class, assigned Engineer, governing docs named |
| `PLAN` | Engineer | Plan artifacts complete (`CRITICAL` always; `NORMAL` when needed) |
| `IMPLEMENT` | Engineer | Changes on the feature branch / PR |
| `AUTHOR VERIFY` | Engineer | Verify report complete; does **not** count as independent review |
| `REVIEW` / `REVIEW A` | Reviewer | Verdict on the exact current PR head |
| `REVIEW B` | Reviewer (isolated) | Adversarial verdict; not a restatement of A |
| `FIX` | Engineer | Only after `REQUEST CHANGES` |
| `RE-REVIEW` | Reviewer | Fresh verdict on the new head; prior `APPROVE` is void |
| `MERGE READY` | Chief | Reviewer `APPROVE` plus mergeability checks on that exact head |
| merge | User only | Explicit authorization. Nobody else merges. |

Reviewer verdicts are only `APPROVE` or `REQUEST CHANGES`. `APPROVE` is not `MERGE READY`.

## PLAN

`CRITICAL` implementation cannot begin until Engineer has produced a plan containing:

- governing docs / Canon
- source semantics where external data is involved
- files expected to change
- exact intended behavior
- invariants that must remain unchanged
- likely failure modes / edge cases
- tests to add
- explicit `DONE WHEN` acceptance criteria

Engineer uses this plan to instruct any implementation agent. Do not require user approval of every plan. Stop for the user only on genuine product/Canon ambiguity.

## AUTHOR VERIFY

Before requesting independent review, Engineer must:

- inspect its own diff
- run the relevant tests, lint, build, and other validation required by `DEVELOPMENT_WORKFLOW.md`
- verify the implementation against `DONE WHEN`
- report exact files changed
- report tests/commands actually run
- report unresolved assumptions or limitations

This is author QA. It is not independent review. Engineer still cannot approve the PR.

`CRITICAL` author verification must also include adversarial cases appropriate to the subsystem.

**External feeds / parsers** — consider as applicable: blank required values; missing required columns; reordered columns; malformed numeric values; malformed dates; truncated response; declared row-count mismatch; duplicate observations; unsorted observations; future observations; stale retained observations; partial refresh failure.

**Threshold / deterministic logic** — test: below threshold; exactly at threshold; above threshold; missing input; stale input; partial input; invalid input.

## Independent review

Green CI is necessary and never sufficient. Review the actual current diff and exact PR head. Ignore PR narrative, engineer summaries, and Chief briefings as proof.

Review tests independently. Test names and passing assertions are not proof that the intended failure mode is exercised.

### CRITICAL review matrix

Every `CRITICAL` review (A, B, and any re-review) must mark each category `PASS`, `FAIL`, `N/A`, or `UNKNOWN`:

1. Governing rule / Canon
2. Producer / source input
3. Parser / validation
4. Transformation / calculation
5. Timestamp semantics
6. Freshness / expiry
7. Retention / last-known-good behavior
8. Eligibility to affect deterministic state
9. Downstream consumer / displayed output
10. Failure modes / false positives / false negatives
11. Existing test validity
12. Missing adversarial tests

Each non-`N/A` result must cite concrete code or test evidence. Any category not marked `N/A` is decision-relevant. `UNKNOWN` on a decision-relevant category prevents `APPROVE`. Any unresolved blocker means `REQUEST CHANGES`.

`NORMAL` review does not require this matrix unless the reviewer escalates.

### Adversarial Review B

Required for every `CRITICAL` PR. Use a fresh review context where practical. Do not show Review B Review A's conclusions before B finishes its own analysis, where tooling permits isolation.

Review B's objective is not to repeat Review A. Prompt objective:

> Assume the implementation and first reviewer both missed something. Find a concrete counterexample, edge case, source-semantic mistake, stale/missing-data path, incorrect assumption, regression, or test that gives false confidence.

After both reviews, the Reviewer Grokbot reconciles findings into one matrix and one verdict. Unresolved blocker → `REQUEST CHANGES`.

## Re-review

Any code change after a review invalidates the prior approval. Do not reuse an earlier `APPROVE`.

After fixes, Reviewer must:

- inspect the exact new PR head
- verify requested fixes
- re-run relevant adversarial checks
- inspect whether fixes introduced new regressions
- verify CI/checks against the exact reviewed SHA
- issue a fresh verdict

If the delta is more than a narrow requested fix, Chief may require a fresh adversarial Review B. Always at least one independent re-review of the new head.

## MERGE READY

After Reviewer `APPROVE`, Chief verifies all of:

- the exact approved PR head is still current
- required CI/checks are green on that head
- the PR is mergeable
- no new commits invalidated review

Only then may Chief report `MERGE READY`. Chief must not merge unless the user explicitly authorizes it.

## Delegation

**Engineer Grokbot** — delegate substantive implementation to an implementation agent using the plan and relevant repo context. Remain responsible for `PLAN`, `AUTHOR VERIFY`, and the verify report.

**Reviewer Grokbot** — for `CRITICAL` PRs, delegate Review A and adversarial Review B into isolated review contexts where practical, then reconcile. Do not review as the author. Do not patch the branch.

## Calibration

Major changes to this protocol or to review-role instructions must be calibrated against a known-bad historical change before being trusted. Perform the calibration blind where practical: do not give the reviewer the known bug list. Passing calibration means the process catches the known decision-relevant failures without being told what they are. Do not record incident-specific PR numbers here.
