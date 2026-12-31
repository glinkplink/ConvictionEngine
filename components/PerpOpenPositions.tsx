"use client";

import type { ReactNode } from "react";
import type { HyperliquidPosition } from "@/data/hyperliquid";
import {
  buildStopProtectionPathDisplay,
  buildTpPathDisplay,
  classifyPerpPositionRisk,
  classifyPerpStopProtectionState,
  classifyPerpTheme,
  classifyPerpTpPathState,
  formatStopAllocation,
  type PerpPositionRisk,
  type PerpSortDirection,
  type PerpSortKey,
  type PerpStopPathDisplayStep,
  type PerpTpPathDisplayStep,
} from "@/engine/perp-risk";
import { formatPerpPrice, fundingProjection, netStopPath, netTpCumulativeFees } from "@/lib/perp-display";
import { stopPanelStyle, tpPanelStyle } from "@/components/perp-plan-state-styles";

const moneyPrecise = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const pct = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
const quantity = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 5 }).format(value);
const fmtSharePct = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return Number.isInteger(Number(value.toFixed(1))) ? `${value.toFixed(0)}%` : `${value.toFixed(1)}%`;
};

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

function MetricCell({ label, value, sub, tone, title }: { label: string; value: string; sub?: string; tone?: string; title?: string }) {
  return <div className="perp-metric-cell" title={title}>
    <StripLabel>{label}</StripLabel>
    <strong className={`perp-num ${tone ?? ""}`.trim()}>{value}</strong>
    {sub && <small className={`perp-num ${tone ?? ""}`.trim()}>{sub}</small>}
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

function PlanPanelHeader({ title, stateLabel, badgeClass }: { title: string; stateLabel: string; badgeClass: string }) {
  return <div className="perp-plan-panel-header">
    <span>{title}</span>
    <span className={`perp-plan-state-badge ${badgeClass}`}>{stateLabel}</span>
  </div>;
}

function SparkleIcon() {
  return <svg className="perp-analysis-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <path d="M8 1.5l.9 2.7 2.7.9-2.7.9L8 8.7l-.9-2.7-2.7-.9 2.7-.9L8 1.5zM12.5 9l.55 1.65L14.7 11.2l-1.65.55L12.5 13.4l-.55-1.65-1.65-.55 1.65-.55.55-1.65zM3.5 9l.55 1.65L5.65 11.2 4 11.75 3.5 13.4l-.55-1.65L1.3 11.2l1.65-.55.55-1.65z" fill="currentColor" />
  </svg>;
}

function AtStopsBandMetric({ risk, stopCount, netAtStops, fees }: { risk: PerpPositionRisk; stopCount: number; netAtStops: number | null; fees: number }) {
  const riskPct = risk.riskPctOfAccount;
  const atStopsLabel = stopCount === 1 ? "At stop" : "At stops";

  if (risk.protection === "UNPROTECTED" || risk.protection === "UNKNOWN") {
    return <MetricCell label={atStopsLabel} value="unavailable" title={risk.simulationLimitation ?? risk.campaign.limitation ?? undefined} />;
  }
  if (netAtStops === null) {
    const netDefinedPnl = risk.expectedStopPnl === null ? null : risk.expectedStopPnl - fees;
    return <MetricCell
      label="Defined P/L"
      value={netDefinedPnl === null ? "unavailable" : signedMoney(netDefinedPnl)}
      title={`${risk.simulationLimitation ?? ""} Net of estimated exit fees.`}
      tone={signedTone(netDefinedPnl)}
    />;
  }
  if (netAtStops > 0) {
    return <MetricCell label="Profit locked" value={signedMoney(netAtStops)} title={`${RISK_TITLES.maxPlanned} Net of estimated exit fees.`} tone="text-green" />;
  }
  return <MetricCell
    label={atStopsLabel}
    value={signedMoney(netAtStops)}
    sub={riskPct !== null ? `${riskPct.toFixed(2)}% AV (gross)` : undefined}
    title={`${RISK_TITLES.maxPlanned} The dollar estimate deducts exit fees. The gross percentage determines the position risk tier.`}
    tone={signedTone(netAtStops)}
  />;
}

type SkeletalNode = {
  label: string;
  campaignPnl: number | null;
  isFloor?: boolean;
  price: number;
  sharePct: number | null;
  shareLabel?: string;
};

function SkeletalRail({
  variant,
  nodes,
  tailLabel,
  emptyMessage,
}: {
  variant: "adverse" | "favorable";
  nodes: SkeletalNode[];
  tailLabel?: string;
  emptyMessage?: string;
}) {
  const gridCols = tailLabel ? `repeat(${nodes.length}, 1fr) auto` : nodes.length > 0 ? `repeat(${nodes.length}, 1fr)` : "1fr";

  if (nodes.length === 0) {
    return <div className="perp-plan-empty" aria-label={emptyMessage}>
      <span className="perp-plan-empty-icon" aria-hidden="true" />
      <span>{emptyMessage ?? "No orders"}</span>
    </div>;
  }

  return <div className="perp-skeletal-rail">
    <div className="perp-skeletal-rail-labels" style={{ gridTemplateColumns: gridCols }}>
      {nodes.map((node, index) => (
        <div key={`${node.label}-${node.price}-${index}`} className="perp-skeletal-rail-node">
          <span>{node.label}</span>
          {(index < nodes.length - 1 || tailLabel) && <i aria-hidden />}
        </div>
      ))}
      {tailLabel && <span className="perp-skeletal-rail-tail">→ {tailLabel}</span>}
    </div>
    <div className={`perp-skeletal-rail-pnl is-${variant}`} style={{ gridTemplateColumns: gridCols }}>
      {nodes.map((node, index) => (
        <div key={`${node.label}-${node.price}-${index}`}>
          {node.campaignPnl === null ? "—" : signedMoney(node.campaignPnl)}
          {node.isFloor && <em>FLOOR</em>}
        </div>
      ))}
    </div>
    <div className="perp-skeletal-rail-meta" style={{ gridTemplateColumns: gridCols }}>
      {nodes.map((node, index) => (
        <div key={`${node.label}-${node.price}-${index}`}>{formatPerpPrice(node.price)} · {node.shareLabel ?? fmtSharePct(node.sharePct)}</div>
      ))}
    </div>
  </div>;
}

function stopNodesFromSteps(steps: PerpStopPathDisplayStep[], cumulativeFees: number[]): SkeletalNode[] {
  return steps.map((step, index) => ({
    label: step.label,
    campaignPnl: step.campaignPnl === null ? null : step.campaignPnl - cumulativeFees[index],
    isFloor: step.isFloor,
    price: step.price,
    sharePct: step.stoppedPct,
    shareLabel: step.positionPct === undefined || step.addsPct === undefined ? undefined : `${fmtSharePct(step.positionPct)} pos${step.addsPct > 1e-8 ? ` (+${fmtSharePct(step.addsPct)} adds)` : ""}`,
  }));
}

function tpNodesFromSteps(steps: PerpTpPathDisplayStep[], cumulativeFees: number[]): SkeletalNode[] {
  return steps.map((step, index) => ({
    label: `${step.label} · ${step.executionType}`,
    campaignPnl: step.campaignPnl === null ? null : step.campaignPnl - cumulativeFees[index],
    price: step.price,
    sharePct: step.soldPct,
  }));
}

function PerpOpenPositionStrip({ position, risk, accountValue, onSelect, onAnalyze }: { position: HyperliquidPosition; risk: PerpPositionRisk; accountValue: number | null; onSelect: (position: HyperliquidPosition) => void; onAnalyze: (position: HyperliquidPosition) => void }) {
  const theme = classifyPerpTheme(position.displaySymbol, position.dex);
  const positionRisk = risk.riskPctOfAccount === null ? null : classifyPerpPositionRisk(risk.riskPctOfAccount);
  const rowRiskClass = risk.protection === "UNPROTECTED" || risk.protection === "UNKNOWN"
    ? "perp-risk-critical"
    : positionRisk
      ? `perp-risk-${positionRisk.level.toLowerCase()}`
      : "";
  const stopDisplay = buildStopProtectionPathDisplay(position, risk);
  const tpDisplay = buildTpPathDisplay(position);
  const netStops = netStopPath(position, risk);
  const tpFees = netTpCumulativeFees(tpDisplay.summary.steps);
  const funding = fundingProjection(position);
  const stopState = classifyPerpStopProtectionState(risk, risk.stopLegs.length);
  const tpState = classifyPerpTpPathState(position, tpDisplay.summary);
  const tpStyle = tpPanelStyle(tpState);
  const stopStyle = stopPanelStyle(stopState);
  const move = priceMovement(position.entryPrice, position.markPrice);
  const pnlTone = signedTone(position.unrealizedPnl);
  const roe = position.returnOnEquity === null ? null : position.returnOnEquity * 100;
  const liqDistance = position.distanceToLiquidationPct == null || !Number.isFinite(position.distanceToLiquidationPct) ? "—" : `${position.distanceToLiquidationPct.toFixed(2)}% away`;
  const floor = netStops.floor;
  const showGiveback = risk.protection !== "UNPROTECTED" && risk.protection !== "UNKNOWN" && risk.givebackFromMark !== null;
  const pending = risk.pendingIncrementalRiskPnl;
  const showPending = pending !== null && Math.abs(pending) > 1e-9;
  const unavailableTitle = risk.campaign.limitation ?? risk.simulationLimitation ?? undefined;
  const tpNodes = tpNodesFromSteps(tpDisplay.steps, tpFees);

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
    <div className={`perp-strip-hero ${rowRiskClass}`.trim()}>
      <div className="perp-strip-hero-left">
        <div className="perp-strip-badge-row">
          <span className="perp-theme-badge">{theme === "UNCLASSIFIED" ? "Unclassified" : theme}</span>
          <span className={`perp-side-badge ${position.side === "LONG" ? "is-long" : "is-short"}`}>{position.side === "LONG" ? "Long" : "Short"}</span>
        </div>
        <div className="perp-strip-hero-market-row">
          <div className="perp-strip-hero-market">
            <strong className="perp-num">{position.displaySymbol}</strong>
            <small className="perp-num">{quantity(position.size)}</small>
          </div>
          <div className="perp-strip-hero-value">
            <StripLabel>Position value</StripLabel>
            <strong className="perp-num">{position.positionValue == null ? "—" : moneyPrecise(position.positionValue)}</strong>
          </div>
        </div>
      </div>

      <section className="perp-strip-hero-risk" aria-label="Position risk">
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
            <RiskDetailMetric
              label="Pending adds"
              value={showPending ? signedMoney(pending!) : "—"}
              tone={showPending ? signedTone(pending) : undefined}
              title={RISK_TITLES.maxPlanned}
            />
          </div>
        )}
      </section>

      <div className="perp-strip-hero-end">
        <div className="perp-hero-metric is-right">
          <StripLabel>Unrealized P&L</StripLabel>
          <strong className={`perp-num ${pnlTone ?? ""}`.trim()}>{position.unrealizedPnl == null ? "—" : signedMoney(position.unrealizedPnl)}</strong>
          {roe != null && <small className={`perp-num ${pnlTone ?? ""}`.trim()}>{pct(roe)} ROE</small>}
        </div>
        <div className="perp-hero-metric is-right">
          <StripLabel>Margin</StripLabel>
          <strong className="perp-num">{moneyPrecise(position.marginUsed)}</strong>
          <small>{leverageLabel(position)}</small>
        </div>
        <button
          className="perp-analysis-button"
          type="button"
          onClick={(event) => { event.stopPropagation(); onAnalyze(position); }}
        >
          <SparkleIcon />
          LLM Analysis
        </button>
      </div>
    </div>

    <div className="perp-strip-band">
      <AtStopsBandMetric risk={risk} stopCount={stopDisplay.steps.length} netAtStops={netStops.atStops} fees={netStops.cumulativeFees.at(-1) ?? 0} />
      <MetricCell
        label="Realized"
        value={risk.campaign.realizedPnl === null ? "—" : signedMoney(risk.campaign.realizedPnl)}
        tone={signedTone(risk.campaign.realizedPnl)}
      />
      {showGiveback ? (
        <MetricCell
          label="Giveback"
          value={signedMoney(risk.givebackFromMark!)}
          sub={risk.givebackPctOfAccount !== null ? `${risk.givebackPctOfAccount.toFixed(2)}% AV` : undefined}
          title={RISK_TITLES.giveback}
          tone={signedTone(risk.givebackFromMark)}
        />
      ) : (
        <MetricCell label="Giveback" value="—" title={risk.simulationLimitation ?? undefined} />
      )}
      <MetricCell
        label="Campaign floor"
        value={floor === null ? "unavailable" : signedMoney(floor)}
        sub={floor !== null && accountValue !== null && accountValue > 0 ? `${(floor / accountValue * 100).toFixed(2)}% AV` : undefined}
        title={`${RISK_TITLES.floor} Net of estimated exit fees; prior fill fees and future funding are excluded.`}
        tone={floor === null ? undefined : floor >= 0 ? "text-green" : "text-red"}
      />
    </div>

    <div className="perp-strip-facts">
      <FactCell label="Entry → mark">
        <strong className="perp-num">{formatPerpPrice(position.entryPrice)} → {formatPerpPrice(position.markPrice)}</strong>
        {move && <small className={`perp-num ${signedTone(move.abs) ?? ""}`.trim()}>{move.abs > 0 ? "+" : move.abs < 0 ? "-" : ""}{formatPerpPrice(Math.abs(move.abs))}{move.percent === null ? "" : ` · ${pct(move.percent)}`}</small>}
      </FactCell>
      <FactCell label="Liquidation">
        <strong className="perp-num">{position.liquidationPrice == null || !Number.isFinite(position.liquidationPrice) ? "—" : `${formatPerpPrice(position.liquidationPrice)} liq.`}</strong>
        <small className="perp-num">{liqDistance}</small>
      </FactCell>
      <FactCell label="Funding since open">
        <strong className={`perp-num ${signedTone(position.fundingSinceOpen) ?? ""}`.trim()}>{position.fundingSinceOpen === null ? "—" : signedMoney(position.fundingSinceOpen)}</strong>
        <small className={`perp-num perp-funding-${funding.tone}`} title="Hourly rate and estimated 24-hour funding at current notional; rates and notional can change.">{funding.hourlyPct === null ? "Funding rate unavailable" : `${funding.hourlyPct.toFixed(4)}%/hr · ${funding.dailyPnl === null ? "—" : signedMoney(funding.dailyPnl)}/day`}</small>
      </FactCell>
    </div>

    <div className="perp-strip-paths">
      <section
        className={`perp-plan-panel ${tpStyle.panelClass}`.trim()}
        aria-label="TP Plan"
        title={`Net of estimated exit fees (maker 0.015%, taker 0.045%). ${tpDisplay.summary.coverageDataQualityWarning ?? ""}`}
      >
        <PlanPanelHeader title="TP Plan" stateLabel={tpState} badgeClass={tpStyle.badgeClass} />
        <div className="perp-plan-panel-body">
          <SkeletalRail
            variant="favorable"
            nodes={tpNodes}
            tailLabel={tpDisplay.runnerPct === null ? undefined : `${fmtSharePct(tpDisplay.runnerPct)} runner`}
            emptyMessage={tpState === "UNAVAILABLE" ? "Take-profit classification unavailable" : "No take-profit orders"}
          />
        </div>
        {tpDisplay.summary.coverageDataQualityWarning ? <small className="perp-path-warning">{tpDisplay.summary.coverageDataQualityWarning}</small> : null}
      </section>

      <section
        className={`perp-plan-panel ${stopStyle.panelClass}`.trim()}
        aria-label="Stop Plan"
        title={`${formatStopAllocation(risk, position.size)} · Net of estimated exit fees (taker 0.045%).`}
      >
        <PlanPanelHeader title="Stop Plan" stateLabel={stopState} badgeClass={stopStyle.badgeClass} />
        <div className="perp-plan-panel-body">
          <SkeletalRail variant="adverse" nodes={stopNodesFromSteps(stopDisplay.steps, netStops.cumulativeFees)} />
        </div>
      </section>
    </div>
  </article>;
}

export function PerpOpenPositions({
  positions,
  risks,
  accountValues,
  sortKey,
  sortDirection,
  onSort,
  onSelect,
  onAnalyze,
}: {
  positions: HyperliquidPosition[];
  risks: Map<string, PerpPositionRisk>;
  accountValues: Map<string, number>;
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
      {positions.map((position) => <PerpOpenPositionStrip key={position.id} position={position} risk={risks.get(position.id)!} accountValue={accountValues.get(position.accountId) ?? null} onSelect={onSelect} onAnalyze={onAnalyze} />)}
    </div>
  </div>;
}
