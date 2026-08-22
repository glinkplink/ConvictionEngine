import type { Snapshot } from "../data/canonical.ts";

export function applyCanonicalTransition(snapshot: Snapshot) {
  const slowConfirmed = snapshot.b2.slow.every((gate) => gate.state === "SATISFIED");
  const fastMarketFunding = snapshot.b2.fast[0].state === "SATISFIED" && snapshot.b2.fast[1].state === "SATISFIED";
  const discreteForcedFlow = snapshot.b2.fast[2].state === "SATISFIED";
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
