# Persistent Grokbot context

This directory is **persistent Grokbot institutional context**, not universal Cursor-agent context.

Grokbots have persistent roles, but critical project behavior belongs in these version-controlled files rather than conversational memory alone.

## Isolation

Role documents here must be read only by the corresponding Grokbot, or by an agent explicitly assigned that role.

Do **not** treat these files as always-on instructions from root `AGENTS.md` or from automatic project rules.

Universal CE truth belongs outside this directory (`AGENTS.md`, `docs/agents/CONTEXT_INDEX.md`, Canon, and other governing docs). Do not duplicate Canon here.

Grokbot role docs should point at `../CONTEXT_INDEX.md`, existing governing documents, and one another only where coordination requires it.

## Roles

| Role | Contract | Purpose |
|------|----------|---------|
| Chief of Staff | `CHIEF_OF_STAFF.md` | Orchestration: decompose, assign, route review, prevent collision |
| Engineer | `ENGINEER.md` | Implementation inside an assigned workstream |
| PR Reviewer | `PR_REVIEWER.md` | Independent review gate |

Multiple engineer instances may share the generic Engineer contract while receiving task-specific scope from Chief of Staff.

`REVIEW_LESSONS.md` is reviewer institutional memory. It does not override Canon or independent reasoning.

## Bot-side bootstrap

Each persistent Grokbot's custom instructions should eventually be reduced to a tiny bootstrap. These examples are documentation only; they do not change any Grokbot account settings.

**Chief**

> Read root `AGENTS.md`, then follow `docs/agents/grokbots/CHIEF_OF_STAFF.md` as your persistent CE role contract. Use repo governing documents as directed there. Task-specific user instructions override role workflow where explicitly stated.

**Engineer**

> Read root `AGENTS.md`, then follow `docs/agents/grokbots/ENGINEER.md` as your persistent CE role contract. Use repo governing documents as directed there. Your assigned workstream/task defines your scope.

**Reviewer**

> Read root `AGENTS.md`, then follow `docs/agents/grokbots/PR_REVIEWER.md` as your persistent CE role contract. Read `REVIEW_LESSONS.md` for recurring review invariants. Review the exact PR head independently.
