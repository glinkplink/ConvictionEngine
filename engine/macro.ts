import type { PathComponent, Snapshot } from "../data/canonical.ts";
import {
  B2_FAST_SIGNAL_IDS,
  B2_SLOW_SIGNAL_IDS,
  evidenceCanConfirmGate,
  evaluateRetainedObservationStatus,
  type RetainedObservation,
} from "./evidence.ts";

function signalForGate(snapshot: Snapshot, signalId: number) {
  return snapshot.signals.find((item) => item.signal_id === signalId);
}

function demoteUnconfirmingGate(gate: PathComponent, signal: RetainedObservation | undefined, now: string) {
  if (gate.state !== "SATISFIED") return;
  if (evidenceCanConfirmGate(signal, now)) return;
  const status = signal ? evaluateRetainedObservationStatus(signal, now) : "UNKNOWN";
  gate.state = status === "STALE" ? "STALE" : "MISSING";
}

export function applyCanonicalTransition(snapshot: Snapshot) {
  const now = snapshot.snapshot_at;
  snapshot.b2.slow.forEach((gate, index) => {
    demoteUnconfirmingGate(gate, signalForGate(snapshot, B2_SLOW_SIGNAL_IDS[index]), now);
  });
  snapshot.b2.fast.forEach((gate, index) => {
    demoteUnconfirmingGate(gate, signalForGate(snapshot, B2_FAST_SIGNAL_IDS[index]), now);
  });

  const slowConfirmed = snapshot.b2.slow.every((gate, index) => (
    gate.state === "SATISFIED" && evidenceCanConfirmGate(signalForGate(snapshot, B2_SLOW_SIGNAL_IDS[index]), now)
  ));
  const fastMarketFunding = snapshot.b2.fast[0].state === "SATISFIED"
    && snapshot.b2.fast[1].state === "SATISFIED"
    && evidenceCanConfirmGate(signalForGate(snapshot, B2_FAST_SIGNAL_IDS[0]), now)
    && evidenceCanConfirmGate(signalForGate(snapshot, B2_FAST_SIGNAL_IDS[1]), now);
  const discreteForcedFlow = snapshot.b2.fast[2].state === "SATISFIED"
    && evidenceCanConfirmGate(signalForGate(snapshot, B2_FAST_SIGNAL_IDS[2]), now);
  const b2Confirmed = slowConfirmed || fastMarketFunding || discreteForcedFlow;
  if (!b2Confirmed || !["A", "B1"].includes(snapshot.state.code)) return { changed: false, path: null as "slow" | "fast" | null };
  snapshot.state = {
    ...snapshot.state,
    code: "B2",
    label: "Confirmed deterioration",
    posture: "MONETIZE WHILE LIQUIDITY EXISTS",
    interpretation: "A canonical slow-distribution or fast-shock path is confirmed. Staged direct monetization now overrides position-level conviction.",
  };
  return { changed: true, path: slowConfirmed ? "slow" as const : "fast" as const };
}
