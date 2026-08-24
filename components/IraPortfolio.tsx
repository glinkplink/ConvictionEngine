"use client";

import { useRef, useState, type ChangeEvent } from "react";
import type { PortfolioState, PortfolioPositionRecord } from "@/db/portfolio-store";
import { toPortfolioPosition } from "@/lib/portfolio-client";
import type { HydrationStatus } from "@/lib/ira-view-mode";
import { iraViewMode } from "@/lib/ira-view-mode";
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

const pct = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = value >= 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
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
  const optionsValue = positions.filter((p) => p.instrumentType === "option").reduce((sum, p) => sum + (p.marketValue ?? 0), 0);
  const equitiesValue = positions.filter((p) => p.instrumentType === "equity" || p.instrumentType === "etf").reduce((sum, p) => sum + (p.marketValue ?? 0), 0);
  const swvxx = positions.find((p) => p.assetKey === "SWVXX");
  const pickBrokerageFile = () => fileInputRef.current?.click();
  const onBrokerageFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onImportFile(file);
  };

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
        <p>Select a Schwab Account Summary PDF export. CE copies it into the local import directory and refreshes holdings. Thesis and assessments persist across imports.</p>
        {hasImport && <p className="section-intro">IRA snapshot updated: <strong>{fmtTime(portfolio?.sourceUpdatedAt ?? portfolio?.portfolioUpdatedAt)}</strong></p>}
      </div>
      <div className="top-actions-inline">
        <input ref={fileInputRef} type="file" accept=".pdf,application/pdf" hidden onChange={onBrokerageFile}/>
        <button className="refresh-button" onClick={pickBrokerageFile} disabled={importing}>{importing ? "Importing…" : "Import latest brokerage export"}</button>
        {portfolio?.portfolioNav && <Pill>NAV {money(portfolio.portfolioNav)}</Pill>}
        {hasImport && <Pill tone={freshnessTone(portfolio?.freshness)}>{freshnessLabel(portfolio?.freshness)}</Pill>}
      </div>
    </div>

    {loadError && hasImport && <div className="refresh-message error"><strong>Load issue.</strong> {loadError} Last valid portfolio retained. <button className="text-button" onClick={onRetryLoad}>Retry load</button></div>}
    {importError && <div className="refresh-message error"><strong>Import issue.</strong> {importError} Last valid portfolio retained.</div>}
    {importMessage && <div className="refresh-message success"><strong>Import finished.</strong> {importMessage}</div>}

    {hasImport ? <>
      <div className="metric-grid six">
        <article><span>Portfolio updated</span><strong>{fmtTime(portfolio?.portfolioUpdatedAt)}</strong><small><Pill tone={freshnessTone(portfolio?.freshness)}>{freshnessLabel(portfolio?.freshness)}</Pill></small></article>
        <article><span>Brokerage snapshot</span><strong>{fmtTime(portfolio?.sourceUpdatedAt)}</strong><small>Last brokerage snapshot</small></article>
        <article><span>Positions</span><strong>{positions.length}</strong><small>Imported holdings</small></article>
        <article><span>Equities + ETFs</span><strong>{money(equitiesValue)}</strong><small>Excludes options / cash</small></article>
        <article><span>Options market value</span><strong>{money(optionsValue)}</strong><small>Premium at mark</small></article>
        <article><span>Imported SWVXX</span><strong>{money(swvxx?.marketValue)}</strong><small>{swvxx?.holdingsPct != null ? `${swvxx.holdingsPct.toFixed(2)}% of portfolio` : "—"}</small></article>
      </div>

      {portfolio?.lastImport?.reconciliation && (portfolio.lastImport.reconciliation.added.length > 0 || portfolio.lastImport.reconciliation.removed.length > 0 || portfolio.lastImport.reconciliation.changed.length > 0) && <details className="input-panel"><summary><div><span className="eyebrow">LAST IMPORT CHANGES</span><h2>Reconciliation</h2></div><b>＋</b></summary>
        <ul className="reconciliation-list">
          {portfolio.lastImport.reconciliation.added.map((item) => <li key={item.positionId}>{item.label}</li>)}
          {portfolio.lastImport.reconciliation.changed.map((item) => <li key={item.positionId}>{item.label} — {item.detail}</li>)}
          {portfolio.lastImport.reconciliation.removed.map((item) => <li key={item.positionId}>{item.label}</li>)}
        </ul>
      </details>}

      <div className="section-heading"><div><span className="eyebrow">HOLDINGS</span><h2>Click a row for position detail</h2></div></div>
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
