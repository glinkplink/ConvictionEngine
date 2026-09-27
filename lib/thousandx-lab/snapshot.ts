import type { HyperliquidCandle } from "@/data/hyperliquid";
import {
  DAY_MS,
  FOUR_H_MS,
  emaBarsAgo,
  emaLast,
  oiChange,
  oiStalled,
  regime,
  relativeReturn,
  type LabCandle,
  validateCandleWindow,
  volumeRatio,
  wilderAtr,
} from "@/engine/thousandx-lab/indicators";
import { LAB_POLICY } from "@/engine/thousandx-lab/policy";
import { HyperliquidClient, type FetchLike } from "@/lib/hyperliquid-client";
import {
  normalizeAbstractionMode,
  parseStakingHype,
  parseUsdcAvailableAfterMaintenance,
  resolveHyperliquidAccountSummary,
  usesSharedUnifiedCollateral,
} from "@/lib/hyperliquid-account-summary";

export const INFO_ENDPOINTS = {
  mainnet: "https://api.hyperliquid.xyz/info",
  testnet: "https://api.hyperliquid-testnet.xyz/info",
} as const;

export const ALLOWED_INFO_TYPES = new Set([
  "metaAndAssetCtxs",
  "candleSnapshot",
  "clearinghouseState",
  "frontendOpenOrders",
  "perpDexs",
  "userAbstraction",
  "spotClearinghouseState",
  "delegatorSummary",
  "portfolio",
]);

export type LabNetwork = "testnet" | "mainnet";

export type LabReadRequest = {
  network: LabNetwork;
  mode: "paper" | "live-read";
  accountAddress: string | null;
  marketId: string;
  dex: string;
  coin: string;
  now: Date;
};

export type LabMarketFacts = {
  requests: Array<{ url: string; type: string }>;
  readErrors: string[];
  mark: number | null;
  funding: number | null;
  openInterest: number | null;
  szDecimals: number | null;
  maxLeverage: number | null;
  candles4h: LabCandle[];
  candles1d: LabCandle[];
  btcDaily: LabCandle[];
  tradingEquity: number | null;
  marginUsed: number | null;
  equitySource: "venue" | "unknown";
  accountAsOf: string | null;
  orderCoverageComplete: boolean;
  orderCoverage: Array<{ dex: string; complete: boolean; malformedCount: number; orderCount: number; error: string | null }>;
};

export type LabSnapshotPayload = {
  schemaVersion: 1;
  mark: number | null;
  funding: number | null;
  openInterest: number | null;
  oiChange4h: number | null;
  oiChange1d: number | null;
  oiStalled: boolean | null;
  atr4h: number | null;
  atr1d: number | null;
  regime: string;
  btcRegime: string;
  relReturn7d: number | null;
  relReturn20d: number | null;
  volumeRatio4h: number | null;
  szDecimals: number | null;
  maxLeverage: number | null;
  makerFee: number;
  takerFee: number;
  feeSource: "estimate";
  tradingEquity: number | null;
  marginUsed: number | null;
  equitySource: "venue" | "paper" | "unknown";
  candles4h: LabCandle[];
  readErrors: string[];
  orderCoverageComplete: boolean;
  network: LabNetwork;
  marketId: string;
  dex: string;
  coin: string;
  displaySymbol: string;
  accountAddress: string | null;
};

export function labMarketId(dex: string, coin: string): string {
  if (!dex) return coin;
  return coin.startsWith(`${dex}:`) ? coin : `${dex}:${coin}`;
}

/** The standard BTC perp is its own benchmark. A second history must not be substituted. */
export function usesBtcHistory(marketId: string, dex: string, coin: string): boolean {
  return dex === "" && coin === "BTC" && marketId === "BTC";
}

export function labDisplaySymbol(coin: string): string {
  const colon = coin.indexOf(":");
  return colon >= 0 ? coin.slice(colon + 1) : coin;
}

function candleRows(rows: HyperliquidCandle[]): { candles: LabCandle[]; error: string | null } {
  const candles: LabCandle[] = [];
  for (const row of rows) {
    const timeMs = Date.parse(row.startedAt);
    const values = [timeMs, row.open, row.high, row.low, row.close, row.volume];
    if (values.some((value) => typeof value !== "number" || !Number.isFinite(value))) return { candles: [], error: "candle contains a nonfinite value" };
    candles.push({ timeMs, open: row.open as number, high: row.high as number, low: row.low as number, close: row.close as number, volume: row.volume as number });
  }
  return { candles, error: null };
}

export function assembleLabSnapshot(input: {
  facts: LabMarketFacts;
  oiSamples: Array<{ atMs: number; oi: number }>;
  now: Date;
  network: LabNetwork;
  marketId: string;
  dex: string;
  coin: string;
  displaySymbol: string;
  accountAddress: string | null;
  equitySource: "venue" | "paper" | "unknown";
  tradingEquity: number | null;
}): LabSnapshotPayload {
  const readErrors = [...input.facts.readErrors];
  const nowMs = input.now.getTime();
  const four = validateCandleWindow(input.facts.candles4h, FOUR_H_MS, nowMs, 21);
  const daily = validateCandleWindow(input.facts.candles1d, DAY_MS, nowMs, 55);
  const btcSource = usesBtcHistory(input.marketId, input.dex, input.coin) ? input.facts.candles1d : input.facts.btcDaily;
  const btc = validateCandleWindow(btcSource, DAY_MS, nowMs, 55);
  if (four.error) readErrors.push(`4h ${four.error}`);
  if (daily.error) readErrors.push(`1d ${daily.error}`);
  if (btc.error) readErrors.push(`btc ${btc.error}`);
  const candles4h = four.error ? [] : four.candles;
  const candles1d = daily.error ? [] : daily.candles;
  const btcDaily = btc.error ? [] : btc.candles;
  const dailyCloses = candles1d.map((candle) => candle.close);
  const btcCloses = btcDaily.map((candle) => candle.close);
  const ema20 = emaLast(dailyCloses, 20);
  const ema50 = emaLast(dailyCloses, 50);
  const ema50Five = emaBarsAgo(dailyCloses, 50, 5);
  const close = dailyCloses.at(-1) ?? null;
  const btcEma20 = emaLast(btcCloses, 20);
  const btcEma50 = emaLast(btcCloses, 50);
  const btcEma50Five = emaBarsAgo(btcCloses, 50, 5);
  const oi4 = oiChange(input.oiSamples, FOUR_H_MS);
  const oi1d = oiChange(input.oiSamples, DAY_MS);
  return {
    schemaVersion: 1,
    mark: input.facts.mark,
    funding: input.facts.funding,
    openInterest: input.facts.openInterest,
    oiChange4h: oi4,
    oiChange1d: oi1d,
    oiStalled: oiStalled(oi4, input.facts.funding, LAB_POLICY.extremeFundingRate),
    atr4h: candles4h.length ? wilderAtr(candles4h) : null,
    atr1d: candles1d.length ? wilderAtr(candles1d) : null,
    regime: regime(close, ema20, ema50, ema50Five),
    btcRegime: regime(btcCloses.at(-1) ?? null, btcEma20, btcEma50, btcEma50Five),
    relReturn7d: relativeReturn(dailyCloses, btcCloses, 7),
    relReturn20d: relativeReturn(dailyCloses, btcCloses, 20),
    volumeRatio4h: candles4h.length ? volumeRatio(candles4h) : null,
    szDecimals: input.facts.szDecimals,
    maxLeverage: input.facts.maxLeverage,
    makerFee: LAB_POLICY.estimatedMakerFeeRate,
    takerFee: LAB_POLICY.estimatedTakerFeeRate,
    feeSource: "estimate",
    tradingEquity: input.tradingEquity,
    marginUsed: input.facts.marginUsed,
    equitySource: input.equitySource,
    candles4h,
    readErrors,
    orderCoverageComplete: input.facts.orderCoverageComplete,
    network: input.network,
    marketId: input.marketId,
    dex: input.dex,
    coin: input.coin,
    displaySymbol: input.displaySymbol,
    accountAddress: input.accountAddress,
  };
}

export async function readLabMarket(request: LabReadRequest, fetcher: FetchLike = fetch): Promise<LabMarketFacts> {
  const endpoint = INFO_ENDPOINTS[request.network];
  const requests: Array<{ url: string; type: string }> = [];
  const wrapped: FetchLike = async (url, init) => {
    if (url !== endpoint) throw new Error("Lab market reads use the official Info endpoint for the scope network");
    const body = JSON.parse(String(init?.body ?? "{}")) as { type?: string };
    if (!body.type || !ALLOWED_INFO_TYPES.has(body.type)) throw new Error(`Info type ${body.type ?? "missing"} is not allowlisted`);
    requests.push({ url: String(url), type: body.type });
    return fetcher(String(url), init);
  };
  const client = new HyperliquidClient(wrapped, endpoint);
  const facts: LabMarketFacts = {
    requests, readErrors: [], mark: null, funding: null, openInterest: null, szDecimals: null, maxLeverage: null,
    candles4h: [], candles1d: [], btcDaily: [], tradingEquity: null, marginUsed: null, equitySource: "unknown",
    accountAsOf: null, orderCoverageComplete: request.mode !== "live-read", orderCoverage: [],
  };
  const start = request.now.getTime() - 140 * DAY_MS;
  try {
    const contexts = await client.getMarketContexts(request.dex);
    const context = contexts.get(request.marketId);
    if (!context) facts.readErrors.push("market metadata UNKNOWN");
    else {
      facts.mark = context.markPrice;
      facts.funding = context.funding;
      facts.openInterest = context.openInterest;
      facts.szDecimals = context.szDecimals;
      facts.maxLeverage = context.maxLeverage;
    }
  } catch (error) {
    facts.readErrors.push(error instanceof Error ? error.message : "market metadata read failed");
  }
  const takeCandles = async (coin: string, interval: "4h" | "1d") => {
    try {
      return candleRows(await client.getCandles(coin, interval, start, request.now.getTime()));
    } catch (error) {
      return { candles: [], error: error instanceof Error ? error.message : "candle read failed" };
    }
  };
  const four = await takeCandles(request.marketId, "4h");
  const daily = await takeCandles(request.marketId, "1d");
  const btc = usesBtcHistory(request.marketId, request.dex, request.coin) ? daily : await takeCandles("BTC", "1d");
  if (four.error) facts.readErrors.push(four.error);
  if (daily.error) facts.readErrors.push(daily.error);
  if (btc.error) facts.readErrors.push(btc.error);
  facts.candles4h = four.candles;
  facts.candles1d = daily.candles;
  facts.btcDaily = btc.candles;
  if (request.mode !== "live-read" || !request.accountAddress) return facts;
  facts.orderCoverageComplete = false;
  try {
    const dexes = await client.getPerpDexes();
    const states = await Promise.all(dexes.map(async (dex) => {
      try {
        return { dex: dex.id, state: await client.getAccountState(request.accountAddress as string, dex.id), error: null as string | null };
      } catch (error) {
        return { dex: dex.id, state: null, error: error instanceof Error ? error.message : "account read failed" };
      }
    }));
    const coverage = await Promise.all(dexes.map(async (dex) => {
      const result = await client.getOpenOrdersCoverage(request.accountAddress as string, dex.id);
      return { dex: dex.id, complete: result.complete, malformedCount: result.malformedCount, orderCount: result.orders.length, error: result.error };
    }));
    facts.orderCoverage = coverage;
    facts.orderCoverageComplete = states.every((item) => item.error === null) && coverage.every((item) => item.complete);
    if (!facts.orderCoverageComplete) facts.readErrors.push("order coverage incomplete");
    const abstraction = normalizeAbstractionMode(await client.getUserAbstraction(request.accountAddress));
    const spot = await client.getSpotClearinghouseState(request.accountAddress);
    const delegator = await client.getDelegatorSummary(request.accountAddress);
    const portfolio = await client.getPortfolioHistory(request.accountAddress);
    const stakingHype = parseStakingHype(delegator);
    let hypeMark: number | null = null;
    if (stakingHype > 0) {
      const standard = request.dex === "" ? null : await client.getMarketContexts("");
      const contexts = standard ?? await client.getMarketContexts("");
      hypeMark = contexts.get("HYPE")?.markPrice ?? null;
      if (hypeMark === null) facts.readErrors.push("HYPE mark UNKNOWN");
    }
    const native = states.find((item) => item.dex === "" && item.state);
    if (states.some((item) => item.error) || !native?.state) {
      facts.readErrors.push("account state UNKNOWN");
      return facts;
    }
    if (!usesSharedUnifiedCollateral(abstraction) && native.state.accountValue === null) {
      facts.readErrors.push("account state UNKNOWN");
      return facts;
    }
    const summary = resolveHyperliquidAccountSummary({
      accountId: request.accountAddress,
      abstractionMode: abstraction,
      dayAccountValue: portfolio.dayAccountValue,
      stakingHype,
      hypeMark,
      usdcTotal: parseUsdcAvailableAfterMaintenance(spot) === null ? 0 : 0,
      availableAfterMaintenance: parseUsdcAvailableAfterMaintenance(spot),
      nativeAccountValue: native.state.accountValue ?? 0,
      nativeWithdrawable: native.state.withdrawable ?? 0,
      totalNotional: states.reduce((sum, item) => sum + (item.state?.totalNotional ?? 0), 0),
      totalMarginUsed: states.reduce((sum, item) => sum + (item.state?.totalMarginUsed ?? 0), 0),
      maintenanceMarginUsed: states.reduce((sum, item) => sum + (item.state?.maintenanceMarginUsed ?? 0), 0),
      openPositions: states.reduce((sum, item) => sum + (item.state?.positions.length ?? 0), 0),
    });
    if (usesSharedUnifiedCollateral(abstraction) && (portfolio.dayAccountValue === null || (stakingHype > 0 && hypeMark === null))) {
      facts.readErrors.push("account state UNKNOWN");
      return facts;
    }
    const marginValues = states.map((item) => item.state?.totalMarginUsed ?? null);
    facts.tradingEquity = summary.accountValue;
    facts.marginUsed = marginValues.some((value) => value === null) ? null : summary.totalMarginUsed;
    if (facts.marginUsed === null) facts.readErrors.push("margin UNKNOWN");
    facts.equitySource = "venue";
    facts.accountAsOf = request.now.toISOString();
  } catch (error) {
    facts.readErrors.push(error instanceof Error ? error.message : "account read failed");
    facts.tradingEquity = null;
    facts.equitySource = "unknown";
    facts.orderCoverageComplete = false;
  }
  return facts;
}
