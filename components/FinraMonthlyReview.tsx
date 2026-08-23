"use client";

import { useState } from "react";
import type { Snapshot } from "@/data/canonical";
import {
  FINRA_MARGIN_STATISTICS_URL,
  equityStructureBreakPresent,
  evaluateSignal1,
  expectedFinraReferenceMonth,
  finraWorkflowState,
  nextFinraReviewDate,
  toSignal1ManualEntry,
  type FinraMonthlyFacts,
} from "@/engine/runnable-leverage";
import { normalizeManualEvidence, type EquityLocationObservation, type ManualEvidenceEntry } from "@/manual-evidence/model";

function Pill({ children, tone }: { children: React.ReactNode; tone?: string }) {
  return <span className={`pill pill-${tone ?? "cyan"}`}>{children}</span>;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function parseTrillions(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed * 1e12 : Number.NaN;
}

function optionalTrillions(value: string) {
  return value.trim() === "" ? null : parseTrillions(value);
}

function parseNumber(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function locationDraft(symbol: "QQQ" | "SPY", close: string, high: string, sourceUrl: string, observedAt: string): EquityLocationObservation | null {
  if (![close, high, sourceUrl, observedAt].some((value) => value.trim())) return null;
  return {
    symbol,
    close: parseNumber(close),
    sixMonthHigh: parseNumber(high),
    sourceUrl,
    observedAt,
  };
}

type FormState = {
  referenceMonth: string;
  debitTrillions: string;
  priorYearTrillions: string;
  priorMonthTrillions: string;
  twoMonthsPriorTrillions: string;
  sourceUrl: string;
  sourceDate: string;
  qqqClose: string;
  qqqHigh: string;
  qqqSourceUrl: string;
  qqqObservedAt: string;
  spyClose: string;
  spyHigh: string;
  spySourceUrl: string;
  spyObservedAt: string;
  checkedDate: string;
  reviewDate: string;
  verificationStatus: ManualEvidenceEntry["verificationStatus"];
  notes: string;
};

function defaultForm(): FormState {
  const now = new Date().toISOString();
  const referenceMonth = expectedFinraReferenceMonth(now);
  return {
    referenceMonth,
    debitTrillions: "",
    priorYearTrillions: "",
    priorMonthTrillions: "",
    twoMonthsPriorTrillions: "",
    sourceUrl: FINRA_MARGIN_STATISTICS_URL,
    sourceDate: today(),
    qqqClose: "",
    qqqHigh: "",
    qqqSourceUrl: "",
    qqqObservedAt: today(),
    spyClose: "",
    spyHigh: "",
    spySourceUrl: "",
    spyObservedAt: today(),
    checkedDate: today(),
    reviewDate: nextFinraReviewDate(referenceMonth, now),
    verificationStatus: "DRAFT",
    notes: "",
  };
}

function factsFromForm(form: FormState): FinraMonthlyFacts {
  return {
    referenceMonth: form.referenceMonth,
    debitBalanceUsd: parseTrillions(form.debitTrillions),
    priorYearDebitBalanceUsd: parseTrillions(form.priorYearTrillions),
    priorMonthDebitBalanceUsd: optionalTrillions(form.priorMonthTrillions),
    twoMonthsPriorDebitBalanceUsd: optionalTrillions(form.twoMonthsPriorTrillions),
    sourceUrl: form.sourceUrl,
    sourceDate: form.sourceDate,
    qqq: locationDraft("QQQ", form.qqqClose, form.qqqHigh, form.qqqSourceUrl, form.qqqObservedAt),
    spy: locationDraft("SPY", form.spyClose, form.spyHigh, form.spySourceUrl, form.spyObservedAt),
  };
}

export function FinraMonthlyReview({
  snapshot,
  entries,
  setEntries,
}: {
  snapshot: Snapshot;
  entries: ManualEvidenceEntry[];
  setEntries: (entries: ManualEvidenceEntry[]) => void;
}) {
  const [form, setForm] = useState<FormState>(defaultForm);
  const now = `${today()}T20:00:00.000Z`;
  const workflow = finraWorkflowState({ now, snapshot, entries });
  const equityBreak = equityStructureBreakPresent(snapshot, snapshot.snapshot_at || now);
  const preview = evaluateSignal1({
    facts: factsFromForm(form),
    now,
    equityStructureBreakPresent: equityBreak,
    verificationStatus: form.verificationStatus,
    evidenceStatus: "CURRENT",
  });

  const set = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const facts = factsFromForm(form);
    const evaluation = evaluateSignal1({
      facts,
      now: new Date().toISOString(),
      equityStructureBreakPresent: equityBreak,
      verificationStatus: form.verificationStatus,
      evidenceStatus: "CURRENT",
    });
    const entry = toSignal1ManualEntry(facts, {
      id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
      checkedDate: form.checkedDate,
      reviewDate: form.reviewDate,
      verificationStatus: form.verificationStatus,
      evidenceStatus: "CURRENT",
      evaluation,
      notes: form.notes,
    });
    normalizeManualEvidence(entry);
    setEntries([entry, ...entries]);
    setForm(defaultForm());
  };

  return (
    <details className="input-panel manual-inbox finra-review" open>
      <summary>
        <div>
          <span className="eyebrow">SIGNAL 1 · RUNNABLE LEVERAGE</span>
          <h2>FINRA monthly review</h2>
        </div>
        <div className="summary-actions"><Pill>Monthly human check</Pill><b>＋</b></div>
      </summary>
      <div className="manual-body">
        <p className="section-intro">Official source: <a href={FINRA_MARGIN_STATISTICS_URL} target="_blank" rel="noreferrer">FINRA Margin Statistics ↗</a>. Cadence is monthly; FINRA usually publishes in the third week after month-end. Record the published debit value and the QQQ/SPY levels you actually checked. The engine labels WATCH; a human cannot type CLEAR.</p>
        <div className="finra-workflow">
          <article className={workflow.monthlyReviewDue ? "active" : ""}>
            <span>Cadence</span>
            <strong>{workflow.monthlyReviewDue ? "FINRA monthly review due" : "FINRA monthly review current"}</strong>
            <p>Expected reference month {expectedFinraReferenceMonth(now)}.</p>
          </article>
          <article className={workflow.awaitingVerification ? "active" : ""}>
            <span>Inbox</span>
            <strong>{workflow.awaitingVerification ? "awaiting verification" : "No draft waiting"}</strong>
            <p>Draft Signal 1 facts stay out of the snapshot until verified.</p>
          </article>
          <article className={workflow.appliedOnNextManualRefresh ? "active" : ""}>
            <span>Snapshot</span>
            <strong>{workflow.appliedOnNextManualRefresh ? "applied on next manual refresh" : "No verified facts waiting"}</strong>
            <p>Verified FINRA facts change the snapshot only after a manual refresh.</p>
          </article>
        </div>
        <form className="evidence-form" onSubmit={add}>
          <label><span>Reference month</span><input type="month" required value={form.referenceMonth} onChange={(event) => set({ referenceMonth: event.target.value, reviewDate: nextFinraReviewDate(event.target.value, now) || form.reviewDate })} /></label>
          <label><span>Published debit balances (trillions USD)</span><input required inputMode="decimal" value={form.debitTrillions} onChange={(event) => set({ debitTrillions: event.target.value })} placeholder="1.502" /></label>
          <label><span>Prior-year comparable (trillions USD)</span><input required inputMode="decimal" value={form.priorYearTrillions} onChange={(event) => set({ priorYearTrillions: event.target.value })} placeholder="1.008" /></label>
          <label><span>Calculated YoY</span><input readOnly value={preview.yoyChange === null ? "Incomplete" : `${(preview.yoyChange * 100).toFixed(1)}%`} /></label>
          <label><span>Prior-month debit (trillions USD)</span><input inputMode="decimal" value={form.priorMonthTrillions} onChange={(event) => set({ priorMonthTrillions: event.target.value })} placeholder="optional for two-month decline" /></label>
          <label><span>Two-months-prior debit (trillions USD)</span><input inputMode="decimal" value={form.twoMonthsPriorTrillions} onChange={(event) => set({ twoMonthsPriorTrillions: event.target.value })} placeholder="optional for two-month decline" /></label>
          <label className="wide"><span>Exact source URL</span><input type="url" required value={form.sourceUrl} onChange={(event) => set({ sourceUrl: event.target.value })} /></label>
          <label><span>Source publication date</span><input type="date" required value={form.sourceDate} onChange={(event) => set({ sourceDate: event.target.value })} /></label>
          <label><span>QQQ close checked</span><input inputMode="decimal" value={form.qqqClose} onChange={(event) => set({ qqqClose: event.target.value })} /></label>
          <label><span>QQQ six-month high checked</span><input inputMode="decimal" value={form.qqqHigh} onChange={(event) => set({ qqqHigh: event.target.value })} /></label>
          <label className="wide"><span>QQQ source URL</span><input type="url" value={form.qqqSourceUrl} onChange={(event) => set({ qqqSourceUrl: event.target.value })} placeholder="https://finance.yahoo.com/quote/QQQ/history" /></label>
          <label><span>QQQ observation date</span><input type="date" value={form.qqqObservedAt} onChange={(event) => set({ qqqObservedAt: event.target.value })} /></label>
          <label><span>SPY close checked</span><input inputMode="decimal" value={form.spyClose} onChange={(event) => set({ spyClose: event.target.value })} /></label>
          <label><span>SPY six-month high checked</span><input inputMode="decimal" value={form.spyHigh} onChange={(event) => set({ spyHigh: event.target.value })} /></label>
          <label className="wide"><span>SPY source URL</span><input type="url" value={form.spySourceUrl} onChange={(event) => set({ spySourceUrl: event.target.value })} placeholder="https://finance.yahoo.com/quote/SPY/history" /></label>
          <label><span>SPY observation date</span><input type="date" value={form.spyObservedAt} onChange={(event) => set({ spyObservedAt: event.target.value })} /></label>
          <label><span>Checked date</span><input type="date" required value={form.checkedDate} onChange={(event) => set({ checkedDate: event.target.value })} /></label>
          <label><span>Next review date</span><input type="date" required value={form.reviewDate} onChange={(event) => set({ reviewDate: event.target.value })} /></label>
          <label><span>Verification</span><select value={form.verificationStatus} onChange={(event) => set({ verificationStatus: event.target.value as FormState["verificationStatus"] })}><option>DRAFT</option><option>VERIFIED</option></select></label>
          <label className="wide"><span>Notes</span><textarea value={form.notes} onChange={(event) => set({ notes: event.target.value })} /></label>
          <div className="finra-preview wide">
            <span className="eyebrow">Deterministic label</span>
            <strong>{preview.status}</strong>
            <p>{preview.supportingFact}</p>
            <small>Engine vote: {preview.stateVote}. Draft facts preview the label but change the snapshot only after verification and a manual refresh. Forced-flow confirmation still requires two monthly declines totaling at least 10% plus an independent equity-structure break.</small>
          </div>
          <button className="primary-button" type="submit">Save FINRA monthly observation</button>
        </form>
      </div>
    </details>
  );
}
