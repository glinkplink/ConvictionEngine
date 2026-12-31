export class LabValidationError extends Error {
  constructor(message: string) {
    super(message);
  }
}

const PROHIBITED = new Set([
  "quantity", "qty", "size", "sz", "leverage", "risk_percentage", "riskPercent", "risk_fraction",
  "permission", "authorized", "authorized_r0", "notional", "risk",
]);

const TZ = /(Z|[+-]\d{2}:\d{2})$/;

export type EntryRung = { price: number; risk_weight: number };
export type Target = { type: "R" | "PRICE"; fraction: number; price: number | null; r_multiple: number | null };
export type PlannerProposal = {
  provider: string;
  model_if_known: string | null;
  timestamp: string;
  symbol: string;
  side: "LONG" | "SHORT";
  setup: "A" | "B";
  decision: "ENTER" | "WATCH" | "REJECT";
  thesis: string;
  strongest_bear_case: string;
  factual_invalidation: string;
  benchmark: string;
  correlated_theme: string;
  reference_level: number;
  support_zone: { low: number; high: number };
  entry_rungs: EntryRung[];
  structural_stop: number;
  targets: Target[];
  runner_fraction: number;
  expiry: string;
  cancellation_conditions: string[];
  next_review: string | null;
  event_blackout: boolean;
  positioning_assessment: string;
  evidence_for: string[];
  evidence_against: string[];
  unknowns: string[];
  consolidation_bars: number | null;
  pullback_bars: number | null;
  fresh_4h_signal: boolean;
};

export type ManagerReview = {
  campaign_id: string;
  provider: string;
  timestamp: string;
  action: "NO_ACTION" | "HOLD" | "REDUCE" | "EXIT" | "TIGHTEN_STOP";
  reduce_fraction: number | null;
  proposed_new_stop: number | null;
  evidence: string[];
  evidence_against: string[];
  new_information: string[];
  is_this_only_price_movement: boolean;
  unknowns: string[];
};

function fail(message: string): never {
  throw new LabValidationError(message);
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${field} must be an object`);
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (PROHIBITED.has(key)) fail(`${field}.${key} is not allowed`);
  }
  return obj;
}

function exact(obj: Record<string, unknown>, allowed: string[], field: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) fail(`${field}.${key} is not allowed`);
  }
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) fail(`${field} must be a non-empty string`);
  return value.trim();
}

function finite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`${field} must be a finite number`);
  return value;
}

function positive(value: unknown, field: string): number {
  const number = finite(value, field);
  if (number <= 0) fail(`${field} must be positive`);
  return number;
}

function timestamp(value: unknown, field: string): string {
  if (typeof value !== "string" || !TZ.test(value)) fail(`${field} must be a timezone-qualified date`);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) fail(`${field} is not a valid date`);
  return new Date(parsed).toISOString();
}

function stringList(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) fail(`${field} must be an array of strings`);
  return value;
}

function booleanField(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") fail(`${field} must be boolean`);
  return value;
}

function optionalInt(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null;
  const number = finite(value, field);
  if (!Number.isInteger(number)) fail(`${field} must be an integer`);
  return number;
}

export function parseProposal(input: unknown): PlannerProposal {
  const raw = record(input, "proposal");
  exact(raw, [
    "provider", "model_if_known", "timestamp", "symbol", "side", "setup", "decision", "thesis",
    "strongest_bear_case", "factual_invalidation", "benchmark", "correlated_theme", "reference_level",
    "support_zone", "entry_rungs", "structural_stop", "targets", "runner_fraction", "expiry",
    "cancellation_conditions", "next_review", "event_blackout", "positioning_assessment",
    "evidence_for", "evidence_against", "unknowns", "consolidation_bars", "pullback_bars", "fresh_4h_signal",
  ], "proposal");
  const setup = text(raw.setup, "proposal.setup");
  if (setup === "C") fail("Setup C is disabled");
  if (setup !== "A" && setup !== "B") fail("setup must be A or B");
  const decision = text(raw.decision, "proposal.decision");
  if (decision !== "ENTER" && decision !== "WATCH" && decision !== "REJECT") fail("decision is invalid");
  const side = text(raw.side, "proposal.side");
  if (side !== "LONG" && side !== "SHORT") fail("side is invalid");
  const zone = record(raw.support_zone, "proposal.support_zone");
  exact(zone, ["low", "high"], "proposal.support_zone");
  const low = finite(zone.low, "proposal.support_zone.low");
  const high = finite(zone.high, "proposal.support_zone.high");
  if (low > high) fail("support zone is inverted");
  const rungsRaw = raw.entry_rungs === undefined ? [] : raw.entry_rungs;
  const targetsRaw = raw.targets === undefined ? [] : raw.targets;
  if (!Array.isArray(rungsRaw)) fail("proposal.entry_rungs must be an array");
  if (!Array.isArray(targetsRaw)) fail("proposal.targets must be an array");
  if (rungsRaw.length > 2) fail("pyramiding is disabled");
  if (decision === "ENTER" && rungsRaw.length < 1) fail("at least one entry rung is required");
  if (decision === "ENTER" && targetsRaw.length < 1) fail("ENTER requires nonempty targets");
  const entryRungs = rungsRaw.map((item, index) => {
    const rung = record(item, `proposal.entry_rungs[${index}]`);
    exact(rung, ["price", "risk_weight"], `proposal.entry_rungs[${index}]`);
    return { price: positive(rung.price, `proposal.entry_rungs[${index}].price`), risk_weight: finite(rung.risk_weight, `proposal.entry_rungs[${index}].risk_weight`) };
  });
  const targets = targetsRaw.map((item, index) => {
    const target = record(item, `proposal.targets[${index}]`);
    exact(target, ["type", "fraction", "price", "r_multiple"], `proposal.targets[${index}]`);
    const type = text(target.type, `proposal.targets[${index}].type`);
    if (type !== "R" && type !== "PRICE") fail(`proposal.targets[${index}].type is invalid`);
    return {
      type: type as "R" | "PRICE",
      fraction: finite(target.fraction, `proposal.targets[${index}].fraction`),
      price: target.price === undefined || target.price === null ? null : positive(target.price, `proposal.targets[${index}].price`),
      r_multiple: target.r_multiple === undefined || target.r_multiple === null ? null : positive(target.r_multiple, `proposal.targets[${index}].r_multiple`),
    };
  });
  const runner = raw.runner_fraction === undefined ? 0 : finite(raw.runner_fraction, "proposal.runner_fraction");
  if (runner < 0 || runner > 1) fail("runner_fraction must be between 0 and 1");
  return {
    provider: text(raw.provider, "proposal.provider"),
    model_if_known: raw.model_if_known === undefined || raw.model_if_known === null ? null : text(raw.model_if_known, "proposal.model_if_known"),
    timestamp: timestamp(raw.timestamp, "proposal.timestamp"),
    symbol: text(raw.symbol, "proposal.symbol").toUpperCase(),
    side: side as "LONG" | "SHORT",
    setup,
    decision: decision as "ENTER" | "WATCH" | "REJECT",
    thesis: text(raw.thesis, "proposal.thesis"),
    strongest_bear_case: text(raw.strongest_bear_case, "proposal.strongest_bear_case"),
    factual_invalidation: text(raw.factual_invalidation, "proposal.factual_invalidation"),
    benchmark: (raw.benchmark === undefined ? "BTC" : text(raw.benchmark, "proposal.benchmark")).toUpperCase(),
    correlated_theme: typeof raw.correlated_theme === "string" ? raw.correlated_theme.trim() : "",
    reference_level: positive(raw.reference_level, "proposal.reference_level"),
    support_zone: { low, high },
    entry_rungs: entryRungs,
    structural_stop: positive(raw.structural_stop, "proposal.structural_stop"),
    targets,
    runner_fraction: runner,
    expiry: timestamp(raw.expiry, "proposal.expiry"),
    cancellation_conditions: stringList(raw.cancellation_conditions, "proposal.cancellation_conditions"),
    next_review: raw.next_review === undefined || raw.next_review === null ? null : timestamp(raw.next_review, "proposal.next_review"),
    event_blackout: booleanField(raw.event_blackout, "proposal.event_blackout", false),
    positioning_assessment: text(raw.positioning_assessment, "proposal.positioning_assessment"),
    evidence_for: stringList(raw.evidence_for, "proposal.evidence_for"),
    evidence_against: stringList(raw.evidence_against, "proposal.evidence_against"),
    unknowns: stringList(raw.unknowns, "proposal.unknowns"),
    consolidation_bars: optionalInt(raw.consolidation_bars, "proposal.consolidation_bars"),
    pullback_bars: optionalInt(raw.pullback_bars, "proposal.pullback_bars"),
    fresh_4h_signal: booleanField(raw.fresh_4h_signal, "proposal.fresh_4h_signal", true),
  };
}

export function parseManagerReview(input: unknown): ManagerReview {
  const raw = record(input, "review");
  exact(raw, [
    "campaign_id", "provider", "timestamp", "action", "reduce_fraction", "proposed_new_stop",
    "evidence", "evidence_against", "new_information", "is_this_only_price_movement", "unknowns",
  ], "review");
  const action = text(raw.action, "review.action");
  if (!["NO_ACTION", "HOLD", "REDUCE", "EXIT", "TIGHTEN_STOP"].includes(action)) fail("review.action is invalid");
  const reduce = raw.reduce_fraction === undefined || raw.reduce_fraction === null ? null : finite(raw.reduce_fraction, "review.reduce_fraction");
  const stop = raw.proposed_new_stop === undefined || raw.proposed_new_stop === null ? null : finite(raw.proposed_new_stop, "review.proposed_new_stop");
  if (action === "REDUCE" && (reduce === null || !(reduce > 0 && reduce <= 1))) fail("REDUCE requires reduce_fraction in (0, 1]");
  if (action === "TIGHTEN_STOP" && stop === null) fail("TIGHTEN_STOP requires proposed_new_stop");
  if (typeof raw.is_this_only_price_movement !== "boolean") fail("review.is_this_only_price_movement must be boolean");
  return {
    campaign_id: text(raw.campaign_id, "review.campaign_id"),
    provider: text(raw.provider, "review.provider"),
    timestamp: timestamp(raw.timestamp, "review.timestamp"),
    action: action as ManagerReview["action"],
    reduce_fraction: reduce,
    proposed_new_stop: stop,
    evidence: stringList(raw.evidence, "review.evidence"),
    evidence_against: stringList(raw.evidence_against, "review.evidence_against"),
    new_information: stringList(raw.new_information, "review.new_information"),
    is_this_only_price_movement: raw.is_this_only_price_movement,
    unknowns: stringList(raw.unknowns, "review.unknowns"),
  };
}

export function staticErrors(proposal: PlannerProposal, now: Date): string[] {
  const errors: string[] = [];
  if (proposal.entry_rungs.length > 2) errors.push("pyramiding is disabled");
  const weights = proposal.entry_rungs.reduce((sum, rung) => sum + rung.risk_weight, 0);
  if (Math.abs(weights - 1) > 1e-6) errors.push("entry risk weights must sum to 1");
  if (proposal.entry_rungs.some((rung) => rung.risk_weight <= 0)) errors.push("entry risk weights must be positive");
  if (proposal.event_blackout && proposal.decision === "ENTER") errors.push("event blackout");
  if (Date.parse(proposal.expiry) <= now.getTime()) errors.push("entry expired");
  for (const rung of proposal.entry_rungs) {
    if (proposal.side === "LONG" && proposal.structural_stop >= rung.price) {
      errors.push("wrong-side stop");
      break;
    }
    if (proposal.side === "SHORT" && proposal.structural_stop <= rung.price) {
      errors.push("wrong-side stop");
      break;
    }
  }
  const targetWeight = proposal.targets.reduce((sum, target) => sum + target.fraction, 0) + proposal.runner_fraction;
  if (Math.abs(targetWeight - 1) > 1e-6) errors.push("target fractions plus runner must sum to 1");
  for (const target of proposal.targets) {
    if (target.fraction <= 0) errors.push("target fraction must be positive");
    if (target.type === "R" && (target.r_multiple === null || target.r_multiple <= 0)) errors.push("R target must be a positive multiple");
    if (target.type === "PRICE" && (target.price === null || target.price <= 0)) errors.push("target price must be positive");
    for (const rung of proposal.entry_rungs) {
      if (target.type === "PRICE" && target.price !== null && proposal.side === "LONG" && target.price <= rung.price) errors.push("wrong-side target");
      if (target.type === "PRICE" && target.price !== null && proposal.side === "SHORT" && target.price >= rung.price) errors.push("wrong-side target");
    }
  }
  if (proposal.decision !== "ENTER") errors.push("decision is not ENTER");
  return errors;
}

export function ingestErrors(proposal: PlannerProposal, now: Date): string[] {
  if (proposal.decision !== "ENTER") return [];
  return staticErrors(proposal, now).filter((error) => error !== "decision is not ENTER");
}

function structuralRoomError(side: string, entry: number, stop: number, target: number, invalidation: number, atr: number | null, minR: number): string | null {
  if (atr === null || atr <= 0) return "ATR UNKNOWN; cannot verify structural room";
  const required = side === "LONG" ? invalidation - 0.25 * atr : invalidation + 0.25 * atr;
  if (side === "LONG" && stop > required + 1e-9) return "3R cannot be manufactured by tightening the stop";
  if (side === "SHORT" && stop < required - 1e-9) return "3R cannot be manufactured by tightening the stop";
  const reward = side === "LONG" ? target - entry : entry - target;
  const risk = side === "LONG" ? entry - stop : stop - entry;
  if (risk <= 0 || reward <= 0) return "target is not beyond the structural stop";
  if (reward / risk + 1e-9 < minR) return "structural room is below min reward R";
  return null;
}

export function proposalErrors(proposal: PlannerProposal, now: Date, atr: number | null, minR: number): string[] {
  const errors = staticErrors(proposal, now);
  if (errors.length) return errors;
  const rung = proposal.entry_rungs[0];
  const target = proposal.targets[0];
  if (!rung || !target) return ["target is incomplete"];
  const distance = Math.abs(rung.price - proposal.structural_stop);
  const price = target.type === "PRICE" ? target.price : target.r_multiple === null ? null : proposal.side === "LONG" ? rung.price + target.r_multiple * distance : rung.price - target.r_multiple * distance;
  if (price === null) return ["target is incomplete"];
  const invalidation = proposal.side === "LONG" ? proposal.support_zone.low : proposal.support_zone.high;
  const room = structuralRoomError(proposal.side, rung.price, proposal.structural_stop, price, invalidation, atr, minR);
  return room ? [room] : [];
}
