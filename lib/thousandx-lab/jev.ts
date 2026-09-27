import { canonicalJson, sha256Text } from "@/lib/thousandx-lab/hash";

/** Official TypeSafe System One evaluation endpoint. https://docs.typesafe.ai/api */
export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
/** Docs request the flagship alias. The response `model` field is the resolved version. */
export const JEV_MODEL = "jev-latest";
export const JEV_NOT_CONFIGURED = "NOT CONFIGURED";

export type JevMarketState = {
  network: string;
  marketId: string;
  dex: string;
  coin: string;
  mark: number | null;
  asOf: string | null;
  atr4h: number | null;
  regime: string;
  btcRegime: string;
  funding: number | null;
  openInterest: number | null;
  relReturn7d: number | null;
  relReturn20d: number | null;
};

const JEV_QUESTIONS = {
  setup_integrity: ["STRONG", "ACCEPTABLE", "DEGRADED", "INVALID"],
  positioning_quality: ["SUPPORTIVE", "NEUTRAL", "CROWDED", "DANGEROUS"],
  false_break_risk: ["LOW", "MODERATE", "HIGH", "EXTREME"],
  evidence_conflict: ["YES", "NO"],
  continuation_quality: ["POOR", "ACCEPTABLE", "STRONG", "EXCEPTIONAL"],
} as const;

export function jevMarketState(input: JevMarketState): JevMarketState {
  return {
    network: input.network,
    marketId: input.marketId,
    dex: input.dex,
    coin: input.coin,
    mark: input.mark,
    asOf: input.asOf,
    atr4h: input.atr4h,
    regime: input.regime,
    btcRegime: input.btcRegime,
    funding: input.funding,
    openInterest: input.openInterest,
    relReturn7d: input.relReturn7d,
    relReturn20d: input.relReturn20d,
  };
}

export function jevRequestBody(state: JevMarketState): { state: JevMarketState; model: string; questions: Record<string, unknown> } {
  const questions: Record<string, unknown> = {};
  for (const [name, choices] of Object.entries(JEV_QUESTIONS)) {
    questions[name] = { type: "label", choices, instructions: "Classify this market structure. The answer is a journal record and is not a trading instruction." };
  }
  return { state, model: JEV_MODEL, questions };
}

export function jevAnswers(payload: unknown): { answers: Record<string, string>; confidence: number | null } | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const answers = (payload as { answers?: unknown }).answers;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return null;
  const parsed: Record<string, string> = {};
  for (const [name, choices] of Object.entries(JEV_QUESTIONS)) {
    const value = (answers as Record<string, unknown>)[name];
    const label = typeof value === "string" ? value : value && typeof value === "object" && !Array.isArray(value) && typeof (value as { label?: unknown }).label === "string" ? (value as { label: string }).label : null;
    if (!label || !(choices as readonly string[]).includes(label)) return null;
    parsed[name] = label;
  }
  const confidence = (payload as { confidence?: unknown }).confidence;
  return { answers: parsed, confidence: typeof confidence === "number" && Number.isFinite(confidence) ? confidence : null };
}

export type JevCollectionResult = {
  status: "NOT CONFIGURED" | "COLLECTED" | "FAILED" | "TIMEOUT";
  requestHash: string;
  providerVersion: string | null;
  responseJson: string | null;
  error: string | null;
};

export async function collectJev(input: {
  apiKey: string | null;
  state: JevMarketState;
  snapshotHash: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}): Promise<JevCollectionResult> {
  const body = jevRequestBody(jevMarketState(input.state));
  const requestHash = sha256Text(canonicalJson(body));
  if (!input.apiKey) return { status: JEV_NOT_CONFIGURED, requestHash, providerVersion: null, responseJson: null, error: null };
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
    if (!response.ok) return { status: "FAILED", requestHash, providerVersion: null, responseJson: text.slice(0, 4000), error: `HTTP ${response.status}` };
    let providerVersion: string | null = null;
    try {
      const parsed = JSON.parse(text) as { model?: unknown };
      providerVersion = typeof parsed.model === "string" ? parsed.model : null;
    } catch {
      return { status: "FAILED", requestHash, providerVersion: null, responseJson: text.slice(0, 4000), error: "response was not JSON" };
    }
    if (!providerVersion) return { status: "FAILED", requestHash, providerVersion: null, responseJson: text.slice(0, 4000), error: "response omitted the model version" };
    const classified = jevAnswers(JSON.parse(text) as unknown);
    if (!classified) return { status: "FAILED", requestHash, providerVersion, responseJson: text.slice(0, 4000), error: "response omitted the classification answers" };
    const record = { snapshot_hash: input.snapshotHash, providerVersion, answers: classified.answers, confidence: classified.confidence, createdAt: new Date().toISOString() };
    return { status: "COLLECTED", requestHash, providerVersion, responseJson: canonicalJson(record), error: null };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const timedOut = name === "AbortError" || name === "TimeoutError";
    return { status: timedOut ? "TIMEOUT" : "FAILED", requestHash, providerVersion: null, responseJson: null, error: timedOut ? "collection timed out" : error instanceof Error ? error.message : "collection failed" };
  } finally {
    clearTimeout(timer);
  }
}
