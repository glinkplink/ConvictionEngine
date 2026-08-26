import assert from "node:assert/strict";
import test from "node:test";

import {
  computeBreakeven,
  computeDte,
  computeMoneynessPct,
  computePremiumPerShare,
  evaluateOptionExitPlan,
  OPTION_EXIT_RULES,
  type OptionExitPlanInput,
} from "../engine/option-exit-plan.ts";

const baseInput = (overrides: Partial<OptionExitPlanInput> = {}): OptionExitPlanInput => ({
  asOf: "2026-08-25",
  position: {
    underlying: "MOS",
    optionType: "call",
    strike: 50,
    expiration: "2028-01-21",
    contracts: 6,
    costBasis: 600,
    mark: 1.2,
    marketValue: 720,
    unrealizedPnl: 120,
    unrealizedPnlPct: 20,
  },
  market: {
    underlyingPrice: 20,
    underlyingPriceObservedAt: "2026-08-25T15:00:00.000Z",
    underlyingQuoteStatus: "CURRENT",
  },
  thesis: {
    themeState: "HEALTHY",
    assetState: "HEALTHY",
    positionState: "HEALTHY",
    invalidation: "Supply thesis breaks",
    nextProof: "Quarterly operating proof",
    catalystDates: [],
  },
  ...overrides,
});

test("DTE uses date-only expiration semantics", () => {
  assert.equal(computeDte("2026-08-25", "2028-01-21"), 514);
  assert.equal(computeDte("2026-01-01", "2026-01-01"), 0);
});

test("call and put moneyness", () => {
  assert.equal(computeMoneynessPct("call", 50, 20), 1.5);
  assert.equal(computeMoneynessPct("call", 50, 55), -0.09090909090909091);
  assert.equal(computeMoneynessPct("put", 50, 20), -1.5);
  assert.equal(computeMoneynessPct("put", 50, 55), 0.09090909090909091);
});

test("premium per share and breakeven from total cost basis", () => {
  assert.equal(computePremiumPerShare(100, 2), 0.5);
  assert.equal(computeBreakeven("call", 20, 0.5), 20.5);
  assert.equal(computeBreakeven("put", 20, 0.5), 19.5);
});

test("deep OTM lotto classification and progressive status", () => {
  const early = evaluateOptionExitPlan(baseInput({
    asOf: "2026-08-25",
    position: { ...baseInput().position, expiration: "2028-01-21" },
    market: { underlyingPrice: 20, underlyingPriceObservedAt: "2026-08-25T15:00:00.000Z", underlyingQuoteStatus: "CURRENT" },
  }));
  assert.equal(early.classification, "DEEP_OTM_LOTTO");
  assert.equal(early.status, "HOLD_MONITOR");
  assert.equal(early.optionData, "CORE_ONLY");
  assert.equal(early.dataQuality, "GOOD");
  assert.equal(early.dte, 514);
  assert.ok(!early.triggers.some((trigger) => trigger.kind === "MONETIZE" && trigger.label.includes("preferred exit window")));

  const approaching = evaluateOptionExitPlan(baseInput({
    asOf: "2027-10-28",
    position: { ...baseInput().position, expiration: "2028-01-21" },
  }));
  assert.equal(approaching.dte, 85);
  assert.equal(approaching.classification, "DEEP_OTM_LOTTO");
  assert.equal(approaching.status, "EXIT_ON_STRENGTH");
  assert.ok(approaching.triggers.some((trigger) => trigger.kind === "MONETIZE" && trigger.label.includes("preferred exit window")));

  const stillPlanning = evaluateOptionExitPlan(baseInput({
    asOf: "2027-11-27",
    position: { ...baseInput().position, expiration: "2028-01-21" },
  }));
  assert.equal(stillPlanning.dte, 55);
  assert.equal(stillPlanning.status, "EXIT_ON_STRENGTH");

  const late = evaluateOptionExitPlan(baseInput({
    asOf: "2027-12-12",
    position: { ...baseInput().position, expiration: "2028-01-21" },
  }));
  assert.equal(late.dte, 40);
  assert.equal(late.classification, "DEEP_OTM_LOTTO");
  assert.equal(late.status, "THETA_RISK_ELEVATED");
  assert.ok(late.triggers.some((trigger) => trigger.kind === "REASSESS" && trigger.label.includes("hard DTE")));
});

test("improving moneyness reclassifies away from deep OTM lotto", () => {
  const improved = evaluateOptionExitPlan(baseInput({
    market: { underlyingPrice: 48, underlyingPriceObservedAt: "2026-08-25T15:00:00.000Z", underlyingQuoteStatus: "CURRENT" },
  }));
  assert.equal(improved.classification, "NEAR_ATM");
  assert.notEqual(improved.status, "THETA_RISK_ELEVATED");
});

test("ITM uses proxy label when CORE_ONLY", () => {
  const itm = evaluateOptionExitPlan(baseInput({
    position: { ...baseInput().position, strike: 15, expiration: "2027-06-15" },
    market: { underlyingPrice: 20, underlyingPriceObservedAt: "2026-08-25T15:00:00.000Z", underlyingQuoteStatus: "CURRENT" },
  }));
  assert.equal(itm.classification, "ITM_HIGH_DELTA_PROXY");
  assert.equal(itm.optionData, "CORE_ONLY");
});

test("ENRICHED high delta uses ITM_HIGH_DELTA", () => {
  const itm = evaluateOptionExitPlan(baseInput({
    position: { ...baseInput().position, strike: 15, expiration: "2027-06-15" },
    market: {
      underlyingPrice: 20,
      underlyingPriceObservedAt: "2026-08-25T15:00:00.000Z",
      underlyingQuoteStatus: "CURRENT",
      delta: 0.85,
    },
  }));
  assert.equal(itm.classification, "ITM_HIGH_DELTA");
  assert.equal(itm.optionData, "ENRICHED");
});

test("thesis FAILED overrides cheerful windows", () => {
  const failed = evaluateOptionExitPlan(baseInput({
    thesis: { ...baseInput().thesis, assetState: "FAILED" },
  }));
  assert.match(failed.status, /CONTRACT_IMPAIRED|REASSESS/);
  assert.equal(failed.preferredExitStart, null);
  assert.equal(failed.preferredExitEnd, null);
  assert.ok(!failed.triggers.some((trigger) => trigger.kind === "MONETIZE"));
});

test("invalidation text does not alone trigger override", () => {
  const plan = evaluateOptionExitPlan(baseInput({
    thesis: { ...baseInput().thesis, invalidation: "Price below $10", positionState: "HEALTHY" },
  }));
  assert.notEqual(plan.status, "CONTRACT_IMPAIRED");
  assert.ok(plan.triggers.some((trigger) => trigger.label.includes("Reassess if:")));
});

test("catalyst modifier not classification", () => {
  const before = evaluateOptionExitPlan(baseInput({
    thesis: { ...baseInput().thesis, catalystDates: ["2026-09-15"] },
  }));
  assert.equal(before.classification, "DEEP_OTM_LOTTO");
  assert.equal(before.catalystTiming, "BEFORE_WINDOW");

  const inWindow = evaluateOptionExitPlan(baseInput({
    asOf: "2027-10-28",
    position: { ...baseInput().position, expiration: "2028-01-21" },
    thesis: { ...baseInput().thesis, catalystDates: ["2027-11-15"] },
  }));
  assert.equal(inWindow.classification, "DEEP_OTM_LOTTO");
  assert.equal(inWindow.catalystTiming, "IN_WINDOW");
  assert.equal(inWindow.status, "CATALYST_WINDOW");
});

test("catalyst after expiry", () => {
  const plan = evaluateOptionExitPlan(baseInput({
    thesis: { ...baseInput().thesis, catalystDates: ["2029-01-01"] },
  }));
  assert.equal(plan.catalystTiming, "AFTER_EXPIRY");
});

test("missing underlying quote is INSUFFICIENT", () => {
  const plan = evaluateOptionExitPlan(baseInput({
    market: { underlyingPrice: null, underlyingPriceObservedAt: null, underlyingQuoteStatus: "UNAVAILABLE" },
  }));
  assert.equal(plan.dataQuality, "INSUFFICIENT");
  assert.ok(plan.unavailableReason);
  assert.equal(plan.classification, null);
});

test("missing quote observation time is INSUFFICIENT", () => {
  const plan = evaluateOptionExitPlan(baseInput({
    market: { underlyingPrice: 20, underlyingPriceObservedAt: null, underlyingQuoteStatus: "CURRENT" },
  }));
  assert.equal(plan.dataQuality, "INSUFFICIENT");
  assert.match(plan.unavailableReason ?? "", /underlying quote missing/);
});

test("missing required contract metadata is INSUFFICIENT", () => {
  const plan = evaluateOptionExitPlan(baseInput({
    position: { ...baseInput().position, expiration: null },
  }));
  assert.equal(plan.dataQuality, "INSUFFICIENT");
  assert.equal(plan.classification, null);
  assert.match(plan.unavailableReason ?? "", /contract metadata missing/);
});

test("stale quote marks dataQuality STALE but plan may still compute", () => {
  const plan = evaluateOptionExitPlan(baseInput({
    market: { underlyingPrice: 20, underlyingPriceObservedAt: "2026-01-01T15:00:00.000Z", underlyingQuoteStatus: "STALE" },
  }));
  assert.equal(plan.dataQuality, "STALE");
  assert.equal(plan.optionData, "CORE_ONLY");
});

test("no P/L multiple monetization triggers", () => {
  const plan = evaluateOptionExitPlan(baseInput({
    position: { ...baseInput().position, unrealizedPnlPct: 500 },
  }));
  assert.ok(!plan.triggers.some((trigger) => /return|profit|%\s*gain/i.test(trigger.label)));
});

test("LEAP deep ITM classification", () => {
  const leap = evaluateOptionExitPlan(baseInput({
    position: { ...baseInput().position, strike: 10, expiration: "2028-01-21" },
    market: { underlyingPrice: 20, underlyingPriceObservedAt: "2026-08-25T15:00:00.000Z", underlyingQuoteStatus: "CURRENT" },
  }));
  assert.equal(leap.classification, "DEEP_ITM_LEAP");
  assert.ok(leap.dte > OPTION_EXIT_RULES.leapMinDte);
});
