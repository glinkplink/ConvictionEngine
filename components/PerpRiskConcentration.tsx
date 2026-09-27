"use client";

import { useId, useState, type ReactNode } from "react";
import {
  formatUnifiedAccountRatioPct,
  type PerpCollateralStress,
} from "@/engine/perp-collateral-stress";
import {
  CE_PERP_RISK_POLICY,
  classifyPerpTheme,
  formatPerpRiskActionHeadline,
  isRecognizedPerpTheme,
  resolvePerpPosturePositionPct,
  resolvePerpPostureThemePct,
  type PerpPortfolioRisk,
  type PerpProtection,
  type PerpRiskState,
} from "@/engine/perp-risk";

const THEME_CRITICAL_LIMIT = CE_PERP_RISK_POLICY.theme.highMaxPctOfAccount;

const TOOLTIPS = {
  entryBasisDownside: "Loss from entry basis if all currently modeled stops and adverse-path pending entries execute. Excludes realized campaign P&L.",
  equityGiveback: "Current account equity surrendered from today's marks if all modeled adverse-path stops execute. This is mark-to-stop giveback, not entry-to-stop risk.",
  collateralStress: "Hyperliquid Unified Account Ratio: cross maintenance margin divided by collateral available for cross margin. Higher values mean less liquidation headroom.",
  maintenanceCoverage: "Available cross-margin collateral divided by cross maintenance requirement. This is the reciprocal of UAR when maintenance margin is non-zero.",
  availableAfterMaintenance: "Hyperliquid collateral remaining after current cross maintenance requirements. This does not include CE's modeled stop-path risk.",
  stopProtection: "Coverage describes whether all modeled live exposure has deterministic protective stops. FULL does not mean downside or giveback is small.",
  campaignFloor: "Realized campaign P&L plus remaining modeled P&L at stops. Historical campaign accounting; not current live risk.",
  riskToStops: "Gross entry-basis downside attributed to this theme.",
  giveback: "Current mark-to-stop equity giveback attributed to this theme.",
  notional: "Gross position notional as a percentage of current account value.",
  entryRiskStatus: "Theme classification based on entry-basis risk-to-stops using the current CE risk policy. Giveback is tracked separately.",
} as const;

function moneyPrecise(value: number | null | undefined) {
  return value === null || value === undefined || !Number.isFinite(value) ? "unavailable" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}

function signedMoney(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "-" : ""}${moneyPrecise(Math.abs(value))}`;
}

function avPct(value: number | null | undefined, digits = 1) {
  return value === null || value === undefined || !Number.isFinite(value) ? "—" : `${value.toFixed(digits)}% AV`;
}

function riskTone(state: PerpRiskState) {
  return state === "NORMAL" ? "green" : state === "ELEVATED" ? "amber" : "red";
}

function protectionTone(protection: PerpProtection) {
  return protection === "FULL" ? "green" : protection === "PARTIAL" ? "amber" : "red";
}

function barFill(pct: number | null | undefined) {
  if (pct === null || pct === undefined || !Number.isFinite(pct) || pct <= 0) return 0;
  return Math.min(100, pct);
}

function themeDotTone(state: PerpRiskState | "UNCLASSIFIED") {
  if (state === "UNCLASSIFIED") return "slate";
  return state === "NORMAL" ? "cyan" : state === "ELEVATED" ? "amber" : "red";
}

function PerpConcBar({ fillPct, tone }: { fillPct: number; tone: string }) {
  return <div className="perp-conc-bar" aria-hidden="true"><i className={`perp-conc-bar-fill tone-${tone}`} style={{ width: `${barFill(fillPct)}%` }} /></div>;
}

function DriverCell({ driver, others }: { driver: string | null; others: string[] }) {
  if (!driver) return <>—</>;
  if (!others.length) return <>{driver}</>;
  return <span title={others.join(", ")}>{driver} +{others.length}</span>;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+^${}()|[\]\\]/g, "\\$&");
}

function sentenceCaseHeadline(headline: string, symbol?: string, theme?: string) {
  const protectedTerms = [symbol, theme?.toUpperCase()].filter((term): term is string => Boolean(term));
  let result = headline.toLocaleLowerCase().replace(/^./, (character) => character.toLocaleUpperCase());
  for (const term of protectedTerms) {
    result = result.replace(new RegExp(`\\b${escapeRegExp(term.toLocaleLowerCase())}\\b`, "g"), term);
  }
  return result;
}

function PerpConcLabel({ children, tooltip }: { children: string; tooltip?: string }) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  if (!tooltip) return <span className="perp-conc-tooltip-label">{children}</span>;
  return <span className={`perp-conc-tooltip ${open ? "is-open" : ""}`}>
    <span className="perp-conc-tooltip-label">{children}</span>
    <button
      type="button"
      className="perp-conc-tooltip-trigger"
      aria-label={`About ${children}`}
      aria-describedby={tooltipId}
      aria-expanded={open}
      onClick={() => setOpen((value) => !value)}
    >
      ⓘ
    </button>
    <span id={tooltipId} className="perp-conc-tooltip-popover" role="tooltip">{tooltip}</span>
  </span>;
}

function StripMetric({
  label,
  tooltip,
  primary,
  primarySuffix,
  secondaryLabel,
  secondary,
  tertiary,
  tertiaryClassName,
  state,
  barPct,
  barTone,
  unavailable,
  emphasis,
  className,
  banner,
}: {
  label: string;
  tooltip: string;
  primary: string;
  primarySuffix?: string;
  secondaryLabel?: string;
  secondary?: ReactNode;
  tertiary?: ReactNode;
  tertiaryClassName?: string;
  state?: PerpRiskState | null;
  barPct?: number | null;
  barTone?: string;
  unavailable?: boolean;
  emphasis?: boolean;
  className?: string;
  banner?: string | null;
}) {
  return <div className={`perp-conc-strip-metric ${emphasis ? "is-emphasis" : ""} ${className ?? ""}`.trim()}>
    <div className="perp-conc-metric-heading">
      <PerpConcLabel tooltip={tooltip}>{label}</PerpConcLabel>
      {state && <span className={`pill pill-${riskTone(state)}`}>{state}</span>}
    </div>
    <strong>{primary}{primarySuffix && <small>{primarySuffix}</small>}</strong>
    {secondary && <b>{secondaryLabel && <span>{secondaryLabel}</span>}{secondary}</b>}
    {tertiary && <small className={tertiaryClassName}>{tertiary}</small>}
    {barPct !== undefined && barTone && <PerpConcBar fillPct={barPct ?? 0} tone={barTone} />}
    {unavailable && <small className="perp-conc-live-metric-unavailable">Incomplete model</small>}
    {banner && <p className="perp-conc-collateral-banner">{banner}</p>}
  </div>;
}

export function PerpRiskConcentration({ risk, collateralStress }: { risk: PerpPortfolioRisk; collateralStress: PerpCollateralStress }) {
  const modelExact = risk.exact;
  const givebackExact = risk.givebackExact;
  const downside = modelExact ? risk.riskDollars : null;
  const downsidePct = modelExact ? risk.riskPctOfAccount : null;
  const giveback = givebackExact ? risk.givebackDollars : null;
  const givebackPct = givebackExact ? risk.givebackPctOfAccount : null;
  const campaignFloor = risk.modeledStopBookPnl;
  const protectedProfit = risk.lockedProfitDollars;
  const headline = sentenceCaseHeadline(
    formatPerpRiskActionHeadline(risk.posture),
    risk.posture.symbol,
    risk.posture.theme,
  );
  const bookTag = risk.accountRiskState === "CRITICAL" ? "BOOK ABOVE CRITICAL" : "BOOK BELOW CRITICAL";
  const themeFromSymbol = risk.posture.symbol
    ? risk.themes.find((theme) => theme.symbols.includes(risk.posture.symbol!))?.theme ?? classifyPerpTheme(risk.posture.symbol)
    : "UNCLASSIFIED";
  const actionTheme = risk.posture.theme ?? (isRecognizedPerpTheme(themeFromSymbol) ? themeFromSymbol : undefined);
  const positionPct = resolvePerpPosturePositionPct(risk.posture, risk.worstPositionRiskSymbol, risk.worstPositionRiskPctOfAccount);
  const themePct = resolvePerpPostureThemePct(actionTheme, risk.themes);
  const protectionEdge = protectedProfit !== null && downside !== null ? protectedProfit - downside : null;
  const collateralSupported = collateralStress.supported;
  const collateralState = collateralStress.collateralStressState;
  const collateralEmphasis = collateralState === "HIGH" || collateralState === "CRITICAL";
  const themeRows = [
    ...risk.themes.map((theme) => ({
      key: theme.theme,
      name: theme.theme,
      state: theme.state,
      status: theme.state,
      statusTone: riskTone(theme.state),
      dot: themeDotTone(theme.state),
      riskPct: theme.riskPctOfAccount,
      givebackPct: theme.givebackPctOfAccount,
      notionalPct: theme.notionalPctOfAccount,
      driver: theme.topRiskDriver,
      others: theme.otherSymbols,
    })),
    ...(risk.unclassifiedSymbols.length ? [{
      key: "UNCLASSIFIED",
      name: "Unclassified",
      state: "UNCLASSIFIED" as const,
      status: "NEEDS CLASSIFICATION",
      statusTone: "slate",
      dot: themeDotTone("UNCLASSIFIED"),
      riskPct: risk.unclassifiedRiskPctOfAccount,
      givebackPct: null as number | null,
      notionalPct: null as number | null,
      driver: risk.unclassifiedTopRiskDriver,
      others: risk.unclassifiedOtherSymbols,
    }] : []),
  ].sort((left, right) => (right.riskPct ?? -1) - (left.riskPct ?? -1));

  return <section className="perp-risk-concentration">
    <header className="perp-conc-header">
      <div>
        <span className="eyebrow">PERPETUALS</span>
        <h2>Risk &amp; Concentration</h2>
        <p>Modeled from active stops and adverse-path resting entries</p>
      </div>
      <span className={`pill ${modelExact && givebackExact ? "pill-cyan" : "pill-amber"}`}>
        <i className={`status-dot ${modelExact && givebackExact ? "tone-green" : "tone-amber"}`} />
        {modelExact && givebackExact ? "LIVE MODEL" : "INCOMPLETE MODEL"}
      </span>
    </header>

    <div className="perp-conc-metric-strip">
      <StripMetric
        label="ENTRY-BASIS DOWNSIDE"
        tooltip={TOOLTIPS.entryBasisDownside}
        primary={downsidePct === null ? "unavailable" : downsidePct.toFixed(2)}
        primarySuffix={downsidePct === null ? undefined : "% AV"}
        secondaryLabel="Modeled downside"
        secondary={downside !== null ? moneyPrecise(downside) : null}
        state={modelExact ? risk.accountRiskState : null}
        barPct={downsidePct}
        barTone="red"
        unavailable={!modelExact}
      />
      <StripMetric
        label="EQUITY GIVEBACK"
        tooltip={TOOLTIPS.equityGiveback}
        primary={givebackPct === null ? "unavailable" : givebackPct.toFixed(2)}
        primarySuffix={givebackPct === null ? undefined : "% AV"}
        secondaryLabel="From current equity"
        secondary={giveback !== null ? moneyPrecise(giveback) : null}
        barPct={givebackPct}
        barTone="amber"
        unavailable={!givebackExact}
      />
      <StripMetric
        label="COLLATERAL STRESS"
        tooltip={TOOLTIPS.collateralStress}
        primary={collateralSupported ? formatUnifiedAccountRatioPct(collateralStress.unifiedAccountRatio) : "unavailable"}
        secondaryLabel="Maintenance coverage"
        secondary={collateralSupported
          ? <PerpConcLabel tooltip={TOOLTIPS.maintenanceCoverage}>{collateralStress.maintenanceCoverageLabel}</PerpConcLabel>
          : collateralStress.unsupportedReason}
        tertiary={collateralSupported && collateralStress.availableAfterMaintenance !== null
          ? <PerpConcLabel tooltip={TOOLTIPS.availableAfterMaintenance}>{`${moneyPrecise(collateralStress.availableAfterMaintenance)} available after maintenance`}</PerpConcLabel>
          : null}
        tertiaryClassName="perp-conc-aam-inline"
        state={collateralSupported ? collateralState : null}
        barPct={collateralStress.unifiedAccountRatio === null ? null : collateralStress.unifiedAccountRatio * 100}
        barTone={collateralState ? riskTone(collateralState) : "slate"}
        emphasis={collateralEmphasis}
        className="perp-conc-collateral-metric"
        banner={collateralEmphasis && collateralState ? `COLLATERAL STRESS — ${collateralState}` : null}
      />
      <StripMetric
        label="AVAILABLE AFTER MAINTENANCE"
        tooltip={TOOLTIPS.availableAfterMaintenance}
        primary={collateralStress.availableAfterMaintenance === null ? "unavailable" : moneyPrecise(collateralStress.availableAfterMaintenance)}
        className="perp-conc-aam-metric"
      />
    </div>

    <div className="perp-conc-second-row">
      <article className="perp-conc-protection">
        <div className="perp-conc-label">
          <PerpConcLabel tooltip={TOOLTIPS.stopProtection}>STOP PROTECTION</PerpConcLabel>
          <span className={`pill pill-${protectionTone(risk.bookProtection)}`}>{risk.bookProtection}</span>
        </div>
        <div className="perp-conc-protection-answer">
          <strong className={protectionEdge == null ? undefined : protectionEdge >= 0 ? "text-green" : "text-red"}>{protectionEdge == null ? "unavailable" : signedMoney(protectionEdge)}</strong>
          <span>remaining exposure if active stops fill</span>
        </div>
        <div className="perp-conc-formula">
          <div><span>Protected profit</span><strong className={protectedProfit ? "text-green" : undefined}>{protectedProfit === null ? "unavailable" : signedMoney(protectedProfit)}</strong></div>
          <i>—</i>
          <div><span>Gross downside</span><strong className={downside ? "text-red" : undefined}>{downside === null ? "unavailable" : moneyPrecise(downside)}</strong></div>
          <i>=</i>
          <div><span>Remaining at stops</span><strong className={protectionEdge == null ? undefined : protectionEdge >= 0 ? "text-green" : "text-red"}>{protectionEdge == null ? "unavailable" : signedMoney(protectionEdge)}</strong></div>
        </div>
        {protectionEdge !== null && <p className={`perp-conc-protection-confirmation ${protectionEdge >= 0 ? "positive" : "negative"}`}>
          <i aria-hidden="true">{protectionEdge >= 0 ? "✓" : "!"}</i>
          {protectionEdge > 0 ? `Protected profit exceeds modeled downside by ${moneyPrecise(protectionEdge)}` : protectionEdge < 0 ? `Modeled downside exceeds protected profit by ${moneyPrecise(Math.abs(protectionEdge))}` : "Protected profit matches modeled downside"}
        </p>}
      </article>

      <article className={`perp-conc-action tone-${riskTone(risk.posture.state)}`}>
        <div className="perp-conc-label">
          <span>ACTION REQUIRED</span>
          <span className={`pill pill-${riskTone(risk.posture.state)}`}>{risk.posture.state}</span>
        </div>
        <strong className={`perp-conc-headline text-${riskTone(risk.posture.state)}`}>{headline}</strong>
        <p>{risk.posture.summary}</p>
        <div className="perp-conc-tags">
          {risk.posture.symbol && <span className={`perp-conc-tag tone-${riskTone(risk.posture.state)}`}><small>POSITION</small><b>{risk.posture.symbol} · {avPct(positionPct)}</b></span>}
          {actionTheme && <span className={`perp-conc-tag tone-${riskTone(risk.posture.state)}`}><small>THEME</small><b>{actionTheme.toUpperCase()} · {avPct(themePct)}</b></span>}
          <span className={`perp-conc-tag tone-${risk.accountRiskState === "CRITICAL" ? "red" : "green"}`}><small>BOOK</small><b>{bookTag.replace("BOOK ", "")}</b></span>
        </div>
      </article>
    </div>

    <div className="perp-conc-campaign-row">
      <PerpConcLabel tooltip={TOOLTIPS.campaignFloor}>CAMPAIGN FLOOR</PerpConcLabel>
      <strong className={campaignFloor == null ? undefined : campaignFloor >= 0 ? "text-green" : "text-red"}>{campaignFloor == null ? "unavailable" : signedMoney(campaignFloor)}</strong>
    </div>

    <details className="perp-conc-themes">
      <summary className="perp-conc-themes-heading"><span className="eyebrow">THEME RISK DETAIL</span><small>Risk-to-stops <i>•</i> Giveback <i>•</i> Notional <b aria-hidden="true">＋</b></small></summary>
      {themeRows.length === 0 ? <p className="perp-conc-empty">No open theme exposure.</p> : <div className="matrix-wrap"><table className="matrix perp-conc-table"><colgroup><col className="perp-conc-theme-column"/><col className="perp-conc-risk-column"/><col className="perp-conc-giveback-column"/><col className="perp-conc-notional-column"/><col className="perp-conc-status-column"/><col className="perp-conc-position-column"/></colgroup><thead><tr><th>THEME</th><th><PerpConcLabel tooltip={TOOLTIPS.riskToStops}>RISK TO STOPS</PerpConcLabel></th><th><PerpConcLabel tooltip={TOOLTIPS.giveback}>GIVEBACK</PerpConcLabel></th><th><PerpConcLabel tooltip={TOOLTIPS.notional}>NOTIONAL</PerpConcLabel></th><th><PerpConcLabel tooltip={TOOLTIPS.entryRiskStatus}>ENTRY-RISK STATUS</PerpConcLabel></th><th>POSITION</th></tr></thead><tbody>
        {themeRows.map((row) => {
          const fill = row.riskPct == null ? 0 : (row.riskPct / THEME_CRITICAL_LIMIT) * 100;
          return <tr key={row.key}>
            <td><span className="perp-conc-theme"><i className={`status-dot tone-${row.dot}`} />{row.name}</span></td>
            <td className="perp-conc-risk-td"><span className="perp-conc-risk-cell">
              <strong>{row.riskPct == null ? "—" : `${row.riskPct.toFixed(1)}% AV`}</strong>
              <PerpConcBar fillPct={fill} tone={row.dot} />
            </span>
            </td>
            <td className="perp-conc-giveback-td">{row.givebackPct == null ? "—" : `${row.givebackPct.toFixed(1)}% AV`}</td>
            <td className="perp-conc-notional-td">{row.notionalPct == null ? "—" : `${row.notionalPct.toFixed(0)}%`}</td>
            <td className="perp-conc-status-td"><span className={`pill pill-${row.statusTone}`}>{row.status}</span></td>
            <td className="perp-conc-position-td"><DriverCell driver={row.driver} others={row.others} /></td>
          </tr>;
        })}
      </tbody></table></div>}
    </details>
    <small className="perp-conc-note"><span aria-hidden="true">ⓘ</span> AV = account value. Risk-to-stops, giveback, collateral stress and campaign accounting are distinct metrics.</small>
  </section>;
}
