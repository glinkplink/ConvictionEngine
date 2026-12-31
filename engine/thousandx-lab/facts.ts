import { FOUR_H_MS, type LabCandle } from "./indicators";
import { sha256Canonical } from "./hash";
import { measuredSwingRoom } from "./levels";
import type { PlannerProposal } from "./validation";

export type PlanFacts = {
  planId: string;
  revision: number;
  proposalHash: string;
  policyId: string;
  snapshotId: string;
  snapshotDigest: string;
  atr4h: number;
  volumeRatio4h: number | null;
  side: "LONG" | "SHORT";
  setup: "A" | "B";
  reference: number;
  zoneLow: number;
  zoneHigh: number;
  entry: number;
  stop: number;
  triggerOpenMs: number;
  triggerCloseMs: number;
  expiry: string;
  measuredSwing: number;
  structuralRoomR: number;
  predicateIds: string[];
};

export type PlanGeometry = Omit<PlanFacts, "planId" | "revision" | "proposalHash">;

export function exclusiveTriggerClose(candles: LabCandle[]): { openMs: number; closeMs: number } | { predicate: string } {
  const last = candles.at(-1);
  if (!last) return { predicate: "trigger candle is missing" };
  if (last.timeMs % FOUR_H_MS !== 0) return { predicate: "trigger candle is misaligned" };
  return { openMs: last.timeMs, closeMs: last.timeMs + FOUR_H_MS };
}

export function measurePlanGeometry(input: {
  policyId: string;
  snapshotId: string;
  snapshotDigest: string;
  atr4h: number | null;
  volumeRatio4h: number | null;
  candles: LabCandle[];
  proposal: PlannerProposal;
  predicateIds: string[];
  /** V3's structural room is deliberately measured on 12H, not re-derived from 4H entry bars. */
  measuredSwing?: number;
  structuralRoomR?: number;
}): PlanGeometry | { predicate: string } {
  const entry = input.proposal.entry_rungs[0]?.price;
  if (entry === undefined) return { predicate: "at least one entry rung is required" };
  if (input.atr4h === null || !(input.atr4h > 0)) return { predicate: "ATR UNKNOWN" };
  const room = input.measuredSwing !== undefined && input.structuralRoomR !== undefined
    ? { swing: input.measuredSwing, roomR: input.structuralRoomR }
    : measuredSwingRoom(input.proposal.side, entry, input.proposal.structural_stop, input.candles);
  if ("predicate" in room) return room;
  const trigger = exclusiveTriggerClose(input.candles);
  if ("predicate" in trigger) return trigger;
  return {
    policyId: input.policyId,
    snapshotId: input.snapshotId,
    snapshotDigest: input.snapshotDigest,
    atr4h: input.atr4h,
    volumeRatio4h: input.volumeRatio4h,
    side: input.proposal.side,
    setup: input.proposal.setup,
    reference: input.proposal.reference_level,
    zoneLow: input.proposal.support_zone.low,
    zoneHigh: input.proposal.support_zone.high,
    entry,
    stop: input.proposal.structural_stop,
    triggerOpenMs: trigger.openMs,
    triggerCloseMs: trigger.closeMs,
    expiry: input.proposal.expiry,
    measuredSwing: room.swing,
    structuralRoomR: room.roomR,
    predicateIds: input.predicateIds,
  };
}

export function bindPlanFacts(geometry: PlanGeometry, binding: { planId: string; revision: number; proposalHash: string }): { facts: PlanFacts; digest: string } {
  const facts: PlanFacts = { ...geometry, ...binding };
  return { facts, digest: sha256Canonical(facts) };
}

export function planFactsIntact(sealed: { facts: PlanFacts; digest: string }, plan: { id: string; revision: number; proposalHash: string }): boolean {
  if (sha256Canonical(sealed.facts) !== sealed.digest) return false;
  return sealed.facts.planId === plan.id && sealed.facts.revision === plan.revision && sealed.facts.proposalHash === plan.proposalHash;
}
