"use client";

import type { LabDecisionView } from "@/data/thousandx-lab";
import { CONFIRMATION_REQUIRED_FALLBACK, type PlanningResult } from "@/engine/thousandx-lab/planning";
import { tradeIdeaPresentation } from "./trade-idea-presentation";

function price(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "Unknown" : value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function Chart({ planning, entryLabel, invalidationLabel }: { planning: PlanningResult; entryLabel: string; invalidationLabel: string }) {
  const candidate = planning.candidate;
  if (!candidate || !planning.candles.length) return null;
  const values = planning.candles.flatMap((bar) => [bar.high, bar.low]).concat([candidate.entry, candidate.stop, candidate.obstacle ?? candidate.entry]);
  const hi = Math.max(...values);
  const lo = Math.min(...values);
  const scale = (value: number) => 12 + (hi - value) / Math.max(hi - lo, 0.000001) * 156;
  const width = 320;
  const candleWidth = Math.max(3, Math.floor((width - 16) / planning.candles.length) - 2);
  return <svg className="lab1000x-chart" viewBox="0 0 320 180" role="img" aria-label="Four-hour entry within a twelve-hour location">
    {planning.candles.map((bar, index) => {
      const x = 8 + index * ((width - 16) / planning.candles.length);
      const up = bar.close >= bar.open;
      return <g key={bar.timeMs}><line x1={x + candleWidth / 2} x2={x + candleWidth / 2} y1={scale(bar.high)} y2={scale(bar.low)} className={up ? "lab1000x-candle-up" : "lab1000x-candle-down"} /><rect x={x} y={scale(Math.max(bar.open, bar.close))} width={candleWidth} height={Math.max(1, Math.abs(scale(bar.open) - scale(bar.close)))} className={up ? "lab1000x-candle-up" : "lab1000x-candle-down"} /></g>;
    })}
    {[{ label: entryLabel, value: candidate.entry, cls: "entry" }, { label: invalidationLabel, value: candidate.stop, cls: "stop" }, ...(candidate.obstacle === null ? [] : [{ label: "Obstacle", value: candidate.obstacle, cls: "target" }])].map((level) => <g key={level.label}><line x1="0" x2="320" y1={scale(level.value)} y2={scale(level.value)} className={`lab1000x-level-${level.cls}`} /><text x="4" y={scale(level.value) - 3}>{level.label} {price(level.value)}</text></g>)}
  </svg>;
}

export function TradeIdea({ planning, view }: { planning: PlanningResult | null; view: LabDecisionView | null }) {
  if (!planning) return null;
  const candidate = planning.candidate;
  const presentation = tradeIdeaPresentation(planning);
  return <section className="panel lab1000x-panel lab1000x-trade-idea">
    <span className="label">Multi-timeframe resting order</span>
    <h2>{presentation.headline}</h2>
    <p className={planning.tradeIdea === "VALID" ? "text-green" : "text-amber"}>{planning.tradeIdea === "VALID" ? "Measured resting order" : "No candidate"} · {planning.evidenceQuality} evidence</p>
    <dl className="lab1000x-metrics">{planning.timeframes.map((frame) => <div key={frame.timeframe}><dt>{frame.timeframe}</dt><dd>{frame.state}</dd></div>)}</dl>
    <p><strong>Placement:</strong> {planning.placementReason}</p>
    <p><strong>Captured snapshot mark:</strong> {price(planning.snapshotMark)} · <strong>Observed:</strong> {planning.snapshotAsOf ?? "UNKNOWN"}</p>
    {candidate && <>
      <p>{candidate.proposal?.thesis ?? `Measured ${candidate.id} structure remains conditional until the stated event completes.`}</p>
      <p className={planning.tradeIdea === "VALID" ? "text-amber" : "text-amber"}>{presentation.caution}</p>
      <Chart planning={planning} entryLabel={presentation.chartLevelLabel} invalidationLabel={presentation.chartInvalidationLabel} />
      <dl className="lab1000x-metrics">
        <div><dt>{presentation.levelLabel}</dt><dd>{price(candidate.entry)}</dd></div><div><dt>{presentation.chartInvalidationLabel}</dt><dd>{price(candidate.stop)}</dd></div>
        <div><dt>Take profit 1 / 2</dt><dd>{price(candidate.proposal?.targets[0]?.price ?? null)} / {price(candidate.proposal?.targets[1]?.price ?? null)}</dd></div>
        <div><dt>Future level versus captured mark</dt><dd>{candidate.entryDistance === null ? "UNKNOWN" : `Future level is ${price(candidate.entryDistance.amount)} ${candidate.entryDistance.direction === "at" ? "at the" : `${candidate.entryDistance.direction} the`} captured mark.`}</dd></div>
        {presentation.showAuthorizationMetrics && <div><dt>Nearest obstacle</dt><dd>{price(candidate.obstacle)}{candidate.obstacleR === null ? "" : ` · ${candidate.obstacleR.toFixed(2)}R gross`}</dd></div>}
        <div><dt>Next action</dt><dd>{presentation.nextAction || CONFIRMATION_REQUIRED_FALLBACK}</dd></div>
        {presentation.showAuthorizationMetrics && <><div><dt>Quantity / notional</dt><dd>{view?.quantityStatus === "planned" ? `${view.quantities.join(", ")} / ${view.entryPrices.reduce((sum, entry, index) => sum + entry * (view.quantities[index] ?? 0), 0).toFixed(2)}` : "Not sized"}</dd></div><div><dt>Dollar risk</dt><dd>{view?.dollarRisk ?? "Not sized"}</dd></div>
        <div><dt>Margin / leverage</dt><dd>{view?.marginRequired === null || view?.marginRequired === undefined ? "Not sized" : `${view.marginRequired} / ${view.leverage}x`}</dd></div><div><dt>Binding constraint</dt><dd>{view?.bindingConstraint ?? "Campaign dollar-risk ceiling"}</dd></div></>}
      </dl>
      <p><strong>Why this location:</strong> {candidate.entryReason}</p>
      <p><strong>Cancellation:</strong> {candidate.cancellation.join("; ")}.</p>
      {planning.alternatives.length > 0 && <details><summary>Alternative measured candidate</summary><p>Entry {price(planning.alternatives[0].entry)}, stop {price(planning.alternatives[0].stop)}.</p></details>}
    </>}
    {planning.rejected.length > 0 && <p>Why no plan: {planning.rejected.join("; ")}.</p>}
  </section>;
}
