"use client";

import { useEffect, useMemo, useState } from "react";
import { collectorFor, collectorRegistry } from "@/collectors/registry";
import type { Signal, Snapshot } from "@/data/canonical";
import { clearingClock, knownEvents } from "@/data/canonical";
import { IraPortfolioView, portfolioToConvictionPositions } from "@/components/IraPortfolio";
import { IraPositionDetail } from "@/components/IraPositionDetail";
import { TradeReviewView } from "@/components/TradeReview";
import type { PortfolioState, PortfolioPositionRecord } from "@/db/portfolio-store";
import { capitalPolicy, dataDebt, maniaPillars, researchInputs } from "@/data/cockpit";
import { importPortfolioFile } from "@/lib/portfolio-client";
import { iraViewMode } from "@/lib/ira-view-mode";
import type { HydrationStatus } from "@/lib/ira-view-mode";
import { useAppHydration } from "@/lib/use-app-hydration";
import { decidePosition, type PortfolioPosition } from "@/engine/conviction";
import type { RefreshReport } from "@/engine/evidence";
import { evaluateRetainedObservationStatus, effectiveExpiryAt } from "@/engine/evidence";
import type { HyperliquidApiResponse, HyperliquidPosition } from "@/data/hyperliquid";
import { PerpRiskConcentration } from "@/components/PerpRiskConcentration";
import { PerpsPerformanceSummary } from "@/components/PerpsPerformanceSummary";
import { buildPerpCollateralStressFromSnapshot } from "@/engine/perp-collateral-stress";
import { calculatePerpPortfolioRisk, calculatePerpPositionRisk, classifyPerpPositionRisk, classifyPerpProtectionRisk, classifyPerpTheme, formatStopAllocation, sortPerpPositions, totalDisplayedNotional, type PerpPositionRisk, type PerpSortDirection, type PerpSortKey } from "@/engine/perp-risk";

import { FinraMonthlyReview } from "@/components/FinraMonthlyReview";
import { normalizeManualEvidence, type ManualEvidenceEntry } from "@/manual-evidence/model";

type View = "home" | "regime" | "mania" | "conviction" | "ira" | "perps" | "trade-review" | "capital" | "data" | "research";
type EffectiveFreshness = "FRESH" | "AGING" | "STALE" | "UNKNOWN";
type HistoryItem = { id: number; snapshot_at: string; trigger: string; snapshot: Snapshot };

const GLOSSARY = [
  { term: "B1", name: "Risk-on with warnings", definition: "The boom remains investable, but specific warnings remove permission to add marginal or fragile risk. Stay invested in intact leaders and prepare the B2 sale plan." },
  { term: "B2", name: "Confirmed deterioration", definition: "A deterministic transition where a complete slow-distribution or fast-shock path activates staged portfolio monetization." },
  { term: "T0", name: "No transmission break", definition: "Stress has not spread through AI or private-credit channels strongly enough to qualify as a transmission event." },
  { term: "C-M", name: "Market liquidation", definition: "A sector or market liquidation can destroy concentrated wealth even if systemwide funding still functions." },
  { term: "C-S", name: "Systemic liquidation", definition: "Funding or credit stress has joined confirmed market-structure failure and observable forced flow." },
  { term: "Canonical", name: "Rule-confirmed", definition: "Produced by the frozen thresholds, source hierarchy, confirmation rules, vetoes, and hysteresis—not narrative judgment." },
  { term: "Fresh", name: "Current enough to use", definition: "The source was actually checked recently enough for its target cadence. It may count if its deterministic threshold is satisfied." },
  { term: "Aging", name: "Refresh soon", definition: "Still usable, but approaching its expiry boundary." },
  { term: "Stale", name: "Too old to confirm", definition: "The evidence is beyond its allowed window and cannot cast a positive vote." },
  { term: "Unknown", name: "No valid conclusion", definition: "Required evidence is missing, incomplete, or awaiting human verification. Unknown is not healthy." },
  { term: "qVWAP", name: "Quarterly volume-weighted price", definition: "A frozen split-adjusted daily OHLCV calculation. Failure requires a sequence across QQQ and SOXX—not one intraday break." },
  { term: "Transition gate", name: "Required regime evidence", definition: "A precise condition that must be satisfied before the engine may promote the macro state." },
  { term: "Position state", name: "Exact instrument health", definition: "Whether this strike, expiry, entry, leverage, sizing, and invalidation can survive the thesis window." },
  { term: "SWVXX", name: "One-way cash reserve", definition: "One-way permanent cash reserve. Household floor percentage is not set in Canon v1.5. It grows from realized winning profits and is not recycled into ordinary bull-market trades." },
  { term: "Current Risk", name: "Open-position stop-path P&L", definition: "Modeled P&L if the currently open position's live stops execute, measured from its entry. It excludes already-realized campaign P&L and unfilled adds." },
  { term: "Max Planned Risk", name: "Open position plus pending adds", definition: "Current open stop-path P&L plus the incremental P&L from live pending adds at their limit prices. This is defined book downside, not realized campaign P&L." },
  { term: "Giveback", name: "Giveback from mark", definition: "Account equity that would be surrendered from the current mark if modeled current and pending-order stop logic executes. Distinct from entry-to-stop risk." },
  { term: "Campaign Floor", name: "Cumulative campaign P&L at stops", definition: "Realized campaign P&L plus remaining modeled P&L if open-position and pending-order stops execute. This is historical campaign accounting, not live book downside." },
] as const;

const fmtTime = (iso?: string) => {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone: "America/New_York" }).format(new Date(iso));
};
const money = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
const moneyPrecise = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const pct = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
const quantity = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 5 }).format(value);
const toneFor = (value: string) => {
  const text = value.toLowerCase();
  if (text.includes("green") || text.includes("fresh") || text.includes("healthy") || text.includes("intact") || text.includes("permitted") || text.includes("active")) return "green";
  if (text.includes("amber") || text.includes("yellow") || text.includes("watch") || text.includes("aging") || text.includes("caution") || text.includes("selective")) return "amber";
  if (text.includes("red") || text.includes("fail") || text.includes("danger") || text.includes("broken") || text.includes("exit") || text.includes("prohibited")) return "red";
  if (text.includes("unknown") || text.includes("stale") || text.includes("missing") || text.includes("waiting") || text.includes("not implemented")) return "slate";
  if (text.includes("mania") || text.includes("specul")) return "purple";
  return "cyan";
};

function effectiveFreshness(signal: Signal, now: number): EffectiveFreshness {
  if (signal.freshness === "UNKNOWN" || signal.freshness === "MANUAL") return "UNKNOWN";
  const hasH10Timing = signal.signal_id === 2 && Boolean(signal.released_at && signal.available_at && signal.expires_at);
  if (signal.freshness === "STALE" && !hasH10Timing) return "STALE";
  const observed = signal.observed_at ?? signal.effective_at;
  const observedTime = new Date(observed).getTime();
  if (!Number.isFinite(observedTime)) return "UNKNOWN";
  const status = evaluateRetainedObservationStatus(signal, new Date(now).toISOString());
  if (status === "UNKNOWN") return "UNKNOWN";
  if (status === "STALE") return "STALE";
  const expiry = new Date(effectiveExpiryAt(signal)).getTime();
  const elapsed = now - observedTime;
  const window = expiry - observedTime;
  if (!(window > 0)) return "STALE";
  return elapsed > window * 0.7 ? "AGING" : "FRESH";
}

function Pill({ children, tone, title }: { children: React.ReactNode; tone?: string; title?: string }) {
  return <span className={`pill pill-${tone ?? toneFor(String(children))}`} title={title}>{children}</span>;
}

function InfoTerm({ term, children }: { term: string; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const item = GLOSSARY.find((entry) => entry.term.toLowerCase() === term.toLowerCase());
  if (!item) return <>{children ?? term}</>;
  return <span className={`info-term ${open ? "is-open" : ""}`}>
    <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{children ?? item.term}</button>
    <span className="term-popover" role="tooltip"><strong>{item.name}</strong><small>{item.term}</small>{item.definition}</span>
  </span>;
}

function GlossaryPanel({ onClose }: { onClose: () => void }) {
  return <div className="drawer-backdrop" onMouseDown={onClose} role="presentation"><aside className="drawer" onMouseDown={(event) => event.stopPropagation()} aria-label="Conviction Engine glossary">
    <button className="drawer-close" onClick={onClose} aria-label="Close glossary">×</button>
    <span className="eyebrow">PLAIN-LANGUAGE REFERENCE</span><h2>Glossary</h2>
    <p className="drawer-intro">The human conclusion is always primary. These definitions preserve exact traceability when you want it.</p>
    <div className="glossary-list">{GLOSSARY.map((item) => <article key={item.term}><div><strong>{item.name}</strong><span>{item.term}</span></div><p>{item.definition}</p></article>)}</div>
  </aside></div>;
}

function freshnessLabel(value: EffectiveFreshness) {
  return value === "FRESH" ? "Fresh" : value === "AGING" ? "Aging" : value === "STALE" ? "Stale" : "Unknown";
}

function gateLabel(state: string, freshness: EffectiveFreshness) {
  if (freshness === "STALE") return "Stale evidence";
  if (freshness === "UNKNOWN") return "Waiting for data";
  if (state === "SATISFIED") return "Confirmed";
  if (state === "WATCH") return "Watching";
  return "Not triggered";
}

function signalConclusion(signal: Signal) {
  const status = signal.status.toUpperCase();
  if (status.includes("RED")) return "Broken";
  if (status.includes("YELLOW") || status.includes("WATCH")) return "Watch";
  if (status.includes("CLEAR") || status.includes("INTACT") || status.includes("SCARCITY")) return "Healthy / intact";
  if (status.includes("STALE")) return "No current conclusion";
  if (status.includes("NONE")) return "Not triggered";
  return signal.status.replaceAll("—", " · ").toLowerCase().replace(/^./, (character) => character.toUpperCase());
}

function SignalDrawer({ signal, freshness, onClose }: { signal: Signal; freshness: EffectiveFreshness; onClose: () => void }) {
  const collector = collectorFor(signal.signal_id);
  return <div className="drawer-backdrop" onMouseDown={onClose} role="presentation"><aside className="drawer" onMouseDown={(event) => event.stopPropagation()} aria-label={`${signal.name} evidence`}>
    <button className="drawer-close" onClick={onClose} aria-label="Close signal details">×</button>
    <span className="eyebrow">SIGNAL {String(signal.signal_id).padStart(2, "0")} · {signal.domain}</span><h2>{signal.name}</h2>
    <div className="pill-row"><Pill>{signalConclusion(signal)}</Pill><Pill>{freshnessLabel(freshness)}</Pill><Pill>{collector.evidencePath.replaceAll("_", " ")}</Pill></div>
    {freshness !== "FRESH" && <div className="neutral-warning"><strong>No new positive confirmation.</strong> This evidence cannot promote a healthier state until it is checked again.</div>}
    <section className="drawer-section"><span className="label">Current conclusion</span><strong className="drawer-value">{signal.current_value}</strong><p>{signal.explanation}</p></section>
    <section className="drawer-section rule-box"><span className="label">Exact deterministic rule</span><p>{signal.threshold}</p></section>
    <dl className="metadata-grid">
      <div><dt>Target cadence</dt><dd>{collector.targetCadence}</dd></div><div><dt>Current refresh method</dt><dd>{collector.currentRefreshMethod}</dd></div>
      <div><dt>Observed</dt><dd>{fmtTime(signal.observed_at ?? signal.effective_at)}</dd></div><div><dt>Last actual check</dt><dd>{fmtTime(signal.checked_at ?? signal.retrieved_at)}</dd></div>
      <div><dt>Evidence expires</dt><dd>{fmtTime(signal.expires_at)}</dd></div><div><dt>Coverage</dt><dd>{collector.implementation}</dd></div>
      <div><dt>Source</dt><dd><a href={signal.source_url} target="_blank" rel="noreferrer">{signal.source} ↗</a></dd></div><div><dt>Engine vote</dt><dd>{signal.state_vote}</dd></div>
    </dl>
  </aside></div>;
}

function freshnessCounts(freshness: Map<number, EffectiveFreshness>) {
  return [...freshness.values()].reduce((counts, value) => ({ ...counts, [value]: counts[value] + 1 }), { FRESH: 0, AGING: 0, STALE: 0, UNKNOWN: 0 });
}

function PortfolioPolicy({ snapshot }: { snapshot: Snapshot }) {
  const b1 = snapshot.state.code === "B1";
  const deRisk = snapshot.state.code === "B2" || snapshot.state.code.startsWith("C");
  const headline = deRisk ? "MONETIZE · PROTECT LIQUIDITY" : b1 ? "RISK-ON · SELECTIVE ADDS" : "RISK-ON · ADD WITH EVIDENCE";
  const summary = deRisk ? "The macro override controls. Position-level conviction cannot justify waiting through a confirmed deterioration state." : "Stay invested in intact leaders. New risk is allowed only in highest-conviction setups with fresh evidence.";
  const rules = deRisk ? [
    { icon: "↓", title: "STAGED SALES", status: "ACTIVE", text: "Monetize while orderly liquidity still exists.", tone: "red" },
    { icon: "×", title: "NEW ADDS", status: "PROHIBITED", text: "Macro deterioration blocks position-level adds.", tone: "red" },
    { icon: "$", title: "PRESERVE", status: "ACTIVE", text: "Route proceeds through the capital waterfall.", tone: "green" },
  ] : [
    { icon: "✓", title: "STAY INVESTED", status: "ACTIVE", text: "Keep intact leaders.", tone: "green" },
    { icon: "+", title: "ADD SELECTIVELY", status: "PERMITTED", text: "Only highest-conviction setups with fresh evidence.", tone: "cyan" },
    { icon: "×", title: "AVOID MARGINAL RISK", status: "ACTIVE", text: "Avoid weak financing, poor structures, and fragile instruments.", tone: "amber" },
    { icon: "$", title: "SAVE PROFITS", status: "UNSET", text: "Move winning profit into the permanent reserve when household policy is set.", tone: "green" },
    { icon: "↗", title: "B2 PLAN", status: "NOT TRIGGERED", statusTitle: "Ready but not triggered", text: "Prepare the sale ladder; do not execute it early.", tone: "purple" },
  ];
  return <article className="policy-hero"><div className="policy-hero-heading"><div><span className="eyebrow">CURRENT PORTFOLIO POSTURE</span><h1>{headline}</h1></div><Pill tone={deRisk ? "red" : "green"}>{deRisk ? "Macro override" : "Portfolio-wide policy"}</Pill></div><p className="policy-summary">{summary}</p><div className="parallel-rules">{rules.map((rule) => <section key={rule.title} className={`policy-rule rule-${rule.tone}`}><div><span className={`rule-icon tone-${rule.tone}`}>{rule.icon}</span><Pill tone={rule.tone} title={"statusTitle" in rule ? String(rule.statusTitle) : undefined}>{rule.status}</Pill></div><h3>{rule.title}</h3><p>{rule.text}</p></section>)}</div></article>;
}

function HomeView({
  snapshot,
  freshness,
  go,
  portfolioStatus,
  portfolio,
  portfolioError,
  onRetryPortfolio,
  hyperliquidStatus,
  hyperliquid,
  hyperliquidError,
}: {
  snapshot: Snapshot;
  freshness: Map<number, EffectiveFreshness>;
  go: (view: View) => void;
  portfolioStatus: HydrationStatus;
  portfolio: PortfolioState | null;
  portfolioError: string | null;
  onRetryPortfolio: () => void;
  hyperliquidStatus: HydrationStatus;
  hyperliquid: HyperliquidApiResponse | null;
  hyperliquidError: string | null;
}) {
  const counts = freshnessCounts(freshness);
  const slowIds = [4, 7, 5];
  const slowConfirmed = snapshot.b2.slow.filter((gate, index) => gate.state === "SATISFIED" && freshness.get(slowIds[index]) === "FRESH").length;
  const fastConfirmed = (snapshot.b2.fast[0].state === "SATISFIED" && snapshot.b2.fast[1].state === "SATISFIED") || snapshot.b2.fast[2].state === "SATISFIED";
  const limited = counts.STALE + counts.UNKNOWN > 0;
  const iraMode = iraViewMode(portfolioStatus, portfolio, portfolioError);
  const iraPositions = portfolio?.positions.length ?? 0;
  const hlSnapshot = hyperliquid?.snapshot;

  return <section className="home-view">
    <div className="home-primary">
      <article className="regime-hero"><div className="card-heading"><span className="eyebrow">WHERE WE ARE</span><Pill tone="green">Risk permitted</Pill></div><h1>{snapshot.state.posture}</h1><InfoTerm term={snapshot.state.code}><span className="regime-code">{snapshot.state.code} · warnings present</span></InfoTerm><p>{snapshot.state.interpretation}</p><div className="regime-bottom"><span className="status-dot tone-amber"/><strong>Stable with warnings</strong><span>No rule-confirmed transition</span></div></article>
      <PortfolioPolicy snapshot={snapshot}/>
    </div>
    <div className="home-secondary">
      <article className="answer-card account-card"><div className="answer-heading"><span className="eyebrow">IRA HOLDINGS</span><Pill>{iraMode === "loading" ? "Loading" : iraMode === "error" ? "Unavailable" : iraMode === "empty" ? "Not imported" : "Imported"}</Pill></div>{iraMode === "loading" ? <><h2>Loading…</h2><p>Reading the last brokerage snapshot from server storage.</p></> : iraMode === "error" ? <><h2>Portfolio load failed</h2><p>{portfolioError ?? "Could not reach the portfolio store."}</p><button className="text-button" onClick={onRetryPortfolio}>Retry load →</button></> : iraMode === "empty" ? <><h2>No brokerage import yet</h2><p>Import Schwab holdings on the IRA tab when ready.</p><button className="text-button" onClick={() => go("ira")}>Open IRA →</button></> : <><h2>{iraPositions} position{iraPositions === 1 ? "" : "s"} · {money(portfolio?.portfolioNav)}</h2><p>Snapshot {fmtTime(portfolio?.sourceUpdatedAt ?? portfolio?.portfolioUpdatedAt)}</p><button className="text-button" onClick={() => go("ira")}>View IRA holdings →</button></>}{portfolioError && iraMode === "holdings" && <p className="section-intro">Load issue: {portfolioError}</p>}</article>
      <article className="answer-card account-card"><div className="answer-heading"><span className="eyebrow">PERPS ACCOUNT</span><Pill>{hyperliquidStatus === "loading" ? "Loading" : hyperliquidStatus === "error" ? "Unavailable" : !hyperliquid?.configured ? "Not configured" : hyperliquid.status ?? "Ready"}</Pill></div>{hyperliquidStatus === "loading" ? <><h2>Loading…</h2><p>Reading Hyperliquid account configuration and last snapshot.</p></> : hyperliquidStatus === "error" && !hlSnapshot ? <><h2>Account unavailable</h2><p>{hyperliquidError ?? hyperliquid?.error ?? "Hyperliquid did not return usable account data."}</p><button className="text-button" onClick={() => go("perps")}>View Perps →</button></> : !hyperliquid?.configured ? <><h2>Not configured</h2><p>Connect a public wallet address on the Perps tab.</p><button className="text-button" onClick={() => go("perps")}>View Perps →</button></> : !hlSnapshot ? <><h2>No snapshot yet</h2><p>{hyperliquidError ?? hyperliquid.error ?? "Hyperliquid has not returned a usable account snapshot."}</p><button className="text-button" onClick={() => go("perps")}>View Perps →</button></> : <><h2>{money(hlSnapshot.overview.accountValue)} · {hlSnapshot.overview.openPositions} open</h2><p>Refreshed {fmtTime(hlSnapshot.refreshedAt)}{hyperliquidError ? ` · ${hyperliquidError}` : ""}</p><button className="text-button" onClick={() => go("perps")}>View Perps →</button></>}</article>
      <article className="answer-card transition-card"><div className="answer-heading"><span className="eyebrow">WHAT CHANGES THE REGIME</span><Pill>Not confirmed</Pill></div><h2><InfoTerm term="B1">B1</InfoTerm> → <InfoTerm term="B2">B2</InfoTerm></h2><div className="transition-count"><strong>{slowConfirmed} / 3</strong><span>slow-path gates confirmed</span></div><div className="mini-gates">{snapshot.b2.slow.map((gate, index) => { const value = freshness.get(slowIds[index]) ?? "UNKNOWN"; return <div key={gate.condition}><span className={`status-dot tone-${toneFor(gateLabel(gate.state, value))}`}/><strong>{index === 0 ? "Equity structure" : index === 1 ? "Financing / fundamentals" : "Breadth / forced flow"}</strong><span>{gateLabel(gate.state, value)}</span></div>; })}</div><p>{fastConfirmed ? "Fast-shock path confirmed." : "Fast path also remains unconfirmed: coupled market/funding stress or a discrete forced-flow event is required."}</p><button className="text-button" onClick={() => go("regime")}>Open transition logic →</button></article>
      <article className={`answer-card evidence-summary ${limited ? "limited" : "strong"}`}><div className="answer-heading"><span className="eyebrow">EVIDENCE CONFIDENCE</span><Pill>{limited ? "Limited" : "Strong"}</Pill></div><h2>{limited ? "Evidence coverage is incomplete" : "Evidence coverage is adequate"}</h2><div className="health-strip"><i className="fresh" style={{ flex: counts.FRESH }}/><i className="aging" style={{ flex: counts.AGING }}/><i className="stale" style={{ flex: counts.STALE + counts.UNKNOWN }}/></div><dl className="count-grid"><div><dt>Fresh</dt><dd>{counts.FRESH}</dd></div><div><dt>Aging</dt><dd>{counts.AGING}</dd></div><div><dt>Stale</dt><dd>{counts.STALE}</dd></div><div><dt>Unknown</dt><dd>{counts.UNKNOWN}</dd></div></dl><p>{limited ? "Current thesis state is held. Missing or outdated evidence prevents stronger confirmation; it does not by itself indicate deterioration." : "Evidence is current enough to evaluate new confirmations."}</p><button className="text-button" onClick={() => go("data")}>See signal diagnostics →</button></article>
      <article className="answer-card changed-card"><div className="answer-heading"><span className="eyebrow">WHAT CHANGED</span><Pill>No state change</Pill></div><h2>Since the last verified snapshot</h2><div className="change-list">{snapshot.what_changed.slice(0, 4).map((change) => <div key={change.text}><span className={`delta delta-${change.kind}`}>{change.kind === "better" ? "↑" : change.kind === "worse" ? "↓" : "—"}</span><p>{change.text}</p></div>)}</div></article>
    </div>
  </section>;
}

function GateRow({ name, signal, gate, freshness }: { name: string; signal: Signal; gate: Snapshot["b2"]["slow"][number]; freshness: EffectiveFreshness }) {
  const label = gateLabel(gate.state, freshness);
  return <details className="gate-row"><summary><span className={`status-dot tone-${toneFor(label)}`}/><div><strong>{name}</strong><small>{gate.nearest}</small></div><Pill>{label}</Pill><b>＋</b></summary><div className="gate-detail"><section><span>Current evidence</span><strong>{signal.current_value}</strong></section><section><span>Exact rule</span><strong>{signal.threshold}</strong></section><section><span>What is still needed</span><strong>{freshness === "STALE" || freshness === "UNKNOWN" ? "A valid source check before this gate can count." : gate.nearest}</strong></section></div></details>;
}

function RegimeView({ snapshot, freshness, go }: { snapshot: Snapshot; freshness: Map<number, EffectiveFreshness>; go: (view: View) => void }) {
  const signal = (id: number) => snapshot.signals.find((item) => item.signal_id === id)!;
  const permissionState = snapshot.state.code === "A" || snapshot.state.code === "B1";
  const path = (title: string, condition: string, entries: Array<[number, string]>, gates: Snapshot["b2"]["slow"]) => <article className="panel path-card"><div className="card-heading"><div><span className="eyebrow">{condition}</span><h2>{title}</h2></div><Pill>{gates.filter((gate) => gate.state === "SATISFIED").length} confirmed</Pill></div><ol>{entries.map(([id, label], index) => <li key={id}><span>{index + 1}</span><div><strong>{label}</strong><small>{gates[index].nearest}</small></div><Pill>{gateLabel(gates[index].state, freshness.get(id) ?? "UNKNOWN")}</Pill></li>)}</ol></article>;
  return <section className="page-view"><div className="page-heading"><div><span className="eyebrow">PORTFOLIO-WIDE MACRO PERMISSION</span><h1>Conditions that force a regime change</h1><p>B1 remains risk-on. Selling begins only when a complete canonical path is confirmed; stale evidence never helps a gate pass.</p></div><div className="state-summary"><div><strong>Strongly risk-on</strong><span>{snapshot.state.code} · state held</span></div><Pill>Selective adds</Pill></div></div>
    {permissionState ? <div className="two-col regime-context"><article className="panel"><span className="eyebrow">WHY RISK IS STILL PERMITTED</span><ul>{snapshot.why_still_long.map((reason) => <li key={reason}>{reason}</li>)}</ul></article><article className="panel warning-panel"><span className="eyebrow">WHY B1 WARNINGS ARE ACTIVE</span><ul>{snapshot.why_b1.map((reason) => <li key={reason}>{reason}</li>)}</ul></article></div> : null}
    <div className="two-col path-overview">{path("Slow distribution", "ALL THREE REQUIRED", [[4, "QQQ/SOXX structure fails"], [7, "Financing or fundamentals break"], [5, "Breadth or forced flow confirms"]], snapshot.b2.slow)}{path("Fast shock", "MARKET + FUNDING, OR DISCRETE EVENT", [[2, "Yen and volatility shock"], [3, "Actual funding stress"], [9, "Discrete financing or margin event"]], snapshot.b2.fast)}</div>
    <div className="two-col gate-details"><article className="panel"><div className="card-heading"><div><span className="eyebrow">SLOW PATH · EXACT EVIDENCE</span><h2>Distribution gates</h2></div></div><GateRow name="Equity structure failure" signal={signal(4)} gate={snapshot.b2.slow[0]} freshness={freshness.get(4) ?? "UNKNOWN"}/><GateRow name="Financing or fundamental anchor" signal={signal(7)} gate={snapshot.b2.slow[1]} freshness={freshness.get(7) ?? "UNKNOWN"}/><GateRow name="Breadth or forced-flow confirmation" signal={signal(5)} gate={snapshot.b2.slow[2]} freshness={freshness.get(5) ?? "UNKNOWN"}/></article><article className="panel"><div className="card-heading"><div><span className="eyebrow">FAST PATH · EXACT EVIDENCE</span><h2>Shock gates</h2></div></div><GateRow name="Yen plus volatility shock" signal={signal(2)} gate={snapshot.b2.fast[0]} freshness={freshness.get(2) ?? "UNKNOWN"}/><GateRow name="Actual funding stress" signal={signal(3)} gate={snapshot.b2.fast[1]} freshness={freshness.get(3) ?? "UNKNOWN"}/><GateRow name="Discrete forced-flow event" signal={signal(9)} gate={snapshot.b2.fast[2]} freshness={freshness.get(9) ?? "UNKNOWN"}/></article></div>
    <div className="integrity-note"><div><strong>Full 14-signal board</strong><p>Source age, refresh method, coverage, exact thresholds, and engineering blockers live on Data.</p></div><button className="text-button" onClick={() => go("data")}>Open Data →</button></div>
  </section>;
}

function ManiaView() {
  return <section className="page-view"><div className="page-heading"><div><span className="eyebrow">SPECULATION AFFECTS PROFIT SAVING—NOT THE MACRO STATE</span><h1>When more winning profit becomes permanent</h1><p>Mania pillars and the cockpit ladder are reference-only. They cannot set a household saving rate without a Canon policy addendum. No rate is active.</p></div><div className="heat-summary"><span>HOUSEHOLD RATE</span><strong>UNSET</strong><small>Canon α not set · Mania unclassified</small></div></div>
    <div className="mania-policy"><article><span>NORMAL / UNCLASSIFIED</span><strong>25%</strong><small>Illustrative · not active</small></article><i>↓</i><article><span>MANIA BROADENING</span><strong>33%</strong><small>At least 3 of 5 eligible pillars</small></article><i>↓</i><article><span>LATE / EUPHORIC</span><strong>50%</strong><small>Euphoria plus distribution evidence</small></article><i>↓</i><article className="override"><span>B2 REGIME OVERRIDE</span><strong>SELL PLAN</strong><small>Active monetization replaces the ordinary ratchet</small></article></div>
    <div className="section-heading"><div><span className="eyebrow">CURRENT LIMIT</span><h2>Zero of five pillars have valid observations</h2></div><Pill>Unknown ≠ calm</Pill></div>
    <div className="mania-list compact">{maniaPillars.map((pillar, index) => { const source = researchInputs.find((item) => item.id === pillar.sourceId)!; return <details key={pillar.id}><summary><span>{index + 1}</span><strong>{pillar.label}</strong><Pill>Not implemented</Pill><b>＋</b></summary><div><p>{pillar.note}</p><dl><section><dt>Decision question</dt><dd>{source.decisionQuestion}</dd></section><section><dt>Candidate source</dt><dd><a href={source.sourceUrl} target="_blank" rel="noreferrer">{source.source} ↗</a></dd></section><section><dt>Target cadence</dt><dd>{source.cadence}</dd></section><section><dt>Main failure mode</dt><dd>{source.failureModes}</dd></section></dl></div></details>; })}</div>
    <div className="integrity-note"><div><strong>No score is safer than a fake score.</strong><p>No household saving rate is active. Cockpit percentages are illustrative until a Canon addendum sets household parameters.</p></div></div>
  </section>;
}

function ConvictionView({ snapshot, positions }: { snapshot: Snapshot; positions: PortfolioPosition[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(positions[0]?.id ?? null);
  const selected = positions.find((position) => position.id === selectedId) ?? positions[0] ?? null;
  const selectedDecision = selected ? decidePosition(selected, snapshot.state.code) : null;
  return <section className="page-view"><div className="page-heading"><div><span className="eyebrow">POSITION-SPECIFIC DECISIONS</span><h1>Action for each position</h1><p>The macro regime sets portfolio permission. Theme, asset, and exact instrument evidence determine the action for each holding.</p></div><div className="state-summary"><div><strong>Selective adds permitted</strong><span>{snapshot.state.code} macro permission</span></div><Pill>IRA imported · Perps read-only</Pill></div></div>
    {positions.length === 0 ? <div className="empty-state"><span className="eyebrow">NO CE-ENRICHED POSITIONS AVAILABLE</span><h2>Import IRA holdings to begin position review</h2><p>Hyperliquid positions now live in Perps as read-only account facts. They are deliberately excluded here until Theme, Asset, Position, and Action facts are separately maintained.</p></div> : <div className="decision-layout"><div className="matrix-wrap"><table className="matrix decision-table"><thead><tr><th>Position</th><th>Account</th><th>Thesis</th><th>Instrument</th><th>Macro permission</th><th>Action</th></tr></thead><tbody>{positions.map((position) => { const decision = decidePosition(position, snapshot.state.code); return <tr key={position.id} tabIndex={0} onClick={() => setSelectedId(position.id)} onKeyDown={(event) => { if (event.key === "Enter") setSelectedId(position.id); }} className={selected?.id === position.id ? "selected" : ""}><td><strong>{position.symbol}</strong><small>{position.instrument}</small></td><td>{position.account}</td><td>{position.themeState === "HEALTHY" || position.themeState === "STRENGTHENING" ? "Healthy" : position.themeState === "CAUTION" ? "Caution" : position.themeState === "FAILED" ? "Failed" : "Not evaluated"}</td><td>{position.positionState === "STRONG" || position.positionState === "HEALTHY" ? "Healthy" : position.positionState === "CAUTION" ? "Caution" : position.positionState === "FAILED" ? "Failed" : "Not evaluated"}</td><td>{decision.macroPermission}</td><td><strong className={`text-${decision.tone}`}>{decision.action}</strong></td></tr>; })}</tbody></table></div>{selected && selectedDecision && <aside className="position-detail"><span className="eyebrow">WHY {selected.symbol} IS {selectedDecision.action}</span><h2>{selected.symbol} · {selected.instrument}</h2><div className="decision-layers"><article><span>Macro environment</span><strong>{selectedDecision.macroPermission}</strong><p>The portfolio-wide regime controls what lower layers are allowed to do.</p></article><article><span>Theme</span><strong>{selected.themeState.toLowerCase()}</strong><p>{selected.theme || "No theme recorded."}</p></article><article><span>Asset</span><strong>{selected.assetState.toLowerCase()}</strong><p>The specific company or token is judged separately from the theme.</p></article><article><span>Exact position</span><strong>{selected.positionState.toLowerCase()}</strong><p>{selected.instrument}; evidence is {selected.evidenceFreshness.toLowerCase()}.</p></article></div><div className={`decision-result result-${selectedDecision.tone}`}><span>RESULT</span><strong>{selectedDecision.action}</strong>{selectedDecision.why.map((reason) => <p key={reason}>{reason}</p>)}</div><h3>Conditions that change this decision</h3><ul className="change-conditions">{selectedDecision.changes.map((change) => <li key={change.action}><strong>{change.action}</strong><span>{change.condition}</span></li>)}</ul></aside>}</div>}
    <details className="documentation"><summary><div><span className="eyebrow">EXPLANATORY DOCUMENTATION</span><h2>How Conviction decisions work</h2></div><b>＋</b></summary><div className="layer-definitions">{[{ t: "Macro", d: "Overall environment and portfolio-wide risk permission." }, { t: "Theme", d: "Health of the broader investment thesis." }, { t: "Asset", d: "Ability of the company or token to capture and finance the theme." }, { t: "Position", d: "Survival of the exact instrument through the thesis window." }, { t: "Action", d: "The current portfolio instruction." }].map((item) => <article key={item.t}><h3>{item.t}</h3><p>{item.d}</p></article>)}</div><p className="architecture-rule">Macro → Theme → Asset → Position → Action. B2/C always overrides position conviction.</p></details>
  </section>;
}

function orderSummary(position: HyperliquidPosition) {
  const orders = position.orders.filter((order) => order.kind === "STOP_LOSS" || order.kind === "TAKE_PROFIT");
  if (!orders.length) return "—";
  return orders.map((order) => {
    const label = order.kind === "STOP_LOSS" ? "SL" : "TP";
    const size = order.isPositionTpsl ? "remaining" : quantity(order.size);
    return `${label} ${size} @ ${moneyPrecise(order.triggerPrice ?? order.limitPrice)}`;
  }).join(" · ");
}

function signedMoney(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "-" : ""}${moneyPrecise(Math.abs(value))}`;
}

const RISK_TITLES = {
  current: "Modeled P&L if the currently open position's live stops execute, measured from its entry. Excludes realized campaign P&L and unfilled adds.",
  maxPlanned: "Current open stop-path P&L plus the incremental P&L from live pending adds at their limit prices. Excludes realized campaign P&L.",
  giveback: "Account equity that would be surrendered from the current mark if modeled current and pending-order stop logic executes.",
  floor: "Realized campaign P&L plus remaining modeled P&L if open-position and pending-order stops execute. Not live book downside.",
} as const;

function PerpLiveRiskCell({ risk }: { risk: PerpPositionRisk }) {
  const unavailableTitle = risk.campaign.limitation ?? risk.simulationLimitation ?? undefined;
  const positionRisk = risk.riskPctOfAccount === null ? null : classifyPerpPositionRisk(risk.riskPctOfAccount);
  if (risk.protection === "UNPROTECTED") {
    return <td className="perp-risk-col"><div className="perp-metric-stack"><strong className="perp-risk-unprotected" title={risk.simulationLimitation ?? undefined}>UNPROTECTED</strong><small className="text-red">CRITICAL</small></div></td>;
  }
  if (risk.protection === "UNKNOWN") {
    return <td className="perp-risk-col"><div className="perp-metric-stack"><strong className="perp-risk-unprotected" title={unavailableTitle}>STOP OUTCOME UNAVAILABLE</strong><small className="text-red">CRITICAL</small></div></td>;
  }
  const maxPlanned = risk.maxPlannedRiskPnl;
  const riskPct = risk.riskPctOfAccount;
  const givebackPct = risk.givebackPctOfAccount;
  const pending = risk.pendingIncrementalRiskPnl;
  const showPending = pending !== null && Math.abs(pending) > 1e-9;
  return <td className="perp-risk-col">
    <div className="perp-metric-stack">
      {positionRisk
        ? <span className={`pill pill-${positionRisk.colorToken}`} title={positionRisk.description}>{positionRisk.label}</span>
        : <span className="pill pill-slate">POSITION RISK UNAVAILABLE</span>}
      {maxPlanned === null ? (
        <>
          <strong className="perp-metric-primary" title={risk.simulationLimitation ?? undefined}>{risk.expectedStopPnl === null ? "unavailable" : signedMoney(risk.expectedStopPnl)}</strong>
          <small className="perp-metric-caption">Defined P/L</small>
        </>
      ) : maxPlanned > 0 ? (
        <>
          <strong className="perp-metric-primary text-green" title={RISK_TITLES.maxPlanned}>{signedMoney(maxPlanned)}</strong>
          <small className="perp-metric-caption">Profit locked</small>
        </>
      ) : (
        <>
          <strong className={`perp-metric-primary ${maxPlanned < 0 ? "text-red" : ""}`} title={RISK_TITLES.maxPlanned}>{signedMoney(maxPlanned)}{riskPct !== null ? ` · ${riskPct.toFixed(2)}% AV` : ""}</strong>
          <small className="perp-metric-caption">Position risk</small>
        </>
      )}
      {risk.givebackFromMark !== null && <small className="perp-metric-line" title={RISK_TITLES.giveback}>Giveback risk <strong className="text-red">{signedMoney(risk.givebackFromMark)}{givebackPct !== null ? ` · ${givebackPct.toFixed(2)}% AV` : ""}</strong></small>}
      {showPending && <small className="perp-metric-line" title={RISK_TITLES.maxPlanned}>Pending adds <strong>{signedMoney(pending!)}</strong></small>}
      {maxPlanned === null && <small className="perp-metric-line" title={risk.simulationLimitation ?? undefined}>Coverage <strong>{risk.coveragePct!.toFixed(0)}%{risk.protection === "PARTIAL" ? " · PARTIAL" : ""}</strong></small>}
    </div>
  </td>;
}

function PerpCampaignCell({ risk }: { risk: PerpPositionRisk }) {
  const floor = risk.netPnlAtStops;
  if (floor === null) {
    return <td className="perp-campaign-col"><div className="perp-metric-stack"><strong className="perp-metric-primary" title={risk.campaign.limitation ?? undefined}>Floor unavailable</strong><small className="perp-metric-caption">Campaign P&amp;L could not be reconstructed</small></div></td>;
  }
  return <td className="perp-campaign-col">
    <div className="perp-metric-stack">
      <strong className={`perp-metric-primary ${floor >= 0 ? "text-green" : "text-red"}`} title={RISK_TITLES.floor}>{signedMoney(floor)}{risk.campaignFloorPctOfAccount !== null ? ` · ${risk.campaignFloorPctOfAccount.toFixed(2)}% AV` : ""}</strong>
      <small className="perp-metric-caption">Campaign floor</small>
      {risk.campaign.realizedPnl !== null && <small className="perp-metric-line">Realized <strong>{signedMoney(risk.campaign.realizedPnl)}</strong></small>}
      {risk.currentCampaignPnlAtMark !== null && <small className="perp-metric-line">@ Mark <strong>{signedMoney(risk.currentCampaignPnlAtMark)}</strong></small>}
    </div>
  </td>;
}

function SortableHeader({ label, sortKey, activeKey, direction, onSort }: { label: string; sortKey: PerpSortKey; activeKey: PerpSortKey; direction: PerpSortDirection; onSort: (key: PerpSortKey) => void }) {
  const active = sortKey === activeKey;
  return <th aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}><button type="button" className="table-sort" onClick={() => onSort(sortKey)}>{label}<span aria-hidden="true">{active ? direction === "asc" ? "↑" : "↓" : "↕"}</span></button></th>;
}

function PnlSortableHeader({ activeKey, direction, onSort }: { activeKey: PerpSortKey; direction: PerpSortDirection; onSort: (key: PerpSortKey) => void }) {
  const arrow = (key: PerpSortKey) => activeKey === key ? direction === "asc" ? "↑" : "↓" : "↕";
  return <th aria-sort={activeKey === "pnl" || activeKey === "roe" ? (direction === "asc" ? "ascending" : "descending") : "none"}><span className="dual-table-sort"><button type="button" onClick={() => onSort("pnl")}>PNL {arrow("pnl")}</button><button type="button" onClick={() => onSort("roe")}>ROE % {arrow("roe")}</button></span></th>;
}

function HyperliquidConnect({ initialAddress, onConnect, connecting }: { initialAddress: string; onConnect: (address: string) => void; connecting: boolean }) {
  const [address, setAddress] = useState(initialAddress);
  return <form className="hyperliquid-connect" onSubmit={(event) => { event.preventDefault(); onConnect(address); }}><span className="eyebrow">PUBLIC ACCOUNT CONFIGURATION</span><h2>Hyperliquid not connected</h2><p>Enter only the public master wallet address. This dashboard never asks for a private key, seed phrase, API wallet, or trading authorization.</p><label><span>Public wallet address</span><input aria-label="Hyperliquid public wallet address" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="0x..." minLength={42} maxLength={42} required pattern="0x[a-fA-F0-9]{40}"/></label><button className="primary-button" type="submit" disabled={connecting}>{connecting ? "Connecting…" : "Connect"}</button></form>;
}

function HyperliquidPositionDetail({ position, status, refreshedAt, onClose, risk }: { position: HyperliquidPosition; status: string; refreshedAt: string; onClose: () => void; risk: PerpPositionRisk }) {
  const positionRisk = risk.riskPctOfAccount === null ? null : classifyPerpPositionRisk(risk.riskPctOfAccount);
  const fields: Array<[string, string]> = [
    ["Market", position.marketId], ["Account", position.accountName ?? position.accountAddress], ["Direction", position.side], ["Size", quantity(position.size)],
    ["Entry", moneyPrecise(position.entryPrice)], ["Mark", moneyPrecise(position.markPrice)], ["Position value", moneyPrecise(position.positionValue)], ["Unrealized P/L", moneyPrecise(position.unrealizedPnl)],
    ["Return on equity", pct(position.returnOnEquity ? position.returnOnEquity * 100 : position.returnOnEquity)], ["Leverage", position.leverage === null ? "—" : `${position.leverage}× ${position.marginMode ?? ""}`],
    ["Liquidation", moneyPrecise(position.liquidationPrice)], ["Distance to liquidation", pct(position.distanceToLiquidationPct)], ["Funding", position.funding === null ? "—" : `${position.funding.toFixed(6)} / interval`], ["Open interest", quantity(position.openInterest)],
  ];
  return <div className="drawer-backdrop" onMouseDown={onClose} role="presentation"><aside className="drawer hyperliquid-drawer" onMouseDown={(event) => event.stopPropagation()} aria-label={`${position.displaySymbol} Hyperliquid position`}><button className="drawer-close" onClick={onClose} aria-label="Close position detail">×</button><span className="eyebrow">HYPERLIQUID POSITION · READ ONLY</span><h2>{position.displaySymbol} · {position.side}</h2><div className="pill-row"><Pill tone={status === "LIVE" ? "green" : "amber"}>{status}</Pill><Pill>{position.dex || "Hyperliquid"}</Pill><Pill>Source: Hyperliquid</Pill></div><p className="drawer-intro">Current facts refreshed {fmtTime(refreshedAt)}. This is not a CE Theme, Asset, Position-state, or Action recommendation.</p><dl className="metadata-grid">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><section className="drawer-section"><span className="label">Position risk and giveback</span><div className="pill-row">{positionRisk ? <span className={`pill pill-${positionRisk.colorToken}`} title={positionRisk.description}>{positionRisk.label}</span> : <span className="pill pill-slate">POSITION RISK UNAVAILABLE</span>}</div><dl className="metadata-grid"><div><dt>Position risk</dt><dd>{risk.riskPctOfAccount === null ? "unavailable" : `${risk.riskPctOfAccount.toFixed(2)}% AV`}{risk.maxPlannedRiskPnl !== null ? ` · ${signedMoney(risk.maxPlannedRiskPnl)}` : ""}</dd></div><div><dt>Giveback risk</dt><dd>{risk.givebackPctOfAccount === null ? "unavailable" : `${risk.givebackPctOfAccount.toFixed(2)}% AV`}{risk.givebackFromMark !== null ? ` · ${signedMoney(risk.givebackFromMark)}` : ""}</dd></div></dl><p>Giveback is mark-to-stop equity that could be surrendered. It does not change the position-risk classification.</p></section><section className="drawer-section"><span className="label">Existing risk-management orders</span>{position.orders.length === 0 ? <p>No currently open orders were returned for this position.</p> : <div className="matrix-wrap"><table className="matrix compact-matrix"><thead><tr><th>Kind</th><th>Side</th><th>Price</th><th>Size</th><th>Condition</th></tr></thead><tbody>{position.orders.map((order) => <tr key={order.id}><td><Pill>{order.kind.replaceAll("_", " ")}{order.isPositionTpsl ? " · Position TP/SL" : ""}</Pill></td><td>{order.side}</td><td>{moneyPrecise(order.triggerPrice ?? order.limitPrice)}</td><td>{quantity(order.size)}</td><td>{order.triggerCondition ?? order.orderType ?? "—"}</td></tr>)}</tbody></table></div>}</section><section className="drawer-section"><span className="label">Recent relevant fills</span>{position.recentFills.length === 0 ? <p>No unambiguous recent fill was associated with this open market.</p> : <div className="matrix-wrap"><table className="matrix compact-matrix"><thead><tr><th>Time</th><th>Direction</th><th>Price</th><th>Size</th><th>Closed P/L</th><th>Fee</th></tr></thead><tbody>{position.recentFills.map((fill) => <tr key={fill.id}><td>{fmtTime(fill.timestamp ?? undefined)}</td><td>{fill.direction ?? fill.side}</td><td>{moneyPrecise(fill.price)}</td><td>{quantity(fill.size)}</td><td>{moneyPrecise(fill.closedPnl)}</td><td>{moneyPrecise(fill.fee)}</td></tr>)}</tbody></table></div>}</section><section className="drawer-section"><span className="label">CE architecture boundary</span><div className="rule-box"><p>Hyperliquid supplies account and market facts. The future deterministic action engine may enrich the same position identity with <strong>MACRO → THEME → ASSET → POSITION → ACTION</strong>; no such states are fabricated here.</p></div></section></aside></div>;
}

function PerpsView({ data, status, error, refreshing, onRefresh, onConnect, onOpenTradeReview }: { data: HyperliquidApiResponse | null; status: HydrationStatus; error: string | null; refreshing: boolean; onRefresh: () => void; onConnect: (address: string) => void; onOpenTradeReview: () => void }) {
  const [selected, setSelected] = useState<HyperliquidPosition | null>(null);
  const [sortKey, setSortKey] = useState<PerpSortKey>("value");
  const [sortDirection, setSortDirection] = useState<PerpSortDirection>("desc");
  if (status === "loading") return <section className="page-view"><div className="empty-state"><span className="eyebrow">HYPERLIQUID</span><h2>Loading read-only account data</h2><p>Fetching from the official public Info API.</p></div></section>;
  if (status === "error" && !data?.snapshot) return <section className="page-view"><div className="empty-state"><span className="eyebrow">HYPERLIQUID API UNAVAILABLE</span><h2>No account snapshot is available yet</h2><p>{error ?? data?.error ?? "The public Info API did not return usable account data."}</p><button className="primary-button" onClick={onRefresh} disabled={refreshing}>{refreshing ? "Retrying…" : "Retry"}</button></div></section>;
  if (!data) return <section className="page-view"><div className="empty-state"><span className="eyebrow">HYPERLIQUID API UNAVAILABLE</span><h2>No account snapshot is available yet</h2><p>{error ?? "The public Info API did not return usable account data."}</p><button className="primary-button" onClick={onRefresh} disabled={refreshing}>{refreshing ? "Retrying…" : "Retry"}</button></div></section>;
  if (!data.configured) return <section className="page-view"><HyperliquidConnect initialAddress="" onConnect={onConnect} connecting={refreshing}/></section>;
  if (!data.snapshot) return <section className="page-view"><div className="empty-state"><span className="eyebrow">HYPERLIQUID API UNAVAILABLE</span><h2>No account snapshot is available yet</h2><p>{data.error ?? "The public Info API did not return usable account data."}</p><button className="primary-button" onClick={onRefresh} disabled={refreshing}>{refreshing ? "Retrying…" : "Retry"}</button></div><HyperliquidConnect initialAddress={data.masterAddress ?? ""} onConnect={onConnect} connecting={refreshing}/></section>;
  const snapshot = data.snapshot;
  const accountSummaries = snapshot.accountSummaries ?? snapshot.accounts.map((account) => {
    const native = snapshot.accountStates.find((state) => state.accountId === account.id && !state.dex);
    return { accountId: account.id, abstractionMode: snapshot.overview.abstractionMode ?? "disabled", accountValue: native?.accountValue ?? 0, usdcBalance: snapshot.spotUsdc?.find((item) => item.accountId === account.id)?.total ?? 0, availableBalance: null, availableBalanceSource: null, totalNotional: native?.totalNotional ?? 0, totalMarginUsed: native?.totalMarginUsed ?? 0, maintenanceMarginUsed: native?.maintenanceMarginUsed ?? 0, withdrawable: native?.withdrawable ?? 0, openPositions: snapshot.positions.filter((position) => position.accountId === account.id).length };
  });
  const accountEquityById = new Map(accountSummaries.map((summary) => [summary.accountId, summary.accountValue]));
  const risks = new Map(snapshot.positions.map((position) => [position.id, calculatePerpPositionRisk(position, accountEquityById.get(position.accountId) ?? null)]));
  const portfolioRisk = calculatePerpPortfolioRisk(snapshot.positions, snapshot.overview.accountValue, accountEquityById);
  const collateralStress = buildPerpCollateralStressFromSnapshot(snapshot);
  const positions = sortPerpPositions(snapshot.positions, risks, sortKey, sortDirection);
  const displayedNotional = totalDisplayedNotional(snapshot.positions);
  const sort = (key: PerpSortKey) => {
    if (key === sortKey) setSortDirection((direction) => direction === "asc" ? "desc" : "asc");
    else {
      setSortKey(key);
      setSortDirection(key === "theme" ? "asc" : "desc");
    }
  };
  return <section className="page-view">
    <div className="page-heading compact"><div><span className="eyebrow">HYPERLIQUID · READ-ONLY</span><h1>Perps portfolio</h1><p>Live account equity, trading performance, open positions, and stop-defined risk. No execution controls are present.</p><small className="hyperliquid-source">Source: Hyperliquid · Last refreshed: {fmtTime(snapshot.refreshedAt)} · {data.configurationSource === "ENVIRONMENT" ? "Configured from local environment" : "Saved server-side"}</small></div><div className="perps-actions"><Pill tone={data.status === "LIVE" ? "green" : "amber"}>{data.status}</Pill><button className="refresh-button" onClick={onRefresh} disabled={refreshing}>{refreshing ? "Refreshing…" : "Refresh account"}</button></div></div>
    {data.status === "STALE" && <div className="refresh-message error"><strong>STALE / API UNAVAILABLE.</strong> {data.error} Showing the last successful snapshot from {fmtTime(snapshot.refreshedAt)}.</div>}
    <PerpsPerformanceSummary snapshot={snapshot} status={data.status} displayedNotional={displayedNotional} onOpenTradeReview={onOpenTradeReview}/>
    <div className="section-heading"><div><span className="eyebrow">OPEN POSITIONS</span><h2>Actual market facts and existing risk management</h2></div><Pill>{snapshot.positions.length} open</Pill></div>
    {snapshot.positions.length === 0 ? <div className="empty-state"><span className="eyebrow">NO OPEN PERP POSITIONS</span><h2>Hyperliquid returned no non-zero positions</h2><p>Account balances and open orders remain read-only facts; this view never substitutes examples.</p></div> : <>
    <div className="matrix-wrap">
      <table className="matrix hyperliquid-positions"><thead><tr><th>Market</th><th>Size</th><SortableHeader label="Position Value" sortKey="value" activeKey={sortKey} direction={sortDirection} onSort={sort}/><th>Entry Price</th><th>Mark Price</th><PnlSortableHeader activeKey={sortKey} direction={sortDirection} onSort={sort}/><th>Liq. Price</th><th>Margin</th><th>Funding</th><th>TP/SL</th><SortableHeader label="Theme" sortKey="theme" activeKey={sortKey} direction={sortDirection} onSort={sort}/><SortableHeader label="Risk" sortKey="risk" activeKey={sortKey} direction={sortDirection} onSort={sort}/><th className="perp-campaign-head" title={RISK_TITLES.floor}>Campaign</th></tr></thead><tbody>
        {positions.map((position) => {
          const risk = risks.get(position.id)!;
          const theme = classifyPerpTheme(position.displaySymbol);
          const positionRisk = risk.riskPctOfAccount === null ? null : classifyPerpPositionRisk(risk.riskPctOfAccount);
          const protectionRisk = classifyPerpProtectionRisk(risk);
          const rowRiskClass = protectionRisk === "NORMAL"
            ? positionRisk ? `perp-risk-${positionRisk.level.toLowerCase()}` : ""
            : `perp-risk-${protectionRisk.toLowerCase()}`;
          return <tr key={position.id} className={rowRiskClass} tabIndex={0} onClick={() => setSelected(position)} onKeyDown={(event) => { if (event.key === "Enter") setSelected(position); }}>
            <td><strong>{position.displaySymbol}</strong><small>{position.marketId}</small></td>
            <td><Pill tone={position.side === "LONG" ? "green" : "red"}>{position.side}</Pill><small>{quantity(position.size)}</small></td>
            <td>{moneyPrecise(position.positionValue)}</td>
            <td>{moneyPrecise(position.entryPrice)}</td>
            <td>{moneyPrecise(position.markPrice)}</td>
            <td className={position.unrealizedPnl !== null && position.unrealizedPnl >= 0 ? "text-green" : "text-red"}>{moneyPrecise(position.unrealizedPnl)}<small>{pct(position.returnOnEquity === null ? null : position.returnOnEquity * 100)} ROE</small></td>
            <td>{moneyPrecise(position.liquidationPrice)}<small>{pct(position.distanceToLiquidationPct)} away</small></td>
            <td>{moneyPrecise(position.marginUsed)}<small>{position.leverage === null ? "" : `${position.leverage}× · `}{position.marginMode ? position.marginMode.replace(/^./, (character) => character.toUpperCase()) : "—"}</small></td>
            <td>{position.fundingSinceOpen === null ? "—" : signedMoney(position.fundingSinceOpen)}<small>since open{position.funding === null ? "" : ` · ${position.funding.toFixed(6)} rate`}</small></td>
            <td>{orderSummary(position)}<small>{formatStopAllocation(risk, position.size)}</small></td>
            <td>{theme}</td>
            <PerpLiveRiskCell risk={risk} />
            <PerpCampaignCell risk={risk} />
          </tr>;
        })}
      </tbody></table>
    </div>
      <PerpRiskConcentration risk={portfolioRisk} collateralStress={collateralStress} />
    </>}
    <div className="section-heading"><div><span className="eyebrow">ACCOUNT BREAKDOWN</span><h2>USDC equity and perp positions by account</h2></div><span>Builder DEX cash and non-USDC spot tokens are excluded.</span></div>
    <div className="matrix-wrap"><table className="matrix compact-matrix"><thead><tr><th>Account</th><th>Account value</th><th>USDC</th><th>Available</th><th>Notional</th><th>Maintenance margin</th><th>Open positions</th><th>Perp day P/L</th></tr></thead><tbody>{accountSummaries.map((summary) => { const account = snapshot.accounts.find((item) => item.id === summary.accountId); return <tr key={summary.accountId}><td>{account?.name ?? account?.address ?? summary.accountId}</td><td>{money(summary.accountValue)}</td><td>{money(summary.usdcBalance)}</td><td>{summary.availableBalance == null ? "—" : money(summary.availableBalance)}</td><td>{money(summary.totalNotional)}</td><td>{money(summary.maintenanceMarginUsed)}</td><td>{summary.openPositions}</td><td>{money(snapshot.histories[summary.accountId]?.perpDayPnl)}</td></tr>; })}</tbody></table></div>
    {snapshot.diagnostics.skippedRequests.length > 0 && <details className="documentation"><summary><div><span className="eyebrow">PARTIAL-REFRESH DIAGNOSTICS</span><h2>Some supplemental data was unavailable</h2></div><b>＋</b></summary><div className="manual-body"><p>Basic account state was usable. The following optional public-data calls were skipped; no valid cached data was overwritten.</p><ul>{snapshot.diagnostics.skippedRequests.map((item, index) => <li key={`${item}:${index}`}>{item}</li>)}</ul></div></details>}
    {selected && <HyperliquidPositionDetail position={selected} risk={risks.get(selected.id)!} status={data.status ?? "STALE"} refreshedAt={snapshot.refreshedAt} onClose={() => setSelected(null)}/>}
  </section>;
}

function CapitalView({ swvxx, setSwvxx, importedSwvxxPct }: { swvxx: string; setSwvxx: (value: string) => void; importedSwvxxPct?: number | null }) {
  const current = swvxx === "" ? null : Number(swvxx);
  const valid = current !== null && Number.isFinite(current);
  return <section className="page-view"><div className="page-heading"><div><span className="eyebrow">PERMANENT CAPITAL POLICY</span><h1>Protect gains without abandoning upside</h1><p>Track your SWVXX allocation here. Household profit-saving α and floor targets are not set in Canon v1.5.</p></div><div className="policy-lock"><span>HOUSEHOLD SAVING RATE</span><strong>UNSET</strong><small>Canon α not set</small></div></div><div className="reserve-control"><div><span className="eyebrow">CURRENT SWVXX ALLOCATION</span><h2><InfoTerm term="SWVXX">One-way cash reserve</InfoTerm></h2><p>Manual override is authoritative. Imported brokerage SWVXX allocation is shown separately when available.</p>{importedSwvxxPct != null && <p className="section-intro">Imported SWVXX allocation from last brokerage snapshot: <strong>{importedSwvxxPct.toFixed(2)}%</strong></p>}</div><label><span>Current SWVXX</span><div><input aria-label="Current SWVXX percentage" type="number" min="0" max="100" step="0.1" placeholder="18.4" value={swvxx} onChange={(event) => setSwvxx(event.target.value)}/><b>%</b></div><small>of portfolio</small></label><div className="reserve-math"><article><span>Illustrative cockpit reference</span><strong>15% · not Canon</strong></article><article><span>Entered allocation</span><strong>{valid ? `${current.toFixed(1)}%` : "Not entered"}</strong></article><article><span>Imported allocation</span><strong>{importedSwvxxPct != null ? `${importedSwvxxPct.toFixed(1)}%` : "—"}</strong></article></div></div><div className="section-heading"><div><span className="eyebrow">SAVE PROFITS</span><h2>Illustrative profit split (not household policy)</h2></div></div><p className="section-intro">ILLUSTRATIVE EXAMPLE · not account data</p><div className="profit-explainer"><article><span>Trade cost returned</span><strong>$500</strong><small>Remains deployable</small></article><i>＋</i><article><span>Realized profit</span><strong>$1,000</strong><small>Illustrative sweep rate</small></article><i>→</i><article className="saved"><span>Save permanently</span><strong>$250</strong><small>Move to SWVXX</small></article><i>＋</i><article><span>Available to rotate</span><strong>$1,250</strong><small>Principal + remaining profit</small></article></div><div className="section-heading"><div><span className="eyebrow">CAPITAL RATCHET</span><h2>Save more as speculation matures</h2></div><span>B2 is a separate monetization override</span></div><div className="policy-ladder">{capitalPolicy.map((policy, index) => <article className={index === 3 ? "override" : ""} key={policy.band}><span>{index === 0 ? "ILLUSTRATIVE BASE" : index === 1 ? "MANIA" : index === 2 ? "LATE MANIA" : "B2 / EXIT MODE"}</span><strong>{policy.sweep}</strong><p>{policy.trigger.replaceAll("A/B1", "Risk-on").replaceAll("B2/C", "Confirmed deterioration")}</p><small>{index === 0 ? "Not active — α unset" : "Cockpit example · not Canon"}</small></article>)}</div></section>;
}

const today = () => new Date().toISOString().slice(0, 10);
const reviewDate = () => new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
const newEvidence = (): ManualEvidenceEntry => ({ id: "", signalId: 9, signalName: "Warehouse / revolver terms", sourceUrl: "", observationDate: today(), checkedDate: today(), conclusion: "UNCLEAR", supportingFact: "", evidenceStatus: "CURRENT", reviewDate: reviewDate(), notes: "", verificationStatus: "DRAFT" });

function ManualEvidenceInbox({ signals, entries, setEntries }: { signals: Signal[]; entries: ManualEvidenceEntry[]; setEntries: (entries: ManualEvidenceEntry[]) => void }) {
  const [draft, setDraft] = useState<ManualEvidenceEntry>(newEvidence());
  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const selected = signals.find((signal) => signal.signal_id === draft.signalId)!;
    const entry = { ...draft, id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`, signalName: selected.name };
    normalizeManualEvidence(entry);
    setEntries([entry, ...entries]); setDraft(newEvidence());
  };
  return <details className="input-panel manual-inbox"><summary><div><span className="eyebrow">HUMAN-VERIFIED EVIDENCE</span><h2>Manual Evidence Inbox</h2></div><div className="summary-actions"><Pill>{entries.length} entries</Pill><b>＋</b></div></summary><div className="manual-body"><p className="section-intro">Private-credit events, facility amendments, compute renewals, and intervention evidence belong here when automation would be weaker than a sourced human check.</p><form className="evidence-form" onSubmit={add}><label><span>Signal</span><select value={draft.signalId} onChange={(event) => { const signalId = Number(event.target.value); const selected = signals.find((signal) => signal.signal_id === signalId)!; setDraft({ ...draft, signalId, signalName: selected.name }); }}>{signals.map((signal) => <option key={signal.signal_id} value={signal.signal_id}>{signal.signal_id}. {signal.name}</option>)}</select></label><label><span>Source URL</span><input type="url" required value={draft.sourceUrl} onChange={(event) => setDraft({ ...draft, sourceUrl: event.target.value })} placeholder="https://www.sec.gov/..."/></label><label><span>Observation date</span><input type="date" required value={draft.observationDate} onChange={(event) => setDraft({ ...draft, observationDate: event.target.value })}/></label><label><span>Checked date</span><input type="date" required value={draft.checkedDate} onChange={(event) => setDraft({ ...draft, checkedDate: event.target.value })}/></label><label><span>Human conclusion</span><select value={draft.conclusion} onChange={(event) => setDraft({ ...draft, conclusion: event.target.value as ManualEvidenceEntry["conclusion"] })}><option value="NO_EVENT">No qualifying event found</option><option value="WATCH">Watch</option><option value="THRESHOLD_MET">Threshold met</option><option value="UNCLEAR">Unclear</option></select></label><label><span>Evidence status</span><select value={draft.evidenceStatus} onChange={(event) => setDraft({ ...draft, evidenceStatus: event.target.value as ManualEvidenceEntry["evidenceStatus"] })}><option>CURRENT</option><option>STALE</option><option>UNKNOWN</option></select></label><label className="wide"><span>Exact supporting fact</span><textarea required value={draft.supportingFact} onChange={(event) => setDraft({ ...draft, supportingFact: event.target.value })} placeholder="Record the specific sourced fact—never infer calm from silence."/></label><label><span>Automatic review date</span><input type="date" required value={draft.reviewDate} onChange={(event) => setDraft({ ...draft, reviewDate: event.target.value })}/></label><label><span>Verification</span><select value={draft.verificationStatus} onChange={(event) => setDraft({ ...draft, verificationStatus: event.target.value as ManualEvidenceEntry["verificationStatus"] })}><option>DRAFT</option><option>VERIFIED</option></select></label><label className="wide"><span>Notes</span><textarea value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })}/></label><button className="primary-button" type="submit">Save evidence entry</button></form><div className="manual-entries">{entries.length === 0 ? <div className="empty-inline"><strong>No manual evidence recorded on this device.</strong><span>A blank inbox is unknown—not proof that no event occurred.</span></div> : entries.map((entry) => { const normalized = normalizeManualEvidence(entry); return <article key={entry.id}><div><strong>{entry.signalName}</strong><Pill>{entry.verificationStatus}</Pill></div><p>{entry.supportingFact}</p><dl><div><dt>Observed</dt><dd>{fmtTime(normalized.observed_at)}</dd></div><div><dt>Checked</dt><dd>{fmtTime(normalized.checked_at)}</dd></div><div><dt>Review by</dt><dd>{fmtTime(normalized.expires_at)}</dd></div><div><dt>Conclusion</dt><dd>{entry.conclusion.replaceAll("_", " ").toLowerCase()}</dd></div></dl><a href={entry.sourceUrl} target="_blank" rel="noreferrer">Open source ↗</a><button className="danger-link" onClick={() => setEntries(entries.filter((item) => item.id !== entry.id))}>Remove</button></article>; })}</div></div></details>;
}

function RefreshReportCard({ report }: { report: RefreshReport }) {
  const manual = report.manual_evidence;
  return <article className="refresh-report"><div><span className="eyebrow">LAST MANUAL REFRESH</span><h2>Partial refresh report</h2><p>{fmtTime(report.checked_at)}</p></div><dl><div><dt>Succeeded</dt><dd>{report.succeeded}</dd></div><div><dt>Failed</dt><dd>{report.failed}</dd></div><div><dt>Unavailable</dt><dd>{report.unavailable}</dd></div><div><dt>Human review</dt><dd>{report.human_review}</dd></div><div><dt>Signals unchanged</dt><dd>{report.unchanged}</dd></div></dl>{manual && <p className="section-intro">Verified evidence: {manual.applied} applied · {manual.skipped_stale_or_older} skipped as stale or older · {manual.awaiting_verification} awaiting verification.</p>}{manual?.details.length ? <ul>{manual.details.map((detail) => <li key={detail}>{detail}</li>)}</ul> : null}<details><summary>Collector-by-collector record</summary><ul>{report.attempts.map((attempt, index) => <li key={`${attempt.collector}-${index}`}><Pill>{attempt.status}</Pill><strong>{attempt.collector}</strong><span>{attempt.detail}</span></li>)}</ul></details></article>;
}

function DataView({ snapshot, freshness, openSignal, manualEntries, setManualEntries, go }: { snapshot: Snapshot; freshness: Map<number, EffectiveFreshness>; openSignal: (signal: Signal) => void; manualEntries: ManualEvidenceEntry[]; setManualEntries: (entries: ManualEvidenceEntry[]) => void; go: (view: View) => void }) {
  const counts = freshnessCounts(freshness); const limited = counts.STALE + counts.UNKNOWN > 0;
  const limitations = [
    freshness.get(4) !== "FRESH" ? "Quarterly-VWAP structure needs a successful current calculation." : null,
    freshness.get(5) !== "FRESH" ? "Breadth confirmation needs a successful current calculation." : null,
    "Repo funding remains partial: facilities, fails, TGCR distribution, and dealer/prime evidence are incomplete.",
    `${collectorRegistry.filter((entry) => entry.currentRefreshMethod === "Human verification").length} signals intentionally require human verification.`,
  ].filter(Boolean) as string[];
  return <section className="page-view"><div className="page-heading"><div><span className="eyebrow">CURRENT CONFIDENCE LIMITS</span><h1>Evidence health</h1><p>Target cadence is separated from actual refresh behavior. Nothing on this Site runs hourly in the background. Brokerage holdings are imported on the <button className="text-button inline-link" onClick={() => go("ira")}>IRA tab →</button></p></div><div className={`quality-summary ${limited ? "limited" : "strong"}`}><span>EVIDENCE QUALITY</span><strong>{limited ? "LIMITED" : "STRONG"}</strong><small>{counts.FRESH} fresh · {counts.AGING} aging · {counts.STALE} stale · {counts.UNKNOWN} unknown</small></div></div>
    <div className="data-summary"><article><span className="eyebrow">CURRENT LIMITS</span><ul>{limitations.map((limit) => <li key={limit}>{limit}</li>)}</ul></article><article><span className="eyebrow">STATE CONSEQUENCE</span><strong>Current {snapshot.state.code} state is held.</strong><p>Incomplete evidence cannot confirm B2 and cannot certify improvement. It casts no positive vote.</p></article></div>
    {snapshot.refresh_report && <RefreshReportCard report={snapshot.refresh_report}/>}<FinraMonthlyReview snapshot={snapshot} entries={manualEntries} setEntries={setManualEntries}/><ManualEvidenceInbox signals={snapshot.signals} entries={manualEntries} setEntries={setManualEntries}/>
    <div className="section-heading"><div><span className="eyebrow">COMPLETE DIAGNOSTIC TABLE</span><h2>Every signal, source check, and implementation path</h2></div><span>Select a row for the exact rule</span></div><div className="matrix-wrap"><table className="matrix data-table"><thead><tr><th>Input</th><th>Conclusion</th><th>Evidence age</th><th>Observed</th><th>Last actual check</th><th>Expires</th><th>Target cadence</th><th>Current refresh method</th><th>Coverage</th></tr></thead><tbody>{snapshot.signals.map((signal) => { const value = freshness.get(signal.signal_id) ?? "UNKNOWN"; const collector = collectorFor(signal.signal_id); return <tr key={signal.signal_id} onClick={() => openSignal(signal)} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter") openSignal(signal); }}><td><strong>{String(signal.signal_id).padStart(2, "0")} · {signal.name}</strong><small>{signal.domain}</small></td><td><Pill>{signalConclusion(signal)}</Pill></td><td><Pill>{freshnessLabel(value)}</Pill></td><td>{fmtTime(signal.observed_at ?? signal.effective_at)}</td><td>{fmtTime(signal.checked_at ?? signal.retrieved_at)}</td><td>{fmtTime(signal.expires_at)}</td><td>{collector.targetCadence}</td><td>{collector.currentRefreshMethod}</td><td><Pill>{collector.evidencePath.replaceAll("_", " ")}</Pill><small>{collector.implementation}</small></td></tr>; })}</tbody></table></div>
    <details className="documentation"><summary><div><span className="eyebrow">IMPLEMENTATION BACKLOG</span><h2>What data work is worth doing next</h2></div><b>＋</b></summary><div className="debt-list">{dataDebt.map((item) => <article key={item.rank}><span>{String(item.rank).padStart(2, "0")}</span><div><strong>{item.feed}</strong><p>{item.why}</p><small>Next: {item.next}</small></div><Pill>{item.category.replace("AUTOMATED", "Automated").replace("SEMI-AUTO", "Semi-automated")}</Pill><b>{item.score}</b></article>)}</div></details>
  </section>;
}

function ResearchView({ snapshot, history }: { snapshot: Snapshot; history: HistoryItem[] }) {
  const items = history.length ? history : [{ id: 0, snapshot_at: snapshot.snapshot_at, trigger: "seed", snapshot }];
  const thesisSources = [
    { claim: "Runnable leverage is extreme, but vulnerability alone cannot trigger an unwind.", source: "FINRA Margin Statistics", url: "https://www.finra.org/rules-guidance/key-topics/margin-accounts/margin-statistics" },
    { claim: "Broad funding and bank-capital evidence still delay the systemic-break thesis.", source: "Federal Reserve Financial Stability Report", url: "https://www.federalreserve.gov/publications/financial-stability-report.htm" },
    { claim: "Yen-funded leverage and nonbank amplification can compress the exit window.", source: "BIS Quarterly Review", url: "https://www.bis.org/publ/qtrpdf/r_qt2409.pdf" },
    { claim: "AI economic clearing is a 2026–32 contract and refinancing process—not a 2029 crash date.", source: "Canonical Operating Model v1.5", url: "https://www.federalreserve.gov/econres/notes/feds-notes/the-ai-buildout-and-the-economy-publicly-available-data-to-assess-ais-impact-20260717.html" },
  ];
  return <section className="page-view"><div className="page-heading"><div><span className="eyebrow">THESIS · SOURCES · HISTORY</span><h1>Research library</h1><p>Deep evidence stays accessible and traceable here. Home receives only the resulting state, policy, changes, transition risk, and evidence limits.</p></div><Pill>Canonical v1.5</Pill></div><details className="research-section" open><summary><div><span className="eyebrow">CURRENT THESIS IN HUMAN LANGUAGE</span><h2>Supported, narrowed, and still risk-on</h2></div><b>＋</b></summary><div className="thesis-summary"><article><span>BASE PATH</span><strong>Further melt-up or rolling transition</strong><p>There is no confirmed broad unwind. B1 means prepare without selling intact leaders.</p></article><article><span>PRIMARY FAILURE PATH</span><strong>Funding shock before slow credit clearing</strong><p>Yen, volatility, or an AI financing disappointment could force selling through runnable leverage.</p></article><article><span>LONGER CLOCK</span><strong>2028–30 economic clearing</strong><p>Customer resets, refinancing, residual values, and operating proof matter. The calendar itself casts zero votes.</p></article><article><span>PORTFOLIO IMPLICATION</span><strong>Concentrate payoff—not callability</strong><p>Right-tail risk is permitted; forced-liquidation structures are not the preferred architecture.</p></article></div><div className="source-cards">{thesisSources.map((item) => <article key={item.claim}><p>{item.claim}</p><a href={item.url} target="_blank" rel="noreferrer">{item.source} ↗</a></article>)}</div></details>
    <details className="research-section"><summary><div><span className="eyebrow">SOURCE ASSESSMENT</span><h2>Candidate inputs and research decisions</h2></div><b>＋</b></summary><div className="matrix-wrap flat"><table className="matrix research-table"><thead><tr><th>Input / question</th><th>Timing</th><th>Source</th><th>Target cadence</th><th>Cost</th><th>Automation</th><th>History / failure modes</th><th>System role</th><th>Decision</th></tr></thead><tbody>{researchInputs.map((input) => <tr key={input.id}><td><strong>{input.name}</strong><small>{input.decisionQuestion}</small></td><td>{input.timing.toLowerCase()}</td><td><a href={input.sourceUrl} target="_blank" rel="noreferrer">{input.source} ↗</a></td><td>{input.cadence}</td><td>{input.cost}</td><td><Pill>{input.automation}</Pill></td><td>{input.history}<small>{input.failureModes}</small></td><td><Pill>{input.systemRole}</Pill></td><td><Pill>{input.disposition}</Pill></td></tr>)}</tbody></table></div></details>
    <details className="research-section"><summary><div><span className="eyebrow">CALENDAR FIREWALL</span><h2>AI economic-clearing clock</h2></div><b>＋</b></summary><div className="clock-grid">{clearingClock.map((item) => <article className={item.active ? "active" : ""} key={item.dates + item.phase}><span>{item.dates}</span><Pill>{item.active ? "Active window" : "Forward window"}</Pill><h3>{item.phase}</h3><p>{item.tests}</p></article>)}</div><div className="event-list">{knownEvents.map((event) => <div key={event.date}><span>{event.date}</span><Pill>{event.type}</Pill><strong>{event.title}</strong><Pill>{event.status}</Pill></div>)}</div></details>
    <details className="research-section"><summary><div><span className="eyebrow">APPEND-ONLY DECISION LOG</span><h2>State and evidence history</h2></div><b>＋</b></summary><div className="history-list">{items.map((item, index) => <article key={item.id}><span className="history-dot"/><div><small>{fmtTime(item.snapshot_at)} · {item.trigger.replaceAll("-", " ")}</small><h3>{item.snapshot.state.posture}</h3><span className="internal-code">{item.snapshot.state.code}</span><p>{item.snapshot.state.interpretation}</p></div>{index === 0 && <Pill>Current record</Pill>}</article>)}</div></details>
    <details className="research-section"><summary><div><span className="eyebrow">PORTABLE ARCHITECTURE</span><h2>What moves cleanly to Linux</h2></div><b>＋</b></summary><div className="portable-grid"><article><strong>Collectors</strong><p>Provider adapters fetch and normalize public data. A future systemd timer calls them; the engine does not know the scheduler.</p></article><article><strong>Calculators</strong><p>Quarterly VWAP and breadth are pure functions with deterministic reason codes.</p></article><article><strong>Engine</strong><p>Canonical macro and conviction precedence stay outside UI components and never require an LLM.</p></article><article><strong>Storage</strong><p>Snapshots are portable JSON. D1 is the current adapter, not a policy dependency.</p></article><article><strong>Manual evidence</strong><p>Human-verified entries normalize to the same observed, checked, expires, source, and status fields.</p></article><article><strong>Remaining coupling</strong><p>D1 persistence, the manual refresh HTTP route, and device-local forms will need local storage adapters during export.</p></article></div></details>
  </section>;
}

export default function Dashboard({ initialSnapshot }: { initialSnapshot: Snapshot }) {
  const [view, setView] = useState<View>("home");
  const [selectedSignal, setSelectedSignal] = useState<Signal | null>(null);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const [selectedIraPosition, setSelectedIraPosition] = useState<PortfolioPositionRecord | null>(null);
  const [portfolioImporting, setPortfolioImporting] = useState(false);
  const [portfolioImportMessage, setPortfolioImportMessage] = useState<string | null>(null);
  const [portfolioImportError, setPortfolioImportError] = useState<string | null>(null);

  const hydration = useAppHydration(initialSnapshot);
  const {
    snapshot,
    history,
    referenceTime,
    snapshotError,
    refreshSnapshots,
    swvxx,
    setSwvxx,
    manualEntries,
    setManualEntries,
    stateError,
    portfolio,
    portfolioStatus,
    portfolioError,
    retryPortfolio,
    replacePortfolio,
    hyperliquid,
    hyperliquidStatus,
    hyperliquidError,
    hyperliquidRefreshing,
    refreshHyperliquid,
    connectHyperliquid,
  } = hydration;

  const freshness = useMemo(() => new Map(snapshot.signals.map((signal) => [signal.signal_id, effectiveFreshness(signal, referenceTime)])), [snapshot, referenceTime]);
  const convictionPositions = useMemo(() => portfolioToConvictionPositions(portfolio), [portfolio]);

  const refresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    setRefreshNotice(null);
    try {
      const report = await refreshSnapshots();
      setRefreshNotice(report
        ? `Refresh complete: ${report.succeeded} collectors succeeded, ${report.failed} failed, ${report.unavailable} unavailable, ${report.human_review} require human review, and ${report.unchanged} signals were preserved unchanged.`
        : "Refresh complete.");
    } catch (error) {
      setRefreshError(error instanceof Error ? error.message : "Refresh failed");
    } finally {
      setRefreshing(false);
    }
  };

  const runPortfolioImport = async (file: File) => {
    setPortfolioImporting(true);
    setPortfolioImportMessage(null);
    setPortfolioImportError(null);
    try {
      const result = await importPortfolioFile(file);
      if (result.state) replacePortfolio(result.state);
      const filename = result.savedFilename ?? result.import?.sourceFilename ?? file.name;
      if (result.skipped) {
        setPortfolioImportMessage(`Duplicate file — ${filename} already imported.`);
      } else if (result.ok && result.import?.status === "success") {
        setPortfolioImportMessage(`Imported ${filename}`);
      } else {
        setPortfolioImportError(result.error ?? result.import?.errorMessage ?? "Import failed. Last valid portfolio retained.");
      }
    } catch (error) {
      setPortfolioImportError(error instanceof Error ? error.message : "Import failed.");
    } finally {
      setPortfolioImporting(false);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedSignal(null);
        setGlossaryOpen(false);
        setSelectedIraPosition(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const nav: Array<{ id: View; label: string; group: string; glyph: string }> = [
    { id: "home", label: "Home", group: "DAILY", glyph: "⌂" }, { id: "regime", label: "Regime", group: "DAILY", glyph: "R" }, { id: "mania", label: "Mania", group: "DAILY", glyph: "M" },
    { id: "conviction", label: "Conviction", group: "POSITIONS", glyph: "C" }, { id: "ira", label: "IRA", group: "POSITIONS", glyph: "I" }, { id: "perps", label: "Perps", group: "POSITIONS", glyph: "P" }, { id: "trade-review", label: "Trade Review", group: "POSITIONS", glyph: "T" },
    { id: "capital", label: "Capital", group: "POLICY", glyph: "$" }, { id: "data", label: "Data", group: "REFERENCE", glyph: "D" }, { id: "research", label: "Research", group: "REFERENCE", glyph: "↗" },
  ];
  const groups = [...new Set(nav.map((item) => item.group))];
  const collectorIssue = refreshError || snapshotError;

  return <div className="app-shell"><aside className="sidebar"><button className="brand" onClick={() => setView("home")}><span className="brand-mark"><i/><i/><i/></span><span><strong>CONVICTION</strong><small>ENGINE · V4</small></span></button><div className="side-state"><span>CURRENT REGIME</span><strong>{snapshot.state.posture}</strong><InfoTerm term={snapshot.state.code}><small>{snapshot.state.code} · warnings present</small></InfoTerm></div><nav>{groups.map((group) => <div className="nav-group" key={group}><span>{group}</span>{nav.filter((item) => item.group === group).map((item) => <button key={item.id} className={view === item.id ? "active" : ""} onClick={() => setView(item.id)}><i>{item.glyph}</i>{item.label}{item.id === "data" && <b/>}</button>)}</div>)}</nav><button className="glossary-button" onClick={() => setGlossaryOpen(true)}><strong>Glossary</strong><small>Definitions and engine codes</small></button><div className="side-boundary"><span>ENGINE</span><strong>Evidence → regime</strong><i/><span>PORTFOLIO</span><strong>Regime → action</strong></div></aside><div className="workspace"><header className="topbar"><div className="mobile-brand">CE · V4</div><div className="snapshot"><InfoTerm term="Canonical"><span>Rule set v1.5</span></InfoTerm><i/>Evidence snapshot {fmtTime(snapshot.snapshot_at)}<i/><strong>Manual refresh only</strong></div><div className="top-actions"><button className="glossary-top" onClick={() => setGlossaryOpen(true)}>Glossary</button><span className={collectorIssue || stateError ? "system degraded" : "system"}><i/>{collectorIssue || stateError ? "DATA ISSUE" : "STATE HELD"}</span><button className="refresh-button" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? "Refreshing evidence…" : "Refresh evidence"}</button></div></header><nav className="mobile-nav">{nav.map((item) => <button key={item.id} className={view === item.id ? "active" : ""} onClick={() => setView(item.id)}>{item.label}</button>)}</nav><main className="content">{stateError && <div className="refresh-message error"><strong>State persistence issue.</strong> {stateError} Your last saved server state remains authoritative when available.</div>}{collectorIssue && <div className="refresh-message error"><strong>Collector issue.</strong> {collectorIssue} Prior verified observations remain untouched.</div>}{refreshNotice && <div className="refresh-message success"><strong>Evidence refresh finished.</strong> {refreshNotice}</div>}{view === "home" && <HomeView snapshot={snapshot} freshness={freshness} go={setView} portfolioStatus={portfolioStatus} portfolio={portfolio} portfolioError={portfolioError} onRetryPortfolio={() => void retryPortfolio()} hyperliquidStatus={hyperliquidStatus} hyperliquid={hyperliquid} hyperliquidError={hyperliquidError}/>} {view === "regime" && <RegimeView snapshot={snapshot} freshness={freshness} go={setView}/>} {view === "mania" && <ManiaView/>} {view === "conviction" && <ConvictionView snapshot={snapshot} positions={convictionPositions}/>} {view === "ira" && <IraPortfolioView portfolio={portfolio} portfolioStatus={portfolioStatus} loadError={portfolioError} onRetryLoad={() => void retryPortfolio()} importing={portfolioImporting} importMessage={portfolioImportMessage} importError={portfolioImportError} onImportFile={(file) => void runPortfolioImport(file)} onSelectPosition={setSelectedIraPosition}/>} {view === "perps" && <PerpsView data={hyperliquid} status={hyperliquidStatus} error={hyperliquidError} refreshing={hyperliquidRefreshing} onRefresh={() => void refreshHyperliquid(true)} onConnect={(address) => void connectHyperliquid(address)} onOpenTradeReview={() => setView("trade-review")}/>} {view === "trade-review" && <TradeReviewView/>} {view === "capital" && <CapitalView swvxx={swvxx} setSwvxx={setSwvxx} importedSwvxxPct={portfolio?.importedSwvxxPct}/>} {view === "data" && <DataView snapshot={snapshot} freshness={freshness} openSignal={setSelectedSignal} manualEntries={manualEntries} setManualEntries={setManualEntries} go={setView}/>} {view === "research" && <ResearchView snapshot={snapshot} history={history}/>}</main></div>{selectedSignal && <SignalDrawer signal={selectedSignal} freshness={freshness.get(selectedSignal.signal_id) ?? "UNKNOWN"} onClose={() => setSelectedSignal(null)}/>} {glossaryOpen && <GlossaryPanel onClose={() => setGlossaryOpen(false)}/>}{selectedIraPosition && portfolio && <IraPositionDetail key={selectedIraPosition.id} snapshot={snapshot} portfolio={portfolio} position={selectedIraPosition} onClose={() => setSelectedIraPosition(null)} onPortfolioChange={replacePortfolio}/>}</div>;
}
