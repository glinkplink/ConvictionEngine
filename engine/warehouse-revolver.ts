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

const SIGNAL_9_SEC_CIK: Record<Signal9CoveredIssuer, string> = {
  ORCL: "1341439",
  CRWV: "1769628",
  APLD: "1144879",
  NBIS: "1513845",
  IREN: "1878848",
  EQIX: "1101239",
  DLR: "1297996",
};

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

type Signal9ReviewIssue =
  | "missing_review"
  | "blank_row"
  | "unknown_issuer"
  | "duplicate_issuer"
  | "invalid_url"
  | "unapproved_source"
  | "duplicate_source";

type Signal9SourceValidation =
  | { valid: true; sourceUrl: string; identity: string }
  | { valid: false; issue: Extract<Signal9ReviewIssue, "invalid_url" | "unapproved_source"> };

function validateIssuerSource(ticker: Signal9CoveredIssuer, value: string): Signal9SourceValidation {
  const sourceUrl = value.trim();
  if (!sourceUrl) return { valid: false, issue: "invalid_url" };
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    return { valid: false, issue: "invalid_url" };
  }

  // Current intake supports the primary-source path we can bind without inference:
  // an HTTPS SEC EDGAR archive document filed under the covered issuer's CIK.
  // Official issuer/lender domains can be added later only with an explicit audited
  // issuer/domain contract; arbitrary HTTP(S) pages never qualify by syntax alone.
  if (
    url.protocol !== "https:"
    || url.hostname.toLowerCase() !== "www.sec.gov"
    || url.username
    || url.password
    || url.port
    || url.search
    || url.hash
  ) {
    return { valid: false, issue: "unapproved_source" };
  }
  const match = url.pathname.match(
    /^\/Archives\/edgar\/data\/0*(\d+)\/\d{18}\/[^/]+\.(?:htm|html|txt|xml|pdf)$/i,
  );
  if (!match || match[1] !== SIGNAL_9_SEC_CIK[ticker]) {
    return { valid: false, issue: "unapproved_source" };
  }
  return { valid: true, sourceUrl, identity: url.href };
}

function normalizeTicker(value: string) {
  return value.trim().toUpperCase();
}

export function issuerCoverageComplete(review: WarehouseRevolverReview | null | undefined) {
  if (!review || !Array.isArray(review.issuers)) {
    return {
      complete: false,
      missing: [...SIGNAL_9_COVERED_ISSUERS],
      covered: new Map<string, string>(),
      validIssuers: [] as WarehouseIssuerCoverage[],
      issues: ["missing_review"] as Signal9ReviewIssue[],
    };
  }
  const covered = new Map<string, string>();
  const validIssuers: WarehouseIssuerCoverage[] = [];
  const issues: Signal9ReviewIssue[] = [];
  const sourceIdentities = new Set<string>();
  for (const item of review.issuers) {
    const ticker = normalizeTicker(item.ticker ?? "");
    const sourceUrl = (item.sourceUrl ?? "").trim();
    if (!ticker || !sourceUrl) {
      issues.push("blank_row");
      continue;
    }
    if (!SIGNAL_9_COVERED_ISSUERS.includes(ticker as Signal9CoveredIssuer)) {
      issues.push("unknown_issuer");
      continue;
    }
    if (covered.has(ticker)) {
      issues.push("duplicate_issuer");
      continue;
    }
    let candidateIdentity: string | undefined;
    try {
      candidateIdentity = new URL(sourceUrl).href;
    } catch {
      // The source validator below reports the malformed URL.
    }
    if (candidateIdentity && sourceIdentities.has(candidateIdentity)) {
      issues.push("duplicate_source");
      continue;
    }
    const source = validateIssuerSource(ticker as Signal9CoveredIssuer, sourceUrl);
    if (!source.valid) {
      issues.push(source.issue);
      continue;
    }
    if (sourceIdentities.has(source.identity)) {
      issues.push("duplicate_source");
      continue;
    }
    sourceIdentities.add(source.identity);
    covered.set(ticker, source.sourceUrl);
    validIssuers.push({ ticker, sourceUrl: source.sourceUrl });
  }
  const missing = SIGNAL_9_COVERED_ISSUERS.filter((ticker) => !covered.has(ticker));
  return {
    complete: missing.length === 0 && issues.length === 0 && review.issuers.length === SIGNAL_9_COVERED_ISSUERS.length,
    missing,
    covered,
    validIssuers,
    issues,
  };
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

  if (coverageCheck.issues.length > 0) {
    return {
      completeness: draft ? "DRAFT" : "MALFORMED",
      missingIssuers: coverageCheck.missing,
      coverage: "PARTIAL",
      status: "UNKNOWN",
      conclusion: "UNCLEAR",
      supportingFact: "Signal 9 issuer rows require unique covered issuers and issuer-bound SEC EDGAR filing or exhibit URLs.",
      currentValue: supportingFact.trim() || "Warehouse / revolver review malformed",
      applyToSnapshot: false,
      skipReason: "malformed source coverage",
    };
  }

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

  if (coverageCheck.validIssuers.length === 0) {
    return {
      completeness: draft ? "DRAFT" : "INCOMPLETE",
      missingIssuers: coverageCheck.missing,
      coverage: "PARTIAL",
      status: "UNKNOWN",
      conclusion: "UNCLEAR",
      supportingFact: "Signal 9 requires at least one structured covered-issuer primary source.",
      currentValue: supportingFact.trim() || "Warehouse / revolver review missing",
      applyToSnapshot: false,
      skipReason: draft ? "awaiting verification" : "missing issuer source",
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
    applyToSnapshot: !draft && !stale && conclusion !== "UNCLEAR" && coverageCheck.validIssuers.length > 0,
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
  issuers?: WarehouseIssuerCoverage[];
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
      reason:
        | "missing_issuer"
        | "missing_source"
        | "blank_row"
        | "unknown_issuer"
        | "duplicate_issuer"
        | "invalid_url"
        | "unapproved_source"
        | "duplicate_source";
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
  return issuers.map((item) => ({
    ticker: (item?.ticker ?? "").trim().toUpperCase(),
    sourceUrl: (item?.sourceUrl ?? "").trim(),
  }));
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
  const coverageCheck = issuerCoverageComplete(review);
  const issue = coverageCheck.issues[0];
  if (issue) {
    return {
      accepted: false,
      reason: issue === "missing_review" ? "missing_source" : issue,
      missingIssuers: evaluation.missingIssuers,
      evaluation: { ...evaluation, applyToSnapshot: false },
    };
  }

  if (coverageCheck.validIssuers.length === 0) {
    return {
      accepted: false,
      reason: input.conclusion === "NO_EVENT" ? "missing_issuer" : "missing_source",
      missingIssuers: evaluation.missingIssuers,
      evaluation: { ...evaluation, applyToSnapshot: false },
    };
  }

  if (input.conclusion === "NO_EVENT" && !coverageCheck.complete) {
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
      id: input.id,
      notes: input.notes,
    }),
    evaluation,
  };
}

export function signal9PrimarySourceUrl(
  review: WarehouseRevolverReview | null | undefined,
): string | undefined {
  const coverage = issuerCoverageComplete(review);
  if (coverage.issues.length > 0) return undefined;
  return SIGNAL_9_COVERED_ISSUERS
    .map((ticker) => coverage.covered.get(ticker))
    .find((sourceUrl) => sourceUrl !== undefined);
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
    id?: string;
    notes?: string;
  },
): ManualEvidenceEntry {
  const primaryUrl = signal9PrimarySourceUrl(review) ?? "";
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
