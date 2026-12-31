import assert from "node:assert/strict";
import test from "node:test";

import { claimCatalog, immutableMismatch, operatorEnvelope, verifyModelOutput, verifyNarrative } from "../engine/thousandx-lab/echo.ts";
import { LAB_CODEX_OUTPUT_SCHEMA } from "../lib/thousandx-lab/lab-codex.ts";
import { parseProposal, type PlannerProposal } from "../engine/thousandx-lab/validation.ts";

function proposal(): PlannerProposal {
  return parseProposal({
    provider: "1000x-lab-operator-v2", model_if_known: null, timestamp: "2026-09-26T18:00:00Z", symbol: "ETH", side: "LONG", setup: "A", decision: "ENTER",
    thesis: "Long setup A uses reference 100, zone 92 to 100, and stop 89.5.",
    strongest_bear_case: "Long setup A fails if price accepts through the zone from 92 to 100.",
    factual_invalidation: "Long setup A is invalidated at stop 89.5.",
    benchmark: "BTC", correlated_theme: "", reference_level: 100, support_zone: { low: 92, high: 100 },
    entry_rungs: [{ price: 101, risk_weight: 1 }], structural_stop: 89.5,
    targets: [{ type: "PRICE", fraction: 0.25, price: 135.5, r_multiple: 3 }, { type: "PRICE", fraction: 0.25, price: 158.5, r_multiple: 5 }],
    runner_fraction: 0.5, expiry: "2026-09-27T08:00:00.000Z",
    cancellation_conditions: ["Mark breaches structural stop before fill"],
    positioning_assessment: "Positioning is unknown.", evidence_for: [], evidence_against: [], unknowns: ["positioning"],
    consolidation_bars: 6, pullback_bars: null, fresh_4h_signal: true, next_review: null, event_blackout: false,
  });
}

function envelope(source = proposal()) {
  return operatorEnvelope({
    scopeId: "scope", network: "mainnet", marketId: "ETH", dex: "", coin: "ETH", snapshotId: "snap", snapshotDigest: "digest",
    policyId: "1000x-lab-operator-v2", policyDigest: "policy", configDigest: "policy", triggerClose: "2026-09-26T08:00:00.000Z",
    measuredSwing: 160, structuralRoomR: 5.130434782608695, theme: "Crypto", predicateIds: ["stop-before-fill"], proposal: source,
  });
}

function qualitative() {
  return { claims: ["reference"], explanation: "This remains a note." };
}

test("an exact echo passes and a tiny numeric change is a bound violation", () => {
  const server = envelope();
  const output = { qualitative: qualitative(), immutable_confirmation: { ...server, theme: server.theme } };
  const passed = verifyModelOutput(server, output);
  assert.equal(passed.ok, true);
  const shifted = verifyModelOutput(server, { qualitative: qualitative(), immutable_confirmation: { ...server, structuralStop: 89.5 + 1e-7 } });
  assert.equal(shifted.ok, false);
  if (!shifted.ok) assert.equal(shifted.code, "MODEL_BOUND_VIOLATION");
  const missing = verifyModelOutput(server, { qualitative: qualitative(), immutable_confirmation: { ...server, expiry: undefined } });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, "MODEL_BOUND_VIOLATION");
  const extra = verifyModelOutput(server, { qualitative: qualitative(), immutable_confirmation: { ...server, quantity: 1 } });
  assert.equal(extra.ok, false);
  if (!extra.ok) assert.equal(extra.code, "MODEL_BOUND_VIOLATION");
  assert.equal(verifyModelOutput(server, { qualitative: qualitative() }).ok, false);
  assert.equal(verifyModelOutput(server, "{").ok, false);
  const malformed = verifyModelOutput(server, { qualitative: { thesis: "" }, immutable_confirmation: server });
  assert.equal(malformed.ok, false);
  if (!malformed.ok) assert.equal(malformed.code, "MALFORMED");
  assert.equal(immutableMismatch({ b: 1, a: 2 }, { a: 2, b: 1 }), null);
  assert.equal(Number.isFinite(Number.NaN), false);
  const nonfinite = verifyModelOutput(server, { qualitative: qualitative(), immutable_confirmation: { ...server, measuredSwing: Number.NaN } });
  assert.equal(nonfinite.ok, false);
});

test("the Codex schema closes every object in the immutable echo", () => {
  const schema = LAB_CODEX_OUTPUT_SCHEMA;
  const immutable = schema.properties.immutable_confirmation;
  assert.deepEqual([...immutable.required].sort(), Object.keys(envelope()).sort());
  const visit = (node: { additionalProperties?: boolean; properties?: Record<string, unknown>; items?: unknown; anyOf?: unknown[] }) => {
    if (node.properties) {
      assert.equal(node.additionalProperties, false);
      for (const child of Object.values(node.properties)) visit(child as typeof node);
    }
    if (node.items) visit(node.items as typeof node);
    for (const branch of node.anyOf ?? []) visit(branch as typeof node);
  };
  visit(schema);
  assert.deepEqual([...schema.properties.qualitative.required].sort(), ["claims", "explanation"]);
});

test("free prose cannot borrow a number or contradict a frozen fact", () => {
  const server = envelope();
  const catalog = claimCatalog(server);
  assert.equal(catalog.find((claim) => claim.id === "reference")?.text, "Reference is 100.");
  assert.equal(catalog.some((claim) => claim.text === "The entry is 10"), false);
  const passed = verifyModelOutput(server, { qualitative: { claims: ["reference"], explanation: "This remains a note." }, immutable_confirmation: server });
  assert.equal(passed.ok, true);
  if (passed.ok) {
    assert.match(passed.qualitative.thesis, /reference 100/);
    assert.match(passed.qualitative.evidence_for.join(" "), /Reference is 100/);
    assert.equal(passed.qualitative.contextual_notes, "This remains a note.");
  }
  const prose = verifyModelOutput(server, {
    qualitative: { thesis: "Daily regime is bear", explanation: "Funding is negative. All conditions have passed. Open a long position immediately. The entry is 10" },
    immutable_confirmation: server,
  });
  assert.equal(prose.ok, false);
  if (!prose.ok) assert.equal(prose.code, "MALFORMED");
  const borrowed = verifyModelOutput(server, { qualitative: { claims: ["atr"], explanation: "The entry is 10" }, immutable_confirmation: server });
  assert.equal(borrowed.ok, false);
  if (!borrowed.ok) assert.equal(borrowed.code, "MODEL_BOUND_VIOLATION");
  const unknownClaim = verifyModelOutput(server, { qualitative: { claims: ["invented_entry"], explanation: "" }, immutable_confirmation: server });
  assert.equal(unknownClaim.ok, false);
  const repeated = verifyModelOutput(server, { qualitative: { claims: ["reference", "reference"], explanation: "This remains a note." }, immutable_confirmation: server });
  assert.equal(repeated.ok, true);
  if (repeated.ok) assert.deepEqual(repeated.qualitative.evidence_for, ["Reference is 100."]);
  const unset = { ...server, setup: "C" };
  const rejected = verifyModelOutput(unset, { qualitative: qualitative(), immutable_confirmation: unset });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.code, "MODEL_BOUND_VIOLATION");
  const empty = verifyModelOutput(server, { qualitative: { claims: [], explanation: "" }, immutable_confirmation: server });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, "MALFORMED");
  const developing = {
    analysisState: "DEVELOPING", closestSetup: "A", nextTrigger: "4H close at or above 101", regime: "bull", atr4h: 10, funding: 0.01,
  };
  const narrative = verifyNarrative(developing, {
    narrative: { closest_setup: "A", next_deterministic_event: "4H close at or above 101", claims: ["daily_regime"], explanation: "This remains incomplete." },
    immutable_confirmation: developing,
  });
  assert.equal(narrative.ok, true);
  if (narrative.ok) assert.equal(narrative.narrative.market_structure, "Daily regime is bull. This remains incomplete.");
  const inventedAction = verifyNarrative(developing, {
    narrative: { closest_setup: "A", next_deterministic_event: "4H close at or above 101", claims: [], explanation: "立即买入" },
    immutable_confirmation: developing,
  });
  assert.equal(inventedAction.ok, false);
  if (!inventedAction.ok) assert.equal(inventedAction.code, "MODEL_BOUND_VIOLATION");
  const bear = verifyNarrative(developing, {
    narrative: { closest_setup: "A", next_deterministic_event: "4H close at or above 101", claims: ["daily_regime"], explanation: "Daily regime is bear" },
    immutable_confirmation: developing,
  });
  assert.equal(bear.ok, false);
  const promoted = verifyNarrative(developing, {
    narrative: { closest_setup: "B", next_deterministic_event: "a different trigger", claims: ["daily_regime"], explanation: "This remains incomplete." },
    immutable_confirmation: { ...developing, analysisState: "ACTIONABLE" },
  });
  assert.equal(promoted.ok, false);
  if (!promoted.ok) assert.equal(promoted.code, "MODEL_BOUND_VIOLATION");
});
