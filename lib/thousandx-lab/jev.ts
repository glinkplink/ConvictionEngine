import type { LabAssessment, SetupReport } from "@/engine/thousandx-lab/assessment";
import { canonicalJson, sha256Canonical, sha256Text } from "@/lib/thousandx-lab/hash";

/** Official TypeSafe System One evaluation endpoint. https://docs.typesafe.ai/api */
export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
/** Docs request the flagship alias. The response `model` field is the resolved version. */
export const JEV_MODEL = "jev-latest";
export const JEV_RUBRIC_VERSION = "1000x-lab-jev-rubric-2";
/**
 * The API says choice probabilities are floats that sum to 1 and does not publish a separate epsilon.
 * This is the Lab's acceptance bound for that sum. It is not a trading threshold.
 */
export const JEV_SUM_TOLERANCE = 1e-6;
export const JEV_NOT_CONFIGURED = "NOT CONFIGURED";
export const JEV_SAMPLING_RULE = "An episode is the latest completed 4H bar for one market, identified by that bar's open time. Collection happens only when Analyze asks for it. Later snapshots before the next completed 4H bar share that episode. A changed mark or other material fact is a separate observation inside the episode, not an independent episode. Fetch time, snapshot id, and account data are excluded from the market-evidence hash.";
export const JEV_FUTURE_EVALUATION = "Future evaluation needs predefined horizons and outcomes for untraded candidates as well as traded ones, and a comparison against the stored deterministic state. Unresolved outcomes stay unknown. These classifications are not probabilities of a profitable trade and are not a trading score.";

const DEFERRED_MARKET_CONTEXT = "Deferred. Daily regime, Bitcoin regime, and relative returns are already computed in code, and no separate quality rubric is defined.";

export type JevAvailability = "ASKED" | "SKIPPED" | "DEFERRED" | "NOT_APPLICABLE";

export type JevQuestionAvailability = {
  id: string;
  availability: JevAvailability;
  reason: string | null;
};

export type JevChoiceAnswer = {
  id: string;
  type: "choice";
  choice: string;
  probabilities: Record<string, number>;
  confidence: number;
};

type ChoiceQuestion = {
  type: "choice";
  instructions: string;
  criteria: Record<string, string>;
};

export type JevProjection = {
  network: string | null;
  marketId: string | null;
  dex: string | null;
  coin: string | null;
  mark: number | null;
  atr4h: number | null;
  dailyRegime: string;
  btcRegime: string;
  relReturn7d: number | null;
  relReturn20d: number | null;
  volumeRatio4h: number | null;
  volumeVersus13: "at_or_above" | "below" | "unknown";
  funding: number | null;
  openInterest: number | null;
  oiStall: "stalled" | "not_stalled" | "unknown";
  side: "LONG" | "SHORT" | null;
  regimeSign: string;
  btcRegimeSign: string;
  relReturn7dSign: "positive" | "negative" | "flat" | "unknown";
  relReturn20dSign: "positive" | "negative" | "flat" | "unknown";
  fundingSign: "positive" | "negative" | "flat" | "unknown";
  extension: "within_1_5_atr" | "beyond_1_5_atr" | "unknown";
  closeBucket: "beyond_buffer" | "short_of_buffer" | "unknown";
  candidate: null | {
    setup: "A" | "B";
    reference: number;
    zoneLow: number;
    zoneHigh: number;
    measuredOffset: number | null;
    offsetMeaning: "zone extreme plus or minus 0.25 ATR; not an order";
  };
};

function factNumber(assessment: LabAssessment, id: string): number | null {
  const fact = assessment.facts.find((item) => item.id === id);
  return fact && fact.availability === "available" && typeof fact.value === "number" ? fact.value : null;
}

function signOf(value: number | null): "positive" | "negative" | "flat" | "unknown" {
  if (value === null) return "unknown";
  if (value > 0) return "positive";
  if (value < 0) return "negative";
  return "flat";
}

function regimeSign(value: string): string {
  if (value === "bull" || value === "bear" || value === "mixed") return value;
  return "unknown";
}

function liveCandidate(assessment: LabAssessment): SetupReport | null {
  if (assessment.ambiguity || assessment.closestTie || !assessment.closestSetup) return null;
  const chosen = assessment.closestSetup === "A" ? assessment.setupA : assessment.setupB;
  if ((chosen.status !== "actionable" && chosen.status !== "developing") || chosen.reference === null || !chosen.zone) return null;
  return chosen;
}

export function projectJevEvidence(assessment: LabAssessment): { state: JevProjection; questions: Record<string, ChoiceQuestion>; availability: JevQuestionAvailability[] } {
  const candidate = liveCandidate(assessment);
  const side = assessment.side;
  const reference = candidate?.reference ?? null;
  const atr = factNumber(assessment, "atr4h") ?? assessment.atr4h;
  const mark = factNumber(assessment, "mark");
  const close = assessment.latestClose;
  let extension: JevProjection["extension"] = "unknown";
  if (mark !== null && reference !== null && atr !== null && atr > 0 && side) {
    const beyond = side === "LONG" ? mark > reference + 1.5 * atr : mark < reference - 1.5 * atr;
    extension = beyond ? "beyond_1_5_atr" : "within_1_5_atr";
  }
  let closeBucket: JevProjection["closeBucket"] = "unknown";
  if (close !== null && reference !== null && atr !== null && atr > 0 && side) {
    const beyond = side === "LONG" ? close >= reference + 0.1 * atr : close <= reference - 0.1 * atr;
    closeBucket = beyond ? "beyond_buffer" : "short_of_buffer";
  }
  const volume = assessment.volumeRatio4h;
  const state: JevProjection = {
    network: assessment.identity.network,
    marketId: assessment.identity.marketId,
    dex: assessment.identity.dex,
    coin: assessment.identity.coin,
    mark,
    atr4h: atr,
    dailyRegime: assessment.regime,
    btcRegime: assessment.btcRegime,
    relReturn7d: assessment.relReturn7d,
    relReturn20d: assessment.relReturn20d,
    volumeRatio4h: volume,
    volumeVersus13: volume === null ? "unknown" : volume >= 1.3 ? "at_or_above" : "below",
    funding: assessment.funding,
    openInterest: assessment.openInterest,
    oiStall: assessment.facts.find((item) => item.id === "oiStall")?.availability === "available"
      ? assessment.facts.find((item) => item.id === "oiStall")?.value === "stalled" ? "stalled" : "not_stalled"
      : "unknown",
    side,
    regimeSign: regimeSign(assessment.regime),
    btcRegimeSign: regimeSign(assessment.btcRegime),
    relReturn7dSign: signOf(assessment.relReturn7d),
    relReturn20dSign: signOf(assessment.relReturn20d),
    fundingSign: signOf(assessment.funding),
    extension,
    closeBucket,
    candidate: candidate?.zone && candidate.reference !== null ? {
      setup: candidate.setup,
      reference: candidate.reference,
      zoneLow: candidate.zone.low,
      zoneHigh: candidate.zone.high,
      measuredOffset: candidate.stop,
      offsetMeaning: "zone extreme plus or minus 0.25 ATR; not an order",
    } : null,
  };
  const questions: Record<string, ChoiceQuestion> = {};
  const availability: JevQuestionAvailability[] = [{ id: "market_context_quality", availability: "DEFERRED", reason: DEFERRED_MARKET_CONTEXT }];
  const positioningReady = state.openInterest !== null && state.funding !== null && state.oiStall !== "unknown" && state.fundingSign !== "unknown";
  const fundingOpposed = (state.side === "LONG" && state.fundingSign === "negative") || (state.side === "SHORT" && state.fundingSign === "positive");
  if (!positioningReady) {
    availability.push({ id: "positioning_quality", availability: "SKIPPED", reason: "Open interest or funding is missing. That absence is not a neutral positioning reading." });
  } else if (!state.side) {
    availability.push({ id: "positioning_quality", availability: "NOT_APPLICABLE", reason: "No directional side is available, so positioning is not rated against a trade direction." });
  } else if (state.oiStall === "not_stalled" && fundingOpposed) {
    availability.push({ id: "positioning_quality", availability: "DEFERRED", reason: "No rubric covers non-stalled open interest when funding is opposed to the side. That cell is not scored." });
  } else {
    questions.positioning_quality = {
      type: "choice",
      instructions: "Use only the supplied oiStall and fundingSign for the supplied side. Agreement means LONG with positive funding, or SHORT with negative funding. Flat funding is not agreement and not opposition. Do not infer a trade. This is an experimental classification of the supplied evidence, not a probability of a profitable trade.",
      criteria: {
        SUPPORTIVE: "oiStall is not_stalled and funding agrees with the supplied side.",
        NEUTRAL: "oiStall is not_stalled and fundingSign is flat.",
        CROWDED: "oiStall is stalled and funding is flat or agrees with the supplied side.",
        DANGEROUS: "oiStall is stalled and funding is opposed to the supplied side.",
      },
    };
    availability.push({ id: "positioning_quality", availability: "ASKED", reason: null });
  }
  const directional = [state.regimeSign, state.btcRegimeSign, state.relReturn7dSign, state.relReturn20dSign].filter((item) => item !== "unknown");
  if (directional.length < 2) {
    availability.push({ id: "evidence_conflict", availability: "SKIPPED", reason: "Fewer than two regime or relative-return facts are known, so conflict is not rated." });
  } else {
    questions.evidence_conflict = {
      type: "choice",
      instructions: "Compare only the known supplied signs. Map bull and positive to up, bear and negative to down, mixed to mixed, and flat to flat. Ignore unknown. Do not recalculate the signs. This is not a trade decision.",
      criteria: {
        YES: "The known mapped tokens contain more than one distinct token.",
        NO: "The known mapped tokens are all the same token.",
      },
    };
    availability.push({ id: "evidence_conflict", availability: "ASKED", reason: null });
  }
  const setupA = state.candidate?.setup === "A";
  if (!state.candidate) {
    const reason = "No single A or B candidate is present, so continuation and false-break risk are not rated.";
    availability.push({ id: "continuation_quality", availability: "NOT_APPLICABLE", reason });
    availability.push({ id: "false_break_risk", availability: "NOT_APPLICABLE", reason });
  } else if (!setupA) {
    const reason = "The 0.1 ATR close buffer, the 1.5 ATR extension, and the 1.3 volume multiple are Setup A facts. No separate Setup B rubric is defined.";
    availability.push({ id: "continuation_quality", availability: "DEFERRED", reason });
    availability.push({ id: "false_break_risk", availability: "DEFERRED", reason });
  } else if (!state.side || state.closeBucket === "unknown") {
    availability.push({ id: "continuation_quality", availability: "SKIPPED", reason: "The Setup A close bucket is unknown, so continuation is not rated." });
    availability.push({ id: "false_break_risk", availability: "SKIPPED", reason: "The Setup A close bucket is unknown, so false-break risk is not rated." });
  } else {
    questions.continuation_quality = {
      type: "choice",
      instructions: "Use only the supplied closeBucket and the two relative-return signs for the supplied side. Agreement means both signs are positive for LONG, or both are negative for SHORT. An unknown sign is not agreement. Do not calculate a threshold. EXCEPTIONAL is not a label. This is not a probability of a profitable trade.",
      criteria: {
        POOR: "closeBucket is short_of_buffer.",
        ACCEPTABLE: "closeBucket is beyond_buffer and the two relative-return signs are not both in agreement with the supplied side.",
        STRONG: "closeBucket is beyond_buffer and both relative-return signs agree with the supplied side.",
      },
    };
    availability.push({ id: "continuation_quality", availability: "ASKED", reason: null });
    if (state.extension === "unknown" || state.oiStall === "unknown") {
      availability.push({ id: "false_break_risk", availability: "SKIPPED", reason: "Extension or open-interest stall is unknown, so false-break risk is not rated." });
    } else {
      questions.false_break_risk = {
        type: "choice",
        instructions: "Use only the supplied extension, oiStall, and volumeVersus13 buckets. These buckets are already computed. Do not calculate distances. Stalled open interest is EXTREME even when extension is beyond 1.5 ATR. This is an experimental classification of the supplied evidence, not a probability that a trade fails.",
        criteria: {
          LOW: "extension is within_1_5_atr, oiStall is not_stalled, and volumeVersus13 is at_or_above.",
          MODERATE: "extension is within_1_5_atr, oiStall is not_stalled, and volumeVersus13 is below or unknown.",
          HIGH: "extension is beyond_1_5_atr and oiStall is not_stalled.",
          EXTREME: "oiStall is stalled.",
        },
      };
      availability.push({ id: "false_break_risk", availability: "ASKED", reason: null });
    }
  }
  availability.push({ id: "setup_integrity", availability: "DEFERRED", reason: "Zone order and reference placement are exact comparisons already computed in code. No separate non-numeric integrity rubric is defined." });
  return { state, questions, availability };
}

export function jevRequestBody(state: JevProjection, questions: Record<string, ChoiceQuestion>): { state: JevProjection; model: string; questions: Record<string, ChoiceQuestion> } {
  return { state, model: JEV_MODEL, questions };
}

export function marketEvidenceHash(assessment: LabAssessment, candles: Array<{ timeMs: number; open: number; high: number; low: number; close: number; volume: number }>): string {
  return sha256Canonical({
    network: assessment.identity.network,
    marketId: assessment.identity.marketId,
    dex: assessment.identity.dex,
    coin: assessment.identity.coin,
    episodeBarOpen: assessment.identity.completed4hOpen,
    mark: factNumber(assessment, "mark"),
    atr4h: assessment.atr4h,
    regime: assessment.regime,
    btcRegime: assessment.btcRegime,
    relReturn7d: assessment.relReturn7d,
    relReturn20d: assessment.relReturn20d,
    volumeRatio4h: assessment.volumeRatio4h,
    funding: assessment.funding,
    openInterest: assessment.openInterest,
    oiStall: assessment.facts.find((item) => item.id === "oiStall")?.value ?? null,
    side: assessment.side,
    candidateSetup: liveCandidate(assessment)?.setup ?? null,
    candidateReference: liveCandidate(assessment)?.reference ?? null,
    candidateZone: liveCandidate(assessment)?.zone ?? null,
    candles: candles.map((candle) => ({ timeMs: candle.timeMs, open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: candle.volume })),
  });
}

function sumAcceptable(values: number[]): boolean {
  const sum = values.reduce((total, value) => total + value, 0);
  return Math.abs(sum - 1) <= JEV_SUM_TOLERANCE;
}

export function parseChoiceAnswer(question: ChoiceQuestion, value: unknown): JevChoiceAnswer | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const answer = value as { type?: unknown; choice?: unknown; probabilities?: unknown; confidence?: unknown };
  if (answer.type !== "choice" || typeof answer.choice !== "string") return null;
  const labels = Object.keys(question.criteria);
  if (!labels.includes(answer.choice)) return null;
  const probabilities = answer.probabilities;
  if (!probabilities || typeof probabilities !== "object" || Array.isArray(probabilities)) return null;
  const keys = Object.keys(probabilities);
  if (keys.length !== labels.length || labels.some((label) => !keys.includes(label))) return null;
  const parsed: Record<string, number> = {};
  for (const label of labels) {
    const probability = (probabilities as Record<string, unknown>)[label];
    if (typeof probability !== "number" || !Number.isFinite(probability) || probability < 0 || probability > 1) return null;
    parsed[label] = probability;
  }
  if (!sumAcceptable(Object.values(parsed))) return null;
  const peak = Math.max(...Object.values(parsed));
  const winners = labels.filter((label) => parsed[label] === peak);
  if (!winners.includes(answer.choice)) return null;
  if (typeof answer.confidence !== "number" || !Number.isFinite(answer.confidence) || answer.confidence < 0 || answer.confidence > 1) return null;
  return { id: "", type: "choice", choice: answer.choice, probabilities: parsed, confidence: answer.confidence };
}

export function parseJevResponse(payload: unknown, questions: Record<string, ChoiceQuestion>): { model: string; answers: JevChoiceAnswer[]; rejected: string[] } | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const body = payload as { model?: unknown; answers?: unknown };
  if (typeof body.model !== "string" || !body.model.trim()) return null;
  if (!body.answers || typeof body.answers !== "object" || Array.isArray(body.answers)) return null;
  const answers: JevChoiceAnswer[] = [];
  const rejected: string[] = [];
  for (const [id, question] of Object.entries(questions)) {
    const parsed = parseChoiceAnswer(question, (body.answers as Record<string, unknown>)[id]);
    if (!parsed) rejected.push(id);
    else answers.push({ ...parsed, id });
  }
  return { model: body.model, answers, rejected };
}

export type JevCollectionResult = {
  status: "NOT CONFIGURED" | "COMPLETE" | "PARTIAL" | "FAILED" | "TIMEOUT" | "INSUFFICIENT";
  requestHash: string;
  requestedModel: string;
  resolvedModel: string | null;
  answers: JevChoiceAnswer[];
  availability: JevQuestionAvailability[];
  responseJson: string | null;
  error: string | null;
};

function sanitizeError(value: string): string {
  return value.replace(/Bearer\s+\S+/gi, "Bearer [redacted]").slice(0, 300);
}

export async function collectJev(input: {
  apiKey: string | null;
  state: JevProjection;
  questions: Record<string, ChoiceQuestion>;
  availability: JevQuestionAvailability[];
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}): Promise<JevCollectionResult> {
  const body = jevRequestBody(input.state, input.questions);
  const requestHash = sha256Text(canonicalJson(body));
  const base = { requestHash, requestedModel: JEV_MODEL, resolvedModel: null, answers: [] as JevChoiceAnswer[], availability: input.availability, responseJson: null };
  if (!input.apiKey) return { ...base, status: "NOT CONFIGURED", error: "TYPESAFE_API_KEY is not configured" };
  if (!Object.keys(input.questions).length) return { ...base, status: "INSUFFICIENT", error: "no supported classification question" };
  const fetchImpl = input.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  try {
    const response = await fetchImpl(JEV_ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: { authorization: `Bearer ${input.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) return { ...base, status: "FAILED", responseJson: text.slice(0, 4000), error: sanitizeError(`HTTP ${response.status}`) };
    let payload: unknown;
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      return { ...base, status: "FAILED", responseJson: text.slice(0, 4000), error: "response was not JSON" };
    }
    const parsed = parseJevResponse(payload, input.questions);
    if (!parsed) return { ...base, status: "FAILED", responseJson: text.slice(0, 4000), error: "response omitted the model or answers" };
    const availability = input.availability.map((item) => parsed.rejected.includes(item.id) ? { ...item, availability: "SKIPPED" as const, reason: "the provider answer was malformed and was not repaired" } : item);
    if (!parsed.answers.length) return { ...base, status: "FAILED", resolvedModel: parsed.model, availability, responseJson: text.slice(0, 4000), error: "response answers were malformed" };
    const missingEvidence = availability.filter((item) => item.availability === "SKIPPED");
    const reasons = [
      parsed.rejected.length ? `malformed answers: ${parsed.rejected.join(", ")}` : null,
      missingEvidence.length ? `missing evidence: ${missingEvidence.map((item) => `${item.id} (${item.reason ?? "not asked"})`).join("; ")}` : null,
    ].filter((item): item is string => item !== null);
    const status = reasons.length ? "PARTIAL" as const : "COMPLETE" as const;
    return { status, requestHash, requestedModel: JEV_MODEL, resolvedModel: parsed.model, answers: parsed.answers, availability, responseJson: text.slice(0, 4000), error: reasons.length ? reasons.join(". ") : null };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const timedOut = name === "AbortError" || name === "TimeoutError";
    return { ...base, status: timedOut ? "TIMEOUT" : "FAILED", error: sanitizeError(timedOut ? "collection timed out" : error instanceof Error ? error.message : "collection failed") };
  } finally {
    clearTimeout(timer);
  }
}

export function observationKey(input: {
  scopeId: string;
  marketEvidenceHash: string;
  answers: JevChoiceAnswer[];
  questionIds: string[];
  resolvedModel: string | null;
  policyId: string;
  schemaVersion: string;
}): string {
  return sha256Canonical({
    scopeId: input.scopeId,
    marketEvidenceHash: input.marketEvidenceHash,
    rubricVersion: JEV_RUBRIC_VERSION,
    requestedModel: JEV_MODEL,
    resolvedModel: input.resolvedModel,
    policyId: input.policyId,
    schemaVersion: input.schemaVersion,
    questionIds: [...input.questionIds].sort(),
    answers: input.answers.map((answer) => ({ id: answer.id, choice: answer.choice, probabilities: answer.probabilities, confidence: answer.confidence })),
  });
}
