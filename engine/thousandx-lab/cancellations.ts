import { FOUR_H_MS, type LabCandle } from "./indicators";

export type CancellationPredicate = { id: string; text: string };

export const SETUP_A_PREDICATES: CancellationPredicate[] = [
  { id: "stop-before-fill", text: "Mark breaches structural stop before fill" },
  { id: "extension-before-fill", text: "Price extends beyond 1.5 ATR through reference before retest fill" },
  { id: "zone-close-before-fill", text: "4H bar closes beyond support zone before fill" },
  { id: "unfilled-expiry", text: "Unfilled after 6 4H bars" },
];

export const SETUP_B_PREDICATES: CancellationPredicate[] = [
  { id: "stop-before-fill", text: "Mark breaches structural stop before fill" },
  { id: "zone-close-before-fill", text: "4H bar closes outside pullback zone before fill" },
  { id: "unfilled-expiry", text: "Unfilled after 6 4H bars" },
];

export function predicatesFor(setup: "A" | "B"): CancellationPredicate[] {
  return setup === "A" ? SETUP_A_PREDICATES : SETUP_B_PREDICATES;
}

export type FrozenGeometry = {
  side: "LONG" | "SHORT";
  setup: "A" | "B";
  reference: number;
  zoneLow: number;
  zoneHigh: number;
  stop: number;
  atr4h: number;
  expiry: string;
  triggerCloseMs: number;
};

export type FreshCancellationEvidence = {
  mark: number | null;
  candles: LabCandle[];
  now: Date;
};

/**
 * Present-tense predicates on frozen geometry.
 * A current mark is a present breach, not a historical touch.
 * A missing mark or completed close blocks instead of counting as clear.
 */
export function cancellationReasons(facts: FrozenGeometry, fresh: FreshCancellationEvidence): string[] {
  const reasons: string[] = [];
  const texts = new Map(predicatesFor(facts.setup).map((item) => [item.id, item.text]));
  if (fresh.mark === null || !Number.isFinite(fresh.mark)) reasons.push("mark UNKNOWN");
  else {
    const stopBreach = facts.side === "LONG" ? fresh.mark <= facts.stop : fresh.mark >= facts.stop;
    if (stopBreach) reasons.push(texts.get("stop-before-fill") ?? "stop breach");
    if (facts.setup === "A" && facts.atr4h > 0) {
      const limit = 1.5 * facts.atr4h;
      const extended = facts.side === "LONG" ? fresh.mark > facts.reference + limit : fresh.mark < facts.reference - limit;
      if (extended) reasons.push(texts.get("extension-before-fill") ?? "extension");
    }
  }
  reasons.push(...zoneCloseReasons(facts, fresh, texts));
  const expiryMs = Date.parse(facts.expiry);
  if (!Number.isFinite(expiryMs)) reasons.push("expiry UNKNOWN");
  else if (fresh.now.getTime() >= expiryMs) reasons.push(texts.get("unfilled-expiry") ?? "expired");
  return reasons;
}

/** Every completed bar after the frozen trigger. A later recovery does not clear an earlier adverse close. */
function zoneCloseReasons(facts: FrozenGeometry, fresh: FreshCancellationEvidence, texts: Map<string, string>): string[] {
  if (fresh.candles.some((candle) => candle.timeMs % FOUR_H_MS !== 0)) return ["4H close UNKNOWN"];
  if (!Number.isFinite(facts.triggerCloseMs)) return ["4H close UNKNOWN"];
  const nowMs = fresh.now.getTime();
  const required: number[] = [];
  for (let open = facts.triggerCloseMs; open + FOUR_H_MS <= nowMs; open += FOUR_H_MS) required.push(open);
  if (!required.length) return [];
  const byOpen = new Map(fresh.candles.map((candle) => [candle.timeMs, candle]));
  let missing = false;
  let beyond = false;
  for (const open of required) {
    const candle = byOpen.get(open);
    if (!candle || !Number.isFinite(candle.close)) {
      missing = true;
      continue;
    }
    const adverse = facts.side === "LONG" ? candle.close < facts.zoneLow : candle.close > facts.zoneHigh;
    if (adverse) beyond = true;
  }
  const reasons: string[] = [];
  if (missing) reasons.push("4H history since the trigger is incomplete");
  if (beyond) reasons.push(texts.get("zone-close-before-fill") ?? "zone close");
  return reasons;
}
