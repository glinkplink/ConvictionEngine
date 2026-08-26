import { evaluateMarketSessionObservationStatus } from "../engine/evidence.ts";

export type UnderlyingQuote = {
  symbol: string;
  price: number | null;
  observedAt: string | null;
  source: string;
  status: "CURRENT" | "AGING" | "STALE" | "UNAVAILABLE";
};

export const UNDERLYING_QUOTE_CACHE_TTL_MS = 2 * 60 * 1000;
const INTRADAY_AGING_MS = 15 * 60 * 1000;

const cache = new Map<string, { quote: UnderlyingQuote; cachedAt: number }>();

type QuoteFetcher = (symbol: string) => Promise<UnderlyingQuote>;
let quoteFetcher: QuoteFetcher | null = null;

function easternParts(iso: string): { ymd: string; minutes: number; weekday: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    ymd: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
    weekday: get("weekday"),
  };
}

function isUsEquityRegularHours(iso: string): boolean {
  const { minutes, weekday } = easternParts(iso);
  if (weekday === "Sat" || weekday === "Sun") return false;
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}

/** Session-valid Friday close stays CURRENT over the weekend; AGING is in-session only. */
export function mapUnderlyingQuoteStatus(observedAt: string, checkedAt: string): UnderlyingQuote["status"] {
  const sessionStatus = evaluateMarketSessionObservationStatus(observedAt, checkedAt);
  if (sessionStatus === "STALE") return "STALE";
  if (sessionStatus === "UNKNOWN") return "UNAVAILABLE";
  const observed = easternParts(observedAt);
  const checked = easternParts(checkedAt);
  const ageMs = new Date(checkedAt).getTime() - new Date(observedAt).getTime();
  if (observed.ymd === checked.ymd && isUsEquityRegularHours(checkedAt) && ageMs > INTRADAY_AGING_MS) {
    return "AGING";
  }
  return "CURRENT";
}

export async function fetchYahooIntradayQuote(symbol: string): Promise<UnderlyingQuote> {
  const encoded = encodeURIComponent(symbol);
  const sourceUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?interval=1m&range=1d`;
  const response = await fetch(sourceUrl, { headers: { "user-agent": "ConvictionEngine/1.0" } });
  if (!response.ok) throw new Error(`${symbol} intraday quote unavailable`);
  const json = await response.json() as {
    chart?: { result?: Array<{
      timestamp?: number[];
      meta?: { regularMarketPrice?: number; regularMarketTime?: number };
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }> };
  };
  const result = json.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  const checkedAt = new Date().toISOString();

  let price: number | null = null;
  let observedAt: string | null = null;

  for (let index = timestamps.length - 1; index >= 0; index -= 1) {
    const close = closes[index];
    const ts = timestamps[index];
    if (typeof close !== "number" || !Number.isFinite(close) || typeof ts !== "number") continue;
    price = close;
    observedAt = new Date(ts * 1000).toISOString();
    break;
  }

  if (
    price === null
    && typeof result?.meta?.regularMarketPrice === "number"
    && Number.isFinite(result.meta.regularMarketPrice)
    && typeof result.meta.regularMarketTime === "number"
    && Number.isFinite(result.meta.regularMarketTime)
  ) {
    price = result.meta.regularMarketPrice;
    observedAt = new Date(result.meta.regularMarketTime * 1000).toISOString();
  }

  if (price === null || observedAt === null) {
    return {
      symbol,
      price: null,
      observedAt: null,
      source: sourceUrl,
      status: "UNAVAILABLE",
    };
  }

  return {
    symbol,
    price,
    observedAt,
    source: sourceUrl,
    status: mapUnderlyingQuoteStatus(observedAt, checkedAt),
  };
}

export async function getUnderlyingQuote(symbol: string): Promise<UnderlyingQuote> {
  const key = symbol.trim().toUpperCase();
  if (!key) {
    return { symbol: key, price: null, observedAt: null, source: "", status: "UNAVAILABLE" };
  }
  const cached = cache.get(key);
  if (cached && Date.now() - cached.cachedAt < UNDERLYING_QUOTE_CACHE_TTL_MS) return cached.quote;

  try {
    const fetchQuote = quoteFetcher ?? fetchYahooIntradayQuote;
    const quote = await fetchQuote(key);
    cache.set(key, { quote, cachedAt: Date.now() });
    return quote;
  } catch {
    return { symbol: key, price: null, observedAt: null, source: "yahoo-chart-intraday", status: "UNAVAILABLE" };
  }
}

export async function getUnderlyingQuotes(symbols: string[]): Promise<Record<string, UnderlyingQuote>> {
  const unique = [...new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))];
  const entries = await Promise.allSettled(unique.map(async (symbol) => [symbol, await getUnderlyingQuote(symbol)] as const));
  const out: Record<string, UnderlyingQuote> = {};
  for (const entry of entries) {
    if (entry.status === "fulfilled") {
      const [symbol, quote] = entry.value;
      out[symbol] = quote;
    }
  }
  return out;
}

export function clearUnderlyingQuoteCacheForTests() {
  cache.clear();
}

export function setUnderlyingQuoteFetcherForTests(fetcher: QuoteFetcher | null) {
  quoteFetcher = fetcher;
}
