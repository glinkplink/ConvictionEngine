import type { Snapshot } from "../data/canonical.ts";
import {
  B2_FAST_SIGNAL_IDS,
  B2_SLOW_SIGNAL_IDS,
  evaluateRetainedObservationStatus,
  observationInstant,
  type CollectorAttempt,
} from "./evidence.ts";
import { normalizeManualEvidence, type ManualEvidenceEntry } from "../manual-evidence/model.ts";
import {
  SIGNAL_1_STATE_VOTE,
  equityStructureBreakPresent,
  evaluateSignal1,
} from "./runnable-leverage.ts";
import { evaluateSignal9, signal9PrimarySourceUrl } from "./warehouse-revolver.ts";

export type ManualEvidenceMergeResult = {
  applied: number;
  skipped_stale_or_older: number;
  awaiting_verification: number;
  details: string[];
  attempts: CollectorAttempt[];
  updatedSignals: Set<number>;
};

function parseTimestamp(value: string): Date | null {
  if (!value || typeof value !== "string") return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? observationInstant(value) : value;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function conclusionStatus(conclusion: ManualEvidenceEntry["conclusion"]) {
  if (conclusion === "THRESHOLD_MET") return "THRESHOLD MET — HUMAN VERIFIED";
  if (conclusion === "WATCH") return "WATCH";
  if (conclusion === "NO_EVENT") return "NO EVENT";
  return "UNCLEAR";
}

function isFutureCalendarDate(value: Date, now: string) {
  const nowDate = new Date(now);
  return Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())
    > Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());
}

function skip(
  result: ManualEvidenceMergeResult,
  entry: ManualEvidenceEntry,
  now: string,
  reason: string,
) {
  result.skipped_stale_or_older += 1;
  result.details.push(`Signal ${entry.signalId}: skipped ${reason}`);
  result.attempts.push({
    collector: `Manual evidence ${entry.id || entry.signalId}`,
    signal_ids: [entry.signalId],
    status: "UNCHANGED",
    checked_at: now,
    detail: `Skipped ${reason}`,
  });
}

function mappedGate(snapshot: Snapshot, signalId: number) {
  const slowIndex = B2_SLOW_SIGNAL_IDS.indexOf(signalId as typeof B2_SLOW_SIGNAL_IDS[number]);
  if (slowIndex >= 0) return snapshot.b2.slow[slowIndex];
  const fastIndex = B2_FAST_SIGNAL_IDS.indexOf(signalId as typeof B2_FAST_SIGNAL_IDS[number]);
  if (fastIndex >= 0) return snapshot.b2.fast[fastIndex];
  return undefined;
}

export function mergeVerifiedManualEvidence(
  snapshot: Snapshot,
  entries: ManualEvidenceEntry[],
  now: string,
): ManualEvidenceMergeResult {
  const result: ManualEvidenceMergeResult = {
    applied: 0,
    skipped_stale_or_older: 0,
    awaiting_verification: 0,
    details: [],
    attempts: [],
    updatedSignals: new Set(),
  };

  for (const entry of entries) {
    const collector = `Manual evidence ${entry.id || entry.signalId}`;
    if (entry.verificationStatus !== "VERIFIED") {
      result.awaiting_verification += 1;
      result.details.push(`Signal ${entry.signalId}: awaiting verification`);
      result.attempts.push({
        collector,
        signal_ids: [entry.signalId],
        status: "HUMAN_REVIEW",
        checked_at: now,
        detail: "Awaiting verification",
      });
      continue;
    }

    const observed = parseTimestamp(entry.observationDate);
    const checked = parseTimestamp(entry.checkedDate);
    const review = parseTimestamp(entry.reviewDate);
    if (!observed || !checked || !review) {
      skip(result, entry, now, "malformed");
      continue;
    }
    if (isFutureCalendarDate(observed, now) || isFutureCalendarDate(checked, now)) {
      skip(result, entry, now, "future-dated");
      continue;
    }
    if (checked.getTime() < observed.getTime() || review.getTime() < checked.getTime()) {
      skip(result, entry, now, "invalid date order");
      continue;
    }
    if (review.getTime() < new Date(now).getTime()) {
      skip(result, entry, now, "expired");
      continue;
    }
    if (entry.evidenceStatus !== "CURRENT") {
      skip(result, entry, now, entry.evidenceStatus === "STALE" ? "stale" : "unknown");
      continue;
    }

    let normalized;
    try {
      normalized = normalizeManualEvidence(entry);
    } catch {
      skip(result, entry, now, "malformed");
      continue;
    }
    if (normalized.status !== "VALID") {
      skip(result, entry, now, normalized.status.toLowerCase());
      continue;
    }

    const target = snapshot.signals.find((item) => item.signal_id === entry.signalId);
    if (!target) {
      skip(result, entry, now, "unknown signal");
      continue;
    }

    const retainedAt = target.observed_at || target.effective_at;
    const retainedTime = retainedAt ? new Date(retainedAt).getTime() : Number.NaN;
    const hasRetained = Number.isFinite(retainedTime);
    const retainedStatus = evaluateRetainedObservationStatus(target, now);
    const fillsGap = !hasRetained || retainedStatus === "UNKNOWN" || target.freshness === "UNKNOWN";
    const retainedChecked = Date.parse(target.checked_at || target.retrieved_at || "");
    const sameMonthCorrection = entry.signalId === 1
      && hasRetained
      && observed.getTime() === retainedTime
      && checked.getTime() > (Number.isFinite(retainedChecked) ? retainedChecked : 0);
    if (hasRetained && observed.getTime() <= retainedTime && !fillsGap && !sameMonthCorrection) {
      skip(result, entry, now, "older than retained observation");
      continue;
    }

    if (entry.signalId === 1) {
      const evaluation = evaluateSignal1({
        facts: entry.finraMonthly ?? null,
        now,
        equityStructureBreakPresent: equityStructureBreakPresent(snapshot, now),
        verificationStatus: entry.verificationStatus,
        evidenceStatus: entry.evidenceStatus,
      });
      if (!evaluation.applyToSnapshot) {
        skip(result, entry, now, evaluation.skipReason ?? "incomplete");
        continue;
      }
      target.current_value = evaluation.currentValue;
      target.explanation = evaluation.supportingFact;
      target.source = "FINRA Margin Statistics · human verified";
      target.source_url = entry.finraMonthly?.sourceUrl || entry.sourceUrl;
      target.status = evaluation.status;
      target.state_vote = SIGNAL_1_STATE_VOTE;
      target.freshness = "CURRENT";
      target.coverage = evaluation.coverage;
      target.evidence_path = "HUMAN_VERIFIED";
      target.last_change = "Verified FINRA monthly observation applied";
      target.effective_at = observed.toISOString();
      target.observed_at = observed.toISOString();
      target.retrieved_at = checked.toISOString();
      target.checked_at = checked.toISOString();
      target.expires_at = review.toISOString();
      result.applied += 1;
      result.updatedSignals.add(entry.signalId);
      result.details.push(`Signal ${entry.signalId}: applied verified evidence`);
      result.attempts.push({
        collector,
        signal_ids: [entry.signalId],
        status: "SUCCEEDED",
        checked_at: now,
        detail: "Verified evidence applied",
      });
      continue;
    }

    if (entry.signalId === 9) {
      const evaluation = evaluateSignal9({
        review: entry.warehouseReview,
        conclusion: entry.conclusion,
        supportingFact: entry.supportingFact,
        verificationStatus: entry.verificationStatus,
        evidenceStatus: entry.evidenceStatus,
      });
      if (!evaluation.applyToSnapshot) {
        skip(result, entry, now, evaluation.skipReason ?? "incomplete");
        continue;
      }
      const primarySourceUrl = signal9PrimarySourceUrl(entry.warehouseReview);
      if (!primarySourceUrl || entry.sourceUrl.trim() !== primarySourceUrl) {
        skip(result, entry, now, "mismatched Signal 9 primary source");
        continue;
      }
      target.current_value = evaluation.currentValue;
      target.explanation = evaluation.supportingFact;
      target.source = `${entry.signalName} · human verified`;
      target.source_url = primarySourceUrl;
      target.status = evaluation.status;
      target.state_vote = entry.conclusion === "THRESHOLD_MET"
        ? "Human-verified threshold"
        : "Human-verified observation";
      target.freshness = "CURRENT";
      target.coverage = evaluation.coverage;
      target.evidence_path = "HUMAN_VERIFIED";
      target.last_change = "Verified warehouse / revolver review applied";
      target.effective_at = observed.toISOString();
      target.observed_at = observed.toISOString();
      target.retrieved_at = checked.toISOString();
      target.checked_at = checked.toISOString();
      target.expires_at = review.toISOString();

      const gate = mappedGate(snapshot, entry.signalId);
      if (gate) {
        gate.nearest = evaluation.supportingFact;
        if (entry.conclusion === "THRESHOLD_MET") gate.state = "SATISFIED";
        else if (entry.conclusion === "WATCH") gate.state = "WATCH";
        else gate.state = "MISSING";
      }

      result.applied += 1;
      result.updatedSignals.add(entry.signalId);
      result.details.push(`Signal ${entry.signalId}: applied verified evidence`);
      result.attempts.push({
        collector,
        signal_ids: [entry.signalId],
        status: "SUCCEEDED",
        checked_at: now,
        detail: "Verified evidence applied",
      });
      continue;
    }

    target.current_value = entry.supportingFact;
    target.explanation = entry.supportingFact;
    target.source = `${entry.signalName} · human verified`;
    target.source_url = entry.sourceUrl;
    target.status = conclusionStatus(entry.conclusion);
    target.state_vote = entry.conclusion === "THRESHOLD_MET" ? "Human-verified threshold" : "Human-verified observation";
    target.freshness = "CURRENT";
    target.coverage = "MANUAL";
    target.evidence_path = "HUMAN_VERIFIED";
    target.last_change = "Verified human observation applied";
    target.effective_at = observed.toISOString();
    target.observed_at = observed.toISOString();
    target.retrieved_at = checked.toISOString();
    target.checked_at = checked.toISOString();
    target.expires_at = review.toISOString();

    const gate = mappedGate(snapshot, entry.signalId);
    if (gate) {
      gate.nearest = entry.supportingFact;
      if (entry.conclusion === "THRESHOLD_MET") gate.state = "SATISFIED";
      else if (entry.conclusion === "WATCH") gate.state = "WATCH";
      else gate.state = "MISSING";
    }

    result.applied += 1;
    result.updatedSignals.add(entry.signalId);
    result.details.push(`Signal ${entry.signalId}: applied verified evidence`);
    result.attempts.push({
      collector,
      signal_ids: [entry.signalId],
      status: "SUCCEEDED",
      checked_at: now,
      detail: "Verified evidence applied",
    });
  }

  return result;
}
