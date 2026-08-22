"use client";

/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useMemo, useState } from "react";
import type { TradeReviewCampaign, TradeReviewDashboard, TradeReviewDeviationType, TradeReviewFinding, TradeReviewStrengthType } from "@/data/trade-review";
import { deterministicFindingExplanation } from "@/engine/trade-review";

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
  if (grade === "NOT_GRADED") return "text-muted";
  return "text-amber";
}

function statusLabel(campaign: TradeReviewCampaign, grade: string | undefined): string {
  if (campaign.dataCompleteness === "INSUFFICIENT_HISTORICAL_CONTEXT") return "INSUFFICIENT CONTEXT";
  return grade ?? "NOT GRADED";
}

function FindingList({ title, findings }: { title: string; findings: TradeReviewFinding<TradeReviewDeviationType | TradeReviewStrengthType>[] }) {
  if (!findings.length) return null;
  return <section className="trade-review-findings"><span className="label">{title}</span>{findings.map((finding, index) => <article key={`${finding.type}:${finding.fillId ?? index}`}><strong>{finding.type.replaceAll("_", " ")}</strong><p>{deterministicFindingExplanation(finding)}</p></article>)}</section>;
}

export function TradeReviewView() {
  const [data, setData] = useState<TradeReviewDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const load = async () => {
    setLoading(true); setError(null);
    try {
      const response = await fetch("/api/trade-review", { cache: "no-store" });
      const result = await response.json() as TradeReviewDashboard & { error?: string };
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
  return <section className="page-view trade-review-view"><div className="page-heading compact"><div><span className="eyebrow">PERPS · DETERMINISTIC REVIEW</span><h1>Trade Review</h1><p>Campaign-level process analysis from observed fills and stored CE recommendations. P/L never determines compliance.</p></div><div className="perps-actions"><button className="refresh-button" onClick={() => void sync()} disabled={importing}>{importing ? "Importing history…" : "Import Hyperliquid history"}</button></div></div>
    {!data?.lastSyncedAt && <div className="refresh-message"><strong>NO HISTORY IMPORTED.</strong> Import the public fill history to reconstruct campaigns. Legacy activity will stay ungraded until matching CE recommendation history exists.</div>}
    <div className="metric-grid six trade-review-summary"><article><span>Campaigns</span><strong>{data?.totalCampaigns ?? 0}</strong><small>Reconstructed from observed fills</small></article><article><span>Process grade</span><strong className={selectedReview ? gradeTone(selectedReview.processGrade) : "text-muted"}>{selectedReview?.processGrade ?? "—"}</strong><small>{selectedReview ? "Selected campaign" : "Select a campaign for grade"}</small></article><article><span>Reviewed</span><strong>{data?.reviewedCampaigns ?? 0}</strong><small>With contemporaneous CE evidence</small></article><article><span>Biggest leak</span><strong className={biggest ? "text-amber" : "text-muted"}>{biggest ? biggest.type.replaceAll("_", " ") : "—"}</strong><small>{biggest ? `${biggest.count} deterministic deviations` : "No gradeable deviations yet"}</small></article><article><span>Estimated process leak</span><strong>—</strong><small>Withheld until a rule-based counterfactual exists</small></article><article><span>Last history import</span><strong>{data?.lastSyncedAt ? time(data.lastSyncedAt) : "—"}</strong><small>Public Hyperliquid data only</small></article></div>
    {biggest && <div className="trade-review-reminder"><span className="eyebrow">CURRENT PROCESS REMINDER</span><h2>{biggest.type.replaceAll("_", " ")}</h2><p>{biggest.reminder}</p></div>}
    <div className="section-heading"><div><span className="eyebrow">RECENT CAMPAIGNS</span><h2>Campaigns, not isolated fills</h2></div><span>Click a row for deterministic detail</span></div>
    {!data?.campaigns.length ? <div className="empty-state"><span className="eyebrow">NO CAMPAIGNS YET</span><h2>Import fill history to begin reconstruction</h2><p>The importer never creates an imaginary campaign from account balance or P/L summaries.</p></div> : <div className="matrix-wrap"><table className="matrix trade-review-campaigns"><thead><tr><th>Campaign</th><th>Dates</th><th>Result</th><th>Process</th><th>Main issue</th><th>Coverage</th></tr></thead><tbody>{data.campaigns.map((campaign) => { const review = data.reviews.find((item) => item.campaignId === campaign.id); const issue = review?.deviations[0]?.type?.replaceAll("_", " ") ?? (review?.strengths.find((item) => item.type === "VALID_LOSS") ? "VALID LOSS" : "—"); return <tr key={campaign.id} tabIndex={0} onClick={() => setSelectedCampaignId(campaign.id)} onKeyDown={(event) => { if (event.key === "Enter") setSelectedCampaignId(campaign.id); }} className={campaign.id === selectedCampaignId ? "selected" : ""}><td><strong>{campaign.marketId} · {campaign.side}</strong><small>{campaign.fillIds.length} fills</small></td><td>{time(campaign.openedAt)}<small>{campaign.closedAt ? `Closed ${time(campaign.closedAt)}` : "Still open"}</small></td><td className={campaign.netResult !== null && campaign.netResult >= 0 ? "text-green" : "text-red"}>{money(campaign.netResult)}</td><td><strong className={gradeTone(review?.processGrade ?? "NOT_GRADED")}>{statusLabel(campaign, review?.processGrade)}</strong></td><td>{issue}</td><td>{campaign.dataCompleteness.replaceAll("_", " ")}</td></tr>; })}</tbody></table></div>}
    <div className="trade-review-lower"><section className="panel"><span className="eyebrow">RECURRING MISTAKES</span><h2>Only evidence-backed deviations</h2>{data?.recurringMistakes.length ? <div className="trade-review-counts">{data.recurringMistakes.map((item) => <article key={item.type}><strong>{item.type.replaceAll("_", " ")}</strong><span>{item.count} occurrences · {item.campaignsAffected} campaigns</span></article>)}</div> : <p className="empty-copy">No recurring mistakes are shown until a campaign has enough contemporaneous CE evidence for a grade.</p>}</section><section className="panel"><span className="eyebrow">WHAT YOU ARE DOING WELL</span><h2>Positive process evidence</h2>{data?.strengths.length ? <div className="trade-review-counts">{data.strengths.map((item) => <article key={item.type}><strong>{item.type.replaceAll("_", " ")}</strong><span>{item.count} occurrences · {item.campaignsAffected} campaigns</span></article>)}</div> : <p className="empty-copy">Strengths are withheld with grades so old unobserved behavior is not praised by inference.</p>}</section></div>
    <div className="trade-review-lower"><section className="panel"><span className="eyebrow">RULE ADHERENCE</span><h2>Eligible sample shown with every rate</h2>{data?.ruleAdherence.length ? <div className="trade-review-counts">{data.ruleAdherence.map((rule) => <article key={rule.ruleId}><strong>{rule.label}</strong><span>{rule.compliantEvents} compliant of {rule.eligibleEvents} eligible · {rule.deviations} deviations</span></article>)}</div> : <p className="empty-copy">No recommendation-backed rule events are available.</p>}</section><section className="panel"><span className="eyebrow">STRATEGY HEALTH</span><h2>Flag for review, never auto-tune</h2>{data?.rulePerformance.length ? <div className="trade-review-counts">{data.rulePerformance.map((rule) => <article key={rule.setupClass}><strong>{rule.setupClass.replaceAll("_", " ")}</strong><span>{rule.campaignCount} compliant campaigns · average {rule.averageR === null ? "—" : `${rule.averageR.toFixed(2)}R`}{rule.possibleStrategyProblem ? " · POSSIBLE STRATEGY PROBLEM" : ""}</span></article>)}</div> : <p className="empty-copy">Strategy performance waits for a meaningful sample of fully reviewed campaigns.</p>}</section></div>
    {selected && selectedReview && <div className="drawer-backdrop" onMouseDown={() => setSelectedCampaignId(null)} role="presentation"><aside className="drawer trade-review-drawer" onMouseDown={(event) => event.stopPropagation()} aria-label={`${selected.marketId} Trade Review`}><button className="drawer-close" onClick={() => setSelectedCampaignId(null)} aria-label="Close Trade Review detail">×</button><span className="eyebrow">CAMPAIGN REVIEW · {selectedReview.reviewType}</span><h2>{selected.marketId} · {selected.side}</h2><div className="pill-row"><span className={`pill ${gradeTone(selectedReview.processGrade)}`}>{selectedReview.processGrade}</span><span className="pill">{selectedReview.processClassification.replaceAll("_", " ")}</span><span className="pill">{selectedReview.dataCompleteness.replaceAll("_", " ")}</span></div><p className="drawer-intro">{time(selected.openedAt)} to {time(selected.closedAt)} · Result {money(selected.netResult)} · Strategy {selectedReview.strategyVersion ?? "not recorded"}</p><FindingList title="Deviations" findings={selectedReview.deviations}/><FindingList title="Strengths" findings={selectedReview.strengths}/><section className="trade-review-findings"><span className="label">Audit trail</span>{selected.events.map((event) => <article key={event.fillId}><strong>{event.kind}</strong><p>{time(event.occurredAt)} · price {event.price ?? "—"} · size {event.size ?? "—"} · position {event.positionBefore ?? "—"} → {event.positionAfter ?? "—"}</p></article>)}</section><section className="trade-review-findings"><span className="label">Review limits</span>{selectedReview.limitations.map((limit) => <article key={limit}><p>{limit}</p></article>)}</section></aside></div>}
  </section>;
}
