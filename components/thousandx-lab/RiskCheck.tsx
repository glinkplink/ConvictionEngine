"use client";

import type { LabAssessment, SetupReport } from "@/engine/thousandx-lab/assessment";
import type { LabDecisionView, LevelNotice } from "@/data/thousandx-lab";

function SetupFacts({ report }: { report: SetupReport }) {
  return <div><h3>Setup {report.setup}</h3>{report.satisfied.length > 0 && <p>Already true: {report.satisfied.join("; ")}.</p>}{report.missing.length > 0 && <p>Still missing: {report.missing.join("; ")}.</p>}{report.failed.length > 0 && <p>Failed: {report.failed.join("; ")}.</p>}</div>;
}

function MarketAssessment({ assessment }: { assessment: LabAssessment }) {
  const notes = assessment.narrative;
  return <>
    <dl className="lab1000x-metrics">
      <div><dt>Daily regime</dt><dd>{assessment.regime}</dd></div>
      <div><dt>Bitcoin regime</dt><dd>{assessment.btcRegime}</dd></div>
      <div><dt>Relative performance</dt><dd>{assessment.relativePerformance}</dd></div>
      <div><dt>ATR</dt><dd>{assessment.atr4h === null ? "unknown" : assessment.atr4h}</dd></div>
      <div><dt>Volume</dt><dd>{assessment.volumeState}</dd></div>
      <div><dt>Funding</dt><dd>{assessment.fundingState}</dd></div>
      <div><dt>Open interest</dt><dd>{assessment.oiState}</dd></div>
    </dl>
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
    <p>{notes.source === "codex" ? "Codex notes. " : ""}These notes cannot change the analysis state, the levels, or the size. No trade plan was saved.</p>
  </>;
}

export function RiskCheck({ missing, notice, view, jevStatus, assessment }: { missing: string[]; notice?: LevelNotice | null; view: LabDecisionView | null; jevStatus: string | null; assessment?: LabAssessment | null }) {
  const heading = missing.length ? "INPUT REQUIRED" : assessment?.headline ? assessment.headline : view ? view.eligibility === "blocked" ? "Blocked" : "Setup and risk calculation" : notice ? notice.heading : "No result yet";
  const macro = view?.macroPermission === "VETO" ? "BLOCKED" : "NOT EVALUATED";
  const showMarket = assessment && assessment.analysisState !== "ACTIONABLE" && !missing.length;
  return <section className="panel lab1000x-panel"><span className="label">Result</span><h2>{heading}</h2>{missing.length > 0 && <><p>These structural inputs are missing. Nothing was invented and no check was run.</p><ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul></>}{showMarket && <MarketAssessment assessment={assessment} />}{notice && !missing.length && !view && !showMarket && <p>{notice.text}</p>}{view && <><p>{view.eligibility === "blocked" ? "Blocked setup and risk calculation." : "Setup and risk calculation only."} CE macro permission is {macro === "BLOCKED" ? "BLOCKED" : "NOT EVALUATED / UNKNOWN"}. {view.hypothetical ? "Hypothetical paper result." : "Live-read result."} This is not an eligibility claim and not a live-authorized instruction. Live authorization remains blocked until account and policy decisions are adopted.</p><dl className="lab1000x-metrics"><div><dt>Result</dt><dd>{view.eligibility === "blocked" ? "Blocked" : "Setup and risk calculation"}</dd></div><div><dt>CE macro permission</dt><dd>{macro === "BLOCKED" ? "BLOCKED" : "NOT EVALUATED / UNKNOWN"}</dd></div><div><dt>Direction</dt><dd>{view.direction}</dd></div><div><dt>Setup</dt><dd>{view.setup}</dd></div><div><dt>Entry</dt><dd>{view.entryPrices.join(", ") || "None"}</dd></div><div><dt>Quantity</dt><dd>{view.quantityStatus === "planned" ? view.quantities.join(", ") : "Not sized"}</dd></div><div><dt>Stop</dt><dd>{view.stop ?? "None"} · {view.stopStatus}</dd></div><div><dt>Dollar risk</dt><dd>{view.dollarRisk === null ? "Not sized" : view.dollarRisk}</dd></div><div><dt>Risk basis</dt><dd>{view.riskBasis}</dd></div><div><dt>Book / theme exposure</dt><dd>{view.bookRisk} / {view.themeRisk}</dd></div><div><dt>Margin</dt><dd>{view.marginRequired === null ? "Not sized" : `${view.marginRequired} required, ${view.marginReserve} reserve`}</dd></div><div><dt>Policy</dt><dd>{view.policyId}</dd></div><div><dt>Snapshot</dt><dd>{view.snapshotAsOf ?? "Unknown"}</dd></div></dl><p>{view.entryCondition} Planned quantity is not a confirmed fill. Remaining size is {view.remainingSize}. Verify the venue position before any reduce-only order.</p><p>Take-profits: {view.takeProfits.length ? view.takeProfits.map((target) => `${target.quantity} @ ${target.price}`).join("; ") : "none sized"}. Residual runner: {view.runnerQuantity === null ? "not sized" : view.runnerQuantity}. {view.runnerRule}</p><p>Expiry {view.expiry}. Cancellation: {view.cancellation.length ? view.cancellation.join("; ") : "none supplied"}.</p><p>Estimates: {view.estimates.join(", ")}. Authorized R0 {view.authorizedR0} at fraction {view.riskFraction}. Derived theme {view.theme}. Leverage {view.leverage ?? "not chosen"}. Plan revision {view.planRevision}.</p>{view.blockers.length > 0 && <p>Blockers: {view.blockers.join("; ")}</p>}</>}{jevStatus && <p>JEV shadow collection: {jevStatus}. It is not an input to this result.</p>}</section>;
}
