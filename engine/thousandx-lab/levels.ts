import { FOUR_H_MS, validateCandleWindow, type LabCandle } from "./indicators";
import { LAB_POLICY } from "./policy";

/**
 * Lab level reader. It measures a reference, zone, entry, stop, and target from stored 4H facts.
 * Two-bar swing confirmation is a Lab parameter. It does not answer Perp Strategy Canon OPQ-6, OPQ-8, or OPQ-16.
 * Runner fraction, cancellation conditions, and expiry are not measured.
 */

const SWING_SIDE_BARS = 2;

export type LabLevelSnapshot = {
  mark: number | null;
  funding: number | null;
  openInterest: number | null;
  oiStalled: boolean | null;
  atr4h: number | null;
  regime: string;
  btcRegime: string;
  relReturn7d: number | null;
  relReturn20d: number | null;
  volumeRatio4h: number | null;
  candles4h: LabCandle[];
  displaySymbol: string;
};

export type LabLevelProposal = {
  provider: string;
  model_if_known: null;
  timestamp: string;
  symbol: string;
  side: "LONG" | "SHORT";
  setup: "A" | "B";
  decision: "ENTER";
  thesis: string;
  strongest_bear_case: string;
  factual_invalidation: string;
  benchmark: "BTC";
  correlated_theme: "";
  reference_level: number;
  support_zone: { low: number; high: number };
  entry_rungs: Array<{ price: number; risk_weight: number }>;
  structural_stop: number;
  targets: Array<{ type: "PRICE"; price: number; r_multiple: null }>;
  next_review: null;
  event_blackout: false;
  positioning_assessment: string;
  evidence_for: string[];
  evidence_against: string[];
  unknowns: string[];
  consolidation_bars: number | null;
  pullback_bars: number | null;
  fresh_4h_signal: true;
};

export type LabLevelRead =
  | { status: "NO_STRUCTURE"; predicate: string }
  | { status: "STRUCTURE"; proposal: LabLevelProposal };

export type Side = "LONG" | "SHORT";
export type Swing = { index: number; kind: "high" | "low"; price: number };
type Measured = {
  side: Side;
  setup: "A" | "B";
  reference: number;
  zone: { low: number; high: number };
  entry: number;
  stop: number;
  target: number;
  consolidationBars: number | null;
  pullbackBars: number | null;
};
type Attempt = { ok: true; measured: Measured } | { ok: false; predicate: string };

function none(predicate: string): LabLevelRead {
  return { status: "NO_STRUCTURE", predicate };
}

export function swingsOf(candles: LabCandle[]): Swing[] {
  const found: Swing[] = [];
  for (let index = SWING_SIDE_BARS; index <= candles.length - SWING_SIDE_BARS - 1; index += 1) {
    const bar = candles[index];
    let higher = true;
    let lower = true;
    for (let offset = 1; offset <= SWING_SIDE_BARS; offset += 1) {
      const left = candles[index - offset];
      const right = candles[index + offset];
      if (!(bar.high > left.high && bar.high > right.high)) higher = false;
      if (!(bar.low < left.low && bar.low < right.low)) lower = false;
    }
    if (higher) found.push({ index, kind: "high", price: bar.high });
    if (lower) found.push({ index, kind: "low", price: bar.low });
  }
  return found;
}

export function direction(snapshot: LabLevelSnapshot): Side | { predicate: string } {
  if (snapshot.regime === "UNKNOWN" || snapshot.btcRegime === "UNKNOWN") return { predicate: "regime UNKNOWN" };
  if (snapshot.relReturn7d === null || snapshot.relReturn20d === null) return { predicate: "relative return UNKNOWN" };
  if (snapshot.regime === "bull" && snapshot.btcRegime === "bull" && snapshot.relReturn7d > 0 && snapshot.relReturn20d > 0) return "LONG";
  if (snapshot.regime === "bear" && snapshot.btcRegime === "bear" && snapshot.relReturn7d < 0 && snapshot.relReturn20d < 0) return "SHORT";
  if (snapshot.regime === "mixed" || snapshot.btcRegime === "mixed") return { predicate: "regime is mixed" };
  if ((snapshot.regime === "bull" && snapshot.btcRegime === "bull") || (snapshot.regime === "bear" && snapshot.btcRegime === "bear")) {
    return { predicate: "not a relative-strength leader" };
  }
  return { predicate: "regime is not aligned" };
}

export function opposingTarget(side: Side, entry: number, stop: number, swings: Swing[]): { price: number } | { predicate: string } {
  const kind = side === "LONG" ? "high" : "low";
  const beyond = swings.filter((swing) => swing.kind === kind && (side === "LONG" ? swing.price > entry : swing.price < entry));
  if (!beyond.length) return { predicate: "no opposing swing beyond the entry" };
  let nearest = beyond[0];
  for (const swing of beyond) {
    const distance = Math.abs(swing.price - entry);
    const best = Math.abs(nearest.price - entry);
    if (distance < best || (distance === best && swing.index > nearest.index)) nearest = swing;
  }
  const reward = side === "LONG" ? nearest.price - entry : entry - nearest.price;
  const risk = side === "LONG" ? entry - stop : stop - entry;
  if (!(risk > 0) || reward / risk + 1e-9 < LAB_POLICY.minRewardR) return { predicate: "nearest opposing swing is inside 3R" };
  return { price: nearest.price };
}

function setupA(side: Side, candles: LabCandle[], atr: number, snapshot: LabLevelSnapshot, swings: Swing[]): Attempt {
  const kind = side === "LONG" ? "high" : "low";
  const buffer = 0.1 * atr;
  const candidates = swings.filter((swing) => swing.kind === kind).sort((a, b) => b.index - a.index);
  let found: { level: number; zone: { low: number; high: number }; bars: number } | null = null;
  for (const swing of candidates) {
    const base = candles.slice(swing.index + 1, -1);
    if (base.length < 6) continue;
    const level = swing.price;
    const breached = side === "LONG" ? base.some((bar) => bar.high > level + buffer) : base.some((bar) => bar.low < level - buffer);
    if (breached) continue;
    const close = candles[candles.length - 1].close;
    const through = side === "LONG" ? close >= level + buffer : close <= level - buffer;
    if (!through) continue;
    const zone = side === "LONG"
      ? { low: Math.min(...base.map((bar) => bar.low)), high: level }
      : { low: level, high: Math.max(...base.map((bar) => bar.high)) };
    if (zone.low > zone.high) continue;
    found = { level, zone, bars: base.length };
    break;
  }
  if (!found) return { ok: false, predicate: "no breakout retest" };
  if (snapshot.volumeRatio4h === null || snapshot.volumeRatio4h < 1.3) return { ok: false, predicate: "breakout volume is below 1.3 times the prior average" };
  if (snapshot.mark !== null) {
    const extended = side === "LONG" ? snapshot.mark > found.level + 1.5 * atr : snapshot.mark < found.level - 1.5 * atr;
    if (extended) return { ok: false, predicate: "price is already extended beyond 1.5 ATR" };
  }
  if (snapshot.oiStalled === true) return { ok: false, predicate: "known crowded or stalled breakout" };
  const entry = side === "LONG" ? found.level + buffer : found.level - buffer;
  const stop = side === "LONG" ? found.zone.low - 0.25 * atr : found.zone.high + 0.25 * atr;
  if (!(entry > 0) || !(stop > 0)) return { ok: false, predicate: "stop or entry is not positive" };
  const target = opposingTarget(side, entry, stop, swings);
  if ("predicate" in target) return { ok: false, predicate: target.predicate };
  return {
    ok: true,
    measured: {
      side,
      setup: "A",
      reference: found.level,
      zone: found.zone,
      entry,
      stop,
      target: target.price,
      consolidationBars: found.bars,
      pullbackBars: null,
    },
  };
}

function setupB(side: Side, candles: LabCandle[], atr: number, swings: Swing[]): Attempt {
  const kind = side === "LONG" ? "low" : "high";
  const swing = swings.filter((item) => item.kind === kind).sort((a, b) => b.index - a.index)[0];
  if (!swing) return { ok: false, predicate: side === "LONG" ? "no confirmed swing low" : "no confirmed swing high" };
  const barsAfter = candles.length - 1 - swing.index;
  if (barsAfter < 2 || barsAfter > 8) return { ok: false, predicate: "setup B pullback must be 2 to 8 bars" };
  if (candles.length < barsAfter + 3) return { ok: false, predicate: "4H history UNKNOWN" };
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  if (side === "LONG" && !(last.close > previous.high)) return { ok: false, predicate: "4H close did not break the previous bar high" };
  if (side === "SHORT" && !(last.close < previous.low)) return { ok: false, predicate: "4H close did not break the previous bar low" };
  const zone = { low: candles[swing.index].low, high: candles[swing.index].high };
  if (!(zone.low <= last.close && last.close <= zone.high)) return { ok: false, predicate: "entry is outside the planned zone" };
  const pullback = candles.slice(-barsAfter);
  const impulse = candles.slice(-(barsAfter * 2), -barsAfter);
  if (impulse.length) {
    const pullbackVolume = pullback.reduce((sum, bar) => sum + bar.volume, 0) / pullback.length;
    const impulseVolume = impulse.reduce((sum, bar) => sum + bar.volume, 0) / impulse.length;
    if (impulseVolume && pullbackVolume >= impulseVolume) return { ok: false, predicate: "pullback volume is not below the impulse" };
  }
  const entry = last.close;
  const stop = side === "LONG" ? zone.low - 0.25 * atr : zone.high + 0.25 * atr;
  if (!(entry > 0) || !(stop > 0)) return { ok: false, predicate: "stop or entry is not positive" };
  const target = opposingTarget(side, entry, stop, swings);
  if ("predicate" in target) return { ok: false, predicate: target.predicate };
  return {
    ok: true,
    measured: {
      side,
      setup: "B",
      reference: swing.price,
      zone,
      entry,
      stop,
      target: target.price,
      consolidationBars: null,
      pullbackBars: barsAfter,
    },
  };
}

function sentences(measured: Measured): { thesis: string; bear: string; invalidation: string } {
  const name = measured.side === "LONG" ? "Long" : "Short";
  return {
    thesis: `${name} setup ${measured.setup} uses reference ${measured.reference}, zone ${measured.zone.low} to ${measured.zone.high}, and stop ${measured.stop}.`,
    bear: `${name} setup ${measured.setup} fails if price accepts through the zone from ${measured.zone.low} to ${measured.zone.high}.`,
    invalidation: `${name} setup ${measured.setup} is invalidated at stop ${measured.stop}.`,
  };
}

function toProposal(measured: Measured, snapshot: LabLevelSnapshot, now: Date): LabLevelProposal {
  const text = sentences(measured);
  const positioningUnknown = snapshot.openInterest === null || snapshot.funding === null;
  return {
    provider: "1000x-lab-levels",
    model_if_known: null,
    timestamp: now.toISOString(),
    symbol: snapshot.displaySymbol.trim().toUpperCase(),
    side: measured.side,
    setup: measured.setup,
    decision: "ENTER",
    thesis: text.thesis,
    strongest_bear_case: text.bear,
    factual_invalidation: text.invalidation,
    benchmark: "BTC",
    correlated_theme: "",
    reference_level: measured.reference,
    support_zone: measured.zone,
    entry_rungs: [{ price: measured.entry, risk_weight: 1 }],
    structural_stop: measured.stop,
    targets: [{ type: "PRICE", price: measured.target, r_multiple: null }],
    next_review: null,
    event_blackout: false,
    positioning_assessment: positioningUnknown ? "Positioning is unknown." : "Open interest and funding are known.",
    evidence_for: [],
    evidence_against: [],
    unknowns: positioningUnknown ? ["positioning"] : [],
    consolidation_bars: measured.consolidationBars,
    pullback_bars: measured.pullbackBars,
    fresh_4h_signal: true,
  };
}

export function readLabLevels(snapshot: LabLevelSnapshot, now: Date): LabLevelRead {
  const window = validateCandleWindow(snapshot.candles4h, FOUR_H_MS, now.getTime(), 1);
  if (window.error || !window.candles.length) return none(window.error ?? "candle window is incomplete");
  if (snapshot.atr4h === null || !(snapshot.atr4h > 0)) return none("ATR UNKNOWN");
  if (snapshot.volumeRatio4h === null) return none("volume ratio UNKNOWN");
  const side = direction(snapshot);
  if (typeof side !== "string") return none(side.predicate);
  const candles = window.candles;
  const swings = swingsOf(candles);
  if (!swings.length) return none("no confirmed 4H swing");
  const first = setupA(side, candles, snapshot.atr4h, snapshot, swings);
  const second = setupB(side, candles, snapshot.atr4h, swings);
  if (first.ok && second.ok) return none("setup A and setup B both match");
  if (first.ok) return { status: "STRUCTURE", proposal: toProposal(first.measured, snapshot, now) };
  if (second.ok) return { status: "STRUCTURE", proposal: toProposal(second.measured, snapshot, now) };
  return none(`setup A: ${first.predicate}; setup B: ${second.predicate}`);
}

/** Nearest opposing swing beyond `entry`. A nearer swing inside 3R fails. Misaligned opens are rejected. */
export function measuredSwingRoom(side: Side, entry: number, stop: number, candles: LabCandle[]): { swing: number; roomR: number } | { predicate: string } {
  if (!candles.length) return { predicate: "no confirmed 4H swing" };
  for (const candle of candles) {
    if (candle.timeMs % FOUR_H_MS !== 0) return { predicate: "candle is not on an interval boundary" };
  }
  const target = opposingTarget(side, entry, stop, swingsOf(candles));
  if ("predicate" in target) return target;
  const risk = side === "LONG" ? entry - stop : stop - entry;
  const reward = side === "LONG" ? target.price - entry : entry - target.price;
  return { swing: target.price, roomR: reward / risk };
}
