import { evaluateBreadth } from "@/calculators/breadth";
import { evaluateQvwapFailure } from "@/calculators/qvwap";
import { fetchCoinbaseBtc } from "@/collectors/crypto";
import { fetchFredSeries, type FredSeries } from "@/collectors/fred";
import { fetchYahooDaily, type MarketSeries } from "@/collectors/market";
import { collectorRegistry } from "@/collectors/registry";
import { canonicalRules, seedSnapshot, type Signal, type Snapshot } from "@/data/canonical";
import { expiresAt, type CollectorAttempt } from "@/engine/evidence";
import { applyCanonicalTransition } from "@/engine/macro";
import { copyForwardSnapshot } from "@/engine/snapshot";

async function getD1() {
  const workers = await import("cloudflare:workers");
  if (!workers.env.DB) throw new Error("Snapshot database unavailable");
  return workers.env.DB;
}

async function ensureSchema() {
  const db = await getD1();
  await db.prepare(`CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_at TEXT NOT NULL,
    previous_snapshot_at TEXT,
    trigger TEXT NOT NULL DEFAULT 'seed',
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS snapshots_snapshot_at_idx ON snapshots(snapshot_at DESC)").run();
}

async function rows(limit = 20) {
  await ensureSchema();
  const db = await getD1();
  const result = await db.prepare("SELECT id, snapshot_at, previous_snapshot_at, trigger, payload_json, created_at FROM snapshots ORDER BY id DESC LIMIT ?")
    .bind(limit).all<{ id: number; snapshot_at: string; previous_snapshot_at: string | null; trigger: string; payload_json: string; created_at: string }>();
  return result.results;
}

async function insert(snapshot: Snapshot, trigger: string) {
  const db = await getD1();
  await db.prepare("INSERT INTO snapshots (snapshot_at, previous_snapshot_at, trigger, payload_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(snapshot.snapshot_at, snapshot.previous_snapshot_at, trigger, JSON.stringify(snapshot), new Date().toISOString()).run();
}

function percentChange(series: MarketSeries) {
  return series.previous ? ((series.latest / series.previous) - 1) * 100 : 0;
}

function stamp(signal: Signal, observedAt: string, checkedAt: string, sourceUrl: string, evidencePath: Signal["evidence_path"]) {
  signal.effective_at = observedAt;
  signal.retrieved_at = checkedAt;
  signal.observed_at = observedAt;
  signal.checked_at = checkedAt;
  signal.expires_at = expiresAt(checkedAt, signal.cadence);
  signal.source_url = sourceUrl;
  signal.evidence_path = evidencePath;
}

function historyChange(series: FredSeries, periods: number) {
  return series.history.length > periods ? (series.value - series.history.at(-(periods + 1))!) * 100 : Number.NaN;
}

async function collect(previous: Snapshot): Promise<Snapshot> {
  const checkedAt = new Date().toISOString();
  const next = copyForwardSnapshot(previous, checkedAt);
  next.signals = next.signals.map((signal) => ({
    ...signal,
    observed_at: signal.observed_at ?? signal.effective_at,
    checked_at: signal.checked_at ?? signal.retrieved_at,
    expires_at: signal.expires_at ?? expiresAt(signal.retrieved_at, signal.cadence),
  }));
  const attempts: CollectorAttempt[] = [];
  const updatedSignals = new Set<number>();
  const record = (collector: string, signalIds: number[], status: CollectorAttempt["status"], detail: string) => attempts.push({ collector, signal_ids: signalIds, status, checked_at: checkedAt, detail });

  const marketJobs = [
    ["QQQ", "1y", [4]], ["SOXX", "1y", [4]], ["SPY", "1y", [5]], ["RSP", "1y", [5]], ["VIX", "1mo", [2]], ["USDJPY", "3mo", [2]],
  ] as const;
  const marketResults = await Promise.allSettled(marketJobs.map(([symbol, range]) => fetchYahooDaily(symbol === "VIX" ? "^VIX" : symbol === "USDJPY" ? "JPY=X" : symbol, range)));
  const market = new Map<string, MarketSeries>();
  marketResults.forEach((result, index) => {
    const [key,, signalIds] = marketJobs[index];
    if (result.status === "fulfilled") {
      market.set(key, result.value);
      const prefix = key === "VIX" || key === "USDJPY" ? "" : "$";
      next.market[key] = { price: `${prefix}${result.value.latest.toLocaleString("en-US", { maximumFractionDigits: 2 })}`, day_pct: percentChange(result.value), freshness: "LIVE" };
      record(`${key} public-market adapter`, [...signalIds], "SUCCEEDED", `Checked ${result.value.observedAt.slice(0, 10)} daily observation.`);
    } else record(`${key} public-market adapter`, [...signalIds], "FAILED", "Prior verified observation preserved; no timestamp changed.");
  });

  const vix = market.get("VIX");
  const usdJpy = market.get("USDJPY");
  if (vix && usdJpy) {
    const base = usdJpy.closes.length >= 11 ? usdJpy.closes.at(-11)!.close : Number.NaN;
    const yenStrength = Number.isFinite(base) ? (base / usdJpy.latest - 1) * 100 : Number.NaN;
    const signal = next.signals.find((item) => item.signal_id === 2)!;
    const coupled = Number.isFinite(yenStrength) && yenStrength >= 5 && vix.latest > 25;
    signal.current_value = `USDJPY ${usdJpy.latest.toFixed(2)} · yen ${Number.isFinite(yenStrength) ? `${yenStrength >= 0 ? "+" : ""}${yenStrength.toFixed(2)}% / 10 sessions` : "move unavailable"} · VIX ${vix.latest.toFixed(2)}`;
    signal.source = "Public USDJPY + Cboe VIX market data";
    signal.freshness = "LIVE";
    signal.coverage = "PARTIAL";
    signal.status = coupled ? "YELLOW" : "CLEAR — PARTIAL";
    signal.state_vote = coupled ? "Fast-shock yellow" : "No yellow";
    signal.explanation = coupled ? "Both canonical yen/volatility legs are satisfied." : "The coupled yen/volatility threshold is not satisfied.";
    stamp(signal, [vix.observedAt, usdJpy.observedAt].sort().at(-1)!, checkedAt, usdJpy.sourceUrl, "PARTIAL");
    next.b2.fast[0] = { condition: "Yen +5%/10d with VIX >25", state: coupled ? "SATISFIED" : "MISSING", nearest: coupled ? "Coupled yen/volatility leg confirmed" : `VIX ${vix.latest.toFixed(2)}; yen ${Number.isFinite(yenStrength) ? yenStrength.toFixed(2) : "unavailable"}% / 10 sessions` };
    next.what_changed.push({ kind: coupled ? "worse" : "neutral", text: coupled ? "The coupled yen/volatility shock leg is now confirmed." : "Yen and volatility remain below the coupled fast-shock threshold." });
    updatedSignals.add(2);
  }

  const qqq = market.get("QQQ"); const soxx = market.get("SOXX");
  if (qqq && soxx) {
    const result = evaluateQvwapFailure(qqq.points, soxx.points);
    const signal = next.signals.find((item) => item.signal_id === 4)!;
    signal.current_value = result.qqq && result.soxx ? `QQQ ${result.qqq.close.toFixed(2)} vs qVWAP ${result.qqq.qvwap.toFixed(2)} · SOXX ${result.soxx.close.toFixed(2)} vs qVWAP ${result.soxx.qvwap.toFixed(2)}` : "Quarterly VWAP history insufficient";
    signal.source = "Portable frozen split-adjusted OHLCV calculator";
    signal.freshness = result.reasonCode === "INSUFFICIENT_DATA" ? "STALE" : "CURRENT";
    signal.coverage = result.reasonCode === "INSUFFICIENT_DATA" ? "PARTIAL" : "FULL";
    signal.status = result.confirmed ? "RED — CONFIRMED FAILURE" : result.state === "DISTRIBUTION" ? "WATCH — DISTRIBUTION" : result.state === "FIRST_BREAK" ? "WATCH — FIRST BREAK" : "INTACT";
    signal.state_vote = result.confirmed ? "Equity-structure failure" : "No confirmed failure vote";
    signal.explanation = result.sequence.length ? result.sequence.join(" ") : "Both proxies remain above the full canonical confirmation sequence.";
    stamp(signal, [qqq.observedAt, soxx.observedAt].sort().at(-1)!, checkedAt, qqq.sourceUrl, result.reasonCode === "INSUFFICIENT_DATA" ? "PARTIAL" : "AUTOMATED");
    next.b2.slow[0] = { condition: "QQQ/SOXX confirmed qVWAP failure", state: result.confirmed ? "SATISFIED" : result.reasonCode === "INSUFFICIENT_DATA" ? "STALE" : "MISSING", nearest: signal.explanation };
    record("Frozen qVWAP calculator", [4], result.reasonCode === "INSUFFICIENT_DATA" ? "UNAVAILABLE" : "SUCCEEDED", `${result.state} · ${result.reasonCode}`);
    next.what_changed.push({ kind: result.confirmed ? "worse" : "neutral", text: result.confirmed ? "QQQ/SOXX completed the full quarterly-VWAP failure sequence." : `Equity structure recalculated: ${result.state.toLowerCase().replaceAll("_", " ")}.` });
    updatedSignals.add(4);
  } else record("Frozen qVWAP calculator", [4], "UNAVAILABLE", "QQQ and SOXX history are both required; prior result preserved.");

  const spy = market.get("SPY"); const rsp = market.get("RSP");
  if (spy && rsp) {
    const result = evaluateBreadth(spy.closes, rsp.closes);
    const signal = next.signals.find((item) => item.signal_id === 5)!;
    signal.current_value = result.latestRatio === null ? "Historical breadth series insufficient" : `RSP/SPY ${result.latestRatio.toFixed(4)} · SPY ${Math.abs(result.spyDistanceFromHighPct ?? 0).toFixed(2)}% from 26-week high`;
    signal.source = "Portable RSP/SPY weekly confirmation calculator";
    signal.freshness = result.state === "INSUFFICIENT_DATA" ? "STALE" : "CURRENT";
    signal.coverage = result.state === "INSUFFICIENT_DATA" ? "PARTIAL" : "FULL";
    signal.status = result.confirmed ? "YELLOW MULTIPLIER" : result.state === "WATCH" ? "WATCH — ONE WEEK" : "NEUTRAL";
    signal.state_vote = result.confirmed ? "Breadth confirmer" : "0 independent votes";
    signal.explanation = result.confirmed ? "The 13-week ratio-low and 26-week SPY-high conditions held for two consecutive weekly closes." : result.state === "WATCH" ? "One weekly close qualifies; a second consecutive close is required." : "The canonical two-week breadth condition is not confirmed.";
    stamp(signal, [spy.observedAt, rsp.observedAt].sort().at(-1)!, checkedAt, rsp.sourceUrl, result.state === "INSUFFICIENT_DATA" ? "PARTIAL" : "AUTOMATED");
    next.b2.slow[2] = { condition: "Breadth / forced-flow confirmation", state: result.confirmed ? "SATISFIED" : result.state === "INSUFFICIENT_DATA" ? "STALE" : "MISSING", nearest: signal.explanation };
    record("Frozen breadth calculator", [5], result.state === "INSUFFICIENT_DATA" ? "UNAVAILABLE" : "SUCCEEDED", `${result.state} · ${result.reasonCode}`);
    next.what_changed.push({ kind: result.confirmed ? "worse" : "neutral", text: result.confirmed ? "Breadth deterioration is now confirmed for two weekly closes." : "Breadth remains short of the two-week confirmation rule." });
    updatedSignals.add(5);
  } else record("Frozen breadth calculator", [5], "UNAVAILABLE", "SPY and RSP history are both required; prior result preserved.");

  const btcResult = await Promise.allSettled([fetchCoinbaseBtc()]);
  if (btcResult[0].status === "fulfilled") {
    const btc = btcResult[0].value;
    next.market.BTC = { price: `$${btc.value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`, day_pct: previous.market.BTC?.day_pct ?? 0, freshness: "LIVE" };
    const signal = next.signals.find((item) => item.signal_id === 12)!;
    signal.current_value = `BTC $${btc.value.toLocaleString("en-US", { maximumFractionDigits: 0 })} · ETF and leverage confirmation still required`;
    signal.source = "Coinbase spot + retained canonical ETF/derivatives context";
    signal.freshness = "LIVE"; signal.coverage = "PARTIAL"; signal.last_change = "Spot refreshed; leverage legs unchanged";
    stamp(signal, btc.observedAt, checkedAt, btc.sourceUrl, "PARTIAL");
    record("Coinbase BTC spot adapter", [12], "SUCCEEDED", "Spot updated; derivatives coverage remains partial.");
    updatedSignals.add(12);
  } else record("Coinbase BTC spot adapter", [12], "FAILED", "Prior verified observation preserved; no timestamp changed.");

  const fredNames = ["SOFR", "IORB", "BAMLC0A4CBBB", "BAMLH0A0HYM2", "BAA10Y"] as const;
  const fredResults = await Promise.allSettled(fredNames.map((series) => fetchFredSeries(series)));
  fredResults.forEach((result, index) => record(`FRED ${fredNames[index]} adapter`, fredNames[index] === "SOFR" || fredNames[index] === "IORB" ? [3] : [6], result.status === "fulfilled" ? "SUCCEEDED" : "FAILED", result.status === "fulfilled" ? `Checked observation ${result.value.observedAt.slice(0, 10)}.` : "Prior verified observation preserved; no timestamp changed."));
  const [sofr, iorb, bbb, hy, baa] = fredResults;
  if (sofr.status === "fulfilled" && iorb.status === "fulfilled") {
    const spreadBp = (sofr.value.value - iorb.value.value) * 100;
    const signal = next.signals.find((item) => item.signal_id === 3)!;
    signal.current_value = `SOFR ${sofr.value.value.toFixed(2)}% vs IORB ${iorb.value.value.toFixed(2)}% · ${spreadBp >= 0 ? "+" : ""}${spreadBp.toFixed(0)} bp`;
    signal.source = "FRED / NY Fed SOFR + Federal Reserve IORB"; signal.freshness = "CURRENT"; signal.coverage = "PARTIAL"; signal.status = "PARTIAL — NO YELLOW"; signal.state_vote = "One repo fact at most; two required";
    signal.explanation = "SOFR/IORB is refreshed. TGCR distribution, fails, facilities, and dealer/prime evidence remain incomplete, so funding cannot be certified green.";
    stamp(signal, [sofr.value.observedAt, iorb.value.observedAt].sort().at(-1)!, checkedAt, sofr.value.sourceUrl, "PARTIAL");
    next.b2.fast[1] = { condition: "Actual funding stress", state: "MISSING", nearest: `${spreadBp.toFixed(0)} bp SOFR–IORB; full two-fact funding gate incomplete` };
    next.what_changed.push({ kind: "neutral", text: "SOFR/IORB refreshed; complete funding-stress coverage is still missing." });
    updatedSignals.add(3);
  }
  if (bbb.status === "fulfilled" && hy.status === "fulfilled" && baa.status === "fulfilled") {
    const baa63 = historyChange(baa.value, 63); const bbb63 = historyChange(bbb.value, 63); const hy63 = historyChange(hy.value, 63);
    const red = baa63 >= 100 || (bbb63 >= 75 && hy63 >= 200); const yellow = baa63 >= 50; const confirm = bbb63 >= 40 || hy63 >= 100;
    const signal = next.signals.find((item) => item.signal_id === 6)!;
    signal.current_value = `BBB ${bbb.value.value.toFixed(2)}% · HY ${hy.value.value.toFixed(2)}% · Baa–10Y ${baa.value.value.toFixed(2)}%`;
    signal.source = "FRED / ICE BofA"; signal.freshness = "CURRENT"; signal.coverage = "FULL"; signal.status = red ? "RED" : yellow ? "YELLOW" : "CLEAR"; signal.state_vote = red ? "Broad-credit red" : yellow ? (confirm ? "Yellow + confirmer" : "Yellow without confirmer") : "No yellow";
    signal.explanation = `63-observation changes: Baa ${Number.isFinite(baa63) ? baa63.toFixed(0) : "unavailable"} bp, BBB ${Number.isFinite(bbb63) ? bbb63.toFixed(0) : "unavailable"} bp, HY ${Number.isFinite(hy63) ? hy63.toFixed(0) : "unavailable"} bp.`;
    stamp(signal, [bbb.value.observedAt, hy.value.observedAt, baa.value.observedAt].sort().at(-1)!, checkedAt, baa.value.sourceUrl, "AUTOMATED");
    next.what_changed.push({ kind: red || yellow ? "worse" : "neutral", text: red ? "Broad credit reached a red-equivalent threshold." : yellow ? "Broad credit reached its yellow threshold." : "Broad credit remains below its deterioration threshold." });
    updatedSignals.add(6);
  }

  const transition = applyCanonicalTransition(next);
  next.what_changed = [
    ...next.what_changed.slice(0, 4),
    ...(transition.changed ? [{ kind: "worse" as const, text: `Canonical transition confirmed through the ${transition.path} path.` }] : [{ kind: "neutral" as const, text: `No deterministic state change: ${next.state.code} remains controlling.` }]),
  ];
  const humanReview = collectorRegistry.filter((entry) => entry.currentRefreshMethod === "Human verification").length;
  const unavailable = collectorRegistry.filter((entry) => entry.currentRefreshMethod === "Not implemented").length + attempts.filter((attempt) => attempt.status === "UNAVAILABLE").length;
  next.refresh_report = {
    checked_at: checkedAt,
    succeeded: attempts.filter((attempt) => attempt.status === "SUCCEEDED").length,
    failed: attempts.filter((attempt) => attempt.status === "FAILED").length,
    unavailable,
    human_review: humanReview,
    unchanged: 14 - updatedSignals.size,
    attempts,
  };
  next.data_quality.live = next.signals.filter((signal) => signal.freshness === "LIVE").length;
  next.data_quality.current = next.signals.filter((signal) => signal.freshness === "CURRENT").length;
  next.data_quality.stale = next.signals.filter((signal) => signal.freshness === "STALE").length;
  next.data_quality.unknown = next.signals.filter((signal) => signal.freshness === "UNKNOWN").length;
  next.data_quality.manual = next.signals.filter((signal) => signal.freshness === "MANUAL").length;
  next.data_quality.coverage_pct = Math.round(next.signals.filter((signal) => signal.coverage === "FULL" && ["LIVE", "CURRENT"].includes(signal.freshness)).length / next.signals.length * 100);
  return next;
}

export async function GET() {
  try {
    let history = await rows();
    if (!history.length) { await insert(seedSnapshot, "seed-import"); history = await rows(); }
    const latest = JSON.parse(history[0].payload_json) as Snapshot;
    return Response.json({ schema_version: "conviction-engine/1.1", rules_version: "operating-model-v1.5", rules: canonicalRules, observations: latest.signals, state: latest.state, latest, history: history.map((row) => ({ id: row.id, snapshot_at: row.snapshot_at, previous_snapshot_at: row.previous_snapshot_at, trigger: row.trigger, created_at: row.created_at, snapshot: JSON.parse(row.payload_json) })) });
  } catch (error) {
    return Response.json({ latest: seedSnapshot, history: [], persistence: "unavailable", error: error instanceof Error ? error.message : "Unknown persistence error" });
  }
}

export async function POST() {
  try {
    const history = await rows(1);
    const previous = history.length ? JSON.parse(history[0].payload_json) as Snapshot : seedSnapshot;
    const next = await collect(previous);
    await insert(next, "manual-portable-refresh");
    return Response.json({ latest: next, changed: next.what_changed, report: next.refresh_report });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Refresh failed" }, { status: 500 });
  }
}
