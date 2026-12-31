"use client";

import { useEffect, useMemo, useState } from "react";
import type { HyperliquidAccountSnapshot, HyperliquidSnapshotStatus } from "@/data/hyperliquid";
import type { PerpPerformanceSummary } from "@/engine/perp-performance";

type PerformancePayload = {
  performance: PerpPerformanceSummary;
  lastSyncedAt: string | null;
  fillSyncStatus?: "LIVE" | "STALE" | "SKIPPED";
  fillSyncError?: string | null;
  fillCoverage?: "FULL_AVAILABLE_WINDOW" | "PARTIAL_AVAILABLE_WINDOW" | null;
  error?: string;
};

function money(value: number | null, signed = false): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const formatted = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
  return signed && value > 0 ? "+" + formatted : formatted;
}

function percent(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "—" : value.toFixed(1) + "%";
}

function multiple(value: number | null): string {
  if (value === null) return "—";
  return Number.isFinite(value) ? value.toFixed(2) + "×" : "∞";
}

function date(value: string | null): string {
  if (!value) return "Not synced yet";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }).format(new Date(value));
}

function sumKnown(values: Array<number | null>): number | null {
  const known = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

function tone(value: number | null): string {
  return value === null || value === 0 ? "text-muted" : value > 0 ? "text-green" : "text-red";
}

export function PerpsPerformanceSummary({
  snapshot,
  status,
  displayedNotional,
  onOpenTradeReview,
}: {
  snapshot: HyperliquidAccountSnapshot;
  status: HyperliquidSnapshotStatus | null;
  displayedNotional: number;
  onOpenTradeReview: () => void;
}) {
  const [payload, setPayload] = useState<PerformancePayload | null>(null);
  const [historyState, setHistoryState] = useState<"LOADING" | "READY" | "STALE" | "ERROR">("LOADING");

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch("/api/trade-review/performance", { cache: "no-store", signal: controller.signal });
        const result = await response.json() as PerformancePayload;
        if (!response.ok) throw new Error(result.error ?? "Performance history unavailable.");
        setPayload(result);
        setHistoryState(result.fillSyncStatus === "STALE" ? "STALE" : "READY");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setPayload(null);
        setHistoryState("ERROR");
      }
    };
    void load();
    return () => controller.abort();
  }, [snapshot.refreshedAt]);

  const performance = payload?.performance ?? null;
  const accountValue = snapshot.overview.accountValue;
  const openPnl = snapshot.overview.unrealizedPnl;
  const openPnlPct = accountValue > 0 ? openPnl / accountValue * 100 : null;
  const exposureMultiple = accountValue > 0 ? displayedNotional / accountValue : null;
  const maintenancePct = accountValue > 0 ? snapshot.overview.maintenanceMarginUsed / accountValue * 100 : null;
  const availablePct = accountValue > 0 && snapshot.overview.availableBalance !== null ? snapshot.overview.availableBalance / accountValue * 100 : null;
  const histories = useMemo(() => Object.values(snapshot.histories), [snapshot.histories]);
  const dayPnl = sumKnown(histories.map((history) => history.perpDayPnl));
  const monthPnl = sumKnown(histories.map((history) => history.perpMonthPnl));
  const syncedComplete = payload?.fillSyncStatus === "LIVE" && payload?.fillCoverage !== "PARTIAL_AVAILABLE_WINDOW";
  const performancePill = historyState === "LOADING" ? "Loading history" : historyState === "ERROR" ? "History unavailable" : historyState === "STALE" ? "History stale" : payload?.fillCoverage === "PARTIAL_AVAILABLE_WINDOW" ? "Partial fill window" : syncedComplete && performance?.sampleSize ? performance.sampleSize + " complete" : performance?.sampleSize ? performance.sampleSize + " stored" : "No complete history";
  const performancePillTone = historyState === "ERROR" || historyState === "STALE" ? "pill-red" : payload?.fillCoverage === "PARTIAL_AVAILABLE_WINDOW" ? "pill-amber" : syncedComplete && performance?.sampleSize ? "pill-cyan" : "pill-slate";
  const coverageNote = historyState === "STALE"
    ? "Fill sync failed. Showing the last stored closed-campaign record, which may be stale. Live account facts remain available."
    : payload?.fillCoverage === "PARTIAL_AVAILABLE_WINDOW"
      ? "Closed campaigns from a partial Hyperliquid fill window; net of recorded fees. Scratches are excluded from win rate."
      : syncedComplete && performance?.sampleSize
        ? "Complete closed campaigns from synced Hyperliquid fills; net of recorded fees. Scratches are excluded from win rate."
        : performance?.sampleSize
          ? "Closed campaigns from stored Hyperliquid fills; net of recorded fees. Scratches are excluded from win rate."
          : historyState === "ERROR"
            ? "Trade history could not be loaded. Live account facts remain available."
            : "Configure Hyperliquid and sync fills to calculate closed-campaign performance.";

  return <section className="perps-overview" aria-label="Perps account and performance overview">
    <div className="perps-overview-header">
      <div><span className="eyebrow">ACCOUNT &amp; PERFORMANCE</span><h2>Equity, capacity, and trading results</h2><p>Live account facts stay separate from reconstructed closed-campaign performance.</p></div>
      <span>Performance excludes incomplete campaign origins</span>
    </div>
    <div className="perps-overview-grid">
      <article className="perps-overview-card perps-account-card">
        <div className="perps-card-header"><div><span className="eyebrow">ACCOUNT EQUITY</span><h3>Account value</h3></div><span className={"pill " + (status === "LIVE" ? "pill-green" : "pill-amber")}>{status ?? "STALE"}</span></div>
        <strong className="perps-primary-value">{money(accountValue)}</strong>
        <div className="perps-open-pnl"><span>Open P&amp;L</span><strong className={tone(openPnl)}>{money(openPnl, true)}</strong><small>{percent(openPnlPct)} of AV</small></div>
        <dl className="perps-stat-grid">
          <div><dt>USDC balance</dt><dd>{money(snapshot.overview.usdcBalance)}</dd></div>
          <div><dt>Available balance</dt><dd>{money(snapshot.overview.availableBalance)}</dd></div>
          <div><dt>24H perp P&amp;L</dt><dd className={tone(dayPnl)}>{money(dayPnl, true)}</dd></div>
          <div><dt>30D perp P&amp;L</dt><dd className={tone(monthPnl)}>{money(monthPnl, true)}</dd></div>
        </dl>
      </article>

      <article className="perps-overview-card perps-capacity-card">
        <div className="perps-card-header"><div><span className="eyebrow">EXPOSURE &amp; CAPACITY</span><h3>Current deployment</h3></div><span className="pill pill-cyan">{snapshot.overview.openPositions} open</span></div>
        <strong className="perps-primary-value">{multiple(exposureMultiple)} AV</strong>
        <p className="perps-primary-caption">{money(displayedNotional)} gross notional across {snapshot.accounts.length} account{snapshot.accounts.length === 1 ? "" : "s"}</p>
        <div className="perps-capacity-meters">
          <div><span><b>Maintenance margin</b><small>{money(snapshot.overview.maintenanceMarginUsed)} · {percent(maintenancePct)} AV</small></span><i aria-hidden="true"><b className="amber" style={{ width: Math.min(100, Math.max(0, maintenancePct ?? 0)) + "%" }}/></i></div>
          <div><span><b>Available after maintenance</b><small>{money(snapshot.overview.availableBalance)} · {percent(availablePct)} AV</small></span><i aria-hidden="true"><b className="green" style={{ width: Math.min(100, Math.max(0, availablePct ?? 0)) + "%" }}/></i></div>
        </div>
      </article>

      <article className="perps-overview-card perps-performance-card">
        <div className="perps-card-header"><div><span className="eyebrow">CLOSED-CAMPAIGN PERFORMANCE</span><h3>Closed trading record</h3></div><span className={"pill " + performancePillTone}>{performancePill}</span></div>
        <div className="perps-performance-lead">
          <div><span>Win rate</span><strong>{percent(performance?.winRate === null || performance?.winRate === undefined ? null : performance.winRate * 100)}</strong><small>Wins divided by decisive campaigns</small></div>
          <div><span>Record</span><strong>{performance ? performance.wins + "W · " + performance.losses + "L" : "—"}</strong><small>{performance?.scratches ?? 0} scratches{performance?.excludedIncomplete ? " · " + performance.excludedIncomplete + " incomplete excluded" : ""}</small></div>
        </div>
        <dl className="perps-stat-grid performance">
          <div><dt>Net realized</dt><dd className={tone(performance?.netRealized ?? null)}>{money(performance?.netRealized ?? null, true)}</dd></div>
          <div><dt>Profit factor</dt><dd>{multiple(performance?.profitFactor ?? null)}</dd></div>
          <div><dt>Average outcome</dt><dd className={tone(performance?.averageOutcome ?? null)}>{money(performance?.averageOutcome ?? null, true)}</dd></div>
          <div><dt>Payoff ratio</dt><dd>{multiple(performance?.payoffRatio ?? null)}</dd></div>
        </dl>
        <p className="perps-performance-note">{coverageNote}</p>
        <div className="perps-performance-footer"><small>Fills updated: {date(payload?.lastSyncedAt ?? null)}</small><button type="button" className="text-button" onClick={onOpenTradeReview}>Open Trade Review →</button></div>
      </article>
    </div>
  </section>;
}
