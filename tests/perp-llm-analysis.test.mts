import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { PerpAnalysisPacket } from "../data/perp-analysis.ts";
import type { LlmPerpAnalysis } from "../data/perp-llm-analysis.ts";
import { LLM_PERP_ANALYSIS_JSON_SCHEMA, validateLlmPerpAnalysis } from "../data/perp-llm-analysis.ts";
import { PERP_LLM_ANALYSIS_PROMPT } from "../lib/perp-llm-prompt.ts";
import {
  buildCodexExecArgs,
  classifyCodexFailure,
  formatLlmModelLabel,
  parseCodexStructuredOutput,
  parseCodexUsage,
  resolveCodexConfig,
} from "../lib/perp-codex.ts";
import {
  compactPerpPacketForCodex,
  createPerpLlmStore,
  findLlmDisagreements,
  fingerprintPerpAnalysisPacket,
  analyzePerpWithCodex,
} from "../lib/perp-llm-analysis.ts";

function analysis(overrides: Partial<LlmPerpAnalysis> = {}): LlmPerpAnalysis {
  return {
    verdict: "HOLD",
    confidence: "medium",
    setup: "Bullish continuation",
    thesis: "Higher-timeframe structure remains intact.",
    timeframeAlignment: {
      daily: "Bullish trend, price above EMAs.",
      fourHour: "Bullish, holding higher lows.",
      oneHour: "Mixed after a pullback.",
      fifteenMinute: "Short-term chop into support.",
    },
    entryAssessment: "Original entry is acceptable, not stretched.",
    stopAssessment: "Stop sits beyond 4h structure.",
    takeProfitAssessment: "TPs scale out before daily resistance.",
    riskAssessment: "Defined risk is assertive but acceptable.",
    strongestBearCase: "A daily close back under the 20 EMA would flip the thesis.",
    invalidation: "Daily close below 170 with 4h structure break.",
    suggestedAction: "Hold the current size. Do not add while 15m is extended.",
    addZone: { low: 172, high: 176, rationale: "Only if 4h support holds." },
    warnings: ["Pending add would increase giveback."],
    dataLimitations: [],
    ...overrides,
  };
}

function packet(overrides: Partial<PerpAnalysisPacket> = {}): PerpAnalysisPacket {
  const stop = {
    order: {
      id: "stop-1", marketId: "SOL", coin: "SOL", kind: "STOP_LOSS" as const, side: "SELL" as const,
      limitPrice: null, triggerPrice: 170, triggerCondition: "lte", orderType: "Stop Market", size: 2,
      originalSize: 2, reduceOnly: true, isTrigger: true, isPositionTpsl: false, timestamp: "2026-08-27T12:00:00.000Z",
    },
    remainingPositionSizeAfter: 0,
    distanceFromMarkPct: -5.55,
    percentOfOpenPosition: 100,
    estimatedRealizedPnlIfFilled: null,
    projectedCampaignFloorAfterFill: null,
    scenarioLabel: null,
  };
  const base: PerpAnalysisPacket = {
    version: "perp-analysis-packet/1",
    generatedAt: "2026-08-27T14:00:00.000Z",
    symbol: "SOL",
    marketId: "SOL",
    position: {
      id: "SOL:master", accountId: "master", accountAddress: "0x1", accountName: null, dex: "",
      marketId: "SOL", coin: "SOL", displaySymbol: "SOL", side: "LONG", size: 2, entryPrice: 100, markPrice: 180,
      positionValue: 360, unrealizedPnl: 160, returnOnEquity: 0.8, leverage: 5, marginMode: "cross", marginUsed: 72,
      liquidationPrice: 70, fundingSinceOpen: 1, fundingAllTime: 1, funding: 0.0001, openInterest: 1, previousDayPrice: 175,
      dayNotionalVolume: 1, distanceToLiquidationPct: 61, notionalToAccountValuePct: 3.6, unrealizedPnlToAccountValuePct: 1.6,
      orders: [stop.order], recentFills: [], historicalFills: [{
        id: "fill-old", marketId: "SOL", coin: "SOL", direction: "Open Long", side: "BUY", price: 100, size: 2,
        closedPnl: 0, fee: 0.1, feeToken: "USDC", timestamp: "2026-08-01T00:00:00.000Z", startPosition: 0, orderId: "1",
      }],
    },
    risk: {
      coveragePct: 100, simulatedExposure: 2, expectedStopPnl: -20, currentOpenRiskPnl: -20,
      pendingIncrementalRiskPnl: 0, maxPlannedRiskPnl: -20, currentAndOrdersWorstCasePnl: -20, netPnlAtStops: 140,
      campaignFloorPctOfAccount: 1.4, currentCampaignPnlAtMark: 160, givebackFromMark: -20, givebackDollars: 20,
      givebackPctOfAccount: 0.2, riskDollars: 20, riskPctOfAccount: 0.2, protection: "FULL", outcome: "PROTECTED_PROFIT",
      campaign: { status: "AVAILABLE", realizedPnl: 0, fees: -0.1, fillIds: ["fill-old"], limitation: null },
      simulationLimitation: null, hasUnavailableStopData: false,
      stopLegs: [{ orderId: "stop-1", quantity: 2, triggerPrice: 170, expectedPnl: -20, givebackFromMark: -20, positionWide: false }],
    },
    portfolioContext: { accountValue: 10000, accountRiskPct: 0.2, theme: "Crypto", themeRiskPct: 0.2 },
    orders: { stopLosses: [stop], takeProfits: [], pendingAdds: [] },
    takeProfitPath: {
      steps: [],
      totalQuantityCovered: 0,
      totalCoveragePct: null,
      runnerQuantityIfAllFill: 2,
      coverageExceedsPosition: false,
      hasNoTakeProfitPlan: true,
      coverageDataQualityWarning: null,
    },
    timeframes: {
      "1d": {
        summary: {
          classification: "BULLISH", price: 180, ema20: 160, ema50: 140, rsi14: 62, atr14: 8,
          priceVsEma20Pct: 12.5, priceVsEma50Pct: 28.6, swingHigh: 185, swingLow: 150, tradingRange: 35,
          currentVolume: 10, averageVolume20: 8, volumeVsAverage: 1.25,
        },
        candles: [{
          marketId: "SOL", interval: "1d", startedAt: "2026-08-26T00:00:00.000Z", closedAt: "2026-08-26T23:59:59.000Z",
          open: 170, high: 185, low: 168, close: 180, volume: 10, trades: 4,
        }],
      },
      "4h": {
        summary: {
          classification: "BULLISH", price: 180, ema20: 175, ema50: 165, rsi14: 58, atr14: 3,
          priceVsEma20Pct: 2.8, priceVsEma50Pct: 9.1, swingHigh: 183, swingLow: 170, tradingRange: 13,
          currentVolume: 4, averageVolume20: 3, volumeVsAverage: 1.3,
        },
        candles: [{
          marketId: "SOL", interval: "4h", startedAt: "2026-08-27T08:00:00.000Z", closedAt: "2026-08-27T11:59:59.000Z",
          open: 176, high: 181, low: 175, close: 180, volume: 4, trades: 2,
        }],
      },
      "1h": {
        summary: {
          classification: "MIXED", price: 180, ema20: 179, ema50: 176, rsi14: 51, atr14: 1.2,
          priceVsEma20Pct: 0.5, priceVsEma50Pct: 2.3, swingHigh: 181, swingLow: 177, tradingRange: 4,
          currentVolume: 1, averageVolume20: 1, volumeVsAverage: 1,
        },
        candles: [{
          marketId: "SOL", interval: "1h", startedAt: "2026-08-27T13:00:00.000Z", closedAt: "2026-08-27T13:59:59.000Z",
          open: 179, high: 181, low: 178, close: 180, volume: 1, trades: 1,
        }],
      },
      "15m": {
        summary: {
          classification: "BEARISH", price: 180, ema20: 181, ema50: 182, rsi14: 42, atr14: 0.4,
          priceVsEma20Pct: -0.5, priceVsEma50Pct: -1.1, swingHigh: 182, swingLow: 179, tradingRange: 3,
          currentVolume: 0.4, averageVolume20: 0.5, volumeVsAverage: 0.8,
        },
        candles: [{
          marketId: "SOL", interval: "15m", startedAt: "2026-08-27T13:45:00.000Z", closedAt: "2026-08-27T13:59:59.000Z",
          open: 181, high: 181.2, low: 179.8, close: 180, volume: 0.4, trades: 1,
        }],
      },
    },
  };
  return {
    ...base,
    ...overrides,
    position: { ...base.position, ...overrides.position },
    risk: { ...base.risk, ...overrides.risk },
    orders: { ...base.orders, ...overrides.orders },
    timeframes: { ...base.timeframes, ...overrides.timeframes },
    portfolioContext: { ...base.portfolioContext, ...overrides.portfolioContext },
  };
}

test("LLM analysis schema describes the compact trade-management object", () => {
  const schema = LLM_PERP_ANALYSIS_JSON_SCHEMA;
  assert.equal(schema.type, "object");
  assert.equal(schema.additionalProperties, false);
  for (const key of ["verdict", "confidence", "setup", "thesis", "timeframeAlignment", "addZone", "warnings", "dataLimitations"]) {
    assert.ok(key in schema.properties);
  }
  assert.deepEqual(schema.properties.verdict.enum, ["ADD", "HOLD", "REDUCE", "EXIT", "WAIT"]);
});

test("valid structured Codex output is accepted and invalid output is rejected", () => {
  assert.deepEqual(validateLlmPerpAnalysis(analysis()), analysis());
  assert.throws(() => validateLlmPerpAnalysis({ ...analysis(), verdict: "BUY" }), /malformed|invalid/i);
  assert.throws(() => validateLlmPerpAnalysis({ ...analysis(), confidence: "extreme" }), /malformed|invalid/i);
  const missing = analysis() as unknown as Record<string, unknown>;
  delete missing.thesis;
  assert.throws(() => validateLlmPerpAnalysis(missing), /malformed|invalid/i);
  assert.throws(() => validateLlmPerpAnalysis("HOLD the trade"), /malformed|invalid/i);
});

test("fingerprint is stable for generatedAt noise and tiny mark ticks, and changes with material state", () => {
  const original = packet();
  const tick = packet({ position: { ...original.position, markPrice: 180.05 }, generatedAt: "2026-08-27T14:05:00.000Z" });
  assert.equal(fingerprintPerpAnalysisPacket(original), fingerprintPerpAnalysisPacket(tick));

  const stopped = packet({
    orders: {
      ...original.orders,
      stopLosses: [{
        ...original.orders.stopLosses[0],
        order: { ...original.orders.stopLosses[0].order, triggerPrice: 160 },
      }],
    },
  });
  assert.notEqual(fingerprintPerpAnalysisPacket(original), fingerprintPerpAnalysisPacket(stopped));

  const newerCandle = packet({
    timeframes: {
      ...original.timeframes,
      "15m": {
        ...original.timeframes["15m"],
        candles: [{ ...original.timeframes["15m"].candles[0], startedAt: "2026-08-27T14:00:00.000Z", closedAt: "2026-08-27T14:14:59.000Z", close: 181 }],
      },
    },
  });
  assert.notEqual(fingerprintPerpAnalysisPacket(original), fingerprintPerpAnalysisPacket(newerCandle));
});

test("Codex payload keeps V1 candle count but drops bulky unrelated history", () => {
  const source = packet({
    takeProfitPath: {
      steps: [{
        orderId: "tp-1", price: 200, quantity: 0.5, effectiveFillQuantity: 0.5, percentOfOpenPosition: 25,
        reduceOnly: true, orderType: "Limit", distanceFromMarkPct: 11.11, estimatedRealizedPnlIfFilled: 50,
        residualPositionQuantityAfter: 1.5, projectedRealizedCampaignPnlAfterFill: 50,
        projectedCampaignFloorAfterFill: 35, scenarioLabel: "hypothetical",
      }],
      totalQuantityCovered: 0.5, totalCoveragePct: 25, runnerQuantityIfAllFill: 1.5,
      coverageExceedsPosition: false, hasNoTakeProfitPlan: false, coverageDataQualityWarning: null,
    },
  });
  const compact = compactPerpPacketForCodex(source);
  assert.equal("historicalFills" in compact.position, false);
  assert.equal(compact.timeframes["1d"].candles[0].o, 170);
  assert.equal(compact.timeframes["1d"].candles[0].c, 180);
  assert.equal("marketId" in compact.timeframes["1d"].candles[0], false);
  assert.equal(compact.takeProfitPath.steps[0].projectedCampaignFloorAfterFill, 35);
  assert.equal(compact.takeProfitPath.steps[0].scenarioLabel, "hypothetical");
});

test("prompt forces ADD/HOLD/REDUCE/EXIT/WAIT comparison and forbids invented data", () => {
  for (const needle of [
    "ADD", "HOLD", "REDUCE", "EXIT", "WAIT",
    "thesis quality", "entry quality", "stop quality", "take-profit",
    "original risk", "current giveback", "incremental add risk", "worst-case",
    "do not invent", "dataLimitations", "high conviction", "averaging down",
  ]) {
    assert.match(PERP_LLM_ANALYSIS_PROMPT, new RegExp(needle, "i"));
  }
});

test("Codex CLI args are ephemeral, read-only, schema-bound, and ignore the CE repo", () => {
  const args = buildCodexExecArgs({
    model: "gpt-5.6-terra",
    reasoningEffort: "medium",
    schemaPath: "/tmp/schema.json",
    lastMessagePath: "/tmp/last.json",
    workdir: "/tmp/empty",
    prompt: "fixed-prompt",
  });
  assert.equal(args[0], "exec");
  assert.ok(args.includes("--ephemeral"));
  assert.ok(args.includes("--skip-git-repo-check"));
  assert.ok(args.includes("--ignore-user-config"));
  assert.ok(args.includes("--sandbox"));
  assert.equal(args[args.indexOf("--sandbox") + 1], "read-only");
  assert.ok(args.includes("--output-schema"));
  assert.ok(args.includes("--json"));
  assert.ok(args.includes("-m"));
  assert.equal(args[args.indexOf("-m") + 1], "gpt-5.6-terra");
  assert.ok(args.some((value) => value.includes("model_reasoning_effort") && value.includes("medium")));
  assert.ok(args.some((value) => value.includes("approval_policy") && value.includes("never")));
  assert.equal(args.at(-1), "fixed-prompt");
  assert.ok(!args.includes("--search"));
  assert.ok(!args.includes("--dangerously-bypass-approvals-and-sandbox"));
  assert.ok(!args.includes("workspace-write"));
});

test("config defaults to Sol medium and can be changed by env without code edits", () => {
  const previousModel = process.env.CE_CODEX_MODEL;
  const previousEffort = process.env.CE_CODEX_REASONING_EFFORT;
  delete process.env.CE_CODEX_MODEL;
  delete process.env.CE_CODEX_REASONING_EFFORT;
  try {
    assert.deepEqual(resolveCodexConfig(), { model: "gpt-5.6-sol", reasoningEffort: "medium" });
    process.env.CE_CODEX_MODEL = "gpt-5.4";
    process.env.CE_CODEX_REASONING_EFFORT = "high";
    assert.deepEqual(resolveCodexConfig(), { model: "gpt-5.4", reasoningEffort: "high" });
    assert.equal(formatLlmModelLabel("gpt-5.6-sol", "medium"), "Sol · Medium");
    assert.equal(formatLlmModelLabel("gpt-5.6-terra", "medium"), "Terra · Medium");
  } finally {
    if (previousModel === undefined) delete process.env.CE_CODEX_MODEL;
    else process.env.CE_CODEX_MODEL = previousModel;
    if (previousEffort === undefined) delete process.env.CE_CODEX_REASONING_EFFORT;
    else process.env.CE_CODEX_REASONING_EFFORT = previousEffort;
  }
});

test("Codex stderr and exit states map to typed CE errors", () => {
  assert.equal(classifyCodexFailure({ exitCode: null, timedOut: true, stderr: "", stdout: "" }).code, "CODEX_TIMEOUT");
  assert.equal(classifyCodexFailure({ exitCode: 1, timedOut: false, stderr: "Error: not logged in", stdout: "" }).code, "CODEX_NOT_AUTHENTICATED");
  assert.equal(classifyCodexFailure({ exitCode: 1, timedOut: false, stderr: "rate limit exceeded", stdout: "" }).code, "CODEX_RATE_LIMITED");
  assert.equal(classifyCodexFailure({ exitCode: 1, timedOut: false, stderr: "usage limit reached", stdout: "" }).code, "CODEX_USAGE_LIMIT");
  assert.equal(classifyCodexFailure({ error: Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" }) }).code, "CODEX_NOT_INSTALLED");
  assert.equal(classifyCodexFailure({ exitCode: 2, timedOut: false, stderr: "boom", stdout: "" }).code, "CODEX_UNAVAILABLE");
});

test("structured output parser accepts JSON or fenced JSON and rejects prose", () => {
  const body = analysis();
  assert.deepEqual(parseCodexStructuredOutput(JSON.stringify(body)), body);
  assert.deepEqual(parseCodexStructuredOutput("```json\n" + JSON.stringify(body) + "\n```"), body);
  assert.throws(() => parseCodexStructuredOutput("The verdict is HOLD because the trend is intact."), /malformed|invalid/i);
});

test("usage metadata is preserved when Codex JSONL includes it and ignored when absent", () => {
  const jsonl = [
    JSON.stringify({ type: "thread.started" }),
    JSON.stringify({ type: "turn.completed", usage: { input_tokens: 100, output_tokens: 40 } }),
  ].join("\n");
  assert.deepEqual(parseCodexUsage(jsonl), { input_tokens: 100, output_tokens: 40 });
  assert.equal(parseCodexUsage("not json"), undefined);
});

test("disagreements surface CE vs LLM conflict without scoring", () => {
  const disagreements = findLlmDisagreements(packet(), analysis({
    timeframeAlignment: {
      daily: "Bearish breakdown under the 20 EMA.",
      fourHour: "Bullish, holding higher lows.",
      oneHour: "Mixed after a pullback.",
      fifteenMinute: "Short-term chop into support.",
    },
    riskAssessment: "Too aggressive for current account risk.",
  }));
  assert.ok(disagreements.some((item) => item.topic === "1D" && item.ce === "BULLISH"));
  assert.ok(disagreements.some((item) => item.topic === "risk"));
});

test("unchanged analysis is cached and refresh forces a new Codex call", async () => {
  const store = createPerpLlmStore();
  let calls = 0;
  const runner = async () => {
    calls += 1;
    return { analysis: analysis(), usage: { input_tokens: 1, output_tokens: 1 }, exitCode: 0 };
  };
  const first = await analyzePerpWithCodex(packet(), { store, runner, now: () => new Date("2026-08-27T14:00:00.000Z") });
  const second = await analyzePerpWithCodex(packet({ generatedAt: "2026-08-27T14:01:00.000Z" }), { store, runner, now: () => new Date("2026-08-27T14:01:00.000Z") });
  const refreshed = await analyzePerpWithCodex(packet(), { store, runner, refresh: true, now: () => new Date("2026-08-27T14:02:00.000Z") });
  assert.equal(first.source, "fresh");
  assert.equal(second.source, "cached");
  assert.equal(refreshed.source, "fresh");
  assert.equal(calls, 2);
  assert.equal(first.modelLabel, "Sol · Medium");
});

test("concurrent requests for the same position share one Codex invocation", async () => {
  const store = createPerpLlmStore();
  let calls = 0;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const runner = async () => {
    calls += 1;
    await gate;
    return { analysis: analysis(), exitCode: 0 };
  };
  const first = analyzePerpWithCodex(packet(), { store, runner });
  const second = analyzePerpWithCodex(packet(), { store, runner });
  release();
  const results = await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(results[0].analysis.verdict, "HOLD");
  assert.equal(results[1].analysis.verdict, "HOLD");
});

test("refresh bypasses an in-flight initial analysis and forces a new Codex call", async () => {
  const store = createPerpLlmStore();
  let calls = 0;
  let releaseInitial: () => void = () => undefined;
  const initialGate = new Promise<void>((resolve) => { releaseInitial = resolve; });
  const runner = async () => {
    const call = ++calls;
    if (call === 1) await initialGate;
    return { analysis: analysis({ verdict: call === 1 ? "HOLD" : "WAIT" }), exitCode: 0 };
  };
  const initial = analyzePerpWithCodex(packet(), { store, runner });
  const refreshed = analyzePerpWithCodex(packet(), { store, runner, refresh: true });
  releaseInitial();
  const results = await Promise.all([initial, refreshed]);
  assert.equal(calls, 2);
  assert.equal(results[0].analysis.verdict, "HOLD");
  assert.equal(results[1].analysis.verdict, "WAIT");
  assert.equal(results[1].source, "fresh");
});

test("malformed Codex output is a controlled error, not a valid analysis", async () => {
  const store = createPerpLlmStore();
  await assert.rejects(
    () => analyzePerpWithCodex(packet(), {
      store,
      runner: async () => ({ rawText: "not json", exitCode: 0 }),
    }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "CODEX_MALFORMED_OUTPUT");
      return true;
    },
  );
});

test("timeout kills a hanging Codex process and returns a typed error", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ce-hang-codex-"));
  const bin = path.join(dir, "codex");
  writeFileSync(bin, `#!/usr/bin/env node
setInterval(() => {}, 1000);
`, { mode: 0o755 });
  const previous = process.env.CE_CODEX_BIN;
  process.env.CE_CODEX_BIN = bin;
  try {
    await assert.rejects(
      () => analyzePerpWithCodex(packet(), { store: createPerpLlmStore(), timeoutMs: 80 }),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, "CODEX_TIMEOUT");
        return true;
      },
    );
  } finally {
    if (previous === undefined) delete process.env.CE_CODEX_BIN;
    else process.env.CE_CODEX_BIN = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("spawned fake Codex binary is invoked with schema output and no API key", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ce-fake-codex-"));
  const bin = path.join(dir, "codex");
  writeFileSync(bin, `#!/usr/bin/env node
import fs from "node:fs";
if (process.env.OPENAI_API_KEY) {
  console.error("api key leaked");
  process.exit(3);
}
const out = process.argv[process.argv.indexOf("-o") + 1];
const analysis = {
  verdict: "WAIT", confidence: "low", setup: "Test", thesis: "Synthetic runner",
  timeframeAlignment: { daily: "Bullish", fourHour: "Bullish", oneHour: "Mixed", fifteenMinute: "Bearish" },
  entryAssessment: "ok", stopAssessment: "ok", takeProfitAssessment: "none", riskAssessment: "ok",
  strongestBearCase: "n/a", invalidation: "n/a", suggestedAction: "wait",
  addZone: { low: null, high: null, rationale: null }, warnings: [], dataLimitations: ["synthetic"]
};
let stdin = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { stdin += chunk; });
process.stdin.on("end", () => {
  fs.writeFileSync(out, JSON.stringify(analysis));
  fs.writeSync(1, JSON.stringify({ type: "turn.completed", usage: { input_tokens: 9, output_tokens: 4 } }) + "\\n");
});
`, { mode: 0o755 });
  const previous = process.env.CE_CODEX_BIN;
  process.env.CE_CODEX_BIN = bin;
  try {
    const result = await analyzePerpWithCodex(packet(), { store: createPerpLlmStore() });
    assert.equal(result.analysis.verdict, "WAIT");
    assert.equal(result.source, "fresh");
    assert.deepEqual(result.usage, { input_tokens: 9, output_tokens: 4 });
  } finally {
    if (previous === undefined) delete process.env.CE_CODEX_BIN;
    else process.env.CE_CODEX_BIN = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
