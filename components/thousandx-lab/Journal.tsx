"use client";

import { useState } from "react";

const EVENT_LABELS: Record<string, string> = {
  ARM: "Armed",
  INSTRUCTION: "Instruction recorded",
  OPERATOR_REPORT: "Operator report",
  OPERATOR_STATEMENT: "Operator statement",
  DRAFT: "Draft saved",
  ENRICHMENT: "Notes saved",
  LATE_ENRICHMENT: "Late notes, not applied",
  PROTECTION_ACK: "Protection acknowledged",
  RECOVERY_ACK: "Recovery acknowledged",
  MANAGEMENT_REVIEW: "Review imported",
  SNAPSHOT_FAILED: "Market read failed",
};

function when(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unknown";
  return date.toLocaleString();
}

export function Journal({ events, violations, status, error, onReview, onReviewError, onCashflow, onAck, busy }: {
  events: Array<{ id: string; kind: string; createdAt: string }>;
  violations: Array<{ id: string; rule: string; detail: string }>;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  onReview: (value: unknown) => void;
  onReviewError: (message: string) => void;
  onCashflow: (amount: number) => void;
  onAck: (kind: "protection" | "recovery") => void;
  busy: boolean;
}) {
  const [reviewText, setReviewText] = useState("");
  const [amount, setAmount] = useState("");
  const [parseError, setParseError] = useState("");
  const parsedAmount = Number(amount);
  return (
    <section className="panel lab1000x-panel">
      <span className="label">Journal</span>
      <h2>Events, reviews, and violations</h2>
      <p>Imported reviews are stored and never executed. A reserve transfer and an acknowledgement are records. They do not send funds or lower a locked milestone.</p>
      <div className="lab1000x-actions">
        <label>Reserve amount<input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" /></label>
        <button type="button" disabled={busy || !(parsedAmount > 0)} onClick={() => onCashflow(parsedAmount)}>Record reserve transfer</button>
        <button type="button" disabled={busy} onClick={() => onAck("protection")}>Acknowledge protection</button>
        <button type="button" disabled={busy} onClick={() => onAck("recovery")}>Acknowledge recovery</button>
      </div>
      <textarea className="lab1000x-json" value={reviewText} onChange={(event) => setReviewText(event.target.value)} placeholder="Manager review JSON" />
      <button type="button" disabled={busy} onClick={() => {
        const text = reviewText.trim();
        if (!text) return;
        try {
          onReview(JSON.parse(text) as unknown);
          setParseError("");
        } catch {
          const message = "That review is not valid JSON.";
          setParseError(message);
          onReviewError(message);
        }
      }}>Import review JSON</button>
      {parseError && <p className="text-amber">{parseError}</p>}
      {status === "loading" && <p>Loading the journal for this book.</p>}
      {status === "error" && <p className="text-amber">{error ?? "The journal did not load."}</p>}
      <ul>{events.map((event) => <li key={event.id}>{when(event.createdAt)} · {EVENT_LABELS[event.kind] ?? "Recorded event"}</li>)}</ul>
      {violations.length > 0 && <ul>{violations.map((item) => <li key={item.id}>{item.detail}</li>)}</ul>}
    </section>
  );
}
