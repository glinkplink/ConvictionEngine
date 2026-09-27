import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";

import { claimCatalog } from "../engine/thousandx-lab/echo.ts";
import { canonicalJson, sha256Text } from "../engine/thousandx-lab/hash.ts";
import { LAB_MACRO_VETO_REASON } from "../engine/thousandx-lab/macro.ts";
import { LAB_POLICY_ID, LAB_POLICY_V2_ID, LAB_STANDARD_PERPS_ONLY, LAB_THEME_CLASSIFICATION_INCOMPLETE, policyDigestFor } from "../engine/thousandx-lab/policy.ts";
import { validateCandleWindow, type LabCandle } from "../engine/thousandx-lab/indicators.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { openSqliteLabStore } from "../db/sqlite-thousandx-lab-store.ts";
import { createLabService } from "../lib/thousandx-lab/service.ts";
import { ALLOWED_INFO_TYPES, INFO_ENDPOINTS, assembleLabSnapshot, readLabMarket, type LabMarketFacts } from "../lib/thousandx-lab/snapshot.ts";
import { HyperliquidClient } from "../lib/hyperliquid-client.ts";

const NOW = new Date("2026-09-26T18:30:00.000Z");
const FOUR = 4 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

function rising(count: number, start: number, step: number, end: number): LabCandle[] {
  return Array.from({ length: count }, (_, index) => {
    const close = start + index * step;
    return { timeMs: end - (count - 1 - index) * DAY, open: close - 1, high: close + 1, low: close - 2, close, volume: 10 };
  });
}

function fourHour(): LabCandle[] {
  const lastOpen = Date.parse("2026-09-26T12:00:00.000Z");
  return Array.from({ length: 30 }, (_, index) => {
    const timeMs = lastOpen - (29 - index) * FOUR;
    const close = index === 29 ? 102 : 96;
    const high = index === 4 ? 160 : index === 22 ? 100 : 98;
    return { timeMs, open: close - 1, high, low: 92, close, volume: index === 29 ? 200 : 100 };
  });
}

function facts(): LabMarketFacts {
  return {
    requests: [], readErrors: [], mark: 104, funding: 0.00001, openInterest: null, szDecimals: 2, maxLeverage: 50,
    candles4h: fourHour(Date.parse("2026-09-26T16:00:00.000Z")),
    candles1d: rising(60, 100, 1, Date.parse("2026-09-26T00:00:00.000Z")),
    btcDaily: rising(60, 100, 0.2, Date.parse("2026-09-26T00:00:00.000Z")),
    tradingEquity: null, marginUsed: null, equitySource: "unknown", accountAsOf: null, orderCoverageComplete: true, orderCoverage: [],
  };
}

function proposal() {
  return {
    provider: "human", model_if_known: null, timestamp: "2026-09-26T18:00:00Z", symbol: "ETH", side: "LONG", setup: "B", decision: "ENTER",
    thesis: "paper pullback", strongest_bear_case: "reversal", factual_invalidation: "daily break", benchmark: "BTC", correlated_theme: "crypto-beta",
    reference_level: 100, support_zone: { low: 90, high: 110 }, entry_rungs: [{ price: 100, risk_weight: 1 }], structural_stop: 80,
    targets: [{ type: "PRICE", fraction: 0.5, price: 160, r_multiple: null }], runner_fraction: 0.5, expiry: "2026-10-26T18:00:00Z",
    positioning_assessment: "oi unknown", pullback_bars: 2, fresh_4h_signal: true,
  };
}

function serviceFor(db: Database.Database, now = NOW) {
  const store = openSqliteLabStore(db);
  return { store, service: createLabService(store, { now: () => now, reader: async () => facts() }) };
}

function operatorTicket(levels: unknown, patch: Record<string, unknown> = {}) {
  const read = levels as { status?: string; predicate?: string; proposal?: ReturnType<typeof proposal> };
  assert.equal(read.status, "STRUCTURE", read.predicate);
  if (!read.proposal) throw new Error("missing skeleton");
  return { ...read.proposal, ...patch };
}

test("paper check, ARM, replay, instruction, and completion stay local", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  assert.equal(scope.paper, true);
  assert.equal(scope.scope.policyId, LAB_POLICY_V2_ID);
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  assert.equal(snap.paper, true);
  assert.equal(snap.levels.status === "NO_STRUCTURE" || snap.levels.status === "STRUCTURE", true);
  assert.equal(snap.equitySource, "paper");
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels) });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, true, checked.reasons?.join("; "));
  assert.equal(checked.persistedAccount, true);
  assert.equal(checked.view?.theme, "Crypto");
  assert.equal(checked.view?.policyId, LAB_POLICY_V2_ID);
  assert.equal(checked.view?.eligibility, "calculated");
  assert.equal(checked.view?.macroPermission, "NOT EVALUATED");
  assert.equal(store.getCampaign(plan.campaignId)?.theme, "Crypto");
  const armed = await service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "same" });
  assert.equal(armed.submitted, false);
  assert.match(armed.ticketText, /MANUAL ONLY — nothing submitted/);
  assert.match(armed.ticketText, /PAPER/);
  const replay = await service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "same" });
  assert.equal(replay.idempotent, true);
  assert.equal(replay.receiptId, armed.receiptId);
  const ticket = service.ticket(plan.campaignId);
  assert.equal(ticket.ticketText, armed.ticketText);
  const instruction = service.act(plan.campaignId, { action: "close", phase: "instruction" });
  assert.equal(instruction.released, false);
  assert.equal(store.getCampaign(plan.campaignId)?.reserved, 1);
  assert.throws(() => service.act(plan.campaignId, { action: "close", phase: "operator-report", outcome: "closed" }), /UNKNOWN/);
  assert.equal(store.getCampaign(plan.campaignId)?.reserved, 1);
  const done = service.act(plan.campaignId, { action: "close", phase: "operator-report", outcome: "stopped", realizedPnl: -4 });
  assert.equal(done.released, true);
  assert.equal(store.getCampaign(plan.campaignId)?.reserved, 0);
  assert.equal(store.getCampaign(plan.campaignId)?.state, "CLOSED");
  const widened = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels, { thesis: "widened book" }) });
  assert.throws(() => service.act(widened.campaignId, { action: "add" }), /only cancel, reduce, close, and tighten/);
  assert.ok(service.violations(scope.scope.id).violations.some((item) => item.command === "add"));
  db.prepare("UPDATE lab1000x_campaigns SET state='HALTED', reserved=1 WHERE id=?").run(plan.campaignId);
  const halted = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels, { thesis: "halted exposure" }) });
  const haltedCheck = service.check(halted.campaignId, { snapshotId: snap.snapshotId });
  assert.ok((haltedCheck.assessment.bookRisk ?? 0) > 0);
  db.prepare("UPDATE lab1000x_arm_receipts SET ticket_json=?, ticket_text=? WHERE campaign_id=?").run(JSON.stringify({ totalNotional: 999999, leverage: 50 }), "TAMPERED FILLED 999999", plan.campaignId);
  const shown = service.ticket(plan.campaignId);
  assert.equal(shown.campaignId, plan.campaignId);
  assert.equal(shown.ticketText, armed.ticketText);
  assert.equal(shown.ticketText.includes("TAMPERED"), false);
  const exposure = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels, { thesis: "tampered receipt exposure" }) });
  const exposureCheck = service.check(exposure.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(exposureCheck.reasons?.includes("gross notional cap"), false);
  assert.equal(exposureCheck.reasons?.includes("margin reserve"), false);
  db.prepare("UPDATE lab1000x_arm_receipts SET canonical_bytes=? WHERE campaign_id=?").run("{}", plan.campaignId);
  assert.throws(() => service.ticket(plan.campaignId), /tamper/);
  db.close();
});

test("stale and future evidence do not move the latch, and live ARM is blocked", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const before = store.getAccount(scope.scope.id);
  db.prepare("UPDATE lab1000x_snapshots SET as_of=? WHERE id=?").run("2026-09-26T19:00:00.000Z", snap.snapshotId);
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels) });
  const future = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(future.allowed, false);
  assert.equal(future.persistedAccount, false);
  assert.equal(store.getAccount(scope.scope.id)?.revision, before?.revision);
  db.prepare("UPDATE lab1000x_snapshots SET as_of=? WHERE id=?").run("2026-09-26T18:00:00.000Z", snap.snapshotId);
  const stale = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(stale.persistedAccount, false);
  const live = service.createScope({ mode: "live-read", network: "mainnet", accountAddress: "0x0000000000000000000000000000000000000001" });
  assert.equal(live.scope.policyId, LAB_POLICY_ID);
  const livePlan = service.createPlan({ scopeId: live.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  await assert.rejects(() => service.arm(livePlan.campaignId, { checkId: "none", confirmation: "none", idempotencyKey: "live" }), /Live Lab policy adoption required/);
  assert.equal(store.receiptForCampaign(livePlan.campaignId), null);
  db.close();
});

test("tamper, rollback, reopen, and capacity", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-"));
  const file = path.join(dir, "lab.sqlite");
  const db = new Database(file);
  const { store, service } = serviceFor(db);
  assert.throws(() => store.transaction(() => { throw new Error("boom"); }), /boom/);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  assert.equal(store.listEvents(scope.scope.id).length, 0);
  db.close();
  const reopened = new Database(file);
  const again = serviceFor(reopened);
  assert.equal(again.store.getScope(scope.scope.id)?.mode, "paper");
  reopened.close();
});

test("network reader stays on the official Info allowlist", async () => {
  const calls: string[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    calls.push(`${url} ${JSON.parse(String(init?.body)).type}`);
    const body = JSON.parse(String(init?.body));
    if (body.type === "metaAndAssetCtxs") return Response.json([{ universe: [{ name: "BTC", szDecimals: 0, maxLeverage: 40 }] }, [{ markPx: "100", midPx: "100", funding: "0", openInterest: "1", prevDayPx: "90", dayNtlVlm: "1" }]]);
    if (body.type === "candleSnapshot") return Response.json([]);
    return Response.json([]);
  };
  const facts = await readLabMarket({ network: "testnet", mode: "paper", accountAddress: null, marketId: "BTC", dex: "", coin: "BTC", now: NOW }, fetcher);
  assert.ok(calls.every((call) => call.startsWith(INFO_ENDPOINTS.testnet)));
  assert.ok(calls.every((call) => ALLOWED_INFO_TYPES.has(call.split(" ")[1])));
  assert.equal(calls.filter((call) => call.endsWith("candleSnapshot")).length, 2);
  assert.equal(facts.szDecimals, 0);
  const client = new HyperliquidClient(async () => Response.json([{ universe: [{ name: "BTC", szDecimals: 0, maxLeverage: 40 }] }, [{ markPx: "1", midPx: "1", funding: "0", openInterest: "1", prevDayPx: "1", dayNtlVlm: "1" }]]));
  const context = (await client.getMarketContexts("")).get("BTC");
  assert.equal(context?.szDecimals, 0);
  assert.equal(context?.maxLeverage, 40);
  const coverage = await new HyperliquidClient(async (_url, init) => {
    const type = JSON.parse(String(init?.body)).type;
    if (type === "frontendOpenOrders") return Response.json([{ coin: "BTC" }, { coin: "BTC", oid: 1, side: "B", limitPx: "1", sz: "1" }]);
    return Response.json([]);
  }).getOpenOrdersCoverage("0x0000000000000000000000000000000000000001", "");
  assert.equal(coverage.complete, false);
  assert.equal(coverage.malformedCount, 1);
  const completed = validateCandleWindow(fourHour(), FOUR, NOW.getTime(), 21);
  assert.equal(completed.error, null);
});

test("concurrent ARM cannot spend the same last slot", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-race-"));
  const file = path.join(dir, "lab.sqlite");
  const db = new Database(file);
  const { service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const coins = ["ETH", "SOL", "AVAX", "LINK"] as const;
  const snaps = new Map<string, Awaited<ReturnType<typeof service.takeSnapshot>>>();
  for (const coin of coins) snaps.set(coin, await service.takeSnapshot({ scopeId: scope.scope.id, marketId: coin, dex: "", coin }));
  const planFor = (coin: string, thesis: string) => {
    const market = snaps.get(coin);
    if (!market) throw new Error(coin);
    return service.createPlan({ scopeId: scope.scope.id, marketId: coin, dex: "", coin, snapshotId: market.snapshotId, proposal: operatorTicket(market.levels, { thesis }) });
  };
  const plans = [planFor("ETH", "race 0"), planFor("SOL", "race 1")];
  const checks = plans.map((plan, index) => service.check(plan.campaignId, { snapshotId: snaps.get(index === 0 ? "ETH" : "SOL")?.snapshotId ?? "" }));
  assert.ok(checks.every((item) => item.allowed), checks.map((item) => item.reasons?.join("; ")).join(" | "));
  for (const [index, coin] of ["AVAX", "LINK"].entries()) {
    const filler = planFor(coin, `filler ${index}`);
    const checked = service.check(filler.campaignId, { snapshotId: snaps.get(coin)?.snapshotId ?? "" });
    assert.equal(checked.allowed, true, checked.reasons?.join("; "));
    await service.arm(filler.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: `filler-${index}` });
  }
  db.close();
  const args = checks.map((item, index) => JSON.stringify({ file, campaignId: plans[index].campaignId, checkId: item.checkId, confirmation: item.ticketDigest, key: `race-${index}` }));
  const results = await Promise.all(args.map((payload) => runChild(payload)));
  assert.equal(results.filter((item) => item.ok).length, 1, JSON.stringify(results));
  const verify = new Database(file);
  const armed = verify.prepare("SELECT COUNT(*) AS count FROM lab1000x_campaigns WHERE state='ARMED'").get() as { count: number };
  assert.equal(armed.count, 3);
  verify.close();
});

type ChildResult = { ok: boolean; error: string; code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string };

function runChild(payload: string): Promise<ChildResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", "--import", "./tests/alias-loader.mjs", "tests/1000x-lab-arm-child.mts", payload], { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      const line = stdout.trim().split("\n").filter((item) => item.length > 0).at(-1);
      let parsed: { ok?: boolean; error?: string } = {};
      let parseError = "";
      if (!line) parseError = "child produced no stdout";
      else {
        try { parsed = JSON.parse(line) as { ok?: boolean; error?: string }; }
        catch (error) { parseError = error instanceof Error ? error.message : "stdout was not JSON"; }
      }
      resolve({
        ok: parsed.ok === true && code === 0 && signal === null,
        error: parsed.error || parseError,
        code,
        signal,
        stdout,
        stderr,
      });
    };
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => {
      stderr += error.message;
      finish(null, null);
    });
    child.on("close", (code, signal) => finish(code, signal));
  });
}

test("digest helper stays canonical", () => {
  assert.equal(sha256Text(canonicalJson({ b: 1, a: 2 })), sha256Text(canonicalJson({ a: 2, b: 1 })));
});

test("additive migration creates the lab tables on a disposable database", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-migrate-"));
  const db = new Database(path.join(dir, "migrate.sqlite"));
  db.exec(fs.readFileSync(path.join(process.cwd(), "drizzle/0008_lab1000x.sql"), "utf8"));
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'lab1000x_%' ORDER BY name").all() as Array<{ name: string }>;
  assert.deepEqual(names.map((row) => row.name), [
    "lab1000x_account_state", "lab1000x_arm_receipts", "lab1000x_campaigns", "lab1000x_cashflows", "lab1000x_checks", "lab1000x_events",
    "lab1000x_jev_collections", "lab1000x_milestones", "lab1000x_oi_samples", "lab1000x_plans", "lab1000x_scopes", "lab1000x_snapshots", "lab1000x_violations",
  ]);
  db.close();
});

test("BTC uses its own daily history and stays blocked on relative strength", async () => {
  const end = Date.parse("2026-09-26T00:00:00.000Z");
  const daily = rising(60, 100, 1, end);
  const slower = rising(60, 100, 0.2, end);
  const assembled = assembleLabSnapshot({
    facts: { ...facts(), candles1d: daily, btcDaily: slower }, oiSamples: [], now: NOW, network: "testnet", marketId: "BTC", dex: "", coin: "BTC", displaySymbol: "BTC", accountAddress: null, equitySource: "paper", tradingEquity: 280,
  });
  assert.equal(assembled.relReturn7d, 0);
  assert.equal(assembled.relReturn20d, 0);
  const eth = assembleLabSnapshot({
    facts: { ...facts(), candles1d: daily, btcDaily: slower }, oiSamples: [], now: NOW, network: "testnet", marketId: "ETH", dex: "", coin: "ETH", displaySymbol: "ETH", accountAddress: null, equitySource: "paper", tradingEquity: 280,
  });
  assert.ok(eth.relReturn20d !== null && eth.relReturn20d > 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-btc-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "BTC", dex: "", coin: "BTC" });
  assert.throws(() => service.createPlan({ scopeId: scope.scope.id, marketId: "BTC", dex: "", coin: "BTC", snapshotId: snap.snapshotId, proposal: { ...proposal(), symbol: "BTC" } }), /not a relative-strength leader/);
  assert.equal(store.listCampaigns(scope.scope.id).some((row) => row.marketId === "BTC"), false);
  db.close();
});

test("paper loss posts once, partial close does not double count, and reserve transfers conserve NAV", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-pnl-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels) });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, true, checked.reasons?.join("; "));
  await service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "pnl" });
  assert.equal(store.getAccount(scope.scope.id)?.paperTradingEquity, 280);
  service.act(plan.campaignId, { action: "close", phase: "operator-report", outcome: "stopped", realizedPnl: -100 });
  assert.equal(store.getAccount(scope.scope.id)?.paperTradingEquity, 180);
  assert.equal(store.getCampaign(plan.campaignId)?.exitReason, "stopout");
  assert.equal(store.getCampaign(plan.campaignId)?.actualNetPnl, -100);
  const replay = service.act(plan.campaignId, { action: "close", phase: "operator-report", outcome: "stopped", realizedPnl: -100 });
  assert.equal(replay.idempotent, true);
  assert.equal(store.getAccount(scope.scope.id)?.paperTradingEquity, 180);
  assert.throws(() => service.act(plan.campaignId, { action: "close", phase: "operator-report", outcome: "closed", realizedPnl: 0 }), /immutable/);
  assert.equal(store.getCampaign(plan.campaignId)?.exitReason, "stopout");
  assert.equal(store.getCampaign(plan.campaignId)?.actualNetPnl, -100);
  assert.equal(store.getAccount(scope.scope.id)?.paperTradingEquity, 180);
  const second = service.createScope({ mode: "paper", network: "testnet" });
  const secondSnap = await service.takeSnapshot({ scopeId: second.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const partial = service.createPlan({ scopeId: second.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: secondSnap.snapshotId, proposal: operatorTicket(secondSnap.levels, { thesis: "partial then total" }) });
  const partialCheck = service.check(partial.campaignId, { snapshotId: secondSnap.snapshotId });
  await service.arm(partial.campaignId, { checkId: partialCheck.checkId, confirmation: partialCheck.ticketDigest, idempotencyKey: "partial" });
  service.act(partial.campaignId, { action: "reduce", phase: "operator-report", realizedPnl: -40 });
  assert.equal(store.getAccount(second.scope.id)?.paperTradingEquity, 240);
  service.act(partial.campaignId, { action: "close", phase: "operator-report", outcome: "closed", realizedPnl: -100 });
  assert.equal(store.getAccount(second.scope.id)?.paperTradingEquity, 180);
  assert.equal(store.getCampaign(partial.campaignId)?.actualNetPnl, -100);
  assert.throws(() => service.cashflow({ scopeId: scope.scope.id, kind: "withdraw", amount: 1, note: "too much principal" }), /withdrawal/);
  assert.equal(store.getAccount(scope.scope.id)?.paperTradingEquity, 180);
  const moved = service.cashflow({ scopeId: scope.scope.id, kind: "reserve_transfer", amount: 50, note: "protect" });
  assert.equal(moved.tradingEquity, 130);
  assert.equal(moved.reserve, 50);
  assert.equal(moved.nav, 180);
  const returned = service.cashflow({ scopeId: scope.scope.id, kind: "reserve_return", amount: 20, note: "return" });
  assert.equal(returned.tradingEquity, 150);
  assert.equal(returned.reserve, 30);
  assert.equal(returned.nav, 180);
  assert.throws(() => service.cashflow({ scopeId: scope.scope.id, kind: "reserve_transfer", amount: 1000, note: "too much" }), /reserve transfer/);
  assert.throws(() => service.cashflow({ scopeId: scope.scope.id, kind: "reserve_return", amount: 80, note: "too much" }), /reserve return/);
  assert.equal(store.getAccount(scope.scope.id)?.paperTradingEquity, 150);
  db.close();
});

test("draft revision updates campaign identity and invalidates the previous check", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-revise-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels) });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  const skeleton = operatorTicket(snap.levels);
  assert.throws(() => service.revisePlan(plan.campaignId, { snapshotId: snap.snapshotId, proposal: { ...skeleton, side: "SHORT", setup: "A", structural_stop: 120, targets: [{ type: "PRICE", fraction: 0.5, price: 40, r_multiple: null }], expiry: "2026-10-26T18:00:00Z" } }), /operator skeleton/);
  const revised = service.revisePlan(plan.campaignId, { snapshotId: snap.snapshotId, proposal: { ...skeleton, thesis: "revised thesis", correlated_theme: "other-theme" } });
  assert.equal(revised.revision, 2);
  const row = store.getCampaign(plan.campaignId);
  assert.equal(row?.side, "LONG");
  assert.equal(row?.setup, skeleton.setup);
  assert.equal(row?.theme, "Crypto");
  assert.equal(row?.thesis, "revised thesis");
  assert.equal(store.latestPlan(plan.campaignId)?.revision, 2);
  const stored = db.prepare("SELECT valid FROM lab1000x_checks WHERE id=?").get(checked.checkId) as { valid: number };
  assert.equal(stored.valid, 0);
  db.close();
});

test("failed live equity is not replaced by the paper book", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-live-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  const service = createLabService(store, { now: () => NOW, reader: async () => ({ ...facts(), tradingEquity: 999, equitySource: "unknown" }) });
  const scope = service.createScope({ mode: "live-read", network: "mainnet", accountAddress: "0x0000000000000000000000000000000000000001" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  assert.equal(snap.equitySource, "unknown");
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, false);
  assert.ok(checked.reasons?.includes("account state UNKNOWN"));
  assert.equal(store.getAccount(scope.scope.id)?.paperTradingEquity, 280);
  assert.notEqual(checked.assessment.riskBasis, 999);
  db.close();
});

test("JEV collection cannot change a deterministic check", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-jev-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const core = (result: { allowed?: boolean; reasons?: string[]; ticket?: unknown; view?: { dollarRisk: number | null; direction: string; theme?: string; macroPermission?: string; eligibility?: string; quantities?: number[] } }) => ({ allowed: result.allowed, reasons: result.reasons, ticket: result.ticket, dollarRisk: result.view?.dollarRisk, direction: result.view?.direction, theme: result.view?.theme, macroPermission: result.view?.macroPermission, eligibility: result.view?.eligibility, quantities: result.view?.quantities });
  const store = openSqliteLabStore(db);
  let calls = 0;
  const service = createLabService(store, {
    now: () => NOW,
    reader: async () => facts(),
    jevApiKey: "test-key",
    jevTimeoutMs: 40,
    jevFetch: async (_url, init) => {
      calls += 1;
      const request = JSON.parse(String(init?.body ?? "{}")) as { model?: string; questions?: Record<string, { type?: string; criteria?: Record<string, string> }> };
      const answers: Record<string, unknown> = {};
      for (const [id, question] of Object.entries(request.questions ?? {})) {
        const labels = Object.keys(question.criteria ?? {});
        const probabilities = Object.fromEntries(labels.map((label, index) => [label, index === 0 ? 1 : 0]));
        answers[id] = { type: "choice", choice: labels[0], probabilities, confidence: 1 };
      }
      const serialized = String(init?.body ?? "");
      assert.equal(serialized.includes("accountAddress"), false);
      assert.equal(serialized.includes("tradingEquity"), false);
      assert.equal(serialized.includes("ACTIONABLE"), false);
      assert.equal(serialized.includes("\"type\":\"label\""), false);
      assert.equal(request.model, "jev-latest");
      assert.equal(Object.values(request.questions ?? {}).every((question) => question.type === "choice" && typeof question.criteria === "object"), true);
      return Response.json({ model: "jev-1.13.0", answers, usage: { input_tokens: 20, output_tokens: 20 } });
    },
  });
  const scope = service.createScope({ mode: "paper", network: "mainnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels) });
  const before = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  const collected = await service.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId });
  const after = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(collected.collection, "partially captured");
  assert.match(collected.reason ?? "", /missing evidence: positioning_quality/);
  assert.equal(collected.influencedDecision, false);
  assert.deepEqual(core(before), core(after));
  assert.equal(calls, 1);
  const observation = store.listObservations(scope.scope.id).at(-1);
  assert.equal(observation?.requestedModel, "jev-latest");
  assert.equal(observation?.resolvedModel, "jev-1.13.0");
  assert.equal(observation?.answersJson.includes("probabilities"), true);
  assert.equal(observation?.answersJson.includes("accountAddress"), false);
  assert.equal(observation?.outcomeJson, null);
  const again = await service.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId });
  assert.equal(again.collection, "partially captured");
  assert.equal(store.listObservations(scope.scope.id).length, 1);
  const failing = createLabService(store, { now: () => NOW, reader: async () => facts(), jevApiKey: "test-key", jevFetch: async () => Response.json({ error: "no" }, { status: 500 }) });
  const failed = await failing.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId });
  assert.equal(failed.collection, "unavailable");
  assert.deepEqual(core(service.check(plan.campaignId, { snapshotId: snap.snapshotId })), core(before));
  const hanging = createLabService(store, {
    now: () => NOW, reader: async () => facts(), jevApiKey: "test-key", jevTimeoutMs: 20,
    jevFetch: (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    }),
  });
  const timed = await hanging.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId });
  assert.equal(timed.collection, "unavailable");
  assert.match(timed.reason ?? "", /timed out/);
  assert.deepEqual(core(service.check(plan.campaignId, { snapshotId: snap.snapshotId })), core(before));
  let configuredCalls = 0;
  const unconfigured = createLabService(store, { now: () => NOW, reader: async () => facts(), jevApiKey: null, jevFetch: async () => { configuredCalls += 1; return Response.json({}); } });
  const missing = await unconfigured.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId });
  assert.equal(missing.collection, "unavailable");
  assert.equal(configuredCalls, 0);
  const retried = await service.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId });
  assert.equal(retried.collection, "partially captured");
  assert.equal(store.listAttempts(scope.scope.id).some((attempt) => attempt.status === "NOT CONFIGURED"), true);
  const account = "0x1111111111111111111111111111111111111111";
  let liveCalls = 0;
  const live = createLabService(store, {
    now: () => NOW,
    reader: async () => ({ ...facts(), tradingEquity: 424242.42, equitySource: "venue", accountAsOf: NOW.toISOString() }),
    jevApiKey: "test-key",
    jevFetch: async (_url, init) => {
      liveCalls += 1;
      const serialized = String(init?.body ?? "");
      assert.equal(serialized.toLowerCase().includes(account), false);
      assert.equal(serialized.includes("test-key"), false);
      assert.equal(serialized.includes("424242.42"), false);
      const request = JSON.parse(serialized) as { questions?: Record<string, { criteria?: Record<string, string> }> };
      const answers: Record<string, unknown> = {};
      for (const [id, question] of Object.entries(request.questions ?? {})) {
        const labels = Object.keys(question.criteria ?? {});
        const winner = labels.at(-1) ?? labels[0];
        answers[id] = { type: "choice", choice: winner, probabilities: Object.fromEntries(labels.map((label) => [label, label === winner ? 1 : 0])), confidence: 0.2 };
      }
      return Response.json({ model: "jev-1.13.0", answers, usage: { input_tokens: 4, output_tokens: 4 } });
    },
  });
  const liveScope = live.createScope({ mode: "live-read", network: "mainnet", accountAddress: account });
  const liveSnap = await live.takeSnapshot({ scopeId: liveScope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const disagreed = await live.collectShadow({ scopeId: liveScope.scope.id, snapshotId: liveSnap.snapshotId });
  assert.equal(liveCalls, 1);
  assert.equal(disagreed.collection, "partially captured");
  assert.equal(disagreed.influencedDecision, false);
  assert.deepEqual(core(service.check(plan.campaignId, { snapshotId: snap.snapshotId })), core(before));
  const research = service.research(liveScope.scope.id);
  assert.match(research.samplingRule, /completed 4H bar/);
  assert.match(research.futureEvaluation, /Unresolved outcomes stay unknown/);
  assert.equal(research.observations.length, 1);
  assert.equal(research.observations[0]?.outcomeJson, null);
  assert.equal(research.assessments.some((row) => row.analysisId === liveSnap.assessment.analysisId), true);
  await assert.rejects(() => live.collectShadow({ scopeId: liveScope.scope.id, snapshotId: liveSnap.snapshotId, analysisId: "stale-analysis" }), /analysis identity/);
  assert.equal(liveCalls, 1);
  let gapCalls = 0;
  const gapped = createLabService(store, {
    now: () => NOW,
    reader: async () => ({ ...facts(), candles4h: fourHour().map((candle) => ({ ...candle, timeMs: candle.timeMs - 2 * 24 * 60 * 60 * 1000 })) }),
    jevApiKey: "test-key",
    jevFetch: async () => { gapCalls += 1; return Response.json({}); },
  });
  const gapScope = gapped.createScope({ mode: "paper", network: "testnet" });
  const gapSnap = await gapped.takeSnapshot({ scopeId: gapScope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  assert.equal(gapSnap.assessment.analysisState, "INSUFFICIENT");
  const gapCollected = await gapped.collectShadow({ scopeId: gapScope.scope.id, snapshotId: gapSnap.snapshotId });
  assert.equal(gapCalls, 0);
  assert.equal(gapCollected.collection, "unavailable");
  assert.equal(store.listAttempts(gapScope.scope.id).some((attempt) => attempt.status === "INSUFFICIENT"), true);
  assert.equal(store.listCampaigns(gapScope.scope.id).length, 0);
  db.close();
});

test("submitted theme labels cannot split Crypto exposure", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-theme-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const ethSnap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const ethPlan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: ethSnap.snapshotId, proposal: operatorTicket(ethSnap.levels, { correlated_theme: "crypto-beta" }) });
  const eth = service.check(ethPlan.campaignId, { snapshotId: ethSnap.snapshotId });
  assert.equal(eth.allowed, true, eth.reasons?.join("; "));
  assert.equal(eth.view?.theme, "Crypto");
  assert.equal(store.getCampaign(ethPlan.campaignId)?.theme, "Crypto");
  await service.arm(ethPlan.campaignId, { checkId: eth.checkId, confirmation: eth.ticketDigest, idempotencyKey: "eth-theme" });
  const solSnap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL" });
  const solPlan = service.createPlan({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL", snapshotId: solSnap.snapshotId, proposal: operatorTicket(solSnap.levels, { thesis: "sol pullback", correlated_theme: "crypto-beta-2" }) });
  const sol = service.check(solPlan.campaignId, { snapshotId: solSnap.snapshotId });
  assert.equal(sol.allowed, true, sol.reasons?.join("; "));
  assert.equal(sol.view?.theme, "Crypto");
  assert.equal(store.getCampaign(solPlan.campaignId)?.theme, "Crypto");
  assert.ok((sol.view?.themeRisk ?? 0) > (sol.assessment?.r0 ?? 0));
  db.prepare("UPDATE lab1000x_campaigns SET coin=?, dex=? WHERE id=?").run("AAPL", "xyz", ethPlan.campaignId);
  const next = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: ethSnap.snapshotId, proposal: operatorTicket(ethSnap.levels, { thesis: "after unclassified book", correlated_theme: "Crypto" }) });
  const blocked = service.check(next.campaignId, { snapshotId: ethSnap.snapshotId });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reasons?.includes(LAB_THEME_CLASSIFICATION_INCOMPLETE));
  assert.deepEqual(blocked.view?.quantities, []);
  assert.equal(blocked.view?.eligibility, "blocked");
  await assert.rejects(() => service.arm(next.campaignId, { checkId: blocked.checkId, confirmation: blocked.ticketDigest, idempotencyKey: "no-capacity" }), new RegExp(LAB_THEME_CLASSIFICATION_INCOMPLETE));
  assert.equal(store.receiptForCampaign(next.campaignId), null);
  db.close();
});

test("an unclassified market cannot be sized or armed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-unclassified-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "xyz:AAPL", dex: "xyz", coin: "AAPL" });
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "xyz:AAPL", dex: "xyz", coin: "AAPL", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels, { correlated_theme: "Crypto", thesis: "labeled crypto" }) });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, false);
  assert.ok(checked.reasons?.includes(LAB_THEME_CLASSIFICATION_INCOMPLETE));
  assert.ok(checked.reasons?.includes(LAB_STANDARD_PERPS_ONLY));
  assert.equal(checked.view?.theme, "UNCLASSIFIED");
  assert.equal(checked.view?.eligibility, "blocked");
  assert.deepEqual(checked.view?.quantities, []);
  assert.equal(checked.view?.dollarRisk, null);
  await assert.rejects(() => service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "unclassified" }), new RegExp(LAB_STANDARD_PERPS_ONLY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(store.receiptForCampaign(plan.campaignId), null);
  assert.equal(store.getCampaign(plan.campaignId)?.state, "DRAFT");
  db.close();
});

test("namespaced markets can be snapshotted and cannot be sized or armed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-hip3-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const standardSnap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const standard = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: standardSnap.snapshotId, proposal: operatorTicket(standardSnap.levels) });
  const standardCheck = service.check(standard.campaignId, { snapshotId: standardSnap.snapshotId });
  assert.equal(standardCheck.allowed, true, standardCheck.reasons?.join("; "));
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "xyz:GOLD", dex: "xyz", coin: "GOLD" });
  assert.equal(typeof snap.snapshotId, "string");
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "xyz:GOLD", dex: "xyz", coin: "GOLD", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels, { thesis: "namespaced gold" }) });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, false);
  assert.ok(checked.reasons?.includes(LAB_STANDARD_PERPS_ONLY));
  assert.deepEqual(checked.view?.quantities, []);
  assert.equal(checked.view?.eligibility, "blocked");
  await assert.rejects(() => service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "hip3" }), new RegExp(LAB_STANDARD_PERPS_ONLY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(store.receiptForCampaign(plan.campaignId), null);
  db.close();
});

test("CE macro permission stays unevaluated unless a fresh B2 or C fact is supplied", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-macro-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  let fact: { code: string; fresh: boolean } | null = null;
  const { store } = serviceFor(db);
  const gated = createLabService(store, { now: () => NOW, reader: async () => facts(), macroFact: () => fact });
  const scope = gated.createScope({ mode: "paper", network: "testnet" });
  const snap = await gated.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const first = gated.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels) });
  const open = gated.check(first.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(open.allowed, true, open.reasons?.join("; "));
  assert.equal(open.view?.macroPermission, "NOT EVALUATED");
  assert.equal(open.view?.eligibility, "calculated");
  await gated.arm(first.campaignId, { checkId: open.checkId, confirmation: open.ticketDigest, idempotencyKey: "macro-open" });
  fact = { code: "B2", fresh: true };
  const vetoed = gated.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels, { thesis: "b2 new risk" }) });
  const blocked = gated.check(vetoed.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reasons?.includes(LAB_MACRO_VETO_REASON));
  assert.equal(blocked.view?.macroPermission, "VETO");
  assert.deepEqual(blocked.view?.quantities, []);
  assert.equal(store.getCampaign(first.campaignId)?.state, "ARMED");
  fact = { code: "C1", fresh: true };
  const cState = gated.check(vetoed.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(cState.allowed, false);
  assert.ok(cState.reasons?.includes(LAB_MACRO_VETO_REASON));
  fact = { code: "B1", fresh: true };
  const b1Snap = await gated.takeSnapshot({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL" });
  const b1 = gated.createPlan({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL", snapshotId: b1Snap.snapshotId, proposal: operatorTicket(b1Snap.levels, { thesis: "b1 has no lab map" }) });
  const b1Check = gated.check(b1.campaignId, { snapshotId: b1Snap.snapshotId });
  assert.equal(b1Check.allowed, true, b1Check.reasons?.join("; "));
  assert.equal(b1Check.view?.macroPermission, "NOT EVALUATED");
  assert.equal(store.getCampaign(first.campaignId)?.state, "ARMED");
  fact = { code: "B2", fresh: false };
  const staleSnap = await gated.takeSnapshot({ scopeId: scope.scope.id, marketId: "AVAX", dex: "", coin: "AVAX" });
  const stale = gated.createPlan({ scopeId: scope.scope.id, marketId: "AVAX", dex: "", coin: "AVAX", snapshotId: staleSnap.snapshotId, proposal: operatorTicket(staleSnap.levels, { thesis: "stale macro" }) });
  const staleCheck = gated.check(stale.campaignId, { snapshotId: staleSnap.snapshotId });
  assert.equal(staleCheck.view?.macroPermission, "NOT EVALUATED");
  assert.equal(staleCheck.reasons?.includes(LAB_MACRO_VETO_REASON), false);
  assert.equal(store.getCampaign(first.campaignId)?.state, "ARMED");
  db.close();
});

test("v2 writes keep the nearest-swing gate, frozen facts, and ARM idempotency ahead of refresh", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-v2-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  let clock = NOW.getTime();
  let reads = 0;
  const store = openSqliteLabStore(db);
  const service = createLabService(store, { now: () => new Date(clock), reader: async () => { reads += 1; return facts(); } });
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const near = facts();
  near.candles4h = near.candles4h.map((candle) => ({ ...candle, high: candle.high > 150 ? 101 : candle.high }));
  const blocked = createLabService(store, { now: () => new Date(clock), reader: async () => near });
  const nearSnap = await blocked.takeSnapshot({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL" });
  assert.throws(() => blocked.createPlan({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL", snapshotId: nearSnap.snapshotId, proposal: { ...proposal(), symbol: "SOL", thesis: "inside 3R" } }), /no opposing swing|inside 3R|operator skeleton/);
  assert.equal(store.listCampaigns(scope.scope.id).some((row) => row.marketId === "SOL"), false);
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels) });
  const factsRow = store.listEvents(scope.scope.id).find((row) => row.kind === "PLAN_FACTS");
  assert.ok(factsRow);
  const sealed = JSON.parse(factsRow?.payloadJson ?? "{}") as { digest?: string; facts?: { planId?: string; proposalHash?: string } };
  assert.equal(sealed.facts?.planId, plan.planId);
  db.prepare("UPDATE lab1000x_events SET payload_json=? WHERE id=?").run(JSON.stringify({ digest: "tampered", facts: { planId: plan.planId } }), factsRow?.id);
  assert.throws(() => service.check(plan.campaignId, { snapshotId: snap.snapshotId }), /plan facts/);
  db.prepare("UPDATE lab1000x_events SET payload_json=? WHERE id=?").run(factsRow?.payloadJson, factsRow?.id);
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, true, checked.reasons?.join("; "));
  const readsAtCheck = reads;
  clock += 120_000;
  const refreshed = await service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "refresh" }) as { refreshed?: boolean; confirmationRequired?: boolean; checkId?: string; ticketDigest?: string; submitted?: boolean };
  assert.equal(refreshed.refreshed, true);
  assert.equal(refreshed.confirmationRequired, true);
  assert.notEqual(refreshed.checkId, checked.checkId);
  assert.ok(reads > readsAtCheck);
  assert.equal(store.receiptForCampaign(plan.campaignId), null);
  await assert.rejects(() => service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "stale-confirm" }), /confirmation does not match the current check/);
  const locked = await service.arm(plan.campaignId, { checkId: refreshed.checkId, confirmation: refreshed.ticketDigest, idempotencyKey: "refresh" });
  assert.equal(locked.submitted, false);
  const readsAtLock = reads;
  clock += 120_000;
  const replay = await service.arm(plan.campaignId, { checkId: refreshed.checkId, confirmation: refreshed.ticketDigest, idempotencyKey: "refresh" });
  assert.equal(replay.idempotent, true);
  assert.equal(replay.receiptId, locked.receiptId);
  assert.equal(reads, readsAtLock);
  const receipt = store.receiptForCampaign(plan.campaignId);
  assert.match(receipt?.canonicalBytes ?? "", /planFactsDigest/);
  assert.match(receipt?.canonicalBytes ?? "", new RegExp(sealed.digest ?? "missing"));
  db.prepare("UPDATE lab1000x_scopes SET policy_digest=? WHERE id=?").run(policyDigestFor(LAB_POLICY_ID), scope.scope.id);
  assert.throws(() => service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: { ...proposal(), thesis: "crossed digest" } }), /digest mismatch/);
  void nearSnap;
  db.close();
});

function riskShape(check: { allowed?: boolean; reasons?: string[]; assessment?: { r0?: number | null }; view?: { quantities?: number[]; dollarRisk?: number | null } } | undefined) {
  return {
    allowed: check?.allowed,
    reasons: [...(check?.reasons ?? [])].sort(),
    r0: check?.assessment?.r0,
    quantities: check?.view?.quantities,
    dollarRisk: check?.view?.dollarRisk,
  };
}

function echoOutput(promptContext: string) {
  const parsed = JSON.parse(promptContext) as { envelope: Record<string, unknown>; claimCatalog?: unknown };
  assert.deepEqual(parsed.claimCatalog, claimCatalog(parsed.envelope));
  return {
    ok: true as const,
    output: {
      qualitative: { claims: ["reference"], explanation: "This remains a note." },
      immutable_confirmation: parsed.envelope,
    },
    model: "gpt-test",
    reasoningEffort: "low",
  };
}

test("successful enrichment keeps the skeleton and can be checked and armed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-enrich-ok-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  const service = createLabService(store, {
    now: () => NOW,
    reader: async () => facts(),
    codexEnabled: true,
    codexRun: async (input) => echoOutput(input.promptContext),
  });
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const skeleton = operatorTicket(snap.levels);
  const saved = await service.analyze({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, coin: "ETH" });
  assert.equal(saved.status, "SAVED");
  assert.equal(saved.enrichment, "AVAILABLE");
  assert.equal(saved.proposal?.thesis, skeleton.thesis);
  assert.equal(saved.proposal?.strongest_bear_case, skeleton.strongest_bear_case);
  assert.equal(saved.proposal?.factual_invalidation, skeleton.factual_invalidation);
  assert.equal(saved.proposal?.positioning_assessment, skeleton.positioning_assessment);
  assert.match(saved.proposal?.evidence_for.join(" ") ?? "", /Reference is /);
  assert.equal(saved.proposal?.structural_stop, skeleton.structural_stop);
  assert.equal(saved.proposal?.expiry, skeleton.expiry);
  assert.deepEqual(saved.proposal?.targets, skeleton.targets);
  assert.equal(saved.check?.allowed, true, saved.check?.reasons?.join("; "));
  const disabledDb = new Database(path.join(dir, "fallback.sqlite"));
  const disabledStore = openSqliteLabStore(disabledDb);
  const disabled = createLabService(disabledStore, { now: () => NOW, reader: async () => facts(), codexEnabled: false });
  const disabledScope = disabled.createScope({ mode: "paper", network: "testnet" });
  const disabledSnap = await disabled.takeSnapshot({ scopeId: disabledScope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const fallback = await disabled.analyze({ scopeId: disabledScope.scope.id, snapshotId: disabledSnap.snapshotId, coin: "ETH" });
  assert.equal(fallback.enrichment, "DISABLED");
  assert.equal(fallback.proposal?.thesis, operatorTicket(disabledSnap.levels).thesis);
  assert.deepEqual(riskShape(saved.check), riskShape(fallback.check));
  assert.equal(store.getCampaign(saved.campaignId ?? "")?.thesisId, disabledStore.getCampaign(fallback.campaignId ?? "")?.thesisId);
  const armed = await service.arm(saved.campaignId ?? "", { checkId: saved.check?.checkId ?? "", confirmation: saved.check?.ticketDigest ?? "", idempotencyKey: "enriched-arm" });
  assert.equal(armed.submitted, false);
  assert.match(store.receiptForCampaign(saved.campaignId ?? "")?.canonicalBytes ?? "", /planFactsDigest/);
  const live = service.createScope({ mode: "live-read", network: "mainnet", accountAddress: "0x0000000000000000000000000000000000000001" });
  await assert.rejects(() => service.analyze({ scopeId: live.scope.id, snapshotId: snap.snapshotId, coin: "ETH" }), /snapshot identity does not match/);
  disabledDb.close();
  db.close();
});

test("disabled, unavailable, timeout, and rejected enrichment keep the deterministic ticket", async () => {
  const modes = [
    { name: "disabled", enabled: false, run: async () => ({ ok: true as const, output: {}, model: null, reasoningEffort: null }) },
    { name: "unavailable", enabled: true, run: async () => { throw new Error("codex binary missing"); } },
    { name: "timeout", enabled: true, run: async () => ({ ok: false as const, status: "TIMEOUT" as const, reason: "Codex timed out" }) },
    { name: "rejected", enabled: true, run: async (input: { promptContext: string }) => {
      const parsed = JSON.parse(input.promptContext) as { envelope: { structuralStop?: number } };
      const broken = echoOutput(input.promptContext);
      return { ...broken, output: { ...broken.output, immutable_confirmation: { ...parsed.envelope, structuralStop: (parsed.envelope.structuralStop ?? 0) + 1 } } };
    } },
  ];
  for (const mode of modes) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ce-lab-${mode.name}-`));
    const db = new Database(path.join(dir, "lab.sqlite"));
    const store = openSqliteLabStore(db);
    let calls = 0;
    const service = createLabService(store, {
      now: () => NOW,
      reader: async () => facts(),
      codexEnabled: mode.enabled,
      codexRun: async (input) => {
        calls += 1;
        return mode.run(input);
      },
    });
    const scope = service.createScope({ mode: "paper", network: "testnet" });
    const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
    const saved = await service.analyze({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, coin: "ETH" });
    assert.equal(saved.status, "SAVED", mode.name);
    assert.equal(saved.proposal?.thesis, operatorTicket(snap.levels).thesis, mode.name);
    assert.equal(saved.proposal?.structural_stop, operatorTicket(snap.levels).structural_stop, mode.name);
    assert.equal(saved.proposal?.expiry, operatorTicket(snap.levels).expiry, mode.name);
    assert.equal(saved.check?.allowed, true, `${mode.name}: ${saved.check?.reasons?.join("; ")}`);
    assert.equal(calls, mode.enabled ? 1 : 0, mode.name);
    const provenance = store.listEvents(scope.scope.id).find((row) => row.kind === "ENRICHMENT");
    const recorded = JSON.parse(provenance?.payloadJson ?? "{}") as { status?: string; snapshotId?: string };
    assert.equal(recorded.snapshotId, snap.snapshotId);
    if (mode.name === "disabled") assert.equal(recorded.status, "DISABLED");
    if (mode.name === "unavailable") assert.equal(recorded.status, "UNAVAILABLE");
    if (mode.name === "timeout") assert.equal(recorded.status, "TIMEOUT");
    if (mode.name === "rejected") assert.equal(recorded.status, "REJECTED");
    db.close();
  }
});

test("enrichment cannot seal facts from a later snapshot", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-bind-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  let entered: () => void = () => {};
  const started = new Promise<void>((resolve) => { entered = resolve; });
  let release: () => void = () => {};
  const opened = new Promise<void>((resolve) => { release = resolve; });
  const service = createLabService(store, {
    now: () => NOW,
    reader: async () => facts(),
    codexEnabled: true,
    codexRun: async (input) => {
      entered();
      await opened;
      return echoOutput(input.promptContext);
    },
  });
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const first = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const pending = service.analyze({ scopeId: scope.scope.id, snapshotId: first.snapshotId, coin: "ETH" });
  await started;
  const second = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  assert.notEqual(second.snapshotId, first.snapshotId);
  release();
  const saved = await pending;
  assert.equal(saved.status, "SAVED");
  assert.equal(saved.check?.view?.snapshotId, first.snapshotId);
  const factsRow = store.listEvents(scope.scope.id).find((row) => row.kind === "PLAN_FACTS");
  const sealed = JSON.parse(factsRow?.payloadJson ?? "{}") as { facts?: { snapshotId?: string } };
  assert.equal(sealed.facts?.snapshotId, first.snapshotId);
  const enrichment = store.listEvents(scope.scope.id).find((row) => row.kind === "ENRICHMENT");
  assert.equal(JSON.parse(enrichment?.payloadJson ?? "{}").snapshotId, first.snapshotId);
  db.close();
});

test("late enrichment after ARM or revision does not open another campaign", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-late-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  const fast = createLabService(store, { now: () => NOW, reader: async () => facts(), codexEnabled: false });
  const scope = fast.createScope({ mode: "paper", network: "testnet" });
  const snap = await fast.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const original = await fast.analyze({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, coin: "ETH" });
  assert.equal(original.status, "SAVED");
  let entered: () => void = () => {};
  const started = new Promise<void>((resolve) => { entered = resolve; });
  let release: () => void = () => {};
  const opened = new Promise<void>((resolve) => { release = resolve; });
  const slow = createLabService(store, {
    now: () => NOW,
    reader: async () => facts(),
    codexEnabled: true,
    codexRun: async (input) => {
      entered();
      await opened;
      return echoOutput(input.promptContext);
    },
  });
  const pending = slow.analyze({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, coin: "ETH" });
  await started;
  const armed = await fast.arm(original.campaignId ?? "", { checkId: original.check?.checkId ?? "", confirmation: original.check?.ticketDigest ?? "", idempotencyKey: "before-late" });
  assert.equal(armed.submitted, false);
  release();
  const late = await pending;
  assert.equal(late.status, "LATE");
  assert.equal(late.saved, false);
  assert.equal(store.listCampaigns(scope.scope.id).filter((row) => row.marketId === "ETH").length, 1);
  assert.equal(store.getCampaign(original.campaignId ?? "")?.state, "ARMED");
  assert.equal(store.getCampaign(original.campaignId ?? "")?.thesis, operatorTicket(snap.levels).thesis);
  assert.ok(store.listEvents(scope.scope.id).some((row) => row.kind === "LATE_ENRICHMENT"));

  const revisedDir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-late-revise-"));
  const revisedDb = new Database(path.join(revisedDir, "lab.sqlite"));
  const revisedStore = openSqliteLabStore(revisedDb);
  const base = createLabService(revisedStore, { now: () => NOW, reader: async () => facts(), codexEnabled: false });
  const revisedScope = base.createScope({ mode: "paper", network: "testnet" });
  const revisedSnap = await base.takeSnapshot({ scopeId: revisedScope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const draft = await base.analyze({ scopeId: revisedScope.scope.id, snapshotId: revisedSnap.snapshotId, coin: "ETH" });
  let reviseEntered: () => void = () => {};
  const reviseStarted = new Promise<void>((resolve) => { reviseEntered = resolve; });
  let reviseRelease: () => void = () => {};
  const reviseOpened = new Promise<void>((resolve) => { reviseRelease = resolve; });
  const reviser = createLabService(revisedStore, {
    now: () => NOW,
    reader: async () => facts(),
    codexEnabled: true,
    codexRun: async (input) => {
      reviseEntered();
      await reviseOpened;
      return echoOutput(input.promptContext);
    },
  });
  const revising = reviser.analyze({ scopeId: revisedScope.scope.id, snapshotId: revisedSnap.snapshotId, coin: "ETH" });
  await reviseStarted;
  base.revisePlan(draft.campaignId ?? "", { snapshotId: revisedSnap.snapshotId, proposal: { ...operatorTicket(revisedSnap.levels), thesis: "operator revised" } });
  reviseRelease();
  const missed = await revising;
  assert.equal(missed.status, "LATE");
  assert.equal(missed.saved, false);
  assert.equal(revisedStore.getCampaign(draft.campaignId ?? "")?.thesis, "operator revised");
  assert.equal(revisedStore.listCampaigns(revisedScope.scope.id).length, 1);
  revisedDb.close();
  db.close();
});

test("qualitative wording does not clear a retry block", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-retry-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const first = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels, { thesis: "deterministic fallback wording" }) });
  const checked = service.check(first.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, true, checked.reasons?.join("; "));
  await service.arm(first.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "first-attempt" });
  service.act(first.campaignId, { action: "close", phase: "operator-report", outcome: "stopped", realizedPnl: -4 });
  const second = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels, { thesis: "only the qualitative wording changed" }) });
  assert.equal(store.getCampaign(second.campaignId)?.thesisId, store.getCampaign(first.campaignId)?.thesisId);
  const retry = service.check(second.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(retry.allowed, false);
  assert.ok(retry.reasons?.includes("retry requires a fresh 4H signal"));
  await assert.rejects(() => service.arm(second.campaignId, { checkId: retry.checkId, confirmation: retry.ticketDigest, idempotencyKey: "wording" }), /terms changed/);
  assert.equal(store.receiptForCampaign(second.campaignId), null);
  db.close();
});

test("a recovered close does not erase an earlier zone breach", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-zone-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  let clock = NOW.getTime();
  let market = facts();
  const service = createLabService(store, { now: () => new Date(clock), reader: async () => market });
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", snapshotId: snap.snapshotId, proposal: operatorTicket(snap.levels) });
  const sealed = JSON.parse(store.listEvents(scope.scope.id).find((row) => row.kind === "PLAN_FACTS")?.payloadJson ?? "{}") as { facts?: { triggerCloseMs?: number } };
  const trigger = sealed.facts?.triggerCloseMs ?? 0;
  const adverse = { timeMs: trigger, open: 100, high: 101, low: 87, close: 88, volume: 100 };
  const recovered = { timeMs: trigger + FOUR, open: 88, high: 103, low: 88, close: 102, volume: 100 };
  market = { ...facts(), mark: 101, candles4h: [...facts().candles4h, adverse, recovered] };
  clock = trigger + 2 * FOUR + 60_000;
  db.prepare("UPDATE lab1000x_account_state SET updated_at=? WHERE scope_id=?").run(new Date(clock).toISOString(), scope.scope.id);
  const fresh = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const checked = service.check(plan.campaignId, { snapshotId: fresh.snapshotId });
  assert.equal(checked.allowed, false);
  assert.ok(checked.reasons?.includes("4H bar closes beyond support zone before fill"));
  await assert.rejects(() => service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "recovered" }), /terms changed/);
  assert.equal(store.receiptForCampaign(plan.campaignId), null);
  db.close();
});

test("a conflicting manual import cannot be checked or armed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-import-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const skeleton = operatorTicket(snap.levels);
  assert.throws(() => service.createPlan({
    scopeId: scope.scope.id,
    marketId: "ETH",
    dex: "",
    coin: "ETH",
    snapshotId: snap.snapshotId,
    proposal: { ...skeleton, targets: [{ type: "PRICE", fraction: 0.5, price: 160, r_multiple: null }], expiry: "2026-10-26T18:00:00.000Z" },
  }), /operator skeleton/);
  assert.equal(store.listCampaigns(scope.scope.id).length, 0);
  db.close();
});

test("enrichment that crosses a 4H boundary keeps the original skeleton", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-boundary-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  let clock = Date.parse("2026-09-26T19:59:00.000Z");
  const service = createLabService(store, {
    now: () => new Date(clock),
    reader: async () => facts(),
    codexEnabled: true,
    codexRun: async () => {
      clock = Date.parse("2026-09-26T20:02:00.000Z");
      return { ok: false, status: "TIMEOUT", reason: "Codex timed out" };
    },
  });
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const skeleton = operatorTicket(snap.levels);
  const saved = await service.analyze({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, coin: "ETH" });
  assert.equal(saved.status, "SAVED");
  assert.equal(saved.enrichment, "TIMEOUT");
  assert.equal(saved.check?.allowed, false);
  assert.ok(saved.check?.reasons?.includes("snapshot stale"));
  const plan = store.latestPlan(saved.campaignId ?? "");
  assert.equal(plan?.revision, 1);
  const proposal = JSON.parse(plan?.proposalJson ?? "{}") as { expiry?: string; structural_stop?: number };
  assert.equal(proposal.expiry, skeleton.expiry);
  assert.equal(proposal.structural_stop, skeleton.structural_stop);
  assert.equal(store.listCampaigns(scope.scope.id).length, 1);
  db.close();
});

test("a stale v2 draft can be re-checked without revising the plan", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-recheck-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  let clock = Date.parse("2026-09-26T18:30:00.000Z");
  const service = createLabService(store, {
    now: () => new Date(clock),
    reader: async () => facts(),
    codexEnabled: true,
    codexRun: async () => {
      clock = Date.parse("2026-09-26T18:33:00.000Z");
      return { ok: false, status: "TIMEOUT", reason: "Codex timed out" };
    },
  });
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const skeleton = operatorTicket(snap.levels);
  const saved = await service.analyze({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, coin: "ETH" });
  assert.equal(saved.status, "SAVED");
  assert.equal(saved.check?.allowed, false);
  assert.ok(saved.check?.reasons?.includes("snapshot stale"));
  const before = store.latestPlan(saved.campaignId ?? "");
  const fresh = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  assert.notEqual(fresh.snapshotId, snap.snapshotId);
  const checked = service.check(saved.campaignId ?? "", { snapshotId: fresh.snapshotId });
  assert.equal(checked.allowed, true, checked.reasons?.join("; "));
  assert.equal(checked.view?.snapshotId, fresh.snapshotId);
  const after = store.latestPlan(saved.campaignId ?? "");
  assert.equal(after?.id, before?.id);
  assert.equal(after?.revision, 1);
  assert.equal(after?.proposalJson, before?.proposalJson);
  const proposal = JSON.parse(after?.proposalJson ?? "{}") as { expiry?: string; structural_stop?: number };
  assert.equal(proposal.expiry, skeleton.expiry);
  assert.equal(proposal.structural_stop, skeleton.structural_stop);
  await assert.rejects(() => service.arm(saved.campaignId ?? "", { checkId: saved.check?.checkId ?? "", confirmation: saved.check?.ticketDigest ?? "", idempotencyKey: "stale-preview" }), /confirmation does not match the current check/);
  const armed = await service.arm(saved.campaignId ?? "", { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "rechecked" });
  assert.equal(armed.submitted, false);
  assert.equal(store.listCampaigns(scope.scope.id).length, 1);
  db.close();
});

test("developing and no-setup analysis explain the market without saving a plan", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-developing-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  let calls = 0;
  const service = createLabService(store, {
    now: () => NOW,
    reader: async () => {
      const base = facts();
      const candles4h = base.candles4h.map((bar, index) => index === base.candles4h.length - 1 ? { ...bar, close: 96, high: 98 } : bar);
      return { ...base, mark: 96, candles4h };
    },
    codexEnabled: true,
    codexRun: async (input) => {
      calls += 1;
      const parsed = JSON.parse(input.promptContext) as { envelope: { analysisState?: string; closestSetup?: string; nextTrigger?: string }; claimCatalog?: unknown };
      assert.deepEqual(parsed.claimCatalog, claimCatalog(parsed.envelope));
      assert.notEqual(parsed.envelope.analysisState, "ACTIONABLE");
      return {
        ok: true as const,
        output: {
          narrative: {
            closest_setup: parsed.envelope.closestSetup,
            next_deterministic_event: parsed.envelope.nextTrigger,
            claims: ["daily_regime"],
            explanation: "This remains incomplete.",
          },
          immutable_confirmation: parsed.envelope,
        },
        model: "gpt-test",
        reasoningEffort: "low",
      };
    },
  });
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  assert.notEqual(snap.assessment.analysisState, "ACTIONABLE");
  assert.notEqual(snap.assessment.analysisState, "INSUFFICIENT");
  const explained = await service.analyze({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, coin: "ETH" });
  assert.equal(explained.saved, false);
  assert.equal(explained.analysisState, snap.assessment.analysisState);
  assert.match(explained.assessment?.headline ?? "", /No trade yet\.|No qualifying 1000x setup\./);
  assert.equal(explained.assessment?.narrative.source, "codex");
  assert.equal(explained.assessment?.narrative.market_structure, "Daily regime is bull. This remains incomplete.");
  assert.equal(explained.codexInvoked, true);
  assert.equal(calls, 1);
  assert.equal(store.listCampaigns(scope.scope.id).length, 0);
  assert.equal(store.listAssessments(scope.scope.id).length > 0, true);
  let shadowCalls = 0;
  const shadow = createLabService(store, {
    now: () => NOW,
    reader: async () => facts(),
    jevApiKey: "test-key",
    jevFetch: async () => {
      shadowCalls += 1;
      return Response.json({ model: "jev-1.13.0", answers: {}, usage: { input_tokens: 1, output_tokens: 1 } });
    },
  });
  const shadowed = await shadow.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, analysisId: explained.assessment?.analysisId });
  assert.equal(shadowCalls, 1);
  assert.equal(shadowed.influencedDecision, false);
  assert.equal(store.listCampaigns(scope.scope.id).length, 0);
  const promoted = createLabService(store, {
    now: () => NOW,
    reader: async () => facts(),
    codexEnabled: true,
    codexRun: async (input) => {
      const parsed = JSON.parse(input.promptContext) as { envelope: Record<string, unknown>; claimCatalog?: unknown };
      assert.deepEqual(parsed.claimCatalog, claimCatalog(parsed.envelope));
      return {
        ok: true as const,
        output: {
          narrative: {
            market_structure: "Promoted.",
            why_incomplete: "This should be rejected.",
            closest_setup: parsed.envelope.closestSetup === "A" ? "B" : "A",
            evidence_for_continuation: [],
            evidence_against_continuation: [],
            positioning: "Promoted positioning.",
            next_deterministic_event: "a different trigger",
            unknowns: [],
          },
          immutable_confirmation: { ...parsed.envelope, analysisState: "ACTIONABLE" },
        },
        model: "gpt-test",
        reasoningEffort: "low",
      };
    },
  });
  const rejected = await promoted.analyze({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, coin: "ETH" });
  assert.equal(rejected.saved, false);
  assert.equal(rejected.enrichment, "REJECTED");
  assert.equal(rejected.assessment?.narrative.source, "deterministic");
  assert.notEqual(rejected.assessment?.analysisState, "ACTIONABLE");
  assert.equal(store.listCampaigns(scope.scope.id).length, 0);
  db.close();
});

function jevAnswers(body: string, model: string, winner = 0) {
  const parsed = JSON.parse(body) as { questions?: Record<string, { criteria?: Record<string, string> }> };
  const answers: Record<string, unknown> = {};
  for (const [id, question] of Object.entries(parsed.questions ?? {})) {
    const labels = Object.keys(question.criteria ?? {});
    const choice = labels[Math.min(winner, Math.max(labels.length - 1, 0))] ?? "NO";
    answers[id] = { type: "choice", choice, probabilities: Object.fromEntries(labels.map((label) => [label, label === choice ? 1 : 0])), confidence: 0.8 };
  }
  return Response.json({ model, answers, usage: { input_tokens: 1, output_tokens: 1 } });
}

function developingFacts(): LabMarketFacts {
  const base = facts();
  const candles4h = base.candles4h.map((bar, index) => index === base.candles4h.length - 1 ? { ...bar, close: 96, high: 98 } : bar);
  return { ...base, mark: 96, candles4h };
}

test("research persistence failures keep the deterministic assessment and do not invent an attempt", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-persist-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  let failAssessment = true;
  let failAttempt = false;
  const proxied = new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === "upsertAssessment") return (row: Parameters<typeof target.upsertAssessment>[0]) => {
        if (failAssessment) throw new Error("assessment store down");
        return target.upsertAssessment(row);
      };
      if (prop === "insertAttempt") return (row: Parameters<typeof target.insertAttempt>[0]) => {
        if (failAttempt) throw new Error("attempt store down");
        return target.insertAttempt(row);
      };
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const service = createLabService(proxied, { now: () => NOW, reader: async () => facts() });
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  assert.equal(snap.assessment.analysisState, "ACTIONABLE");
  assert.equal(snap.researchPersistence, "unavailable");
  assert.match(snap.researchReason ?? "", /assessment store down/);
  assert.equal(store.listAssessments(scope.scope.id).length, 0);
  const saved = await service.analyze({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, coin: "ETH" });
  assert.equal(saved.status, "SAVED");
  assert.equal(saved.assessment?.analysisState, "ACTIONABLE");
  assert.equal(saved.researchPersistence, "unavailable");
  assert.equal(store.listCampaigns(scope.scope.id).length, 1);
  const shadowed = await service.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, analysisId: saved.assessment?.analysisId });
  assert.equal(shadowed.collection, "unavailable");
  assert.match(shadowed.reason ?? "", /assessment store down/);
  assert.equal(store.listAttempts(scope.scope.id).length, 1);
  failAttempt = true;
  const unrecorded = await service.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId, analysisId: saved.assessment?.analysisId });
  assert.match(unrecorded.reason ?? "", /The attempt was not recorded/);
  assert.equal(store.listAttempts(scope.scope.id).length, 1);
  db.close();
});

test("the same evidence is shared, and an older campaign does not attach to a new snapshot", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-links-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const store = openSqliteLabStore(db);
  let model = "jev-1.13.0";
  let winner = 0;
  let mode: "actionable" | "developing" = "actionable";
  const service = createLabService(store, {
    now: () => NOW,
    reader: async () => mode === "actionable" ? facts() : developingFacts(),
    codexEnabled: false,
    jevApiKey: "test-key",
    jevFetch: async (_url, init) => jevAnswers(String(init?.body ?? ""), model, winner),
  });
  const first = service.createScope({ mode: "paper", network: "testnet" });
  const second = service.createScope({ mode: "paper", network: "testnet" });
  const left = await service.takeSnapshot({ scopeId: first.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const right = await service.takeSnapshot({ scopeId: second.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  assert.notEqual(left.assessment.analysisId, right.assessment.analysisId);
  await service.collectShadow({ scopeId: first.scope.id, snapshotId: left.snapshotId, analysisId: left.assessment.analysisId });
  await service.collectShadow({ scopeId: second.scope.id, snapshotId: right.snapshotId, analysisId: right.assessment.analysisId });
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM lab1000x_jev_observations").get() as { n: number }).n, 1);
  assert.equal(service.research(first.scope.id).observations.length, 1);
  assert.equal(service.research(second.scope.id).observations.length, 1);
  assert.equal(service.research(first.scope.id).links.length, 1);
  assert.equal(service.research(second.scope.id).links.length, 1);
  model = "jev-9.9.0";
  await service.collectShadow({ scopeId: first.scope.id, snapshotId: left.snapshotId, analysisId: left.assessment.analysisId });
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM lab1000x_jev_observations").get() as { n: number }).n, 2);
  const armed = await service.analyze({ scopeId: first.scope.id, snapshotId: left.snapshotId, coin: "ETH" });
  assert.equal(armed.status, "SAVED");
  const earlyLinks = store.listObservationLinks(first.scope.id).filter((row) => row.snapshotId === left.snapshotId);
  assert.equal(earlyLinks.length > 0, true);
  assert.equal(earlyLinks.every((row) => row.campaignId === armed.campaignId), true);
  const proposal = store.latestPlan(armed.campaignId ?? "")?.proposalJson;
  const checked = riskShape(service.check(armed.campaignId ?? "", { snapshotId: left.snapshotId }));
  mode = "developing";
  const later = await service.takeSnapshot({ scopeId: first.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const explained = await service.analyze({ scopeId: first.scope.id, snapshotId: later.snapshotId, coin: "ETH" });
  assert.notEqual(explained.analysisState, "ACTIONABLE");
  assert.equal(explained.saved, false);
  assert.equal(store.listCampaigns(first.scope.id).length, 1);
  const linked = await service.collectShadow({ scopeId: first.scope.id, snapshotId: later.snapshotId, analysisId: explained.assessment?.analysisId });
  assert.notEqual(linked.collection, "unavailable");
  const laterLink = store.listObservationLinks(first.scope.id).find((row) => row.snapshotId === later.snapshotId);
  assert.equal(laterLink?.campaignId, null);
  assert.equal(service.check(armed.campaignId ?? "", { snapshotId: left.snapshotId }).allowed, true);
  for (const next of [{ model: "jev-1.13.0", winner: 0 }, { model: "jev-1.13.0", winner: 1 }]) {
    model = next.model;
    winner = next.winner;
    await service.collectShadow({ scopeId: first.scope.id, snapshotId: left.snapshotId, analysisId: left.assessment.analysisId });
    assert.equal(store.latestPlan(armed.campaignId ?? "")?.proposalJson, proposal);
    assert.deepEqual(riskShape(service.check(armed.campaignId ?? "", { snapshotId: left.snapshotId })), checked);
  }
  const retriedLinks = store.listObservationLinks(first.scope.id).filter((row) => row.snapshotId === left.snapshotId);
  assert.equal(retriedLinks.every((row) => row.campaignId === armed.campaignId), true);
  const failing = createLabService(store, { now: () => NOW, reader: async () => facts(), jevApiKey: "test-key", jevFetch: async () => Response.json({ error: "no" }, { status: 500 }) });
  const failed = await failing.collectShadow({ scopeId: first.scope.id, snapshotId: left.snapshotId, analysisId: left.assessment.analysisId });
  assert.equal(failed.collection, "unavailable");
  assert.equal(store.latestPlan(armed.campaignId ?? "")?.proposalJson, proposal);
  const timingOut = createLabService(store, { now: () => NOW, reader: async () => facts(), jevApiKey: "test-key", jevFetch: async () => { throw new DOMException("aborted", "AbortError"); } });
  const timed = await timingOut.collectShadow({ scopeId: first.scope.id, snapshotId: left.snapshotId, analysisId: left.assessment.analysisId });
  assert.equal(timed.collection, "unavailable");
  assert.match(timed.reason ?? "", /timed out/);
  assert.deepEqual(riskShape(service.check(armed.campaignId ?? "", { snapshotId: left.snapshotId })), checked);
  const absent = createLabService(store, { now: () => NOW, reader: async () => facts(), jevApiKey: null });
  const missing = await absent.collectShadow({ scopeId: first.scope.id, snapshotId: left.snapshotId, analysisId: left.assessment.analysisId });
  assert.equal(missing.collection, "unavailable");
  assert.equal(store.latestPlan(armed.campaignId ?? "")?.proposalJson, proposal);
  db.close();
});

test("temp database path is disposable", () => {
  const previous = process.env.CE_DB_PATH;
  process.env.CE_DB_PATH = path.join(os.tmpdir(), "ce-lab-unused.sqlite");
  closeSqliteConnection();
  if (previous === undefined) delete process.env.CE_DB_PATH;
  else process.env.CE_DB_PATH = previous;
  closeSqliteConnection();
});
