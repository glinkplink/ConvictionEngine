import type {
  ReplayCandle, ReplayInterval, ReviewSide, TradeEventDecisionLink, TradeReviewCampaign,
  TradeReviewDashboard, TradeReviewFill, TradeReviewRecommendation,
} from "@/data/trade-review";
import type { HyperliquidAccountSnapshot } from "@/data/hyperliquid";
import { PERP_STRATEGY_CONFIG_VERSION, TRADE_REVIEW_ENGINE_VERSION } from "@/data/trade-review";
import { buildTradeReviewDashboard, reconstructCampaigns, reviewCampaign, stableFingerprint } from "@/engine/trade-review";
import { buildReplayMarketState, decisionIsValid, evaluatePerpState, REPLAY_INTERVALS } from "@/engine/perp-strategy";
import { getTradeReviewStore, type JournalWriteResult, type TradeReviewStore } from "@/db/trade-review-store";
import { HyperliquidClient, normalizeHyperliquidAddress } from "@/lib/hyperliquid-client";

const INTERVAL_MS: Record<ReplayInterval, number> = {
  "15m": 15 * 60_000, "30m": 30 * 60_000, "1h": 60 * 60_000, "4h": 4 * 60 * 60_000,
  "1d": 24 * 60 * 60_000, "1w": 7 * 24 * 60 * 60_000,
};
const LOOKBACK_BARS = 120;
const MAX_CANDLES_PER_REQUEST = 4_000;
const FILL_PAGE_LIMIT = 2_000;
/** Hyperliquid documents ~10k retained fills; live windows can be larger. Cap paging as a safety bound, not as a claim of completeness. */
const MAX_FILL_PAGES_PER_ACCOUNT = 16;

export type HyperliquidHistoricalFillPage = { fills: Awaited<ReturnType<HyperliquidClient["getHistoricalFills"]>>; rawCount: number };
export type HyperliquidFillFetchClient = Pick<HyperliquidClient, "getAccounts" | "getHistoricalFills" | "getHistoricalFillsByTime"> & Partial<Pick<HyperliquidClient, "getHistoricalFillPage" | "getHistoricalFillPageByTime">>;

export type AccountFillPageCoverage = {
  fills: number;
  oldest: string | null;
  newest: string | null;
  coverage: "FULL_AVAILABLE_WINDOW" | "PARTIAL_AVAILABLE_WINDOW";
  pagesFetched: number;
};

export type TradeReviewFillSyncResult = {
  importedFillCount: number;
  syncAttempted: boolean;
  error: string | null;
  status: "LIVE" | "STALE" | "SKIPPED";
  coverage: AccountFillPageCoverage["coverage"] | null;
};

export type TradeReviewDashboardFillSync = TradeReviewDashboard & {
  fillSync: TradeReviewFillSyncResult;
};

function finiteTime(value: string | null): number | null {
  if (!value) return null; const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed : null;
}
function toReviewFill(fill: Awaited<ReturnType<HyperliquidClient["getHistoricalFills"]>>[number]): TradeReviewFill {
  return { id: fill.id, accountAddress: fill.accountAddress, marketId: fill.marketId, marketIdentityStatus: fill.marketIdentityStatus,
    coin: fill.coin, side: fill.side, direction: fill.direction, price: fill.price, size: fill.size, startPosition: fill.startPosition,
    closedPnl: fill.closedPnl, fee: fill.fee, feeToken: fill.feeToken, occurredAt: fill.timestamp, source: "HYPERLIQUID" };
}
function range(fills: TradeReviewFill[]) {
  const times = fills.map((fill) => finiteTime(fill.occurredAt)).filter((value): value is number => value !== null);
  return { oldest: times.length ? new Date(Math.min(...times)).toISOString() : null, newest: times.length ? new Date(Math.max(...times)).toISOString() : null };
}

function oldestFillTimeMs(fills: Awaited<ReturnType<HyperliquidClient["getHistoricalFills"]>>): number | null {
  const times = fills.map((fill) => finiteTime(fill.timestamp)).filter((value): value is number => value !== null);
  return times.length ? Math.min(...times) : null;
}

function newestFillTimeMs(fills: Awaited<ReturnType<HyperliquidClient["getHistoricalFills"]>>): number | null {
  const times = fills.map((fill) => finiteTime(fill.timestamp)).filter((value): value is number => value !== null);
  return times.length ? Math.max(...times) : null;
}

function pageOverlapsKnownFills(
  fills: Awaited<ReturnType<HyperliquidClient["getHistoricalFills"]>>,
  knownFillIds: Set<string>,
): boolean {
  return fills.some((fill) => knownFillIds.has(toReviewFill(fill).id));
}

async function readLatestFillPage(client: HyperliquidFillFetchClient, address: string): Promise<HyperliquidHistoricalFillPage> {
  if (client.getHistoricalFillPage) return client.getHistoricalFillPage(address);
  const fills = await client.getHistoricalFills(address);
  return { fills, rawCount: fills.length };
}

async function readFillPageByTime(client: HyperliquidFillFetchClient, address: string, startTime: number, endTime: number): Promise<HyperliquidHistoricalFillPage> {
  if (client.getHistoricalFillPageByTime) return client.getHistoricalFillPageByTime(address, startTime, endTime);
  const fills = await client.getHistoricalFillsByTime(address, startTime, endTime);
  return { fills, rawCount: fills.length };
}

/** Pages Hyperliquid fills forward through the retained window until a short page, connection to the newest page, or the page cap. Incremental sync does not stop at newest-page overlap alone. */
export async function fetchAccountReviewFills({
  address,
  client,
  knownFillIds,
}: {
  address: string;
  client: HyperliquidFillFetchClient;
  knownFillIds?: Set<string>;
}): Promise<{ fills: TradeReviewFill[]; pagesFetched: number; coverage: AccountFillPageCoverage["coverage"]; connectedToNewest: boolean; historyIncomplete: boolean; droppedRows: boolean }> {
  const collected = new Map<string, TradeReviewFill>();
  const ingest = (raw: Awaited<ReturnType<HyperliquidClient["getHistoricalFills"]>>) => {
    for (const fill of raw) {
      if (!finiteTime(fill.timestamp)) {
        droppedRows = true;
        continue;
      }
      const review = toReviewFill(fill);
      collected.set(review.id, review);
    }
  };

  let pagesFetched = 0;
  let coverage: AccountFillPageCoverage["coverage"] = "FULL_AVAILABLE_WINDOW";
  let droppedRows = false;
  let sameMillisecondPageStall = false;
  let historyIncomplete = false;
  const incremental = Boolean(knownFillIds?.size);
  let newestPageIds: Set<string> | null = null;
  let connectedToNewest = false;

  const latestPage = await readLatestFillPage(client, address);
  const latest = latestPage.fills;
  pagesFetched += 1;
  ingest(latest);
  if (latest.length < latestPage.rawCount) droppedRows = true;
  newestPageIds = new Set(latest.map((fill) => toReviewFill(fill).id));
  const newestPageComplete = latestPage.rawCount < FILL_PAGE_LIMIT;
  connectedToNewest = newestPageComplete;

  if (incremental) {
    if (newestPageComplete && pageOverlapsKnownFills(latest, knownFillIds!)) {
      coverage = droppedRows ? "PARTIAL_AVAILABLE_WINDOW" : "FULL_AVAILABLE_WINDOW";
      return { fills: [...collected.values()], pagesFetched, coverage, connectedToNewest: true, historyIncomplete: droppedRows, droppedRows };
    }
    coverage = "PARTIAL_AVAILABLE_WINDOW";
  } else if (newestPageComplete) {
    coverage = droppedRows ? "PARTIAL_AVAILABLE_WINDOW" : "FULL_AVAILABLE_WINDOW";
    return { fills: [...collected.values()], pagesFetched, coverage, connectedToNewest: true, historyIncomplete: droppedRows, droppedRows };
  } else {
    coverage = "PARTIAL_AVAILABLE_WINDOW";
  }

  let startTime = 0;
  const endTime = Date.now();
  while (pagesFetched < MAX_FILL_PAGES_PER_ACCOUNT) {
    // userFillsByTime returns the oldest fills in range first; continue from the last returned timestamp, inclusive, and dedupe.
    const page = await readFillPageByTime(client, address, startTime, endTime);
    pagesFetched += 1;
    if (!page.rawCount) {
      if (!connectedToNewest) {
        coverage = "PARTIAL_AVAILABLE_WINDOW";
        historyIncomplete = true;
      } else {
        coverage = droppedRows || sameMillisecondPageStall ? "PARTIAL_AVAILABLE_WINDOW" : "FULL_AVAILABLE_WINDOW";
      }
      break;
    }
    if (page.fills.length < page.rawCount) droppedRows = true;
    const before = collected.size;
    ingest(page.fills);
    const added = collected.size - before;
    if (newestPageIds && page.fills.some((fill) => newestPageIds.has(toReviewFill(fill).id))) connectedToNewest = true;
    if (page.rawCount < FILL_PAGE_LIMIT) {
      coverage = !connectedToNewest || droppedRows || sameMillisecondPageStall ? "PARTIAL_AVAILABLE_WINDOW" : "FULL_AVAILABLE_WINDOW";
      if (!connectedToNewest) historyIncomplete = true;
      break;
    }
    coverage = "PARTIAL_AVAILABLE_WINDOW";
    const pageNewestMs = newestFillTimeMs(page.fills) ?? oldestFillTimeMs(page.fills);
    if (!added) {
      // A full page whose fills share one millisecond cannot advance with an inclusive startTime; step past that timestamp once.
      if (page.rawCount >= FILL_PAGE_LIMIT && pageNewestMs !== null && pageNewestMs === startTime) {
        sameMillisecondPageStall = true;
        coverage = "PARTIAL_AVAILABLE_WINDOW";
        startTime = pageNewestMs + 1;
        continue;
      }
      // A full page that only repeated already-ingested fills still bounds the retained window; advance and keep paging.
      if (page.rawCount >= FILL_PAGE_LIMIT && pageNewestMs !== null && pageNewestMs > startTime) {
        coverage = "PARTIAL_AVAILABLE_WINDOW";
        startTime = pageNewestMs;
        continue;
      }
      if (page.rawCount >= FILL_PAGE_LIMIT) coverage = "PARTIAL_AVAILABLE_WINDOW";
      break;
    }
    const nextStartTime = pageNewestMs;
    if (nextStartTime === null || nextStartTime < startTime) break;
    startTime = nextStartTime;
  }

  if (droppedRows || sameMillisecondPageStall || !connectedToNewest) coverage = "PARTIAL_AVAILABLE_WINDOW";
  if (pagesFetched >= MAX_FILL_PAGES_PER_ACCOUNT && coverage === "PARTIAL_AVAILABLE_WINDOW") historyIncomplete = true;
  if (sameMillisecondPageStall || droppedRows || !connectedToNewest) historyIncomplete = true;
  if (incremental && newestPageIds && newestPageIds.size === 0) connectedToNewest = true;
  return { fills: [...collected.values()], pagesFetched, coverage, connectedToNewest, historyIncomplete, droppedRows };
}

function assertCompleteFillHistory(paged: { connectedToNewest: boolean; historyIncomplete: boolean; droppedRows?: boolean; pagesFetched?: number }): void {
  if (paged.droppedRows) throw new Error("Hyperliquid fill history dropped a fill with a missing or invalid timestamp.");
  if (paged.historyIncomplete && (paged.pagesFetched ?? 0) >= MAX_FILL_PAGES_PER_ACCOUNT) {
    throw new Error("Hyperliquid retained fill window is larger than the synced page budget.");
  }
  if (!paged.connectedToNewest) throw new Error("Hyperliquid fill history did not connect to the newest retained page.");
  if (paged.historyIncomplete) throw new Error("Hyperliquid retained fill window is larger than the synced page budget.");
}

export function resolveConfiguredHyperliquidAddress(stored: { masterAddress: string; lastGoodSnapshot?: { masterAddress: string } | null }): string | null {
  return stored.masterAddress.trim()
    || process.env.HL_MASTER_ADDRESS?.trim()
    || process.env.HYPERLIQUID_MASTER_ADDRESS?.trim()
    || process.env.HYPERLIQUID_WALLET_ADDRESS?.trim()
    || null;
}

function campaignsCoverFills(fills: TradeReviewFill[], campaigns: TradeReviewCampaign[]): boolean {
  const covered = new Set(campaigns.flatMap((campaign) => campaign.fillIds));
  return fills
    .filter((fill) => fill.marketId && fill.marketIdentityStatus === "RESOLVED" && fill.occurredAt)
    .every((fill) => covered.has(fill.id));
}
function toReplayCandle(candle: Awaited<ReturnType<HyperliquidClient["getCandles"]>>[number]): ReplayCandle {
  return { marketId: candle.marketId, interval: candle.interval as ReplayInterval, startedAt: candle.startedAt, closedAt: candle.closedAt,
    open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: candle.volume, trades: candle.trades };
}

type Window = { market: string; interval: ReplayInterval; start: number; end: number };
function mergeWindows(windows: Window[]): Window[] {
  const sorted = windows.slice().sort((a, b) => `${a.market}:${a.interval}:${String(a.start).padStart(16, "0")}`.localeCompare(`${b.market}:${b.interval}:${String(b.start).padStart(16, "0")}`));
  const merged: Window[] = [];
  for (const item of sorted) {
    const previous = merged.at(-1); const adjacency = INTERVAL_MS[item.interval] * LOOKBACK_BARS;
    if (previous && previous.market === item.market && previous.interval === item.interval && item.start <= previous.end + adjacency) previous.end = Math.max(previous.end, item.end);
    else merged.push({ ...item });
  }
  return merged.flatMap((item) => {
    const maxSpan = INTERVAL_MS[item.interval] * MAX_CANDLES_PER_REQUEST; const chunks: Window[] = [];
    for (let start = item.start; start <= item.end; start += maxSpan) chunks.push({ ...item, start, end: Math.min(item.end, start + maxSpan - 1) });
    return chunks;
  });
}

export function historicalReplayWindows(campaigns: TradeReviewCampaign[], existing: ReplayCandle[] = []): Window[] {
  const windows: Window[] = [];
  const existingKeys = new Set(existing.map((candle) => `${candle.marketId}:${candle.interval}:${candle.startedAt}`));
  for (const campaign of campaigns) {
    for (const event of campaign.events.filter((item) => ["ENTRY", "ADD", "PARTIAL", "EXIT"].includes(item.kind))) {
      const at = Date.parse(event.occurredAt); if (!Number.isFinite(at)) continue;
      for (const interval of REPLAY_INTERVALS) {
        const recentStart = at - INTERVAL_MS[interval] * 20;
        const hasRecent = existing.some((candle) => candle.marketId === campaign.marketId && candle.interval === interval
          && Date.parse(candle.closedAt) <= at && Date.parse(candle.closedAt) >= recentStart);
        if (!hasRecent) windows.push({ market: campaign.marketId, interval, start: Math.max(0, at - INTERVAL_MS[interval] * LOOKBACK_BARS), end: at });
      }
    }
    const opened = Date.parse(campaign.openedAt); const closed = campaign.closedAt ? Date.parse(campaign.closedAt) : Date.now();
    const hasExcursion = existing.some((candle) => candle.marketId === campaign.marketId && candle.interval === "15m"
      && existingKeys.has(`${candle.marketId}:${candle.interval}:${candle.startedAt}`) && Date.parse(candle.closedAt) >= opened && Date.parse(candle.startedAt) <= closed);
    if (Number.isFinite(opened) && Number.isFinite(closed) && !hasExcursion) windows.push({ market: campaign.marketId, interval: "15m", start: Math.max(0, opened - INTERVAL_MS["15m"] * LOOKBACK_BARS), end: closed });
  }
  return mergeWindows(windows);
}

export async function syncHistoricalReplayCandles(campaigns: TradeReviewCampaign[], store: TradeReviewStore, client = new HyperliquidClient()) {
  const existing = (await store.readData()).candles; const windows = historicalReplayWindows(campaigns, existing);
  let imported = 0; const failures: Array<{ market: string; interval: ReplayInterval; start: string; end: string; error: string }> = [];
  const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  for (const window of windows) {
    let completed = false; let finalError = "request failed";
    for (let attempt = 0; attempt < 5 && !completed; attempt += 1) {
      try {
        const candles = (await client.getCandles(window.market, window.interval, window.start, window.end)).map(toReplayCandle);
        await store.upsertCandles(candles); imported += candles.length; completed = true;
      } catch (error) {
        finalError = error instanceof Error ? error.message : "request failed";
        if (!finalError.includes("429") || attempt === 4) break;
        await pause(1_000 * (attempt + 1));
      }
    }
    if (!completed) failures.push({ market: window.market, interval: window.interval, start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString(), error: finalError });
    await pause(350);
  }
  return { requestedWindows: windows.length, importedCandles: imported, failures };
}

function recommendationForEvent(campaign: TradeReviewCampaign, event: TradeReviewCampaign["events"][number], recommendations: TradeReviewRecommendation[]) {
  return recommendations.filter((item) => item.accountAddress === campaign.accountAddress && item.marketId === campaign.marketId
    && item.side === campaign.side && decisionIsValid(item, campaign.side, event.occurredAt))
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0] ?? null;
}
function linkEvents(campaigns: TradeReviewCampaign[], recommendations: TradeReviewRecommendation[]): TradeEventDecisionLink[] {
  const linkedAt = new Date().toISOString(); const links: TradeEventDecisionLink[] = [];
  for (const campaign of campaigns) for (const event of campaign.events) {
    const recommendation = recommendationForEvent(campaign, event, recommendations);
    if (recommendation) links.push({ tradeEventId: event.fillId, recommendationId: recommendation.id, linkedAt });
  }
  return links;
}

async function writeDerivedState(store: TradeReviewStore): Promise<TradeReviewDashboard> {
  const data = await store.readData(); const campaigns = reconstructCampaigns(data.fills); const reviewedAt = new Date().toISOString();
  const reviews = campaigns.map((campaign) => reviewCampaign(campaign, data.recommendations, { candles: data.candles, reviewedAt, historicalCampaigns: campaigns }));
  await store.replaceCampaigns(campaigns); await store.insertReviews(reviews); await store.insertLinks(linkEvents(campaigns, data.recommendations));
  const refreshed = await store.readData();
  return buildTradeReviewDashboard(refreshed.campaigns, refreshed.reviews, refreshed.recommendations, refreshed.lastSyncedAt);
}

export async function replayStoredTradeReview(store?: TradeReviewStore): Promise<TradeReviewDashboard> {
  return writeDerivedState(store ?? await getTradeReviewStore());
}
export async function readTradeReviewDashboard(store?: TradeReviewStore): Promise<TradeReviewDashboard> {
  const source = store ?? await getTradeReviewStore(); const data = await source.readData();
  if (data.campaigns.length && (!data.reviews.length || data.reviews.some((review) => review.reviewEngineVersion !== TRADE_REVIEW_ENGINE_VERSION || !review.behavioral))) return writeDerivedState(source);
  return buildTradeReviewDashboard(data.campaigns, data.reviews, data.recommendations, data.lastSyncedAt);
}

/** Read-only fill refresh: upserts new fills, rebuilds campaigns, and never fetches replay candles. */
export async function syncTradeReviewFills({ masterAddress, store, client = new HyperliquidClient() }: {
  masterAddress: string; store?: TradeReviewStore; client?: HyperliquidFillFetchClient;
}): Promise<TradeReviewFillSyncResult> {
  const destination = store ?? await getTradeReviewStore();
  const master = normalizeHyperliquidAddress(masterAddress);
  try {
    const existing = await destination.readData();
    const knownIds = new Set(existing.fills.map((fill) => fill.id));
    const accounts = await client.getAccounts(master);
    const accountCoverage: AccountFillPageCoverage[] = [];
    const fetched: TradeReviewFill[] = [];
    for (const account of accounts) {
      const accountKnownIds = new Set(existing.fills.filter((fill) => fill.accountAddress === account.address).map((fill) => fill.id));
      const paged = await fetchAccountReviewFills({
        address: account.address,
        client,
        knownFillIds: accountKnownIds.size ? accountKnownIds : undefined,
      });
      if (accountKnownIds.size && !paged.fills.some((fill) => accountKnownIds.has(fill.id))) {
        throw new Error("Hyperliquid fill history no longer overlaps stored fills.");
      }
      assertCompleteFillHistory(paged);
      fetched.push(...paged.fills);
      const observed = range(paged.fills);
      accountCoverage.push({
        fills: paged.fills.length,
        oldest: observed.oldest,
        newest: observed.newest,
        coverage: paged.coverage,
        pagesFetched: paged.pagesFetched,
      });
    }
    const unique = [...new Map(fetched.map((fill) => [fill.id, fill])).values()];
    const novel = unique.filter((fill) => !knownIds.has(fill.id));
    if (unique.length) await destination.upsertFills(unique);
    const stored = await destination.readData();
    if (novel.length || !campaignsCoverFills(stored.fills, stored.campaigns)) await writeDerivedState(destination);
    const coverage = accountCoverage.some((account) => account.coverage === "PARTIAL_AVAILABLE_WINDOW")
      ? "PARTIAL_AVAILABLE_WINDOW"
      : "FULL_AVAILABLE_WINDOW";
    await destination.recordSync({
      source: "HYPERLIQUID_FILLS",
      fillsSeen: (await destination.readData()).fills.length,
      details: { accountCoverage, newFillCount: novel.length, pageLimit: FILL_PAGE_LIMIT, maxPagesPerAccount: MAX_FILL_PAGES_PER_ACCOUNT, coverage },
    });
    return { importedFillCount: novel.length, syncAttempted: true, error: null, status: "LIVE", coverage };
  } catch (error) {
    return {
      importedFillCount: 0,
      syncAttempted: true,
      error: error instanceof Error ? error.message : "Hyperliquid fill sync failed.",
      status: "STALE",
      coverage: null,
    };
  }
}

export async function loadTradeReviewDashboardWithFillSync(
  store?: TradeReviewStore,
  masterAddress?: string | null,
  client?: HyperliquidFillFetchClient,
): Promise<TradeReviewDashboardFillSync> {
  const fillSync = masterAddress
    ? await syncTradeReviewFills({ masterAddress, store, client })
    : { importedFillCount: 0, syncAttempted: false, error: null, status: "SKIPPED" as const, coverage: null };
  return { ...await readTradeReviewDashboard(store), fillSync };
}

/** Imports all available official fill pages, fetches replay candles, then recomputes reviews. */
export async function syncTradeReviewHistory({ masterAddress, store, client = new HyperliquidClient() }: {
  masterAddress: string; store?: TradeReviewStore; client?: HyperliquidClient;
}): Promise<TradeReviewDashboardFillSync> {
  const destination = store ?? await getTradeReviewStore(); const master = normalizeHyperliquidAddress(masterAddress);
  try {
    const existing = await destination.readData();
    const accounts = await client.getAccounts(master); const all: TradeReviewFill[] = [];
    const accountCoverage: AccountFillPageCoverage[] = [];
    for (const account of accounts) {
      const paged = await fetchAccountReviewFills({ address: account.address, client });
      const accountKnownIds = new Set(existing.fills.filter((fill) => fill.accountAddress === account.address).map((fill) => fill.id));
      if (accountKnownIds.size && !paged.fills.some((fill) => accountKnownIds.has(fill.id))) {
        throw new Error("Hyperliquid fill history no longer overlaps stored fills.");
      }
      assertCompleteFillHistory(paged);
      const unique = [...new Map(paged.fills.map((fill) => [fill.id, fill])).values()]; all.push(...unique);
      const observed = range(unique);
      accountCoverage.push({
        fills: unique.length,
        oldest: observed.oldest,
        newest: observed.newest,
        coverage: paged.coverage,
        pagesFetched: paged.pagesFetched,
      });
    }
    await destination.upsertFills(all); const campaigns = reconstructCampaigns((await destination.readData()).fills);
    await destination.replaceCampaigns(campaigns); const replayCoverage = await syncHistoricalReplayCandles(campaigns, destination, client);
    await destination.recordSync({
      source: "HYPERLIQUID_REPLAY",
      fillsSeen: all.length,
      details: { accountCoverage, pageLimit: FILL_PAGE_LIMIT, maxPagesPerAccount: MAX_FILL_PAGES_PER_ACCOUNT, replayCoverage },
    });
    const coverage = accountCoverage.some((account) => account.coverage === "PARTIAL_AVAILABLE_WINDOW")
      ? "PARTIAL_AVAILABLE_WINDOW"
      : "FULL_AVAILABLE_WINDOW";
    const dashboard = await writeDerivedState(destination);
    return {
      ...dashboard,
      fillSync: {
        importedFillCount: all.length,
        syncAttempted: true,
        error: null,
        status: "LIVE",
        coverage,
      },
    };
  } catch (error) {
    return {
      ...await readTradeReviewDashboard(destination),
      fillSync: {
        importedFillCount: 0,
        syncAttempted: true,
        error: error instanceof Error ? error.message : "Hyperliquid fill import failed.",
        status: "STALE",
        coverage: null,
      },
    };
  }
}

function validAction(value: unknown): value is TradeReviewRecommendation["action"] {
  return typeof value === "string" && ["ADD_NOW","BID_RETEST","MOMENTUM_ADD","HOLD","HOLD_NO_ADD","PROTECT","TAKE_PARTIAL","REDUCE_RISK","EXIT_INVALIDATED","HOLD_ADD_BLOCKED","MANUAL_REVIEW"].includes(value);
}
function validSetup(value: unknown): value is TradeReviewRecommendation["setupClass"] {
  return value === null || ["RETEST_HOLD","BREAKOUT_ACCEPTANCE","SWEEP_RECLAIM","STRUCTURAL_REPAIR"].includes(String(value));
}
function finiteOrNull(value: unknown): number | null { return typeof value === "number" && Number.isFinite(value) ? value : null; }
function iso(value: unknown, required: boolean): string | null {
  if ((value === null || value === undefined) && !required) return null;
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}
function strings(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }

/** Strict parser: account + market + side + version + validity are required identity. */
export function parseTradeReviewRecommendation(value: unknown): TradeReviewRecommendation {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Recommendation must be an object.");
  const raw = value as Record<string, unknown>; const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : null;
  const accountAddress = typeof raw.accountAddress === "string" ? normalizeHyperliquidAddress(raw.accountAddress) : null;
  const marketId = typeof raw.marketId === "string" && raw.marketId.trim() ? raw.marketId.trim() : null;
  const side: ReviewSide | null = raw.side === "LONG" || raw.side === "SHORT" ? raw.side : null;
  const recordedAt = iso(raw.recordedAt, true); const validFrom = iso(raw.validFrom ?? raw.recordedAt, true); const expiresAt = iso(raw.expiresAt, false);
  const cancelledAt = iso(raw.cancelledAt, false); const strategyVersion = typeof raw.strategyVersion === "string" && raw.strategyVersion.trim() ? raw.strategyVersion.trim() : null;
  const strategyConfigVersion = typeof raw.strategyConfigVersion === "string" && raw.strategyConfigVersion.trim() ? raw.strategyConfigVersion.trim() : PERP_STRATEGY_CONFIG_VERSION;
  const setupClass = raw.setupClass ?? null;
  if (!id || !accountAddress || !marketId || !side || !recordedAt || !validFrom || !strategyVersion || !validAction(raw.action) || !validSetup(setupClass)) throw new Error("Recommendation requires id, accountAddress, marketId, side, recordedAt, validFrom, strategyVersion, strategyConfigVersion, and a canonical action.");
  if (Date.parse(validFrom) < Date.parse(recordedAt)) throw new Error("validFrom cannot precede recordedAt.");
  if (expiresAt && Date.parse(expiresAt) < Date.parse(validFrom)) throw new Error("expiresAt cannot precede validFrom.");
  const zone = raw.entryZone; const entryZone = zone && typeof zone === "object" && !Array.isArray(zone)
    && finiteOrNull((zone as Record<string, unknown>).low) !== null && finiteOrNull((zone as Record<string, unknown>).high) !== null
    ? { low: finiteOrNull((zone as Record<string, unknown>).low)!, high: finiteOrNull((zone as Record<string, unknown>).high)! } : null;
  if (entryZone && entryZone.low > entryZone.high) throw new Error("Recommendation entryZone.low must not exceed entryZone.high.");
  const recommendation: Omit<TradeReviewRecommendation, "fingerprint"> = {
    id, accountAddress, marketId, side, campaignId: typeof raw.campaignId === "string" ? raw.campaignId : null,
    recordedAt, validFrom, expiresAt, cancelledAt, strategyVersion, strategyConfigVersion, action: raw.action, setupClass, entryZone,
    momentumTrigger: typeof raw.momentumTrigger === "string" ? raw.momentumTrigger : null,
    structuralStop: finiteOrNull(raw.structuralStop), structuralInvalidation: typeof raw.structuralInvalidation === "string" ? raw.structuralInvalidation : null,
    targets: Array.isArray(raw.targets) ? raw.targets.filter((item): item is number => typeof item === "number" && Number.isFinite(item)) : [],
    partialPct: finiteOrNull(raw.partialPct), accountValue: finiteOrNull(raw.accountValue), positionRisk: finiteOrNull(raw.positionRisk),
    entryRisk: finiteOrNull(raw.entryRisk), campaignRisk: finiteOrNull(raw.campaignRisk), bookRisk: finiteOrNull(raw.bookRisk),
    incrementalRisk: finiteOrNull(raw.incrementalRisk), macroState: typeof raw.macroState === "string" ? raw.macroState : null,
    marketContext: raw.marketContext && typeof raw.marketContext === "object" ? raw.marketContext as TradeReviewRecommendation["marketContext"] : null,
    reasonCodes: strings(raw.reasonCodes), blockingReasonCodes: strings(raw.blockingReasonCodes), cancellationConditions: strings(raw.cancellationConditions),
    responseWindowMs: finiteOrNull(raw.responseWindowMs),
  };
  const fingerprint = stableFingerprint({
    accountAddress, marketId, side, campaignId: recommendation.campaignId, strategyVersion, strategyConfigVersion,
    action: recommendation.action, setupClass, entryZone, momentumTrigger: recommendation.momentumTrigger,
    structuralStop: recommendation.structuralStop, structuralInvalidation: recommendation.structuralInvalidation,
    targets: recommendation.targets, partialPct: recommendation.partialPct, positionRisk: recommendation.positionRisk,
    entryRisk: recommendation.entryRisk, campaignRisk: recommendation.campaignRisk, bookRisk: recommendation.bookRisk,
    incrementalRisk: recommendation.incrementalRisk, macroState: recommendation.macroState, reasonCodes: recommendation.reasonCodes,
    blockingReasonCodes: recommendation.blockingReasonCodes, cancellationConditions: recommendation.cancellationConditions,
    responseWindowMs: recommendation.responseWindowMs,
  });
  return { ...recommendation, fingerprint };
}

export async function recordTradeReviewRecommendations(recommendations: TradeReviewRecommendation[], store?: TradeReviewStore): Promise<{ dashboard: TradeReviewDashboard; journal: JournalWriteResult }> {
  const destination = store ?? await getTradeReviewStore(); const journal = await destination.insertRecommendations(recommendations);
  return { dashboard: await writeDerivedState(destination), journal };
}

/**
 * Journals the shared evaluator's current position decisions after a successful
 * live account refresh. Open v1 policy produces an honest MANUAL_REVIEW record;
 * identical polls are suppressed by the journal fingerprint.
 */
export async function recordLiveSnapshotDecisions(snapshot: HyperliquidAccountSnapshot, store?: TradeReviewStore): Promise<JournalWriteResult> {
  const destination = store ?? await getTradeReviewStore();
  const recordedAt = snapshot.refreshedAt;
  const expiresAt = new Date(Date.parse(recordedAt) + 5 * 60_000).toISOString();
  const recommendations = snapshot.positions.map((position) => {
    const marketState = buildReplayMarketState([], recordedAt);
    const decision = evaluatePerpState({
      side: position.side, eventKind: "ADD", eventPrice: position.markPrice, lastEntryPrice: position.entryPrice,
      marketState, positionBefore: position.side === "LONG" ? position.size : -position.size,
      accountValue: snapshot.accountStates.find((state) => state.accountId === position.accountId)?.accountValue ?? null,
      positionRisk: null, campaignRisk: null, bookRisk: null, macroState: null,
    });
    return parseTradeReviewRecommendation({
      id: `decision:${position.accountAddress}:${position.marketId}:${position.side}:${recordedAt}`,
      accountAddress: position.accountAddress, marketId: position.marketId, side: position.side, campaignId: null,
      recordedAt, validFrom: recordedAt, expiresAt, strategyVersion: decision.strategyVersion,
      strategyConfigVersion: decision.strategyConfigVersion, action: decision.action, setupClass: decision.setupClass,
      entryZone: decision.entryZone, structuralStop: decision.structuralStop, targets: decision.targets,
      partialPct: decision.partialPct, accountValue: snapshot.accountStates.find((state) => state.accountId === position.accountId)?.accountValue ?? null,
      positionRisk: null, entryRisk: null, campaignRisk: null, bookRisk: null, incrementalRisk: null, macroState: null,
      marketContext: decision.marketState, reasonCodes: decision.reasonCodes, blockingReasonCodes: decision.blockingReasonCodes,
      cancellationConditions: decision.cancellationConditions, responseWindowMs: null,
    });
  });
  return destination.insertRecommendations(recommendations);
}
