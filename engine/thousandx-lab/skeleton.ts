import { predicatesFor } from "./cancellations";
import { exclusiveTriggerClose } from "./facts";
import { FOUR_H_MS, validateCandleWindow } from "./indicators";
import { readLabLevels, type LabLevelSnapshot } from "./levels";
import { parseProposal, type PlannerProposal } from "./validation";

const EXPIRY_BARS = 6;

export type OperatorSkeleton =
  | { status: "NO_STRUCTURE"; predicate: string }
  | {
    status: "STRUCTURE";
    proposal: PlannerProposal;
    measuredSwing: number;
    structuralRoomR: number;
    triggerOpenMs: number;
    triggerCloseMs: number;
    predicateIds: string[];
  };

function none(predicate: string): OperatorSkeleton {
  return { status: "NO_STRUCTURE", predicate };
}

/** Day-0 reader plus prescribed v2 exits. The measured swing stays beside the proposal, not in the target list. */
export function buildOperatorSkeleton(snapshot: LabLevelSnapshot, now: Date): OperatorSkeleton {
  const window = validateCandleWindow(snapshot.candles4h, FOUR_H_MS, now.getTime(), 1);
  if (window.error || !window.candles.length) return none(window.error ?? "candle window is incomplete");
  const trigger = exclusiveTriggerClose(window.candles);
  if ("predicate" in trigger) return none(trigger.predicate);
  const read = readLabLevels(snapshot, now);
  if (read.status === "NO_STRUCTURE") return none(read.predicate);
  const measured = read.proposal;
  const entry = measured.entry_rungs[0]?.price;
  const swing = measured.targets[0]?.price;
  if (entry === undefined || swing === undefined) return none("measured structure is incomplete");
  const distance = Math.abs(entry - measured.structural_stop);
  if (!(distance > 0)) return none("stop or entry is not positive");
  const sign = measured.side === "LONG" ? 1 : -1;
  const first = entry + sign * 3 * distance;
  const second = entry + sign * 5 * distance;
  if (!(first > 0) || !(second > 0)) return none("target is not positive");
  const predicates = predicatesFor(measured.setup);
  const expiry = new Date(trigger.closeMs + EXPIRY_BARS * FOUR_H_MS).toISOString();
  const proposal = parseProposal({
    ...measured,
    provider: "1000x-lab-operator-v2",
    entry_rungs: [{ price: entry, risk_weight: 1 }],
    targets: [
      { type: "PRICE", fraction: 0.25, price: first, r_multiple: 3 },
      { type: "PRICE", fraction: 0.25, price: second, r_multiple: 5 },
    ],
    runner_fraction: 0.5,
    expiry,
    cancellation_conditions: predicates.map((item) => item.text),
  });
  const risk = distance;
  const reward = Math.abs(swing - entry);
  return {
    status: "STRUCTURE",
    proposal,
    measuredSwing: swing,
    structuralRoomR: reward / risk,
    triggerOpenMs: trigger.openMs,
    triggerCloseMs: trigger.closeMs,
    predicateIds: predicates.map((item) => item.id),
  };
}
