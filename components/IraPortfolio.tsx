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

function valueOf(positions: PortfolioPositionRecord[]) {
  return positions.reduce((sum, position) => sum + (position.marketValue ?? 0), 0);
}

function allocationOf(value: number, nav: number | null | undefined) {
  return nav && nav > 0 ? (value / nav) * 100 : null;
}

function allocationLabel(value: number | null | undefined) {
  return value === null || value === undefined || !Number.isFinite(value) ? "—" : `${value.toFixed(1)}%`;
}

function pnlTone(value: number | null | undefined) {
  if (value === null || value === undefined || value === 0) return "text-muted";
  return value > 0 ? "text-green" : "text-red";
}

function IraHoldingsSection({
  eyebrow,
  title,
  positions,
  nav,
  onSelectPosition,
}: {
  eyebrow: string;
  title: string;
  positions: PortfolioPositionRecord[];
  nav: number | null | undefined;
  onSelectPosition: (position: PortfolioPositionRecord) => void;
}) {
  const marketValue = valueOf(positions);
  const unrealizedPnl = positions.reduce((sum, position) => sum + (position.unrealizedPnl ?? 0), 0);

  return <section className="ira-holdings-section">
    <header className="ira-section-heading">
      <div><span className="eyebrow">{eyebrow}</span><h2>{title}</h2></div>
      <dl>
        <div><dt>Positions</dt><dd>{positions.length}</dd></div>
        <div><dt>Market value</dt><dd>{money(marketValue)}</dd></div>
        <div><dt>Unrealized P / L</dt><dd className={pnlTone(unrealizedPnl)}>{money(unrealizedPnl)}</dd></div>
        <div><dt>Allocation</dt><dd>{allocationLabel(allocationOf(marketValue, nav))}</dd></div>
      </dl>
    </header>
    <div className="matrix-wrap ira-matrix-wrap"><table className="matrix decision-table ira-holdings-table"><thead><tr><th>Asset</th><th>Instrument</th><th>Quantity</th><th>Mark</th><th>Market value</th><th>Total return</th><th>Allocation</th></tr></thead><tbody>
      {positions.length > 0 ? positions.map((position) => <tr key={position.id} tabIndex={0} onClick={() => onSelectPosition(position)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelectPosition(position); } }}>
        <td><strong>{position.assetKey}</strong><small>{position.description || position.underlying || "Brokerage position"}</small></td>
        <td><strong>{position.displayInstrument}</strong><small>{position.instrumentType === "option" && position.expiration ? `Expires ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${position.expiration}T00:00:00Z`))}` : position.instrumentType === "etf" ? "ETF / closed-end fund" : position.instrumentType === "cash" ? "Cash reserve" : "Equity"}</small></td>
        <td>{position.quantity}</td>
        <td>{money(position.currentPrice)}</td>
        <td><strong>{money(position.marketValue)}</strong></td>
        <td className={pnlTone(position.unrealizedPnl)}><strong>{money(position.unrealizedPnl)}</strong><small>{pct(position.unrealizedPnlPct)}</small></td>
        <td>{allocationLabel(allocationOf(position.marketValue ?? 0, nav))}</td>
      </tr>) : <tr className="ira-empty-row"><td colSpan={7}>No positions in this section.</td></tr>}
    </tbody></table></div>
  </section>;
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
  const equities = positions.filter((position) => position.instrumentType === "equity");
  const funds = positions.filter((position) => position.instrumentType === "etf");
  const options = positions.filter((position) => position.instrumentType === "option");
  const cash = positions.filter((position) => position.instrumentType === "cash");
  const brokerageNav = portfolio?.portfolioNav;
  const holdingsTotal = valueOf(positions);
  const allocationNav = brokerageNav ?? holdingsTotal;
  const allocationBasis = brokerageNav != null ? "NAV" : "holdings total";
  const totalUnrealizedPnl = positions.reduce((sum, position) => sum + (position.unrealizedPnl ?? 0), 0);
  const totalCostBasis = positions.reduce((sum, position) => sum + (position.averageCost ?? 0), 0);
  const totalUnrealizedPnlPct = totalCostBasis > 0 ? (totalUnrealizedPnl / totalCostBasis) * 100 : null;
  const equitiesValue = valueOf(equities);
  const fundsValue = valueOf(funds);
  const optionsValue = valueOf(options);
  const cashValue = valueOf(cash);
  const reconciliation = portfolio?.lastImport?.reconciliation;
  const importChanges = (reconciliation?.added.length ?? 0) + (reconciliation?.changed.length ?? 0) + (reconciliation?.removed.length ?? 0);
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
        <span className="eyebrow">IRA PORTFOLIO</span>
        <h1>Brokerage holdings</h1>
        <p>A readable view of the latest Schwab snapshot. Select any position to review its instrument facts, thesis, and CE assessment.</p>
      </div>
      <div className="top-actions-inline">
        <input ref={fileInputRef} type="file" accept=".pdf,application/pdf" hidden onChange={onBrokerageFile}/>
        <button className="refresh-button" onClick={pickBrokerageFile} disabled={importing}>{importing ? "Importing…" : "Import Schwab PDF"}</button>
        {hasImport && <Pill tone={freshnessTone(portfolio?.freshness)}>{freshnessLabel(portfolio?.freshness)}</Pill>}
      </div>
    </div>

    {loadError && hasImport && <div className="refresh-message error"><strong>Load issue.</strong> {loadError} Last valid portfolio retained. <button className="text-button" onClick={onRetryLoad}>Retry load</button></div>}
    {importError && <div className="refresh-message error"><strong>Import issue.</strong> {importError} Last valid portfolio retained.</div>}
    {importMessage && <div className="refresh-message success"><strong>Import finished.</strong> {importMessage}</div>}

    {hasImport ? <>
      <div className="metric-grid ira-summary-grid">
        <article className="ira-summary-primary"><span>{brokerageNav != null ? "Portfolio NAV" : "Holdings total"}</span><strong>{money(brokerageNav ?? holdingsTotal)}</strong><small>{brokerageNav == null ? "Brokerage NAV not in export · " : ""}{positions.length} positions · Snapshot {fmtTime(portfolio?.sourceUpdatedAt)}</small></article>
        <article className="ira-summary-primary"><span>Total unrealized P / L</span><strong className={pnlTone(totalUnrealizedPnl)}>{money(totalUnrealizedPnl)}</strong><small className={pnlTone(totalUnrealizedPnlPct)}>{pct(totalUnrealizedPnlPct)} on imported cost basis</small></article>
        <article><span>Direct equities</span><strong>{money(equitiesValue)}</strong><small>{allocationLabel(allocationOf(equitiesValue, allocationNav))} of {allocationBasis}</small></article>
        <article><span>ETFs / closed-end funds</span><strong>{money(fundsValue)}</strong><small>{allocationLabel(allocationOf(fundsValue, allocationNav))} of {allocationBasis}</small></article>
        <article><span>Options exposure</span><strong>{money(optionsValue)}</strong><small>{allocationLabel(allocationOf(optionsValue, allocationNav))} of {allocationBasis} at mark</small></article>
        <article><span>Cash / money market</span><strong>{money(cashValue)}</strong><small>{allocationLabel(allocationOf(cashValue, allocationNav))} of {allocationBasis}</small></article>
      </div>

      <div className="ira-holdings-stack">
        <IraHoldingsSection eyebrow="DIRECT OWNERSHIP" title="Equities" positions={equities} nav={allocationNav} onSelectPosition={onSelectPosition}/>
        <IraHoldingsSection eyebrow="DIVERSIFIED / STRUCTURED FUNDS" title="ETFs & closed-end funds" positions={funds} nav={allocationNav} onSelectPosition={onSelectPosition}/>
        <IraHoldingsSection eyebrow="DEFINED-DURATION EXPOSURE" title="Options" positions={options} nav={allocationNav} onSelectPosition={onSelectPosition}/>
        <IraHoldingsSection eyebrow="RESERVE" title="Cash & money market" positions={cash} nav={allocationNav} onSelectPosition={onSelectPosition}/>
      </div>

      {portfolio?.lastImport && <details className="ira-import-changes">
        <summary><div><span className="eyebrow">LAST IMPORT CHANGES</span><strong>{importChanges === 0 ? "No position changes" : `${importChanges} position change${importChanges === 1 ? "" : "s"}`}</strong><small>{portfolio.lastImport.sourceFilename} · Imported {fmtTime(portfolio.lastImport.importedAt)}</small></div><div className="ira-change-counts"><span className="text-green">+{reconciliation?.added.length ?? 0}</span><span className="text-amber">~{reconciliation?.changed.length ?? 0}</span><span className="text-red">−{reconciliation?.removed.length ?? 0}</span><b aria-hidden="true">⌄</b></div></summary>
        <div className="ira-import-body">
          {!reconciliation || importChanges === 0 ? <p>No holdings were added, removed, or materially changed in the latest import.</p> : <div className="ira-change-groups">
            {reconciliation.added.length > 0 && <section><h3 className="text-green">Added</h3><ul>{reconciliation.added.map((item) => <li key={item.positionId}>{item.label}</li>)}</ul></section>}
            {reconciliation.changed.length > 0 && <section><h3 className="text-amber">Changed</h3><ul>{reconciliation.changed.map((item) => <li key={item.positionId}>{item.label}{item.detail ? ` — ${item.detail}` : ""}</li>)}</ul></section>}
            {reconciliation.removed.length > 0 && <section><h3 className="text-red">Removed</h3><ul>{reconciliation.removed.map((item) => <li key={item.positionId}>{item.label}</li>)}</ul></section>}
          </div>}
        </div>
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
