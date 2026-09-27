"use client";

import type { LabAssessment, SetupReport } from "@/engine/thousandx-lab/assessment";
import type { LabDecisionView, LevelNotice } from "@/data/thousandx-lab";

function factText(fact: LabAssessment["facts"][number]): string {
  if (fact.availability !== "available") return `${fact.availability}${fact.reason ? `: ${fact.reason}` : ""}`;
  const unit = fact.unit ? ` ${fact.unit}` : "";
  return `${fact.value}${unit}`;
}

function SetupFacts({ report }: { report: SetupReport }) {
  return <div><h3>Setup {report.setup}</h3>{report.satisfied.length > 0 && <p>Already true: {report.satisfied.join("; ")}.</p>}{report.missing.length > 0 && <p>Still missing: {report.missing.join("; ")}.</p>}{report.failed.length > 0 && <p>Failed: {report.failed.join("; ")}.</p>}<ul>{report.predicates.map((item) => <li key={item.id}>{item.id.replaceAll("_", " ")}: {item.result}. {item.detail}</li>)}</ul>{report.nextTrigger && <p>Next trigger: {report.nextTrigger}.</p>}</div>;
}

function MarketAssessment({ assessment }: { assessment: LabAssessment }) {
  const notes = assessment.narrative;
  const identity = assessment.identity;
  return <>
    <p>{identity.network ?? "network unknown"} · {identity.marketId ?? "market unknown"} · DEX {identity.dex || "standard"} · {identity.coin ?? "coin unknown"}. Evidence {identity.evidenceAsOf ?? "time unknown"}. Completed 4H bar {identity.completed4hOpen ?? "unknown"} to {identity.completed4hClose ?? "unknown"}.</p>
    <dl className="lab1000x-metrics">
      {assessment.facts.map((fact) => <div key={fact.id}><dt>{fact.label}</dt><dd>{factText(fact)}</dd></div>)}
    </dl>
    <p>Relative performance: {assessment.relativePerformance}.</p>
    <p>{assessment.structure}</p>
    {assessment.invalidation && <p>{assessment.invalidation}</p>}
    <SetupFacts report={assessment.setupA} />
    <SetupFacts report={assessment.setupB} />
    <p>{notes.why_incomplete}</p>
    <p>{notes.market_structure}</p>
    <p>{notes.positioning}</p>
    {notes.evidence_for_continuation.length > 0 && <p>Evidence for continuation: {notes.evidence_for_continuation.join("; ")}.</p>}
    {notes.evidence_against_continuation.length > 0 && <p>Evidence against continuation: {notes.evidence_against_continuation.join("; ")}.</p>}
    {notes.unknowns.length > 0 && <p>Unknowns: {notes.unknowns.join("; ")}.</p>}
    <p>{assessment.separateGates}</p>
    <p>{assessment.revalidation}</p>
    <p>{notes.source === "codex" ? "Codex notes. " : "Deterministic notes. "}These notes cannot change the analysis state, the levels, or the size.</p>
  </>;
}

export function RiskCheck({ missing, notice, view, jevStatus, assessment }: { missing: string[]; notice?: LevelNotice | null; view: LabDecisionView | null; jevStatus: string | null; assessment?: LabAssessment | null }) {
  const heading = missing.length ? "INPUT REQUIRED" : assessment?.headline ? assessment.headline : view ? view.eligibility === "blocked" ? "Blocked" : "Setup and risk calculation" : notice ? notice.heading : "No result yet";
  const macro = view?.macroPermission === "VETO" ? "BLOCKED" : "NOT EVALUATED";
  const showMarket = Boolean(assessment && !missing.length);
  return <section className="panel lab1000x-panel"><span className="label">Result</span><h2>{heading}</h2>{missing.length > 0 && <><p>These structural inputs are missing. Nothing was invented and no check was run.</p><ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul></>}{assessment && !missing.length && <MarketAssessment assessment={assessment} />}{notice && !missing.length && !view && !showMarket && <p>{notice.text}</p>}{view && <><p>{view.eligibility === "blocked" ? "Blocked setup and risk calculation." : "Setup and risk calculation only."} CE macro permission is {macro === "BLOCKED" ? "BLOCKED" : "NOT EVALUATED / UNKNOWN"}. {view.hypothetical ? "Hypothetical paper result." : "Live-read result."} This is not an eligibility claim and not a live-authorized instruction. Live authorization remains blocked until account and policy decisions are adopted.</p><dl className="lab1000x-metrics"><div><dt>Result</dt><dd>{view.eligibility === "blocked" ? "Blocked" : "Setup and risk calculation"}</dd></div><div><dt>CE macro permission</dt><dd>{macro === "BLOCKED" ? "BLOCKED" : "NOT EVALUATED / UNKNOWN"}</dd></div><div><dt>Direction</dt><dd>{view.direction}</dd></div><div><dt>Setup</dt><dd>{view.setup}</dd></div><div><dt>Entry</dt><dd>{view.entryPrices.join(", ") || "None"}</dd></div><div><dt>Quantity</dt><dd>{view.quantityStatus === "planned" ? view.quantities.join(", ") : "Not sized"}</dd></div><div><dt>Stop</dt><dd>{view.stop ?? "None"} · {view.stopStatus}</dd></div><div><dt>Dollar risk</dt><dd>{view.dollarRisk === null ? "Not sized" : view.dollarRisk}</dd></div><div><dt>Risk basis</dt><dd>{view.riskBasis}</dd></div><div><dt>Book / theme exposure</dt><dd>{view.bookRisk} / {view.themeRisk}</dd></div><div><dt>Margin</dt><dd>{view.marginRequired === null ? "Not sized" : `${view.marginRequired} required, ${view.marginReserve} reserve`}</dd></div><div><dt>Policy</dt><dd>{view.policyId}</dd></div><div><dt>Snapshot</dt><dd>{view.snapshotAsOf ?? "Unknown"}</dd></div></dl><p>{view.entryCondition} Planned quantity is not a confirmed fill. Remaining size is {view.remainingSize}. Verify the venue position before any reduce-only order.</p><p>Take-profits: {view.takeProfits.length ? view.takeProfits.map((target) => `${target.quantity} @ ${target.price}`).join("; ") : "none sized"}. Residual runner: {view.runnerQuantity === null ? "not sized" : view.runnerQuantity}. {view.runnerRule}</p><p>Expiry {view.expiry}. Cancellation: {view.cancellation.length ? view.cancellation.join("; ") : "none supplied"}.</p><p>Estimates: {view.estimates.join(", ")}. Authorized R0 {view.authorizedR0} at fraction {view.riskFraction}. Derived theme {view.theme}. Leverage {view.leverage ?? "not chosen"}. Plan revision {view.planRevision}.</p>{view.blockers.length > 0 && <p>Blockers: {view.blockers.join("; ")}</p>}</>}{jevStatus && <p>JEV shadow collection: {jevStatus}. Not used in this result.</p>}</section>;
}
