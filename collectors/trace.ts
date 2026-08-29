import type { Coverage } from "../data/canonical.ts";
import {
  SIGNAL_7_BASKET_FROZEN_AT,
  SIGNAL_7_BASKET_MAP,
  SIGNAL_7_BASKET_MAP_VERSION,
  liveSignal7Instruments,
  unresolvedSignal7Issuers,
  type Signal7LiveInstrument,
  type Signal7MapRow,
} from "./signal7-basket-map.ts";

export const FINRA_FIXED_INCOME_URL = "https://www.finra.org/finra-data/fixed-income";

export type TraceDatedInput = {
  ticker: string;
  instrumentId: string;
  price?: number;
  yieldPct?: number;
  treasuryYieldPct?: number;
  spreadToTreasuryBp?: number;
  observedAt: string;
  releasedAt?: string;
  checkedAt: string;
  sourceUrl: string;
};

export type TraceIssuerFetchResult = {
  body: string;
  sourceUrl: string;
  releasedAt?: string;
};

export type TraceBasketCollectResult = {
  mapVersion: string;
  frozenAt: string;
  coverage: Extract<Coverage, "PARTIAL" | "UNKNOWN">;
  conclusion: "WAITING_FOR_DATA";
  completeBasket: false;
  observations: TraceDatedInput[];
  missingLiveIssuers: string[];
  unresolvedIssuers: string[];
  checkedAt: string;
  sourceUrl: string;
};

type TraceObservationJson = {
  observedAt?: unknown;
  price?: unknown;
  yieldPct?: unknown;
  treasuryYieldPct?: unknown;
  spreadToTreasuryBp?: unknown;
};

type TraceIssuerDocumentJson = {
  instrumentId?: unknown;
  sourceUrl?: unknown;
  releasedAt?: unknown;
  observations?: unknown;
};

function parseInstant(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`TRACE observation unavailable: missing ${label}`);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`TRACE observation unavailable: invalid ${label}`);
  }
  return parsed.toISOString();
}

function optionalNumber(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`TRACE observation unavailable: invalid numeric ${label}`);
  }
  return value;
}

export function validateTraceTimeline(input: {
  observedAt: string;
  releasedAt?: string;
  checkedAt: string;
}): void {
  const observed = Date.parse(input.observedAt);
  const checked = Date.parse(input.checkedAt);
  if (!Number.isFinite(observed) || !Number.isFinite(checked)) {
    throw new Error("TRACE observation unavailable: impossible observation timeline");
  }
  if (observed > checked) {
    throw new Error("TRACE observation unavailable: impossible observation timeline");
  }
  if (!input.releasedAt) return;
  const released = Date.parse(input.releasedAt);
  if (!Number.isFinite(released) || observed > released || released > checked) {
    throw new Error("TRACE observation unavailable: impossible observation timeline");
  }
}

export function validateTraceResponse(contentType: string | null, body: string): void {
  const trimmed = body.trim();
  if (!trimmed) throw new Error("TRACE observation unavailable: empty response");
  if (trimmed.startsWith("<") || /text\/html/i.test(contentType ?? "")) {
    throw new Error("TRACE observation unavailable: HTML response");
  }
}

export function parseTraceIssuerDocument(
  text: string,
  checkedAt: string,
  ticker = "",
): TraceDatedInput[] {
  validateTraceResponse(null, text);
  let parsed: TraceIssuerDocumentJson;
  try {
    parsed = JSON.parse(text) as TraceIssuerDocumentJson;
  } catch {
    throw new Error("TRACE observation unavailable: unexpected format");
  }

  const instrumentId = typeof parsed.instrumentId === "string" ? parsed.instrumentId.trim() : "";
  if (!instrumentId) throw new Error("TRACE observation unavailable: missing instrument");
  const sourceUrl = typeof parsed.sourceUrl === "string" && parsed.sourceUrl.trim()
    ? parsed.sourceUrl.trim()
    : FINRA_FIXED_INCOME_URL;
  const releasedAt = parsed.releasedAt === undefined || parsed.releasedAt === null
    ? undefined
    : parseInstant(parsed.releasedAt, "released_at");
  if (!Array.isArray(parsed.observations) || parsed.observations.length === 0) {
    throw new Error("TRACE observation unavailable: no observations");
  }

  return parsed.observations.map((raw) => {
    const observation = raw as TraceObservationJson;
    const observedAt = parseInstant(observation.observedAt, "observed_at");
    const price = optionalNumber(observation.price, "price");
    const yieldPct = optionalNumber(observation.yieldPct, "yield");
    const treasuryYieldPct = optionalNumber(observation.treasuryYieldPct, "treasury yield");
    const spreadToTreasuryBp = optionalNumber(observation.spreadToTreasuryBp, "spread");
    if (price === undefined && yieldPct === undefined) {
      throw new Error("TRACE observation unavailable: missing price or yield");
    }
    validateTraceTimeline({ observedAt, releasedAt, checkedAt });
    return {
      ticker,
      instrumentId,
      ...(price !== undefined ? { price } : {}),
      ...(yieldPct !== undefined ? { yieldPct } : {}),
      ...(treasuryYieldPct !== undefined ? { treasuryYieldPct } : {}),
      ...(spreadToTreasuryBp !== undefined ? { spreadToTreasuryBp } : {}),
      observedAt,
      ...(releasedAt ? { releasedAt } : {}),
      checkedAt,
      sourceUrl,
    };
  });
}

export async function collectTraceBasket(options?: {
  map?: readonly Signal7MapRow[];
  checkedAt?: string;
  fetchIssuer?: (instrument: Signal7LiveInstrument) => Promise<TraceIssuerFetchResult>;
}): Promise<TraceBasketCollectResult> {
  const map = options?.map ?? SIGNAL_7_BASKET_MAP;
  const checkedAt = options?.checkedAt ?? new Date().toISOString();
  const live = liveSignal7Instruments(map);
  const unresolvedIssuers = unresolvedSignal7Issuers(map).map((row) => row.ticker);
  const observations: TraceDatedInput[] = [];
  const missingLiveIssuers: string[] = [];

  for (const instrument of live) {
    try {
      if (!options?.fetchIssuer) {
        throw new Error("TRACE observation unavailable: no dated-input provider configured");
      }
      const fetched = await options.fetchIssuer(instrument);
      const rows = parseTraceIssuerDocument(fetched.body, checkedAt, instrument.ticker);
      const matched = rows.filter((row) => row.instrumentId === instrument.cusip);
      if (!matched.length) {
        throw new Error("TRACE observation unavailable: instrument mismatch");
      }
      if (fetched.releasedAt) {
        const releasedAt = parseInstant(fetched.releasedAt, "released_at");
        for (const row of matched) {
          if (row.releasedAt && row.releasedAt !== releasedAt) {
            throw new Error("TRACE observation unavailable: conflicting release time");
          }
          validateTraceTimeline({ ...row, releasedAt });
        }
      }
      observations.push(...matched.map((row) => ({
        ...row,
        ...(fetched.releasedAt ? { releasedAt: parseInstant(fetched.releasedAt, "released_at") } : {}),
        ticker: instrument.ticker,
        sourceUrl: fetched.sourceUrl || row.sourceUrl,
      })));
    } catch {
      missingLiveIssuers.push(instrument.ticker);
    }
  }

  const coverage = observations.length === 0 ? "UNKNOWN" : "PARTIAL";
  return {
    mapVersion: SIGNAL_7_BASKET_MAP_VERSION,
    frozenAt: SIGNAL_7_BASKET_FROZEN_AT,
    coverage,
    conclusion: "WAITING_FOR_DATA",
    completeBasket: false,
    observations,
    missingLiveIssuers,
    unresolvedIssuers,
    checkedAt,
    sourceUrl: FINRA_FIXED_INCOME_URL,
  };
}
