"use client";

import { useEffect, useState } from "react";
import type { PerpAnalysisPacket } from "@/data/perp-analysis";
import type { LlmDisagreement, PerpLlmResult } from "@/data/perp-llm-analysis";
import type { HyperliquidPosition } from "@/data/hyperliquid";
import { formatOrderChipPrice, isWholePositionOrder } from "@/lib/hyperliquid-order-classify";

const money = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const number = (value: number | null | undefined, digits = 2) => value == null || !Number.isFinite(value) ? "—" : value.toFixed(digits);
const pct = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
const clock = (iso: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(iso));

const VERDICT_PILL = { ADD: "pill-green", HOLD: "pill-cyan", REDUCE: "pill-orange", EXIT: "pill-red", WAIT: "pill-gold" } as const;

function OrderList({ label, orders, warning }: { label: string; orders: PerpAnalysisPacket["orders"]["stopLosses"]; warning?: string | null }) {
  return <div className="perp-analysis-orders">
    <span>{label}</span>
    {warning && <small>{warning}</small>}
    {orders.length === 0 && !warning && <small>None returned</small>}
    {orders.map(({ order, remainingPositionSizeAfter, distanceFromMarkPct }) => (
      <small key={order.id}>
        {money(formatOrderChipPrice(order))} · {isWholePositionOrder(order) ? "position-wide" : `${number(order.size, 5)} size`} · {pct(distanceFromMarkPct)} from mark
        {remainingPositionSizeAfter === null ? "" : ` · ${number(remainingPositionSizeAfter, 5)} remaining`}
      </small>
    ))}
  </div>;
}

function Disagreement({ items, topic }: { items: LlmDisagreement[]; topic: string }) {
  const item = items.find((entry) => entry.topic === topic);
  if (!item) return null;
  return <p className="perp-analysis-disagree">CE {item.topic}: {item.ce} · LLM: {item.llm}</p>;
}

function PacketContent({ packet }: { packet: PerpAnalysisPacket }) {
  const position = packet.position;
  return <>
    <section className="drawer-section"><span className="label">Position</span><dl className="metadata-grid"><div><dt>Mark / entry</dt><dd>{money(position.markPrice)} / {money(position.entryPrice)}</dd></div><div><dt>Size / notional</dt><dd>{number(position.size, 5)} / {money(position.positionValue)}</dd></div><div><dt>Unrealized P/L / ROE</dt><dd>{money(position.unrealizedPnl)} / {pct(position.returnOnEquity == null ? null : position.returnOnEquity * 100)}</dd></div><div><dt>Leverage / liquidation</dt><dd>{position.leverage == null ? "—" : `${number(position.leverage)}×`} / {money(position.liquidationPrice)}</dd></div><div><dt>Account value</dt><dd>{money(packet.portfolioContext.accountValue)}</dd></div><div><dt>Theme / theme risk</dt><dd>{packet.portfolioContext.theme} / {pct(packet.portfolioContext.themeRiskPct)}</dd></div></dl></section>
    <section className="drawer-section"><span className="label">Risk & orders</span><dl className="metadata-grid"><div><dt>Defined position risk</dt><dd>{money(packet.risk.maxPlannedRiskPnl)} / {pct(packet.risk.riskPctOfAccount)}</dd></div><div><dt>Giveback from mark</dt><dd>{money(packet.risk.givebackFromMark)} / {pct(packet.risk.givebackPctOfAccount)}</dd></div><div><dt>Campaign realized P/L</dt><dd>{money(packet.risk.campaign.realizedPnl)}</dd></div><div><dt>Portfolio risk</dt><dd>{pct(packet.portfolioContext.accountRiskPct)}</dd></div></dl>
      <OrderList label="Stop losses" orders={packet.orders.stopLosses} />
      <OrderList label="Take profits" orders={packet.orders.takeProfits} warning={packet.takeProfitPath.coverageDataQualityWarning} />
      <OrderList label="Pending adds" orders={packet.orders.pendingAdds} />
    </section>
    <section className="drawer-section"><span className="label">Multi-timeframe structure</span><div className="perp-analysis-timeframes">{Object.entries(packet.timeframes).map(([interval, data]) => <article key={interval}><strong>{interval.toUpperCase()}</strong><span className={`pill ${data.summary.classification === "BULLISH" ? "pill-green" : data.summary.classification === "BEARISH" ? "pill-red" : "pill-gold"}`}>{data.summary.classification}</span><small>EMA20 {money(data.summary.ema20)} · {pct(data.summary.priceVsEma20Pct)}</small><small>EMA50 {money(data.summary.ema50)} · {pct(data.summary.priceVsEma50Pct)}</small><small>RSI {number(data.summary.rsi14, 0)} · ATR {money(data.summary.atr14)}</small><small>Volume {number(data.summary.volumeVsAverage, 1)}× avg</small><small>Swing {money(data.summary.swingLow)}–{money(data.summary.swingHigh)}</small></article>)}</div></section>
  </>;
}

function LlmContent({ result }: { result: PerpLlmResult }) {
  const analysis = result.analysis;
  const add = analysis.addZone;
  return <>
    <section className="drawer-section perp-llm-verdict">
      <span className="label">Verdict</span>
      <div className="perp-llm-verdict-row">
        <span className={`pill ${VERDICT_PILL[analysis.verdict]}`}>{analysis.verdict}</span>
        <span className="pill pill-slate">{analysis.confidence}</span>
      </div>
      <p className="perp-llm-setup">{analysis.setup}</p>
    </section>
    <section className="drawer-section"><span className="label">Why</span><p>{analysis.thesis}</p></section>
    <section className="drawer-section">
      <span className="label">Timeframe alignment</span>
      <div className="perp-analysis-timeframes perp-llm-timeframes">
        {([["1D", analysis.timeframeAlignment.daily, "1D"], ["4H", analysis.timeframeAlignment.fourHour, "4H"], ["1H", analysis.timeframeAlignment.oneHour, "1H"], ["15m", analysis.timeframeAlignment.fifteenMinute, "15m"]] as const).map(([label, text, topic]) => (
          <article key={label}><strong>{label}</strong><small>{text}</small><Disagreement items={result.disagreements} topic={topic}/></article>
        ))}
      </div>
    </section>
    <section className="drawer-section">
      <span className="label">Trade construction</span>
      <dl className="metadata-grid perp-llm-construction">
        <div><dt>Entry</dt><dd>{analysis.entryAssessment}</dd></div>
        <div><dt>Stop</dt><dd>{analysis.stopAssessment}</dd></div>
        <div><dt>Take profits</dt><dd>{analysis.takeProfitAssessment}</dd></div>
        <div><dt>Risk</dt><dd>{analysis.riskAssessment}<Disagreement items={result.disagreements} topic="risk"/></dd></div>
      </dl>
    </section>
    <section className="drawer-section perp-llm-bear"><span className="label">Strongest bear case</span><p>{analysis.strongestBearCase}</p></section>
    <section className="drawer-section"><span className="label">Invalidation</span><p>{analysis.invalidation}</p></section>
    <section className="drawer-section">
      <span className="label">Suggested action</span>
      <p>{analysis.suggestedAction}</p>
      {(add.low != null || add.high != null || add.rationale) && <p className="perp-llm-add">Add zone {add.low == null ? "—" : money(add.low)}–{add.high == null ? "—" : money(add.high)}{add.rationale ? ` · ${add.rationale}` : ""}</p>}
    </section>
    {analysis.warnings.length > 0 && <section className="drawer-section"><span className="label">Warnings</span><ul className="perp-llm-list">{analysis.warnings.map((item) => <li key={item}>{item}</li>)}</ul></section>}
    {analysis.dataLimitations.length > 0 && <section className="drawer-section"><span className="label">Data limitations</span><ul className="perp-llm-list">{analysis.dataLimitations.map((item) => <li key={item}>{item}</li>)}</ul></section>}
  </>;
}

type PanelView = "llm" | "deterministic" | "raw";

export function PerpAnalysisPanel({ position, onClose }: { position: HyperliquidPosition; onClose: () => void }) {
  const [packet, setPacket] = useState<PerpAnalysisPacket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [llm, setLlm] = useState<PerpLlmResult | null>(null);
  const [llmError, setLlmError] = useState<string | null>(null);
  const [llmLoading, setLlmLoading] = useState(true);
  const [view, setView] = useState<PanelView>("llm");

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/perps/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ coin: position.coin, positionId: position.id }), signal: controller.signal })
      .then(async (response) => { const body = await response.json() as PerpAnalysisPacket & { error?: string }; if (!response.ok) throw new Error(body.error ?? "Unable to assemble analysis."); return body; })
      .then(setPacket)
      .catch((cause) => { if (cause.name !== "AbortError") setError(cause instanceof Error ? cause.message : "Unable to assemble analysis."); });
    void requestLlm(false, controller.signal);
    return () => controller.abort();

    async function requestLlm(refresh: boolean, signal: AbortSignal) {
      setLlmLoading(true);
      setLlmError(null);
      try {
        const response = await fetch("/api/perps/analyze/llm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ coin: position.coin, positionId: position.id, refresh }), signal });
        const body = await response.json() as PerpLlmResult & { error?: string };
        if (!response.ok) throw new Error(body.error ?? "Unable to complete LLM analysis.");
        setLlm(body);
      } catch (cause) {
        if ((cause as { name?: string }).name !== "AbortError") setLlmError(cause instanceof Error ? cause.message : "Unable to complete LLM analysis.");
      } finally {
        if (!signal.aborted) setLlmLoading(false);
      }
    }
  }, [position.coin, position.id]);

  function refreshAnalysis() {
    if (llmLoading) return;
    const controller = new AbortController();
    setLlmLoading(true);
    setLlmError(null);
    void fetch("/api/perps/analyze/llm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ coin: position.coin, positionId: position.id, refresh: true }), signal: controller.signal })
      .then(async (response) => { const body = await response.json() as PerpLlmResult & { error?: string }; if (!response.ok) throw new Error(body.error ?? "Unable to complete LLM analysis."); return body; })
      .then(setLlm)
      .catch((cause) => { if (cause.name !== "AbortError") setLlmError(cause instanceof Error ? cause.message : "Unable to complete LLM analysis."); })
      .finally(() => setLlmLoading(false));
  }

  return <div className="drawer-backdrop" onMouseDown={onClose} role="presentation">
    <aside className="drawer hyperliquid-drawer perp-analysis-drawer" onMouseDown={(event) => event.stopPropagation()} aria-label={`${position.displaySymbol} LLM analysis`}>
      <button className="drawer-close" onClick={onClose} aria-label="Close analysis">×</button>
      <span className="eyebrow">{position.displaySymbol} — LLM ANALYSIS</span>
      <h2>{llm ? llm.analysis.verdict : position.side}</h2>
      <p className="drawer-intro">{llm ? llm.analysis.setup : "Read-only trade-management analysis. Codex cannot place or change orders."}</p>
      {llm && <p className="perp-llm-meta">{llm.modelLabel}<span>{llm.source === "cached" ? "Cached analysis" : "Fresh analysis"} · {clock(llm.analyzedAt)}</span></p>}
      <div className="perp-analysis-toolbar">
        <div className="perp-analysis-tabs" role="tablist" aria-label="Analysis views">
          {([["llm", "LLM Analysis"], ["deterministic", "Deterministic Data"], ["raw", "Raw Packet"]] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={view === id} className={view === id ? "is-active" : ""} onClick={() => setView(id)}>{label}</button>
          ))}
        </div>
        <button className="perp-analysis-refresh" type="button" disabled={llmLoading} onClick={refreshAnalysis}>{llmLoading ? "Analyzing…" : "Refresh Analysis"}</button>
      </div>
      {view === "llm" && llmLoading && !llm && <div className="empty-state"><h2>Asking Codex…</h2><p>Using the local ChatGPT-authenticated Codex CLI. The rest of Perps stays usable.</p></div>}
      {view === "llm" && llmError && <div className="refresh-message error"><strong>LLM analysis unavailable.</strong> {llmError}</div>}
      {view === "llm" && llm && <LlmContent result={llm}/>}
      {view === "deterministic" && !packet && !error && <div className="empty-state"><h2>Gathering market context…</h2><p>Loading recent candles across four timeframes.</p></div>}
      {view === "deterministic" && error && <div className="refresh-message error"><strong>Analysis unavailable.</strong> {error}</div>}
      {view === "deterministic" && packet && <PacketContent packet={packet}/>}
      {view === "raw" && packet && <details className="documentation" open><summary><div><span className="eyebrow">DEBUGGING</span><h2>Raw Analysis Packet</h2></div><b>＋</b></summary><pre className="perp-analysis-raw">{JSON.stringify(packet, null, 2)}</pre></details>}
      {view === "raw" && !packet && !error && <div className="empty-state"><h2>Gathering market context…</h2><p>Loading the V1 analysis packet.</p></div>}
      {view === "raw" && error && <div className="refresh-message error"><strong>Analysis unavailable.</strong> {error}</div>}
    </aside>
  </div>;
}
