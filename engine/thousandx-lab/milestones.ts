import { LAB_POLICY } from "./policy";

export type MilestoneState = {
  campaignNav: number;
  tradingEquity: number;
  protectedReserve: number;
  externalPrincipal: number;
  milestoneBasis: number;
  milestone: number | null;
  protectedFloor: number | null;
  cushion: number | null;
  riskBasis: number;
  incrementalReserveDue: number;
  exhausted: boolean;
  objectiveNav: number;
};

export type CashflowKind = "deposit" | "withdraw" | "reserve_transfer" | "reserve_return";

export function campaignNav(tradingEquity: number, protectedReserve: number): number {
  return tradingEquity + protectedReserve;
}

export function highestCrossed(basis: number, milestones: readonly number[] = LAB_POLICY.milestones): number | null {
  const crossed = milestones.filter((level) => basis >= level);
  if (!crossed.length) return null;
  return Math.max(...crossed);
}

export function resolveMilestone(basis: number, locked: number | null, milestones: readonly number[] = LAB_POLICY.milestones): number | null {
  const crossed = highestCrossed(basis, milestones);
  if (locked === null) return crossed;
  if (crossed === null) return locked;
  return Math.max(locked, crossed);
}

export function riskBasisAmount(tradingEquity: number, protectedReserve: number, floor: number | null, mode: string): number {
  if (floor === null) return Math.max(0, tradingEquity);
  if (mode === "withdrawn" && protectedReserve + 1e-9 >= floor) return Math.max(0, tradingEquity);
  const residual = Math.max(0, floor - protectedReserve);
  return Math.max(0, tradingEquity - residual);
}

export function evaluateMilestones(
  tradingEquity: number,
  protectedReserve: number,
  externalPrincipal: number,
  lockedMilestone: number | null,
): MilestoneState {
  const nav = campaignNav(tradingEquity, protectedReserve);
  const basis = nav - externalPrincipal;
  const milestone = resolveMilestone(basis, lockedMilestone);
  const floor = milestone === null ? null : LAB_POLICY.floorFraction * milestone;
  return {
    campaignNav: nav,
    tradingEquity,
    protectedReserve,
    externalPrincipal,
    milestoneBasis: basis,
    milestone,
    protectedFloor: floor,
    cushion: floor === null ? null : Math.max(0, nav - floor),
    riskBasis: riskBasisAmount(tradingEquity, protectedReserve, floor, LAB_POLICY.milestoneFloorMode),
    incrementalReserveDue: milestone === null ? 0 : Math.max(0, LAB_POLICY.floorFraction * milestone - protectedReserve),
    exhausted: floor !== null && nav <= floor,
    objectiveNav: LAB_POLICY.objectiveNav,
  };
}

export function cashPosition(flows: Array<{ kind: CashflowKind; amount: number }>): { external: number; reserve: number } {
  let external = 0;
  let reserve = 0;
  for (const flow of flows) {
    if (!Number.isFinite(flow.amount) || flow.amount <= 0) throw new Error("cashflow amount must be positive");
    if (flow.kind === "deposit") external += flow.amount;
    else if (flow.kind === "withdraw") {
      if (flow.amount > external + 1e-9) throw new Error("withdrawal exceeds external principal");
      external -= flow.amount;
    } else if (flow.kind === "reserve_transfer") reserve += flow.amount;
    else if (flow.kind === "reserve_return") {
      if (flow.amount > reserve + 1e-9) throw new Error("reserve return exceeds protected reserve");
      reserve -= flow.amount;
    } else throw new Error("unknown cashflow");
  }
  return { external, reserve };
}

/** Paper-book equity after one cashflow. Reserve moves conserve trading equity plus reserve. */
export function equityAfterCashflow(kind: CashflowKind, amount: number, tradingEquity: number, position: { external: number; reserve: number }): number {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("cashflow amount must be positive");
  if (!Number.isFinite(tradingEquity)) throw new Error("trading equity is unknown");
  if (kind === "deposit") return tradingEquity + amount;
  if (kind === "withdraw") {
    if (amount > position.external + 1e-9) throw new Error("withdrawal exceeds external principal");
    if (amount > tradingEquity + 1e-9) throw new Error("withdrawal exceeds trading equity");
    return tradingEquity - amount;
  }
  if (kind === "reserve_transfer") {
    if (amount > tradingEquity + 1e-9) throw new Error("reserve transfer exceeds trading equity");
    return tradingEquity - amount;
  }
  if (kind === "reserve_return") {
    if (amount > position.reserve + 1e-9) throw new Error("reserve return exceeds protected reserve");
    return tradingEquity + amount;
  }
  throw new Error("unknown cashflow");
}
