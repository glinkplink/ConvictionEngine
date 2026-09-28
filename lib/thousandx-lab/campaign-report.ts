export function explicitFinite(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export type PendingReduce = { reportId: string; fraction: number; pnl: number };

export function reduceSubmission(
  pending: PendingReduce | null,
  pnlText: string,
  fractionText: string,
  mint: () => string,
): { pending: PendingReduce; realizedPnl: number; reduceFraction: number } | null {
  const realizedPnl = explicitFinite(pnlText);
  const reduceFraction = explicitFinite(fractionText);
  if (realizedPnl === null || reduceFraction === null || !(reduceFraction > 0) || reduceFraction > 1) return null;
  const next = pending && pending.fraction === reduceFraction && pending.pnl === realizedPnl
    ? pending
    : { reportId: mint(), fraction: reduceFraction, pnl: realizedPnl };
  return { pending: next, realizedPnl, reduceFraction };
}
