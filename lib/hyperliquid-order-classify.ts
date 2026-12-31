import type { HyperliquidOrder, HyperliquidOrderKind, HyperliquidPosition } from "@/data/hyperliquid";

export type HyperliquidOrderPositionContext = Pick<
  HyperliquidPosition,
  "side" | "marketId" | "entryPrice" | "markPrice"
>;

function validNumber(value: number | null | undefined): value is number {
  return value !== null && value !== undefined && Number.isFinite(value);
}

function expectedExitSide(position: HyperliquidOrderPositionContext): HyperliquidOrder["side"] {
  return position.side === "LONG" ? "SELL" : "BUY";
}

function orderPrice(order: HyperliquidOrder): number | null {
  const price = order.isTrigger ? order.triggerPrice : order.limitPrice;
  return validNumber(price) && price > 0 ? price : null;
}

export function formatOrderChipPrice(order: HyperliquidOrder): number | null {
  return orderPrice(order);
}

export function isWholePositionOrder(order: HyperliquidOrder): boolean {
  return order.isPositionTpsl || order.size === 0;
}

export function takeProfitExecutionType(order: HyperliquidOrder): "MAKER" | "TAKER" {
  return order.isTrigger && (order.orderType ?? "").includes("Market") ? "TAKER" : "MAKER";
}

/** Classify only eligible closing orders using the live mark and execution price. */
export function classifyOrderForPosition(
  order: HyperliquidOrder,
  position: HyperliquidOrderPositionContext,
): HyperliquidOrderKind {
  const fallback: HyperliquidOrderKind = order.isTrigger ? "TRIGGER" : order.reduceOnly ? "REDUCE_ONLY" : "LIMIT";
  if (order.marketId !== position.marketId || order.side !== expectedExitSide(position)
    || (!order.reduceOnly && !order.isPositionTpsl)) return fallback;
  const price = orderPrice(order);
  const type = (order.orderType ?? "").toLowerCase();
  if (order.isTrigger && type.includes("take profit")) return "TAKE_PROFIT";
  if (order.isTrigger && type.includes("stop")) return "STOP_LOSS";
  if (!validNumber(price) || !validNumber(position.markPrice)) return fallback;
  const profitSide = position.side === "LONG" ? price > position.markPrice : price < position.markPrice;
  const protectiveSide = position.side === "LONG" ? price < position.markPrice : price > position.markPrice;
  if (!order.isTrigger && order.reduceOnly && type === "limit" && profitSide) return "TAKE_PROFIT";
  if (order.isTrigger && protectiveSide) return "STOP_LOSS";
  return fallback;
}

export function classifyOrdersForPosition(
  orders: HyperliquidOrder[],
  position: HyperliquidOrderPositionContext,
): HyperliquidOrder[] {
  return orders.map((order) => ({ ...order, kind: classifyOrderForPosition(order, position) }));
}

export function takeProfitOrders(position: HyperliquidPosition): HyperliquidOrder[] {
  return position.orders
    .map((order) => ({ ...order, kind: classifyOrderForPosition(order, position) }))
    .filter((order) =>
      order.kind === "TAKE_PROFIT"
      && (order.reduceOnly || order.isPositionTpsl)
      && order.side === expectedExitSide(position)
      && order.marketId === position.marketId,
    );
}

export function sortTakeProfitOrders(position: HyperliquidPosition, orders: HyperliquidOrder[]): HyperliquidOrder[] {
  const priceOf = (order: HyperliquidOrder) => orderPrice(order) ?? 0;
  return [...orders].sort((left, right) => {
    if (validNumber(position.markPrice)) return Math.abs(priceOf(left) - position.markPrice) - Math.abs(priceOf(right) - position.markPrice);
    return position.side === "LONG" ? priceOf(left) - priceOf(right) : priceOf(right) - priceOf(left);
  });
}

export function takeProfitSharePct(order: HyperliquidOrder, positionSize: number): number | null {
  if (!(positionSize > 0)) return null;
  const qty = order.size;
  if (!validNumber(qty) || qty <= 0) return null;
  return (qty / positionSize) * 100;
}

export function takeProfitCoverage(position: HyperliquidPosition, orders: HyperliquidOrder[]): {
  totalQuantity: number;
  coveragePct: number | null;
  exceedsPosition: boolean;
} {
  if (!(position.size > 0)) return { totalQuantity: 0, coveragePct: null, exceedsPosition: false };
  const totalQuantity = orders.reduce((total, order) => {
    const qty = order.size;
    return total + (isWholePositionOrder(order) ? Math.max(0, position.size - total) : validNumber(qty) && qty > 0 ? qty : 0);
  }, 0);
  const coveragePct = (totalQuantity / position.size) * 100;
  const tolerance = Math.max(1e-9, position.size * 1e-8);
  return {
    totalQuantity,
    coveragePct,
    exceedsPosition: totalQuantity > position.size + tolerance,
  };
}
