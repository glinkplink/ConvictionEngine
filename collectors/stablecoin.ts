import type { CollectorAttempt } from "../engine/evidence.ts";
import { expiresAt, observationInstant, rejectFutureObservations } from "../engine/evidence.ts";
import {
  evaluateIssuerReportFreshness,
  evaluateStablecoinGate,
  rejectFuturePegHours,
  type IssuerReportFreshness,
  type IssuerSupplySeries,
  type PegHour,
  type PegVenueSeries,
} from "../engine/stablecoin.ts";
import type { Signal, Snapshot } from "../data/canonical.ts";

const DEFILLAMA_USDT = "https://stablecoins.llama.fi/stablecoincharts/all?stablecoin=1";
const DEFILLAMA_USDC = "https://stablecoins.llama.fi/stablecoincharts/all?stablecoin=2";
const KRAKEN_USDT = "https://api.kraken.com/0/public/OHLC?pair=USDTUSD&interval=60";
const KRAKEN_USDC = "https://api.kraken.com/0/public/OHLC?pair=USDCUSD&interval=60";
const BITSTAMP_USDT = "https://www.bitstamp.net/api/v2/transactions/usdtusd/?time=day";
const BITSTAMP_USDC = "https://www.bitstamp.net/api/v2/transactions/usdcusd/?time=day";
const TETHER_TRANSPARENCY = "https://tether.to/page-data/en/transparency/page-data.json";
const CIRCLE_TRANSPARENCY = "https://www.circle.com/en/transparency";

const CIRCLE_WEEKLY_DAYS = 10;
const TETHER_QUARTERLY_DAYS = 100;

type DefiLlamaPoint = {
  date: string;
  totalCirculatingUSD?: { peggedUSD?: number };
};

function stamp(signal: Signal, observedAt: string, checkedAt: string, sourceUrl: string, evidencePath: Signal["evidence_path"]) {
  signal.effective_at = observedAt;
  signal.retrieved_at = checkedAt;
  signal.observed_at = observedAt;
  signal.checked_at = checkedAt;
  signal.expires_at = expiresAt(observedAt, signal.cadence);
  signal.source_url = sourceUrl;
  signal.evidence_path = evidencePath;
}

function record(attempts: CollectorAttempt[], collector: string, signalIds: number[], status: CollectorAttempt["status"], detail: string, checkedAt: string) {
  attempts.push({ collector, signal_ids: signalIds, status, checked_at: checkedAt, detail });
}

function parseMonthDate(value: string) {
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  const parts = value.replace(",", "").split(/\s+/);
  if (parts.length >= 3) {
    const attempt = new Date(`${parts[0]} ${parts[1]}, ${parts[2]}`);
    if (!Number.isNaN(attempt.getTime())) return attempt.toISOString();
  }
  return new Date(value).toISOString();
}

type BitstampTrade = { amount: string; date: string; price: string };

export function volumeWeightedHourlyPegHours(trades: BitstampTrade[]): PegHour[] {
  const buckets = new Map<string, { notional: number; volume: number }>();
  for (const trade of trades) {
    const amount = Number(trade.amount);
    const price = Number(trade.price);
    const timestamp = Number(trade.date);
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(price) || !Number.isFinite(timestamp)) continue;
    const hour = new Date(Math.floor(timestamp / 3_600) * 3_600_000).toISOString();
    const bucket = buckets.get(hour) ?? { notional: 0, volume: 0 };
    bucket.notional += price * amount;
    bucket.volume += amount;
    buckets.set(hour, bucket);
  }
  return [...buckets.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([timestamp, bucket]) => bucket.volume > 0 ? [{ timestamp, vwap: bucket.notional / bucket.volume }] : []);
}

export async function fetchDefiLlamaSupply(symbol: "USDT" | "USDC", sourceUrl: string): Promise<IssuerSupplySeries> {
  const response = await fetch(sourceUrl, { headers: { "user-agent": "ConvictionEngine/1.0" } });
  if (!response.ok) throw new Error(`${symbol} DefiLlama supply unavailable`);
  const json = await response.json() as DefiLlamaPoint[];
  if (!Array.isArray(json) || json.length < 2) throw new Error(`${symbol} DefiLlama supply incomplete`);
  const checkedAt = new Date().toISOString();
  const history = rejectFutureObservations(json.flatMap((row) => {
    const value = row.totalCirculatingUSD?.peggedUSD;
    if (!Number.isFinite(value)) return [];
    const date = new Date(Number(row.date) * 1000).toISOString().slice(0, 10);
    return [{ date, value: value! }];
  }), checkedAt);
  if (history.length < 2) throw new Error(`${symbol} DefiLlama supply incomplete`);
  const latest = history.at(-1)!;
  return {
    symbol,
    sourceUrl,
    observedAt: observationInstant(latest.date),
    history,
  };
}

async function fetchKrakenPeg(symbol: "USDT" | "USDC", pair: string, sourceUrl: string): Promise<PegVenueSeries> {
  const response = await fetch(sourceUrl, { headers: { "user-agent": "ConvictionEngine/1.0" } });
  if (!response.ok) throw new Error(`Kraken ${symbol} peg unavailable`);
  const json = await response.json() as { result?: Record<string, Array<[number, string, string, string, string, string, string, number]>> };
  const key = Object.keys(json.result ?? {}).find((entry) => entry.startsWith(symbol)) ?? Object.keys(json.result ?? {})[0];
  const rows = key ? json.result?.[key] : undefined;
  if (!rows?.length) throw new Error(`Kraken ${symbol} peg incomplete`);
  const checkedAt = new Date().toISOString();
  const hours: PegHour[] = rejectFuturePegHours(rows.map((row) => ({
    timestamp: new Date(row[0] * 1000).toISOString(),
    vwap: Number(row[5] ?? row[4]),
  })).filter((row) => Number.isFinite(row.vwap)), checkedAt);
  if (!hours.length) throw new Error(`Kraken ${symbol} peg incomplete`);
  return {
    venue: "Kraken",
    symbol,
    sourceUrl,
    observedAt: hours.at(-1)!.timestamp,
    hours,
  };
}

async function fetchBitstampPeg(symbol: "USDT" | "USDC", sourceUrl: string): Promise<PegVenueSeries> {
  const response = await fetch(sourceUrl, { headers: { "user-agent": "ConvictionEngine/1.0" } });
  if (!response.ok) throw new Error(`Bitstamp ${symbol} peg unavailable`);
  const json = await response.json() as BitstampTrade[];
  if (!Array.isArray(json) || !json.length) throw new Error(`Bitstamp ${symbol} peg incomplete`);
  const checkedAt = new Date().toISOString();
  const hours = rejectFuturePegHours(volumeWeightedHourlyPegHours(json), checkedAt);
  if (!hours.length) throw new Error(`Bitstamp ${symbol} peg incomplete`);
  return {
    venue: "Bitstamp",
    symbol,
    sourceUrl,
    observedAt: hours.at(-1)!.timestamp,
    hours,
  };
}

export async function fetchTetherReportFreshness(): Promise<IssuerReportFreshness> {
  const response = await fetch(TETHER_TRANSPARENCY, { headers: { "user-agent": "ConvictionEngine/1.0" } });
  if (!response.ok) throw new Error("Tether transparency unavailable");
  const checkedAt = new Date().toISOString();
  const json = await response.json() as { result?: { data?: { reports?: { nodes?: Array<{ reportDate: string; updatedAt: string; reportFile?: { file?: { url?: string } } }> } } } };
  const latest = json.result?.data?.reports?.nodes?.[0];
  if (!latest?.reportDate || !latest.updatedAt) throw new Error("Tether transparency incomplete");
  const publishedAt = parseMonthDate(latest.updatedAt.split(" - ")[0] ?? latest.updatedAt);
  const reportPeriodEnd = parseMonthDate(latest.reportDate);
  const sourceUrl = latest.reportFile?.file?.url
    ? latest.reportFile.file.url.startsWith("//") ? `https:${latest.reportFile.file.url}` : latest.reportFile.file.url
    : TETHER_TRANSPARENCY;
  return evaluateIssuerReportFreshness("USDT", reportPeriodEnd.slice(0, 10), publishedAt, sourceUrl, TETHER_QUARTERLY_DAYS, checkedAt);
}

export async function fetchCircleReportFreshness(): Promise<IssuerReportFreshness> {
  const response = await fetch(CIRCLE_TRANSPARENCY, { headers: { "user-agent": "ConvictionEngine/1.0" } });
  if (!response.ok) throw new Error("Circle transparency unavailable");
  const checkedAt = new Date().toISOString();
  const html = await response.text();
  const urls = [...html.matchAll(/https:\/\/[^"']+USDCAttestationReports\/(\d{4})\/[^"']+/g)];
  if (!urls.length) throw new Error("Circle transparency incomplete");
  const parsed = urls.map((match) => {
    const sourceUrl = match[0];
    const year = Number(match[1]);
    const tail = sourceUrl.split("/").pop() ?? "";
    const monthMatch = tail.match(/([A-Za-z]+)%20(\d{2})/) ?? tail.match(/([A-Za-z]+)-(\d{2})/);
    if (!monthMatch) return null;
    return {
      year,
      month: monthMatch[1],
      day: Number(monthMatch[2]),
      sourceUrl,
    };
  }).filter((row): row is { year: number; month: string; day: number; sourceUrl: string } => row !== null);
  if (!parsed.length) throw new Error("Circle transparency incomplete");
  const latest = parsed.sort((left, right) => Date.parse(`${right.month} ${right.day}, ${right.year}`) - Date.parse(`${left.month} ${left.day}, ${left.year}`))[0]!;
  const reportPeriodEnd = new Date(Date.parse(`${latest.month} ${latest.day}, ${latest.year}`)).toISOString();
  const publishedAt = new Date(Date.parse(`${latest.month} ${latest.day}, ${latest.year}`) + 7 * 86_400_000).toISOString();
  return evaluateIssuerReportFreshness("USDC", reportPeriodEnd.slice(0, 10), publishedAt, latest.sourceUrl, CIRCLE_WEEKLY_DAYS, checkedAt);
}

function fundingStressFromSnapshot(snapshot: Snapshot) {
  const funding = snapshot.signals.find((item) => item.signal_id === 3);
  if (!funding) return false;
  const status = funding.status.toUpperCase();
  return status.includes("YELLOW") || status.includes("RED");
}

export async function refreshStablecoinSignal(next: Snapshot): Promise<{ attempts: CollectorAttempt[]; updatedSignals: Set<number> }> {
  const attempts: CollectorAttempt[] = [];
  const updatedSignals = new Set<number>();
  const signal = next.signals.find((item) => item.signal_id === 13)!;

  const jobs = [
    ["DefiLlama USDT supply", () => fetchDefiLlamaSupply("USDT", DEFILLAMA_USDT)],
    ["DefiLlama USDC supply", () => fetchDefiLlamaSupply("USDC", DEFILLAMA_USDC)],
    ["Kraken USDT peg", () => fetchKrakenPeg("USDT", "USDTUSD", KRAKEN_USDT)],
    ["Kraken USDC peg", () => fetchKrakenPeg("USDC", "USDCUSD", KRAKEN_USDC)],
    ["Bitstamp USDT peg", () => fetchBitstampPeg("USDT", BITSTAMP_USDT)],
    ["Bitstamp USDC peg", () => fetchBitstampPeg("USDC", BITSTAMP_USDC)],
    ["Tether reserve report", () => fetchTetherReportFreshness()],
    ["Circle reserve report", () => fetchCircleReportFreshness()],
  ] as const;

  const results = await Promise.allSettled(jobs.map(async ([, run]) => {
    const value = await run();
    return { value, checkedAt: new Date().toISOString() };
  }));
  jobs.forEach(([label], index) => {
    const result = results[index];
    const checkedAt = result.status === "fulfilled" ? result.value.checkedAt : new Date().toISOString();
    record(
      attempts,
      label,
      [13],
      result.status === "fulfilled" ? "SUCCEEDED" : "FAILED",
      result.status === "fulfilled"
        ? `Checked ${label.toLowerCase()}.`
        : "Prior verified observation preserved; no timestamp changed.",
      checkedAt,
    );
  });

  const supply = results.slice(0, 2).flatMap((result) => result.status === "fulfilled" ? [result.value.value as IssuerSupplySeries] : []);
  const pegSeries = results.slice(2, 6).flatMap((result) => result.status === "fulfilled" ? [result.value.value as PegVenueSeries] : []);
  const issuerReports = results.slice(6, 8).flatMap((result) => result.status === "fulfilled" ? [result.value.value as IssuerReportFreshness] : []);
  const checkedAt = results.flatMap((result) => result.status === "fulfilled" ? [result.value.checkedAt] : []).sort().at(-1) ?? new Date().toISOString();

  if (supply.length || pegSeries.length || issuerReports.length) {
    const evaluation = evaluateStablecoinGate({
      pegSeries,
      supply,
      issuerReports,
      checkedAt,
      cadence: signal.cadence,
      frontEndFundingStress: fundingStressFromSnapshot(next),
    });

    const supplyTotal = supply.reduce((sum, row) => sum + row.history.at(-1)!.value, 0);
    const reserveSummary = issuerReports.map((row) => `${row.issuer} reserves ${row.reserveFreshness.toLowerCase()}`).join(" · ");
    const decomposition = evaluation.decomposition;
    signal.current_value = [
      `USDT+USDC $${(supplyTotal / 1e9).toFixed(1)}B`,
      evaluation.venueCount >= 2 ? `${evaluation.venueCount} peg venues` : "peg venues incomplete",
      decomposition ? `E ${(decomposition.expansion / 1e9).toFixed(2)}B · C ${(decomposition.contraction / 1e9).toFixed(2)}B · R ${(decomposition.reallocation / 1e9).toFixed(2)}B · X ${(decomposition.netExit / 1e9).toFixed(2)}B` : "supply decomposition unavailable",
      reserveSummary || "issuer reserves unknown",
    ].join(" · ");
    signal.source = "DefiLlama fixed USDT/USDC + Kraken/Bitstamp peg VWAP + Tether/Circle reserve reports";
    signal.freshness = evaluation.freshness;
    signal.coverage = evaluation.coverage;

    if (evaluation.red) {
      signal.status = "RED";
      signal.state_vote = "Stablecoin plumbing red";
    } else if (evaluation.yellow) {
      signal.status = "YELLOW";
      signal.state_vote = "Stablecoin plumbing yellow";
    } else if (evaluation.observationStatus !== "VALID") {
      signal.status = evaluation.observationStatus === "STALE" ? "STALE" : "UNKNOWN";
      signal.state_vote = "Evidence incomplete or stale";
    } else if (evaluation.canCertifyCalm) {
      signal.status = "CLEAR";
      signal.state_vote = "No run signal";
    } else {
      signal.status = "CLEAR — PARTIAL";
      signal.state_vote = "No run signal";
    }
    signal.explanation = evaluation.explanation;

    const observedAt = evaluation.observedAt ?? checkedAt;
    const evidencePath = evaluation.coverage === "FULL" && evaluation.canCertifyCalm ? "AUTOMATED" : "PARTIAL";
    stamp(signal, observedAt, checkedAt, DEFILLAMA_USDT, evidencePath);

    next.what_changed.push({
      kind: evaluation.red || evaluation.yellow ? "worse" : "neutral",
      text: evaluation.red
        ? "Stablecoin plumbing reached the red peg/supply/funding cluster."
        : evaluation.yellow
          ? "Stablecoin peg or issuer contraction threshold is now satisfied."
          : evaluation.canCertifyCalm
            ? "Stablecoin pegs and aggregate supply remain below run thresholds."
            : "Stablecoin plumbing refreshed with partial coverage; calm is not certified.",
    });
    updatedSignals.add(13);
  } else {
    record(attempts, "Stablecoin plumbing adapter", [13], "FAILED", "All stablecoin collectors failed; prior observation preserved.", checkedAt);
  }

  return { attempts, updatedSignals };
}
