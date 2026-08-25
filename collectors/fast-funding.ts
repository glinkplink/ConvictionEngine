import { fetchFredSeries, type FredSeries } from "./fred.ts";
import { fetchRecentRepoOperations, recentSrfStress } from "./nyfed.ts";
import type { CollectorAttempt } from "../engine/evidence.ts";
import { combineObservationStatus, evaluateObservationStatus, expiresAt, h10Timing, observationInstant, type DatedValue } from "../engine/evidence.ts";
import { evaluateFundingGate, evaluateYenVolatilityGate } from "../engine/fast-funding.ts";
import type { Signal, Snapshot } from "../data/canonical.ts";

const FRED_YEN = "DEXJPUS";
const FRED_VIX = "VIXCLS";
export const FRED_TGCR_SERIES = "TGCRRATE" as const;
const FUNDING_SERIES = ["SOFR", "SOFR25", "SOFR99", FRED_TGCR_SERIES, "IORB"] as const;

function latestCheckedAt(...values: string[]) {
  return values.filter(Boolean).sort().at(-1) ?? new Date().toISOString();
}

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

function latestPublishedH10Observation(series: FredSeries): { row: DatedValue; observedAt: string; timing: ReturnType<typeof h10Timing> } | null {
  for (let index = series.history.length - 1; index >= 0; index -= 1) {
    const row = series.history[index]!;
    const observedAt = observationInstant(row.date);
    const timing = h10Timing(observedAt, series.checkedAt);
    if (new Date(timing.releasedAt).getTime() <= new Date(series.checkedAt).getTime()) {
      return { row, observedAt, timing };
    }
  }
  return null;
}

type FastFundingDependencies = {
  fetchFredSeries: typeof fetchFredSeries;
  fetchRecentRepoOperations: typeof fetchRecentRepoOperations;
};

const defaultDependencies: FastFundingDependencies = { fetchFredSeries, fetchRecentRepoOperations };

export async function refreshFastFundingSignals(next: Snapshot, dependencies: FastFundingDependencies = defaultDependencies): Promise<{ attempts: CollectorAttempt[]; updatedSignals: Set<number> }> {
  const attempts: CollectorAttempt[] = [];
  const updatedSignals = new Set<number>();

  const yenResult = await Promise.allSettled([dependencies.fetchFredSeries(FRED_YEN), dependencies.fetchFredSeries(FRED_VIX)]);
  yenResult.forEach((result, index) => {
    const label = index === 0 ? "FRED DEXJPUS adapter" : "FRED VIXCLS adapter";
    const checkedAt = result.status === "fulfilled" ? result.value.checkedAt : new Date().toISOString();
    record(attempts, label, [2], result.status === "fulfilled" ? "SUCCEEDED" : "FAILED", result.status === "fulfilled" ? `Checked observation ${result.value.observedAt.slice(0, 10)}.` : "Prior verified observation preserved; no timestamp changed.", checkedAt);
  });

  const dexjpus = yenResult[0].status === "fulfilled" ? yenResult[0].value : null;
  const vixSeries = yenResult[1].status === "fulfilled" ? yenResult[1].value : null;
  const yenCheckedAt = dexjpus && vixSeries ? latestCheckedAt(dexjpus.checkedAt, vixSeries.checkedAt) : "";
  const h10Observation = dexjpus ? latestPublishedH10Observation(dexjpus) : null;
  if (dexjpus && vixSeries && h10Observation) {
    const signal = next.signals.find((item) => item.signal_id === 2)!;
    const checkedAt = yenCheckedAt;
    const evaluation = evaluateYenVolatilityGate({
      dexjpus: dexjpus.history.filter((row) => row.date <= h10Observation.row.date),
      dexjpusObservedAt: h10Observation.observedAt,
      dexjpusReleasedAt: h10Observation.timing.releasedAt,
      dexjpusAvailableAt: h10Observation.timing.availableAt,
      dexjpusExpiresAt: h10Observation.timing.expiresAt,
      vix: vixSeries.value,
      vixObservedAt: vixSeries.observedAt,
      checkedAt,
    });
    const yenLabel = evaluation.yenPct10 === null
      ? "yen move unavailable"
      : `${evaluation.yenPct10 >= 0 ? "+" : ""}${(evaluation.yenPct10 * 100).toFixed(2)}% / 10 sessions`;
    signal.current_value = `DEXJPUS ${h10Observation.row.value.toFixed(2)} · ${yenLabel} · VIX ${vixSeries.value.toFixed(2)}`;
    signal.source = "FRED DEXJPUS + FRED VIXCLS (Cboe VIX close)";
    signal.freshness = evaluation.freshness;
    signal.coverage = evaluation.coverage === "FULL" ? "FULL" : evaluation.coverage === "UNKNOWN" ? "UNKNOWN" : "PARTIAL";
    if (!evaluation.canCertifyCalm) {
      signal.status = evaluation.observationStatus === "UNKNOWN" ? "UNKNOWN" : "PARTIAL";
      signal.state_vote = "Evidence incomplete or stale";
      signal.explanation = "Canonical yen and VIX legs must both be fresh before calm can be certified.";
    } else if (evaluation.coupledYellow) {
      signal.status = "YELLOW";
      signal.state_vote = "Fast-shock yellow";
      signal.explanation = "Both canonical yen/volatility legs are satisfied.";
    } else {
      signal.status = "CLEAR";
      signal.state_vote = "No yellow";
      signal.explanation = "The coupled yen/volatility threshold is not satisfied on official daily closes.";
    }
    stamp(signal, h10Observation.observedAt, checkedAt, dexjpus.sourceUrl, "AUTOMATED");
    signal.released_at = h10Observation.timing.releasedAt;
    signal.available_at = h10Observation.timing.availableAt;
    signal.expires_at = h10Observation.timing.expiresAt;
    next.market.VIX = {
      price: vixSeries.value.toFixed(2),
      day_pct: vixSeries.history.length >= 2 ? ((vixSeries.value / vixSeries.history.at(-2)!.value) - 1) * 100 : 0,
      freshness: evaluation.freshness === "CURRENT" ? "LIVE" : evaluation.freshness,
    };
    next.b2.fast[0] = {
      condition: "Yen +5%/10d with VIX >25",
      state: evaluation.coupledYellow ? "SATISFIED" : evaluation.observationStatus === "STALE" ? "STALE" : "MISSING",
      nearest: evaluation.coupledYellow
        ? "Coupled yen/volatility leg confirmed"
        : `VIX ${vixSeries.value.toFixed(2)}; yen ${evaluation.yenPct10 === null ? "unavailable" : `${(evaluation.yenPct10 * 100).toFixed(2)}%`} / 10 sessions`,
    };
    next.what_changed.push({
      kind: evaluation.coupledYellow ? "worse" : "neutral",
      text: evaluation.coupledYellow
        ? "The coupled yen/volatility shock leg is now confirmed on official closes."
        : evaluation.canCertifyCalm
          ? "Yen and volatility remain below the coupled fast-shock threshold."
          : "Yen/volatility evidence is incomplete or stale; calm is not certified.",
    });
    updatedSignals.add(2);
  }

  const fundingResults = await Promise.allSettled([
    ...FUNDING_SERIES.map((series) => dependencies.fetchFredSeries(series)),
    dependencies.fetchRecentRepoOperations(),
  ]);
  FUNDING_SERIES.forEach((series, index) => {
    const result = fundingResults[index];
    const checkedAt = result.status === "fulfilled" ? result.value.checkedAt : new Date().toISOString();
    record(attempts, `FRED ${series} adapter`, [3], result.status === "fulfilled" ? "SUCCEEDED" : "FAILED", result.status === "fulfilled" ? `Checked observation ${result.value.observedAt.slice(0, 10)}.` : "Prior verified observation preserved; no timestamp changed.", checkedAt);
  });
  const repoResult = fundingResults[FUNDING_SERIES.length];
  record(attempts, "NY Fed repo/SRF adapter", [3], repoResult.status === "fulfilled" ? "SUCCEEDED" : "UNAVAILABLE", repoResult.status === "fulfilled" ? `${repoResult.value.length} recent operations checked.` : "Facility operations unavailable; prior observation preserved.", new Date().toISOString());

  const [sofr, sofr25, sofr99, tgcr, iorb] = FUNDING_SERIES.map((series, index) => fundingResults[index].status === "fulfilled" ? fundingResults[index].value : null);
  if (sofr && sofr25 && sofr99 && tgcr && iorb) {
    const signal = next.signals.find((item) => item.signal_id === 3)!;
    const srf = repoResult.status === "fulfilled" ? recentSrfStress(repoResult.value) : { qualifying: [], latest: null, observed: false };
    const observedAt = [sofr.observedAt, tgcr.observedAt, iorb.observedAt].sort().at(-1)!;
    const checkedAt = latestCheckedAt(sofr.checkedAt, sofr25.checkedAt, sofr99.checkedAt, tgcr.checkedAt, iorb.checkedAt);
    const observationStatus = combineObservationStatus(FUNDING_SERIES.map((series, index) => evaluateObservationStatus(
      fundingResults[index].status === "fulfilled" ? fundingResults[index].value.observedAt : "",
      checkedAt,
      signal.cadence,
    )));
    const evaluation = evaluateFundingGate({
      sofr: sofr.history,
      tgcr: tgcr.history,
      sofr25: sofr25.history,
      sofr99: sofr99.history,
      iorb: iorb.history,
      observedAt,
      checkedAt,
      cadence: signal.cadence,
      srfStress: srf.observed,
      srfDetail: srf.latest
        ? `SRF ${srf.latest.totalAmountBillions.toFixed(1)}B on ${srf.latest.operationDate}`
        : "No qualifying SRF operation in the last two weeks",
    });
    const spreadBp = (sofr.value - iorb.value) * 100;
    const activeFacts = evaluation.facts.filter((fact) => fact.active).map((fact) => fact.label).join("; ");
    signal.current_value = `SOFR ${sofr.value.toFixed(2)}% · TGCR ${tgcr.value.toFixed(2)}% · IORB ${iorb.value.toFixed(2)}% · ${spreadBp >= 0 ? "+" : ""}${spreadBp.toFixed(0)} bp SOFR–IORB · ${evaluation.activeFactCount} repo fact(s)`;
    signal.source = "FRED SOFR/SOFR25/SOFR99/TGCR/IORB + NY Fed repo/SRF";
    signal.freshness = evaluation.freshness;
    signal.coverage = "PARTIAL";
    if (observationStatus !== "VALID") {
      signal.status = observationStatus === "STALE" ? "STALE" : "UNKNOWN";
      signal.state_vote = "Evidence incomplete or stale";
      signal.explanation = "Funding components are missing, stale, or future-dated; calm cannot be certified.";
    } else if (evaluation.red) {
      signal.status = "RED";
      signal.state_vote = "Funding red candidate";
      signal.explanation = `${evaluation.activeFactCount} repo facts persisted ${evaluation.persistenceDays} days with facility or dealer confirmation.`;
    } else if (evaluation.yellow) {
      signal.status = "YELLOW";
      signal.state_vote = "Funding yellow";
      signal.explanation = `Two or more repo stress facts are active: ${activeFacts || "see components"}.`;
    } else {
      signal.status = "PARTIAL — NO YELLOW";
      signal.state_vote = `${evaluation.activeFactCount} repo fact(s); two required for yellow`;
      signal.explanation = "Rate components refreshed, but DTCC fails and dealer/prime evidence remain manual. SOFR/IORB alone cannot certify calm.";
    }
    stamp(signal, observedAt, checkedAt, sofr.sourceUrl, "PARTIAL");
    next.b2.fast[1] = {
      condition: "Actual funding stress",
      state: evaluation.yellow || evaluation.red ? "SATISFIED" : observationStatus === "STALE" ? "STALE" : "MISSING",
      nearest: evaluation.yellow || evaluation.red
        ? `${evaluation.activeFactCount} qualifying repo facts`
        : `${spreadBp.toFixed(0)} bp SOFR–IORB; ${evaluation.facts.filter((fact) => !fact.available).map((fact) => fact.label).join(", ")} still incomplete`,
    };
    next.what_changed.push({
      kind: evaluation.yellow || evaluation.red ? "worse" : "neutral",
      text: evaluation.yellow || evaluation.red
        ? "Funding stress now satisfies the canonical two-fact yellow threshold."
        : "Funding rates refreshed; complete repo coverage still blocks green certification.",
    });
    updatedSignals.add(3);
  }

  return { attempts, updatedSignals };
}
