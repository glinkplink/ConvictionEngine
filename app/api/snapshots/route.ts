import { evaluateBreadth } from "@/calculators/breadth";
import { evaluateQvwapFailure } from "@/calculators/qvwap";
import { fetchCoinbaseBtc } from "@/collectors/crypto";
import { refreshFastFundingSignals } from "@/collectors/fast-funding";
import { refreshStablecoinSignal } from "@/collectors/stablecoin";
import { fetchFredSeries, type FredSeries } from "@/collectors/fred";
import { fetchYahooDaily, type MarketSeries } from "@/collectors/market";
import { collectorRegistry } from "@/collectors/registry";
import { canonicalRules, seedSnapshot, type Signal, type Snapshot } from "@/data/canonical";
import { getAppStateStore } from "@/db/app-state-store";
import { getSnapshotStore } from "@/db/snapshots-store";
import { dailyMarketTickerFreshness, effectiveExpiryAt, expiresAt, marketSessionExpiresAt, assertUpdatedEvidenceTimelines, type CollectorAttempt, type ManualEvidenceReport } from "@/engine/evidence";
import { applyCanonicalTransition } from "@/engine/macro";
import { mergeVerifiedManualEvidence } from "@/engine/manual-evidence-merge";
import { copyForwardSnapshot, rebuildSnapshotDerivedFields } from "@/engine/snapshot";

function percentChange(series: MarketSeries) {
  return series.previous ? ((series.latest / series.previous) - 1) * 100 : 0;
}

function stamp(signal: Signal, observedAt: string, checkedAt: string, sourceUrl: string, evidencePath: Signal["evidence_path"]) {
  signal.effective_at = observedAt;
  signal.retrieved_at = checkedAt;
  signal.observed_at = observedAt;
  signal.checked_at = checkedAt;
  signal.expires_at = signal.signal_id === 4 || signal.signal_id === 5
    ? marketSessionExpiresAt(observedAt)
    : expiresAt(observedAt, signal.cadence);
  signal.source_url = sourceUrl;
  signal.evidence_path = evidencePath;
}

function historyChange(series: FredSeries, periods: number) {
  return series.history.length > periods ? (series.value - series.history.at(-(periods + 1))!.value) * 100 : Number.NaN;
}

function latestCheckedAt(...values: string[]) {
  return values.filter(Boolean).sort().at(-1) ?? new Date().toISOString();
}

async function collect(previous: Snapshot): Promise<Snapshot> {
  const next = copyForwardSnapshot(previous, new Date().toISOString());
  next.signals = next.signals.map((signal) => {
    const observed_at = signal.observed_at ?? signal.effective_at;
    const checked_at = signal.checked_at ?? signal.retrieved_at;
    return {
      ...signal,
      observed_at,
      checked_at,
      expires_at: effectiveExpiryAt({ ...signal, observed_at, checked_at }),
    };
  });
  const attempts: CollectorAttempt[] = [];
  const updatedSignals = new Set<number>();
  const record = (collector: string, signalIds: number[], status: CollectorAttempt["status"], detail: string, checked_at: string) => attempts.push({ collector, signal_ids: signalIds, status, checked_at, detail });

  const marketJobs = [
    ["QQQ", "1y", [4]], ["SOXX", "1y", [4]], ["SPY", "1y", [5]], ["RSP", "1y", [5]],
  ] as const;
  const marketResults = await Promise.allSettled(marketJobs.map(([symbol, range]) => fetchYahooDaily(symbol, range)));
  const market = new Map<string, MarketSeries>();
  marketResults.forEach((result, index) => {
    const [key,, signalIds] = marketJobs[index];
    const collectorCheckedAt = result.status === "fulfilled" ? result.value.checkedAt : new Date().toISOString();
    if (result.status === "fulfilled") {
      market.set(key, result.value);
      const prefix = key === "VIX" || key === "USDJPY" ? "" : "$";
      next.market[key] = {
        price: `${prefix}${result.value.latest.toLocaleString("en-US", { maximumFractionDigits: 2 })}`,
        day_pct: percentChange(result.value),
        freshness: dailyMarketTickerFreshness(result.value.observedAt, result.value.checkedAt),
      };
      record(`${key} public-market adapter`, [...signalIds], "SUCCEEDED", `Checked ${result.value.observedAt.slice(0, 10)} daily observation.`, collectorCheckedAt);
    } else record(`${key} public-market adapter`, [...signalIds], "FAILED", "Prior verified observation preserved; no timestamp changed.", collectorCheckedAt);
  });

  const fastFunding = await refreshFastFundingSignals(next);
  attempts.push(...fastFunding.attempts);
  fastFunding.updatedSignals.forEach((signalId) => updatedSignals.add(signalId));

  const stablecoin = await refreshStablecoinSignal(next);
  attempts.push(...stablecoin.attempts);
  stablecoin.updatedSignals.forEach((signalId) => updatedSignals.add(signalId));

  const qqq = market.get("QQQ"); const soxx = market.get("SOXX");
  if (qqq && soxx) {
    const result = evaluateQvwapFailure(qqq.points, soxx.points);
    const signal = next.signals.find((item) => item.signal_id === 4)!;
    const checkedAt = latestCheckedAt(qqq.checkedAt, soxx.checkedAt);
    signal.current_value = result.qqq && result.soxx ? `QQQ ${result.qqq.close.toFixed(2)} vs qVWAP ${result.qqq.qvwap.toFixed(2)} · SOXX ${result.soxx.close.toFixed(2)} vs qVWAP ${result.soxx.qvwap.toFixed(2)}` : "Quarterly VWAP history insufficient";
    signal.source = "Portable frozen split-adjusted OHLCV calculator";
    signal.freshness = result.reasonCode === "INSUFFICIENT_DATA" ? "STALE" : "CURRENT";
    signal.coverage = result.reasonCode === "INSUFFICIENT_DATA" ? "PARTIAL" : "FULL";
    signal.status = result.confirmed ? "RED — CONFIRMED FAILURE" : result.state === "DISTRIBUTION" ? "WATCH — DISTRIBUTION" : result.state === "FIRST_BREAK" ? "WATCH — FIRST BREAK" : "INTACT";
    signal.state_vote = result.confirmed ? "Equity-structure failure" : "No confirmed failure vote";
    signal.explanation = result.sequence.length ? result.sequence.join(" ") : "Both proxies remain above the full canonical confirmation sequence.";
    stamp(signal, [qqq.observedAt, soxx.observedAt].sort().at(-1)!, checkedAt, qqq.sourceUrl, result.reasonCode === "INSUFFICIENT_DATA" ? "PARTIAL" : "AUTOMATED");
    next.b2.slow[0] = { condition: "QQQ/SOXX confirmed qVWAP failure", state: result.confirmed ? "SATISFIED" : result.reasonCode === "INSUFFICIENT_DATA" ? "STALE" : "MISSING", nearest: signal.explanation };
    record("Frozen qVWAP calculator", [4], result.reasonCode === "INSUFFICIENT_DATA" ? "UNAVAILABLE" : "SUCCEEDED", `${result.state} · ${result.reasonCode}`, checkedAt);
    next.what_changed.push({ kind: result.confirmed ? "worse" : "neutral", text: result.confirmed ? "QQQ/SOXX completed the full quarterly-VWAP failure sequence." : `Equity structure recalculated: ${result.state.toLowerCase().replaceAll("_", " ")}.` });
    updatedSignals.add(4);
  } else record("Frozen qVWAP calculator", [4], "UNAVAILABLE", "QQQ and SOXX history are both required; prior result preserved.", new Date().toISOString());

  const spy = market.get("SPY"); const rsp = market.get("RSP");
  if (spy && rsp) {
    const result = evaluateBreadth(spy.closes, rsp.closes);
    const signal = next.signals.find((item) => item.signal_id === 5)!;
    const checkedAt = latestCheckedAt(spy.checkedAt, rsp.checkedAt);
    signal.current_value = result.latestRatio === null ? "Historical breadth series insufficient" : `RSP/SPY ${result.latestRatio.toFixed(4)} · SPY ${Math.abs(result.spyDistanceFromHighPct ?? 0).toFixed(2)}% from 26-week high`;
    signal.source = "Portable RSP/SPY weekly confirmation calculator";
    signal.freshness = result.state === "INSUFFICIENT_DATA" ? "STALE" : "CURRENT";
    signal.coverage = result.state === "INSUFFICIENT_DATA" ? "PARTIAL" : "FULL";
    signal.status = result.confirmed ? "YELLOW MULTIPLIER" : result.state === "WATCH" ? "WATCH — ONE WEEK" : "NEUTRAL";
    signal.state_vote = result.confirmed ? "Breadth confirmer" : "0 independent votes";
    signal.explanation = result.confirmed ? "The 13-week ratio-low and 26-week SPY-high conditions held for two consecutive weekly closes." : result.state === "WATCH" ? "One weekly close qualifies; a second consecutive close is required." : "The canonical two-week breadth condition is not confirmed.";
    stamp(signal, [spy.observedAt, rsp.observedAt].sort().at(-1)!, checkedAt, rsp.sourceUrl, result.state === "INSUFFICIENT_DATA" ? "PARTIAL" : "AUTOMATED");
    next.b2.slow[2] = { condition: "Breadth / forced-flow confirmation", state: result.confirmed ? "SATISFIED" : result.state === "INSUFFICIENT_DATA" ? "STALE" : "MISSING", nearest: signal.explanation };
    record("Frozen breadth calculator", [5], result.state === "INSUFFICIENT_DATA" ? "UNAVAILABLE" : "SUCCEEDED", `${result.state} · ${result.reasonCode}`, checkedAt);
    next.what_changed.push({ kind: result.confirmed ? "worse" : "neutral", text: result.confirmed ? "Breadth deterioration is now confirmed for two weekly closes." : "Breadth remains short of the two-week confirmation rule." });
    updatedSignals.add(5);
  } else record("Frozen breadth calculator", [5], "UNAVAILABLE", "SPY and RSP history are both required; prior result preserved.", new Date().toISOString());

  const btcResult = await Promise.allSettled([fetchCoinbaseBtc()]);
  if (btcResult[0].status === "fulfilled") {
    const btc = btcResult[0].value;
    next.market.BTC = { price: `$${btc.value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`, day_pct: previous.market.BTC?.day_pct ?? 0, freshness: "LIVE" };
    const signal = next.signals.find((item) => item.signal_id === 12)!;
    signal.current_value = `BTC $${btc.value.toLocaleString("en-US", { maximumFractionDigits: 0 })} · ETF and leverage confirmation still required`;
    signal.source = "Coinbase spot + retained canonical ETF/derivatives context";
    signal.freshness = "LIVE"; signal.coverage = "PARTIAL"; signal.last_change = "Spot refreshed; leverage legs unchanged";
    stamp(signal, btc.observedAt, btc.checkedAt, btc.sourceUrl, "PARTIAL");
    record("Coinbase BTC spot adapter", [12], "SUCCEEDED", "Spot updated; derivatives coverage remains partial.", btc.checkedAt);
    updatedSignals.add(12);
  } else record("Coinbase BTC spot adapter", [12], "FAILED", "Prior verified observation preserved; no timestamp changed.", new Date().toISOString());

  const fredNames = ["BAMLC0A4CBBB", "BAMLH0A0HYM2", "BAA10Y"] as const;
  const fredResults = await Promise.allSettled(fredNames.map((series) => fetchFredSeries(series)));
  fredResults.forEach((result, index) => {
    const collectorCheckedAt = result.status === "fulfilled" ? result.value.checkedAt : new Date().toISOString();
    record(`FRED ${fredNames[index]} adapter`, [6], result.status === "fulfilled" ? "SUCCEEDED" : "FAILED", result.status === "fulfilled" ? `Checked observation ${result.value.observedAt.slice(0, 10)}.` : "Prior verified observation preserved; no timestamp changed.", collectorCheckedAt);
  });
  const [bbb, hy, baa] = fredResults;
  if (bbb.status === "fulfilled" && hy.status === "fulfilled" && baa.status === "fulfilled") {
    const baa63 = historyChange(baa.value, 63); const bbb63 = historyChange(bbb.value, 63); const hy63 = historyChange(hy.value, 63);
    const red = baa63 >= 100 || (bbb63 >= 75 && hy63 >= 200); const yellow = baa63 >= 50; const confirm = bbb63 >= 40 || hy63 >= 100;
    const signal = next.signals.find((item) => item.signal_id === 6)!;
    signal.current_value = `BBB ${bbb.value.value.toFixed(2)}% · HY ${hy.value.value.toFixed(2)}% · Baa–10Y ${baa.value.value.toFixed(2)}%`;
    signal.source = "FRED / ICE BofA"; signal.freshness = "CURRENT"; signal.coverage = "FULL"; signal.status = red ? "RED" : yellow ? "YELLOW" : "CLEAR"; signal.state_vote = red ? "Broad-credit red" : yellow ? (confirm ? "Yellow + confirmer" : "Yellow without confirmer") : "No yellow";
    signal.explanation = `63-observation changes: Baa ${Number.isFinite(baa63) ? baa63.toFixed(0) : "unavailable"} bp, BBB ${Number.isFinite(bbb63) ? bbb63.toFixed(0) : "unavailable"} bp, HY ${Number.isFinite(hy63) ? hy63.toFixed(0) : "unavailable"} bp.`;
    stamp(signal, [bbb.value.observedAt, hy.value.observedAt, baa.value.observedAt].sort().at(-1)!, latestCheckedAt(bbb.value.checkedAt, hy.value.checkedAt, baa.value.checkedAt), baa.value.sourceUrl, "AUTOMATED");
    next.what_changed.push({ kind: red || yellow ? "worse" : "neutral", text: red ? "Broad credit reached a red-equivalent threshold." : yellow ? "Broad credit reached its yellow threshold." : "Broad credit remains below its deterioration threshold." });
    updatedSignals.add(6);
  }

  const emptyManual: ManualEvidenceReport = { applied: 0, skipped_stale_or_older: 0, awaiting_verification: 0, details: [] };
  let manualReport = emptyManual;
  const manualMergeAt = new Date().toISOString();
  try {
    const appStateStore = await getAppStateStore();
    await appStateStore.ensureSchema();
    const appState = await appStateStore.readState();
    const merged = mergeVerifiedManualEvidence(next, appState.manual_evidence, manualMergeAt);
    attempts.push(...merged.attempts);
    merged.updatedSignals.forEach((signalId) => updatedSignals.add(signalId));
    manualReport = {
      applied: merged.applied,
      skipped_stale_or_older: merged.skipped_stale_or_older,
      awaiting_verification: merged.awaiting_verification,
      details: merged.details,
    };
  } catch {
    attempts.push({
      collector: "Manual evidence inbox",
      signal_ids: [],
      status: "UNAVAILABLE",
      checked_at: manualMergeAt,
      detail: "Application state was unavailable; verified inbox entries were not merged.",
    });
  }

  const snapshotAt = new Date().toISOString();
  next.snapshot_at = snapshotAt;

  const transition = applyCanonicalTransition(next);
  rebuildSnapshotDerivedFields(next, previous);
  assertUpdatedEvidenceTimelines(next, updatedSignals);
  next.what_changed = [
    ...next.what_changed.slice(0, 4),
    ...(transition.changed ? [{ kind: "worse" as const, text: `Canonical transition confirmed through the ${transition.path} path.` }] : [{ kind: "neutral" as const, text: `No deterministic state change: ${next.state.code} remains controlling.` }]),
  ];
  const humanReview = collectorRegistry.filter((entry) => entry.currentRefreshMethod === "Human verification").length + manualReport.awaiting_verification;
  const unavailable = collectorRegistry.filter((entry) => entry.currentRefreshMethod === "Not implemented").length + attempts.filter((attempt) => attempt.status === "UNAVAILABLE").length;
  next.refresh_report = {
    checked_at: snapshotAt,
    succeeded: attempts.filter((attempt) => attempt.status === "SUCCEEDED").length,
    failed: attempts.filter((attempt) => attempt.status === "FAILED").length,
    unavailable,
    human_review: humanReview,
    unchanged: 14 - updatedSignals.size,
    attempts,
    manual_evidence: manualReport,
  };
  return next;
}

export async function GET() {
  try {
    const store = await getSnapshotStore();
    await store.ensureSchema();
    let history = await store.listSnapshots();
    if (!history.length) {
      await store.insertSnapshot(seedSnapshot, "seed-import");
      history = await store.listSnapshots();
    }
    const latest = JSON.parse(history[0].payload_json) as Snapshot;
    return Response.json({ schema_version: "conviction-engine/1.1", rules_version: "operating-model-v1.5", rules: canonicalRules, observations: latest.signals, state: latest.state, latest, history: history.map((row) => ({ id: row.id, snapshot_at: row.snapshot_at, previous_snapshot_at: row.previous_snapshot_at, trigger: row.trigger, created_at: row.created_at, snapshot: JSON.parse(row.payload_json) })) });
  } catch (error) {
    return Response.json({ latest: seedSnapshot, history: [], persistence: "unavailable", error: error instanceof Error ? error.message : "Unknown persistence error" });
  }
}

export async function POST() {
  try {
    const store = await getSnapshotStore();
    const history = await store.listSnapshots(1);
    const previous = history.length ? JSON.parse(history[0].payload_json) as Snapshot : seedSnapshot;
    const next = await collect(previous);
    await store.insertSnapshot(next, "manual-portable-refresh");
    return Response.json({ latest: next, changed: next.what_changed, report: next.refresh_report });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Refresh failed" }, { status: 500 });
  }
}
