"use client";

import type { HyperliquidAccount, HyperliquidLatentEntryOrder, HyperliquidSnapshotStatus } from "@/data/hyperliquid";

const price = (value: number | null) => value === null || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 }).format(value);
const quantity = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "unavailable" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(value);
const moneyPrecise = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "unavailable" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const fmtTime = (value: string | undefined) => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";

function sideLabel(side: HyperliquidLatentEntryOrder["side"]) {
  return side === "BUY" ? "Buy" : side === "SELL" ? "Sell" : "unavailable";
}

export function PerpsLatentEntryRisk({
  orders,
  accounts,
  snapshotStatus,
  refreshedAt,
}: {
  orders: HyperliquidLatentEntryOrder[] | undefined;
  accounts: HyperliquidAccount[];
  snapshotStatus: HyperliquidSnapshotStatus | null;
  refreshedAt: string;
}) {
  const accountLabel = (accountId: string) => {
    const account = accounts.find((item) => item.id === accountId);
    return account?.name ?? account?.address ?? accountId;
  };
  const coverageKnown = orders !== undefined;

  return (
    <section className="perp-latent-entry-risk" aria-labelledby="perp-latent-entry-heading">
      <div className="section-heading">
        <div>
          <span className="eyebrow">LATENT ENTRY RISK</span>
          <h2 id="perp-latent-entry-heading">Resting native entries without open positions</h2>
        </div>
        {coverageKnown && <span>{orders.length} resting</span>}
      </div>
      <p className="section-intro">
        These Hyper Core limit or trigger orders can open a new position if they fill. CE does not model stop coverage for a position that does not exist yet.
        {snapshotStatus === "STALE" && <> Facts below reflect the last successful refresh ({fmtTime(refreshedAt)}).</>}
      </p>
      {!coverageKnown ? (
        <div className="empty-state compact">
          <span className="eyebrow">COVERAGE UNAVAILABLE</span>
          <h3>This snapshot predates latent-entry tracking</h3>
          <p>Refresh the account to confirm whether resting native entry orders are present. A failed required read cannot appear as confirmed empty coverage.</p>
        </div>
      ) : orders.length === 0 ? (
        <div className="empty-state compact">
          <span className="eyebrow">NO LATENT NATIVE ENTRIES</span>
          <h3>Hyperliquid returned no eligible resting entry orders on flat native markets</h3>
          <p>Reduce-only, position TP/SL, spot, HIP-3, and orders on markets with open native positions are excluded.</p>
        </div>
      ) : (
        <div className="matrix-wrap">
          <table className="matrix compact-matrix">
            <thead>
              <tr>
                <th>Account</th>
                <th>Market</th>
                <th>Side</th>
                <th>Order type</th>
                <th>Limit</th>
                <th>Trigger</th>
                <th>Remaining size</th>
                <th>Limit notional</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={`${order.accountId}:${order.orderId}`}>
                  <td>{accountLabel(order.accountId)}</td>
                  <td>{order.marketId}</td>
                  <td>{sideLabel(order.side)}</td>
                  <td>{order.orderType ?? "unavailable"}</td>
                  <td>{!order.isTrigger || order.orderType?.toLowerCase().endsWith("limit") ? price(order.limitPrice) : "—"}</td>
                  <td>{order.isTrigger ? price(order.triggerPrice) : "—"}</td>
                  <td>{quantity(order.remainingSize)}</td>
                  <td>{order.isTrigger ? "unavailable" : moneyPrecise(order.limitNotionalUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
