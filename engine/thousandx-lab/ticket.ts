import { MANUAL_ONLY_BANNER } from "./policy";

export function roundHalfEven(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const shifted = value * factor;
  const sign = shifted < 0 ? -1 : 1;
  const absolute = Math.abs(shifted);
  const floored = Math.floor(absolute);
  const difference = absolute - floored;
  const rounded = Math.abs(difference - 0.5) < 1e-8 ? (floored % 2 === 0 ? floored : floored + 1) : Math.round(absolute);
  return (sign * rounded) / factor;
}

/** Five significant figures, then decimal places from size precision.
 *  Hyperliquid accepts a whole-number price at any magnitude, so an integer is left unchanged.
 *  Not a Python hash replica.
 */
export function roundPx(px: number, szDecimals: number): number {
  if (Number.isInteger(px)) return px;
  const significant = Number(px.toPrecision(5));
  const decimals = Math.max(0, 6 - szDecimals);
  return Number(roundHalfEven(significant, decimals).toFixed(decimals));
}

export function formatPx(px: number, szDecimals: number): string {
  return roundPx(px, szDecimals).toFixed(Math.max(0, 6 - szDecimals));
}

export function floorSize(qty: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.floor(qty * factor + 1e-9) / factor;
}

export type TicketInput = {
  paper: boolean;
  network: string;
  symbol: string;
  marketId: string;
  dex: string;
  side: "LONG" | "SHORT";
  leverage: number;
  quantities: number[];
  prices: number[];
  stop: number;
  takeProfits: Array<{ price: number; quantity: number; fraction: number }>;
  szDecimals: number;
  estimates: boolean;
  runnerRule?: string;
};

export const RUNNER_EXIT_RULE = "No runner exit price is adopted. The residual quantity is not a resting order and is not a confirmed fill.";
export const SIZE_UNKNOWN = "Remaining size is unknown. Verify the current venue position before sizing a reduce-only order.";

export function formatTicket(input: TicketInput): string {
  const closing = input.side === "LONG" ? "sell" : "buy";
  const opening = input.side === "LONG" ? "buy" : "sell";
  const lines = [
    MANUAL_ONLY_BANNER,
    input.paper ? "PAPER. This ticket is a simulated instruction, not a venue order." : "LIVE READ. This ticket was not submitted.",
    `Network ${input.network}. Market ${input.marketId}. DEX ${input.dex || "standard"}. Display ${input.symbol}.`,
    `Set leverage to ${input.leverage}x. Quantity is already sized; leverage is only the margin setting.`,
    `Symbol ${input.symbol} ${input.side}.`,
  ];
  input.quantities.forEach((qty, index) => {
    lines.push(`Entry ${index + 1}: post-only limit ${opening} ${qty} @ ${formatPx(input.prices[index], input.szDecimals)} (Alo). Do not chase if it is rejected.`);
  });
  lines.push(`After a fill, place a reduce-only stop ${closing} for the full filled size @ ${formatPx(input.stop, input.szDecimals)}.`);
  for (const target of input.takeProfits) {
    if (target.quantity <= 0) continue;
    lines.push(`Reduce-only take-profit ${closing} ${target.quantity} @ ${formatPx(target.price, input.szDecimals)}.`);
  }
  const planned = input.quantities.reduce((sum, qty) => sum + qty, 0);
  const allocated = input.takeProfits.reduce((sum, target) => sum + target.quantity, 0);
  const runner = Number((planned - allocated).toFixed(Math.max(input.szDecimals, 8)));
  lines.push(`Planned quantity ${planned}. This is not a confirmed fill or remaining size.`);
  if (runner > 0) lines.push(`Residual runner quantity ${runner}. ${input.runnerRule ?? RUNNER_EXIT_RULE}`);
  lines.push("Fee, slippage, and funding figures are estimates.");
  lines.push("Estimated liquidation distance uses configured maintenance margin. It is not venue liquidation proof, especially for unified or portfolio-margin accounts.");
  lines.push("Do not widen the stop, add size, or replace a missed entry with a market order.");
  return lines.join("\n");
}

export function emergencyInstruction(action: string, extra: string): string {
  return `${MANUAL_ONLY_BANNER}\n${action}. ${SIZE_UNKNOWN} ${extra} Issuing this instruction does not prove a fill and does not release reserved exposure.`;
}
