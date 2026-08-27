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
  type PerpStopProtectionState,
  type PerpTpPathDisplayStep,
  type PerpTpPathState,
} from "@/engine/perp-risk";

const moneyPrecise = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const priceWhole = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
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

const STOP_STATE_PILL: Record<PerpStopProtectionState, string> = {
  UNPROTECTED: "pill-red",
  PARTIAL: "pill-orange",
  PROTECTED: "pill-cyan",
  "PROFIT LOCKED": "pill-green",
};

const STOP_STATE_BOX: Record<PerpStopProtectionState, string> = {
  UNPROTECTED: "is-stop-unprotected",
  PARTIAL: "is-stop-partial",
  PROTECTED: "is-stop-protected",
  "PROFIT LOCKED": "is-stop-profit-locked",
};

const TP_STATE_PILL: Record<PerpTpPathState, string> = {
  "NO PLAN": "pill-red",
  THIN: "pill-amber",
  "OVER-HARVESTED": "pill-orange",
  BALANCED: "pill-cyan",
  "RUNNER-FRIENDLY": "pill-green",
};

const TP_STATE_BOX: Record<PerpTpPathState, string> = {
  "NO PLAN": "is-tp-no-plan",
  THIN: "is-tp-thin",
  "OVER-HARVESTED": "is-tp-over-harvested",
  BALANCED: "is-tp-balanced",
  "RUNNER-FRIENDLY": "is-tp-runner-friendly",
};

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

function PathBoxHeader({ title, stateLabel, pillClass }: { title: string; stateLabel: string; pillClass: string }) {
  return <div className="perp-path-box-header">
    <span>{title}</span>
    <span className={`pill ${pillClass} perp-path-state-pill`}>{stateLabel}</span>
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

type SkeletalNode = {
  label: string;
  campaignPnl: number | null;
  isFloor?: boolean;
  price: number;
  sharePct: number | null;
};

function SkeletalRail({
  title,
  variant,
  nodes,
  tailLabel,
}: {
  title: string;
  variant: "adverse" | "favorable";
  nodes: SkeletalNode[];
  tailLabel?: string;
}) {
  const gridCols = tailLabel ? `repeat(${nodes.length}, 1fr) auto` : nodes.length > 0 ? `repeat(${nodes.length}, 1fr)` : "1fr";

  return <div className="perp-skeletal-rail">
    <div className="perp-skeletal-rail-head">
      <span className="perp-skeletal-rail-tag">{title}</span>
      <div className="perp-skeletal-rail-body">
        {nodes.length === 0 ? (
          <span className="perp-skeletal-rail-empty">—</span>
        ) : (
          <>
            <div className="perp-skeletal-rail-labels" style={{ gridTemplateColumns: gridCols }}>
              {nodes.map((node, index) => (
                <div key={node.label} className="perp-skeletal-rail-node">
                  <span>{node.label}</span>
                  {(index < nodes.length - 1 || tailLabel) && <i aria-hidden />}
                </div>
              ))}
              {tailLabel && <span className="perp-skeletal-rail-tail">→ {tailLabel}</span>}
            </div>
            <div className={`perp-skeletal-rail-pnl is-${variant}`} style={{ gridTemplateColumns: gridCols }}>
              {nodes.map((node) => (
                <div key={node.label}>
                  {node.campaignPnl === null ? "—" : signedMoney(node.campaignPnl)}
                  {node.isFloor && <em>FLOOR</em>}
                </div>
              ))}
            </div>
            <div className="perp-skeletal-rail-meta" style={{ gridTemplateColumns: gridCols }}>
              {nodes.map((node) => (
                <div key={node.label}>{priceWhole(node.price)} · {fmtSharePct(node.sharePct)}</div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  </div>;
}

function stopNodesFromSteps(steps: PerpStopPathDisplayStep[]): SkeletalNode[] {
  return steps.map((step) => ({
    label: step.label,
    campaignPnl: step.campaignPnl,
    isFloor: step.isFloor,
    price: step.price,
    sharePct: step.stoppedPct,
  }));
}

function tpNodesFromSteps(steps: PerpTpPathDisplayStep[]): SkeletalNode[] {
  return steps.map((step) => ({
    label: step.label,
    campaignPnl: step.campaignPnl,
    price: step.price,
    sharePct: step.soldPct,
  }));
}

function PerpOpenPositionStrip({ position, risk, onSelect, onAnalyze }: { position: HyperliquidPosition; risk: PerpPositionRisk; onSelect: (position: HyperliquidPosition) => void; onAnalyze: (position: HyperliquidPosition) => void }) {
  const theme = classifyPerpTheme(position.displaySymbol);
  const positionRisk = risk.riskPctOfAccount === null ? null : classifyPerpPositionRisk(risk.riskPctOfAccount);
  const rowRiskClass = positionRisk
    ? `perp-risk-${positionRisk.level.toLowerCase()}`
    : (risk.protection === "UNPROTECTED" || risk.protection === "UNKNOWN") ? "perp-risk-critical" : "";
  const stopDisplay = buildStopProtectionPathDisplay(position, risk);
  const tpDisplay = buildTpPathDisplay(position);
  const stopState = classifyPerpStopProtectionState(risk, risk.stopLegs.length);
  const tpState = classifyPerpTpPathState(position, tpDisplay.summary);
  const move = priceMovement(position.entryPrice, position.markPrice);
  const pnlTone = signedTone(position.unrealizedPnl);
  const roe = position.returnOnEquity === null ? null : position.returnOnEquity * 100;
  const liqDistance = position.distanceToLiquidationPct == null || !Number.isFinite(position.distanceToLiquidationPct) ? "—" : `${position.distanceToLiquidationPct.toFixed(2)}% away`;
  const floor = risk.netPnlAtStops;
  const showGiveback = risk.protection !== "UNPROTECTED" && risk.protection !== "UNKNOWN" && risk.givebackFromMark !== null;
  const pending = risk.pendingIncrementalRiskPnl;
  const showPending = pending !== null && Math.abs(pending) > 1e-9;
  const unavailableTitle = risk.campaign.limitation ?? risk.simulationLimitation ?? undefined;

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
      <div className="perp-strip-hero-top">
        <div className="perp-strip-badge-row">
          <span className="perp-theme-badge">{theme === "UNCLASSIFIED" ? "Unclassified" : theme}</span>
          <span className={`perp-side-badge ${position.side === "LONG" ? "is-long" : "is-short"}`}>{position.side === "LONG" ? "Long" : "Short"}</span>
        </div>
        <button
          className="perp-analysis-button"
          type="button"
          onClick={(event) => { event.stopPropagation(); onAnalyze(position); }}
        >
          LLM Analysis
        </button>
      </div>

      <div className="perp-strip-hero-main">
        <div className="perp-strip-hero-market-cluster">
          <div className="perp-strip-hero-market">
            <StripLabel>Market</StripLabel>
            <strong className="perp-num">{position.displaySymbol}</strong>
            <small>{quantity(position.size)}</small>
          </div>
          <div className="perp-strip-hero-value">
            <StripLabel>Position value</StripLabel>
            <strong className="perp-num">{position.positionValue == null ? "—" : moneyPrecise(position.positionValue)}</strong>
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
        </div>
      </div>
    </div>

    <div className="perp-strip-band">
      <AtStopsBandMetric risk={risk} stopCount={stopDisplay.steps.length} />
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

    <div className="perp-strip-paths">
      <section
        className={`perp-path-box perp-path-box-tp ${TP_STATE_BOX[tpState]}`.trim()}
        aria-label="TP path"
        title={tpDisplay.summary.coverageDataQualityWarning ?? undefined}
      >
        <PathBoxHeader title="TP path" stateLabel={tpState} pillClass={TP_STATE_PILL[tpState]} />
        <SkeletalRail
          title="TPs"
          variant="favorable"
          nodes={tpNodesFromSteps(tpDisplay.steps)}
          tailLabel={tpDisplay.runnerPct === null ? undefined : `${fmtSharePct(tpDisplay.runnerPct)} runner`}
        />
        {tpDisplay.summary.coverageDataQualityWarning ? <small className="perp-path-warning">{tpDisplay.summary.coverageDataQualityWarning}</small> : null}
      </section>

      <section
        className={`perp-path-box perp-path-box-stop ${STOP_STATE_BOX[stopState]}`.trim()}
        aria-label="Stop protection"
        title={formatStopAllocation(risk, position.size)}
      >
        <PathBoxHeader title="Stop protection" stateLabel={stopState} pillClass={STOP_STATE_PILL[stopState]} />
        <SkeletalRail title="Stops" variant="adverse" nodes={stopNodesFromSteps(stopDisplay.steps)} />
        {risk.orderClassificationDataQualityWarning ? <small className="perp-path-warning">{risk.orderClassificationDataQualityWarning}</small> : null}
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
