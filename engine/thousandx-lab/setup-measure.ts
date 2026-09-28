import type { LabCandle } from "./indicators";

type Side = "LONG" | "SHORT";
type SwingRef = { index: number; kind: "high" | "low"; price: number };

export type HeldBreakout = {
  level: number;
  zone: { low: number; high: number };
  base: LabCandle[];
  ordered: boolean;
  through: boolean;
};

/** Full base after the swing, excluding the latest bar. A wick through the 0.1 ATR band is a breach. */
export function baseBreached(side: Side, level: number, base: LabCandle[], atr: number): boolean {
  const buffer = 0.1 * atr;
  return side === "LONG" ? base.some((bar) => bar.high > level + buffer) : base.some((bar) => bar.low < level - buffer);
}

/**
 * Newest unbreached base first, including bases shorter than six bars.
 * A breached newer swing is omitted so an older held base can be selected.
 * The day-0 reader accepts only a base of at least six bars whose close is through.
 */
export function heldBreakoutBases(side: Side, candles: LabCandle[], atr: number, swings: SwingRef[]): HeldBreakout[] {
  const kind = side === "LONG" ? "high" : "low";
  const buffer = 0.1 * atr;
  const held: HeldBreakout[] = [];
  for (const swing of swings.filter((item) => item.kind === kind).sort((a, b) => b.index - a.index)) {
    const base = candles.slice(swing.index + 1, -1);
    if (!base.length || baseBreached(side, swing.price, base, atr)) continue;
    const zone = side === "LONG"
      ? { low: Math.min(...base.map((bar) => bar.low)), high: swing.price }
      : { low: swing.price, high: Math.max(...base.map((bar) => bar.high)) };
    const close = candles[candles.length - 1]?.close ?? Number.NaN;
    const through = side === "LONG" ? close >= swing.price + buffer : close <= swing.price - buffer;
    held.push({ level: swing.price, zone, base, ordered: zone.low <= zone.high, through });
  }
  return held;
}

export function acceptedBreakout(bases: HeldBreakout[]): HeldBreakout | null {
  return bases.find((base) => base.ordered && base.base.length >= 6 && base.through) ?? null;
}

/**
 * Setup B volume window. The trailing `barsAfter` bars are the pullback.
 * The prior window of the same length is the impulse. Null means the windows cannot be compared.
 */
export function pullbackQuieter(candles: LabCandle[], barsAfter: number): boolean | null {
  if (!Number.isInteger(barsAfter) || barsAfter < 1) return null;
  const pullback = candles.slice(-barsAfter);
  const impulse = candles.slice(-(barsAfter * 2), -barsAfter);
  if (pullback.length !== barsAfter || impulse.length !== barsAfter) return null;
  const pullbackVolume = pullback.reduce((sum, bar) => sum + bar.volume, 0) / pullback.length;
  const impulseVolume = impulse.reduce((sum, bar) => sum + bar.volume, 0) / impulse.length;
  if (!(impulseVolume > 0) || !Number.isFinite(pullbackVolume)) return null;
  return pullbackVolume < impulseVolume;
}
