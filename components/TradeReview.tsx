"use client";

/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useMemo, useState } from "react";
import type { BehavioralFinding, TradeReviewCampaign, TradeReviewDashboard, TradeReviewDeviationType, TradeReviewFinding, TradeReviewStrengthType } from "@/data/trade-review";
import { behavioralFindingExplanation, deterministicFindingExplanation } from "@/engine/trade-review";

function time(iso: string | null): string {
  if (!iso) return "Open";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }).format(new Date(iso));
}

function money(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}

function gradeTone(grade: string): string {
  if (grade === "A") return "text-green";
  if (["D", "F"].includes(grade)) return "text-red";
  if (["NOT_GRADED", "INSUFFICIENT_EVIDENCE", "NOT_GRADABLE"].includes(grade)) return "text-muted";
  return "text-amber";
}

function statusLabel(campaign: TradeReviewCampaign, grade: string | undefined): string {
  if (grade === "PARTIAL_REVIEW") return "PARTIAL REVIEW";
  if (grade === "NOT_GRADABLE" || campaign.dataCompleteness === "INSUFFICIENT_HISTORICAL_CONTEXT") return "NOT GRADABLE";
  return grade ?? "NOT GRADED";
}

function FindingList({ title, findings }: { title: string; findings: TradeReviewFinding<TradeReviewDeviationType | TradeReviewStrengthType>[] }) {
  if (!findings.length) return null;
  return <section className="trade-review-findings"><span className="label">{title}</span>{findings.map((finding, index) => <article key={`${finding.type}:${finding.fillId ?? index}`}><strong>{finding.type.replaceAll("_", " ")}</strong><p>{deterministicFindingExplanation(finding)}</p></article>)}</section>;
}

function BehavioralFindingList({ title, findings }: { title: string; findings: BehavioralFinding[] }) {
  if (!findings.length) return null;
  return <section className="trade-review-findings"><span className="label">{title}</span>{findings.map((finding, index) => <article key={`${finding.type}:${finding.fillId ?? index}`}><strong>{finding.type.replaceAll("_", " ")}</strong><p>{behavioralFindingExplanation(finding.type)}</p></article>)}</section>;
}

export function TradeReviewView() {
  const [data, setData] = useState<(TradeReviewDashboard & { fillSync?: { status: "LIVE" | "STALE" | "SKIPPED"; error: string | null; coverage?: "FULL_AVAILABLE_WINDOW" | "PARTIAL_AVAILABLE_WINDOW" | null } }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const load = async () => {
    setLoading(true); setError(null);
    try {
      const response = await fetch("/api/trade-review", { cache: "no-store" });
      const result = await response.json() as TradeReviewDashboard & { error?: string; fillSync?: { status: "LIVE" | "STALE" | "SKIPPED"; error: string | null; coverage?: "FULL_AVAILABLE_WINDOW" | "PARTIAL_AVAILABLE_WINDOW" | null } };
      if (!response.ok) throw new Error(result.error ?? "Failed to load Trade Review.");
      setData(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load Trade Review.");
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const sync = async () => {
    setImporting(true); setError(null);
    try {
      const response = await fetch("/api/trade-review", { method: "POST" });
      const result = await response.json() as TradeReviewDashboard & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Failed to import Hyperliquid history.");
      setData(result); setSelectedCampaignId(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to import Hyperliquid history.");
    } finally { setImporting(false); }
  };
  const selected = useMemo(() => data?.campaigns.find((campaign) => campaign.id === selectedCampaignId) ?? null, [data, selectedCampaignId]);
  const selectedReview = useMemo(() => data?.reviews.find((review) => review.campaignId === selectedCampaignId) ?? null, [data, selectedCampaignId]);
  if (loading) return <section className="page-view"><div className="empty-state"><span className="eyebrow">TRADE REVIEW</span><h2>Loading persisted review history</h2></div></section>;
  if (error) return <section className="page-view"><div className="empty-state"><span className="eyebrow">TRADE REVIEW UNAVAILABLE</span><h2>Review history could not be loaded</h2><p>{error}</p><button className="primary-button" onClick={() => void load()}>Retry</button></div></section>;
  const biggest = data?.biggestLeak ?? null;
  const behavioralLead = data?.behavioralMistakes[0] ?? null;
  const behavioralImpact = data?.largestHistoricalBehavioralImpact ?? null;
  return <section className="page-view trade-review-view"><div className="page-heading compact"><div><span className="eyebrow">PERPS · DETERMINISTIC REVIEW</span><h1>Trade Review</h1><p>Behavioral grades use observed fills and candles; Strategy Compliance remains a separate Canon review. P/L never determines either grade.</p></div><div className="perps-actions"><button className="refresh-button" onClick={() => void sync()} disabled={importing}>{importing ? "Importing candles and replaying…" : "Import + replay history"}</button></div></div>
    {!data?.lastSyncedAt && <div className="refresh-message"><strong>NO HISTORY IMPORTED.</strong> Import public fills and candles to reconstruct each decision point. Open policy and unavailable evidence remain explicit.</div>}
    {data?.fillSync?.status === "STALE" && <div className="refresh-message"><strong>FILL SYNC STALE.</strong> {data.fillSync.error ?? "Hyperliquid fill refresh failed."} Showing the last stored review history.</div>}
    {data?.fillSync?.status !== "STALE" && data?.fillSync?.coverage === "PARTIAL_AVAILABLE_WINDOW" && <div className="refresh-message"><strong>PARTIAL FILL WINDOW.</strong> Hyperliquid returned only part of the retained fill history. Campaigns below use the fills that were retrieved.</div>}
    <div className="metric-grid six trade-review-summary"><article><span>Campaigns</span><strong>{data?.totalCampaigns ?? 0}</strong><small>Reconstructed from observed fills</small></article><article><span>Behavioral grades</span><strong>{data?.behavioralGradedCampaigns ?? 0}</strong><small>Evidence-limited campaign assessments</small></article><article><span>Average behavior</span><strong className={gradeTone(data?.averageBehavioralGrade ?? "INSUFFICIENT_EVIDENCE")}>{(data?.averageBehavioralGrade ?? "INSUFFICIENT EVIDENCE").replaceAll("_", " ")}</strong><small>Never derived from P/L</small></article><article><span>Common mistake</span><strong className={behavioralLead ? "text-amber" : "text-muted"}>{behavioralLead ? behavioralLead.type.replaceAll("_", " ") : "—"}</strong><small>{behavioralLead ? `${behavioralLead.count} observed occurrences` : "No evidence-backed mistakes yet"}</small></article><article><span>Strategy compliance</span><strong>{data?.currentStrategyVersion ?? "—"}</strong><small>{data?.implementedRuleFamilies ?? 0} rule families currently gradeable</small></article><article><span>Fills updated</span><strong>{data?.lastSyncedAt ? time(data.lastSyncedAt) : "—"}</strong><small>Public Hyperliquid data only</small></article></div>
    {biggest && <div className="trade-review-reminder"><span className="eyebrow">CURRENT PROCESS REMINDER</span><h2>{biggest.type.replaceAll("_", " ")}</h2><p>{biggest.reminder}</p></div>}
    <div className="section-heading"><div><span className="eyebrow">RECENT CAMPAIGNS</span><h2>Campaigns, not isolated fills</h2></div><span>Click a row for deterministic detail</span></div>
    {!data?.campaigns.length ? <div className="empty-state"><span className="eyebrow">NO CAMPAIGNS YET</span><h2>Import fill history to begin reconstruction</h2><p>The importer never creates an imaginary campaign from account balance or P/L summaries.</p></div> : <div className="matrix-wrap"><table className="matrix trade-review-campaigns"><thead><tr><th>Campaign</th><th>Dates</th><th>Result</th><th>Behavioral</th><th>Strategy compliance</th><th>Main behavioral issue</th><th>Review</th></tr></thead><tbody>{data.campaigns.map((campaign) => { const review = data.reviews.find((item) => item.campaignId === campaign.id); const issue = review?.behavioral?.findings.find((item) => item.severity === "MAJOR_MISTAKE" || item.severity === "MINOR_MISTAKE")?.type?.replaceAll("_", " ") ?? "—"; return <tr key={campaign.id} tabIndex={0} onClick={() => setSelectedCampaignId(campaign.id)} onKeyDown={(event) => { if (event.key === "Enter") setSelectedCampaignId(campaign.id); }} className={campaign.id === selectedCampaignId ? "selected" : ""}><td><strong>{campaign.marketId} · {campaign.side}</strong><small>{campaign.fillIds.length} fills</small></td><td>{time(campaign.openedAt)}<small>{campaign.closedAt ? `Closed ${time(campaign.closedAt)}` : "Still open"}</small></td><td className={campaign.netResult !== null && campaign.netResult >= 0 ? "text-green" : "text-red"}>{money(campaign.netResult)}</td><td><strong className={gradeTone(review?.behavioral?.grade ?? "INSUFFICIENT_EVIDENCE")}>{(review?.behavioral?.grade ?? "INSUFFICIENT EVIDENCE").replaceAll("_", " ")}</strong></td><td><strong className={gradeTone(review?.processGrade ?? "NOT_GRADED")}>{statusLabel(campaign, review?.processGrade)}</strong></td><td>{issue}</td><td>{review?.reviewType.replaceAll("_", " ") ?? "—"}<small>{review ? `${review.gradedApplicableRules} / ${review.applicableRules} rule families graded` : "No strategy result"}</small></td></tr>; })}</tbody></table></div>}
    <div className="trade-review-lower"><section className="panel"><span className="eyebrow">COMMON MISTAKES</span><h2>Derived from campaign behavioral findings</h2>{data?.behavioralMistakes.length ? <div className="trade-review-counts">{data.behavioralMistakes.map((item) => <article key={item.type}><strong>{item.type.replaceAll("_", " ")}</strong><span>{item.severity.replaceAll("_", " ")} · {item.count} occurrences · {item.campaignsAffected} campaigns{item.totalObservedImpact === null ? "" : ` · ${item.totalObservedImpact.toFixed(2)} observed price-impact points`}</span></article>)}</div> : <p className="empty-copy">No behavioral mistakes are shown until a campaign has observable execution evidence.</p>}</section><section className="panel"><span className="eyebrow">WHAT YOU DID WELL</span><h2>Recurring positive execution behavior</h2>{data?.behavioralPositives.length ? <div className="trade-review-counts">{data.behavioralPositives.map((item) => <article key={item.type}><strong>{item.type.replaceAll("_", " ")}</strong><span>{item.count} occurrences · {item.campaignsAffected} campaigns</span></article>)}</div> : <p className="empty-copy">Positive behavior is shown only when fills or candles make it observable.</p>}</section></div>
    <div className="trade-review-lower"><section className="panel"><span className="eyebrow">BEHAVIORAL GRADE DISTRIBUTION</span><h2>{data?.behavioralGradedCampaigns ?? 0} campaigns graded</h2><div className="trade-review-counts">{data?.behavioralGradeDistribution.map((item) => <article key={item.grade}><strong>{item.grade.replaceAll("_", " ")}</strong><span>{item.campaignCount} campaigns</span></article>)}</div></section><section className="panel"><span className="eyebrow">BEHAVIORAL COHORTS</span><h2>Market, direction, size, and time</h2><div className="trade-review-counts">{[...(data?.behavioralGradeByMarket ?? []), ...(data?.behavioralGradeBySide ?? []), ...(data?.behavioralGradeBySizeBucket ?? []), ...(data?.behavioralGradeOverTime ?? [])].map((item) => <article key={`${item.cohort}:${item.campaignCount}`}><strong>{item.cohort}</strong><span>{item.campaignCount} campaigns · average {item.averageGrade.replaceAll("_", " ")}</span></article>)}</div>{behavioralImpact && <p className="empty-copy">Largest observed price impact: {behavioralImpact.type.replaceAll("_", " ")} · {behavioralImpact.totalObservedImpact.toFixed(2)} points. This is descriptive, not a P/L attribution or grade input.</p>}</section></div>
    <div className="trade-review-lower"><section className="panel"><span className="eyebrow">RULE COVERAGE</span><h2>Missing is never compliant</h2>{data?.ruleCoverage.length ? <div className="trade-review-counts">{data.ruleCoverage.map((rule) => <article key={rule.ruleId}><strong>{rule.label}</strong><span>{rule.state.replaceAll("_", " ")} · {rule.compliantEvents} compliant / {rule.deviations} deviations / {rule.eligibleEvents} eligible</span></article>)}</div> : <p className="empty-copy">No rule-family coverage is available.</p>}</section><section className="panel"><span className="eyebrow">STRATEGY HEALTH</span><h2>Flag for review, never auto-tune</h2>{data?.rulePerformance.length ? <div className="trade-review-counts">{data.rulePerformance.map((rule) => <article key={rule.setupClass}><strong>{rule.setupClass.replaceAll("_", " ")}</strong><span>{rule.campaignCount} compliant campaigns · win rate {rule.winRate === null ? "—" : `${(rule.winRate * 100).toFixed(1)}%`} · average {rule.averageR === null ? "—" : `${rule.averageR.toFixed(2)}R`}{rule.possibleStrategyProblem ? " · POSSIBLE STRATEGY PROBLEM" : ""}</span></article>)}</div> : <p className="empty-copy">Strategy performance waits for gradeable, policy-defined setup samples.</p>}</section></div>
    {selected && selectedReview && <div className="drawer-backdrop" onMouseDown={() => setSelectedCampaignId(null)} role="presentation"><aside className="drawer trade-review-drawer" onMouseDown={(event) => event.stopPropagation()} aria-label={`${selected.marketId} Trade Review`}><button className="drawer-close" onClick={() => setSelectedCampaignId(null)} aria-label="Close Trade Review detail">×</button><span className="eyebrow">CAMPAIGN REVIEW · {selectedReview.reviewType.replaceAll("_", " ")}</span><h2>{selected.marketId} · {selected.side}</h2>{selectedReview.behavioral && <><section className="trade-review-findings"><span className="label">BEHAVIORAL REVIEW · AVAILABLE EVIDENCE ONLY</span><h3 className={gradeTone(selectedReview.behavioral.grade)}>Behavioral Grade: {selectedReview.behavioral.grade.replaceAll("_", " ")}</h3><p>{selectedReview.behavioral.summary}</p></section><BehavioralFindingList title="What you did well" findings={selectedReview.behavioral.findings.filter((item) => item.severity === "POSITIVE")}/><BehavioralFindingList title="Mistakes" findings={selectedReview.behavioral.findings.filter((item) => item.severity === "MINOR_MISTAKE" || item.severity === "MAJOR_MISTAKE")}/><section className="trade-review-findings"><span className="label">Unknown / not judged</span>{selectedReview.behavioral.evidenceCoverage.filter((item) => item.status !== "AVAILABLE").map((item) => <article key={item.area}><strong>{item.area.replaceAll("_", " ")} · {item.status}</strong><p>{item.explanation}</p></article>)}{selectedReview.behavioral.limitations.map((limit) => <article key={limit}><p>{limit}</p></article>)}</section></>}<section className="trade-review-findings"><span className="label">STRICT STRATEGY COMPLIANCE · CANON REVIEW</span><div className="pill-row"><span className={`pill ${gradeTone(selectedReview.processGrade)}`}>{statusLabel(selected, selectedReview.processGrade)}</span><span className="pill">{selectedReview.processClassification.replaceAll("_", " ")}</span><span className="pill">{selectedReview.gradedApplicableRules} / {selectedReview.applicableRules} RULES</span></div><p>This strict grade requires contemporaneous or replayable strategy evidence and may remain not gradable for historical campaigns.</p></section><p className="drawer-intro">{time(selected.openedAt)} to {time(selected.closedAt)} · Result {money(selected.netResult)} · Strategy {selectedReview.strategyVersion ?? "not recorded"} · MAE {selectedReview.mae?.percent === null || !selectedReview.mae ? "—" : `${selectedReview.mae.percent.toFixed(2)}%`} · MFE {selectedReview.mfe?.percent === null || !selectedReview.mfe ? "—" : `${selectedReview.mfe.percent.toFixed(2)}%`}</p><FindingList title="Strategy deviations" findings={selectedReview.deviations}/><FindingList title="Strategy strengths" findings={selectedReview.strengths}/><section className="trade-review-findings"><span className="label">Rule coverage</span>{selectedReview.coverage.map((rule) => <article key={rule.ruleId}><strong>{rule.label} · {rule.state.replaceAll("_", " ")}</strong><p>{rule.explanation}</p></article>)}</section><section className="trade-review-findings"><span className="label">Decision timeline</span>{selectedReview.eventReplays.map((replay) => <article key={replay.event.fillId}><strong>{replay.event.kind} · {replay.evidenceType}</strong><p>{time(replay.event.occurredAt)} · actual {replay.event.price ?? "—"} · CE {replay.decision?.action.replaceAll("_", " ") ?? "stored decision"} · position {replay.event.positionBefore ?? "—"} → {replay.event.positionAfter ?? "—"}</p></article>)}</section><section className="trade-review-findings"><span className="label">Strategy review limits</span>{selectedReview.limitations.map((limit) => <article key={limit}><p>{limit}</p></article>)}</section></aside></div>}
  </section>;
}
