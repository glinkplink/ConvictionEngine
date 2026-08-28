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

Chief owns workflow progression: which stage is current, and whether a gate has been met. SHA, CI, stage, artifact, isolation, and mergeability checks are orchestration. Semantic correctness belongs to Reviewer.

Persistent Grokbots are coordinators for their role. Where the environment can launch isolated coding or review agents, they should delegate the substantive work of that role and keep the role boundary. Review B isolation is not optional: if independent Review B cannot be guaranteed, the `CRITICAL` review gate is incomplete. Model choice is an environment decision, not repo policy. Independence of context and objective is the rule.

## Role economy

Do not perform another role's reasoning "for safety." Role duplication increases cost without creating independent evidence.

| Role | Consume | Stop when |
|------|---------|-----------|
| Chief | Minimum metadata required to route stages and verify gates | The current protocol responsibility is complete |
| Engineer | PLAN, delegated implementation, AUTHOR VERIFY; on `REQUEST CHANGES`, FIX then AUTHOR VERIFY update | That stage is complete and ready for the next owner |
| Reviewer | Review matrix, adversarial Review B objective, PR-relevant blockers/non-blockers, required test/CI/head verification | Matrix, adversarial analysis, reconciliation, and verdict are complete |

- Chief does not duplicate Reviewer.
- Engineer author QA does not duplicate independent review.
- Reviewer does not duplicate implementation.
- Review B creates independence through isolated context and objective, not through Chief re-reviewing both agents.

## Templates

Fill-in skeletons live in `docs/agents/PR_TEMPLATES.md`. Use those skeletons; do not invent a parallel format.

| Stage | Owner | Skeleton |
|-------|-------|----------|
| `PLAN` | Engineer | PLAN |
| `AUTHOR VERIFY` | Engineer | AUTHOR VERIFY |
| `CRITICAL` review (A, B, re-review) | Reviewer | CRITICAL REVIEW MATRIX |
| `MERGE READY` | Chief | MERGE READY |

`MERGE READY: YES` on that checklist does not authorize the merge.

## Risk class

Classification is currently **rule-based and provisional**. Until calibration is complete, Chief applies a mechanical rule only: touching a listed critical surface → `CRITICAL`; otherwise → `NORMAL`. If a listed surface is touched, the class is `CRITICAL`. Do not estimate whether the impact is "small enough" to downgrade, and do not score intensity or severity. There is no downgrade path.

If it is unclear whether a listed surface is touched, classify `CRITICAL`. Chief classifies at `SPEC`. Engineer and Reviewer may still escalate `NORMAL` → `CRITICAL` if a critical surface is discovered.

This scheme is intentionally simplified until calibration shows whether the simpler rule is too expensive.

### NORMAL

Ordinary UI, copy, low-risk refactors, styling, straightforward tests, or changes that cannot materially alter deterministic portfolio state, calculations, evidence, account facts, risk, or recommendations. These examples do not authorize downgrading a listed critical surface.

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

Record the plan using the PLAN skeleton in `docs/agents/PR_TEMPLATES.md`. `CRITICAL` implementation cannot begin until Engineer has produced a plan containing:

- governing docs / Canon
- source semantics where external data is involved
- files expected to change
- exact intended behavior
- invariants that must remain unchanged
- likely failure modes / edge cases
- tests to add
- explicit `DONE WHEN` acceptance criteria

Engineer uses this plan to instruct any implementation agent. Produce the shortest plan that fully satisfies the required fields. Avoid narrative essays. The implementation agent must follow the PLAN. Do not require user approval of every plan. Stop for the user only on genuine product/Canon ambiguity. Once the plan is complete and there is no such ambiguity, delegate implementation; do not continue brainstorming alternatives or broaden scope.

The PLAN is not immutable for trivial implementation details. Material deviations must never disappear into the final diff without disclosure. If a deviation materially changes behavior, invariants, risk class, governing semantics, or `DONE WHEN`, stop and update the PLAN before continuing implementation. If it creates genuine Canon/product ambiguity, escalate to the user.

## AUTHOR VERIFY

Before requesting independent review, Engineer must complete the AUTHOR VERIFY skeleton in `docs/agents/PR_TEMPLATES.md` and:

- inspect its own diff
- run the relevant tests, lint, build, and other validation required by `DEVELOPMENT_WORKFLOW.md`
- verify the implementation against `DONE WHEN`
- report exact files changed
- report tests/commands actually run
- report unresolved assumptions or limitations
- report PLAN fidelity: every deviation from the PLAN, with a rationale, including unplanned files changed; behavior added or removed; changed assumptions, source semantics, or acceptance criteria; scope expansion or reduction; architecture changes not present in the plan; and skipped planned tests or validation

Silent divergence from the PLAN is a process failure. For `CRITICAL` work, PLAN fidelity must be explicit even if the answer is no deviations.

This is author QA. It is not independent review. Engineer still cannot approve the PR. Once AUTHOR VERIFY is complete and the work is ready for independent review, Engineer stops.

`CRITICAL` author verification must also include adversarial cases appropriate to the subsystem.

**External feeds / parsers** — consider as applicable: blank required values; missing required columns; reordered columns; malformed numeric values; malformed dates; truncated response; declared row-count mismatch; duplicate observations; unsorted observations; future observations; stale retained observations; partial refresh failure.

**Threshold / deterministic logic** — test: below threshold; exactly at threshold; above threshold; missing input; stale input; partial input; invalid input.

## Independent review

Green CI is necessary and never sufficient. Review the actual current diff and exact PR head. Ignore PR narrative, engineer summaries, and Chief briefings as proof.

Review tests independently. Test names and passing assertions are not proof that the intended failure mode is exercised.

### CRITICAL review matrix

Every `CRITICAL` review (A, B, and any re-review) must complete the CRITICAL REVIEW MATRIX skeleton in `docs/agents/PR_TEMPLATES.md` and mark each category `PASS`, `FAIL`, `N/A`, or `UNKNOWN`:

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

Required for every `CRITICAL` PR. Review A and Review B must be completed independently. The purpose is independence, not two labeled passes.

Review B must run in a fresh context that has not seen:

- Review A's findings
- Review A's matrix
- Review A's verdict
- Reviewer reconciliation notes
- Engineer responses to Review A

The reconciler may see both reviews only after A and B have independently completed.

If the environment cannot guarantee a fresh isolated context for B:

1. use a separate reviewer agent/thread/context that can guarantee isolation; or
2. run Review B before exposing Review A's conclusions to the context that will perform B.

Do not silently fall back to a second pass in the same contaminated context.

If independent Review B cannot actually be performed, the `CRITICAL` review gate is incomplete and the PR cannot receive `APPROVE`.

Review B's objective is not to repeat Review A. Prompt objective:

> Assume the implementation and first reviewer both missed something. Find a concrete counterexample, edge case, source-semantic mistake, stale/missing-data path, incorrect assumption, regression, or test that gives false confidence.

### Reconciliation

After A and B have independently completed, the Reviewer Grokbot reconciles findings into one matrix and one verdict.

When reconciling Review A and Review B:

- any unresolved blocker from either review → `REQUEST CHANGES`
- any decision-relevant `FAIL` from either review → `REQUEST CHANGES`
- any decision-relevant `UNKNOWN` from either review → `REQUEST CHANGES`

The reconciler must not:

- average findings
- vote between A and B
- down-rank a concrete failure merely because the other reviewer did not notice it
- override a concrete code/test/source-semantic finding without resolving it against evidence
- convert disagreement into `APPROVE` because CI is green or most matrix rows passed

If Review A and Review B disagree, resolve the underlying factual question using the actual code, governing docs, source semantics, and tests.

If the disagreement cannot be resolved confidently, the result is `REQUEST CHANGES`, not approval.

The reconciler's purpose is to combine independently discovered evidence, not manufacture consensus.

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

After Reviewer `APPROVE`, Chief completes the MERGE READY skeleton in `docs/agents/PR_TEMPLATES.md` and verifies all of:

- the exact approved PR head is still current
- required CI/checks are green on that head
- the PR is mergeable
- no new commits invalidated review

Only then may Chief report `MERGE READY`. `MERGE READY: YES` does not authorize the merge. Chief must not merge unless the user explicitly authorizes it.

## Delegation

**Engineer Grokbot** — delegate substantive implementation to an implementation agent using the plan, relevant governing docs, and bounded file/scope context. Do not independently re-solve the task in detail unless needed to resolve a concrete implementation problem. Remain responsible for `PLAN`, `AUTHOR VERIFY`, PLAN fidelity, and the verify report. After AUTHOR VERIFY (or a FIX plus verify update), stop.

**Reviewer Grokbot** — for `CRITICAL` PRs, delegate Review A and adversarial Review B into isolated review contexts that satisfy the Review B isolation rule, then reconcile. Do not review as the author. Do not patch the branch. Do not silently fall back to a second pass in a contaminated context. Once reconciliation and verdict are complete, stop.

## Calibration

Major changes to this protocol or to review-role instructions must be calibrated against a known-bad historical change before being trusted. Perform the calibration blind where practical: do not give the reviewer the known bug list. Passing calibration means the process catches the known decision-relevant failures without being told what they are. Do not record incident-specific PR numbers here.
