import { createHash } from "node:crypto";
import type { HyperliquidOrder } from "@/data/hyperliquid";
import type { PerpAnalysisOrder, PerpAnalysisPacket, PerpAnalysisTimeframe } from "@/data/perp-analysis";
import type { LlmDisagreement, LlmPerpAnalysis, PerpLlmResult } from "@/data/perp-llm-analysis";
import { PerpLlmError } from "@/data/perp-llm-analysis";
import { classifyPerpPositionRisk } from "@/engine/perp-risk";
import {
  formatLlmModelLabel,
  parseCodexStructuredOutput,
  resolveCodexConfig,
  runCodexExec,
} from "@/lib/perp-codex";
import { PERP_LLM_ANALYSIS_PROMPT } from "@/lib/perp-llm-prompt";

export type CodexRunner = (input: {
  packet: PerpAnalysisPacket;
  payloadJson: string;
  prompt: string;
  model: string;
  reasoningEffort: string;
}) => Promise<{
  analysis?: LlmPerpAnalysis;
  rawText?: string;
  usage?: Record<string, number>;
  exitCode: number | null;
}>;

export type PerpLlmStore = {
  cache: Map<string, PerpLlmResult>;
  inflight: Map<string, Promise<PerpLlmResult>>;
};

const defaultStore: PerpLlmStore = { cache: new Map(), inflight: new Map() };

export function createPerpLlmStore(): PerpLlmStore {
  return { cache: new Map(), inflight: new Map() };
}

function round(value: number | null | undefined, digits: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Round prices into 0.5% buckets so tiny mark ticks do not spend another Codex call. */
function bucketPrice(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value === 0) return value ?? null;
  const coarse = Number(value.toPrecision(2));
  const step = Math.abs(coarse || value) * 0.005;
  return Math.round(value / step) * step;
}

function orderFingerprint(item: PerpAnalysisOrder) {
  const order: HyperliquidOrder = item.order;
  return {
    id: order.id,
    kind: order.kind,
    side: order.side,
    trigger: bucketPrice(order.triggerPrice),
    limit: bucketPrice(order.limitPrice),
    size: round(order.size, 6),
    tpsl: order.isPositionTpsl,
    reduceOnly: order.reduceOnly,
  };
}

function latestCandle(packet: PerpAnalysisPacket, interval: PerpAnalysisTimeframe) {
  const candles = packet.timeframes[interval]?.candles ?? [];
  const last = candles.at(-1);
  return last ? { t: last.closedAt ?? last.startedAt, c: bucketPrice(last.close) } : null;
}

export function fingerprintPerpAnalysisPacket(packet: PerpAnalysisPacket): string {
  const canonical = {
    symbol: packet.symbol,
    side: packet.position.side,
    size: round(packet.position.size, 6),
    entry: bucketPrice(packet.position.entryPrice),
    mark: bucketPrice(packet.position.markPrice),
    leverage: round(packet.position.leverage, 2),
    liquidation: bucketPrice(packet.position.liquidationPrice),
    stops: packet.orders.stopLosses.map(orderFingerprint),
    takeProfits: packet.orders.takeProfits.map(orderFingerprint),
    pendingAdds: packet.orders.pendingAdds.map(orderFingerprint),
    protection: packet.risk.protection,
    riskPct: round(packet.risk.riskPctOfAccount, 2),
    givebackPct: round(packet.risk.givebackPctOfAccount, 2),
    maxPlanned: round(packet.risk.maxPlannedRiskPnl, 2),
    candles: {
      "1d": latestCandle(packet, "1d"),
      "4h": latestCandle(packet, "4h"),
      "1h": latestCandle(packet, "1h"),
      "15m": latestCandle(packet, "15m"),
    },
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function compactPerpPacketForCodex(packet: PerpAnalysisPacket) {
  const position = { ...packet.position };
  delete position.historicalFills;
  return {
    version: packet.version,
    symbol: packet.symbol,
    marketId: packet.marketId,
    position,
    risk: packet.risk,
    portfolioContext: packet.portfolioContext,
    orders: packet.orders,
    takeProfitPath: packet.takeProfitPath,
    timeframes: Object.fromEntries(Object.entries(packet.timeframes).map(([interval, data]) => [interval, {
      summary: data.summary,
      candles: data.candles.map((candle) => ({ t: candle.startedAt, o: candle.open, h: candle.high, l: candle.low, c: candle.close, v: candle.volume })),
    }])),
  };
}

function trendFromText(text: string): "BULLISH" | "BEARISH" | "MIXED" | null {
  const lower = text.toLowerCase();
  const bull = /\bbullish\b/.test(lower);
  const bear = /\bbearish\b/.test(lower);
  const mixed = /\bmixed\b/.test(lower);
  if (mixed || (bull && bear)) return "MIXED";
  if (bull) return "BULLISH";
  if (bear) return "BEARISH";
  return null;
}

export function findLlmDisagreements(packet: PerpAnalysisPacket, analysis: LlmPerpAnalysis): LlmDisagreement[] {
  const disagreements: LlmDisagreement[] = [];
  const pairs: Array<[PerpAnalysisTimeframe, string, string]> = [
    ["1d", "1D", analysis.timeframeAlignment.daily],
    ["4h", "4H", analysis.timeframeAlignment.fourHour],
    ["1h", "1H", analysis.timeframeAlignment.oneHour],
    ["15m", "15m", analysis.timeframeAlignment.fifteenMinute],
  ];
  for (const [interval, topic, text] of pairs) {
    const ce = packet.timeframes[interval].summary.classification;
    const llm = trendFromText(text);
    if (llm && llm !== ce) disagreements.push({ topic, ce, llm: text });
  }
  const riskPct = packet.risk.riskPctOfAccount;
  if (riskPct != null) {
    const ce = classifyPerpPositionRisk(riskPct).level;
    const llm = analysis.riskAssessment;
    const aggressive = /too aggressive|excessive|too large|oversized|too much risk/.test(llm.toLowerCase());
    const modest = /modest|conservative|negligible|small risk|low risk/.test(llm.toLowerCase());
    if ((ce === "LOW" || ce === "NORMAL") && aggressive) disagreements.push({ topic: "risk", ce, llm });
    if ((ce === "HIGH" || ce === "EXTREME") && modest) disagreements.push({ topic: "risk", ce, llm });
  }
  return disagreements;
}

function logAnalysis(fields: Record<string, unknown>) {
  console.info("[perp-llm]", JSON.stringify(fields));
}

async function invokeRunner(
  packet: PerpAnalysisPacket,
  options: {
    runner?: CodexRunner;
    model: string;
    reasoningEffort: string;
    timeoutMs?: number;
  },
): Promise<{ analysis: LlmPerpAnalysis; usage?: Record<string, number>; exitCode: number | null }> {
  const payloadJson = JSON.stringify(compactPerpPacketForCodex(packet));
  if (options.runner) {
    const run = await options.runner({
      packet,
      payloadJson,
      prompt: PERP_LLM_ANALYSIS_PROMPT,
      model: options.model,
      reasoningEffort: options.reasoningEffort,
    });
    const analysis = run.analysis ?? parseCodexStructuredOutput(run.rawText ?? "");
    return { analysis, usage: run.usage, exitCode: run.exitCode };
  }
  const run = await runCodexExec(payloadJson, { model: options.model, reasoningEffort: options.reasoningEffort }, options.timeoutMs);
  return { analysis: run.analysis, usage: run.usage, exitCode: run.exitCode };
}

export async function analyzePerpWithCodex(
  packet: PerpAnalysisPacket,
  options: {
    refresh?: boolean;
    store?: PerpLlmStore;
    runner?: CodexRunner;
    now?: () => Date;
    config?: { model: string; reasoningEffort: string };
    timeoutMs?: number;
  } = {},
): Promise<PerpLlmResult> {
  const store = options.store ?? defaultStore;
  const config = options.config ?? resolveCodexConfig();
  const fingerprint = fingerprintPerpAnalysisPacket(packet);
  const startedAt = (options.now ?? (() => new Date()))();
  const startedMs = Date.now();

  if (!options.refresh) {
    const cached = store.cache.get(fingerprint);
    if (cached) {
      const result = { ...cached, source: "cached" as const, durationMs: Date.now() - startedMs };
      logAnalysis({
        symbol: packet.symbol,
        model: result.model,
        reasoningEffort: result.reasoningEffort,
        cached: true,
        fingerprint,
        startedAt: startedAt.toISOString(),
        endedAt: (options.now ?? (() => new Date()))().toISOString(),
        durationMs: result.durationMs,
        ok: true,
        exitCode: result.exitCode,
      });
      return result;
    }
  }

  const inflightKey = options.refresh ? `${packet.position.id}:refresh` : packet.position.id;
  const existing = store.inflight.get(inflightKey);
  if (existing) return existing;

  const job = (async () => {
    try {
      const run = await invokeRunner(packet, { runner: options.runner, model: config.model, reasoningEffort: config.reasoningEffort, timeoutMs: options.timeoutMs });
      const analyzedAt = (options.now ?? (() => new Date()))();
      const result: PerpLlmResult = {
        analysis: run.analysis,
        source: "fresh",
        analyzedAt: analyzedAt.toISOString(),
        model: config.model,
        reasoningEffort: config.reasoningEffort,
        modelLabel: formatLlmModelLabel(config.model, config.reasoningEffort),
        fingerprint,
        disagreements: findLlmDisagreements(packet, run.analysis),
        durationMs: Date.now() - startedMs,
        usage: run.usage,
        exitCode: run.exitCode,
      };
      store.cache.set(fingerprint, result);
      logAnalysis({
        symbol: packet.symbol,
        model: result.model,
        reasoningEffort: result.reasoningEffort,
        cached: false,
        fingerprint,
        startedAt: startedAt.toISOString(),
        endedAt: analyzedAt.toISOString(),
        durationMs: result.durationMs,
        ok: true,
        exitCode: result.exitCode,
      });
      return result;
    } catch (error) {
      logAnalysis({
        symbol: packet.symbol,
        model: config.model,
        reasoningEffort: config.reasoningEffort,
        cached: false,
        fingerprint,
        startedAt: startedAt.toISOString(),
        endedAt: (options.now ?? (() => new Date()))().toISOString(),
        durationMs: Date.now() - startedMs,
        ok: false,
        exitCode: error instanceof PerpLlmError ? error.code : null,
      });
      throw error;
    }
  })();

  store.inflight.set(inflightKey, job);
  try {
    return await job;
  } finally {
    if (store.inflight.get(inflightKey) === job) store.inflight.delete(inflightKey);
  }
}
