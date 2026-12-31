import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { applyLevelRead, blockedResult, emptyLabForm, missingStructuralInputs, riskCheckHeading, sameBound, structuralProposal, visibleTicket } from "../data/thousandx-lab.ts";

const dashboard = fs.readFileSync(new URL("../components/Dashboard.tsx", import.meta.url), "utf8");
const lab = fs.readFileSync(new URL("../components/ThousandXLab.tsx", import.meta.url), "utf8");
const ticket = fs.readFileSync(new URL("../components/thousandx-lab/ManualTicket.tsx", import.meta.url), "utf8");

test("desktop and mobile navigation share the 1000x Lab entry", () => {
  assert.match(dashboard, /id: "1000x-lab", label: "1000x Lab", group: "EXPERIMENTS"/);
  assert.match(dashboard, /view === "1000x-lab" && <ThousandXLab/);
  assert.match(dashboard, /<nav>\{groups\.map/);
  assert.match(dashboard, /<nav className="mobile-nav">\{nav\.map/);
  assert.equal(dashboard.includes("const nav"), true);
});

test("Lab labels distinguish paper, manual tickets, and native SQLite", () => {
  assert.match(lab, /1000x Lab requires native SQLite/);
  assert.match(lab, /PAPER/);
  assert.match(lab, /Live Lab policy adoption required|liveArmMessage/);
  assert.match(ticket, /MANUAL ONLY — nothing submitted/);
  assert.match(ticket, /I have read this ticket/);
  assert.match(lab, /acknowledged: true/);
  assert.match(ticket, /Live Lab policy adoption required/);
  assert.match(lab, /labClient\.load\(\)/);
  assert.equal(lab.includes("setInterval"), false);
  assert.equal(lab.includes("labClient.snapshot"), true);
  assert.match(lab, /useEffect\(\(\) => \{ void refresh\(\); \}, \[\]\)/);
  assert.match(lab, /Analyze/);
  assert.match(lab, /Paper analysis/);
  const result = fs.readFileSync(new URL("../components/thousandx-lab/RiskCheck.tsx", import.meta.url), "utf8");
  assert.match(result, /riskCheckHeading/);
  assert.match(result, /blockedResult/);
  assert.match(result, /Not evaluated/);
  assert.match(fs.readFileSync(new URL("../data/thousandx-lab.ts", import.meta.url), "utf8"), /INPUT REQUIRED/);
  assert.match(result, /Setup and risk calculation/);
  assert.match(result, /NOT EVALUATED/);
  assert.match(result, /fact\.label/);
  const assessment = fs.readFileSync(new URL("../engine/thousandx-lab/assessment.ts", import.meta.url), "utf8");
  assert.match(assessment, /Daily regime/);
  assert.match(result, /Relative performance/);
  assert.match(result, /These notes cannot change the analysis state/);
  assert.match(result, /Not used in this result/);
  assert.match(result, /separateGates/);
  assert.match(result, /revalidation/);
  assert.match(lab, /analysisOwnsPlan/);
  const session = fs.readFileSync(new URL("../lib/thousandx-lab/analyze-session.ts", import.meta.url), "utf8");
  assert.match(session, /analysisState === "ACTIONABLE"/);
  assert.match(session, /setJevStatus\("collecting"\)/);
  assert.match(session, /partially captured/);
  assert.equal(session.includes("NO STRUCTURE"), false);
  const analyzeFn = lab.slice(lab.indexOf("async function analyze"), lab.indexOf("async function validate"));
  const clearResult = lab.slice(lab.indexOf("function clearResult"), lab.indexOf("async function createScope"));
  const createScope = lab.slice(lab.indexOf("async function createScope"), lab.indexOf("async function analyze"));
  const validate = lab.slice(lab.indexOf("async function validate"), lab.indexOf("async function recheck"));
  const arm = lab.slice(lab.indexOf("async function arm"), lab.indexOf("if (loaded"));
  assert.match(clearResult, /setBusy\(false\)/);
  assert.match(analyzeFn, /finish\(token\)/);
  assert.match(createScope, /finish\(token\)/);
  assert.match(validate, /finish\(token\)/);
  assert.match(arm, /finish\(token\)/);
  assert.match(analyzeFn, /runLabAnalyze/);
  assert.equal(analyzeFn.includes("NO STRUCTURE"), false);
  assert.equal(result.includes("Eligible hypothetical"), false);
  const editor = fs.readFileSync(new URL("../components/thousandx-lab/PlanEditor.tsx", import.meta.url), "utf8");
  assert.equal(editor.includes(">Theme<"), false);
  assert.equal(editor.includes("placeholder=\"0.5\""), false);
  assert.match(editor, /does not ask for a substitute swing/);
  assert.match(editor, /Validate/);
  assert.match(lab, /applyLevelRead/);
  assert.match(lab, /missingStructuralInputs/);
  assert.match(lab, /labClient\.createPlan/);
  assert.match(lab, /labClient\.revisePlan/);
  assert.match(lab, /labClient\.check/);
  assert.match(lab, /Validate/);
  assert.match(lab, /Refresh \/ Re-check/);
  assert.match(lab, /Namespaced DEX markets are inspection-only/);
  const recheck = lab.slice(lab.indexOf("async function recheck"), lab.indexOf("async function arm"));
  assert.match(recheck, /finish\(token\)/);
  assert.match(recheck, /labClient\.snapshot/);
  assert.match(recheck, /labClient\.check/);
  assert.equal(recheck.includes("revisePlan"), false);
  assert.equal(recheck.includes("createPlan"), false);
  assert.equal(recheck.includes(".analyze("), false);
  assert.match(lab, /lab-arm:\$\{check\.checkId\}/);
  assert.match(lab, /labClient\.action/);
  assert.match(lab, /Still reading the market/);
  assert.match(lab, /labMarketId/);
  assert.match(lab, /resolveLabMarket\(dexDraft, coinDraft\)/);
  assert.equal(lab.includes("value.toUpperCase()"), false);
  assert.match(lab, /visibleBundle/);
  assert.match(lab, /onShadowSettled/);
  assert.equal(lab.includes("crypto.randomUUID"), false);
  const panel = fs.readFileSync(new URL("../components/thousandx-lab/CampaignPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /explicitFinite/);
  assert.match(panel, /reduceSubmission/);
  assert.match(panel, /Total campaign P&L/);
  assert.match(panel, /Reduction P&L/);
  assert.match(panel, /operator-report/);
  assert.match(panel, /phase: "instruction"/);
  const journal = fs.readFileSync(new URL("../components/thousandx-lab/Journal.tsx", import.meta.url), "utf8");
  assert.match(journal, /JSON\.parse/);
  assert.match(journal, /catch/);
  assert.equal(journal.includes("getElementById"), false);
});

test("a blocked check leads with the blocker instead of the structural headline", () => {
  assert.equal(riskCheckHeading({ missing: false, blocked: true, headline: "Valid Setup A detected.", notice: null }), "Blocked");
  assert.equal(riskCheckHeading({ missing: true, blocked: true, headline: "Valid Setup A detected.", notice: null }), "INPUT REQUIRED");
  assert.equal(riskCheckHeading({ missing: false, blocked: false, headline: "Valid Setup A detected.", notice: null }), "Valid Setup A detected.");
  const stale = blockedResult(["snapshot stale"]);
  assert.equal(stale.heading, "Blocked");
  assert.match(stale.reason, /snapshot stale/);
  assert.match(stale.next, /Refresh the market evidence/);
  assert.match(blockedResult(["portfolio planned-loss cap"]).next, /Resolve these blockers before ARM/);
});

test("a successful check without an assessment headline says setup and risk calculation", () => {
  assert.equal(riskCheckHeading({ missing: false, blocked: false, checked: true, headline: null, notice: null }), "Setup and risk calculation");
  assert.equal(riskCheckHeading({ missing: false, blocked: false, checked: true, headline: null, notice: "NO STRUCTURE" }), "Setup and risk calculation");
  assert.equal(riskCheckHeading({ missing: false, blocked: false, checked: true, headline: "Valid Setup B detected.", notice: null }), "Valid Setup B detected.");
  assert.equal(riskCheckHeading({ missing: true, blocked: false, checked: true, headline: null, notice: null }), "INPUT REQUIRED");
  assert.equal(riskCheckHeading({ missing: false, blocked: true, checked: false, headline: null, notice: null }), "Blocked");
  assert.equal(riskCheckHeading({ missing: false, blocked: false, checked: false, headline: null, notice: "NO STRUCTURE" }), "NO STRUCTURE");
  const result = fs.readFileSync(new URL("../components/thousandx-lab/RiskCheck.tsx", import.meta.url), "utf8");
  assert.match(result, /checked: Boolean\(view && view\.eligibility !== "blocked"\)/);
  const validate = lab.slice(lab.indexOf("async function validate"), lab.indexOf("async function recheck"));
  const recheck = lab.slice(lab.indexOf("async function recheck"), lab.indexOf("async function arm"));
  assert.match(validate, /setAssessment\(null\)/);
  assert.match(recheck, /setAssessment\(null\)/);
  assert.match(lab, /Refresh \/ Re-check/);
  assert.match(lab, />Validate</);
});

test("a level read fills measured prices and leaves runner, cancellation, and expiry blank", () => {
  const absent = applyLevelRead({ status: "NO_STRUCTURE", predicate: "no confirmed 4H swing" });
  assert.equal(absent.form, null);
  assert.equal(absent.notice.heading, "NO STRUCTURE");
  assert.match(absent.notice.text, /no confirmed 4H swing/);
  assert.match(absent.notice.text, /No plan was saved/);
  const measured = applyLevelRead({
    status: "STRUCTURE",
    proposal: {
      side: "LONG",
      setup: "A",
      thesis: "Long setup A uses reference 100, zone 92 to 100, and stop 89.5.",
      strongest_bear_case: "Long setup A fails if price accepts through the zone from 92 to 100.",
      factual_invalidation: "Long setup A is invalidated at stop 89.5.",
      positioning_assessment: "Positioning is unknown.",
      reference_level: 100,
      support_zone: { low: 92, high: 100 },
      entry_rungs: [{ price: 101, risk_weight: 1 }],
      structural_stop: 89.5,
      targets: [{ type: "PRICE", price: 160, r_multiple: null }],
      consolidation_bars: 6,
      pullback_bars: null,
      fresh_4h_signal: true,
    },
  });
  assert.equal(measured.form?.reference, "100");
  assert.equal(measured.form?.supportLow, "92");
  assert.equal(measured.form?.supportHigh, "100");
  assert.equal(measured.form?.entry, "101");
  assert.equal(measured.form?.stop, "89.5");
  assert.equal(measured.form?.target, "160");
  assert.equal(measured.form?.consolidationBars, "6");
  assert.equal(measured.form?.runnerFraction, "");
  assert.equal(measured.form?.expiry, "");
  assert.equal(measured.form?.cancellation, "");
  assert.equal(measured.notice.heading, "Levels measured");
  assert.match(measured.notice.text, /undefined/);
  assert.equal(measured.notice.text.includes("0.5"), false);
  assert.equal(applyLevelRead({ status: "STRUCTURE", proposal: { side: "LONG" } }).form, null);
});

test("missing structural inputs and foreign tickets are not displayed", () => {
  const missing = missingStructuralInputs(emptyLabForm());
  assert.ok(missing.includes("direction"));
  assert.ok(missing.includes("entry"));
  assert.ok(missing.includes("stop"));
  assert.equal(structuralProposal(emptyLabForm(), "ETH", new Date()), null);
  assert.equal(sameBound({ scopeId: "a", marketId: "ETH", campaignId: "c", planRevision: 2, snapshotId: "s" }, { scopeId: "b", marketId: "ETH", campaignId: "c", planRevision: 2, snapshotId: "s" }), false);
  const ticket = { campaignId: "c", scopeId: "a", snapshotId: "s", marketId: "ETH", ticketText: "ETH ticket" };
  assert.equal(visibleTicket(ticket, { campaignId: "other", scopeId: "a", snapshotId: "s", marketId: "ETH" }), null);
  assert.equal(visibleTicket(ticket, { campaignId: "c", scopeId: "a", snapshotId: "s", marketId: "BTC" }), null);
  assert.equal(visibleTicket(ticket, { campaignId: "c", scopeId: "a", snapshotId: "", marketId: "ETH" })?.ticketText, "ETH ticket");
});

test("structuralProposal produces a valid proposal when runner and expiry are supplied", () => {
  const measured = applyLevelRead({
    status: "STRUCTURE",
    proposal: {
      side: "LONG",
      setup: "A",
      thesis: "Long setup A uses reference 100, zone 92 to 100, and stop 89.5.",
      strongest_bear_case: "Long setup A fails if price accepts through the zone from 92 to 100.",
      factual_invalidation: "Long setup A is invalidated at stop 89.5.",
      positioning_assessment: "Positioning is unknown.",
      reference_level: 100,
      support_zone: { low: 92, high: 100 },
      entry_rungs: [{ price: 101, risk_weight: 1 }],
      structural_stop: 89.5,
      targets: [{ type: "PRICE", price: 160, r_multiple: null }],
      consolidation_bars: 6,
      pullback_bars: null,
      fresh_4h_signal: true,
    },
  });
  assert.ok(measured.form);
  const completed = {
    ...measured.form,
    runnerFraction: "0.2",
    expiry: "2026-10-01",
    cancellation: "mark below stop\nmanual exit",
  };
  assert.deepEqual(missingStructuralInputs(completed), []);
  const proposal = structuralProposal(completed, "ETH", new Date("2026-09-26T00:00:00Z"));
  assert.ok(proposal);
  assert.equal(proposal.symbol, "ETH");
  assert.equal(proposal.side, "LONG");
  assert.equal(proposal.setup, "A");
  assert.equal(proposal.runner_fraction, 0.2);
  assert.deepEqual(proposal.targets, [{ type: "PRICE", fraction: 0.8, price: 160, r_multiple: null }]);
  assert.equal(proposal.provider, "human");
  assert.deepEqual(proposal.cancellation_conditions, ["mark below stop", "manual exit"]);
});
