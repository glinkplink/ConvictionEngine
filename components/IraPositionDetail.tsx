"use client";

import { useEffect, useState } from "react";
import type { PortfolioState, PortfolioPositionRecord } from "@/db/portfolio-store";
import type { Snapshot } from "@/data/canonical";
import type { IraPositionDetailPayload } from "@/lib/ira-position-detail";
import { formatMoney, formatPct, statusDisplayLabel } from "@/lib/ira-position-detail";
import {
  fetchPositionDetail,
  patchAssetMetadata,
  patchPositionMetadata,
} from "@/lib/portfolio-client";
import type { HumanLayerState, PositionStructureState } from "@/engine/conviction";

const fmtTime = (iso?: string | null) => {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    timeZoneName: "short", timeZone: "America/New_York",
  }).format(new Date(iso));
};

function Pill({ children, tone }: { children: React.ReactNode; tone?: string }) {
  return <span className={`pill pill-${tone ?? "cyan"}`}>{children}</span>;
}

function statusTone(status: string): string {
  if (status.includes("IMPAIRED") || status.includes("REASSESS") || status.includes("THETA")) return "amber";
  if (status.includes("EXIT")) return "amber";
  if (status.includes("HOLD")) return "green";
  return "cyan";
}

function MetricCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <article className="ira-detail-metric"><span>{label}</span><strong>{value}</strong>{sub && <small>{sub}</small>}</article>;
}

export function IraPositionDetail({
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
  const [detail, setDetail] = useState<IraPositionDetailPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [thesisOpen, setThesisOpen] = useState(false);
  const [thesisDraft, setThesisDraft] = useState("");
  const [themeDraft, setThemeDraft] = useState("");
  const [themeStateDraft, setThemeStateDraft] = useState<HumanLayerState>("HEALTHY");
  const [assetStateDraft, setAssetStateDraft] = useState<HumanLayerState>("HEALTHY");
  const [catalystDraft, setCatalystDraft] = useState<string[]>([]);
  const [newCatalystDate, setNewCatalystDate] = useState("");
  const [positionStateDraft, setPositionStateDraft] = useState<PositionStructureState>("HEALTHY");
  const [nextProofDraft, setNextProofDraft] = useState("");
  const [invalidationDraft, setInvalidationDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchPositionDetail(position.id)
      .then((payload) => {
        if (cancelled) return;
        const data = payload as IraPositionDetailPayload;
        setDetail(data);
        setThesisDraft(data.thesis.thesis);
        setThemeDraft(data.thesis.theme);
        setThemeStateDraft(data.thesis.themeState);
        setAssetStateDraft(data.thesis.assetState);
        setCatalystDraft(data.thesis.catalystDates);
        setPositionStateDraft(data.positionMeta.positionState);
        setNextProofDraft(data.positionMeta.nextProof);
        setInvalidationDraft(data.positionMeta.invalidation);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Failed to load position detail.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [position.id, snapshot.snapshot_at]);

  const saveThesis = async () => {
    setSaving(true);
    setError(null);
    try {
      const updatedAsset = await patchAssetMetadata(position.assetKey, {
        thesis: thesisDraft,
        theme: themeDraft,
        themeState: themeStateDraft,
        assetState: assetStateDraft,
        catalystDates: catalystDraft,
      });
      const updatedPosition = await patchPositionMetadata(position.id, {
        positionState: positionStateDraft,
        nextProof: nextProofDraft,
        invalidation: invalidationDraft,
      });
      onPortfolioChange({
        ...portfolio,
        assets: { ...portfolio.assets, [updatedAsset.assetKey]: updatedAsset },
        positionMeta: { ...portfolio.positionMeta, [updatedPosition.positionId]: updatedPosition },
      });
      const refreshed = await fetchPositionDetail(position.id) as IraPositionDetailPayload;
      setDetail(refreshed);
      setThesisOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save thesis.");
    } finally {
      setSaving(false);
    }
  };

  const addCatalystDate = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newCatalystDate)) return;
    if (!catalystDraft.includes(newCatalystDate)) {
      setCatalystDraft([...catalystDraft, newCatalystDate].sort());
    }
    setNewCatalystDate("");
  };

  const removeCatalystDate = (date: string) => {
    setCatalystDraft(catalystDraft.filter((item) => item !== date));
  };

  const moneynessLabel = detail?.optionExitPlan?.moneynessPct != null
    ? (detail.optionExitPlan.moneynessPct < 0
      ? `${(-detail.optionExitPlan.moneynessPct * 100).toFixed(0)}% ITM`
      : `${(detail.optionExitPlan.moneynessPct * 100).toFixed(0)}% OTM`)
    : "—";

  return <div className="drawer-backdrop" onMouseDown={onClose} role="presentation">
    <aside className="drawer ira-position-detail-drawer" onMouseDown={(event) => event.stopPropagation()} aria-label={`${position.assetKey} position detail`}>
      <button className="drawer-close" onClick={onClose} aria-label="Close position detail">×</button>

      {loading && <p className="ira-detail-loading">Loading position detail…</p>}
      {loadError && <div className="refresh-message error"><strong>Detail unavailable.</strong> {loadError}</div>}
      {error && <div className="refresh-message error"><strong>Save failed.</strong> {error}</div>}

      {detail && !loading && <>
        <header className="ira-detail-header">
          <span className="eyebrow">POSITION DETAIL</span>
          <h2>{detail.headerTitle}</h2>
          <p className="ira-detail-subtitle">{detail.headerSubtitle}</p>
          {detail.classificationLabel && <Pill tone="slate">{detail.classificationLabel}</Pill>}
        </header>

        <section className="ira-detail-section">
          <span className="label">Key metrics</span>
          <div className="ira-detail-metrics">
            <MetricCard label="Market value" value={formatMoney(detail.metrics.marketValue as number | null)} />
            <MetricCard label="Cost basis" value={formatMoney(detail.metrics.costBasis as number | null)} />
            <MetricCard label="P / L" value={formatMoney(detail.metrics.unrealizedPnl as number | null)} sub={formatPct(detail.metrics.unrealizedPnlPct as number | null)} />
            <MetricCard label="Mark" value={formatMoney(detail.metrics.mark as number | null)} />
            {detail.isOption && <>
              <MetricCard label="Contracts" value={String(detail.metrics.contracts ?? "—")} />
              <MetricCard label="Strike" value={detail.metrics.strike != null ? `$${detail.metrics.strike}` : "—"} />
              <MetricCard label="Expiration" value={String(detail.metrics.expiration ?? "—")} />
              <MetricCard label="DTE" value={detail.metrics.dte != null ? String(detail.metrics.dte) : "—"} />
              <MetricCard label="Underlying" value={formatMoney(detail.metrics.underlyingPrice as number | null)} />
              <MetricCard label="Moneyness" value={moneynessLabel} />
              <MetricCard label="Breakeven" value={formatMoney(detail.metrics.breakeven as number | null)} />
            </>}
            <MetricCard label="IRA allocation" value={formatPct(detail.metrics.allocationPct as number | null)} />
          </div>
        </section>

        {detail.optionExitPlan && <section className="ira-detail-section ira-exit-plan-card">
          <span className="label">Contract Exit Plan</span>
          {detail.optionExitPlan.unavailableReason ? (
            <p className="ira-exit-unavailable">{detail.optionExitPlan.unavailableReason}</p>
          ) : <>
            <div className="ira-exit-status-row">
              <strong>Status</strong>
              <Pill tone={statusTone(detail.optionExitPlan.status)}>{statusDisplayLabel(detail.optionExitPlan.status)}</Pill>
            </div>
            {detail.optionExitPlan.preferredExitStart && detail.optionExitPlan.preferredExitEnd && (
              <p><strong>Preferred sell window</strong> {detail.optionExitPlan.preferredExitStart} → {detail.optionExitPlan.preferredExitEnd}</p>
            )}
            {detail.optionExitPlan.hardSellBy && <p><strong>Hard sell-by</strong> {detail.optionExitPlan.hardSellBy}</p>}
            <p><strong>Contract type</strong> {detail.classificationLabel}</p>
            <p><strong>Current geometry</strong> {detail.optionExitPlan.dte} DTE · {moneynessLabel}{detail.optionExitPlan.breakeven != null ? ` · breakeven ${formatMoney(detail.optionExitPlan.breakeven)}` : ""}</p>
            {detail.optionExitPlan.catalystTiming === "NONE"
              ? <p><strong>Catalyst timing</strong> No catalyst stored</p>
              : <p><strong>Catalyst timing</strong> {detail.optionExitPlan.catalystTiming.replace(/_/g, " ")}</p>}
            <div className="ira-exit-reasons"><strong>Why</strong><ul>{detail.optionExitPlan.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul></div>
            {detail.optionExitPlan.triggers.length > 0 && <div className="ira-exit-triggers">
              {detail.optionExitPlan.triggers.filter((t) => t.kind === "MONETIZE").length > 0 && <>
                <strong>Monetize / trim if</strong>
                <ul>{detail.optionExitPlan.triggers.filter((t) => t.kind === "MONETIZE").map((t) => <li key={t.label}>{t.label}</li>)}</ul>
              </>}
              {detail.optionExitPlan.triggers.filter((t) => t.kind === "REASSESS").length > 0 && <>
                <strong>Reassess / exit if</strong>
                <ul>{detail.optionExitPlan.triggers.filter((t) => t.kind === "REASSESS").map((t) => <li key={t.label}>{t.label}</li>)}</ul>
              </>}
            </div>}
          </>}
          <p className="ira-data-quality"><strong>Data quality</strong> {detail.dataQualityLabel} · <strong>Option data</strong> {detail.optionDataLabel === "CORE_ONLY" ? "Core only (Greeks unavailable)" : detail.optionDataLabel}</p>
        </section>}

        {detail.positionPlan && <section className="ira-detail-section ira-exit-plan-card">
          <span className="label">Position Plan</span>
          <p><strong>Allocation</strong> {formatPct(detail.positionPlan.allocationPct)}</p>
          {detail.positionPlan.invalidation && <p><strong>Invalidation</strong> {detail.positionPlan.invalidation}</p>}
          {detail.positionPlan.nextProof && <p><strong>Next proof</strong> {detail.positionPlan.nextProof}</p>}
          <p><strong>CE action</strong> {detail.positionPlan.action}</p>
          <p><strong>Thesis state</strong> {detail.positionPlan.thesisState}</p>
          <p className="ira-data-quality"><strong>Data quality</strong> {detail.dataQualityLabel}</p>
        </section>}

        {detail.concentration && <section className="ira-detail-section">
          <span className="label">Concentration · {detail.concentration.underlying}</span>
          <p><strong>Total {detail.concentration.underlying} allocation</strong> {formatPct(detail.concentration.totalAllocationPct)}</p>
          <dl className="ira-conc-breakdown">
            <div><dt>Shares</dt><dd>{formatPct(detail.concentration.sharesAllocationPct)}</dd></div>
            <div><dt>ETFs / CEFs</dt><dd>{formatPct(detail.concentration.etfAllocationPct)}</dd></div>
            <div><dt>Options</dt><dd>{formatPct(detail.concentration.optionsAllocationPct)}</dd></div>
            <div><dt>This instrument</dt><dd>{formatPct(detail.concentration.currentContractAllocationPct)}</dd></div>
            <div><dt>Total market value</dt><dd>{formatMoney(detail.concentration.totalMarketValue)}</dd></div>
            <div><dt>Instruments</dt><dd>{detail.concentration.instrumentCount} · {detail.concentration.instrumentSummary}</dd></div>
          </dl>
        </section>}

        <section className="ira-detail-section">
          <span className="label">CE Assessment</span>
          <div className="ira-ce-action"><Pill tone={detail.ceAssessment.tone}>{detail.ceAssessment.action}</Pill></div>
          <table className="ira-ce-table">
            <thead><tr><th>Layer</th><th>State</th></tr></thead>
            <tbody>
              {detail.ceAssessment.layers.map((layer) => <tr key={layer.layer}>
                <td>{layer.layer}</td>
                <td className={layer.muted ? "text-muted" : ""}>{layer.state}</td>
              </tr>)}
            </tbody>
          </table>
          {detail.ceAssessment.why.length > 0 && <ul className="ira-ce-why">{detail.ceAssessment.why.map((line) => <li key={line}>{line}</li>)}</ul>}
        </section>

        <section className="ira-detail-section">
          <span className="label">Thesis · {detail.thesis.assetKey}</span>
          {!thesisOpen ? <>
            <p className="ira-catalyst-summary">
              <strong>Catalyst dates</strong>{" "}
              {detail.thesis.catalystDates.length > 0 ? detail.thesis.catalystDates.join(", ") : "No catalyst stored"}
            </p>
            <button type="button" className="text-button" onClick={() => setThesisOpen(true)}>Edit thesis</button>
          </> : <div className="position-form ira-thesis-form">
            <label className="wide"><span>Thesis</span>
              <textarea value={thesisDraft} onChange={(event) => setThesisDraft(event.target.value)} rows={5} />
            </label>
            <label><span>Theme label</span><input value={themeDraft} onChange={(event) => setThemeDraft(event.target.value)} /></label>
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
            <label className="wide"><span>Catalyst dates (ISO)</span>
              <div className="ira-catalyst-editor">
                {catalystDraft.map((date) => <span key={date} className="ira-catalyst-chip">{date}<button type="button" onClick={() => removeCatalystDate(date)} aria-label={`Remove ${date}`}>×</button></span>)}
                <input type="date" value={newCatalystDate} onChange={(event) => setNewCatalystDate(event.target.value)} />
                <button type="button" className="text-button" onClick={addCatalystDate}>Add date</button>
              </div>
            </label>
            <label><span>Position state</span>
              <select value={positionStateDraft} onChange={(event) => setPositionStateDraft(event.target.value as PositionStructureState)}>
                <option>STRONG</option><option>HEALTHY</option><option>CAUTION</option><option>FAILED</option>
              </select>
            </label>
            <label className="wide"><span>Next proof</span><input value={nextProofDraft} onChange={(event) => setNextProofDraft(event.target.value)} /></label>
            <label className="wide"><span>Invalidation</span><input value={invalidationDraft} onChange={(event) => setInvalidationDraft(event.target.value)} /></label>
            <button className="primary-button" disabled={saving} onClick={() => void saveThesis()}>{saving ? "Saving…" : "Save thesis / assessment"}</button>
            <button type="button" className="text-button" onClick={() => setThesisOpen(false)}>Cancel</button>
          </div>}
        </section>

        <details className="ira-detail-section ira-brokerage-details">
          <summary><span className="label">Brokerage / source data</span></summary>
          <dl className="metadata-grid">
            <div><dt>Snapshot</dt><dd>{fmtTime(detail.brokerage.snapshotTimestamp)}</dd></div>
            <div><dt>Brokerage symbol</dt><dd><small>{detail.brokerage.brokerageSymbol}</small></dd></div>
            <div><dt>Imported mark</dt><dd>{formatMoney(detail.brokerage.importedMark)}</dd></div>
            <div><dt>Quantity</dt><dd>{detail.brokerage.importedQuantity}</dd></div>
            <div><dt>Source</dt><dd>{detail.brokerage.source}</dd></div>
            <div><dt>Import freshness</dt><dd>{detail.brokerage.freshness ?? "—"}</dd></div>
            <div><dt>Underlying quote</dt><dd>{fmtTime(detail.brokerage.underlyingQuoteObservedAt)} · {detail.brokerage.underlyingQuoteStatus ?? "—"}</dd></div>
          </dl>
        </details>
      </>}
    </aside>
  </div>;
}
