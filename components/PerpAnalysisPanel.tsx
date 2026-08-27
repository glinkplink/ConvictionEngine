"use client";

import { useEffect, useState } from "react";
import type { PerpAnalysisPacket } from "@/data/perp-analysis";
import type { HyperliquidPosition } from "@/data/hyperliquid";

const money = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const number = (value: number | null | undefined, digits = 2) => value == null || !Number.isFinite(value) ? "—" : value.toFixed(digits);
const pct = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;

function OrderList({ label, orders }: { label: string; orders: PerpAnalysisPacket["orders"]["stopLosses"] }) {
  return <div className="perp-analysis-orders"><span>{label}</span>{orders.length === 0 ? <small>None returned</small> : orders.map(({ order, remainingPositionSizeAfter, distanceFromMarkPct }) => <small key={order.id}>{money(order.triggerPrice ?? order.limitPrice)} · {order.isPositionTpsl ? "position-wide" : `${number(order.size, 5)} size`} · {pct(distanceFromMarkPct)} from mark{remainingPositionSizeAfter === null ? "" : ` · ${number(remainingPositionSizeAfter, 5)} remaining`}</small>)}</div>;
}

function PacketContent({ packet }: { packet: PerpAnalysisPacket }) {
  const position = packet.position;
  return <>
    <section className="drawer-section"><span className="label">Position</span><dl className="metadata-grid"><div><dt>Mark / entry</dt><dd>{money(position.markPrice)} / {money(position.entryPrice)}</dd></div><div><dt>Size / notional</dt><dd>{number(position.size, 5)} / {money(position.positionValue)}</dd></div><div><dt>Unrealized P/L / ROE</dt><dd>{money(position.unrealizedPnl)} / {pct(position.returnOnEquity == null ? null : position.returnOnEquity * 100)}</dd></div><div><dt>Leverage / liquidation</dt><dd>{position.leverage == null ? "—" : `${number(position.leverage)}×`} / {money(position.liquidationPrice)}</dd></div><div><dt>Account value</dt><dd>{money(packet.portfolioContext.accountValue)}</dd></div><div><dt>Theme / theme risk</dt><dd>{packet.portfolioContext.theme} / {pct(packet.portfolioContext.themeRiskPct)}</dd></div></dl></section>
    <section className="drawer-section"><span className="label">Risk & orders</span><dl className="metadata-grid"><div><dt>Defined position risk</dt><dd>{money(packet.risk.maxPlannedRiskPnl)} / {pct(packet.risk.riskPctOfAccount)}</dd></div><div><dt>Giveback from mark</dt><dd>{money(packet.risk.givebackFromMark)} / {pct(packet.risk.givebackPctOfAccount)}</dd></div><div><dt>Campaign realized P/L</dt><dd>{money(packet.risk.campaign.realizedPnl)}</dd></div><div><dt>Portfolio risk</dt><dd>{pct(packet.portfolioContext.accountRiskPct)}</dd></div></dl><OrderList label="Stop losses" orders={packet.orders.stopLosses}/><OrderList label="Take profits" orders={packet.orders.takeProfits}/><OrderList label="Pending adds" orders={packet.orders.pendingAdds}/></section>
    <section className="drawer-section"><span className="label">Multi-timeframe structure</span><div className="perp-analysis-timeframes">{Object.entries(packet.timeframes).map(([interval, data]) => <article key={interval}><strong>{interval.toUpperCase()}</strong><span className={`pill ${data.summary.classification === "BULLISH" ? "pill-green" : data.summary.classification === "BEARISH" ? "pill-red" : "pill-gold"}`}>{data.summary.classification}</span><small>EMA20 {money(data.summary.ema20)} · {pct(data.summary.priceVsEma20Pct)}</small><small>EMA50 {money(data.summary.ema50)} · {pct(data.summary.priceVsEma50Pct)}</small><small>RSI {number(data.summary.rsi14, 0)} · ATR {money(data.summary.atr14)}</small><small>Volume {number(data.summary.volumeVsAverage, 1)}× avg</small><small>Swing {money(data.summary.swingLow)}–{money(data.summary.swingHigh)}</small></article>)}</div></section>
    <details className="documentation"><summary><div><span className="eyebrow">DEBUGGING</span><h2>Raw Analysis Packet</h2></div><b>＋</b></summary><pre className="perp-analysis-raw">{JSON.stringify(packet, null, 2)}</pre></details>
  </>;
}

export function PerpAnalysisPanel({ position, onClose }: { position: HyperliquidPosition; onClose: () => void }) {
  const [packet, setPacket] = useState<PerpAnalysisPacket | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/perps/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ coin: position.coin, positionId: position.id }), signal: controller.signal })
      .then(async (response) => { const body = await response.json() as PerpAnalysisPacket & { error?: string }; if (!response.ok) throw new Error(body.error ?? "Unable to assemble analysis."); return body; })
      .then(setPacket)
      .catch((cause) => { if (cause.name !== "AbortError") setError(cause instanceof Error ? cause.message : "Unable to assemble analysis."); });
    return () => controller.abort();
  }, [position.coin, position.id]);
  return <div className="drawer-backdrop" onMouseDown={onClose} role="presentation"><aside className="drawer hyperliquid-drawer perp-analysis-drawer" onMouseDown={(event) => event.stopPropagation()} aria-label={`${position.displaySymbol} analysis packet`}><button className="drawer-close" onClick={onClose} aria-label="Close analysis packet">×</button><span className="eyebrow">READ-ONLY ANALYSIS PACKET · V1</span><h2>{position.displaySymbol} · {position.side}</h2><p className="drawer-intro">Gathering deterministic Hyperliquid market and CE position facts. No LLM or trading capability is used.</p>{!packet && !error && <div className="empty-state"><h2>Gathering market context…</h2><p>Loading recent candles across four timeframes.</p></div>}{error && <div className="refresh-message error"><strong>Analysis unavailable.</strong> {error}</div>}{packet && <PacketContent packet={packet}/>}</aside></div>;
}
