import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { emptyLabForm, missingStructuralInputs, sameBound, visibleTicket } from "../data/thousandx-lab.ts";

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
  assert.match(ticket, /Live Lab policy adoption required/);
  assert.match(lab, /labClient\.load\(\)/);
  assert.equal(lab.includes("setInterval"), false);
  assert.equal(lab.includes("labClient.snapshot"), true);
  assert.match(lab, /useEffect\(\(\) => \{ void refresh\(\); \}, \[\]\)/);
  assert.match(lab, /Analyze/);
  assert.match(lab, /Paper analysis/);
  const result = fs.readFileSync(new URL("../components/thousandx-lab/RiskCheck.tsx", import.meta.url), "utf8");
  assert.match(result, /INPUT REQUIRED/);
  assert.match(result, /Setup and risk calculation/);
  assert.match(result, /NOT EVALUATED/);
  assert.equal(result.includes("Eligible hypothetical"), false);
  const editor = fs.readFileSync(new URL("../components/thousandx-lab/PlanEditor.tsx", import.meta.url), "utf8");
  assert.equal(editor.includes(">Theme<"), false);
  assert.match(lab, /Namespaced DEX markets are inspection-only/);
});

test("missing structural inputs and foreign tickets are not displayed", () => {
  const missing = missingStructuralInputs(emptyLabForm());
  assert.ok(missing.includes("direction"));
  assert.ok(missing.includes("entry"));
  assert.ok(missing.includes("stop"));
  assert.equal(sameBound({ scopeId: "a", marketId: "ETH", campaignId: "c", planRevision: 2, snapshotId: "s" }, { scopeId: "b", marketId: "ETH", campaignId: "c", planRevision: 2, snapshotId: "s" }), false);
  const ticket = { campaignId: "c", scopeId: "a", snapshotId: "s", marketId: "ETH", ticketText: "ETH ticket" };
  assert.equal(visibleTicket(ticket, { campaignId: "other", scopeId: "a", snapshotId: "s", marketId: "ETH" }), null);
  assert.equal(visibleTicket(ticket, { campaignId: "c", scopeId: "a", snapshotId: "s", marketId: "BTC" }), null);
  assert.equal(visibleTicket(ticket, { campaignId: "c", scopeId: "a", snapshotId: "", marketId: "ETH" })?.ticketText, "ETH ticket");
});
