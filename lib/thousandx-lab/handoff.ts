import type { LabSnapshotPayload } from "@/lib/thousandx-lab/snapshot";
import type { PlannerProposal } from "@/engine/thousandx-lab/validation";

const CONSTRAINTS = [
  "You must not choose risk percent, dollar risk, quantity, size, or leverage.",
  "You must not invent unknown facts. If a field is UNKNOWN, leave it unknown.",
  "You must not propose Setup C, pyramiding, a wider stop, or a chase.",
  "Return one JSON object and nothing else.",
  "This packet does not authorize an order. Conviction Engine will not execute it.",
].join(" ");

export function buildHandoffPacket(input: {
  role: "planner" | "manager";
  proposal: PlannerProposal | null;
  payload: LabSnapshotPayload | null;
  campaignId: string;
}): string {
  return JSON.stringify({
    constraints: CONSTRAINTS,
    role: input.role,
    campaignId: input.campaignId,
    proposal: input.proposal,
    snapshot: input.payload ? {
      marketId: input.payload.marketId,
      dex: input.payload.dex,
      displaySymbol: input.payload.displaySymbol,
      network: input.payload.network,
      regime: input.payload.regime,
      btcRegime: input.payload.btcRegime,
      mark: input.payload.mark,
      funding: input.payload.funding,
      openInterest: input.payload.openInterest,
      oiChange4h: input.payload.oiChange4h,
      oiStalled: input.payload.oiStalled,
      atr4h: input.payload.atr4h,
      relReturn7d: input.payload.relReturn7d,
      relReturn20d: input.payload.relReturn20d,
      volumeRatio4h: input.payload.volumeRatio4h,
      equitySource: input.payload.equitySource,
      tradingEquity: input.payload.tradingEquity,
      readErrors: input.payload.readErrors,
      feeSource: input.payload.feeSource,
    } : null,
  }, null, 2);
}
