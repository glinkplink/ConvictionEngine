import type { HyperliquidOrder, HyperliquidOrderKind, HyperliquidPosition } from "@/data/hyperliquid";

export type HyperliquidOrderPositionContext = Pick<
  HyperliquidPosition,
  "side" | "marketId" | "entryPrice" | "markPrice"
>;

export const AMBIGUOUS_EXIT_ORDER_WARNING =
  "One or more reduce-only position TP/SL or trigger orders lack explicit TP/SL semantics and were excluded from stop and take-profit coverage.";

function validNumber(value: number | null | undefined): value is number {
  return value !== null && value !== undefined && Number.isFinite(value);
}

function expectedExitSide(position: HyperliquidOrderPositionContext): HyperliquidOrder["side"] {
  return position.side === "LONG" ? "SELL" : "BUY";
}

function expectedEntrySide(position: HyperliquidOrderPositionContext): HyperliquidOrder["side"] {
  return position.side === "LONG" ? "BUY" : "SELL";
}

function orderPrice(order: HyperliquidOrder): number | null {
  if (validNumber(order.triggerPrice) && order.triggerPrice > 0) return order.triggerPrice;
  if (validNumber(order.limitPrice) && order.limitPrice > 0) return order.limitPrice;
  return null;
}

export function formatOrderChipPrice(order: HyperliquidOrder): number | null {
  return orderPrice(order);
}

function explicitOrderType(order: HyperliquidOrder): string {
  return `${order.orderType ?? ""} ${order.triggerCondition ?? ""}`.toLowerCase();
}

function onProfitSide(position: HyperliquidOrderPositionContext, price: number): boolean {
  if (!validNumber(position.entryPrice)) return false;
  return position.side === "LONG" ? price > position.entryPrice : price < position.entryPrice;
}

function hasExplicitTpOrSlSemantics(order: HyperliquidOrder): boolean {
  if (order.kind === "TAKE_PROFIT" || order.kind === "STOP_LOSS") return true;
  const explicitType = explicitOrderType(order);
  return explicitType.includes("take profit")
    || explicitType.includes("stop loss")
    || explicitType.includes("stop market")
    || explicitType.includes("stop limit");
}

export function isAmbiguousPositionExitOrder(
  order: HyperliquidOrder,
  position: HyperliquidOrderPositionContext,
): boolean {
  if (order.marketId !== position.marketId) return false;
  if (!order.reduceOnly || order.side !== expectedExitSide(position)) return false;
  if (hasExplicitTpOrSlSemantics(order)) return false;
  return order.isTrigger || order.isPositionTpsl || order.kind === "POSITION_TPSL" || order.kind === "TRIGGER";
}

export function ambiguousPositionExitOrders(position: HyperliquidPosition): HyperliquidOrder[] {
  return position.orders.filter((order) => isAmbiguousPositionExitOrder(order, position));
}

/**
 * Classifies open orders in the context of a live position. Hyperliquid's raw
 * payload often labels reduce-only take profits as REDUCE_ONLY or POSITION_TPSL
 * without an explicit take-profit order type string.
 */
export function classifyOrderForPosition(
  order: HyperliquidOrder,
  position: HyperliquidOrderPositionContext,
): HyperliquidOrderKind {
  if (order.kind === "TAKE_PROFIT" || order.kind === "STOP_LOSS") return order.kind;
  if (order.marketId !== position.marketId) return order.kind;

  const explicitType = explicitOrderType(order);
  if (explicitType.includes("take profit")) return "TAKE_PROFIT";
  if (explicitType.includes("stop loss") || explicitType.includes("stop market") || explicitType.includes("stop limit")) return "STOP_LOSS";

  if (!order.reduceOnly) {
    if (order.side === expectedEntrySide(position) && (order.kind === "LIMIT" || !order.isTrigger)) {
      return order.kind;
    }
    return order.kind;
  }

  if (order.side !== expectedExitSide(position)) return order.kind;

  const price = orderPrice(order);
  if (!validNumber(price) || price <= 0) return order.kind;

  if (isAmbiguousPositionExitOrder(order, position)) return order.kind;

  if (onProfitSide(position, price)) return "TAKE_PROFIT";

  return order.kind;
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
      && order.reduceOnly
      && order.side === expectedExitSide(position)
      && order.marketId === position.marketId,
    );
}

export function sortTakeProfitOrders(position: HyperliquidPosition, orders: HyperliquidOrder[]): HyperliquidOrder[] {
  const priceOf = (order: HyperliquidOrder) => orderPrice(order) ?? 0;
  return [...orders].sort((left, right) =>
    position.side === "LONG" ? priceOf(left) - priceOf(right) : priceOf(right) - priceOf(left),
  );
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
    return total + (validNumber(qty) && qty > 0 ? qty : 0);
  }, 0);
  const coveragePct = (totalQuantity / position.size) * 100;
  const tolerance = Math.max(1e-9, position.size * 1e-8);
  return {
    totalQuantity,
    coveragePct,
    exceedsPosition: totalQuantity > position.size + tolerance,
  };
}
