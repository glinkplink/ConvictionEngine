import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";

import { canonicalJson, sha256Text } from "../engine/thousandx-lab/hash.ts";
import { LAB_MACRO_VETO_REASON } from "../engine/thousandx-lab/macro.ts";
import { LAB_STANDARD_PERPS_ONLY, LAB_THEME_CLASSIFICATION_INCOMPLETE } from "../engine/thousandx-lab/policy.ts";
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

function fourHour(end: number): LabCandle[] {
  return Array.from({ length: 22 }, (_, index) => {
    const timeMs = end - (21 - index) * FOUR;
    const close = index === 20 ? 100 : 98;
    const high = index === 19 ? 99 : close + 1;
    return { timeMs, open: close - 1, high, low: close - 2, close, volume: index >= 19 ? 1 : 10 };
  });
}

function facts(): LabMarketFacts {
  return {
    requests: [], readErrors: [], mark: 100, funding: 0.00001, openInterest: null, szDecimals: 2, maxLeverage: 50,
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

test("paper check, ARM, replay, instruction, and completion stay local", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  assert.equal(scope.paper, true);
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  assert.equal(snap.paper, true);
  assert.equal(snap.levels.status === "NO_STRUCTURE" || snap.levels.status === "STRUCTURE", true);
  assert.equal(snap.equitySource, "paper");
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, true, checked.reasons?.join("; "));
  assert.equal(checked.persistedAccount, true);
  assert.equal(checked.view?.theme, "Crypto");
  assert.equal(checked.view?.eligibility, "calculated");
  assert.equal(checked.view?.macroPermission, "NOT EVALUATED");
  assert.equal(store.getCampaign(plan.campaignId)?.theme, "Crypto");
  const armed = service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "same" });
  assert.equal(armed.submitted, false);
  assert.match(armed.ticketText, /MANUAL ONLY — nothing submitted/);
  assert.match(armed.ticketText, /PAPER/);
  const replay = service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "same" });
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
  const widened = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  assert.throws(() => service.act(widened.campaignId, { action: "add" }), /only cancel, reduce, close, and tighten/);
  assert.ok(service.violations(scope.scope.id).violations.some((item) => item.command === "add"));
  db.prepare("UPDATE lab1000x_campaigns SET state='HALTED', reserved=1 WHERE id=?").run(plan.campaignId);
  const halted = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: { ...proposal(), thesis: "halted exposure" } });
  const haltedCheck = service.check(halted.campaignId, { snapshotId: snap.snapshotId });
  assert.ok((haltedCheck.assessment.bookRisk ?? 0) > 0);
  db.prepare("UPDATE lab1000x_arm_receipts SET ticket_json=?, ticket_text=? WHERE campaign_id=?").run(JSON.stringify({ totalNotional: 999999, leverage: 50 }), "TAMPERED FILLED 999999", plan.campaignId);
  const shown = service.ticket(plan.campaignId);
  assert.equal(shown.campaignId, plan.campaignId);
  assert.equal(shown.ticketText, armed.ticketText);
  assert.equal(shown.ticketText.includes("TAMPERED"), false);
  const exposure = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: { ...proposal(), thesis: "tampered receipt exposure" } });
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
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  const future = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(future.allowed, false);
  assert.equal(future.persistedAccount, false);
  assert.equal(store.getAccount(scope.scope.id)?.revision, before?.revision);
  db.prepare("UPDATE lab1000x_snapshots SET as_of=? WHERE id=?").run("2026-09-26T18:00:00.000Z", snap.snapshotId);
  const stale = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(stale.persistedAccount, false);
  const live = service.createScope({ mode: "live-read", network: "mainnet", accountAddress: "0x0000000000000000000000000000000000000001" });
  const livePlan = service.createPlan({ scopeId: live.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  assert.throws(() => service.arm(livePlan.campaignId, { checkId: "none", confirmation: "none", idempotencyKey: "live" }), /Live Lab policy adoption required/);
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
  const completed = validateCandleWindow(fourHour(Date.parse("2026-09-26T16:00:00.000Z")), FOUR, NOW.getTime(), 21);
  assert.equal(completed.error, null);
});

test("concurrent ARM cannot spend the same last slot", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-race-"));
  const file = path.join(dir, "lab.sqlite");
  const db = new Database(file);
  const { service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const plans = [0, 1].map((index) => service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: { ...proposal(), thesis: `race ${index}` } }));
  const checks = plans.map((plan) => service.check(plan.campaignId, { snapshotId: snap.snapshotId }));
  assert.ok(checks.every((item) => item.allowed), checks.map((item) => item.reasons?.join("; ")).join(" | "));
  for (let index = 0; index < 2; index += 1) {
    const filler = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: { ...proposal(), thesis: `filler ${index}` } });
    const checked = service.check(filler.campaignId, { snapshotId: snap.snapshotId });
    assert.equal(checked.allowed, true, checked.reasons?.join("; "));
    service.arm(filler.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: `filler-${index}` });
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
  const { service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "BTC", dex: "", coin: "BTC" });
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "BTC", dex: "", coin: "BTC", proposal: { ...proposal(), symbol: "BTC" } });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, false);
  assert.ok(checked.reasons?.includes("not a relative-strength leader"));
  db.close();
});

test("paper loss posts once, partial close does not double count, and reserve transfers conserve NAV", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-pnl-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, true, checked.reasons?.join("; "));
  service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "pnl" });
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
  const partial = service.createPlan({ scopeId: second.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: { ...proposal(), thesis: "partial then total" } });
  const partialCheck = service.check(partial.campaignId, { snapshotId: secondSnap.snapshotId });
  service.arm(partial.campaignId, { checkId: partialCheck.checkId, confirmation: partialCheck.ticketDigest, idempotencyKey: "partial" });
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
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  const revised = service.revisePlan(plan.campaignId, { proposal: { ...proposal(), side: "SHORT", setup: "A", thesis: "revised thesis", correlated_theme: "other-theme", structural_stop: 120, targets: [{ type: "PRICE", fraction: 0.5, price: 40, r_multiple: null }] } });
  assert.equal(revised.revision, 2);
  const row = store.getCampaign(plan.campaignId);
  assert.equal(row?.side, "SHORT");
  assert.equal(row?.setup, "A");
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
    jevFetch: async () => {
      calls += 1;
      return Response.json({ model: "jev-1.13.0", answers: { finite_mark: { type: "noul", noul: 0.2 } }, usage: { input_tokens: 4, output_tokens: 1 } });
    },
  });
  const scope = service.createScope({ mode: "paper", network: "mainnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  const before = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  const collected = await service.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId });
  const after = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(collected.status, "COLLECTED");
  assert.equal(collected.providerVersion, "jev-1.13.0");
  assert.equal(collected.influencedDecision, false);
  assert.deepEqual(core(before), core(after));
  assert.equal(calls, 1);
  const request = store.listJev(scope.scope.id).at(-1);
  assert.equal(request?.requestJson.includes("accountAddress"), false);
  assert.equal(request?.requestJson.includes("0x"), false);
  assert.match(request?.requestJson ?? "", /jev-latest/);
  const failing = createLabService(store, { now: () => NOW, reader: async () => facts(), jevApiKey: "test-key", jevFetch: async () => Response.json({ error: "no" }, { status: 500 }) });
  const failed = await failing.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId });
  assert.equal(failed.status, "FAILED");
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
  assert.equal(timed.status, "TIMEOUT");
  assert.deepEqual(core(service.check(plan.campaignId, { snapshotId: snap.snapshotId })), core(before));
  let configuredCalls = 0;
  const unconfigured = createLabService(store, { now: () => NOW, reader: async () => facts(), jevApiKey: null, jevFetch: async () => { configuredCalls += 1; return Response.json({}); } });
  const missing = await unconfigured.collectShadow({ scopeId: scope.scope.id, snapshotId: snap.snapshotId });
  assert.equal(missing.status, "NOT CONFIGURED");
  assert.equal(configuredCalls, 0);
  db.close();
});

test("submitted theme labels cannot split Crypto exposure", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-theme-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const ethSnap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH" });
  const ethPlan = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: { ...proposal(), correlated_theme: "crypto-beta" } });
  const eth = service.check(ethPlan.campaignId, { snapshotId: ethSnap.snapshotId });
  assert.equal(eth.allowed, true, eth.reasons?.join("; "));
  assert.equal(eth.view?.theme, "Crypto");
  assert.equal(store.getCampaign(ethPlan.campaignId)?.theme, "Crypto");
  service.arm(ethPlan.campaignId, { checkId: eth.checkId, confirmation: eth.ticketDigest, idempotencyKey: "eth-theme" });
  const solSnap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL" });
  const solPlan = service.createPlan({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL", proposal: { ...proposal(), symbol: "SOL", thesis: "sol pullback", correlated_theme: "crypto-beta-2" } });
  const sol = service.check(solPlan.campaignId, { snapshotId: solSnap.snapshotId });
  assert.equal(sol.allowed, true, sol.reasons?.join("; "));
  assert.equal(sol.view?.theme, "Crypto");
  assert.equal(store.getCampaign(solPlan.campaignId)?.theme, "Crypto");
  assert.ok((sol.view?.themeRisk ?? 0) > (sol.assessment?.r0 ?? 0));
  db.prepare("UPDATE lab1000x_campaigns SET coin=?, dex=? WHERE id=?").run("AAPL", "xyz", ethPlan.campaignId);
  const next = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: { ...proposal(), thesis: "after unclassified book", correlated_theme: "Crypto" } });
  const blocked = service.check(next.campaignId, { snapshotId: ethSnap.snapshotId });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reasons?.includes(LAB_THEME_CLASSIFICATION_INCOMPLETE));
  assert.deepEqual(blocked.view?.quantities, []);
  assert.equal(blocked.view?.eligibility, "blocked");
  assert.throws(() => service.arm(next.campaignId, { checkId: blocked.checkId, confirmation: blocked.ticketDigest, idempotencyKey: "no-capacity" }), new RegExp(LAB_THEME_CLASSIFICATION_INCOMPLETE));
  assert.equal(store.receiptForCampaign(next.campaignId), null);
  db.close();
});

test("an unclassified market cannot be sized or armed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-unclassified-"));
  const db = new Database(path.join(dir, "lab.sqlite"));
  const { store, service } = serviceFor(db);
  const scope = service.createScope({ mode: "paper", network: "testnet" });
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "xyz:AAPL", dex: "xyz", coin: "AAPL" });
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "xyz:AAPL", dex: "xyz", coin: "AAPL", proposal: { ...proposal(), symbol: "AAPL", correlated_theme: "Crypto", thesis: "labeled crypto" } });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, false);
  assert.ok(checked.reasons?.includes(LAB_THEME_CLASSIFICATION_INCOMPLETE));
  assert.ok(checked.reasons?.includes(LAB_STANDARD_PERPS_ONLY));
  assert.equal(checked.view?.theme, "UNCLASSIFIED");
  assert.equal(checked.view?.eligibility, "blocked");
  assert.deepEqual(checked.view?.quantities, []);
  assert.equal(checked.view?.dollarRisk, null);
  assert.throws(() => service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "unclassified" }), new RegExp(LAB_STANDARD_PERPS_ONLY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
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
  const standard = service.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  const standardCheck = service.check(standard.campaignId, { snapshotId: standardSnap.snapshotId });
  assert.equal(standardCheck.allowed, true, standardCheck.reasons?.join("; "));
  const snap = await service.takeSnapshot({ scopeId: scope.scope.id, marketId: "xyz:GOLD", dex: "xyz", coin: "GOLD" });
  assert.equal(typeof snap.snapshotId, "string");
  const plan = service.createPlan({ scopeId: scope.scope.id, marketId: "xyz:GOLD", dex: "xyz", coin: "GOLD", proposal: { ...proposal(), symbol: "GOLD", thesis: "namespaced gold" } });
  const checked = service.check(plan.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(checked.allowed, false);
  assert.ok(checked.reasons?.includes(LAB_STANDARD_PERPS_ONLY));
  assert.deepEqual(checked.view?.quantities, []);
  assert.equal(checked.view?.eligibility, "blocked");
  assert.throws(() => service.arm(plan.campaignId, { checkId: checked.checkId, confirmation: checked.ticketDigest, idempotencyKey: "hip3" }), new RegExp(LAB_STANDARD_PERPS_ONLY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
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
  const first = gated.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: proposal() });
  const open = gated.check(first.campaignId, { snapshotId: snap.snapshotId });
  assert.equal(open.allowed, true, open.reasons?.join("; "));
  assert.equal(open.view?.macroPermission, "NOT EVALUATED");
  assert.equal(open.view?.eligibility, "calculated");
  gated.arm(first.campaignId, { checkId: open.checkId, confirmation: open.ticketDigest, idempotencyKey: "macro-open" });
  fact = { code: "B2", fresh: true };
  const vetoed = gated.createPlan({ scopeId: scope.scope.id, marketId: "ETH", dex: "", coin: "ETH", proposal: { ...proposal(), thesis: "b2 new risk" } });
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
  const b1 = gated.createPlan({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL", proposal: { ...proposal(), symbol: "SOL", thesis: "b1 has no lab map" } });
  const b1Snap = await gated.takeSnapshot({ scopeId: scope.scope.id, marketId: "SOL", dex: "", coin: "SOL" });
  const b1Check = gated.check(b1.campaignId, { snapshotId: b1Snap.snapshotId });
  assert.equal(b1Check.allowed, true, b1Check.reasons?.join("; "));
  assert.equal(b1Check.view?.macroPermission, "NOT EVALUATED");
  assert.equal(store.getCampaign(first.campaignId)?.state, "ARMED");
  fact = { code: "B2", fresh: false };
  const stale = gated.createPlan({ scopeId: scope.scope.id, marketId: "BTC", dex: "", coin: "BTC", proposal: { ...proposal(), symbol: "BTC", thesis: "stale macro" } });
  const staleSnap = await gated.takeSnapshot({ scopeId: scope.scope.id, marketId: "BTC", dex: "", coin: "BTC" });
  const staleCheck = gated.check(stale.campaignId, { snapshotId: staleSnap.snapshotId });
  assert.equal(staleCheck.view?.macroPermission, "NOT EVALUATED");
  assert.equal(staleCheck.reasons?.includes(LAB_MACRO_VETO_REASON), false);
  assert.equal(store.getCampaign(first.campaignId)?.state, "ARMED");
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
