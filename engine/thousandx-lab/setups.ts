import type { LabCandle } from "./indicators";
import { swingsOf } from "./levels";
import { baseBreached, pullbackQuieter } from "./setup-measure";
import type { PlannerProposal } from "./validation";

export type SetupSnapshot = {
  regime: string;
  btcRegime: string;
  relReturn7d: number | null;
  relReturn20d: number | null;
  atr4h: number | null;
  mark: number | null;
  volumeRatio4h: number | null;
  oiStalled: boolean | null;
  candles4h: LabCandle[];
};

function leader(proposal: PlannerProposal, snapshot: SetupSnapshot): string[] {
  if (snapshot.regime === "UNKNOWN" || snapshot.btcRegime === "UNKNOWN") return ["regime UNKNOWN"];
  const errors: string[] = [];
  if (proposal.side === "LONG") {
    if (snapshot.regime !== "bull" || snapshot.btcRegime !== "bull") errors.push("continuation long requires bull BTC and bull symbol");
    if (snapshot.relReturn7d === null || snapshot.relReturn20d === null) errors.push("relative return UNKNOWN");
    else if (!(snapshot.relReturn7d > 0 && snapshot.relReturn20d > 0)) errors.push("not a relative-strength leader");
  } else {
    if (snapshot.regime !== "bear" || snapshot.btcRegime !== "bear") errors.push("continuation short requires bear BTC and bear symbol");
    if (snapshot.relReturn7d === null || snapshot.relReturn20d === null) errors.push("relative return UNKNOWN");
    else if (!(snapshot.relReturn7d < 0 && snapshot.relReturn20d < 0)) errors.push("not a relative-strength leader");
  }
  return errors;
}

function setupA(proposal: PlannerProposal, snapshot: SetupSnapshot): string[] {
  const atr = snapshot.atr4h;
  if (atr === null || atr <= 0) return ["ATR UNKNOWN"];
  const errors: string[] = [];
  if (proposal.consolidation_bars === null || proposal.consolidation_bars < 6) errors.push("setup A needs at least 6 consolidation bars");
  const candles = snapshot.candles4h;
  if (candles.length < 7) return [...errors, "4H history UNKNOWN"];
  const level = proposal.reference_level;
  const breakout = candles[candles.length - 1];
  const kind = proposal.side === "LONG" ? "high" : "low";
  const swing = swingsOf(candles).filter((item) => item.kind === kind && item.price === level).sort((a, b) => b.index - a.index)[0];
  if (!swing) errors.push("setup A reference is not a confirmed swing");
  else if (baseBreached(proposal.side, level, candles.slice(swing.index + 1, -1), atr)) errors.push("consolidation already broke the level");
  const prescribed = proposal.side === "LONG" ? level + 0.1 * atr : level - 0.1 * atr;
  if (proposal.side === "LONG") {
    if (breakout.close < level + 0.1 * atr) errors.push("4H close is not far enough through the level");
    if (snapshot.mark !== null && snapshot.mark > level + 1.5 * atr) errors.push("price is already extended beyond 1.5 ATR");
  } else {
    if (breakout.close > level - 0.1 * atr) errors.push("4H close is not far enough through the level");
    if (snapshot.mark !== null && snapshot.mark < level - 1.5 * atr) errors.push("price is already extended beyond 1.5 ATR");
  }
  if (snapshot.volumeRatio4h === null) errors.push("volume ratio UNKNOWN");
  else if (snapshot.volumeRatio4h < 1.3) errors.push("breakout volume is below 1.3 times the prior average");
  const entry = proposal.entry_rungs[0];
  if (!entry) return [...errors, "at least one entry rung is required"];
  if (Math.abs(entry.price - prescribed) > 0.25 * atr) errors.push("entry is not at the planned retest");
  if (proposal.entry_rungs.length === 2) {
    const second = proposal.entry_rungs[1].price;
    if (!(proposal.support_zone.low <= second && second <= proposal.support_zone.high)) errors.push("second slice is outside the support zone");
  }
  return errors;
}

function setupB(proposal: PlannerProposal, snapshot: SetupSnapshot): string[] {
  const bars = proposal.pullback_bars;
  if (bars === null || bars < 2 || bars > 8) return ["setup B pullback must be 2 to 8 bars"];
  const candles = snapshot.candles4h;
  if (candles.length < bars + 3) return ["4H history UNKNOWN"];
  const errors: string[] = [];
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  if (proposal.side === "LONG" && last.close <= previous.high) errors.push("4H close did not break the previous bar high");
  if (proposal.side === "SHORT" && last.close >= previous.low) errors.push("4H close did not break the previous bar low");
  const entry = proposal.entry_rungs[0];
  if (!entry) return [...errors, "at least one entry rung is required"];
  if (!(proposal.support_zone.low <= entry.price && entry.price <= proposal.support_zone.high)) errors.push("entry is outside the planned zone");
  const quieter = pullbackQuieter(candles, bars);
  if (quieter === null) errors.push("pullback volume comparison is unavailable");
  else if (!quieter) errors.push("pullback volume is not below the impulse");
  return errors;
}

export function currentEligibilityErrors(proposal: PlannerProposal, snapshot: SetupSnapshot): string[] {
  const errors = leader(proposal, snapshot);
  if (proposal.setup === "A" && snapshot.oiStalled === true) errors.push("known crowded or stalled breakout");
  return errors;
}

export function setupErrors(proposal: PlannerProposal, snapshot: SetupSnapshot): string[] {
  const errors = leader(proposal, snapshot);
  if (proposal.setup === "A") {
    errors.push(...setupA(proposal, snapshot));
    if (snapshot.oiStalled === true) errors.push("known crowded or stalled breakout");
  } else if (proposal.setup === "B") errors.push(...setupB(proposal, snapshot));
  return errors;
}
