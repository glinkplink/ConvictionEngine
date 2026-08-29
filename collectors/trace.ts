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

export const FINRA_FIXED_INCOME_LANDING_URL = "https://www.finra.org/finra-data/fixed-income";

// These deliberately broad bounds reject values that are economically impossible or
// unusable as percentages without excluding ordinary stressed-credit observations.
// Price is only required to be positive: TRACE prices are quoted per par and distressed
// bonds can trade close to zero. Conventional annualized yields cannot be below -100%; a
// 1,000% issuer yield still admits extreme near-default prints. Treasury yields above
// 100% and issuer spreads outside -100%..+1,000% are not credible matched-maturity inputs.
const TRACE_NUMERIC_BOUNDS = {
  yieldPct: { min: -100, max: 1_000 },
  treasuryYieldPct: { min: -100, max: 100 },
  spreadToTreasuryBp: { min: -10_000, max: 100_000 },
} as const;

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
  instrumentId?: string;
  ticker?: string;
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
  sourceUrls: string[];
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
  ticker?: unknown;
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

function optionalNumber(
  value: unknown,
  label: string,
  bounds?: { min: number; max: number },
): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`TRACE observation unavailable: invalid numeric ${label}`);
  }
  if (bounds && (value < bounds.min || value > bounds.max)) {
    throw new Error(`TRACE observation unavailable: out-of-range ${label}`);
  }
  return value;
}

function parseHttpUrl(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`TRACE observation unavailable: missing ${label}`);
  }
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error(`TRACE observation unavailable: invalid ${label}`);
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) {
    throw new Error(`TRACE observation unavailable: invalid ${label}`);
  }
  return parsed.href;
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
  const payloadTicker = parsed.ticker === undefined || parsed.ticker === null
    ? undefined
    : typeof parsed.ticker === "string" && parsed.ticker.trim()
      ? parsed.ticker.trim().toUpperCase()
      : (() => { throw new Error("TRACE observation unavailable: invalid ticker"); })();
  if (payloadTicker && ticker && payloadTicker !== ticker.toUpperCase()) {
    throw new Error("TRACE observation unavailable: ticker mismatch");
  }
  const sourceUrl = parseHttpUrl(parsed.sourceUrl, "source URL");
  const releasedAt = parsed.releasedAt === undefined || parsed.releasedAt === null
    ? undefined
    : parseInstant(parsed.releasedAt, "released_at");
  if (!Array.isArray(parsed.observations) || parsed.observations.length === 0) {
    throw new Error("TRACE observation unavailable: no observations");
  }

  const rows = parsed.observations.map((raw) => {
    const observation = raw as TraceObservationJson;
    const observedAt = parseInstant(observation.observedAt, "observed_at");
    const price = optionalNumber(observation.price, "price");
    if (price !== undefined && price <= 0) {
      throw new Error("TRACE observation unavailable: out-of-range price");
    }
    const yieldPct = optionalNumber(observation.yieldPct, "yield", TRACE_NUMERIC_BOUNDS.yieldPct);
    const treasuryYieldPct = optionalNumber(
      observation.treasuryYieldPct,
      "treasury yield",
      TRACE_NUMERIC_BOUNDS.treasuryYieldPct,
    );
    const spreadToTreasuryBp = optionalNumber(
      observation.spreadToTreasuryBp,
      "spread",
      TRACE_NUMERIC_BOUNDS.spreadToTreasuryBp,
    );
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

  const identities = new Set<string>();
  let previousObservedAt = Number.POSITIVE_INFINITY;
  for (const row of rows) {
    const identity = `${row.instrumentId}|${row.observedAt}`;
    if (identities.has(identity)) {
      throw new Error("TRACE observation unavailable: duplicate observation identity");
    }
    identities.add(identity);
    const observedAt = Date.parse(row.observedAt);
    if (observedAt > previousObservedAt) {
      throw new Error("TRACE observation unavailable: observations must be newest-to-oldest");
    }
    previousObservedAt = observedAt;
  }
  return rows;
}

export async function collectTraceBasket(options?: {
  map?: readonly Signal7MapRow[];
  checkedAt?: string;
  fetchIssuer?: (instrument: Signal7LiveInstrument) => Promise<TraceIssuerFetchResult>;
}): Promise<TraceBasketCollectResult> {
  const map = options?.map ?? SIGNAL_7_BASKET_MAP;
  const checkedAt = parseInstant(options?.checkedAt ?? new Date().toISOString(), "checked_at");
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
      if (rows.some((row) => row.instrumentId !== instrument.cusip)) {
        throw new Error("TRACE observation unavailable: instrument mismatch");
      }
      if (fetched.instrumentId !== undefined && fetched.instrumentId.trim().toUpperCase() !== instrument.cusip) {
        throw new Error("TRACE observation unavailable: provider instrument mismatch");
      }
      if (fetched.ticker !== undefined && fetched.ticker.trim().toUpperCase() !== instrument.ticker) {
        throw new Error("TRACE observation unavailable: provider ticker mismatch");
      }
      const payloadSourceUrl = rows[0]!.sourceUrl;
      const providerSourceUrl = fetched.sourceUrl.trim()
        ? parseHttpUrl(fetched.sourceUrl, "provider source URL")
        : payloadSourceUrl;
      if (providerSourceUrl !== payloadSourceUrl) {
        throw new Error("TRACE observation unavailable: conflicting source URL");
      }
      if (fetched.releasedAt) {
        const releasedAt = parseInstant(fetched.releasedAt, "released_at");
        for (const row of rows) {
          if (row.releasedAt && row.releasedAt !== releasedAt) {
            throw new Error("TRACE observation unavailable: conflicting release time");
          }
          validateTraceTimeline({ ...row, releasedAt });
        }
      }
      observations.push(...rows.map((row) => ({
        ...row,
        ...(fetched.releasedAt ? { releasedAt: parseInstant(fetched.releasedAt, "released_at") } : {}),
        ticker: instrument.ticker,
        sourceUrl: providerSourceUrl,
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
    sourceUrls: [...new Set(observations.map((row) => row.sourceUrl))],
  };
}
