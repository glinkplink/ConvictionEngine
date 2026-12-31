"use client";

import { useRef, useState } from "react";
import { campaignStateLabel, type LabCampaign } from "@/data/thousandx-lab";
import { explicitFinite, reduceSubmission, type PendingReduce } from "@/lib/thousandx-lab/campaign-report";

export type CampaignAction = {
  action: "cancel" | "reduce" | "close" | "tighten";
  phase: "instruction" | "operator-report";
  outcome?: "unfilled" | "stopped" | "closed";
  reduceFraction?: number;
  realizedPnl?: number;
  newStop?: number;
  reportId?: string;
};

export function CampaignPanel({ campaign, paper, busy, onAct }: {
  campaign: LabCampaign | null;
  paper: boolean;
  busy: boolean;
  onAct: (action: CampaignAction) => Promise<{ uncertain?: boolean } | void>;
}) {
  const [closePnl, setClosePnl] = useState("");
  const [reducePnl, setReducePnl] = useState("");
  const [fraction, setFraction] = useState("0.5");
  const [stop, setStop] = useState("");
  const [closeOutcome, setCloseOutcome] = useState<"stopped" | "closed">("stopped");
  const pendingReduce = useRef<PendingReduce | null>(null);
  if (!campaign || campaign.state === "CLOSED" || campaign.state === "CANCELLED") return null;
  const manageable = campaign.state === "ARMED" || campaign.state === "MANAGING" || campaign.state === "HALTED";
  const closeValue = explicitFinite(closePnl);
  const reduceValue = explicitFinite(reducePnl);
  const fractionValue = explicitFinite(fraction);
  const reduceReady = reduceValue !== null && fractionValue !== null && fractionValue > 0 && fractionValue <= 1;
  const stopValue = explicitFinite(stop);
  async function submitReduce() {
    const next = reduceSubmission(pendingReduce.current, reducePnl, fraction, () => crypto.randomUUID());
    if (!next) return;
    pendingReduce.current = next.pending;
    const result = await onAct({ action: "reduce", phase: "operator-report", reduceFraction: next.reduceFraction, realizedPnl: next.realizedPnl, reportId: next.pending.reportId });
    if (!result?.uncertain) pendingReduce.current = null;
  }
  return (
    <section className="panel lab1000x-panel">
      <span className="label">Campaign</span>
      <h2>{campaignStateLabel(campaign.state)} · {campaign.displaySymbol}</h2>
      <p>{paper ? "A paper report updates this book. An instruction is only a note. It does not free a slot." : "This is a live read. An instruction is only a note. It does not free a slot or change the venue."}</p>
      {paper && (
        <div className="lab1000x-actions">
          <button type="button" disabled={busy} onClick={() => void onAct({ action: "cancel", phase: "operator-report", outcome: "unfilled" })}>Cancel unfilled and free the slot</button>
          {manageable && (
            <>
              <label>Total campaign P&L<input value={closePnl} onChange={(event) => setClosePnl(event.target.value)} inputMode="decimal" /></label>
              <p>This is the whole campaign result. Equity changes by this total minus any reduction P&L already posted.</p>
              <label>Close as<select value={closeOutcome} onChange={(event) => setCloseOutcome(event.target.value as "stopped" | "closed")}><option value="stopped">Stopped</option><option value="closed">Closed</option></select></label>
              <button type="button" disabled={busy || closeValue === null} onClick={() => void onAct({ action: "close", phase: "operator-report", outcome: closeOutcome, realizedPnl: closeValue ?? undefined })}>Record close and free the slot</button>
              <label>Reduction P&L<input value={reducePnl} onChange={(event) => setReducePnl(event.target.value)} inputMode="decimal" /></label>
              <p>This is only the P&amp;L from this reduction. It is added to equity now. It is not the campaign total.</p>
              <label>Reduce fraction<input value={fraction} onChange={(event) => setFraction(event.target.value)} inputMode="decimal" /></label>
              <button type="button" disabled={busy || reduceReady === null} onClick={() => void submitReduce()}>Record reduce</button>
              <label>Tighter stop<input value={stop} onChange={(event) => setStop(event.target.value)} inputMode="decimal" /></label>
              <button type="button" disabled={busy || stopValue === null} onClick={() => void onAct({ action: "tighten", phase: "operator-report", newStop: stopValue ?? undefined })}>Record tighter stop</button>
            </>
          )}
        </div>
      )}
      <div className="lab1000x-actions">
        <button type="button" disabled={busy} onClick={() => void onAct({ action: "cancel", phase: "instruction" })}>Record a cancel instruction</button>
        {manageable && <button type="button" disabled={busy} onClick={() => void onAct({ action: "close", phase: "instruction" })}>Record a close instruction</button>}
      </div>
    </section>
  );
}
