import type { Coverage } from "../data/canonical.ts";
import type { ManualEvidenceEntry } from "../manual-evidence/model.ts";

export const SIGNAL_9_COVERED_ISSUERS = [
  "ORCL",
  "CRWV",
  "APLD",
  "NBIS",
  "IREN",
  "EQIX",
  "DLR",
] as const;

export type Signal9CoveredIssuer = typeof SIGNAL_9_COVERED_ISSUERS[number];

export type WarehouseIssuerCoverage = {
  ticker: string;
  sourceUrl: string;
};

export type WarehouseRevolverReview = {
  issuers: WarehouseIssuerCoverage[];
};

export type Signal9Evaluation = {
  completeness: "COMPLETE" | "INCOMPLETE" | "MALFORMED" | "DRAFT";
  missingIssuers: string[];
  coverage: Coverage;
  status: string;
  conclusion: ManualEvidenceEntry["conclusion"];
  supportingFact: string;
  currentValue: string;
  applyToSnapshot: boolean;
  skipReason?: string;
};

function validUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeTicker(value: string) {
  return value.trim().toUpperCase();
}

export function issuerCoverageComplete(review: WarehouseRevolverReview | null | undefined) {
  if (!review || !Array.isArray(review.issuers)) return { complete: false, missing: [...SIGNAL_9_COVERED_ISSUERS] };
  const covered = new Map<string, string>();
  for (const item of review.issuers) {
    const ticker = normalizeTicker(item.ticker ?? "");
    if (!ticker || !validUrl(item.sourceUrl ?? "")) continue;
    covered.set(ticker, item.sourceUrl);
  }
  const missing = SIGNAL_9_COVERED_ISSUERS.filter((ticker) => !covered.has(ticker));
  return { complete: missing.length === 0, missing, covered };
}

export function evaluateSignal9(input: {
  review: WarehouseRevolverReview | null | undefined;
  conclusion: ManualEvidenceEntry["conclusion"];
  supportingFact: string;
  verificationStatus?: ManualEvidenceEntry["verificationStatus"];
  evidenceStatus?: ManualEvidenceEntry["evidenceStatus"];
}): Signal9Evaluation {
  const {
    review,
    conclusion,
    supportingFact,
    verificationStatus = "VERIFIED",
    evidenceStatus = "CURRENT",
  } = input;
  const draft = verificationStatus === "DRAFT";
  const stale = evidenceStatus !== "CURRENT";
  const coverageCheck = issuerCoverageComplete(review);
  const needsFullCoverage = conclusion === "NO_EVENT";

  if (needsFullCoverage && !coverageCheck.complete) {
    const missingText = coverageCheck.missing.join(", ");
    return {
      completeness: draft ? "DRAFT" : "INCOMPLETE",
      missingIssuers: coverageCheck.missing,
      coverage: "PARTIAL",
      status: "PARTIAL",
      conclusion: "UNCLEAR",
      supportingFact: `Signal 9 NO_EVENT requires all covered issuers with filing or credit-exhibit sources. Missing: ${missingText}.`,
      currentValue: supportingFact.trim() || "Warehouse / revolver review incomplete",
      applyToSnapshot: false,
      skipReason: draft ? "awaiting verification" : "incomplete issuer coverage",
    };
  }

  if (!review || !Array.isArray(review.issuers)) {
    if (needsFullCoverage) {
      return {
        completeness: "MALFORMED",
        missingIssuers: [...SIGNAL_9_COVERED_ISSUERS],
        coverage: "PARTIAL",
        status: "UNKNOWN",
        conclusion: "UNCLEAR",
        supportingFact: "Signal 9 NO_EVENT requires a structured seven-issuer warehouse/revolver review.",
        currentValue: supportingFact.trim() || "Warehouse / revolver review missing",
        applyToSnapshot: false,
        skipReason: "malformed",
      };
    }
  } else if (review.issuers.some((item) => item.ticker && !validUrl(item.sourceUrl ?? ""))) {
    return {
      completeness: "MALFORMED",
      missingIssuers: coverageCheck.missing,
      coverage: "PARTIAL",
      status: "UNKNOWN",
      conclusion: "UNCLEAR",
      supportingFact: "Warehouse / revolver issuer entries require a valid filing or credit-exhibit source URL.",
      currentValue: supportingFact.trim() || "Warehouse / revolver review malformed",
      applyToSnapshot: false,
      skipReason: "malformed",
    };
  }

  const coverage: Coverage = needsFullCoverage && coverageCheck.complete
    ? "MANUAL"
  : coverageCheck.complete
    ? "MANUAL"
    : "PARTIAL";

  const status = conclusion === "THRESHOLD_MET"
    ? "THRESHOLD MET — HUMAN VERIFIED"
    : conclusion === "WATCH"
      ? "WATCH"
      : conclusion === "NO_EVENT"
        ? "NO EVENT"
        : "UNCLEAR";

  const issuerSummary = coverageCheck.complete
    ? `Seven-issuer coverage complete (${SIGNAL_9_COVERED_ISSUERS.join(", ")}).`
    : `Issuer coverage partial; missing ${coverageCheck.missing.join(", ")}.`;

  const fact = supportingFact.trim()
    || (conclusion === "NO_EVENT"
      ? "No qualifying warehouse or revolver deterioration across covered issuers."
      : "Warehouse / revolver human review applied.");

  const supporting = needsFullCoverage
    ? `${fact} ${issuerSummary}`
    : fact;

  return {
    completeness: draft || stale ? "DRAFT" : coverageCheck.complete ? "COMPLETE" : "INCOMPLETE",
    missingIssuers: coverageCheck.missing,
    coverage,
    status,
    conclusion,
    supportingFact: supporting,
    currentValue: fact,
    applyToSnapshot: !draft && !stale && conclusion !== "UNCLEAR",
    skipReason: draft
      ? "awaiting verification"
      : stale
        ? "stale"
        : conclusion === "UNCLEAR"
          ? "unclear"
          : undefined,
  };
}

export type Signal9ReviewIntakeInput = {
  issuers: WarehouseIssuerCoverage[];
  observationDate: string;
  checkedDate: string;
  reviewDate: string;
  conclusion: ManualEvidenceEntry["conclusion"];
  supportingFact: string;
  verificationStatus: ManualEvidenceEntry["verificationStatus"];
  evidenceStatus?: ManualEvidenceEntry["evidenceStatus"];
  notes?: string;
  sourceUrl?: string;
  id?: string;
};

export type Signal9ReviewIntakeResult =
  | {
      accepted: true;
      entry: ManualEvidenceEntry;
      evaluation: Signal9Evaluation;
    }
  | {
      accepted: false;
      reason: "missing_issuer" | "missing_source" | "invalid_url";
      missingIssuers: string[];
      evaluation: Signal9Evaluation;
    };

export function warehouseReviewFromIssuerUrls(
  urls: Partial<Record<Signal9CoveredIssuer, string>>,
): WarehouseRevolverReview {
  return {
    issuers: SIGNAL_9_COVERED_ISSUERS
      .map((ticker) => ({ ticker, sourceUrl: (urls[ticker] ?? "").trim() }))
      .filter((item) => item.sourceUrl !== ""),
  };
}

function normalizeIntakeIssuers(issuers: WarehouseIssuerCoverage[] | undefined): WarehouseIssuerCoverage[] {
  if (!Array.isArray(issuers)) return [];
  return issuers.flatMap((item) => {
    const ticker = (item.ticker ?? "").trim().toUpperCase();
    const sourceUrl = (item.sourceUrl ?? "").trim();
    if (!ticker || !sourceUrl) return [];
    return [{ ticker, sourceUrl }];
  });
}

export function acceptSignal9ReviewIntake(input: Signal9ReviewIntakeInput): Signal9ReviewIntakeResult {
  const review: WarehouseRevolverReview = { issuers: normalizeIntakeIssuers(input.issuers) };
  const evaluation = evaluateSignal9({
    review,
    conclusion: input.conclusion,
    supportingFact: input.supportingFact,
    verificationStatus: input.verificationStatus,
    evidenceStatus: input.evidenceStatus ?? "CURRENT",
  });

  const invalidUrl = review.issuers.some((item) => {
    const url = (item.sourceUrl ?? "").trim();
    return Boolean((item.ticker ?? "").trim()) && url !== "" && !validUrl(url);
  });
  if (invalidUrl) {
    return {
      accepted: false,
      reason: "invalid_url",
      missingIssuers: evaluation.missingIssuers,
      evaluation: { ...evaluation, applyToSnapshot: false },
    };
  }

  if (
    (input.conclusion === "WATCH" || input.conclusion === "THRESHOLD_MET")
    && review.issuers.length === 0
    && !(input.sourceUrl && validUrl(input.sourceUrl))
  ) {
    return {
      accepted: false,
      reason: "missing_source",
      missingIssuers: evaluation.missingIssuers,
      evaluation: { ...evaluation, applyToSnapshot: false },
    };
  }

  if (input.conclusion === "NO_EVENT" && !issuerCoverageComplete(review).complete) {
    return {
      accepted: false,
      reason: "missing_issuer",
      missingIssuers: evaluation.missingIssuers,
      evaluation: { ...evaluation, applyToSnapshot: false },
    };
  }

  return {
    accepted: true,
    entry: toSignal9ManualEntry(review, {
      observationDate: input.observationDate,
      checkedDate: input.checkedDate,
      reviewDate: input.reviewDate,
      conclusion: input.conclusion,
      supportingFact: input.supportingFact,
      verificationStatus: input.verificationStatus,
      evidenceStatus: input.evidenceStatus ?? "CURRENT",
      evaluation,
      sourceUrl: input.sourceUrl,
      id: input.id,
      notes: input.notes,
    }),
    evaluation,
  };
}

export function toSignal9ManualEntry(
  review: WarehouseRevolverReview,
  meta: {
    observationDate: string;
    checkedDate: string;
    reviewDate: string;
    conclusion: ManualEvidenceEntry["conclusion"];
    supportingFact: string;
    verificationStatus: ManualEvidenceEntry["verificationStatus"];
    evidenceStatus: ManualEvidenceEntry["evidenceStatus"];
    evaluation: Signal9Evaluation;
    sourceUrl?: string;
    id?: string;
    notes?: string;
  },
): ManualEvidenceEntry {
  const primaryUrl = meta.sourceUrl
    ?? review.issuers.find((item) => validUrl(item.sourceUrl))?.sourceUrl
    ?? "";
  return {
    id: meta.id ?? "signal-9-warehouse",
    signalId: 9,
    signalName: "Warehouse / revolver terms",
    sourceUrl: primaryUrl,
    observationDate: meta.observationDate,
    checkedDate: meta.checkedDate,
    conclusion: meta.evaluation.conclusion,
    supportingFact: meta.evaluation.supportingFact,
    evidenceStatus: meta.evidenceStatus,
    reviewDate: meta.reviewDate,
    notes: meta.notes ?? "",
    verificationStatus: meta.verificationStatus,
    warehouseReview: review,
  };
}
