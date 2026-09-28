import assert from "node:assert/strict";
import test from "node:test";

import type { LabAssessment } from "../engine/thousandx-lab/assessment.ts";
import { emptyLabForm } from "../data/thousandx-lab.ts";
import { createAnalysisBusy, runLabAnalyze, type AnalyzeSessionEffects } from "../lib/thousandx-lab/analyze-session.ts";

function effects(events: string[]): AnalyzeSessionEffects {
  return {
    setSnapshotId: () => events.push("snapshot"),
    setAssessment: (value) => events.push(`assessment:${value?.analysisState ?? "none"}`),
    setMessage: (value) => events.push(`message:${value}`),
    setForm: () => events.push("form"),
    setNotice: () => events.push("notice"),
    setCheck: () => events.push("check"),
    setCampaignId: () => events.push("campaign"),
    setJevStatus: (value) => events.push(`jev:${value}`),
    refresh: async () => { events.push("refresh"); },
  };
}

const assessment = { analysisId: "analysis-1", analysisState: "ACTIONABLE" } as LabAssessment;

test("an input change during analyze releases the action lock, and a newer analyze keeps it", () => {
  const gate = createAnalysisBusy();
  const first = gate.begin();
  let busy = true;
  gate.clear();
  busy = false;
  assert.equal(gate.finish(first), false);
  assert.equal(busy, false);
  const second = gate.begin();
  busy = true;
  assert.equal(gate.finish(first), false);
  assert.equal(busy, true);
  gate.clear();
  busy = false;
  const third = gate.begin();
  busy = true;
  assert.equal(gate.finish(second), false);
  assert.equal(busy, true);
  assert.equal(gate.finish(third), true);
});

test("the frozen assessment and collection start before qualitative analysis finishes", async () => {
  const events: string[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let sawCollecting = false;
  const pending = runLabAnalyze({
    isCurrent: () => true,
    policyId: "1000x-lab-operator-v2",
    scopeId: "scope",
    marketId: "ETH",
    dex: "",
    coin: "ETH",
    client: {
      snapshot: async () => ({ snapshotId: "snap-1", assessment, levels: { status: "NO_STRUCTURE", predicate: "unused" } }),
      analyze: async () => {
        events.push("analyze-entered");
        assert.equal(sawCollecting, true);
        await gate;
        return { analysisState: "ACTIONABLE", proposal: { side: "LONG" }, campaignId: "campaign-1", check: { view: { snapshotId: "snap-1" } }, assessment };
      },
      jev: async () => {
        events.push("jev-call");
        return { collection: "captured", analysisId: "analysis-1", snapshotId: "snap-1" };
      },
      load: async () => ({}),
    },
    emptyForm: emptyLabForm,
    applyStructure: () => ({ form: emptyLabForm(), notice: null }),
    effects: {
      ...effects(events),
      setJevStatus: (value) => {
        events.push(`jev:${value}`);
        if (value === "collecting") sawCollecting = true;
      },
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(events.includes("assessment:ACTIONABLE"), true);
  assert.equal(events.includes("jev:collecting"), true);
  assert.equal(events.includes("analyze-entered"), true);
  assert.equal(events.includes("jev:captured"), true);
  release();
  await pending;
  assert.equal(events.includes("check"), true);
  assert.equal(events.includes("refresh"), true);
});

test("a stale scope and a failed enrichment do not drop the snapshot assessment or apply a late collection", async () => {
  const stale: string[] = [];
  let current = true;
  await runLabAnalyze({
    isCurrent: () => current,
    policyId: "1000x-lab-operator-v2",
    scopeId: "scope",
    marketId: "ETH",
    dex: "",
    coin: "ETH",
    client: {
      snapshot: async () => {
        current = false;
        return { snapshotId: "snap-1", assessment };
      },
      analyze: async () => { stale.push("analyze"); return {}; },
      jev: async () => { stale.push("jev"); return { collection: "captured" }; },
      load: async () => ({}),
    },
    emptyForm: emptyLabForm,
    applyStructure: () => ({ form: emptyLabForm(), notice: null }),
    effects: effects(stale),
  });
  assert.deepEqual(stale, []);

  const failed: string[] = [];
  await runLabAnalyze({
    isCurrent: () => true,
    policyId: "1000x-lab-operator-v2",
    scopeId: "scope",
    marketId: "ETH",
    dex: "",
    coin: "ETH",
    client: {
      snapshot: async () => ({ snapshotId: "snap-1", assessment }),
      analyze: async () => { throw new Error("qualitative analysis unavailable"); },
      jev: async () => ({ collection: "partially captured", reason: "missing evidence", analysisId: "analysis-1", snapshotId: "snap-1" }),
      load: async () => ({}),
    },
    emptyForm: emptyLabForm,
    applyStructure: () => ({ form: emptyLabForm(), notice: null }),
    effects: effects(failed),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(failed.includes("assessment:ACTIONABLE"), true);
  assert.match(failed.find((item) => item.startsWith("message:")) ?? "", /qualitative analysis unavailable/);
  assert.equal(failed.includes("jev:partially captured. missing evidence"), true);

  const refreshed: string[] = [];
  await runLabAnalyze({
    isCurrent: () => true,
    policyId: "1000x-lab-operator-v2",
    scopeId: "scope",
    marketId: "ETH",
    dex: "",
    coin: "ETH",
    client: {
      snapshot: async () => ({ snapshotId: "snap-1", assessment }),
      analyze: async () => ({ analysisState: "ACTIONABLE", proposal: { side: "LONG" }, check: { view: { snapshotId: "snap-1" } }, assessment }),
      jev: async () => ({ collection: "captured", analysisId: "other-analysis", snapshotId: "other-snap" }),
      load: async () => ({}),
    },
    emptyForm: emptyLabForm,
    applyStructure: () => ({ form: emptyLabForm(), notice: null }),
    effects: { ...effects(refreshed), refresh: async () => { throw new Error("refresh failed"); } },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(refreshed.includes("assessment:ACTIONABLE"), true);
  assert.equal(refreshed.includes("check"), true);
  assert.equal(refreshed.includes("message:refresh failed"), true);
  assert.equal(refreshed.includes("jev:captured"), false);
});

test("shadow collection settlement is reported even when the analyze request is no longer current", async () => {
  let settled = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let current = true;
  const events: string[] = [];
  const pending = runLabAnalyze({
    isCurrent: () => current,
    policyId: "1000x-lab-day0-v1",
    scopeId: "scope",
    marketId: "ETH",
    dex: "",
    coin: "ETH",
    client: {
      snapshot: async () => ({ snapshotId: "snap-1", assessment, levels: { status: "NO_STRUCTURE", predicate: "unused" } }),
      analyze: async () => ({ analysisState: "NO_SETUP", assessment }),
      jev: async () => {
        await gate;
        current = false;
        return { collection: "captured", analysisId: "analysis-1", snapshotId: "snap-1" };
      },
      load: async () => ({}),
    },
    emptyForm: emptyLabForm,
    applyStructure: () => ({ form: emptyLabForm(), notice: null }),
    effects: { ...effects(events), onShadowSettled: () => { settled += 1; } },
  });
  await pending;
  assert.equal(settled, 0);
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(settled, 1);
  assert.equal(events.includes("jev:captured"), false);
});
