"use client";

import { useState } from "react";
import {
  SIGNAL_9_COVERED_ISSUERS,
  acceptSignal9ReviewIntake,
  evaluateSignal9,
  warehouseReviewFromIssuerUrls,
  type Signal9CoveredIssuer,
} from "@/engine/warehouse-revolver";
import { normalizeManualEvidence, type ManualEvidenceEntry } from "@/manual-evidence/model";

function Pill({ children, tone }: { children: React.ReactNode; tone?: string }) {
  return <span className={`pill pill-${tone ?? "cyan"}`}>{children}</span>;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function defaultReviewDate() {
  return new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
}

type FormState = {
  issuerUrls: Record<Signal9CoveredIssuer, string>;
  observationDate: string;
  checkedDate: string;
  reviewDate: string;
  conclusion: ManualEvidenceEntry["conclusion"];
  supportingFact: string;
  verificationStatus: ManualEvidenceEntry["verificationStatus"];
  notes: string;
};

function emptyIssuerUrls(): Record<Signal9CoveredIssuer, string> {
  return Object.fromEntries(SIGNAL_9_COVERED_ISSUERS.map((ticker) => [ticker, ""])) as Record<Signal9CoveredIssuer, string>;
}

function defaultForm(): FormState {
  return {
    issuerUrls: emptyIssuerUrls(),
    observationDate: today(),
    checkedDate: today(),
    reviewDate: defaultReviewDate(),
    conclusion: "UNCLEAR",
    supportingFact: "",
    verificationStatus: "DRAFT",
    notes: "",
  };
}

export function Signal9WarehouseReview({
  entries,
  setEntries,
}: {
  entries: ManualEvidenceEntry[];
  setEntries: (entries: ManualEvidenceEntry[]) => void;
}) {
  const [form, setForm] = useState<FormState>(defaultForm);
  const [error, setError] = useState<string | null>(null);
  const review = warehouseReviewFromIssuerUrls(form.issuerUrls);
  const preview = evaluateSignal9({
    review,
    conclusion: form.conclusion,
    supportingFact: form.supportingFact,
    verificationStatus: form.verificationStatus,
    evidenceStatus: "CURRENT",
  });

  const set = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));
  const setIssuerUrl = (ticker: Signal9CoveredIssuer, sourceUrl: string) => {
    setForm((current) => ({
      ...current,
      issuerUrls: { ...current.issuerUrls, [ticker]: sourceUrl },
    }));
  };

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const result = acceptSignal9ReviewIntake({
      issuers: warehouseReviewFromIssuerUrls(form.issuerUrls).issuers,
      observationDate: form.observationDate,
      checkedDate: form.checkedDate,
      reviewDate: form.reviewDate,
      conclusion: form.conclusion,
      supportingFact: form.supportingFact,
      verificationStatus: form.verificationStatus,
      evidenceStatus: "CURRENT",
      notes: form.notes,
      id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
    });
    if (!result.accepted) {
      setError(
        result.reason === "missing_issuer"
          ? `NO_EVENT requires all covered issuers with a filing or credit-exhibit URL. Missing: ${result.missingIssuers.join(", ")}.`
          : result.reason === "missing_source"
            ? "Watch and threshold conclusions require at least one covered issuer source URL."
          : result.reason === "duplicate_issuer"
            ? "Each covered issuer may appear only once."
            : result.reason === "duplicate_source"
              ? "Each issuer needs its own source document; one URL cannot be relabeled across issuers."
              : result.reason === "unknown_issuer" || result.reason === "blank_row"
                ? "Every row needs one of the seven covered tickers and its matching source."
                : "Each source must be an issuer-bound SEC EDGAR archive filing or exhibit URL.",
      );
      return;
    }
    normalizeManualEvidence(result.entry);
    setEntries([result.entry, ...entries]);
    setForm(defaultForm());
    setError(null);
  };

  return (
    <details className="input-panel manual-inbox signal9-review" open>
      <summary>
        <div>
          <span className="eyebrow">SIGNAL 9 · WAREHOUSE / REVOLVER</span>
          <h2>Seven-issuer review intake</h2>
        </div>
        <div className="summary-actions"><Pill>Human filing review</Pill><b>＋</b></div>
      </summary>
      <div className="manual-body">
        <p className="section-intro">Record a sourced review for ORCL, CRWV, APLD, NBIS, IREN, EQIX, and DLR. Each issuer needs its own SEC EDGAR credit-agreement, 8-K, or exhibit URL filed under that issuer. A blank, reused, unrelated, or partial NO_EVENT review cannot certify calm. Draft entries stay out of the snapshot until a human verifies them and runs a manual refresh. This form does not perform the filing review.</p>
        <form className="evidence-form" onSubmit={add}>
          {SIGNAL_9_COVERED_ISSUERS.map((ticker) => (
            <label className="wide" key={ticker}>
              <span>{ticker} source URL</span>
              <input
                type="url"
                value={form.issuerUrls[ticker]}
                onChange={(event) => setIssuerUrl(ticker, event.target.value)}
                placeholder="https://www.sec.gov/..."
              />
            </label>
          ))}
          <label><span>Observation date</span><input type="date" required value={form.observationDate} onChange={(event) => set({ observationDate: event.target.value })} /></label>
          <label><span>Checked date</span><input type="date" required value={form.checkedDate} onChange={(event) => set({ checkedDate: event.target.value })} /></label>
          <label><span>Review / expiry date</span><input type="date" required value={form.reviewDate} onChange={(event) => set({ reviewDate: event.target.value })} /></label>
          <label>
            <span>Human conclusion</span>
            <select value={form.conclusion} onChange={(event) => set({ conclusion: event.target.value as FormState["conclusion"] })}>
              <option value="UNCLEAR">Unclear</option>
              <option value="NO_EVENT">No qualifying event found</option>
              <option value="WATCH">Watch</option>
              <option value="THRESHOLD_MET">Threshold met</option>
            </select>
          </label>
          <label>
            <span>Verification</span>
            <select value={form.verificationStatus} onChange={(event) => set({ verificationStatus: event.target.value as FormState["verificationStatus"] })}>
              <option>DRAFT</option>
              <option>VERIFIED</option>
            </select>
          </label>
          <label className="wide"><span>Exact supporting fact</span><textarea required value={form.supportingFact} onChange={(event) => set({ supportingFact: event.target.value })} placeholder="Record the specific sourced fact—never infer calm from silence." /></label>
          <label className="wide"><span>Notes</span><textarea value={form.notes} onChange={(event) => set({ notes: event.target.value })} /></label>
          <div className="finra-preview wide">
            <span className="eyebrow">Intake preview</span>
            <strong>{preview.applyToSnapshot ? preview.status : preview.completeness === "DRAFT" ? "Draft — not applied" : "Not applied"}</strong>
            <p>{preview.supportingFact}</p>
            <small>Existing Signal 9 guards stay in force. Incomplete NO_EVENT stays unknown. Draft never changes the displayed gate.</small>
          </div>
          {error ? <p className="section-intro wide">{error}</p> : null}
          <button className="primary-button" type="submit">Save Signal 9 review entry</button>
        </form>
      </div>
    </details>
  );
}
