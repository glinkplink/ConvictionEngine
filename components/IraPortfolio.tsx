"use client";

import { Fragment, useRef, useState, type ChangeEvent } from "react";
import type { PortfolioState, PortfolioPositionRecord } from "@/db/portfolio-store";
import { toPortfolioPosition } from "@/lib/portfolio-client";
import type { HydrationStatus } from "@/lib/ira-view-mode";
import { iraViewMode } from "@/lib/ira-view-mode";
import {
  computeIraPortfolioMetrics,
  filterPositionsByBucket,
  type IraConcentrationRow,
  type IraPortfolioMetrics,
} from "@/lib/ira-portfolio-metrics";
import type { Snapshot } from "@/data/canonical";
import { decidePosition, type HumanLayerState, type PortfolioPosition, type PositionStructureState } from "@/engine/conviction";
import { patchAssetMetadata, patchPositionMetadata } from "@/lib/portfolio-client";

const fmtTime = (iso?: string | null) => {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    timeZoneName: "short", timeZone: "America/New_York",
  }).format(new Date(iso));
};

const money = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
};

const pct = (value: number | null | undefined, digits = 2) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = value >= 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)}%`;
};

const pctPlain = (value: number | null | undefined, digits = 1) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
};

function Pill({ children, tone }: { children: React.ReactNode; tone?: string }) {
  return <span className={`pill pill-${tone ?? "cyan"}`}>{children}</span>;
}

function freshnessLabel(value: PortfolioState["freshness"]) {
  if (value === "CURRENT") return "Current";
  if (value === "AGING") return "Aging";
  if (value === "STALE") return "Stale";
  return "Unknown";
}

function freshnessTone(value: PortfolioState["freshness"]) {
  if (value === "CURRENT") return "green";
  if (value === "AGING") return "amber";
  if (value === "STALE") return "red";
  return "slate";
}

function bucketLabel(bucket: IraConcentrationRow["instruments"][number]["bucket"]) {
  if (bucket === "shares") return "Shares";
  if (bucket === "options") return "Options";
  if (bucket === "etf") return "ETF/CEF";
  return "Other";
}

function splitValue(value: number, allocationPct: number | null) {
  if (value <= 0) return "—";
  return `${money(value)}${allocationPct != null ? ` / ${pctPlain(allocationPct)}` : ""}`;
}

function IraSummaryOverview({ metrics, freshness }: { metrics: IraPortfolioMetrics; freshness: PortfolioState["freshness"] }) {
  const { dryPowder, largestPosition } = metrics;
  return <section className="ira-overview" aria-label="IRA portfolio summary">
    <div className="ira-overview-grid">
      <article className="ira-overview-card ira-value-card">
        <div className="ira-card-header"><div><span className="eyebrow">IRA VALUE</span><h3>Total account</h3></div><Pill tone={freshnessTone(freshness)}>{freshnessLabel(freshness)}</Pill></div>
        <strong className="ira-primary-value">{money(metrics.accountValue)}</strong>
        <p className="ira-primary-caption">Includes invested holdings, cash, and SWVXX</p>
      </article>

      <article className="ira-overview-card">
        <div className="ira-card-header"><div><span className="eyebrow">INVESTED</span><h3>Deployed capital</h3></div></div>
        <strong className="ira-primary-value">{money(metrics.investedValue)}</strong>
        <p className="ira-primary-caption">{pctPlain(metrics.investedPct)} of account</p>
      </article>

      <article className="ira-overview-card">
        <div className="ira-card-header"><div><span className="eyebrow">DRY POWDER</span><h3>Cash + SWVXX</h3></div></div>
        <strong className="ira-primary-value">{money(dryPowder.totalDryPowder)}</strong>
        <p className="ira-primary-caption">{pctPlain(dryPowder.dryPowderPctOfAccount)} of account</p>
        <small className="ira-secondary-line" title={dryPowder.cashSourceNote ?? undefined}>Cash {money(dryPowder.cash)} · SWVXX {money(dryPowder.swvxx)}</small>
        {dryPowder.cashSource === "residual" && <small className="ira-source-note">Cash estimated from account value minus positions.</small>}
      </article>

      <article className="ira-overview-card">
        <div className="ira-card-header"><div><span className="eyebrow">OPTIONS</span><h3>Premium at mark</h3></div><Pill>{metrics.optionsPositionCount} positions</Pill></div>
        <strong className="ira-primary-value">{money(metrics.optionsValue)}</strong>
        <p className="ira-primary-caption">{pctPlain(metrics.optionsPct)} of account</p>
      </article>

      <article className="ira-overview-card">
        <div className="ira-card-header"><div><span className="eyebrow">LARGEST POSITION</span><h3>Combined exposure</h3></div></div>
        <strong className="ira-primary-value">{largestPosition?.ticker ?? "—"}</strong>
        <p className="ira-primary-caption">{largestPosition ? `${pctPlain(largestPosition.allocationPct)} · ${money(largestPosition.totalValue)}` : "No invested positions"}</p>
      </article>

      <article className="ira-overview-card">
        <div className="ira-card-header"><div><span className="eyebrow">CONCENTRATION</span><h3>Top 3 tickers</h3></div></div>
        <strong className="ira-primary-value">{pctPlain(metrics.top3ConcentrationPct)}</strong>
        <p className="ira-primary-caption">Combined allocation across instruments</p>
      </article>
    </div>
  </section>;
}

function IraConcentrationSection({
  rows,
  accountValue,
  onSelectPosition,
}: {
  rows: IraConcentrationRow[];
  accountValue: number | null;
  onSelectPosition: (position: PortfolioPositionRecord) => void;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  if (rows.length === 0) {
    return <div className="empty-inline">No underlying exposure to summarize yet.</div>;
  }

  return <div className="ira-concentration">
    <div className="matrix-wrap"><table className="matrix ira-concentration-table">
      <thead><tr>
        <th>Ticker</th>
        <th>Total allocation</th>
        <th>Total value</th>
        <th>Shares</th>
        <th>ETF/CEF</th>
        <th>Options</th>
        <th>Instruments</th>
        <th aria-hidden="true"/>
      </tr></thead>
      <tbody>
        {rows.map((row) => {
          const isOpen = expanded[row.ticker] ?? false;
          const barWidth = row.allocationPct != null ? Math.min(100, Math.max(0, row.allocationPct)) : 0;
          return <Fragment key={row.ticker}>
            <tr className="ira-conc-row" tabIndex={0} onClick={() => setExpanded((current) => ({ ...current, [row.ticker]: !isOpen }))} onKeyDown={(event) => { if (event.key === "Enter") setExpanded((current) => ({ ...current, [row.ticker]: !isOpen })); }}>
              <td><strong>{row.ticker}</strong><i className="ira-conc-bar" aria-hidden="true"><b style={{ width: `${barWidth}%` }}/></i></td>
              <td><strong>{pctPlain(row.allocationPct)}</strong></td>
              <td>{money(row.totalValue)}</td>
              <td>{splitValue(row.sharesValue, row.sharesAllocationPct)}</td>
              <td>{splitValue(row.etfValue, row.etfAllocationPct)}</td>
              <td>{splitValue(row.optionsValue, row.optionsAllocationPct)}</td>
              <td><small>{row.instrumentSummary}</small></td>
              <td className="ira-expand-toggle">{isOpen ? "−" : "+"}</td>
            </tr>
            {isOpen && <tr className="ira-conc-detail-row"><td colSpan={8}>
              <div className="ira-conc-detail">
                <span className="eyebrow">CONTRIBUTING POSITIONS</span>
                <ul>{row.instruments.map((instrument) => <li key={instrument.positionId}>
                  <button type="button" className="text-button" onClick={(event) => { event.stopPropagation(); onSelectPosition({ id: instrument.positionId } as PortfolioPositionRecord); }}>{instrument.label}</button>
                  <span>{bucketLabel(instrument.bucket)}</span>
                  <strong>{money(instrument.marketValue)}</strong>
                  {instrument.optionNotional != null && <small title="Secondary reference only; allocation uses market value">Notional {money(instrument.optionNotional)}</small>}
                </li>)}</ul>
                {accountValue != null && <small className="ira-conc-note">Allocation denominator: total IRA account value {money(accountValue)} (cash + SWVXX included).</small>}
              </div>
            </td></tr>}
          </Fragment>;
        })}
      </tbody>
    </table></div>
  </div>;
}

function HoldingsTable({
  title,
  eyebrow,
  positions,
  onSelectPosition,
}: {
  title: string;
  eyebrow: string;
  positions: PortfolioPositionRecord[];
  onSelectPosition: (position: PortfolioPositionRecord) => void;
}) {
  if (positions.length === 0) return null;
  return <>
    <div className="section-heading"><div><span className="eyebrow">{eyebrow}</span><h2>{title}</h2></div><Pill>{positions.length}</Pill></div>
    <div className="matrix-wrap"><table className="matrix decision-table"><thead><tr><th>Asset</th><th>Instrument</th><th>Qty</th><th>Mark</th><th>Value</th><th>P / L</th><th>% portfolio</th></tr></thead><tbody>
      {positions.map((position) => <tr key={position.id} tabIndex={0} onClick={() => onSelectPosition(position)} onKeyDown={(event) => { if (event.key === "Enter") onSelectPosition(position); }}>
        <td><strong>{position.assetKey}</strong><small>{position.description}</small></td>
        <td>{position.displayInstrument}</td>
        <td>{position.quantity}</td>
        <td>{money(position.currentPrice)}</td>
        <td>{money(position.marketValue)}</td>
        <td>{pct(position.unrealizedPnlPct)}</td>
        <td>{position.holdingsPct != null ? `${position.holdingsPct.toFixed(2)}%` : "—"}</td>
      </tr>)}
    </tbody></table></div>
  </>;
}

export function PortfolioPositionDetail({
  snapshot,
  portfolio,
  position,
  onClose,
  onPortfolioChange,
}: {
  snapshot: Snapshot;
  portfolio: PortfolioState;
  position: PortfolioPositionRecord;
  onClose: () => void;
  onPortfolioChange: (portfolio: PortfolioState) => void;
}) {
  const asset = portfolio.assets[position.assetKey];
  const meta = portfolio.positionMeta[position.id];
  const conviction = toPortfolioPosition(position, asset, meta);
  const decision = decidePosition(conviction, snapshot.state.code);
  const [thesisDraft, setThesisDraft] = useState(asset?.thesis ?? "");
  const [themeDraft, setThemeDraft] = useState(asset?.theme ?? "");
  const [themeStateDraft, setThemeStateDraft] = useState<HumanLayerState>(asset?.themeState ?? "HEALTHY");
  const [assetStateDraft, setAssetStateDraft] = useState<HumanLayerState>(asset?.assetState ?? "HEALTHY");
  const [positionStateDraft, setPositionStateDraft] = useState<PositionStructureState>(meta?.positionState ?? "HEALTHY");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveThesis = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await patchAssetMetadata(position.assetKey, {
        thesis: thesisDraft,
        theme: themeDraft,
        themeState: themeStateDraft,
        assetState: assetStateDraft,
      });
      onPortfolioChange({ ...portfolio, assets: { ...portfolio.assets, [updated.assetKey]: updated } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save thesis.");
    } finally {
      setSaving(false);
    }
  };

  const savePositionMeta = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await patchPositionMetadata(position.id, { positionState: positionStateDraft });
      onPortfolioChange({ ...portfolio, positionMeta: { ...portfolio.positionMeta, [updated.positionId]: updated } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save position metadata.");
    } finally {
      setSaving(false);
    }
  };

  return <div className="drawer-backdrop" onMouseDown={onClose} role="presentation">
    <aside className="drawer position-detail-drawer" onMouseDown={(event) => event.stopPropagation()} aria-label={`${position.assetKey} position detail`}>
      <button className="drawer-close" onClick={onClose} aria-label="Close position detail">×</button>
      <span className="eyebrow">POSITION DETAIL</span>
      <h2>{position.assetKey}</h2>
      <p>{position.displayInstrument}</p>
      {error && <div className="refresh-message error"><strong>Save failed.</strong> {error}</div>}

      <section className="drawer-section">
        <span className="label">Position facts</span>
        <dl className="metadata-grid">
          <div><dt>Instrument</dt><dd>{position.displayInstrument}</dd></div>
          <div><dt>Quantity</dt><dd>{position.quantity}</dd></div>
          <div><dt>Cost basis</dt><dd>{money(position.averageCost)}</dd></div>
          <div><dt>Last brokerage mark</dt><dd>{money(position.currentPrice)}</dd></div>
          <div><dt>Market value</dt><dd>{money(position.marketValue)}</dd></div>
          <div><dt>P / L</dt><dd>{money(position.unrealizedPnl)} ({pct(position.unrealizedPnlPct)})</dd></div>
          <div><dt>Brokerage snapshot</dt><dd>{fmtTime(portfolio.sourceUpdatedAt ?? portfolio.portfolioUpdatedAt)}</dd></div>
          <div><dt>Source symbol</dt><dd><small>{position.brokerageSymbol}</small></dd></div>
        </dl>
      </section>

      <section className="drawer-section">
        <span className="label">CE intelligence</span>
        <div className="decision-layers">
          <article><span>Macro</span><strong>{decision.macroPermission}</strong></article>
          <article><span>Theme</span><strong>{asset?.themeState ? asset.themeState.toLowerCase() : "Not evaluated"}</strong></article>
          <article><span>Asset</span><strong>{asset?.assetState ? asset.assetState.toLowerCase() : "Not evaluated"}</strong></article>
          <article><span>Position</span><strong>{meta?.positionState ? meta.positionState.toLowerCase() : "Not evaluated"}</strong></article>
          <article><span>Action</span><strong className={`text-${decision.tone}`}>{decision.action}</strong></article>
        </div>
      </section>

      <section className="drawer-section">
        <span className="label">Thesis · {position.assetKey}</span>
        {asset?.thesis ? <p className="thesis-body">{asset.thesis}</p> : <p>No thesis saved.</p>}
        <label className="wide"><span>Thesis (Markdown / plain text)</span>
          <textarea value={thesisDraft} onChange={(event) => setThesisDraft(event.target.value)} rows={5} placeholder="Paste thesis for this asset."/>
        </label>
        <label><span>Theme label</span><input value={themeDraft} onChange={(event) => setThemeDraft(event.target.value)} placeholder="Optional theme label"/></label>
        <label><span>Theme state</span>
          <select value={themeStateDraft} onChange={(event) => setThemeStateDraft(event.target.value as HumanLayerState)}>
            <option>STRENGTHENING</option><option>HEALTHY</option><option>CAUTION</option><option>FAILED</option>
          </select>
        </label>
        <label><span>Asset state</span>
          <select value={assetStateDraft} onChange={(event) => setAssetStateDraft(event.target.value as HumanLayerState)}>
            <option>STRENGTHENING</option><option>HEALTHY</option><option>CAUTION</option><option>FAILED</option>
          </select>
        </label>
        <button className="primary-button" disabled={saving} onClick={() => void saveThesis()}>{saving ? "Saving…" : "Save thesis / asset assessment"}</button>
      </section>

      <section className="drawer-section">
        <span className="label">Position assessment</span>
        <label><span>Position state</span>
          <select value={positionStateDraft} onChange={(event) => setPositionStateDraft(event.target.value as PositionStructureState)}>
            <option>STRONG</option><option>HEALTHY</option><option>CAUTION</option><option>FAILED</option>
          </select>
        </label>
        <button className="primary-button" disabled={saving} onClick={() => void savePositionMeta()}>{saving ? "Saving…" : "Save position assessment"}</button>
      </section>
    </aside>
  </div>;
}

export function IraPortfolioView({
  portfolio,
  portfolioStatus,
  loadError,
  onRetryLoad,
  importing,
  importMessage,
  importError,
  onImportFile,
  onSelectPosition,
}: {
  portfolio: PortfolioState | null;
  portfolioStatus: HydrationStatus;
  loadError: string | null;
  onRetryLoad: () => void;
  importing: boolean;
  importMessage: string | null;
  importError: string | null;
  onImportFile: (file: File) => void;
  onSelectPosition: (position: PortfolioPositionRecord) => void;
}) {
  const mode = iraViewMode(portfolioStatus, portfolio, loadError);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const positions = portfolio?.positions ?? [];
  const metrics = portfolio ? computeIraPortfolioMetrics({
    positions,
    accountValue: portfolio.portfolioNav,
    accountCashAndInvestments: portfolio.accountCashAndInvestments,
  }) : null;
  const pickBrokerageFile = () => fileInputRef.current?.click();
  const onBrokerageFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onImportFile(file);
  };

  const resolvePosition = (partial: PortfolioPositionRecord) => positions.find((position) => position.id === partial.id) ?? partial;

  if (mode === "loading") {
    return <section className="page-view"><div className="empty-state"><span className="eyebrow">IRA HOLDINGS</span><h2>Loading brokerage portfolio…</h2><p>Reading the last imported Schwab snapshot from server storage.</p></div></section>;
  }

  if (mode === "error") {
    return <section className="page-view"><div className="empty-state"><span className="eyebrow">IRA PORTFOLIO UNAVAILABLE</span><h2>Could not load brokerage holdings</h2><p>{loadError ?? "The portfolio store did not respond."}</p><button className="primary-button" onClick={onRetryLoad}>Retry load</button></div></section>;
  }

  const hasImport = mode === "holdings";

  return <section className="page-view">
    <div className="page-heading compact">
      <div>
        <span className="eyebrow">IMPORT-DRIVEN IRA</span>
        <h1>IRA holdings from brokerage export</h1>
        <p>Underlying concentration, dry powder, and instrument detail from the latest Schwab Account Summary import.</p>
        {hasImport && <p className="section-intro">IRA snapshot updated: <strong>{fmtTime(portfolio?.sourceUpdatedAt ?? portfolio?.portfolioUpdatedAt)}</strong></p>}
      </div>
      <div className="top-actions-inline">
        <input ref={fileInputRef} type="file" accept=".pdf,application/pdf" hidden onChange={onBrokerageFile}/>
        <button className="refresh-button" onClick={pickBrokerageFile} disabled={importing}>{importing ? "Importing…" : "Import latest brokerage export"}</button>
        {hasImport && <Pill tone={freshnessTone(portfolio?.freshness ?? null)}>{freshnessLabel(portfolio?.freshness ?? null)}</Pill>}
      </div>
    </div>

    {loadError && hasImport && <div className="refresh-message error"><strong>Load issue.</strong> {loadError} Last valid portfolio retained. <button className="text-button" onClick={onRetryLoad}>Retry load</button></div>}
    {importError && <div className="refresh-message error"><strong>Import issue.</strong> {importError} Last valid portfolio retained.</div>}
    {importMessage && <div className="refresh-message success"><strong>Import finished.</strong> {importMessage}</div>}

    {hasImport && metrics ? <>
      <IraSummaryOverview metrics={metrics} freshness={portfolio?.freshness ?? null}/>

      <div className="section-heading"><div><span className="eyebrow">UNDERLYING EXPOSURE</span><h2>Concentration by ticker</h2></div><span>Shares, ETFs, and options rolled up to one underlying</span></div>
      <IraConcentrationSection rows={metrics.concentration} accountValue={metrics.accountValue} onSelectPosition={(position) => onSelectPosition(resolvePosition(position))}/>

      <HoldingsTable title="Equities" eyebrow="EQUITIES" positions={filterPositionsByBucket(positions, "shares")} onSelectPosition={onSelectPosition}/>
      <HoldingsTable title="ETFs / Closed-End Funds" eyebrow="ETFS / CEFS" positions={filterPositionsByBucket(positions, "etf")} onSelectPosition={onSelectPosition}/>
      <HoldingsTable title="Options" eyebrow="OPTIONS" positions={filterPositionsByBucket(positions, "options")} onSelectPosition={onSelectPosition}/>

      {portfolio?.lastImport?.reconciliation && (portfolio.lastImport.reconciliation.added.length > 0 || portfolio.lastImport.reconciliation.removed.length > 0 || portfolio.lastImport.reconciliation.changed.length > 0) && <details className="input-panel ira-import-changes"><summary><div><span className="eyebrow">LAST IMPORT CHANGES</span><h2>Reconciliation</h2></div><b>＋</b></summary>
        <ul className="reconciliation-list">
          {portfolio.lastImport.reconciliation.added.map((item) => <li key={item.positionId}>{item.label}</li>)}
          {portfolio.lastImport.reconciliation.changed.map((item) => <li key={item.positionId}>{item.label} — {item.detail}</li>)}
          {portfolio.lastImport.reconciliation.removed.map((item) => <li key={item.positionId}>{item.label}</li>)}
        </ul>
      </details>}
    </> : <div className="empty-state">
      <span className="eyebrow">NO BROKERAGE IMPORT YET</span>
      <h2>No brokerage portfolio has been imported yet.</h2>
      <p>Export Account Summary from Schwab, then import the PDF here.</p>
      <button className="primary-button" onClick={pickBrokerageFile} disabled={importing}>{importing ? "Importing…" : "Import latest brokerage export"}</button>
    </div>}
  </section>;
}

export function portfolioToConvictionPositions(portfolio: PortfolioState | null): PortfolioPosition[] {
  if (!portfolio) return [];
  return portfolio.positions.map((position) => toPortfolioPosition(
    position,
    portfolio.assets[position.assetKey],
    portfolio.positionMeta[position.id],
  ));
}
