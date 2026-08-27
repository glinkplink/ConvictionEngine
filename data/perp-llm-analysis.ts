export const LLM_PERP_ANALYSIS_VERDICTS = ["ADD", "HOLD", "REDUCE", "EXIT", "WAIT"] as const;
export const LLM_PERP_ANALYSIS_CONFIDENCE = ["low", "medium", "high"] as const;

export type LlmPerpVerdict = (typeof LLM_PERP_ANALYSIS_VERDICTS)[number];
export type LlmPerpConfidence = (typeof LLM_PERP_ANALYSIS_CONFIDENCE)[number];

export type LlmPerpAddZone = {
  low: number | null;
  high: number | null;
  rationale: string | null;
};

export type LlmPerpAnalysis = {
  verdict: LlmPerpVerdict;
  confidence: LlmPerpConfidence;
  setup: string;
  thesis: string;
  timeframeAlignment: {
    daily: string;
    fourHour: string;
    oneHour: string;
    fifteenMinute: string;
  };
  entryAssessment: string;
  stopAssessment: string;
  takeProfitAssessment: string;
  riskAssessment: string;
  strongestBearCase: string;
  invalidation: string;
  suggestedAction: string;
  addZone: LlmPerpAddZone;
  warnings: string[];
  dataLimitations: string[];
};

export type LlmDisagreement = {
  topic: string;
  ce: string;
  llm: string;
};

export type PerpLlmResult = {
  analysis: LlmPerpAnalysis;
  source: "fresh" | "cached";
  analyzedAt: string;
  model: string;
  reasoningEffort: string;
  modelLabel: string;
  fingerprint: string;
  disagreements: LlmDisagreement[];
  durationMs: number;
  usage?: Record<string, number>;
  exitCode: number | null;
};

export type PerpLlmErrorCode =
  | "CODEX_NOT_INSTALLED"
  | "CODEX_NOT_AUTHENTICATED"
  | "CODEX_UNAVAILABLE"
  | "CODEX_TIMEOUT"
  | "CODEX_USAGE_LIMIT"
  | "CODEX_RATE_LIMITED"
  | "CODEX_MALFORMED_OUTPUT"
  | "PACKET_UNAVAILABLE";

export class PerpLlmError extends Error {
  readonly code: PerpLlmErrorCode;
  readonly httpStatus: number;

  constructor(code: PerpLlmErrorCode, message: string, httpStatus = 502) {
    super(message);
    this.name = "PerpLlmError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export const PERP_LLM_ERROR_MESSAGES: Record<PerpLlmErrorCode, string> = {
  CODEX_NOT_INSTALLED: "Codex CLI is not installed on this machine, so LLM analysis cannot run.",
  CODEX_NOT_AUTHENTICATED: "Codex is not authenticated. Sign in with the local ChatGPT Codex CLI (not an API key).",
  CODEX_UNAVAILABLE: "Codex is unavailable right now.",
  CODEX_TIMEOUT: "Codex timed out before finishing the analysis.",
  CODEX_USAGE_LIMIT: "Codex usage is currently limited. Try again later.",
  CODEX_RATE_LIMITED: "Codex is rate limited. Try again later.",
  CODEX_MALFORMED_OUTPUT: "Codex returned a malformed analysis. The result was discarded.",
  PACKET_UNAVAILABLE: "The analysis packet could not be assembled.",
};

const TIMEFRAME_KEYS = ["daily", "fourHour", "oneHour", "fifteenMinute"] as const;

export const LLM_PERP_ANALYSIS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "verdict",
    "confidence",
    "setup",
    "thesis",
    "timeframeAlignment",
    "entryAssessment",
    "stopAssessment",
    "takeProfitAssessment",
    "riskAssessment",
    "strongestBearCase",
    "invalidation",
    "suggestedAction",
    "addZone",
    "warnings",
    "dataLimitations",
  ],
  properties: {
    verdict: { type: "string", enum: [...LLM_PERP_ANALYSIS_VERDICTS] },
    confidence: { type: "string", enum: [...LLM_PERP_ANALYSIS_CONFIDENCE] },
    setup: { type: "string" },
    thesis: { type: "string" },
    timeframeAlignment: {
      type: "object",
      additionalProperties: false,
      required: [...TIMEFRAME_KEYS],
      properties: {
        daily: { type: "string" },
        fourHour: { type: "string" },
        oneHour: { type: "string" },
        fifteenMinute: { type: "string" },
      },
    },
    entryAssessment: { type: "string" },
    stopAssessment: { type: "string" },
    takeProfitAssessment: { type: "string" },
    riskAssessment: { type: "string" },
    strongestBearCase: { type: "string" },
    invalidation: { type: "string" },
    suggestedAction: { type: "string" },
    addZone: {
      type: "object",
      additionalProperties: false,
      required: ["low", "high", "rationale"],
      properties: {
        low: { type: ["number", "null"] },
        high: { type: ["number", "null"] },
        rationale: { type: ["string", "null"] },
      },
    },
    warnings: { type: "array", items: { type: "string" } },
    dataLimitations: { type: "array", items: { type: "string" } },
  },
} as const;

function malformed(detail: string): never {
  throw new PerpLlmError("CODEX_MALFORMED_OUTPUT", `Codex returned malformed LLM analysis JSON: ${detail}`);
}

function requireString(value: unknown, path: string): string {
  if (typeof value !== "string") malformed(`${path} must be a string`);
  return value;
}

function requireNullableNumber(value: unknown, path: string): number | null {
  if (value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  malformed(`${path} must be a finite number or null`);
}

function requireStringArray(value: unknown, path: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) malformed(`${path} must be an array of strings`);
  return value;
}

export function validateLlmPerpAnalysis(value: unknown): LlmPerpAnalysis {
  if (!value || typeof value !== "object" || Array.isArray(value)) malformed("invalid root object");
  const record = value as Record<string, unknown>;
  const verdict = record.verdict;
  const confidence = record.confidence;
  if (typeof verdict !== "string" || !LLM_PERP_ANALYSIS_VERDICTS.includes(verdict as LlmPerpVerdict)) malformed("invalid verdict");
  if (typeof confidence !== "string" || !LLM_PERP_ANALYSIS_CONFIDENCE.includes(confidence as LlmPerpConfidence)) malformed("invalid confidence");
  const alignment = record.timeframeAlignment;
  if (!alignment || typeof alignment !== "object" || Array.isArray(alignment)) malformed("invalid timeframeAlignment");
  const alignmentRecord = alignment as Record<string, unknown>;
  const addZone = record.addZone;
  if (!addZone || typeof addZone !== "object" || Array.isArray(addZone)) malformed("invalid addZone");
  const addZoneRecord = addZone as Record<string, unknown>;
  return {
    verdict: verdict as LlmPerpVerdict,
    confidence: confidence as LlmPerpConfidence,
    setup: requireString(record.setup, "setup"),
    thesis: requireString(record.thesis, "thesis"),
    timeframeAlignment: {
      daily: requireString(alignmentRecord.daily, "timeframeAlignment.daily"),
      fourHour: requireString(alignmentRecord.fourHour, "timeframeAlignment.fourHour"),
      oneHour: requireString(alignmentRecord.oneHour, "timeframeAlignment.oneHour"),
      fifteenMinute: requireString(alignmentRecord.fifteenMinute, "timeframeAlignment.fifteenMinute"),
    },
    entryAssessment: requireString(record.entryAssessment, "entryAssessment"),
    stopAssessment: requireString(record.stopAssessment, "stopAssessment"),
    takeProfitAssessment: requireString(record.takeProfitAssessment, "takeProfitAssessment"),
    riskAssessment: requireString(record.riskAssessment, "riskAssessment"),
    strongestBearCase: requireString(record.strongestBearCase, "strongestBearCase"),
    invalidation: requireString(record.invalidation, "invalidation"),
    suggestedAction: requireString(record.suggestedAction, "suggestedAction"),
    addZone: {
      low: requireNullableNumber(addZoneRecord.low, "addZone.low"),
      high: requireNullableNumber(addZoneRecord.high, "addZone.high"),
      rationale: addZoneRecord.rationale === null ? null : requireString(addZoneRecord.rationale, "addZone.rationale"),
    },
    warnings: requireStringArray(record.warnings, "warnings"),
    dataLimitations: requireStringArray(record.dataLimitations, "dataLimitations"),
  };
}
