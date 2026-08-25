import type { NormalizedObservation } from "../engine/evidence";
import type { WarehouseRevolverReview } from "../engine/warehouse-revolver";

export type EquityLocationObservation = {
  symbol: "QQQ" | "SPY";
  close: number;
  sixMonthHigh: number;
  sourceUrl: string;
  observedAt: string;
};

export type FinraMonthlyFacts = {
  referenceMonth: string;
  debitBalanceUsd: number;
  priorYearDebitBalanceUsd: number;
  priorMonthDebitBalanceUsd?: number | null;
  twoMonthsPriorDebitBalanceUsd?: number | null;
  sourceUrl: string;
  sourceDate: string;
  qqq?: EquityLocationObservation | null;
  spy?: EquityLocationObservation | null;
};

export type ManualEvidenceEntry = {
  id: string;
  signalId: number;
  signalName: string;
  sourceUrl: string;
  observationDate: string;
  checkedDate: string;
  conclusion: "NO_EVENT" | "WATCH" | "THRESHOLD_MET" | "UNCLEAR";
  supportingFact: string;
  evidenceStatus: "CURRENT" | "STALE" | "UNKNOWN";
  reviewDate: string;
  notes: string;
  verificationStatus: "DRAFT" | "VERIFIED";
  finraMonthly?: FinraMonthlyFacts;
  warehouseReview?: WarehouseRevolverReview;
};

export function normalizeManualEvidence(entry: ManualEvidenceEntry): NormalizedObservation<string> {
  return {
    signal_id: entry.signalId,
    observed_at: new Date(entry.observationDate).toISOString(),
    checked_at: new Date(entry.checkedDate).toISOString(),
    expires_at: new Date(entry.reviewDate).toISOString(),
    source_url: entry.sourceUrl,
    evidence_path: "HUMAN_VERIFIED",
    status: entry.verificationStatus === "VERIFIED" && entry.evidenceStatus === "CURRENT" ? "VALID" : entry.evidenceStatus === "STALE" ? "STALE" : "UNKNOWN",
    value: entry.supportingFact,
  };
}
