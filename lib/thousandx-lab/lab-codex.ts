import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { NARRATIVE_FIELDS, QUALITATIVE_FIELDS } from "@/engine/thousandx-lab/echo";
import { buildCodexExecArgs, classifyCodexFailure, resolveCodexBinary, resolveCodexConfig, type CodexConfig } from "@/lib/perp-codex";

export const LAB_PROMPT_VERSION = "1000x-lab-operator-v2-prompt-1";
export const LAB_NARRATIVE_PROMPT_VERSION = "1000x-lab-analysis-narrative-1";
export const LAB_CODEX_TIMEOUT_MS = 180_000;

export const LAB_CODEX_PROMPT = `You fill qualitative context for a 1000x Lab operator ticket.

PRECEDENCE:
1. Thesis Canon: portfolio-wide permission and sealed-speculation constraints.
2. docs/1000X_LAB.md: active, versioned Lab policy.
3. Server-supplied snapshot facts and immutable terms implementing that policy.

The general Perp Strategy Canon is not the Lab's pricing policy.
Never modify server terms or choose action, size, or state.
Report a policy/fact conflict as a diagnostic; do not resolve it by rewriting terms.

Return JSON with exactly two objects: qualitative and immutable_confirmation.
qualitative may contain only thesis, strongest_bear_case, positioning_assessment, evidence_for, evidence_against, unknowns, factual_invalidation, and contextual_notes.
Ground every claim in the supplied facts. Missing evidence stays unknown.
Copy immutable_confirmation exactly. Do not add, drop, or alter any field.`;

export const LAB_NARRATIVE_PROMPT = `You explain a 1000x Lab market assessment. The server has already chosen analysis_state.

You may explain current market structure, why the setup is incomplete, which supplied setup is closest, evidence for continuation, evidence against continuation, positioning, the next deterministic event, and unknowns.

You may not:
- promote DEVELOPING or NO_SETUP to ACTIONABLE
- invent a setup other than the server's Setup A or Setup B
- propose an entry outside the server's deterministic A/B rules
- change levels, the next trigger, or a failed predicate
- choose size, leverage, or risk
- bypass a failed predicate

Return JSON with exactly two objects: narrative and immutable_confirmation.
narrative may contain only market_structure, why_incomplete, closest_setup, evidence_for_continuation, evidence_against_continuation, positioning, next_deterministic_event, and unknowns.
closest_setup and next_deterministic_event must equal the server values.
Copy immutable_confirmation exactly. Ground every claim in the supplied assessment. Missing evidence stays unknown.`;

const text = { type: "string" } as const;
const finite = { type: "number" } as const;
const nullableText = { anyOf: [{ type: "string" }, { type: "null" }] } as const;
const nullableFinite = { anyOf: [{ type: "number" }, { type: "null" }] } as const;

const supportZone = {
  type: "object",
  additionalProperties: false,
  required: ["low", "high"],
  properties: { low: finite, high: finite },
} as const;

const entryRung = {
  type: "object",
  additionalProperties: false,
  required: ["price", "risk_weight"],
  properties: { price: finite, risk_weight: finite },
} as const;

const target = {
  type: "object",
  additionalProperties: false,
  required: ["type", "fraction", "price", "r_multiple"],
  properties: {
    type: { type: "string", enum: ["R", "PRICE"] },
    fraction: finite,
    price: nullableFinite,
    r_multiple: nullableFinite,
  },
} as const;

const immutableConfirmation = {
  type: "object",
  additionalProperties: false,
  required: [
    "scopeId", "network", "marketId", "dex", "coin", "symbol", "side", "setup",
    "snapshotId", "snapshotDigest", "policyId", "policyDigest", "configDigest",
    "triggerClose", "reference", "measuredSwing", "structuralRoomR", "supportZone",
    "entryRungs", "structuralStop", "targets", "runnerFraction", "expiry",
    "cancellationPredicates", "cancellationConditions", "decision", "benchmark",
    "theme", "correlatedTheme", "consolidationBars", "pullbackBars", "fresh4hSignal",
    "nextReview", "eventBlackout", "provider", "timestamp", "modelIfKnown",
  ],
  properties: {
    scopeId: text,
    network: text,
    marketId: text,
    dex: text,
    coin: text,
    symbol: text,
    side: { type: "string", enum: ["LONG", "SHORT"] },
    setup: { type: "string", enum: ["A", "B"] },
    snapshotId: text,
    snapshotDigest: text,
    policyId: text,
    policyDigest: text,
    configDigest: text,
    triggerClose: text,
    reference: finite,
    measuredSwing: finite,
    structuralRoomR: finite,
    supportZone,
    entryRungs: { type: "array", items: entryRung },
    structuralStop: finite,
    targets: { type: "array", items: target },
    runnerFraction: finite,
    expiry: text,
    cancellationPredicates: { type: "array", items: text },
    cancellationConditions: { type: "array", items: text },
    decision: { type: "string", enum: ["ENTER", "WATCH", "REJECT"] },
    benchmark: text,
    theme: text,
    correlatedTheme: text,
    consolidationBars: nullableFinite,
    pullbackBars: nullableFinite,
    fresh4hSignal: { type: "boolean" },
    nextReview: nullableText,
    eventBlackout: { type: "boolean" },
    provider: text,
    timestamp: text,
    modelIfKnown: nullableText,
  },
} as const;

export const LAB_NARRATIVE_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["narrative", "immutable_confirmation"],
  properties: {
    narrative: {
      type: "object",
      additionalProperties: false,
      required: [...NARRATIVE_FIELDS],
      properties: {
        market_structure: text,
        why_incomplete: text,
        closest_setup: { type: "string", enum: ["A", "B", "none"] },
        evidence_for_continuation: { type: "array", items: text },
        evidence_against_continuation: { type: "array", items: text },
        positioning: text,
        next_deterministic_event: text,
        unknowns: { type: "array", items: text },
      },
    },
    immutable_confirmation: {
      type: "object",
      additionalProperties: false,
      required: [
        "analysisId", "analysisState", "side", "closestSetup", "closestTie", "nextTrigger", "regime", "btcRegime",
        "relReturn7d", "relReturn20d", "atr4h", "volumeRatio4h", "funding", "openInterest",
        "reference", "zoneLow", "zoneHigh", "stop", "failedA", "failedB", "missingA", "missingB",
      ],
      properties: {
        analysisId: text,
        analysisState: { type: "string", enum: ["DEVELOPING", "NO_SETUP"] },
        side: { anyOf: [{ type: "string", enum: ["LONG", "SHORT"] }, { type: "null" }] },
        closestSetup: { type: "string", enum: ["A", "B", "none"] },
        closestTie: { type: "boolean" },
        nextTrigger: text,
        regime: text,
        btcRegime: text,
        relReturn7d: nullableFinite,
        relReturn20d: nullableFinite,
        atr4h: nullableFinite,
        volumeRatio4h: nullableFinite,
        funding: nullableFinite,
        openInterest: nullableFinite,
        reference: nullableFinite,
        zoneLow: nullableFinite,
        zoneHigh: nullableFinite,
        stop: nullableFinite,
        failedA: { type: "array", items: text },
        failedB: { type: "array", items: text },
        missingA: { type: "array", items: text },
        missingB: { type: "array", items: text },
      },
    },
  },
} as const;

export const LAB_CODEX_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["qualitative", "immutable_confirmation"],
  properties: {
    qualitative: {
      type: "object",
      additionalProperties: false,
      required: [...QUALITATIVE_FIELDS],
      properties: {
        thesis: text,
        strongest_bear_case: text,
        positioning_assessment: text,
        evidence_for: { type: "array", items: text },
        evidence_against: { type: "array", items: text },
        unknowns: { type: "array", items: text },
        factual_invalidation: text,
        contextual_notes: text,
      },
    },
    immutable_confirmation: immutableConfirmation,
  },
} as const;

export type LabCodexResult = {
  ok: true;
  output: unknown;
  model: string;
  reasoningEffort: string;
} | {
  ok: false;
  status: "UNAVAILABLE" | "TIMEOUT" | "REJECTED";
  reason: string;
};

function childEnv(binary: string): NodeJS.ProcessEnv {
  const env = { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, HOME: process.env.HOME } as NodeJS.ProcessEnv;
  const binaryDir = path.dirname(binary);
  env.PATH = env.PATH ? `${binaryDir}${path.delimiter}${env.PATH}` : binaryDir;
  return env;
}

export async function runLabCodex(input: { promptContext: string; prompt?: string; schema?: unknown; config?: CodexConfig; timeoutMs?: number }): Promise<LabCodexResult> {
  let binary: string;
  try {
    binary = resolveCodexBinary();
  } catch (error) {
    return { ok: false, status: "UNAVAILABLE", reason: error instanceof Error ? error.message : "Codex is unavailable" };
  }
  const config = input.config ?? resolveCodexConfig();
  const workdir = mkdtempSync(path.join(os.tmpdir(), "ce-lab-codex-"));
  const schemaPath = path.join(workdir, "schema.json");
  const lastMessagePath = path.join(workdir, "last-message.json");
  writeFileSync(schemaPath, `${JSON.stringify(input.schema ?? LAB_CODEX_OUTPUT_SCHEMA)}\n`);
  const args = buildCodexExecArgs({
    model: config.model,
    reasoningEffort: config.reasoningEffort,
    schemaPath,
    lastMessagePath,
    workdir,
    prompt: `${input.prompt ?? LAB_CODEX_PROMPT}\n\n${input.promptContext}`,
  });
  try {
    const result = await new Promise<{ exitCode: number | null; timedOut: boolean; stderr: string }>((resolve, reject) => {
      const child = spawn(binary, args, { cwd: workdir, env: childEnv(binary), stdio: ["ignore", "pipe", "pipe"] });
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, input.timeoutMs ?? LAB_CODEX_TIMEOUT_MS);
      child.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (exitCode) => {
        clearTimeout(timer);
        resolve({ exitCode, timedOut, stderr });
      });
    });
    if (result.timedOut) return { ok: false, status: "TIMEOUT", reason: "Codex timed out" };
    if (result.exitCode !== 0) {
      const failure = classifyCodexFailure({ exitCode: result.exitCode, stderr: result.stderr });
      return { ok: false, status: "UNAVAILABLE", reason: failure.message };
    }
    const text = readFileSync(lastMessagePath, "utf8");
    return { ok: true, output: JSON.parse(text) as unknown, model: config.model, reasoningEffort: config.reasoningEffort };
  } catch (error) {
    const failure = classifyCodexFailure({ error: error as NodeJS.ErrnoException });
    const status = failure.code === "CODEX_TIMEOUT" ? "TIMEOUT" : "UNAVAILABLE";
    return { ok: false, status, reason: failure.message };
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
}
