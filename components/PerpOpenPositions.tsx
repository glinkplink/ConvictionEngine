"use client";

import type { ReactNode } from "react";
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
import { classifyOrderForPosition, formatOrderChipPrice, sortTakeProfitOrders, takeProfitCoverage, takeProfitOrders, takeProfitSharePct } from "@/lib/hyperliquid-order-classify";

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

function stopOrdersForDisplay(position: HyperliquidPosition) {
  return position.orders.filter((order) =>
    classifyOrderForPosition(order, position) === "STOP_LOSS"
    && order.reduceOnly
    && order.side === (position.side === "LONG" ? "SELL" : "BUY")
    && order.marketId === position.marketId,
  );
}

function remainingShareLabel(order: HyperliquidOrder, positionSize: number, tone: "stop" | "tp") {
  const share = tone === "stop" && order.isPositionTpsl ? 100 : takeProfitSharePct(order, positionSize);
  if (share === null) return "—";
  const formatted = Number.isInteger(Number(share.toFixed(1))) ? share.toFixed(0) : share.toFixed(1);
  return `${formatted}%`;
}

function orderChipLabel(order: HyperliquidOrder, positionSize: number, tone: "stop" | "tp") {
  const price = moneyPrecise(formatOrderChipPrice(order));
  return `${remainingShareLabel(order, positionSize, tone)} @ ${price}`;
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

function StripLabel({ children }: { children: string }) {
  return <span className="perp-strip-label">{children}</span>;
}

function HeroMetric({ label, value, sub, align = "left", tone }: { label: string; value: string; sub?: string; align?: "left" | "center" | "right"; tone?: string }) {
  return <div className={`perp-hero-metric is-${align}`.trim()}>
    <StripLabel>{label}</StripLabel>
    <strong className={`perp-num ${tone ?? ""}`.trim()}>{value}</strong>
    {sub && <small className={`perp-num ${tone ?? ""}`.trim()}>{sub}</small>}
  </div>;
}

function BandMetric({ label, value, sub, tone, title }: { label: string; value: string; sub?: string; tone?: string; title?: string }) {
  return <div className="perp-band-metric" title={title}>
    <StripLabel>{label}</StripLabel>
    <strong className={`perp-num ${tone ?? ""}`.trim()}>{value}</strong>
    {sub && <small className="perp-num">{sub}</small>}
  </div>;
}

function FactCell({ label, children }: { label: string; children: ReactNode }) {
  return <div className="perp-strip-fact-cell">
    <StripLabel>{label}</StripLabel>
    {children}
  </div>;
}

function RiskDetailMetric({ label, value, tone, title }: { label: string; value: string; tone?: string; title?: string }) {
  return <div className="perp-risk-detail-metric" title={title}>
    <span>{label}</span>
    <strong className={`perp-num ${tone ?? ""}`.trim()}>{value}</strong>
  </div>;
}

function AtStopsBandMetric({ risk, stopCount }: { risk: PerpPositionRisk; stopCount: number }) {
  const maxPlanned = risk.maxPlannedRiskPnl;
  const riskPct = risk.riskPctOfAccount;
  const atStopsLabel = stopCount === 1 ? "At stop" : "At stops";

  if (risk.protection === "UNPROTECTED" || risk.protection === "UNKNOWN") {
    return <BandMetric label={atStopsLabel} value="unavailable" title={risk.simulationLimitation ?? risk.campaign.limitation ?? undefined} />;
  }
  if (maxPlanned === null) {
    return <BandMetric
      label="Defined P/L"
      value={risk.expectedStopPnl === null ? "unavailable" : signedMoney(risk.expectedStopPnl)}
      title={risk.simulationLimitation ?? undefined}
      tone={signedTone(risk.expectedStopPnl)}
    />;
  }
  if (maxPlanned > 0) {
    return <BandMetric label="Profit locked" value={signedMoney(maxPlanned)} title={RISK_TITLES.maxPlanned} tone="text-green" />;
  }
  return <BandMetric
    label={atStopsLabel}
    value={signedMoney(maxPlanned)}
    sub={riskPct !== null ? `${riskPct.toFixed(2)}% AV` : undefined}
    title={RISK_TITLES.maxPlanned}
    tone={signedTone(maxPlanned)}
  />;
}

function ProtectRow({ label, orders, empty, tone, positionSize, warning }: { label: string; orders: HyperliquidOrder[]; empty: string; tone: "stop" | "tp"; positionSize: number; warning?: string | null }) {
  return <div className="perp-protect-row">
    <span>{label}</span>
    {orders.length === 0
      ? <small className="perp-order-empty">{empty}</small>
      : <div className="perp-order-chips">{orders.map((order) => <span key={order.id} className={`perp-order-chip perp-order-chip-${tone}`}>{orderChipLabel(order, positionSize, tone)}</span>)}</div>}
    {warning ? <small className="perp-order-warning">{warning}</small> : null}
  </div>;
}

function PositionRiskFooter({ risk, rowRiskClass }: { risk: PerpPositionRisk; rowRiskClass: string }) {
  const unavailableTitle = risk.campaign.limitation ?? risk.simulationLimitation ?? undefined;
  const positionRisk = risk.riskPctOfAccount === null ? null : classifyPerpPositionRisk(risk.riskPctOfAccount);
  const pending = risk.pendingIncrementalRiskPnl;
  const showPending = pending !== null && Math.abs(pending) > 1e-9;

  return <section className={`perp-strip-footer-risk ${rowRiskClass}`.trim()} aria-label="Position risk">
    <StripLabel>Position risk</StripLabel>
    <div className="perp-risk-pill-wrap">
      {risk.protection === "UNPROTECTED" || risk.protection === "UNKNOWN"
        ? <span className="pill pill-red perp-risk-pill-prominent">CRITICAL</span>
        : positionRisk
          ? <span className={`pill pill-${positionRisk.colorToken} perp-risk-pill-prominent`} title={positionRisk.description}>{positionRisk.label}</span>
          : <span className="pill pill-slate perp-risk-pill-prominent">UNAVAILABLE</span>}
    </div>
    {risk.protection === "UNPROTECTED" ? (
      <strong className="perp-risk-unprotected" title={risk.simulationLimitation ?? undefined}>UNPROTECTED</strong>
    ) : risk.protection === "UNKNOWN" ? (
      <strong className="perp-risk-unprotected" title={unavailableTitle}>STOP OUTCOME UNAVAILABLE</strong>
    ) : (
      <div className="perp-risk-detail-grid">
        {risk.currentCampaignPnlAtMark !== null && (
          <RiskDetailMetric label="At mark" value={signedMoney(risk.currentCampaignPnlAtMark)} tone={signedTone(risk.currentCampaignPnlAtMark)} />
        )}
        {showPending && (
          <RiskDetailMetric label="Pending adds" value={signedMoney(pending!)} tone={signedTone(pending)} title={RISK_TITLES.maxPlanned} />
        )}
      </div>
    )}
  </section>;
}

function PerpOpenPositionStrip({ position, risk, onSelect, onAnalyze }: { position: HyperliquidPosition; risk: PerpPositionRisk; onSelect: (position: HyperliquidPosition) => void; onAnalyze: (position: HyperliquidPosition) => void }) {
  const theme = classifyPerpTheme(position.displaySymbol);
  const positionRisk = risk.riskPctOfAccount === null ? null : classifyPerpPositionRisk(risk.riskPctOfAccount);
  const protectionRisk = classifyPerpProtectionRisk(risk);
  const rowRiskClass = protectionRisk === "NORMAL"
    ? positionRisk ? `perp-risk-${positionRisk.level.toLowerCase()}` : ""
    : `perp-risk-${protectionRisk.toLowerCase()}`;
  const stops = stopOrdersForDisplay(position);
  const takeProfits = sortTakeProfitOrders(position, takeProfitOrders(position));
  const tpCoverage = takeProfitCoverage(position, takeProfits);
  const move = priceMovement(position.entryPrice, position.markPrice);
  const pnlTone = signedTone(position.unrealizedPnl);
  const roe = position.returnOnEquity === null ? null : position.returnOnEquity * 100;
  const liqDistance = position.distanceToLiquidationPct == null || !Number.isFinite(position.distanceToLiquidationPct) ? "—" : `${position.distanceToLiquidationPct.toFixed(2)}% away`;
  const floor = risk.netPnlAtStops;
  const showGiveback = risk.protection !== "UNPROTECTED" && risk.protection !== "UNKNOWN" && risk.givebackFromMark !== null;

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
    <div className="perp-strip-hero">
      <div className="perp-strip-hero-market">
        <StripLabel>Market</StripLabel>
        <div className="perp-strip-market-head">
          <strong className="perp-num">{position.displaySymbol}</strong>
          <span className="perp-theme-badge">{theme === "UNCLASSIFIED" ? "Unclassified" : theme}</span>
          <span className={`perp-side-badge ${position.side === "LONG" ? "is-long" : "is-short"}`}>{position.side === "LONG" ? "Long" : "Short"}</span>
        </div>
        <small>{position.marketId} · {quantity(position.size)} size</small>
      </div>

      <div className="perp-strip-hero-center">
        <HeroMetric
          label="Position value"
          value={position.positionValue == null ? "—" : moneyPrecise(position.positionValue)}
          align="center"
        />
      </div>

      <div className="perp-strip-hero-end">
        <HeroMetric
          label="Unrealized P&L"
          value={position.unrealizedPnl == null ? "—" : signedMoney(position.unrealizedPnl)}
          sub={roe == null ? undefined : `${pct(roe)} ROE`}
          align="right"
          tone={pnlTone}
        />
        <HeroMetric
          label="Margin"
          value={moneyPrecise(position.marginUsed)}
          sub={leverageLabel(position)}
          align="right"
        />
      </div>
    </div>

    <div className="perp-strip-band">
      <AtStopsBandMetric risk={risk} stopCount={stops.length} />
      <BandMetric
        label="Realized"
        value={risk.campaign.realizedPnl === null ? "—" : signedMoney(risk.campaign.realizedPnl)}
        tone={signedTone(risk.campaign.realizedPnl)}
      />
      {showGiveback ? (
        <BandMetric
          label="Giveback"
          value={signedMoney(risk.givebackFromMark!)}
          sub={risk.givebackPctOfAccount !== null ? `${risk.givebackPctOfAccount.toFixed(2)}% AV` : undefined}
          title={RISK_TITLES.giveback}
          tone={signedTone(risk.givebackFromMark)}
        />
      ) : (
        <BandMetric label="Giveback" value="—" title={risk.simulationLimitation ?? undefined} />
      )}
      <BandMetric
        label="Campaign floor"
        value={floor === null ? "unavailable" : signedMoney(floor)}
        sub={floor !== null && risk.campaignFloorPctOfAccount !== null ? `${risk.campaignFloorPctOfAccount.toFixed(2)}% AV` : undefined}
        title={RISK_TITLES.floor}
        tone={floor === null ? undefined : floor >= 0 ? "text-green" : "text-red"}
      />
    </div>

    <div className="perp-strip-facts">
      <FactCell label="Entry → mark">
        <strong className="perp-num">{moneyPrecise(position.entryPrice)} → {moneyPrecise(position.markPrice)}</strong>
        {move && <small className={`perp-num ${signedTone(move.abs) ?? ""}`.trim()}>{signedMoney(move.abs)}{move.percent === null ? "" : ` · ${pct(move.percent)}`}</small>}
      </FactCell>
      <FactCell label="Liquidation">
        <strong className="perp-num">{position.liquidationPrice == null || !Number.isFinite(position.liquidationPrice) ? "—" : `${moneyPrecise(position.liquidationPrice)} liq.`}</strong>
        <small className="perp-num">{liqDistance}</small>
      </FactCell>
      <FactCell label="Funding since open">
        <strong className={`perp-num ${signedTone(position.fundingSinceOpen) ?? ""}`.trim()}>{position.fundingSinceOpen === null ? "—" : signedMoney(position.fundingSinceOpen)}</strong>
      </FactCell>
    </div>

    <div className="perp-strip-footer">
      <PositionRiskFooter risk={risk} rowRiskClass={rowRiskClass} />
      <section className="perp-strip-footer-protect" aria-label="Protection and payoff path" title={formatStopAllocation(risk, position.size)}>
        <StripLabel>{"Protection & payoff path"}</StripLabel>
        <ProtectRow
          label="Stops"
          orders={stops}
          empty="No stop orders entered"
          tone="stop"
          positionSize={position.size}
          warning={risk.orderClassificationDataQualityWarning}
        />
        <ProtectRow
          label="TPs"
          orders={takeProfits}
          empty="No take-profit orders entered"
          tone="tp"
          positionSize={position.size}
          warning={tpCoverage.exceedsPosition ? "TP order quantities exceed the current open position; coverage may be stale or overlapping." : null}
        />
        <button className="perp-analysis-button" type="button" onClick={(event) => { event.stopPropagation(); onAnalyze(position); }}>LLM Analysis</button>
      </section>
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
  onAnalyze,
}: {
  positions: HyperliquidPosition[];
  risks: Map<string, PerpPositionRisk>;
  sortKey: PerpSortKey;
  sortDirection: PerpSortDirection;
  onSort: (key: PerpSortKey) => void;
  onSelect: (position: HyperliquidPosition) => void;
  onAnalyze: (position: HyperliquidPosition) => void;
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
      {positions.map((position) => <PerpOpenPositionStrip key={position.id} position={position} risk={risks.get(position.id)!} onSelect={onSelect} onAnalyze={onAnalyze} />)}
    </div>
  </div>;
}
