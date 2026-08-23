import type { PathComponent, Signal, Snapshot } from "../data/canonical.ts";
import { collectorFor } from "../collectors/registry.ts";
import {
  B2_FAST_SIGNAL_IDS,
  B2_SLOW_SIGNAL_IDS,
  effectiveExpiryAt,
  evaluateRetainedObservationStatus,
} from "./evidence.ts";

export function copyForwardSnapshot(previous: Snapshot, checkedAt: string): Snapshot {
  const next = JSON.parse(JSON.stringify(previous)) as Snapshot;
  next.previous_snapshot_at = previous.snapshot_at;
  next.snapshot_at = checkedAt;
  next.what_changed = [];
  next.refresh_report = undefined;
  return next;
}

function upper(signal: Signal) {
  return signal.status.toUpperCase();
}

function isQvwapFailed(signal: Signal) {
  const status = upper(signal);
  return status.includes("RED") || status.includes("CONFIRMED FAILURE");
}

function isCreditCalm(signal: Signal) {
  const status = upper(signal);
  return status.includes("CLEAR") && !status.includes("YELLOW") && !status.includes("RED");
}

function isFundingStressed(signal: Signal) {
  const status = upper(signal);
  return status.includes("YELLOW") || status.includes("RED");
}

function isScarcityVeto(signal: Signal) {
  return upper(signal).includes("SCARCITY");
}

function isComputeIntact(signal: Signal) {
  const status = upper(signal);
  return status.includes("INTACT") || (!status.includes("RED") && !status.includes("YELLOW") && !status.includes("FAIL"));
}

function signalById(snapshot: Snapshot, id: number) {
  return snapshot.signals.find((item) => item.signal_id === id)!;
}

function validAt(signal: Signal, now: string) {
  return evaluateRetainedObservationStatus(signal, now) === "VALID";
}

function reconcileLastChange(signal: Signal, previous?: Signal) {
  const status = upper(signal);
  const last = signal.last_change.toLowerCase();
  if ((status.includes("RED") || status.includes("CONFIRMED FAILURE")) && (
    last.includes("no confirmed") || last.includes("intact") || last.includes("no material")
  )) {
    signal.last_change = `${previous?.status ?? "prior"} → ${signal.status}`;
    return;
  }
  if (previous && (previous.status !== signal.status || previous.current_value !== signal.current_value) && signal.last_change === previous.last_change) {
    signal.last_change = previous.status === signal.status ? "Observation updated" : `${previous.status} → ${signal.status}`;
  }
}

function syncGateNearest(gate: PathComponent, signal: Signal) {
  gate.nearest = signal.explanation || signal.current_value;
}

export function computeDataQuality(snapshot: Snapshot): Snapshot["data_quality"] {
  const now = snapshot.snapshot_at;
  let live = 0;
  let current = 0;
  let stale = 0;
  let unknown = 0;
  let manual = 0;
  let fullFreshAutomated = 0;

  for (const item of snapshot.signals) {
    const registry = collectorFor(item.signal_id);
    const unimplemented = registry.currentRefreshMethod === "Not implemented" || registry.evidencePath === "NOT_IMPLEMENTED";
    if (unimplemented && item.evidence_path !== "HUMAN_VERIFIED") {
      unknown += 1;
      continue;
    }
    const validity = evaluateRetainedObservationStatus(item, now);
    const human = registry.currentRefreshMethod === "Human verification"
      || item.evidence_path === "HUMAN_VERIFIED"
      || item.freshness === "MANUAL"
      || item.coverage === "MANUAL";
    if (item.freshness === "STALE") {
      stale += 1;
      continue;
    }
    if (validity === "STALE") {
      stale += 1;
      continue;
    }
    if (validity === "UNKNOWN") {
      unknown += 1;
      continue;
    }
    if (human) {
      manual += 1;
      continue;
    }
    if (item.freshness === "LIVE") live += 1;
    else current += 1;
    if (registry.evidencePath === "AUTOMATED" && item.coverage === "FULL") fullFreshAutomated += 1;
  }

  return {
    live,
    current,
    stale,
    unknown,
    manual,
    coverage_pct: Math.round((fullFreshAutomated / snapshot.signals.length) * 100),
  };
}

export function rebuildSnapshotDerivedFields(snapshot: Snapshot, previous?: Snapshot) {
  const now = snapshot.snapshot_at;
  for (const item of snapshot.signals) {
    const registry = collectorFor(item.signal_id);
    if (registry.currentRefreshMethod === "Not implemented" || registry.evidencePath === "NOT_IMPLEMENTED") {
      if (item.evidence_path !== "HUMAN_VERIFIED") {
        item.freshness = "UNKNOWN";
        item.coverage = "UNKNOWN";
        item.evidence_path = "NOT_IMPLEMENTED";
      }
    } else if (registry.currentRefreshMethod === "Human verification") {
      if (item.coverage === "FULL") item.coverage = item.freshness === "MANUAL" ? "MANUAL" : "PARTIAL";
      if (item.evidence_path === "AUTOMATED") item.evidence_path = "HUMAN_VERIFIED";
    }
    reconcileLastChange(item, previous?.signals.find((prior) => prior.signal_id === item.signal_id));
    item.expires_at = effectiveExpiryAt(item);
  }

  const qvwap = signalById(snapshot, 4);
  const credit = signalById(snapshot, 6);
  const compute = signalById(snapshot, 11);
  const computeEcon = signalById(snapshot, 10);
  const funding = signalById(snapshot, 3);
  const leverage = signalById(snapshot, 1);
  const ai = signalById(snapshot, 7);
  const privateCredit = signalById(snapshot, 8);

  snapshot.active_vetoes = [];
  if (validAt(qvwap, now) && !isQvwapFailed(qvwap)) snapshot.active_vetoes.push("QQQ/SOXX structure intact");
  if (validAt(credit, now) && isCreditCalm(credit)) snapshot.active_vetoes.push("Broad credit calm");
  if (validAt(compute, now) && isScarcityVeto(compute)) snapshot.active_vetoes.push("Compute scarcity");
  if (validAt(funding, now) && !isFundingStressed(funding)) snapshot.active_vetoes.push("No actual funding stress");

  snapshot.why_still_long = [];
  snapshot.why_b1 = [];
  const permissionState = snapshot.state.code === "A" || snapshot.state.code === "B1";
  if (permissionState) {
    if (validAt(qvwap, now) && !isQvwapFailed(qvwap)) snapshot.why_still_long.push("QQQ/SOXX structure remains intact.");
    if (snapshot.b2.fast[0].state !== "SATISFIED" || snapshot.b2.fast[1].state !== "SATISFIED") {
      snapshot.why_still_long.push("Fast-shock yen/volatility and funding gates are not satisfied.");
    }
    if (validAt(credit, now) && isCreditCalm(credit)) snapshot.why_still_long.push("Broad credit remains calm and vetoes escalation.");
    if (validAt(compute, now) && isScarcityVeto(compute) && isComputeIntact(computeEcon)) {
      snapshot.why_still_long.push("Physical compute scarcity and intact same-generation economics remain active vetoes.");
    } else if (validAt(compute, now) && isScarcityVeto(compute)) {
      snapshot.why_still_long.push("Physical compute scarcity remains an active veto.");
    }

    if (upper(leverage).includes("WATCH") || upper(leverage).includes("YELLOW")) {
      snapshot.why_b1.push(`Runnable leverage is extreme: ${leverage.current_value}.`);
    }
    if (upper(ai).includes("YELLOW") || upper(ai).includes("RED")) {
      snapshot.why_b1.push("AI issuer / neocloud credit concentration is a specific warning.");
    }
    if (upper(privateCredit).includes("YELLOW") || upper(privateCredit).includes("RED")) {
      snapshot.why_b1.push("Semi-liquid private-credit pressure is a second specific warning.");
    }
    snapshot.why_b1.push("The exit path must be prepared before structure breaks.");
  }

  snapshot.b2.slow.forEach((gate, index) => syncGateNearest(gate, signalById(snapshot, B2_SLOW_SIGNAL_IDS[index])));
  snapshot.b2.fast.forEach((gate, index) => syncGateNearest(gate, signalById(snapshot, B2_FAST_SIGNAL_IDS[index])));
  snapshot.data_quality = computeDataQuality(snapshot);
}
