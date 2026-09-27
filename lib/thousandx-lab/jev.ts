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
};

export function jevMarketState(input: JevMarketState): JevMarketState {
  return {
    network: input.network,
    marketId: input.marketId,
    dex: input.dex,
    coin: input.coin,
    mark: input.mark,
    asOf: input.asOf,
    atr4h: input.atr4h,
  };
}

export function jevRequestBody(state: JevMarketState): { state: JevMarketState; model: string; questions: Record<string, unknown> } {
  return {
    state,
    model: JEV_MODEL,
    questions: {
      finite_mark: {
        type: "noul",
        instructions: "Does this market state include a finite mark price? The answer is archived and is not a trading instruction.",
      },
    },
  };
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
    return { status: "COLLECTED", requestHash, providerVersion, responseJson: text.slice(0, 4000), error: null };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const timedOut = name === "AbortError" || name === "TimeoutError";
    return { status: timedOut ? "TIMEOUT" : "FAILED", requestHash, providerVersion: null, responseJson: null, error: timedOut ? "collection timed out" : error instanceof Error ? error.message : "collection failed" };
  } finally {
    clearTimeout(timer);
  }
}
