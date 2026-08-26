"use client";

import type { HyperliquidOrder, HyperliquidPosition } from "@/data/hyperliquid";
import {
  classifyPerpPositionRisk,
  classifyPerpProtectionRisk,
  classifyPerpTheme,
  formatStopAllocation,
  type PerpPositionRisk,
  type PerpSortDirection,
  type PerpSortKey,
} from "@/engine/perp-risk";

const moneyPrecise = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const pct = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
const quantity = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 5 }).format(value);

function signedMoney(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "-" : ""}${moneyPrecise(Math.abs(value))}`;
}

function signedTone(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value === 0) return undefined;
  return value > 0 ? "text-green" : "text-red";
}

const RISK_TITLES = {
  current: "Modeled P&L if the currently open position's live stops execute, measured from its entry. Excludes realized campaign P&L and unfilled adds.",
  maxPlanned: "Current open stop-path P&L plus the incremental P&L from live pending adds at their limit prices. Excludes realized campaign P&L.",
  giveback: "Account equity that would be surrendered from the current mark if modeled current and pending-order stop logic executes.",
  floor: "Realized campaign P&L plus remaining modeled P&L if open-position and pending-order stops execute. Not live book downside.",
} as const;

const SORT_OPTIONS: Array<{ key: PerpSortKey; label: string }> = [
  { key: "value", label: "Position value" },
  { key: "pnl", label: "P&L" },
  { key: "roe", label: "ROE" },
  { key: "theme", label: "Theme" },
  { key: "risk", label: "Risk" },
];

function tpslOrders(position: HyperliquidPosition, kind: "STOP_LOSS" | "TAKE_PROFIT") {
  return position.orders.filter((order) => order.kind === kind);
}

function remainingShareLabel(order: HyperliquidOrder, positionSize: number) {
  if (order.isPositionTpsl) return "100%";
  if (!(positionSize > 0)) return "—";
  const qty = order.size;
  if (qty == null || !Number.isFinite(qty)) return "—";
  const share = (qty / positionSize) * 100;
  const formatted = Number.isInteger(Number(share.toFixed(1))) ? share.toFixed(0) : share.toFixed(1);
  return `${formatted}%`;
}

function orderChipLabel(order: HyperliquidOrder, positionSize: number) {
  const price = moneyPrecise(order.triggerPrice ?? order.limitPrice);
  return `${remainingShareLabel(order, positionSize)} @ ${price}`;
}

function leverageLabel(position: HyperliquidPosition) {
  const leverage = position.leverage === null || !Number.isFinite(position.leverage) ? null : `${position.leverage}x`;
  const mode = position.marginMode ? position.marginMode.replace(/^./, (character) => character.toUpperCase()) : null;
  if (!leverage && !mode) return "—";
  return [leverage, mode].filter(Boolean).join(" ");
}

function priceMovement(entry: number | null, mark: number | null) {
  if (entry == null || mark == null || !Number.isFinite(entry) || !Number.isFinite(mark)) return null;
  const abs = mark - entry;
  const percent = entry === 0 ? null : (abs / entry) * 100;
  return { abs, percent };
}

function MetricPair({ label, value, title, tone, primary = false }: { label: string; value: string; title?: string; tone?: string; primary?: boolean }) {
  return <div className={`perp-kv${primary ? " is-primary" : ""}`} title={title}>
    <span>{label}</span>
    <strong className={`perp-num ${tone ?? ""}`.trim()}>{value}</strong>
  </div>;
}

function OrderChipRow({ label, orders, empty, tone, positionSize }: { label: string; orders: HyperliquidOrder[]; empty: string; tone: "stop" | "tp"; positionSize: number }) {
  return <div className="perp-order-line">
    <span>{label}</span>
    {orders.length === 0
      ? <small className="perp-order-empty">{empty}</small>
      : <div className="perp-order-chips">{orders.map((order) => <span key={order.id} className={`perp-order-chip perp-order-chip-${tone}`}>{orderChipLabel(order, positionSize)}</span>)}</div>}
  </div>;
}

function PerpPositionRiskBlock({ risk, stopCount }: { risk: PerpPositionRisk; stopCount: number }) {
  const unavailableTitle = risk.campaign.limitation ?? risk.simulationLimitation ?? undefined;
  const positionRisk = risk.riskPctOfAccount === null ? null : classifyPerpPositionRisk(risk.riskPctOfAccount);
  const maxPlanned = risk.maxPlannedRiskPnl;
  const riskPct = risk.riskPctOfAccount;
  const givebackPct = risk.givebackPctOfAccount;
  const pending = risk.pendingIncrementalRiskPnl;
  const showPending = pending !== null && Math.abs(pending) > 1e-9;
  const atStopsLabel = stopCount === 1 ? "At stop" : "At stops";
  return <section className="perp-strip-risk" aria-label="Position risk">
    <div className="perp-strip-risk-head">
      <span className="perp-strip-label">Position risk</span>
      {risk.protection === "UNPROTECTED" || risk.protection === "UNKNOWN"
        ? <span className="pill pill-red">CRITICAL</span>
        : positionRisk
          ? <span className={`pill pill-${positionRisk.colorToken}`} title={positionRisk.description}>{positionRisk.label}</span>
          : <span className="pill pill-slate">UNAVAILABLE</span>}
    </div>
    {risk.protection === "UNPROTECTED" ? (
      <strong className="perp-risk-unprotected" title={risk.simulationLimitation ?? undefined}>UNPROTECTED</strong>
    ) : risk.protection === "UNKNOWN" ? (
      <strong className="perp-risk-unprotected" title={unavailableTitle}>STOP OUTCOME UNAVAILABLE</strong>
    ) : maxPlanned === null ? (
      <>
        <MetricPair label="Defined P/L" value={risk.expectedStopPnl === null ? "unavailable" : signedMoney(risk.expectedStopPnl)} title={risk.simulationLimitation ?? undefined} primary />
        {risk.coveragePct !== null && <MetricPair label="Coverage" value={`${risk.coveragePct.toFixed(0)}%${risk.protection === "PARTIAL" ? " · PARTIAL" : ""}`} title={risk.simulationLimitation ?? undefined} />}
      </>
    ) : maxPlanned > 0 ? (
      <MetricPair label="Profit locked" value={signedMoney(maxPlanned)} title={RISK_TITLES.maxPlanned} tone="text-green" primary />
    ) : (
      <MetricPair
        label={atStopsLabel}
        value={`${signedMoney(maxPlanned)}${riskPct !== null ? ` · ${riskPct.toFixed(2)}% AV` : ""}`}
        title={RISK_TITLES.maxPlanned}
        tone={signedTone(maxPlanned)}
        primary
      />
    )}
    {risk.protection !== "UNPROTECTED" && risk.protection !== "UNKNOWN" && risk.givebackFromMark !== null && (
      <MetricPair
        label="Giveback"
        value={`${signedMoney(risk.givebackFromMark)}${givebackPct !== null ? ` · ${givebackPct.toFixed(2)}% AV` : ""}`}
        title={RISK_TITLES.giveback}
        tone={signedTone(risk.givebackFromMark)}
      />
    )}
    {risk.protection !== "UNPROTECTED" && risk.protection !== "UNKNOWN" && showPending && (
      <MetricPair label="Pending adds" value={signedMoney(pending!)} title={RISK_TITLES.maxPlanned} tone={signedTone(pending)} />
    )}
  </section>;
}

function PerpCampaignBlock({ risk }: { risk: PerpPositionRisk }) {
  const floor = risk.netPnlAtStops;
  return <section className="perp-strip-campaign" aria-label="Campaign">
    <span className="perp-strip-label">Campaign</span>
    {floor === null ? (
      <MetricPair label="Floor" value="unavailable" title={risk.campaign.limitation ?? undefined} primary />
    ) : (
      <MetricPair
        label="Floor"
        value={`${signedMoney(floor)}${risk.campaignFloorPctOfAccount !== null ? ` · ${risk.campaignFloorPctOfAccount.toFixed(2)}% AV` : ""}`}
        title={RISK_TITLES.floor}
        tone={floor >= 0 ? "text-green" : "text-red"}
        primary
      />
    )}
    {risk.campaign.realizedPnl !== null && <MetricPair label="Realized" value={signedMoney(risk.campaign.realizedPnl)} />}
    {risk.currentCampaignPnlAtMark !== null && <MetricPair label="At mark" value={signedMoney(risk.currentCampaignPnlAtMark)} tone={signedTone(risk.currentCampaignPnlAtMark)} />}
  </section>;
}

function PerpOpenPositionStrip({ position, risk, onSelect }: { position: HyperliquidPosition; risk: PerpPositionRisk; onSelect: (position: HyperliquidPosition) => void }) {
  const theme = classifyPerpTheme(position.displaySymbol);
  const positionRisk = risk.riskPctOfAccount === null ? null : classifyPerpPositionRisk(risk.riskPctOfAccount);
  const protectionRisk = classifyPerpProtectionRisk(risk);
  const rowRiskClass = protectionRisk === "NORMAL"
    ? positionRisk ? `perp-risk-${positionRisk.level.toLowerCase()}` : ""
    : `perp-risk-${protectionRisk.toLowerCase()}`;
  const stops = tpslOrders(position, "STOP_LOSS");
  const takeProfits = tpslOrders(position, "TAKE_PROFIT");
  const move = priceMovement(position.entryPrice, position.markPrice);
  const pnlTone = signedTone(position.unrealizedPnl);
  const roe = position.returnOnEquity === null ? null : position.returnOnEquity * 100;
  const liq = position.liquidationPrice == null || !Number.isFinite(position.liquidationPrice) ? "—" : `${moneyPrecise(position.liquidationPrice)} liq.`;
  const liqDistance = position.distanceToLiquidationPct == null || !Number.isFinite(position.distanceToLiquidationPct) ? "—" : `${position.distanceToLiquidationPct.toFixed(2)}% away`;
  const funding = position.fundingSinceOpen === null ? "—" : signedMoney(position.fundingSinceOpen);
  return <article
    className={`perp-position-strip ${rowRiskClass}`.trim()}
    tabIndex={0}
    role="button"
    aria-label={`${position.displaySymbol} ${position.side} position`}
    onClick={() => onSelect(position)}
    onKeyDown={(event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onSelect(position);
      }
    }}
  >
    <div className="perp-strip-facts">
      <div className="perp-strip-market">
        <span className="perp-strip-label">Market</span>
        <div className="perp-strip-market-head">
          <strong className="perp-num">{position.displaySymbol}</strong>
          <span className="perp-theme-badge">{theme === "UNCLASSIFIED" ? "Unclassified" : theme}</span>
        </div>
        <small>{position.marketId}</small>
      </div>
      <div className="perp-strip-position">
        <span className="perp-strip-label">Position</span>
        <span className={`perp-side-badge ${position.side === "LONG" ? "is-long" : "is-short"}`}>{position.side === "LONG" ? "Long" : "Short"}</span>
        <strong className="perp-num">{quantity(position.size)}</strong>
        <small className="perp-num">{position.positionValue == null ? "—" : `${moneyPrecise(position.positionValue)} value`}</small>
      </div>
      <div className="perp-strip-entry">
        <span className="perp-strip-label">Entry → mark</span>
        <strong className="perp-num">{moneyPrecise(position.entryPrice)} → {moneyPrecise(position.markPrice)}</strong>
        {move && <small className={`perp-num ${signedTone(move.abs) ?? ""}`.trim()}>{signedMoney(move.abs)}{move.percent === null ? "" : ` · ${pct(move.percent)}`}</small>}
      </div>
      <div className="perp-strip-pnl">
        <span className="perp-strip-label">{"P&L / ROE"}</span>
        <strong className={`perp-num ${pnlTone ?? ""}`.trim()}>{position.unrealizedPnl == null ? "—" : signedMoney(position.unrealizedPnl)}</strong>
        <small className={`perp-num ${pnlTone ?? ""}`.trim()}>{roe == null ? "—" : `${pct(roe)} ROE`}</small>
      </div>
      <div className="perp-strip-lev">
        <span className="perp-strip-label">{"Leverage & liquidation"}</span>
        <div className="perp-strip-lev-grid">
          <strong className="perp-num">{leverageLabel(position)}</strong>
          <strong className="perp-num">{liq}</strong>
          <span className="perp-num">Margin {moneyPrecise(position.marginUsed)}</span>
          <span className="perp-num">{liqDistance}</span>
          <span>Funding since open</span>
          <span className={`perp-num ${signedTone(position.fundingSinceOpen) ?? ""}`.trim()}>{funding}</span>
        </div>
      </div>
    </div>
    <div className="perp-strip-manage">
      <section className="perp-strip-protect" aria-label="Protection and payoff path" title={formatStopAllocation(risk, position.size)}>
        <span className="perp-strip-label">{"Protection & payoff path"}</span>
        <OrderChipRow label="Stops" orders={stops} empty="No stop orders entered" tone="stop" positionSize={position.size} />
        <OrderChipRow label="TPs" orders={takeProfits} empty="No take-profit orders entered" tone="tp" positionSize={position.size} />
      </section>
      <PerpPositionRiskBlock risk={risk} stopCount={stops.length} />
      <PerpCampaignBlock risk={risk} />
    </div>
  </article>;
}

export function PerpOpenPositions({
  positions,
  risks,
  sortKey,
  sortDirection,
  onSort,
  onSelect,
}: {
  positions: HyperliquidPosition[];
  risks: Map<string, PerpPositionRisk>;
  sortKey: PerpSortKey;
  sortDirection: PerpSortDirection;
  onSort: (key: PerpSortKey) => void;
  onSelect: (position: HyperliquidPosition) => void;
}) {
  return <div className="perp-open-positions">
    <div className="perp-position-sort" role="group" aria-label="Sort open positions">
      <span>Sort</span>
      {SORT_OPTIONS.map((option) => {
        const active = option.key === sortKey;
        return <button
          key={option.key}
          type="button"
          className={`table-sort${active ? " is-active" : ""}`}
          aria-pressed={active}
          onClick={(event) => { event.stopPropagation(); onSort(option.key); }}
        >{option.label}<span aria-hidden="true">{active ? sortDirection === "asc" ? "↑" : "↓" : "↕"}</span></button>;
      })}
    </div>
    <div className="perp-position-list">
      {positions.map((position) => <PerpOpenPositionStrip key={position.id} position={position} risk={risks.get(position.id)!} onSelect={onSelect} />)}
    </div>
  </div>;
}
