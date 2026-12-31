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

export const NARRATIVE_FIELDS = [
  "market_structure",
  "why_incomplete",
  "closest_setup",
  "evidence_for_continuation",
  "evidence_against_continuation",
  "positioning",
  "next_deterministic_event",
  "unknowns",
] as const;

export type NarrativeFields = {
  market_structure: string;
  why_incomplete: string;
  closest_setup: "A" | "B" | "none";
  evidence_for_continuation: string[];
  evidence_against_continuation: string[];
  positioning: string;
  next_deterministic_event: string;
  unknowns: string[];
};

export type BoundClaim = { id: string; text: string };

const CONNECTIVES = new Set([
  "a", "an", "the", "and", "or", "but", "is", "are", "was", "be", "this", "that", "these", "those",
  "of", "to", "for", "with", "without", "on", "in", "at", "by", "from", "as", "it", "its", "not",
  "no", "yet", "still", "remains", "remain", "waiting", "because", "while", "when", "if", "than",
  "also", "only", "already", "supplied", "evidence", "market", "setup", "notes", "note", "does",
  "do", "can", "cannot", "may", "will", "has", "have", "been", "there", "about", "after", "before",
  "both", "so", "just", "however", "therefore", "current", "given", "incomplete", "complete",
  "read", "further", "here",
]);

function finiteText(value: unknown): string | null {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : null;
}

function signWord(value: number): string {
  if (value > 0) return "positive";
  if (value < 0) return "negative";
  return "flat";
}

function pushClaim(claims: BoundClaim[], id: string, text: string) {
  if (!claims.some((claim) => claim.id === id)) claims.push({ id, text });
}

/** Server-owned sentences. A model may cite these ids. It cannot author the sentence. */
export function claimCatalog(envelope: unknown): BoundClaim[] {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return [];
  const raw = envelope as Record<string, unknown>;
  const claims: BoundClaim[] = [];
  if (typeof raw.regime === "string") pushClaim(claims, "daily_regime", `Daily regime is ${raw.regime}.`);
  if (typeof raw.btcRegime === "string") pushClaim(claims, "btc_regime", `Bitcoin regime is ${raw.btcRegime}.`);
  if (typeof raw.funding === "number" && Number.isFinite(raw.funding)) pushClaim(claims, "funding", `Funding is ${signWord(raw.funding)} (${raw.funding}).`);
  else if (raw.funding === null) pushClaim(claims, "funding", "Funding is unknown.");
  if (typeof raw.openInterest === "number" && Number.isFinite(raw.openInterest)) pushClaim(claims, "open_interest", `Open interest is ${raw.openInterest}.`);
  else if (raw.openInterest === null) pushClaim(claims, "open_interest", "Open interest is unknown.");
  const atr = finiteText(raw.atr4h);
  if (atr) pushClaim(claims, "atr", `ATR is ${atr}.`);
  const volume = finiteText(raw.volumeRatio4h);
  if (volume) pushClaim(claims, "volume_ratio", `4H volume ratio is ${volume}.`);
  if (typeof raw.relReturn7d === "number" && typeof raw.relReturn20d === "number") {
    pushClaim(claims, "relative_returns", `7-day relative return is ${signWord(raw.relReturn7d)} (${raw.relReturn7d}). 20-day relative return is ${signWord(raw.relReturn20d)} (${raw.relReturn20d}).`);
  }
  if (typeof raw.analysisState === "string") pushClaim(claims, "analysis_state", `Analysis state is ${raw.analysisState}.`);
  if (raw.closestSetup === "A" || raw.closestSetup === "B" || raw.closestSetup === "none") pushClaim(claims, "closest_setup", `Closest setup is ${raw.closestSetup}.`);
  if (typeof raw.nextTrigger === "string") pushClaim(claims, "next_trigger", `Next trigger is ${raw.nextTrigger}.`);
  if (typeof raw.side === "string" && typeof raw.setup === "string") pushClaim(claims, "side_setup", `${raw.side} setup ${raw.setup}.`);
  else if (typeof raw.side === "string") pushClaim(claims, "side", `Side is ${raw.side}.`);
  const reference = finiteText(raw.reference);
  if (reference) pushClaim(claims, "reference", `Reference is ${reference}.`);
  const stop = finiteText(raw.stop) ?? finiteText(raw.structuralStop);
  if (stop) pushClaim(claims, "stop", `Stop is ${stop}.`);
  const zone = raw.supportZone && typeof raw.supportZone === "object" ? raw.supportZone as { low?: unknown; high?: unknown } : null;
  const zoneLow = finiteText(raw.zoneLow) ?? (zone ? finiteText(zone.low) : null);
  const zoneHigh = finiteText(raw.zoneHigh) ?? (zone ? finiteText(zone.high) : null);
  if (zoneLow && zoneHigh) pushClaim(claims, "zone", `Zone is ${zoneLow} to ${zoneHigh}.`);
  if (Array.isArray(raw.entryRungs) && raw.entryRungs[0] && typeof raw.entryRungs[0] === "object") {
    const price = finiteText((raw.entryRungs[0] as { price?: unknown }).price);
    if (price) pushClaim(claims, "entry", `Entry is ${price}.`);
  }
  const measuredSwing = finiteText(raw.measuredSwing);
  if (measuredSwing) pushClaim(claims, "measured_swing", `Measured opposing swing is ${measuredSwing}.`);
  const room = finiteText(raw.structuralRoomR);
  if (room) pushClaim(claims, "structural_room", `Structural room is ${room} R.`);
  return claims;
}

function explanationAllowed(text: string): boolean {
  if (/[^A-Za-z\s.,'?;:!-]/.test(text)) return false;
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return words.every((word) => CONNECTIVES.has(word));
}

function selectedClaims(catalog: BoundClaim[], ids: unknown): BoundClaim[] | null {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id.trim())) return null;
  const chosen: BoundClaim[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const claim = catalog.find((item) => item.id === id);
    if (!claim) return null;
    chosen.push(claim);
  }
  return chosen;
}

function readClaimNote(value: unknown): { claims: string[]; explanation: string } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.claims) || typeof raw.explanation !== "string") return null;
  const keys = Object.keys(raw);
  if (keys.some((key) => key !== "claims" && key !== "explanation" && key !== "closest_setup" && key !== "next_deterministic_event")) return null;
  return { claims: raw.claims.filter((id): id is string => typeof id === "string"), explanation: raw.explanation.trim() };
}

export function verifyNarrative(envelope: unknown, output: unknown): { ok: true; narrative: NarrativeFields } | { ok: false; code: EchoFailure } {
  if (!output || typeof output !== "object" || Array.isArray(output)) return { ok: false, code: "MALFORMED" };
  const raw = output as Record<string, unknown>;
  const keys = Object.keys(raw).sort();
  if (keys.length !== 2 || keys[0] !== "immutable_confirmation" || keys[1] !== "narrative") return { ok: false, code: "MALFORMED" };
  if (immutableMismatch(envelope, raw.immutable_confirmation)) return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  const note = readClaimNote(raw.narrative);
  if (!note) return { ok: false, code: "MALFORMED" };
  const body = raw.narrative as Record<string, unknown>;
  const bound = envelope as { closestSetup?: unknown; nextTrigger?: unknown; analysisState?: unknown };
  if (bound.analysisState !== "DEVELOPING" && bound.analysisState !== "NO_SETUP") return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  if (body.closest_setup !== bound.closestSetup) return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  if (body.next_deterministic_event !== bound.nextTrigger) return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  if (body.closest_setup !== "A" && body.closest_setup !== "B" && body.closest_setup !== "none") return { ok: false, code: "MALFORMED" };
  if (typeof body.next_deterministic_event !== "string" || !body.next_deterministic_event.trim()) return { ok: false, code: "MALFORMED" };
  const catalog = claimCatalog(envelope);
  const chosen = selectedClaims(catalog, note.claims);
  if (!chosen) return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  if (note.explanation && !explanationAllowed(note.explanation)) return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  if (!chosen.length && !note.explanation) return { ok: false, code: "MALFORMED" };
  const rendered = chosen.map((claim) => claim.text).join(" ");
  const positioning = chosen.filter((claim) => claim.id === "funding" || claim.id === "open_interest").map((claim) => claim.text).join(" ") || "Positioning is limited to the supplied claims.";
  return {
    ok: true,
    narrative: {
      market_structure: [rendered, note.explanation].filter(Boolean).join(" "),
      why_incomplete: note.explanation || rendered,
      closest_setup: body.closest_setup,
      evidence_for_continuation: chosen.map((claim) => claim.text),
      evidence_against_continuation: [],
      positioning,
      next_deterministic_event: body.next_deterministic_event.trim(),
      unknowns: chosen.filter((claim) => claim.text.includes("unknown")).map((claim) => claim.text),
    },
  };
}

export function verifyModelOutput(envelope: unknown, output: unknown): { ok: true; qualitative: QualitativeFields } | { ok: false; code: EchoFailure } {
  if (!output || typeof output !== "object" || Array.isArray(output)) return { ok: false, code: "MALFORMED" };
  const raw = output as Record<string, unknown>;
  const keys = Object.keys(raw).sort();
  if (keys.length !== 2 || keys[0] !== "immutable_confirmation" || keys[1] !== "qualitative") return { ok: false, code: "MALFORMED" };
  if (immutableMismatch(envelope, raw.immutable_confirmation)) return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  const note = readClaimNote(raw.qualitative);
  if (!note) return { ok: false, code: "MALFORMED" };
  const catalog = claimCatalog(envelope);
  const chosen = selectedClaims(catalog, note.claims);
  if (!chosen) return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  if (note.explanation && !explanationAllowed(note.explanation)) return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  if (!chosen.length && !note.explanation) return { ok: false, code: "MALFORMED" };
  const bound = envelope as { side?: unknown; setup?: unknown; reference?: unknown; supportZone?: { low?: unknown; high?: unknown }; structuralStop?: unknown };
  const side = bound.side === "SHORT" ? "Short" : "Long";
  const zone = bound.supportZone;
  const low = zone && typeof zone.low === "number" ? zone.low : null;
  const high = zone && typeof zone.high === "number" ? zone.high : null;
  const stop = typeof bound.structuralStop === "number" ? bound.structuralStop : null;
  const reference = typeof bound.reference === "number" ? bound.reference : null;
  if (bound.setup !== "A" && bound.setup !== "B") return { ok: false, code: "MODEL_BOUND_VIOLATION" };
  const setup = bound.setup;
  return {
    ok: true,
    qualitative: {
      thesis: reference !== null && low !== null && high !== null && stop !== null
        ? `${side} setup ${setup} uses reference ${reference}, zone ${low} to ${high}, and stop ${stop}.`
        : `${side} setup ${setup} uses the supplied measured terms.`,
      strongest_bear_case: low !== null && high !== null
        ? `${side} setup ${setup} fails if price accepts through the zone from ${low} to ${high}.`
        : `${side} setup ${setup} fails if price accepts through the supplied zone.`,
      positioning_assessment: chosen.find((claim) => claim.id === "funding" || claim.id === "open_interest")?.text ?? "Positioning follows the supplied ticket.",
      evidence_for: chosen.map((claim) => claim.text),
      evidence_against: [],
      unknowns: chosen.filter((claim) => claim.text.includes("unknown")).map((claim) => claim.text),
      factual_invalidation: stop !== null ? `${side} setup ${setup} is invalidated at stop ${stop}.` : `${side} setup ${setup} uses the supplied stop.`,
      contextual_notes: note.explanation || "No additional qualitative note was accepted.",
    },
  };
}
