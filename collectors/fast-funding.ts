import { fetchFredSeries, type FredSeries } from "./fred.ts";
import { fetchRecentRepoOperations, recentSrfStress } from "./nyfed.ts";
import { fetchDtccTreasuryFails } from "./dtcc.ts";
import type { CollectorAttempt } from "../engine/evidence.ts";
import { dtccTreasuryFailsExpiresAt, expiresAt, h10Timing, observationInstant, type DatedValue } from "../engine/evidence.ts";
import { evaluateFundingGate, evaluateYenVolatilityGate } from "../engine/fast-funding.ts";
import { aggregateFundingComponentCoverage, evaluateFundingComponentStatus, FUNDING_COMPONENT_REQUIREMENTS, FUNDING_GATE_REQUIRED_COMPONENT_IDS, retainFundingComponent, type FundingComponentId, type FundingComponentObservation, type FundingDtccPayload, type FundingFredPayload, type FundingRepoPayload } from "../engine/funding-components.ts";
import { SIGNAL_3_CADENCE, type Signal, type Snapshot } from "../data/canonical.ts";

const FRED_YEN = "DEXJPUS";
const FRED_VIX = "VIXCLS";
export const FRED_TGCR_SERIES = "TGCRRATE" as const;
const FUNDING_SERIES = [
  { series: "SOFR", componentId: "sofr", label: "SOFR" },
  { series: "SOFR25", componentId: "sofr25", label: "SOFR 25th percentile" },
  { series: "SOFR99", componentId: "sofr99", label: "SOFR 99th percentile" },
  { series: FRED_TGCR_SERIES, componentId: "tgcr", label: "TGCR" },
  { series: "IORB", componentId: "iorb", label: "IORB" },
] as const;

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
  fetchDtccTreasuryFails: typeof fetchDtccTreasuryFails;
  now?: () => string;
};

const defaultDependencies: FastFundingDependencies = {
  fetchFredSeries,
  fetchRecentRepoOperations,
  fetchDtccTreasuryFails,
  now: () => new Date().toISOString(),
};

function fundingGateRequiredFreshness(
  retained: Map<FundingComponentId, FundingComponentObservation>,
  asOf: string,
): Signal["freshness"] {
  const statuses = FUNDING_GATE_REQUIRED_COMPONENT_IDS.map((id) => {
    const component = retained.get(id);
    if (!component) return "MISSING" as const;
    return evaluateFundingComponentStatus(component, asOf);
  });
  if (statuses.some((status) => status === "STALE" || status === "UNKNOWN")) return "STALE";
  if (statuses.some((status) => status === "MISSING")) return "UNKNOWN";
  return "CURRENT";
}

export async function refreshFastFundingSignals(next: Snapshot, dependencies: FastFundingDependencies = defaultDependencies): Promise<{ attempts: CollectorAttempt[]; updatedSignals: Set<number> }> {
  const attempts: CollectorAttempt[] = [];
  const updatedSignals = new Set<number>();
  const refreshCheckedAt = dependencies.now?.() ?? new Date().toISOString();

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

  const signal = next.signals.find((item) => item.signal_id === 3)!;
  // Persisted snapshots retain their original cadence. Normalize Signal 3 on
  // refresh so existing rows adopt the Canon's daily funding cadence.
  signal.cadence = SIGNAL_3_CADENCE;
  const fundingResults = await Promise.allSettled([
    ...FUNDING_SERIES.map((item) => dependencies.fetchFredSeries(item.series)),
    dependencies.fetchRecentRepoOperations(),
    dependencies.fetchDtccTreasuryFails(),
  ]);
  const retained = new Map<FundingComponentId, FundingComponentObservation>(
    (signal.funding_components ?? []).map((component) => [component.id, component]),
  );

  FUNDING_SERIES.forEach((item, index) => {
    const result = fundingResults[index];
    if (result.status === "rejected") {
      record(attempts, `FRED ${item.series} adapter`, [3], "FAILED", "Prior verified component preserved; failed attempt recorded separately.", refreshCheckedAt);
      return;
    }
    const candidate: FundingComponentObservation = {
      id: item.componentId,
      label: item.label,
      observed_at: result.value.observedAt,
      checked_at: result.value.checkedAt,
      expires_at: expiresAt(result.value.observedAt, signal.cadence),
      source_url: result.value.sourceUrl,
      payload: {
        kind: "FRED_SERIES",
        series: result.value.series,
        value: result.value.value,
        history: result.value.history,
      },
    };
    const previous = retained.get(item.componentId);
    const selected = retainFundingComponent(previous, candidate);
    const candidateStatus = evaluateFundingComponentStatus(candidate, candidate.checked_at);
    if (selected) retained.set(item.componentId, selected);
    if (candidateStatus === "UNKNOWN") {
      record(attempts, `FRED ${item.series} adapter`, [3], "FAILED", "Rejected impossible component timing; prior verified component preserved.", result.value.checkedAt);
    } else if (selected === previous) {
      record(attempts, `FRED ${item.series} adapter`, [3], "UNCHANGED", "Older or duplicate observation ignored; last-known-good component preserved.", result.value.checkedAt);
    } else {
      record(attempts, `FRED ${item.series} adapter`, [3], "SUCCEEDED", `Checked observation ${result.value.observedAt.slice(0, 10)}.`, result.value.checkedAt);
    }
  });

  const repoResult = fundingResults[FUNDING_SERIES.length];
  if (repoResult.status === "rejected") {
    record(attempts, "NY Fed repo/SRF adapter", [3], "FAILED", "Prior verified facility component preserved; failed attempt recorded separately.", refreshCheckedAt);
  } else {
    const repoCandidate: FundingComponentObservation = {
      id: "srf_facility",
      label: "NY Fed facility operations",
      observed_at: refreshCheckedAt,
      checked_at: refreshCheckedAt,
      expires_at: expiresAt(refreshCheckedAt, signal.cadence),
      source_url: repoResult.value[0]?.sourceUrl ?? "https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json",
      payload: { kind: "NYFED_REPO", operations: repoResult.value },
    };
    const previous = retained.get("srf_facility");
    const selected = retainFundingComponent(previous, repoCandidate);
    if (selected) retained.set("srf_facility", selected);
    record(
      attempts,
      "NY Fed repo/SRF adapter",
      [3],
      selected === previous ? "UNCHANGED" : "SUCCEEDED",
      selected === previous ? "Duplicate facility check ignored; last-known-good component preserved." : `${repoResult.value.length} recent operations checked.`,
      refreshCheckedAt,
    );
  }

  const dtccResult = fundingResults[FUNDING_SERIES.length + 1];
  if (dtccResult.status === "rejected") {
    record(attempts, "DTCC Treasury fails adapter", [3], "FAILED", "Prior verified DTCC component preserved; failed attempt recorded separately.", refreshCheckedAt);
  } else {
    const dtccCandidate: FundingComponentObservation = {
      id: "treasury_fails_one_year",
      label: "DTCC one-year Treasury fails",
      observed_at: dtccResult.value.observedAt,
      checked_at: dtccResult.value.checkedAt,
      released_at: dtccResult.value.releasedAt,
      expires_at: dtccTreasuryFailsExpiresAt(dtccResult.value.observedAt, dtccResult.value.releasedAt),
      source_url: dtccResult.value.sourceUrl,
      payload: {
        kind: "DTCC_TREASURY_FAILS",
        value: dtccResult.value.value,
        history: dtccResult.value.history,
        units: dtccResult.value.units,
      },
    };
    const previous = retained.get("treasury_fails_one_year");
    const selected = retainFundingComponent(previous, dtccCandidate);
    const candidateStatus = evaluateFundingComponentStatus(dtccCandidate, dtccCandidate.checked_at);
    if (selected) retained.set("treasury_fails_one_year", selected);
    if (candidateStatus === "UNKNOWN") {
      record(attempts, "DTCC Treasury fails adapter", [3], "FAILED", "Rejected impossible component timing; prior verified component preserved.", dtccResult.value.checkedAt);
    } else if (selected === previous) {
      record(attempts, "DTCC Treasury fails adapter", [3], "UNCHANGED", "Older or duplicate observation ignored; last-known-good component preserved.", dtccResult.value.checkedAt);
    } else {
      record(attempts, "DTCC Treasury fails adapter", [3], "SUCCEEDED", `Checked observation ${dtccResult.value.observedAt.slice(0, 10)}.`, dtccResult.value.checkedAt);
    }
  }

  const components = [...retained.values()];
  signal.funding_components = components;
  // Funding requests complete after refreshCheckedAt. Evaluate the retained set at
  // the latest completed component check, not at the time the refresh began.
  const aggregationCheckedAt = latestCheckedAt(refreshCheckedAt, ...components.map((component) => component.checked_at));
  const aggregation = aggregateFundingComponentCoverage(components, FUNDING_COMPONENT_REQUIREMENTS, aggregationCheckedAt);
  const gateBlockingUnavailable = aggregation.statuses.filter((item) =>
    FUNDING_GATE_REQUIRED_COMPONENT_IDS.includes(item.id) &&
    (item.status === "MISSING" || item.status === "STALE" || item.status === "UNKNOWN")
  );

  const fredPayload = (id: FundingComponentId): FundingFredPayload | null => {
    const payload = retained.get(id)?.payload;
    return payload?.kind === "FRED_SERIES" ? payload : null;
  };
  const repoPayload = retained.get("srf_facility")?.payload;
  const dtccPayload = retained.get("treasury_fails_one_year")?.payload;
  const sofr = fredPayload("sofr");
  const sofr25 = fredPayload("sofr25");
  const sofr99 = fredPayload("sofr99");
  const tgcr = fredPayload("tgcr");
  const iorb = fredPayload("iorb");
  const srfPayload: FundingRepoPayload | null = repoPayload?.kind === "NYFED_REPO" ? repoPayload : null;
  const treasuryFailsPayload: FundingDtccPayload | null = dtccPayload?.kind === "DTCC_TREASURY_FAILS" ? dtccPayload : null;

  if (aggregation.coverage === "UNKNOWN" || !sofr || !sofr25 || !sofr99 || !tgcr || !iorb || !srfPayload) {
    const missingLabel = gateBlockingUnavailable.map((item) => `${item.label} ${item.status.toLowerCase()}`).join(", ");
    signal.current_value = missingLabel ? `Funding evidence incomplete · ${missingLabel}` : "Funding evidence incomplete";
    signal.source = "FRED funding rates + NY Fed repo/SRF";
    signal.freshness = "UNKNOWN";
    signal.coverage = "UNKNOWN";
    signal.status = "UNKNOWN";
    signal.state_vote = "Waiting for data";
    signal.explanation = "A required funding component is missing, expired, or has impossible timing. No calm or non-triggered conclusion is emitted.";
    signal.evidence_path = "PARTIAL";
    // This branch materially updates the signal to report the failed/incomplete
    // check, so keep it inside the timeline guard without inventing a new
    // observed_at value.
    signal.retrieved_at = aggregationCheckedAt;
    signal.checked_at = aggregationCheckedAt;
    next.b2.fast[1] = {
      condition: "Actual funding stress",
      state: "MISSING",
      nearest: missingLabel ? `Waiting for data: ${missingLabel}` : "Waiting for required funding components",
    };
    next.what_changed.push({ kind: "neutral", text: "Funding evidence is incomplete; the gate is waiting for data rather than inferring calm." });
    updatedSignals.add(3);
  } else {
    const srf = recentSrfStress(srfPayload.operations);
    const observedAt = components
      .filter((component) => component.payload.kind === "FRED_SERIES")
      .map((component) => component.observed_at)
      .sort()
      .at(-1)!;
    const checkedAt = components.map((component) => component.checked_at).sort().at(-1)!;
    const dtccComponent = retained.get("treasury_fails_one_year");
    const dtccComponentStatus = dtccComponent
      ? evaluateFundingComponentStatus(dtccComponent, aggregationCheckedAt)
      : "MISSING";
    const treasuryFailsHistory =
      dtccComponentStatus === "VALID" && treasuryFailsPayload
        ? treasuryFailsPayload.history
        : [];
    const evaluation = evaluateFundingGate({
      sofr: sofr.history,
      tgcr: tgcr.history,
      sofr25: sofr25.history,
      sofr99: sofr99.history,
      iorb: iorb.history,
      treasuryFails: treasuryFailsHistory,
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
    const dtccIsValid = dtccComponentStatus === "VALID";
    signal.current_value = `SOFR ${sofr.value.toFixed(2)}% · TGCR ${tgcr.value.toFixed(2)}% · IORB ${iorb.value.toFixed(2)}% · ${spreadBp >= 0 ? "+" : ""}${spreadBp.toFixed(0)} bp SOFR–IORB · ${evaluation.activeFactCount} repo fact(s)`;
    signal.source = "FRED SOFR/SOFR25/SOFR99/TGCRRATE/IORB + NY Fed repo/SRF + DTCC Treasury fails";
    signal.freshness = fundingGateRequiredFreshness(retained, aggregationCheckedAt);
    signal.coverage = aggregation.coverage;
    if (evaluation.red) {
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
      signal.explanation = dtccIsValid
        ? "Current rate, facility, and DTCC one-year components are valid, but three-year fails and dealer/prime evidence remain deferred. Partial evidence cannot certify calm."
        : "Current rate and facility components are valid, but DTCC fails and dealer/prime evidence remain incomplete. Partial evidence cannot certify calm.";
    }
    stamp(signal, observedAt, checkedAt, retained.get("sofr")!.source_url, aggregation.coverage === "FULL" ? "AUTOMATED" : "PARTIAL");
    next.b2.fast[1] = {
      condition: "Actual funding stress",
      state: evaluation.yellow || evaluation.red ? "SATISFIED" : "MISSING",
      nearest: evaluation.yellow || evaluation.red
        ? `${evaluation.activeFactCount} qualifying repo facts`
        : `${spreadBp.toFixed(0)} bp SOFR–IORB; ${dtccIsValid ? "three-year fails" : "DTCC fails"} and dealer/prime coverage remain incomplete`,
    };
    next.what_changed.push({
      kind: evaluation.yellow || evaluation.red ? "worse" : "neutral",
      text: evaluation.yellow || evaluation.red
        ? "Funding stress now satisfies the canonical two-fact yellow threshold."
        : "Funding components refreshed; full Canon coverage still blocks green certification.",
    });
    updatedSignals.add(3);
  }

  return { attempts, updatedSignals };
}
