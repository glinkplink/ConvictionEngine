import type { PlannerProposal } from "./validation";

export const QUALITATIVE_FIELDS = [
  "thesis",
  "strongest_bear_case",
  "positioning_assessment",
  "evidence_for",
  "evidence_against",
  "unknowns",
  "factual_invalidation",
  "contextual_notes",
] as const;

const STRING_FIELDS = new Set(["thesis", "strongest_bear_case", "positioning_assessment", "factual_invalidation", "contextual_notes"]);
const LIST_FIELDS = new Set(["evidence_for", "evidence_against", "unknowns"]);

export type QualitativeFields = {
  thesis: string;
  strongest_bear_case: string;
  positioning_assessment: string;
  evidence_for: string[];
  evidence_against: string[];
  unknowns: string[];
  factual_invalidation: string;
  contextual_notes: string;
};

export type EchoFailure = "MALFORMED" | "MODEL_BOUND_VIOLATION";

export function immutableMismatch(expected: unknown, actual: unknown, path = "immutable"): string | null {
  if (typeof expected === "number" || typeof actual === "number") {
    if (typeof expected !== "number" || typeof actual !== "number" || !Number.isFinite(expected) || !Number.isFinite(actual) || expected !== actual) return path;
    return null;
  }
  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual) || expected.length !== actual.length) return path;
    for (let index = 0; index < expected.length; index += 1) {
      const mismatch = immutableMismatch(expected[index], actual[index], `${path}[${index}]`);
      if (mismatch) return mismatch;
    }
    return null;
  }
  if (expected && actual && typeof expected === "object" && typeof actual === "object") {
    const left = expected as Record<string, unknown>;
    const right = actual as Record<string, unknown>;
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    if (leftKeys.length !== rightKeys.length || leftKeys.some((key, index) => key !== rightKeys[index])) return path;
    for (const key of leftKeys) {
      const mismatch = immutableMismatch(left[key], right[key], `${path}.${key}`);
      if (mismatch) return mismatch;
    }
    return null;
  }
  if (expected !== actual) return path;
  return null;
}

export function readQualitative(value: unknown): QualitativeFields | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw).sort();
  const expected = [...QUALITATIVE_FIELDS].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) return null;
  const result = {} as QualitativeFields;
  for (const key of QUALITATIVE_FIELDS) {
    const item = raw[key];
    if (STRING_FIELDS.has(key)) {
      if (typeof item !== "string" || !item.trim()) return null;
      (result as Record<string, unknown>)[key] = item.trim();
    } else if (LIST_FIELDS.has(key)) {
      if (!Array.isArray(item) || item.some((entry) => typeof entry !== "string")) return null;
      (result as Record<string, unknown>)[key] = item;
    }
  }
  return result;
}

export function operatorEnvelope(input: {
  scopeId: string;
  network: string;
  marketId: string;
  dex: string;
  coin: string;
  snapshotId: string;
  snapshotDigest: string;
  policyId: string;
  policyDigest: string;
  configDigest: string;
  triggerClose: string;
  measuredSwing: number;
  structuralRoomR: number;
  theme: string;
  predicateIds: string[];
  proposal: PlannerProposal;
}): Record<string, unknown> {
  const proposal = input.proposal;
  return {
    scopeId: input.scopeId,
    network: input.network,
    marketId: input.marketId,
    dex: input.dex,
    coin: input.coin,
    symbol: proposal.symbol,
    side: proposal.side,
    setup: proposal.setup,
    snapshotId: input.snapshotId,
    snapshotDigest: input.snapshotDigest,
    policyId: input.policyId,
    policyDigest: input.policyDigest,
    configDigest: input.configDigest,
    triggerClose: input.triggerClose,
    reference: proposal.reference_level,
    measuredSwing: input.measuredSwing,
    structuralRoomR: input.structuralRoomR,
    supportZone: proposal.support_zone,
    entryRungs: proposal.entry_rungs,
    structuralStop: proposal.structural_stop,
    targets: proposal.targets,
    runnerFraction: proposal.runner_fraction,
    expiry: proposal.expiry,
    cancellationPredicates: input.predicateIds,
    cancellationConditions: proposal.cancellation_conditions,
    decision: proposal.decision,
    benchmark: proposal.benchmark,
    theme: input.theme,
    correlatedTheme: proposal.correlated_theme,
    consolidationBars: proposal.consolidation_bars,
    pullbackBars: proposal.pullback_bars,
    fresh4hSignal: proposal.fresh_4h_signal,
    nextReview: proposal.next_review,
    eventBlackout: proposal.event_blackout,
    provider: proposal.provider,
    timestamp: proposal.timestamp,
    modelIfKnown: proposal.model_if_known,
  };
}

export function applyQualitative(proposal: PlannerProposal, qualitative: QualitativeFields): PlannerProposal {
  return {
    ...proposal,
    thesis: qualitative.thesis,
    strongest_bear_case: qualitative.strongest_bear_case,
    positioning_assessment: qualitative.positioning_assessment,
    evidence_for: [...qualitative.evidence_for],
    evidence_against: [...qualitative.evidence_against],
    unknowns: [...qualitative.unknowns],
    factual_invalidation: qualitative.factual_invalidation,
  };
}

export function verifyModelOutput(envelope: unknown, output: unknown): { ok: true; qualitative: QualitativeFields } | { ok: false; code: EchoFailure } {
  if (!output || typeof output !== "object" || Array.isArray(output)) return { ok: false, code: "MALFORMED" };
  const raw = output as Record<string, unknown>;
  const keys = Object.keys(raw).sort();
  if (keys.length !== 2 || keys[0] !== "immutable_confirmation" || keys[1] !== "qualitative") return { ok: false, code: "MALFORMED" };
  const qualitative = readQualitative(raw.qualitative);
  if (!qualitative) return { ok: false, code: "MALFORMED" };
  if (immutableMismatch(envelope, raw.immutable_confirmation)) return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  return { ok: true, qualitative };
}
