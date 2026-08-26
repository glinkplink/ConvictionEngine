"use client";

import {
  CE_PERP_RISK_POLICY,
  classifyPerpTheme,
  formatPerpRiskActionHeadline,
  isRecognizedPerpTheme,
  type PerpPortfolioRisk,
  type PerpProtection,
  type PerpRiskState,
} from "@/engine/perp-risk";

const THEME_CRITICAL_LIMIT = CE_PERP_RISK_POLICY.theme.highMaxPctOfAccount;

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

export function PerpRiskConcentration({ risk }: { risk: PerpPortfolioRisk }) {
  const modelExact = risk.exact;
  const downside = modelExact ? risk.riskDollars : null;
  const downsidePct = modelExact ? risk.riskPctOfAccount : null;
  const campaignFloor = risk.modeledStopBookPnl;
  const protectedProfit = risk.lockedProfitDollars;
  const headline = sentenceCaseHeadline(
    formatPerpRiskActionHeadline(risk.posture),
    risk.posture.symbol,
    risk.posture.theme,
  );
  const bookTag = risk.accountRiskState === "CRITICAL" ? "BOOK ABOVE CRITICAL" : "BOOK BELOW CRITICAL";
  const themeFromSymbol = risk.posture.symbol ? classifyPerpTheme(risk.posture.symbol) : "UNCLASSIFIED";
  const actionTheme = risk.posture.theme ?? (isRecognizedPerpTheme(themeFromSymbol) ? themeFromSymbol : undefined);
  const themePct = actionTheme && actionTheme === risk.worstTheme ? risk.worstThemeRiskPctOfAccount : risk.posture.theme ? risk.posture.riskPctOfAccount : null;
  const positionPct = risk.posture.symbol ? risk.posture.riskPctOfAccount ?? risk.worstPositionRiskPctOfAccount : null;
  const protectionEdge = protectedProfit !== null && downside !== null ? protectedProfit - downside : null;
  const themeRows = [
    ...risk.themes.map((theme) => ({
      key: theme.theme,
      name: theme.theme,
      state: theme.state,
      status: theme.state,
      statusTone: riskTone(theme.state),
      dot: themeDotTone(theme.state),
      riskPct: theme.riskPctOfAccount,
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
      notionalPct: null as number | null,
      driver: risk.unclassifiedTopRiskDriver,
      others: risk.unclassifiedOtherSymbols,
    }] : []),
  ].sort((left, right) => (right.riskPct ?? -1) - (left.riskPct ?? -1));

  return <section className="perp-risk-concentration">
    <header className="perp-conc-header">
      <div>
            <span className="eyebrow">RISK & CONCENTRATION</span>
        <p>Modeled from active stops and adverse-path resting entries</p>
      </div>
      <span className={`pill ${modelExact ? "pill-cyan" : "pill-amber"}`}>
        <i className={`status-dot ${modelExact ? "tone-green" : "tone-amber"}`} />
        {modelExact ? "LIVE MODEL" : "INCOMPLETE MODEL"}
      </span>
    </header>

    <div className="perp-conc-columns">
      <article>
        <div className="perp-conc-label">
          <span>ACCOUNT DOWNSIDE</span>
          <span className={`pill pill-${riskTone(risk.accountRiskState)}`}>{risk.accountRiskState}</span>
        </div>
        <strong>{downside === null ? "unavailable" : moneyPrecise(downside)}</strong>
        {downsidePct !== null && <b className={downside ? "text-red" : undefined}>{downsidePct.toFixed(2)}% of account value</b>}
        <PerpConcBar fillPct={downsidePct ?? 0} tone="red" />
        <small>Gross stop-path downside at modeled stops, measured from entries and excluding realized campaign P&amp;L</small>
      </article>

      <article>
        <div className="perp-conc-label">
          <span>STOP PROTECTION</span>
          <span className={`pill pill-${protectionTone(risk.bookProtection)}`}><i className={`status-dot tone-${protectionTone(risk.bookProtection)}`} />{risk.bookProtection}</span>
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
        <div className="perp-conc-campaign-floor">
          <span title="Realized campaign P&L plus remaining modeled stop P&L. Not live book downside.">Campaign floor</span>
          <strong className={campaignFloor == null ? undefined : campaignFloor >= 0 ? "text-green" : "text-red"}>{campaignFloor == null ? "unavailable" : signedMoney(campaignFloor)}</strong>
        </div>
        {campaignFloor === null && <small>Campaign floor is unavailable until every open position has reconstructable campaign P&amp;L and a fully modeled adverse path.</small>}
      </article>

      <article>
        <div className="perp-conc-label">
          <span>ACTION REQUIRED</span>
          <span className={`pill pill-${riskTone(risk.posture.state)}`}>{risk.posture.state}</span>
        </div>
        <strong className={`perp-conc-headline text-${risk.posture.state === "NORMAL" ? "green" : "amber"}`}>{headline}</strong>
        <p>{risk.posture.summary}</p>
        <div className="perp-conc-tags">
          {risk.posture.symbol && <span className="perp-conc-tag alert"><small>POSITION</small><b>{risk.posture.symbol} · {avPct(positionPct)}</b></span>}
          {actionTheme && <span className="perp-conc-tag alert"><small>THEME</small><b>{actionTheme.toUpperCase()} · {avPct(themePct)}</b></span>}
          <span className={`perp-conc-tag ${risk.accountRiskState === "CRITICAL" ? "alert" : "ok"}`}><i className={`status-dot tone-${risk.accountRiskState === "CRITICAL" ? "red" : "green"}`} />{bookTag}</span>
        </div>
      </article>
    </div>

    <div className="perp-conc-themes">
      <div className="perp-conc-themes-heading"><span className="eyebrow">THEME RISK</span><small>Risk-to-stops <i>•</i> Notional</small></div>
      {themeRows.length === 0 ? <p className="perp-conc-empty">No open theme exposure.</p> : <div className="matrix-wrap"><table className="matrix perp-conc-table"><colgroup><col className="perp-conc-theme-column"/><col className="perp-conc-risk-column"/><col className="perp-conc-notional-column"/><col className="perp-conc-status-column"/><col className="perp-conc-position-column"/></colgroup><thead><tr><th>THEME</th><th>RISK TO STOPS</th><th>NOTIONAL</th><th>STATUS</th><th>POSITION</th></tr></thead><tbody>
        {themeRows.map((row) => {
          const fill = row.riskPct == null ? 0 : (row.riskPct / THEME_CRITICAL_LIMIT) * 100;
          return <tr key={row.key}>
            <td><span className="perp-conc-theme"><i className={`status-dot tone-${row.dot}`} />{row.name}</span></td>
            <td><span className="perp-conc-risk-cell">
              <strong>{row.riskPct == null ? "—" : `${row.riskPct.toFixed(1)}% AV`}</strong>
              <PerpConcBar fillPct={fill} tone={row.dot} />
            </span>
            </td>
            <td>{row.notionalPct == null ? "—" : `${row.notionalPct.toFixed(0)}%`}</td>
            <td><span className={`pill pill-${row.statusTone}`}>{row.status}</span></td>
            <td><DriverCell driver={row.driver} others={row.others} /></td>
          </tr>;
        })}
      </tbody></table></div>}
    </div>
    <small className="perp-conc-note"><i aria-hidden="true">i</i> Account downside uses max planned stop-path P&amp;L at stops, measured from entries. Campaign floor is separate historical accounting. Fees, funding and slippage are excluded. AV = account value.</small>
  </section>;
}
