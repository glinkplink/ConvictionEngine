# Conviction Engine — Canon (Operating Specification)

This document is the agent entry point for the **authoritative operating specification** of Conviction Engine.

## Canonical source

The full Canon / Ops Manual is preserved without modification at:

**`docs/1929_2026_Thesis_Operating_Model_v1.5_CANONICAL.md`**

Version 1.5 (August 12, 2026) is the integrated baseline. Read that file before changing:

- Deterministic engine behavior
- Macro states (A/B1/B2/C) and transitions
- The 14-signal contract and thresholds
- Evidence semantics (freshness, staleness, missing vs negative)
- Conviction logic (MACRO → THEME → ASSET → POSITION → ACTION)
- Mania Heat and eligible-input rules
- Capital permanence and SWVXX ratchet (CAP0–CAP3)
- B2 trigger architecture (slow path, fast path)
- Clearing calendar and calendar firewall rules
- Domain caps and data quality rules

## Key Canon sections in the canonical file

| Section | Topic |
|---------|-------|
| Final state machine | A/B1/B2/C states and overrides |
| B2 trigger architecture | Slow and fast paths to B2 |
| Deterministic 14-signal contract | Signal IDs, thresholds, cadences |
| Domain caps, transitions and data quality | Evidence rules |
| Four-layer conviction model | TH/AS/POS vocabulary |
| Deterministic drawdown action precedence | HOLD / ADD / STOP ADDING / REDUCE / EXIT |
| Wealth creation to wealth permanence | SWVXX ratchet, creation/permanent ledgers |
| What is deliberately outside the engine | Scope boundaries |

## Rule

If implementation and Canon disagree, **surface the discrepancy** rather than silently changing the Canon or the engine without explicit approval.

For macro thesis, historical analogues, and research foundation, see `docs/1929_2026_THESIS.md`.
