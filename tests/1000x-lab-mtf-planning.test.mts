import assert from "node:assert/strict";
import test from "node:test";

import { assessLabMarket } from "../engine/thousandx-lab/assessment.ts";
import { DAY_MS, FOUR_H_MS, TWELVE_H_MS, WEEK_MS, WEEK_START_OFFSET_MS, type LabCandle } from "../engine/thousandx-lab/indicators.ts";
import { buildTickerPlan } from "../engine/thousandx-lab/planning.ts";
import type { LabLevelSnapshot } from "../engine/thousandx-lab/levels.ts";

const NOW = new Date("2026-09-28T00:01:00.000Z");

function rising(count: number, interval: number, endOpen: number, start = 100, offset = 0): LabCandle[] {
  return Array.from({ length: count }, (_, index) => {
    const close = start + index;
    return { timeMs: endOpen - (count - 1 - index) * interval + offset, open: close - 0.5, high: close + 2, low: close - 2, close, volume: 100 };
  });
}

function snapshot(): LabLevelSnapshot & { candles1w: LabCandle[]; candles1d: LabCandle[]; candles12h: LabCandle[] } {
  const end4h = Math.floor(NOW.getTime() / FOUR_H_MS) * FOUR_H_MS - FOUR_H_MS;
  const lastWeekOpen = Math.floor((NOW.getTime() - WEEK_START_OFFSET_MS) / WEEK_MS) * WEEK_MS + WEEK_START_OFFSET_MS - WEEK_MS;
  const weekly = rising(60, WEEK_MS, lastWeekOpen, 100);
  const daily = rising(60, DAY_MS, Math.floor(NOW.getTime() / DAY_MS) * DAY_MS - DAY_MS, 100);
  const twelve = rising(60, TWELVE_H_MS, Math.floor(NOW.getTime() / TWELVE_H_MS) * TWELVE_H_MS - TWELVE_H_MS, 100);
  twelve[50] = { ...twelve[50], low: 140, high: 151, close: 150 };
  twelve[48] = { ...twelve[48], low: 146 };
  twelve[49] = { ...twelve[49], low: 145 };
  twelve[51] = { ...twelve[51], low: 146 };
  twelve[52] = { ...twelve[52], low: 147 };
  twelve[55] = { ...twelve[55], high: 190 };
  twelve[53] = { ...twelve[53], high: 170 };
  twelve[54] = { ...twelve[54], high: 175 };
  twelve[56] = { ...twelve[56], high: 180 };
  twelve[57] = { ...twelve[57], high: 181 };
  const four = rising(120, FOUR_H_MS, end4h, 100);
  const entryIndex = 113;
  four[entryIndex] = { ...four[entryIndex], low: 150, high: 160, close: 156 };
  four[entryIndex - 2] = { ...four[entryIndex - 2], low: 154 };
  four[entryIndex - 1] = { ...four[entryIndex - 1], low: 153 };
  four[entryIndex + 1] = { ...four[entryIndex + 1], low: 153 };
  four[entryIndex + 2] = { ...four[entryIndex + 2], low: 154 };
  return { mark: 180, funding: null, openInterest: null, oiStalled: null, atr4h: 4, regime: "bull", btcRegime: "bull", relReturn7d: 0.01, relReturn20d: 0.02, volumeRatio4h: 1.3, candles4h: four, candles1w: weekly, candles1d: daily, candles12h: twelve, displaySymbol: "ETH" };
}

test("v3 uses 1W/1D/12H context to produce a concrete 4H resting bid, SL, and TP", () => {
  const facts = snapshot();
  const plan = buildTickerPlan(facts, assessLabMarket(facts, NOW), NOW, NOW.toISOString());
  assert.equal(plan.tradeIdea, "VALID", plan.placementReason);
  assert.equal(plan.placement, "RESTING_ORDER_READY");
  assert.deepEqual(plan.timeframes.map((item) => [item.timeframe, item.state]), [["1W", "BULL"], ["1D", "BULL"], ["12H", "BULL"], ["4H", "BULL"]]);
  assert.equal(plan.candidate?.entry, 150);
  assert.ok((plan.candidate?.stop ?? 150) < 140, "stop is below the 12H location");
  assert.ok((plan.candidate?.proposal?.targets[0]?.price ?? 0) > 150);
  assert.ok((plan.candidate?.proposal?.targets[1]?.price ?? 0) > (plan.candidate?.proposal?.targets[0]?.price ?? 0));
  assert.match(plan.candidate?.entryReason ?? "", /not a breakout trigger/);
});

test("v3 blocks the resting order when any higher timeframe disagrees", () => {
  const facts = snapshot();
  facts.candles1w[facts.candles1w.length - 1] = { ...facts.candles1w.at(-1)!, close: 1 };
  const plan = buildTickerPlan(facts, assessLabMarket(facts, NOW), NOW);
  assert.equal(plan.tradeIdea, "NONE");
  assert.equal(plan.candidate, null);
  assert.match(plan.placementReason, /1W trend is mixed/);
});
