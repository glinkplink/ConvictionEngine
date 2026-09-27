export const EDITABLE = new Set(["DRAFT", "VALIDATED"]);

const TRANSITIONS: Record<string, string> = {
  "DRAFT|validate": "VALIDATED",
  "DRAFT|cancel": "CANCELLED",
  "VALIDATED|edit": "DRAFT",
  "VALIDATED|arm": "ARMED",
  "VALIDATED|cancel": "CANCELLED",
  "ARMED|cancel": "CANCELLED",
  "ARMED|reduce": "MANAGING",
  "ARMED|close": "CLOSED",
  "ARMED|tighten": "ARMED",
  "MANAGING|reduce": "MANAGING",
  "MANAGING|close": "CLOSED",
  "MANAGING|tighten": "MANAGING",
  "MANAGING|stopout": "COOLDOWN",
  "COOLDOWN|close": "CLOSED",
  "HALTED|reduce": "HALTED",
  "HALTED|close": "HALTED",
  "HALTED|cancel": "HALTED",
  "HALTED|tighten": "HALTED",
};

export class IllegalAction extends Error {
  readonly rule: string;
  readonly detail: string;
  constructor(rule: string, detail: string) {
    super(`${rule}: ${detail}`);
    this.rule = rule;
    this.detail = detail;
  }
}

export function transition(state: string, action: string): string {
  if (!EDITABLE.has(state) && action === "edit") throw new IllegalAction("locked_plan", `cannot edit a ${state} plan`);
  const next = TRANSITIONS[`${state}|${action}`];
  if (!next) throw new IllegalAction("illegal_transition", `${action} is not allowed from ${state}`);
  return next;
}

export function assertTighterStop(side: string, oldStop: number, newStop: number, entry: number): void {
  if (side === "LONG") {
    if (newStop <= oldStop || newStop >= entry) throw new IllegalAction("widen_stop", "long stop may only move up, and must stay below entry");
    return;
  }
  if (newStop >= oldStop || newStop <= entry) throw new IllegalAction("widen_stop", "short stop may only move down, and must stay above entry");
}
