import { utcDay } from "./cooldowns";
import { evaluateMilestones, type MilestoneState } from "./milestones";
import { LAB_POLICY, LAB_THEME_CLASSIFICATION_INCOMPLETE, selectFraction } from "./policy";
import { floorSize, roundPx } from "./ticket";
import { proposalErrors, type PlannerProposal } from "./validation";

export type DayLatch = { day: string; fraction: number; dollarCeiling: number };
export type OpenRisk = { campaignId: string; theme: string; plannedLoss: number; notional: number; leverage: number };
export type TakeProfit = { price: number; quantity: number; fraction: number };

export type Assessment = {
  allowed: boolean;
  /** False when freshness blocked the check before capital, exposure, or size were calculated. */
  calculated: boolean;
  reasons: string[];
  milestone: MilestoneState | null;
  highWater: number | null;
  drawdownFromH: number | null;
  stage: string | null;
  riskFraction: number | null;
  r0: number | null;
  latch: DayLatch | null;
  leverage: number | null;
  quantities: number[];
  rungPrices: number[];
  displayedRungPrices: number[];
  notionals: number[];
  totalNotional: number | null;
  plannedLoss: number | null;
  displayedPlannedLoss: number | null;
  friction: number | null;
  frictionR: number | null;
  fundingR: number | null;
  fundingReview: boolean;
  marginRequired: number | null;
  marginReserve: number | null;
  liquidationMultiple: number | null;
  stop: number | null;
  displayedStop: number | null;
  takeProfits: TakeProfit[];
  runnerQuantity: number | null;
  /** The first cap encountered by the final rounded ticket; informational, never an override. */
  bindingConstraint: string | null;
  bookRisk: number | null;
  themeRisk: number | null;
  protectionBlocked: boolean;
};

export function applyDayLatch(now: Date, latch: DayLatch | null, requestedFraction: number, basis: number): { fraction: number; r0: number; latch: DayLatch } {
  const day = utcDay(now);
  if (!latch || latch.day !== day) {
    const ceiling = basis * requestedFraction;
    return { fraction: requestedFraction, r0: ceiling, latch: { day, fraction: requestedFraction, dollarCeiling: ceiling } };
  }
  const fraction = Math.min(requestedFraction, latch.fraction);
  return { fraction, r0: Math.min(basis * fraction, latch.dollarCeiling), latch };
}

export function unitRisk(entry: number, stop: number, maker: number, taker: number, slippage: number, funding: number): number {
  return Math.abs(entry - stop) + entry * (maker + taker + slippage + funding);
}

export function chooseLeverage(input: {
  notional: number;
  tradingEquity: number;
  existingMargin: number;
  stopFraction: number;
  maxLeverage: number;
  maintenance: number;
  reserveFraction: number;
  requiredMultiple: number;
}): { leverage: number | null; multiple: number | null; error: string | null } {
  const usable = input.tradingEquity * (1 - input.reserveFraction) - input.existingMargin;
  if (usable <= 1e-9) return { leverage: null, multiple: null, error: "margin reserve would be exhausted" };
  if (input.stopFraction <= 0) return { leverage: null, multiple: null, error: "stop distance is zero" };
  const minLev = input.notional / usable;
  const need = input.requiredMultiple * input.stopFraction + input.maintenance;
  if (need <= 0) return { leverage: null, multiple: null, error: "invalid liquidation screen" };
  const cap = Math.min(input.maxLeverage, 1 / need);
  if (minLev > cap + 1e-9) return { leverage: null, multiple: null, error: "no leverage satisfies liquidation distance and margin reserve" };
  const chosen = Math.max(1, Math.ceil(minLev - 1e-9));
  if (chosen > cap + 1e-9) return { leverage: null, multiple: null, error: "no leverage satisfies liquidation distance and margin reserve" };
  const liqFraction = (1 / chosen) - input.maintenance;
  const multiple = liqFraction / input.stopFraction;
  if (multiple + 1e-9 < input.requiredMultiple) return { leverage: null, multiple: null, error: "no leverage satisfies liquidation distance and margin reserve" };
  return { leverage: chosen, multiple, error: null };
}

export function portfolioReasons(input: {
  riskBasis: number;
  tradingEquity: number;
  newLoss: number;
  newNotional: number;
  newLeverage: number;
  openRisks: OpenRisk[];
  theme: string;
  existingMargin: number | null;
}): string[] {
  const reasons: string[] = [];
  if (input.openRisks.length >= LAB_POLICY.maxCampaigns) reasons.push("max campaigns");
  const book = input.openRisks.reduce((sum, item) => sum + Math.max(0, item.plannedLoss), 0) + Math.max(0, input.newLoss);
  if (book > LAB_POLICY.maxTotalOpenRiskFraction * input.riskBasis + 1e-9) reasons.push("portfolio planned-loss cap");
  const themeLoss = input.openRisks.filter((item) => item.theme === input.theme).reduce((sum, item) => sum + Math.max(0, item.plannedLoss), 0) + Math.max(0, input.newLoss);
  if (themeLoss > LAB_POLICY.maxCorrelatedThemeRiskFraction * input.riskBasis + 1e-9) reasons.push("theme planned-loss cap");
  const gross = input.openRisks.reduce((sum, item) => sum + Math.max(0, item.notional), 0) + Math.max(0, input.newNotional);
  if (gross > LAB_POLICY.maxGrossNotionalMultiple * input.tradingEquity + 1e-9) reasons.push("gross notional cap");
  let margin = input.existingMargin;
  if (margin === null) margin = input.openRisks.reduce((sum, item) => sum + (item.leverage > 0 ? item.notional / item.leverage : 0), 0);
  if (input.newLeverage > 0) margin += input.newNotional / input.newLeverage;
  if (input.tradingEquity - margin + 1e-9 < LAB_POLICY.minMarginReserveFraction * input.tradingEquity) reasons.push("margin reserve");
  return reasons;
}

function targetPrice(side: string, entry: number, stop: number, target: PlannerProposal["targets"][number]): number | null {
  const distance = Math.abs(entry - stop);
  if (target.type === "PRICE") return target.price;
  if (target.r_multiple === null) return null;
  return side === "LONG" ? entry + target.r_multiple * distance : entry - target.r_multiple * distance;
}

function blank(reasons: string[], milestone: MilestoneState, highWater: number, drawdown: number, stage: string, fraction: number, r0: number, latch: DayLatch, protectionBlocked: boolean): Assessment {
  return {
    allowed: false, calculated: true, reasons, milestone, highWater, drawdownFromH: drawdown, stage, riskFraction: fraction, r0, latch,
    leverage: null, quantities: [], rungPrices: [], displayedRungPrices: [], notionals: [], totalNotional: 0, plannedLoss: 0,
    displayedPlannedLoss: 0, friction: 0, frictionR: 0, fundingR: 0, fundingReview: false, marginRequired: 0, marginReserve: 0,
    liquidationMultiple: null, stop: null, displayedStop: null, takeProfits: [], runnerQuantity: null, bindingConstraint: null, bookRisk: 0, themeRisk: 0, protectionBlocked,
  };
}

export function assess(input: {
  tradingEquity: number;
  protectedReserve: number;
  externalPrincipal: number;
  lockedMilestone: number | null;
  highWater: number | null;
  protectionAckMilestone: number | null;
  latch: DayLatch | null;
  now: Date;
  completedCampaigns: number;
  openRisks: OpenRisk[];
  theme: string;
  proposal: PlannerProposal;
  atr: number | null;
  szDecimals: number | null;
  maxLeverage: number | null;
  makerFee: number;
  takerFee: number;
  extraReasons?: string[];
  existingMargin: number | null;
  /** V3 reserves the final rounded ticket; legacy policies retain their original R0 reservation semantics. */
  reserveActualRisk?: boolean;
}): Assessment {
  const state = evaluateMilestones(input.tradingEquity, input.protectedReserve, input.externalPrincipal, input.lockedMilestone);
  const nav = state.campaignNav;
  const highWater = input.highWater === null ? nav : Math.max(input.highWater, nav);
  const drawdown = highWater <= 0 ? 0 : Math.max(0, 1 - nav / highWater);
  const reasons = [...(input.extraReasons ?? [])];
  if (input.theme === "UNCLASSIFIED") reasons.push(LAB_THEME_CLASSIFICATION_INCOMPLETE);
  const stage = state.exhausted ? "EXHAUSTED" : "OPEN";
  if (state.exhausted) reasons.push("floor exhausted");
  let protectionBlocked = false;
  if (LAB_POLICY.milestoneFloorMode === "withdrawn" && state.milestone !== null && input.protectionAckMilestone !== state.milestone) {
    protectionBlocked = true;
    reasons.push("protection acknowledgement required");
  }
  const requested = selectFraction(input.completedCampaigns);
  const latched = applyDayLatch(input.now, input.latch, requested, state.riskBasis);
  if (latched.r0 <= 0) reasons.push("risk basis is zero");
  const shapeErrors = proposalErrors(input.proposal, input.now, input.atr, LAB_POLICY.minRewardR);
  reasons.push(...shapeErrors);
  if (input.szDecimals === null || input.szDecimals === undefined) reasons.push("sz_decimals UNKNOWN");
  if (input.maxLeverage === null || input.maxLeverage === undefined) reasons.push("max_leverage UNKNOWN");
  const szDecimals = input.szDecimals ?? 0;
  const maxLeverage = input.maxLeverage ?? 0;
  const blocked = reasons.length > 0 || state.exhausted || protectionBlocked || latched.r0 <= 0 || input.szDecimals === null || input.maxLeverage === null;
  const quantities: number[] = [];
  const notionals: number[] = [];
  let friction = 0;
  let fundingDollars = 0;
  let bindingConstraint: string | null = null;
  if (!blocked) {
    const existingBookRisk = input.openRisks.reduce((sum, item) => sum + Math.max(0, item.plannedLoss), 0);
    const existingThemeRisk = input.openRisks.filter((item) => item.theme === input.theme).reduce((sum, item) => sum + Math.max(0, item.plannedLoss), 0);
    const remainingBook = Math.max(0, LAB_POLICY.maxTotalOpenRiskFraction * state.riskBasis - existingBookRisk);
    const remainingTheme = Math.max(0, LAB_POLICY.maxCorrelatedThemeRiskFraction * state.riskBasis - existingThemeRisk);
    let riskBudget = latched.r0;
    const caps: Array<[string, number]> = [["campaign dollar-risk ceiling", latched.r0], ["remaining book risk", remainingBook], ["remaining correlated-theme risk", remainingTheme]];
    const first = input.proposal.entry_rungs[0];
    if (first) {
      const grossHeadroom = Math.max(0, LAB_POLICY.maxGrossNotionalMultiple * input.tradingEquity - input.openRisks.reduce((sum, item) => sum + Math.max(0, item.notional), 0));
      const firstRisk = unitRisk(first.price, input.proposal.structural_stop, input.makerFee, input.takerFee, LAB_POLICY.estimatedSlippageRate, LAB_POLICY.estimatedFundingRate);
      if (firstRisk > 0) caps.push(["remaining gross exposure", grossHeadroom * firstRisk / first.price]);
      const existingMargin = input.existingMargin ?? input.openRisks.reduce((sum, item) => sum + (item.leverage > 0 ? item.notional / item.leverage : 0), 0);
      const usableMargin = Math.max(0, input.tradingEquity * (1 - LAB_POLICY.minMarginReserveFraction) - existingMargin);
      const stopFraction = Math.abs(first.price - input.proposal.structural_stop) / first.price;
      const liquidationCap = stopFraction > 0 ? Math.min(maxLeverage, 1 / (LAB_POLICY.liquidationDistanceMultiple * stopFraction + LAB_POLICY.maintenanceMarginRate)) : 0;
      if (firstRisk > 0 && liquidationCap > 0) caps.push(["margin reserve", usableMargin * liquidationCap * firstRisk / first.price]);
    }
    for (const [label, cap] of caps) {
      if (cap < riskBudget - 1e-10) { riskBudget = cap; bindingConstraint = label; }
    }
    if (input.openRisks.length >= LAB_POLICY.maxCampaigns) reasons.push("max campaigns");
    if (!(riskBudget > 0)) reasons.push(bindingConstraint === "remaining correlated-theme risk" ? "theme planned-loss cap" : bindingConstraint === "remaining book risk" ? "portfolio planned-loss cap" : bindingConstraint === "remaining gross exposure" ? "gross notional cap" : "margin reserve");
    const minSize = 10 ** (-szDecimals);
    for (const rung of input.proposal.entry_rungs) {
      const risk = unitRisk(rung.price, input.proposal.structural_stop, input.makerFee, input.takerFee, LAB_POLICY.estimatedSlippageRate, LAB_POLICY.estimatedFundingRate);
      if (risk <= 0) {
        reasons.push("stop distance is zero");
        quantities.length = 0;
        notionals.length = 0;
        break;
      }
      const qty = floorSize((riskBudget * rung.risk_weight) / risk, szDecimals);
      if (qty < minSize) {
        reasons.push("below minimum size; refusing to round risk up");
        quantities.length = 0;
        notionals.length = 0;
        break;
      }
      quantities.push(qty);
      notionals.push(qty * rung.price);
      friction += qty * rung.price * (input.makerFee + input.takerFee + LAB_POLICY.estimatedSlippageRate + LAB_POLICY.estimatedFundingRate);
      fundingDollars += qty * rung.price * LAB_POLICY.estimatedFundingRate;
    }
  }
  const totalNotional = notionals.reduce((sum, value) => sum + value, 0);
  const actualRiskBeforeRounding = quantities.reduce((sum, qty, index) => sum + qty * unitRisk(input.proposal.entry_rungs[index].price, input.proposal.structural_stop, input.makerFee, input.takerFee, LAB_POLICY.estimatedSlippageRate, LAB_POLICY.estimatedFundingRate), 0);
  const frictionR = actualRiskBeforeRounding ? friction / actualRiskBeforeRounding : 0;
  const fundingR = actualRiskBeforeRounding ? fundingDollars / actualRiskBeforeRounding : 0;
  if (quantities.length && frictionR > LAB_POLICY.maxFrictionR + 1e-12) reasons.push("friction above max R");
  let stopFraction = 0;
  if (input.proposal.entry_rungs.length) {
    stopFraction = Math.min(...input.proposal.entry_rungs.filter((rung) => rung.price > 0).map((rung) => Math.abs(rung.price - input.proposal.structural_stop) / rung.price));
  }
  const marginBase = input.existingMargin ?? input.openRisks.reduce((sum, item) => sum + (item.leverage > 0 ? item.notional / item.leverage : 0), 0);
  let leverage: number | null = null;
  let multiple: number | null = null;
  if (quantities.length && !reasons.length) {
    const chosen = chooseLeverage({
      notional: totalNotional,
      tradingEquity: input.tradingEquity,
      existingMargin: marginBase,
      stopFraction,
      maxLeverage,
      maintenance: LAB_POLICY.maintenanceMarginRate,
      reserveFraction: LAB_POLICY.minMarginReserveFraction,
      requiredMultiple: LAB_POLICY.liquidationDistanceMultiple,
    });
    leverage = chosen.leverage;
    multiple = chosen.multiple;
    if (chosen.error) reasons.push(chosen.error);
  }
  const plannedLoss = quantities.length ? (input.reserveActualRisk ? actualRiskBeforeRounding : latched.r0) : 0;
  if (quantities.length && leverage) {
    reasons.push(...portfolioReasons({
      riskBasis: state.riskBasis,
      tradingEquity: input.tradingEquity,
      newLoss: plannedLoss,
      newNotional: totalNotional,
      newLeverage: leverage,
      openRisks: input.openRisks,
      theme: input.theme,
      existingMargin: marginBase,
    }));
  }
  const displayedStop = roundPx(input.proposal.structural_stop, szDecimals);
  const displayedRungPrices = input.proposal.entry_rungs.map((rung) => roundPx(rung.price, szDecimals));
  let displayedPlannedLoss = 0;
  if (quantities.length) {
    quantities.forEach((qty, index) => {
      displayedPlannedLoss += qty * unitRisk(displayedRungPrices[index], displayedStop, input.makerFee, input.takerFee, LAB_POLICY.estimatedSlippageRate, LAB_POLICY.estimatedFundingRate);
    });
    if (displayedPlannedLoss > latched.r0 + 1e-8) reasons.push("rounded ticket risk exceeds authorized R0");
  }
  const takeProfits: TakeProfit[] = [];
  if (quantities.length) {
    const totalQty = quantities.reduce((sum, qty) => sum + qty, 0);
    const avgEntry = totalNotional / totalQty;
    for (const target of input.proposal.targets) {
      const price = targetPrice(input.proposal.side, avgEntry, input.proposal.structural_stop, target);
      if (price === null) {
        reasons.push("target is incomplete");
        break;
      }
      takeProfits.push({ price: roundPx(price, szDecimals), quantity: floorSize(totalQty * target.fraction, szDecimals), fraction: target.fraction });
    }
  }
  let runnerQuantity: number | null = null;
  if (quantities.length) {
    const totalQty = quantities.reduce((sum, qty) => sum + qty, 0);
    if (quantities.some((qty) => !Number.isFinite(qty) || qty <= 0)) reasons.push("rounded quantity is invalid");
    if (displayedRungPrices.some((price) => !Number.isFinite(price) || price <= 0)) reasons.push("rounded entry is not a positive price");
    if (displayedStop === null || !Number.isFinite(displayedStop) || displayedStop <= 0) reasons.push("rounded stop is not a positive price");
    for (const price of displayedRungPrices) {
      if (displayedStop !== null && input.proposal.side === "LONG" && displayedStop >= price) reasons.push("rounded stop is on the wrong side");
      if (displayedStop !== null && input.proposal.side === "SHORT" && displayedStop <= price) reasons.push("rounded stop is on the wrong side");
    }
    let allocated = 0;
    for (const target of takeProfits) {
      if (!Number.isFinite(target.price) || target.price <= 0) reasons.push("rounded target is not a positive price");
      if (!Number.isFinite(target.quantity) || target.quantity <= 0) reasons.push("rounded target quantity is invalid");
      const entry = displayedRungPrices[0];
      if (entry && input.proposal.side === "LONG" && target.price <= entry) reasons.push("rounded target is on the wrong side");
      if (entry && input.proposal.side === "SHORT" && target.price >= entry) reasons.push("rounded target is on the wrong side");
      allocated += Number.isFinite(target.quantity) ? target.quantity : 0;
    }
    if (allocated > totalQty + 1e-9) reasons.push("rounded allocations exceed planned quantity");
    runnerQuantity = Number((totalQty - allocated).toFixed(8));
    if (runnerQuantity < -1e-9) reasons.push("rounded allocations exceed planned quantity");
  }
  const uniqueReasons = [...new Set(reasons)];
  reasons.length = 0;
  reasons.push(...uniqueReasons);
  const allowed = reasons.length === 0;
  if (!allowed) {
    const book = input.openRisks.reduce((sum, item) => sum + Math.max(0, item.plannedLoss), 0);
    const theme = input.theme === "UNCLASSIFIED" ? 0 : input.openRisks.filter((item) => item.theme === input.theme).reduce((sum, item) => sum + Math.max(0, item.plannedLoss), 0);
    const cleared = blank(reasons, state, highWater, drawdown, stage, latched.fraction, reasons.includes("risk basis is zero") ? 0 : latched.r0, latched.latch, protectionBlocked);
    cleared.bookRisk = book;
    cleared.themeRisk = theme;
    cleared.marginReserve = input.tradingEquity - marginBase;
    return cleared;
  }
  const marginRequired = leverage ? totalNotional / leverage : 0;
  return {
    allowed, calculated: true, reasons, milestone: state, highWater, drawdownFromH: drawdown, stage, riskFraction: latched.fraction, r0: latched.r0, latch: latched.latch,
    leverage, quantities, rungPrices: input.proposal.entry_rungs.map((rung) => rung.price), displayedRungPrices, notionals, totalNotional,
    plannedLoss, displayedPlannedLoss, friction, frictionR, fundingR, fundingReview: fundingR > LAB_POLICY.fundingReviewR,
    marginRequired, marginReserve: input.tradingEquity - marginBase - marginRequired, liquidationMultiple: multiple,
    stop: input.proposal.structural_stop, displayedStop, takeProfits, runnerQuantity, bindingConstraint,
    bookRisk: input.openRisks.reduce((sum, item) => sum + Math.max(0, item.plannedLoss), 0) + plannedLoss,
    themeRisk: input.openRisks.filter((item) => item.theme === input.theme).reduce((sum, item) => sum + Math.max(0, item.plannedLoss), 0) + plannedLoss,
    protectionBlocked,
  };
}

export function refreshBlockers(input: {
  readErrors: string[];
  mark: number | null;
  atr4h: number | null;
  szDecimals: number | null;
  maxLeverage: number | null;
  regime: string;
  btcRegime: string;
  relReturn7d: number | null;
  relReturn20d: number | null;
  tradingEquity: number | null;
  asOf: string | null;
  equitySource: string;
  accountAsOf: string | null;
  addressConfigured: boolean;
  orderCoverageComplete: boolean;
  now: Date;
}): string[] {
  const reasons: string[] = [];
  if (input.readErrors.length) reasons.push("market read failed");
  if (input.mark === null) reasons.push("mark UNKNOWN");
  if (input.atr4h === null) reasons.push("atr_4h UNKNOWN");
  if (input.szDecimals === null) reasons.push("sz_decimals UNKNOWN");
  if (input.maxLeverage === null) reasons.push("max_leverage UNKNOWN");
  if (input.regime === "UNKNOWN" || input.btcRegime === "UNKNOWN") reasons.push("regime UNKNOWN");
  if (input.relReturn7d === null || input.relReturn20d === null) reasons.push("relative return UNKNOWN");
  if (input.tradingEquity === null || !Number.isFinite(input.tradingEquity)) reasons.push("trading equity UNKNOWN");
  const asOf = input.asOf ? Date.parse(input.asOf) : Number.NaN;
  if (!Number.isFinite(asOf)) reasons.push("snapshot time UNKNOWN");
  else if (asOf > input.now.getTime()) reasons.push("snapshot time is in the future");
  else if (input.now.getTime() - asOf > LAB_POLICY.staleAccountSeconds * 1000) reasons.push("snapshot stale");
  if (input.addressConfigured) {
    if (!input.orderCoverageComplete) reasons.push("order coverage incomplete");
    if (input.equitySource !== "venue") reasons.push("account state UNKNOWN");
    const accountAsOf = input.accountAsOf ? Date.parse(input.accountAsOf) : Number.NaN;
    if (!Number.isFinite(accountAsOf)) reasons.push("account state UNKNOWN");
    else if (accountAsOf > input.now.getTime()) reasons.push("account time is in the future");
    else if (input.now.getTime() - accountAsOf > LAB_POLICY.staleAccountSeconds * 1000) reasons.push("account state stale");
  } else if (input.equitySource === "unknown") reasons.push("trading equity UNKNOWN");
  return [...new Set(reasons)];
}
