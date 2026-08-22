import { createHash } from "node:crypto";

import type { NormalizedHolding, ReconciliationChange, ReconciliationReport } from "./types.ts";

export function positionId(account: string, brokerageSymbol: string): string {
  const raw = `${account}|${brokerageSymbol.trim().toUpperCase()}`;
  return createHash("sha256").update(raw).digest("hex").slice(0, 24);
}

export type StoredPositionSnapshot = {
  id: string;
  quantity: number;
  marketValue: number | null;
  currentPrice: number | null;
  label: string;
};

function snapshotFromHolding(account: string, holding: NormalizedHolding): StoredPositionSnapshot {
  return {
    id: positionId(account, holding.brokerageSymbol),
    quantity: holding.quantity,
    marketValue: holding.marketValue,
    currentPrice: holding.currentPrice,
    label: holding.instrumentType === "option"
      ? holding.displayInstrument
      : `${holding.assetKey} · ${holding.displayInstrument}`,
  };
}

function nearlyEqual(a: number | null, b: number | null, epsilon = 0.02): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return Math.abs(a - b) <= epsilon;
}

export function reconcilePositions(
  account: string,
  previous: StoredPositionSnapshot[],
  nextHoldings: NormalizedHolding[],
): ReconciliationReport {
  const nextSnapshots = nextHoldings.map((holding) => snapshotFromHolding(account, holding));
  const prevMap = new Map(previous.map((item) => [item.id, item]));
  const nextMap = new Map(nextSnapshots.map((item) => [item.id, item]));

  const added: ReconciliationChange[] = [];
  const removed: ReconciliationChange[] = [];
  const changed: ReconciliationChange[] = [];
  const unchanged: ReconciliationChange[] = [];

  for (const next of nextSnapshots) {
    const prev = prevMap.get(next.id);
    if (!prev) {
      added.push({ kind: "added", positionId: next.id, label: `+ ${next.label}` });
      continue;
    }
    const quantityChanged = !nearlyEqual(prev.quantity, next.quantity, 0.0001);
    const valueChanged = !nearlyEqual(prev.marketValue, next.marketValue, 0.5);
    if (quantityChanged || valueChanged) {
      const detail = quantityChanged
        ? `quantity ${prev.quantity} → ${next.quantity}`
        : `market value ${prev.marketValue ?? "—"} → ${next.marketValue ?? "—"}`;
      changed.push({
        kind: "changed",
        positionId: next.id,
        label: `~ ${next.label}`,
        detail,
      });
    } else {
      unchanged.push({ kind: "unchanged", positionId: next.id, label: next.label });
    }
  }

  for (const prev of previous) {
    if (!nextMap.has(prev.id)) {
      removed.push({
        kind: "removed",
        positionId: prev.id,
        label: `- ${prev.label} — no longer present`,
      });
    }
  }

  return { added, removed, changed, unchanged };
}

export type PortfolioFreshness = "CURRENT" | "AGING" | "STALE";

export function portfolioFreshness(importedAtIso: string, now = Date.now()): PortfolioFreshness {
  const importedAt = new Date(importedAtIso).getTime();
  if (!Number.isFinite(importedAt)) return "STALE";
  const hours = (now - importedAt) / 3_600_000;
  if (hours <= 24) return "CURRENT";
  if (hours <= 72) return "AGING";
  return "STALE";
}
