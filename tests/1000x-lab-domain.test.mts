import assert from "node:assert/strict";
import test from "node:test";

import { classifyPerpTheme } from "../engine/perp-risk.ts";
import { cooldownReasons, isoWeek, rollWeekOpen, stopoutLockUntil } from "../engine/thousandx-lab/cooldowns.ts";
import { emaLast, oiStalled, relativeReturn, validateCandleWindow, volumeRatio, wilderAtr, type LabCandle } from "../engine/thousandx-lab/indicators.ts";
import { cashPosition, evaluateMilestones, highestCrossed } from "../engine/thousandx-lab/milestones.ts";
import { labMacroPermission } from "../engine/thousandx-lab/macro.ts";
import { LAB_POLICY, LAB_THEME_CLASSIFICATION_INCOMPLETE, selectFraction, selectFractionFor } from "../engine/thousandx-lab/policy.ts";
import { applyDayLatch, assess, chooseLeverage, portfolioReasons, unitRisk } from "../engine/thousandx-lab/risk.ts";
import { IllegalAction, assertTighterStop, transition } from "../engine/thousandx-lab/state-machine.ts";
import { emergencyInstruction, floorSize, formatTicket, roundPx } from "../engine/thousandx-lab/ticket.ts";
import { LabValidationError, parseProposal, proposalErrors } from "../engine/thousandx-lab/validation.ts";

const NOW = new Date("2026-09-26T18:00:00.000Z");

function proposal(overrides: Record<string, unknown> = {}) {
  return parseProposal({
    provider: "human", model_if_known: null, timestamp: "2026-09-26T18:00:00Z", symbol: "btc", side: "LONG", setup: "B",
    decision: "ENTER", thesis: "trend", strongest_bear_case: "reversal", factual_invalidation: "daily break", benchmark: "BTC",
    correlated_theme: "crypto-beta", reference_level: 100, support_zone: { low: 90, high: 110 },
    entry_rungs: [{ price: 100, risk_weight: 1 }], structural_stop: 80, targets: [{ type: "PRICE", fraction: 0.5, price: 160, r_multiple: null }],
    runner_fraction: 0.5, expiry: "2026-10-26T18:00:00Z", positioning_assessment: "unknown oi", pullback_bars: 2, fresh_4h_signal: true,
    ...overrides,
  });
}

test("risk fraction stays at 2% until both gates and never selects 6%", () => {
  assert.equal(selectFraction(10), 0.02);
  assert.equal(selectFractionFor(9, true), 0.02);
  assert.equal(selectFractionFor(10, true), 0.04);
  assert.equal(selectFractionFor(50, true), 0.04);
  assert.notEqual(selectFractionFor(50, true), LAB_POLICY.exceptionalCampaignRiskFraction);
});

test("day latch does not rise and losses shrink the ceiling", () => {
  const created = applyDayLatch(NOW, null, 0.02, 1000);
  assert.equal(created.r0, 20);
  const same = applyDayLatch(NOW, created.latch, 0.04, 2000);
  assert.equal(same.fraction, 0.02);
  assert.equal(same.r0, 20);
  const shrunk = applyDayLatch(NOW, created.latch, 0.02, 500);
  assert.equal(shrunk.r0, 10);
  const next = applyDayLatch(new Date("2026-09-27T00:00:00.000Z"), created.latch, 0.02, 2000);
  assert.equal(next.r0, 40);
  assert.notEqual(next.latch.day, created.latch.day);
});

test("portfolio caps use exact boundaries", () => {
  const open = [{ campaignId: "a", theme: "crypto-beta", plannedLoss: 700, notional: 100, leverage: 2 }];
  assert.equal(portfolioReasons({ riskBasis: 10000, tradingEquity: 10000, newLoss: 100, newNotional: 100, newLeverage: 2, openRisks: open, theme: "crypto-beta", existingMargin: null }).includes("portfolio planned-loss cap"), false);
  assert.ok(portfolioReasons({ riskBasis: 10000, tradingEquity: 10000, newLoss: 200, newNotional: 100, newLeverage: 2, openRisks: open, theme: "crypto-beta", existingMargin: null }).includes("portfolio planned-loss cap"));
  assert.ok(portfolioReasons({ riskBasis: 10000, tradingEquity: 10000, newLoss: 200, newNotional: 100, newLeverage: 2, openRisks: [{ campaignId: "a", theme: "crypto-beta", plannedLoss: 500, notional: 100, leverage: 2 }], theme: "crypto-beta", existingMargin: null }).includes("theme planned-loss cap"));
  assert.equal(portfolioReasons({ riskBasis: 10000, tradingEquity: 1000, newLoss: 10, newNotional: 3000, newLeverage: 2, openRisks: [], theme: "t", existingMargin: null }).includes("gross notional cap"), false);
  assert.ok(portfolioReasons({ riskBasis: 10000, tradingEquity: 1000, newLoss: 10, newNotional: 3000.01, newLeverage: 2, openRisks: [], theme: "t", existingMargin: null }).includes("gross notional cap"));
  assert.ok(portfolioReasons({ riskBasis: 10000, tradingEquity: 1000, newLoss: 10, newNotional: 1400, newLeverage: 2, openRisks: [], theme: "t", existingMargin: null }).includes("margin reserve"));
  assert.ok(portfolioReasons({ riskBasis: 10000, tradingEquity: 10000, newLoss: 10, newNotional: 100, newLeverage: 2, openRisks: [0, 1, 2].map((id) => ({ campaignId: String(id), theme: "t", plannedLoss: 10, notional: 10, leverage: 1 })), theme: "t", existingMargin: null }).includes("max campaigns"));
});

test("milestones, deposits, and objective", () => {
  assert.equal(highestCrossed(24999.99), null);
  assert.equal(highestCrossed(25000), 25000);
  assert.equal(highestCrossed(280000), 200000);
  const below = evaluateMilestones(24999, 0, 0, null);
  assert.equal(below.milestone, null);
  assert.equal(below.protectedFloor, null);
  const at = evaluateMilestones(25000, 0, 0, null);
  assert.equal(at.milestone, 25000);
  assert.equal(at.protectedFloor, 17500);
  assert.equal(at.exhausted, false);
  const exhausted = evaluateMilestones(17500, 0, 0, 25000);
  assert.equal(exhausted.exhausted, true);
  const held = evaluateMilestones(1000, 0, 0, 25000);
  assert.equal(held.milestone, 25000);
  const deposited = evaluateMilestones(30000, 0, 10000, null);
  assert.equal(deposited.milestoneBasis, 20000);
  assert.equal(deposited.milestone, null);
  assert.equal(deposited.riskBasis, 30000);
  const reserve = evaluateMilestones(10000, 17500, 0, 25000);
  assert.equal(reserve.riskBasis, 10000);
  assert.equal(cashPosition([{ kind: "deposit", amount: 5 }, { kind: "reserve_transfer", amount: 2 }]).external, 5);
  assert.equal(evaluateMilestones(100, 0, 0, null).objectiveNav, 280000);
});

test("cooldowns, ISO weeks, and missing P&L", () => {
  assert.equal(isoWeek(new Date("2021-01-01T00:00:00.000Z")), "2020-W53");
  assert.equal(isoWeek(new Date("2024-12-30T00:00:00.000Z")), "2025-W01");
  const week = rollWeekOpen(null, null, NOW, 1000);
  assert.equal(rollWeekOpen(week.week, week.equity, new Date("2026-09-27T18:00:00.000Z"), 800).equity, 1000);
  const stopouts = [new Date("2026-09-26T12:00:00.000Z"), new Date("2026-09-26T16:00:00.000Z")];
  const lock = stopoutLockUntil(stopouts, NOW);
  assert.ok(lock && lock.getTime() > NOW.getTime());
  assert.equal(stopoutLockUntil(stopouts, new Date(lock!.getTime())), null);
  const reasons = cooldownReasons({ now: NOW, stopoutTimes: stopouts, weekOpenEquity: 1000, tradingEquity: 1000, weeklyLockExisting: null, weeklyBreachWeek: null, attempts: [], thesisId: "t", fresh: true, newDownside: 1 });
  assert.ok(reasons.reasons.includes("two campaign stopouts cooldown"));
  const weekly = cooldownReasons({ now: NOW, stopoutTimes: [], weekOpenEquity: 1000, tradingEquity: 900, weeklyLockExisting: null, weeklyBreachWeek: null, attempts: [], thesisId: "t", fresh: true, newDownside: 1 });
  assert.ok(weekly.reasons.includes("weekly equity loss cooldown"));
  const above = cooldownReasons({ now: NOW, stopoutTimes: [], weekOpenEquity: 1000, tradingEquity: 900.01, weeklyLockExisting: null, weeklyBreachWeek: null, attempts: [], thesisId: "t", fresh: true, newDownside: 1 });
  assert.equal(above.reasons.includes("weekly equity loss cooldown"), false);
  const missing = cooldownReasons({ now: NOW, stopoutTimes: [], weekOpenEquity: 1000, tradingEquity: 1000, weeklyLockExisting: null, weeklyBreachWeek: null, attempts: [{ thesisId: "t", at: new Date("2026-09-25T18:00:00.000Z"), realizedLoss: null, originalR0: 10 }], thesisId: "t", fresh: true, newDownside: 1 });
  assert.ok(missing.reasons.includes("realized outcome UNKNOWN"));
  assert.equal(missing.reasons.includes("retry downside exceeds original R0"), false);
});

test("indicator math, candle causality, and unknown OI", () => {
  assert.equal(emaLast([1, 2, 3, 4], 3), 3);
  const candles: LabCandle[] = Array.from({ length: 16 }, (_, index) => ({ timeMs: index, open: 10, high: 12, low: 9, close: 11, volume: 1 }));
  const atr = wilderAtr(candles, 14);
  assert.ok(atr && atr > 0);
  const relative = relativeReturn([1, 1, 1.1], [1, 1, 1], 2);
  assert.ok(relative !== null && Math.abs(relative - 0.1) < 1e-12);
  assert.equal(oiStalled(null, 0.01, 0.001), null);
  assert.equal(oiStalled(-1, 0.001, 0.001), true);
  const now = Date.parse("2026-09-26T18:30:00.000Z");
  const interval = 4 * 60 * 60 * 1000;
  const start = Date.parse("2026-09-26T16:00:00.000Z") - 21 * interval;
  const series = Array.from({ length: 22 }, (_, index) => ({ timeMs: start + index * interval, open: 1, high: 2, low: 1, close: 1, volume: 1 }));
  const validated = validateCandleWindow(series, interval, now, 21);
  assert.equal(validated.error, null);
  assert.equal(validated.candles.at(-1)?.timeMs, Date.parse("2026-09-26T12:00:00.000Z"));
  assert.equal(validateCandleWindow(series.map((bar) => ({ ...bar, timeMs: bar.timeMs + now })), interval, now, 21).error, "candle timestamp is in the future");
  assert.equal(volumeRatio(validated.candles), 1);
});

test("schema rejects prohibited sizing, NaN, empty targets, and naive dates", () => {
  assert.throws(() => parseProposal({ ...proposal(), quantity: 1 }), LabValidationError);
  assert.throws(() => proposal({ entry_rungs: [{ price: Number.NaN, risk_weight: 1 }] }), LabValidationError);
  assert.throws(() => proposal({ targets: [] }), LabValidationError);
  assert.throws(() => proposal({ timestamp: "2026-09-26T18:00:00" }), LabValidationError);
  assert.throws(() => proposal({ setup: "C" }), LabValidationError);
  assert.throws(() => proposal({ entry_rungs: [{ price: 1, risk_weight: 1 }, { price: 2, risk_weight: 1 }, { price: 3, risk_weight: 1 }] }), LabValidationError);
  const watch = proposal({ decision: "WATCH", entry_rungs: [], targets: [] });
  assert.equal(watch.decision, "WATCH");
  assert.equal(proposalErrors(watch, NOW, 10, 3).includes("decision is not ENTER"), true);
});

test("long and short stops, zero decimals, and rounded ticket risk", () => {
  assert.equal(floorSize(1.29, 0), 1);
  assert.equal(roundPx(100.123456, 0), Number(roundPx(100.123456, 0).toFixed(6)));
  assert.equal(roundPx(123456, 1), 123456);
  assert.throws(() => assertTighterStop("LONG", 80, 80, 100), IllegalAction);
  assert.throws(() => assertTighterStop("LONG", 80, 100, 100), IllegalAction);
  assert.throws(() => assertTighterStop("SHORT", 120, 100, 100), IllegalAction);
  assert.doesNotThrow(() => assertTighterStop("SHORT", 120, 110, 100));
  const sized = assess({
    tradingEquity: 10000, protectedReserve: 0, externalPrincipal: 0, lockedMilestone: null, highWater: null, protectionAckMilestone: null, latch: null, now: NOW, completedCampaigns: 0, openRisks: [],
    proposal: proposal(), theme: "Crypto", atr: 2, szDecimals: 0, maxLeverage: 50, makerFee: LAB_POLICY.estimatedMakerFeeRate, takerFee: LAB_POLICY.estimatedTakerFeeRate, existingMargin: null,
  });
  assert.equal(sized.allowed, true);
  assert.ok(sized.quantities.every((qty) => Number.isInteger(qty)));
  assert.ok(sized.displayedPlannedLoss <= sized.r0 + 1e-8);
  const short = proposal({ side: "SHORT", structural_stop: 120, support_zone: { low: 90, high: 110 }, targets: [{ type: "PRICE", fraction: 0.5, price: 40, r_multiple: null }] });
  assert.equal(proposalErrors(short, NOW, 2, 3).length, 0);
  assert.equal(transition("VALIDATED", "arm"), "ARMED");
  const text = formatTicket({ paper: true, network: "testnet", symbol: "BTC", marketId: "BTC", dex: "", side: "LONG", leverage: 1, quantities: [1], prices: [100], stop: 80, takeProfits: [], szDecimals: 0, estimates: true });
  assert.match(text, /MANUAL ONLY — nothing submitted/);
  const emergency = emergencyInstruction("close", "Stale data.");
  assert.match(emergency, /Verify the current venue position/);
  assert.match(emergency, /does not release reserved exposure/);
  assert.match(emergency, /Remaining size is unknown/);
  assert.equal(emergency.includes("operator-reported remaining"), false);
  assert.throws(() => proposal({ targets: [{ type: "PRICE", fraction: 0.5, price: 160, r_multiple: null }, { type: "PRICE", fraction: 0.5, price: -5, r_multiple: null }], runner_fraction: 0 }), /positive/);
  const wrongSide = proposal({ targets: [{ type: "PRICE", fraction: 0.5, price: 160, r_multiple: null }, { type: "PRICE", fraction: 0.5, price: 50, r_multiple: null }], runner_fraction: 0 });
  assert.ok(proposalErrors(wrongSide, NOW, 2, 3).includes("wrong-side target"));
  const dust = assess({
    tradingEquity: 10000, protectedReserve: 0, externalPrincipal: 0, lockedMilestone: null, highWater: null, protectionAckMilestone: null, latch: null, now: NOW, completedCampaigns: 0, openRisks: [],
    theme: "Crypto", proposal: proposal({ targets: [{ type: "PRICE", fraction: 0.5, price: 160, r_multiple: null }, { type: "PRICE", fraction: 0.0001, price: 220, r_multiple: null }], runner_fraction: 0.4999 }),
    atr: 2, szDecimals: 2, maxLeverage: 50, makerFee: LAB_POLICY.estimatedMakerFeeRate, takerFee: LAB_POLICY.estimatedTakerFeeRate, existingMargin: null,
  });
  assert.equal(dust.allowed, false);
  assert.ok(dust.reasons.includes("rounded target quantity is invalid"));
  assert.match(text, /PAPER/);
  assert.ok(unitRisk(100, 80, 0, 0, 0, 0) === 20);
  assert.equal(chooseLeverage({ notional: 100, tradingEquity: 1000, existingMargin: 0, stopFraction: 0.1, maxLeverage: 5, maintenance: 0.005, reserveFraction: 0.35, requiredMultiple: 3 }).leverage, 1);
});

test("sizing rounds down to the largest feasible ticket instead of rejecting an oversized risk-budget quantity", () => {
  const tight = proposal({ structural_stop: 89.5, targets: [{ type: "PRICE", fraction: 0.5, price: 140, r_multiple: null }] });
  const sized = assess({
    tradingEquity: 10000, protectedReserve: 0, externalPrincipal: 0, lockedMilestone: null, highWater: null, protectionAckMilestone: null, latch: null, now: NOW, completedCampaigns: 0, openRisks: [{ campaignId: "open", theme: "Crypto", plannedLoss: 550, notional: 100, leverage: 1 }],
    proposal: tight, theme: "Crypto", atr: 2, szDecimals: 2, maxLeverage: 50, makerFee: LAB_POLICY.estimatedMakerFeeRate, takerFee: LAB_POLICY.estimatedTakerFeeRate, existingMargin: null, reserveActualRisk: true,
  });
  assert.equal(sized.allowed, true);
  assert.equal(sized.bindingConstraint, "remaining correlated-theme risk");
  assert.ok((sized.displayedPlannedLoss ?? Infinity) < (sized.r0 ?? 0));
});

test("macro permission vetoes only a fresh B2 or C code", () => {
  assert.equal(labMacroPermission(null).permission, "NOT EVALUATED");
  assert.equal(labMacroPermission(null).vetoNewRisk, false);
  assert.equal(labMacroPermission({ code: "B2", fresh: false }).vetoNewRisk, false);
  assert.equal(labMacroPermission({ code: "B1", fresh: true }).permission, "NOT EVALUATED");
  assert.equal(labMacroPermission({ code: "B1", fresh: true }).vetoNewRisk, false);
  assert.equal(labMacroPermission({ code: "B2", fresh: true }).permission, "VETO");
  assert.equal(labMacroPermission({ code: "b2", fresh: true }).vetoNewRisk, true);
  assert.equal(labMacroPermission({ code: "C1", fresh: true }).vetoNewRisk, true);
  assert.equal(classifyPerpTheme("ETH"), "Crypto");
  assert.equal(classifyPerpTheme("xyz:ETH"), "Crypto");
  assert.equal(classifyPerpTheme("WIF", ""), "Crypto");
  assert.equal(classifyPerpTheme("AAPL"), "UNCLASSIFIED");
  assert.equal(classifyPerpTheme("AAPL", "xyz"), "UNCLASSIFIED");
  const blocked = assess({
    tradingEquity: 10000, protectedReserve: 0, externalPrincipal: 0, lockedMilestone: null, highWater: null, protectionAckMilestone: null, latch: null, now: NOW, completedCampaigns: 0, openRisks: [],
    theme: "UNCLASSIFIED", proposal: proposal(), atr: 2, szDecimals: 2, maxLeverage: 50, makerFee: LAB_POLICY.estimatedMakerFeeRate, takerFee: LAB_POLICY.estimatedTakerFeeRate, existingMargin: null,
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reasons.includes(LAB_THEME_CLASSIFICATION_INCOMPLETE));
  assert.deepEqual(blocked.quantities, []);
  assert.equal(blocked.themeRisk, 0);
});
