import type {
  TradeReviewDashboard,
  TradeReviewFill,
  TradeReviewRecommendation,
} from "@/data/trade-review";
import { buildTradeReviewDashboard, reconstructCampaigns, reviewCampaign } from "@/engine/trade-review";
import { getTradeReviewStore, type TradeReviewStore } from "@/db/trade-review-store";
import { HyperliquidClient, normalizeHyperliquidAddress } from "@/lib/hyperliquid-client";

function finiteTime(value: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toReviewFill(fill: Awaited<ReturnType<HyperliquidClient["getHistoricalFills"]>>[number]): TradeReviewFill {
  return {
    id: fill.id, accountAddress: fill.accountAddress, marketId: fill.marketId, marketIdentityStatus: fill.marketIdentityStatus,
    coin: fill.coin, side: fill.side, direction: fill.direction, price: fill.price, size: fill.size, startPosition: fill.startPosition,
    closedPnl: fill.closedPnl, fee: fill.fee, feeToken: fill.feeToken, occurredAt: fill.timestamp, source: "HYPERLIQUID",
  };
}

function range(fills: TradeReviewFill[]) {
  const times = fills.map((fill) => finiteTime(fill.occurredAt)).filter((value): value is number => value !== null);
  return { oldest: times.length ? new Date(Math.min(...times)).toISOString() : null, newest: times.length ? new Date(Math.max(...times)).toISOString() : null };
}

async function writeDerivedState(store: TradeReviewStore): Promise<TradeReviewDashboard> {
  const data = await store.readData();
  const campaigns = reconstructCampaigns(data.fills);
  const reviews = campaigns.map((campaign) => reviewCampaign(campaign, data.recommendations));
  await store.replaceCampaigns(campaigns);
  await store.replaceReviews(reviews);
  const refreshed = await store.readData();
  return buildTradeReviewDashboard(refreshed.campaigns, refreshed.reviews, refreshed.recommendations, refreshed.lastSyncedAt);
}

export async function readTradeReviewDashboard(store?: TradeReviewStore): Promise<TradeReviewDashboard> {
  const source = store ?? await getTradeReviewStore();
  const data = await source.readData();
  return buildTradeReviewDashboard(data.campaigns, data.reviews, data.recommendations, data.lastSyncedAt);
}

/**
 * Import the two most recent official pages per account. Each page is capped
 * by Hyperliquid at 2,000 fills. A saturated second page is explicitly logged
 * as partial coverage instead of being called all-time history.
 */
export async function syncTradeReviewHistory({
  masterAddress,
  store = undefined as TradeReviewStore | undefined,
  client = new HyperliquidClient(),
}: {
  masterAddress: string;
  store?: TradeReviewStore;
  client?: HyperliquidClient;
}): Promise<TradeReviewDashboard> {
  const destination = store ?? await getTradeReviewStore();
  const normalizedMaster = normalizeHyperliquidAddress(masterAddress);
  const accounts = await client.getAccounts(normalizedMaster);
  const all: TradeReviewFill[] = [];
  const accountCoverage: Array<{ fills: number; oldest: string | null; newest: string | null; coverage: "FULL_AVAILABLE_WINDOW" | "PARTIAL_AVAILABLE_WINDOW" }> = [];

  for (const account of accounts) {
    const latest = (await client.getHistoricalFills(account.address)).map(toReviewFill);
    let imported = latest;
    const firstRange = range(latest);
    let coverage: "FULL_AVAILABLE_WINDOW" | "PARTIAL_AVAILABLE_WINDOW" = latest.length === 2_000 ? "PARTIAL_AVAILABLE_WINDOW" : "FULL_AVAILABLE_WINDOW";
    const oldest = firstRange.oldest ? Date.parse(firstRange.oldest) : NaN;
    if (latest.length === 2_000 && Number.isFinite(oldest) && oldest > 0) {
      const prior = (await client.getHistoricalFillsByTime(account.address, 0, oldest - 1)).map(toReviewFill);
      imported = [...latest, ...prior];
      coverage = prior.length === 2_000 ? "PARTIAL_AVAILABLE_WINDOW" : "FULL_AVAILABLE_WINDOW";
    }
    const unique = [...new Map(imported.map((fill) => [fill.id, fill])).values()];
    all.push(...unique);
    const observed = range(unique);
    accountCoverage.push({ fills: unique.length, oldest: observed.oldest, newest: observed.newest, coverage });
  }

  await destination.upsertFills(all);
  await destination.recordSync({ source: "HYPERLIQUID", fillsSeen: all.length, details: { accountCoverage, pageLimit: 2_000, maximumPagesImportedPerAccount: 2 } });
  return writeDerivedState(destination);
}

function validAction(value: unknown): value is TradeReviewRecommendation["action"] {
  return typeof value === "string" && ["ADD_NOW", "BID_RETEST", "MOMENTUM_ADD", "HOLD", "HOLD_NO_ADD", "PROTECT", "TAKE_PARTIAL", "REDUCE_RISK", "EXIT_INVALIDATED", "HOLD_ADD_BLOCKED", "MANUAL_REVIEW"].includes(value);
}

function validSetup(value: unknown): value is TradeReviewRecommendation["setupClass"] {
  return value === null || value === "RETEST_HOLD" || value === "BREAKOUT_ACCEPTANCE" || value === "SWEEP_RECLAIM" || value === "STRUCTURAL_REPAIR";
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Parse an externally supplied recommendation without filling any missing policy values. */
export function parseTradeReviewRecommendation(value: unknown): TradeReviewRecommendation {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Recommendation must be an object.");
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : null;
  const accountAddress = typeof raw.accountAddress === "string" ? normalizeHyperliquidAddress(raw.accountAddress) : null;
  const marketId = typeof raw.marketId === "string" && raw.marketId.trim() ? raw.marketId.trim() : null;
  const recordedAt = typeof raw.recordedAt === "string" && Number.isFinite(Date.parse(raw.recordedAt)) ? new Date(raw.recordedAt).toISOString() : null;
  const expiresAt = raw.expiresAt === null || raw.expiresAt === undefined ? null : typeof raw.expiresAt === "string" && Number.isFinite(Date.parse(raw.expiresAt)) ? new Date(raw.expiresAt).toISOString() : null;
  const strategyVersion = typeof raw.strategyVersion === "string" && raw.strategyVersion.trim() ? raw.strategyVersion.trim() : null;
  const setupClass = raw.setupClass ?? null;
  if (!id || !accountAddress || !marketId || !recordedAt || !strategyVersion || !validAction(raw.action) || !validSetup(setupClass)) {
    throw new Error("Recommendation requires id, accountAddress, marketId, recordedAt, strategyVersion, and a canonical action.");
  }
  const zone = raw.entryZone;
  const entryZone = zone && typeof zone === "object" && !Array.isArray(zone) && finiteOrNull((zone as Record<string, unknown>).low) !== null && finiteOrNull((zone as Record<string, unknown>).high) !== null
    ? { low: finiteOrNull((zone as Record<string, unknown>).low)!, high: finiteOrNull((zone as Record<string, unknown>).high)! }
    : null;
  if (entryZone && entryZone.low > entryZone.high) throw new Error("Recommendation entryZone.low must not exceed entryZone.high.");
  return {
    id, accountAddress, marketId, recordedAt, expiresAt, strategyVersion, action: raw.action, setupClass, entryZone,
    structuralStop: finiteOrNull(raw.structuralStop), entryRisk: finiteOrNull(raw.entryRisk), campaignRisk: finiteOrNull(raw.campaignRisk),
    bookRisk: finiteOrNull(raw.bookRisk), macroState: typeof raw.macroState === "string" ? raw.macroState : null,
    reasonCodes: Array.isArray(raw.reasonCodes) ? raw.reasonCodes.filter((item): item is string => typeof item === "string") : [],
    responseWindowMs: finiteOrNull(raw.responseWindowMs),
  };
}

export async function recordTradeReviewRecommendations(recommendations: TradeReviewRecommendation[], store?: TradeReviewStore): Promise<TradeReviewDashboard> {
  const destination = store ?? await getTradeReviewStore();
  await destination.upsertRecommendations(recommendations);
  return writeDerivedState(destination);
}
