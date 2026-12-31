"use client";

import { blockedResult, riskCheckHeading, type LabDecisionView, type LevelNotice } from "@/data/thousandx-lab";
import type { LabAssessment, MeasuredFact, SetupReport } from "@/engine/thousandx-lab/assessment";

function clock(value: string | null): string {
  if (!value) return "time unknown";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "time unknown" : date.toLocaleString();
}

function firstSentence(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/^.*?[.!?](?:\s|$)/);
  return (match?.[0] ?? trimmed).trim();
}

function factText(fact: MeasuredFact): string {
  if (fact.availability !== "available") return `${fact.availability}${fact.reason ? `: ${fact.reason}` : ""}`;
  const unit = fact.unit ? ` ${fact.unit}` : "";
  return `${fact.value}${unit}`;
}

function SetupFacts({ report }: { report: SetupReport }) {
  return (
    <div>
      <h3>Setup {report.setup}</h3>
      {report.satisfied.length > 0 && <p>Already true: {report.satisfied.join("; ")}.</p>}
      {report.missing.length > 0 && <p>Still missing: {report.missing.join("; ")}.</p>}
      {report.failed.length > 0 && <p>Failed: {report.failed.join("; ")}.</p>}
      <ul>{report.predicates.map((item) => <li key={item.id}>{item.id.replaceAll("_", " ")}: {item.result}. {item.detail}</li>)}</ul>
      {report.nextTrigger && <p>Next trigger: {report.nextTrigger}.</p>}
    </div>
  );
}

function evaluated(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "Not evaluated";
  return String(value);
}

export function RiskCheck({ missing, notice, view, jevStatus, assessment }: { missing: string[]; notice?: LevelNotice | null; view: LabDecisionView | null; jevStatus: string | null; assessment?: LabAssessment | null }) {
  const blocked = Boolean(view && view.eligibility === "blocked" && missing.length === 0);
  const lead = blocked && view ? blockedResult(view.blockers) : null;
  const heading = riskCheckHeading({ missing: missing.length > 0, blocked, checked: Boolean(view && view.eligibility !== "blocked"), headline: assessment?.headline ?? null, notice: notice?.heading ?? null });
  const sentence = lead
    ? lead.reason
    : assessment && !missing.length
    ? firstSentence(assessment.narrative.why_incomplete || assessment.narrative.market_structure)
    : missing.length ? "These structural inputs are missing. Nothing was invented and no check was run." : view ? firstSentence(view.entryCondition) : notice?.text ?? "";
  const next = lead
    ? lead.next
    : assessment && !missing.length
    ? (assessment.closestSetup === "A" ? assessment.setupA.nextTrigger : assessment.closestSetup === "B" ? assessment.setupB.nextTrigger : null) ?? assessment.waitingFor
    : null;
  const macro = view?.macroPermission === "VETO" ? "BLOCKED" : "NOT EVALUATED";
  return (
    <section className="panel lab1000x-panel">
      <span className="label">Result</span>
      <h2>{heading}</h2>
      {sentence && <p>{sentence}</p>}
      {lead ? <p>Required next action: {lead.next}</p> : next && <p>Next trigger: {next}</p>}
      {missing.length > 0 && <ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul>}
      <details>
        <summary>Setup and risk calculation</summary>
        {missing.length > 0 && <p>NOT EVALUATED</p>}
        {assessment && !missing.length && (
          <>
            <p>Structural read: {assessment.headline}</p>
            <p>{assessment.identity.network ?? "network unknown"} · {assessment.identity.marketId ?? "market unknown"} · DEX {assessment.identity.dex || "standard"} · {assessment.identity.coin ?? "coin unknown"}. Evidence {clock(assessment.identity.evidenceAsOf)}. Completed 4H bar {clock(assessment.identity.completed4hOpen)} to {clock(assessment.identity.completed4hClose)}.</p>
            <dl className="lab1000x-metrics">
              {assessment.facts.map((fact) => <div key={fact.id}><dt>{fact.label}</dt><dd>{factText(fact)}</dd></div>)}
            </dl>
            <p>Relative performance: {assessment.relativePerformance}.</p>
            <p>{assessment.structure}</p>
            {assessment.invalidation && <p>{assessment.invalidation}</p>}
            <SetupFacts report={assessment.setupA} />
            <SetupFacts report={assessment.setupB} />
            <p>{assessment.narrative.why_incomplete}</p>
            <p>{assessment.narrative.market_structure}</p>
            <p>{assessment.narrative.positioning}</p>
            {assessment.narrative.evidence_for_continuation.length > 0 && <p>Evidence for continuation: {assessment.narrative.evidence_for_continuation.join("; ")}.</p>}
            {assessment.narrative.evidence_against_continuation.length > 0 && <p>Evidence against continuation: {assessment.narrative.evidence_against_continuation.join("; ")}.</p>}
            {assessment.narrative.unknowns.length > 0 && <p>Unknowns: {assessment.narrative.unknowns.join("; ")}.</p>}
            <p>{assessment.separateGates}</p>
            <p>{assessment.revalidation}</p>
            <p>{assessment.narrative.source === "codex" ? "Codex notes. " : "Deterministic notes. "}These notes cannot change the analysis state, the levels, or the size.</p>
          </>
        )}
        {view && (
          <>
            <p>{view.eligibility === "blocked" ? "Blocked setup and risk calculation." : "Setup and risk calculation only."} CE macro permission is {macro === "BLOCKED" ? "BLOCKED" : "NOT EVALUATED / UNKNOWN"}. {view.hypothetical ? "Hypothetical paper result." : "Live-read result."} This is not an eligibility claim and not a live-authorized instruction. Live authorization remains blocked until account and policy decisions are adopted.</p>
            <dl className="lab1000x-metrics">
              <div><dt>Result</dt><dd>{view.eligibility === "blocked" ? "Blocked" : "Setup and risk calculation"}</dd></div>
              <div><dt>CE macro permission</dt><dd>{macro === "BLOCKED" ? "BLOCKED" : "NOT EVALUATED / UNKNOWN"}</dd></div>
              <div><dt>Direction</dt><dd>{view.direction}</dd></div>
              <div><dt>Setup</dt><dd>{view.setup}</dd></div>
              <div><dt>Entry</dt><dd>{view.entryPrices.join(", ") || "None"}</dd></div>
              <div><dt>Quantity</dt><dd>{view.quantityStatus === "planned" ? view.quantities.join(", ") : "Not sized"}</dd></div>
              <div><dt>Stop</dt><dd>{view.stop ?? "None"} · {view.stopStatus}</dd></div>
              <div><dt>Dollar risk</dt><dd>{view.dollarRisk === null ? "Not sized" : view.dollarRisk}</dd></div>
              <div><dt>Risk basis</dt><dd>{evaluated(view.riskBasis)}</dd></div>
              <div><dt>Book / theme exposure</dt><dd>{evaluated(view.bookRisk)} / {evaluated(view.themeRisk)}</dd></div>
              <div><dt>Margin</dt><dd>{view.marginRequired === null ? "Not sized" : `${view.marginRequired} required, ${evaluated(view.marginReserve)} reserve`}</dd></div>
              <div><dt>Policy</dt><dd>{view.policyId}</dd></div>
              <div><dt>Snapshot</dt><dd>{view.snapshotAsOf ?? "Unknown"}</dd></div>
            </dl>
            <p>{view.entryCondition} Planned quantity is not a confirmed fill. Remaining size is {view.remainingSize}. Verify the venue position before any reduce-only order.</p>
            <p>Take-profits: {view.takeProfits.length ? view.takeProfits.map((target) => `${target.quantity} @ ${target.price}`).join("; ") : "none sized"}. Residual runner: {view.runnerQuantity === null ? "not sized" : view.runnerQuantity}. {view.runnerRule}</p>
            <p>Expiry {view.expiry}. Cancellation: {view.cancellation.length ? view.cancellation.join("; ") : "none supplied"}.</p>
            <p>Estimates: {view.estimates.join(", ")}. Authorized R0 {evaluated(view.authorizedR0)} at fraction {evaluated(view.riskFraction)}. Derived theme {view.theme}. Leverage {view.leverage ?? "not chosen"}. Plan revision {view.planRevision}.</p>
            {view.blockers.length > 0 && <p>Blockers: {view.blockers.join("; ")}</p>}
          </>
        )}
        {notice && !missing.length && !view && !(assessment && !missing.length) && <p>{notice.text}</p>}
        {jevStatus && <p>JEV shadow collection: {jevStatus}. Not used in this result.</p>}
      </details>
    </section>
  );
}
