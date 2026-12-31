import {
  HYPERLIQUID_CANDLE_INTERVALS,
  type HyperliquidAccount,
  type HyperliquidAccountSnapshot,
  type HyperliquidAccountSummary,
  type HyperliquidCandle,
  type HyperliquidCandleInterval,
  type HyperliquidDex,
  type HyperliquidDexAccountState,
  type HyperliquidFill,
  type HyperliquidHistory,
  type HyperliquidHistoricalFill,
  type HyperliquidL2Book,
  type HyperliquidLatentEntryOrder,
  type HyperliquidMarketContext,
  type HyperliquidMarketTrade,
  type HyperliquidOrder,
  type HyperliquidOrderCoverage,
  type HyperliquidOrderKind,
  type HyperliquidPosition,
  type HyperliquidSpotUsdc,
} from "@/data/hyperliquid";
import {
  normalizeAbstractionMode,
  parseLatestDayAccountValue,
  parseStakingHype,
  parseUsdcAvailableAfterMaintenance,
  resolveHyperliquidAccountSummary,
  usesSharedUnifiedCollateral,
} from "@/lib/hyperliquid-account-summary";
import { classifyOrdersForPosition } from "@/lib/hyperliquid-order-classify";

const INFO_URL = "https://api.hyperliquid.xyz/info";
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type RecordValue = Record<string, unknown>;
type RawState = { raw: RecordValue; accountValue: number | null; totalNotional: number | null; totalMarginUsed: number | null; maintenanceMarginUsed: number | null; withdrawable: number | null; positions: Array<{ raw: RecordValue; position: RecordValue }> };

export class HyperliquidApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HyperliquidApiError";
  }
}

export function isHyperliquidAddress(value: unknown): value is string {
  return typeof value === "string" && ADDRESS_RE.test(value.trim());
}

export function normalizeHyperliquidAddress(value: string): string {
  const address = value.trim();
  if (!isHyperliquidAddress(address)) throw new HyperliquidApiError("Enter a valid 42-character Ethereum-style public wallet address.");
  return address.toLowerCase();
}

function asRecord(value: unknown, description: string): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HyperliquidApiError(`Malformed Hyperliquid ${description}.`);
  return value as RecordValue;
}

function asArray(value: unknown, description: string): unknown[] {
  if (!Array.isArray(value)) throw new HyperliquidApiError(`Malformed Hyperliquid ${description}.`);
  return value;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function decimalOrNull(value: unknown): number | null {
  if (typeof value === "string" && !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  return numberOrNull(value);
}

function nonnegativeDecimalOrNull(value: unknown): number | null {
  const parsed = decimalOrNull(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

function integerOrNull(value: unknown): number | null {
  const parsed = numberOrNull(value);
  return parsed !== null && Number.isInteger(parsed) ? parsed : null;
}

function positiveNumberOrNull(value: unknown): number | null {
  const parsed = numberOrNull(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function boolean(value: unknown): boolean {
  return value === true;
}

function timestamp(value: unknown): string | null {
  const numeric = numberOrNull(value);
  if (numeric === null) return null;
  const date = new Date(numeric);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function sum(values: Array<number | null>): number {
  return values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

function marketId(dex: string, coin: string): string {
  if (!dex) return coin;
  return coin.startsWith(`${dex}:`) ? coin : `${dex}:${coin}`;
}

function displaySymbol(coin: string): string {
  return coin.includes(":") ? coin.slice(coin.indexOf(":") + 1) : coin;
}

function side(value: unknown): "BUY" | "SELL" | "UNKNOWN" {
  return value === "B" || value === "BUY" ? "BUY" : value === "A" || value === "SELL" ? "SELL" : "UNKNOWN";
}

function orderKind(order: RecordValue): HyperliquidOrderKind {
  const explicitType = `${String(order.orderType ?? "")} ${String(order.triggerCondition ?? "")}`.toLowerCase();
  if (explicitType.includes("take profit")) return "TAKE_PROFIT";
  if (explicitType.includes("stop loss") || explicitType.includes("stop market")) return "STOP_LOSS";
  if (!boolean(order.isTrigger)) return boolean(order.reduceOnly) ? "REDUCE_ONLY" : "LIMIT";
  if (boolean(order.isPositionTpsl)) return "POSITION_TPSL";
  return "TRIGGER";
}

function normalizeOrder(raw: unknown, dex: string): HyperliquidOrder | null {
  const order = asRecord(raw, "open order");
  const coin = stringOrNull(order.coin);
  const id = order.oid ?? order.cloid;
  if (!coin || (typeof id !== "string" && typeof id !== "number")) return null;
  return {
    id: String(id), marketId: marketId(dex, coin), coin, kind: orderKind(order), side: side(order.side),
    limitPrice: numberOrNull(order.limitPx), triggerPrice: positiveNumberOrNull(order.triggerPx),
    triggerCondition: stringOrNull(order.triggerCondition), orderType: stringOrNull(order.orderType),
    size: numberOrNull(order.sz), originalSize: numberOrNull(order.origSz), reduceOnly: boolean(order.reduceOnly),
    isTrigger: boolean(order.isTrigger), isPositionTpsl: boolean(order.isPositionTpsl), timestamp: timestamp(order.timestamp),
  };
}

function normalizeFill(raw: unknown, knownMarkets: Map<string, string[]>): HyperliquidFill | null {
  const fill = asRecord(raw, "fill");
  const coin = stringOrNull(fill.coin);
  if (!coin) return null;
  const exact = knownMarkets.get(coin);
  const candidates = exact?.length === 1 ? exact : knownMarkets.get(displaySymbol(coin));
  return {
    id: String(fill.tid ?? fill.hash ?? `${coin}:${fill.time ?? "unknown"}`), marketId: candidates?.length === 1 ? candidates[0] : null,
    coin, direction: stringOrNull(fill.dir), side: side(fill.side), price: numberOrNull(fill.px), size: numberOrNull(fill.sz),
    closedPnl: numberOrNull(fill.closedPnl), fee: numberOrNull(fill.fee), feeToken: stringOrNull(fill.feeToken), timestamp: timestamp(fill.time),
    startPosition: numberOrNull(fill.startPosition), orderId: fill.oid === undefined || fill.oid === null ? null : String(fill.oid),
  };
}

/**
 * Historical fill `coin` is the exchange's market identifier: standard perps
 * use the bare coin and HIP-3 markets are already namespaced. We preserve that
 * exact identity rather than trying to associate a closed fill with a current
 * position.
 */
function normalizeHistoricalFill(raw: unknown, address: string): HyperliquidHistoricalFill | null {
  const fill = asRecord(raw, "historical fill");
  const coin = stringOrNull(fill.coin);
  if (!coin) return null;
  const normalizedAddress = normalizeHyperliquidAddress(address);
  const rawId = fill.tid ?? fill.hash ?? `${coin}:${fill.time ?? "unknown"}`;
  return {
    id: `${normalizedAddress}:${String(rawId)}`, accountAddress: normalizedAddress, marketId: coin, marketIdentityStatus: "RESOLVED",
    coin, direction: stringOrNull(fill.dir), side: side(fill.side), price: numberOrNull(fill.px), size: numberOrNull(fill.sz),
    closedPnl: numberOrNull(fill.closedPnl), fee: numberOrNull(fill.fee), feeToken: stringOrNull(fill.feeToken), timestamp: timestamp(fill.time),
    startPosition: numberOrNull(fill.startPosition), orderId: fill.oid === undefined || fill.oid === null ? null : String(fill.oid),
  };
}

function normalizeHistory(raw: unknown): HyperliquidHistory {
  const entries = asArray(raw, "portfolio history");
  const value = (name: string): number | null => {
    const entry = entries.find((item) => Array.isArray(item) && item[0] === name);
    if (!entry || !Array.isArray(entry) || entry.length < 2) return null;
    const details = asRecord(entry[1], "portfolio history entry");
    const pnl = asArray(details.pnlHistory ?? [], "portfolio P&L history");
    const last = pnl.at(-1);
    return Array.isArray(last) ? numberOrNull(last[1]) : null;
  };
  return {
    dayPnl: value("day"), weekPnl: value("week"), monthPnl: value("month"), allTimePnl: value("allTime"),
    perpDayPnl: value("perpDay"), perpWeekPnl: value("perpWeek"), perpMonthPnl: value("perpMonth"), perpAllTimePnl: value("perpAllTime"),
    dayAccountValue: parseLatestDayAccountValue(raw),
  };
}

export function normalizeUsdc(raw: unknown, accountId: string): HyperliquidSpotUsdc {
  const state = asRecord(raw, "spot clearinghouse state");
  const balances = asArray(state.balances, "spot balances");
  const availableAfterMaintenance = parseUsdcAvailableAfterMaintenance(state);
  for (const entry of balances) {
    const balance = asRecord(entry, "spot balance");
    if (stringOrNull(balance.coin) !== "USDC" && numberOrNull(balance.token) !== 0) continue;
    const total = numberOrNull(balance.total) ?? 0;
    const hold = numberOrNull(balance.hold) ?? 0;
    return { accountId, coin: "USDC", total, available: total - hold, availableAfterMaintenance };
  }
  return { accountId, coin: "USDC", total: 0, available: 0, availableAfterMaintenance };
}

function normalizeState(raw: unknown): RawState {
  const state = asRecord(raw, "clearinghouse state");
  const marginSummary = asRecord(state.marginSummary, "margin summary");
  const assetPositions = asArray(state.assetPositions, "asset positions");
  const positions = assetPositions.flatMap((entry) => {
    const entryRecord = asRecord(entry, "asset position");
    const position = asRecord(entryRecord.position, "position");
    return [{ raw: entryRecord, position }];
  });
  return {
    raw: state,
    accountValue: numberOrNull(marginSummary.accountValue), totalNotional: numberOrNull(marginSummary.totalNtlPos),
    totalMarginUsed: numberOrNull(marginSummary.totalMarginUsed), maintenanceMarginUsed: numberOrNull(state.crossMaintenanceMarginUsed),
    withdrawable: numberOrNull(state.withdrawable), positions,
  };
}

type MaintenanceTiers = NonNullable<HyperliquidMarketContext["maintenanceTiers"]>;

function normalizeMaintenanceTiers(raw: unknown): MaintenanceTiers | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rawTiers = (raw as RecordValue).marginTiers;
  if (!Array.isArray(rawTiers) || rawTiers.length === 0) return null;

  const tiers: MaintenanceTiers = [];
  for (const tier of rawTiers) {
    if (!tier || typeof tier !== "object" || Array.isArray(tier)) return null;
    const row = tier as RecordValue;
    if (typeof row.lowerBound === "string" && !row.lowerBound.trim()) return null;
    const lowerBound = numberOrNull(row.lowerBound);
    const maxLeverage = integerOrNull(row.maxLeverage);
    if (lowerBound === null || maxLeverage === null || maxLeverage <= 0) return null;
    const previous = tiers.at(-1);
    if (previous) {
      if (lowerBound <= previous.lowerBound || maxLeverage > previous.maxLeverage) return null;
    } else if (lowerBound !== 0) {
      return null;
    }
    tiers.push({ lowerBound, maxLeverage });
  }
  return tiers;
}

function normalizeContexts(raw: unknown, dex: string): Map<string, HyperliquidMarketContext> {
  const response = asArray(raw, "market contexts");
  if (response.length !== 2) throw new HyperliquidApiError("Malformed Hyperliquid market contexts.");
  const meta = asRecord(response[0], "market metadata");
  const universe = asArray(meta.universe, "market universe");
  const contexts = asArray(response[1], "market context entries");
  const normalized = new Map<string, HyperliquidMarketContext>();
  const rawMarginTables = Array.isArray(meta.marginTables) ? meta.marginTables : null;
  const marginTables = new Map<number, MaintenanceTiers | null>();
  for (const item of rawMarginTables ?? []) {
    if (!Array.isArray(item)) continue;
    const id = integerOrNull(item[0]);
    if (id === null || id <= 0) continue;
    // Keep invalid and duplicate IDs present so an explicit table cannot fall back to an implicit tier.
    marginTables.set(id, marginTables.has(id) ? null : normalizeMaintenanceTiers(item[1]));
  }
  universe.forEach((asset, index) => {
    const descriptor = asRecord(asset, "market descriptor");
    const coin = stringOrNull(descriptor.name);
    const context = contexts[index] ? asRecord(contexts[index], "market context") : null;
    if (!coin || !context) return;
    const id = marketId(dex, coin);
    const maxLeverage = integerOrNull(descriptor.maxLeverage);
    normalized.set(id, {
      marketId: id, coin, dex, markPrice: numberOrNull(context.markPx), midPrice: numberOrNull(context.midPx),
      funding: numberOrNull(context.funding), openInterest: numberOrNull(context.openInterest),
      previousDayPrice: numberOrNull(context.prevDayPx), dayNotionalVolume: numberOrNull(context.dayNtlVlm),
      szDecimals: integerOrNull(descriptor.szDecimals),
      maintenanceTiers: (() => {
        const tableId = integerOrNull(descriptor.marginTableId);
        if (!rawMarginTables || tableId === null || tableId <= 0) return null;
        const explicitTiers = marginTables.get(tableId);
        if (explicitTiers !== undefined) return explicitTiers;
        return tableId < 50 && tableId === maxLeverage ? [{ lowerBound: 0, maxLeverage: tableId }] : null;
      })(),
      maxLeverage: maxLeverage !== null && maxLeverage > 0 ? maxLeverage : null,
    });
  });
  return normalized;
}

function distanceToLiquidation(sideOfPosition: "LONG" | "SHORT", mark: number | null, liquidation: number | null): number | null {
  if (mark === null || liquidation === null || mark === 0) return null;
  const raw = sideOfPosition === "LONG" ? (mark - liquidation) / mark : (liquidation - mark) / mark;
  return Number.isFinite(raw) ? raw * 100 : null;
}

function percentage(value: number | null, total: number | null): number | null {
  if (value === null || total === null || total === 0) return null;
  return (value / total) * 100;
}

function traderPnlFromCumFunding(apiValue: number | null): number | null {
  // Hyperliquid's cumFunding is already signed, but as amount paid by the trader
  // (positive = paid). Negate so stored/displayed values match the UI P&L sign
  // (paid negative, received positive).
  return apiValue === null ? null : -apiValue;
}

function latentLimitNotionalUsd(order: HyperliquidOrder): number | null {
  if (order.isTrigger) return null;
  const { limitPrice, size } = order;
  if (limitPrice === null || size === null || !Number.isFinite(limitPrice) || !Number.isFinite(size) || limitPrice <= 0 || size <= 0) return null;
  return limitPrice * size;
}

function nativeOpenMarketIds(successfulStates: Array<{ account: HyperliquidAccount; dex: HyperliquidDex; state: RawState }>): Map<string, Set<string>> {
  const byAccount = new Map<string, Set<string>>();
  for (const { account, dex, state } of successfulStates) {
    if (dex.id !== "") continue;
    const markets = byAccount.get(account.id) ?? new Set<string>();
    for (const { position } of state.positions) {
      const coin = stringOrNull(position.coin);
      const size = decimalOrNull(position.szi);
      if (!coin || coin.trim() !== coin || size === null) throw new HyperliquidApiError("Incomplete native position data.");
      if (size !== 0) markets.add(marketId("", coin));
    }
    byAccount.set(account.id, markets);
  }
  return byAccount;
}

export function buildLatentEntryOrders({
  accounts,
  nativeOrdersByAccount,
  openNativeMarketsByAccount,
  nativePerpMarketIds,
}: {
  accounts: HyperliquidAccount[];
  nativeOrdersByAccount: Map<string, HyperliquidOrder[]>;
  openNativeMarketsByAccount: Map<string, Set<string>>;
  nativePerpMarketIds: Set<string>;
}): HyperliquidLatentEntryOrder[] {
  const rows: HyperliquidLatentEntryOrder[] = [];
  for (const account of accounts) {
    const openMarkets = openNativeMarketsByAccount.get(account.id) ?? new Set<string>();
    for (const order of nativeOrdersByAccount.get(account.id) ?? []) {
      if (order.reduceOnly || order.isPositionTpsl) continue;
      if (openMarkets.has(order.marketId)) continue;
      if (!nativePerpMarketIds.has(order.marketId)) continue;
      rows.push({
        accountId: account.id,
        orderId: order.id,
        marketId: order.marketId,
        side: order.side,
        orderType: order.orderType,
        limitPrice: order.limitPrice !== null && order.limitPrice > 0 ? order.limitPrice : null,
        triggerPrice: order.isTrigger && order.triggerPrice !== null && order.triggerPrice > 0 ? order.triggerPrice : null,
        remainingSize: order.size,
        limitNotionalUsd: latentLimitNotionalUsd(order),
        isTrigger: order.isTrigger,
      });
    }
  }
  return rows;
}

// The native order endpoint can also return spot, outcome, and namespaced orders.
function isNonNativeOrderMarket(market: string): boolean {
  return market === "PURR/USDC" || /^[@#]\d+$/.test(market) || /^[^:\s]+:[^:\s]+$/.test(market);
}

function latentNativeCandidates(accounts: HyperliquidAccount[], nativeOrdersByAccount: Map<string, HyperliquidOrder[]>, openNativeMarketsByAccount: Map<string, Set<string>>): Set<string> {
  const candidates = new Set<string>();
  for (const account of accounts) {
    const openMarkets = openNativeMarketsByAccount.get(account.id);
    for (const order of nativeOrdersByAccount.get(account.id) ?? []) {
      if (order.reduceOnly || order.isPositionTpsl || openMarkets?.has(order.marketId) || isNonNativeOrderMarket(order.marketId)) continue;
      candidates.add(order.marketId);
    }
  }
  return candidates;
}

function normalizePosition({ raw, account, dex, accountValue, context, orders, fills }: {
  raw: RecordValue; account: HyperliquidAccount; dex: string; accountValue: number | null; context: HyperliquidMarketContext | undefined; orders: HyperliquidOrder[]; fills: HyperliquidFill[];
}): HyperliquidPosition | null {
  const coin = stringOrNull(raw.coin);
  const size = numberOrNull(raw.szi);
  if (!coin || size === null || size === 0) return null;
  const positionSide = size > 0 ? "LONG" : "SHORT" as const;
  const id = marketId(dex, coin);
  const leverageRecord = raw.leverage && typeof raw.leverage === "object" && !Array.isArray(raw.leverage) ? raw.leverage as RecordValue : null;
  const mark = context?.markPrice ?? null;
  const liquidation = numberOrNull(raw.liquidationPx);
  const unrealizedPnl = numberOrNull(raw.unrealizedPnl);
  const funding = raw.cumFunding && typeof raw.cumFunding === "object" && !Array.isArray(raw.cumFunding) ? raw.cumFunding as RecordValue : null;
  return {
    id: `${account.id}:${id}`, accountId: account.id, accountAddress: account.address, accountName: account.name, dex, marketId: id,
    coin, displaySymbol: displaySymbol(coin), side: positionSide, size: Math.abs(size), entryPrice: numberOrNull(raw.entryPx), markPrice: mark,
    positionValue: numberOrNull(raw.positionValue), unrealizedPnl, returnOnEquity: numberOrNull(raw.returnOnEquity),
    leverage: leverageRecord ? numberOrNull(leverageRecord.value) : null, marginMode: leverageRecord ? stringOrNull(leverageRecord.type) : null,
    maintenanceTiers: context?.maintenanceTiers ?? null,
    marginUsed: numberOrNull(raw.marginUsed), liquidationPrice: liquidation, fundingSinceOpen: traderPnlFromCumFunding(funding ? numberOrNull(funding.sinceOpen) : null),
    fundingAllTime: traderPnlFromCumFunding(funding ? numberOrNull(funding.allTime) : null), funding: context?.funding ?? null, openInterest: context?.openInterest ?? null,
    previousDayPrice: context?.previousDayPrice ?? null, dayNotionalVolume: context?.dayNotionalVolume ?? null,
    distanceToLiquidationPct: distanceToLiquidation(positionSide, mark, liquidation),
    notionalToAccountValuePct: percentage(numberOrNull(raw.positionValue), accountValue), unrealizedPnlToAccountValuePct: percentage(unrealizedPnl, accountValue),
    // Orders are already scoped to this Hyperliquid account + DEX; match the market, never symbol alone.
    orders: classifyOrdersForPosition(
      orders.filter((order) => order.marketId === id),
      { side: positionSide, marketId: id, entryPrice: numberOrNull(raw.entryPx), markPrice: mark },
    ),
    recentFills: fills.filter((fill) => fill.marketId === id).slice(0, 8),
    historicalFills: fills.filter((fill) => fill.marketId === id),
  };
}

export class HyperliquidClient {
  private readonly fetcher: FetchLike;
  private readonly endpoint: string;

  constructor(fetcher: FetchLike = fetch, endpoint = INFO_URL) {
    this.fetcher = fetcher;
    this.endpoint = endpoint;
  }

  private async info(body: RecordValue): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(this.endpoint, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store",
      });
    } catch (error) {
      throw new HyperliquidApiError(`Hyperliquid API unavailable: ${error instanceof Error ? error.message : "request failed"}`);
    }
    if (!response.ok) throw new HyperliquidApiError(`Hyperliquid API returned ${response.status}.`);
    try {
      return await response.json();
    } catch {
      throw new HyperliquidApiError("Hyperliquid API returned invalid JSON.");
    }
  }

  async getAccounts(masterAddress: string): Promise<HyperliquidAccount[]> {
    const master = normalizeHyperliquidAddress(masterAddress);
    const role = asRecord(await this.info({ type: "userRole", user: master }), "user role");
    if (role.role === "agent") throw new HyperliquidApiError("Configured address is an agent wallet, not an account or subaccount address.");
    const rawSubaccounts = asArray(await this.info({ type: "subAccounts", user: master }), "subaccounts");
    const accounts: HyperliquidAccount[] = [{ id: `master:${master}`, address: master, kind: "MASTER", name: "Master account" }];
    for (const raw of rawSubaccounts) {
      const subaccount = asRecord(raw, "subaccount");
      const address = stringOrNull(subaccount.subAccountUser);
      if (!address || !isHyperliquidAddress(address)) continue;
      const normalizedAddress = normalizeHyperliquidAddress(address);
      if (normalizedAddress === master || accounts.some((account) => account.address === normalizedAddress)) continue;
      accounts.push({ id: `subaccount:${normalizedAddress}`, address: normalizedAddress, kind: "SUBACCOUNT", name: stringOrNull(subaccount.name) });
    }
    return accounts;
  }

  async getPerpDexes(): Promise<HyperliquidDex[]> {
    const response = asArray(await this.info({ type: "perpDexs" }), "perpetual DEX metadata");
    const dexes: HyperliquidDex[] = [{ id: "", name: "Hyperliquid", fullName: "Hyperliquid perps" }];
    for (const raw of response) {
      if (raw === null) continue;
      const dex = asRecord(raw, "perpetual DEX");
      const name = stringOrNull(dex.name);
      if (!name || dexes.some((item) => item.id === name)) continue;
      dexes.push({ id: name, name, fullName: stringOrNull(dex.fullName) });
    }
    return dexes;
  }

  async getAccountState(address: string, dex = ""): Promise<RawState> {
    return normalizeState(await this.info({ type: "clearinghouseState", user: normalizeHyperliquidAddress(address), dex }));
  }

  async getOpenOrders(address: string, dex = ""): Promise<HyperliquidOrder[]> {
    const raw = asArray(await this.info({ type: "frontendOpenOrders", user: normalizeHyperliquidAddress(address), dex }), "frontend open orders");
    return raw.flatMap((order) => {
      try {
        const normalized = normalizeOrder(order, dex);
        return normalized ? [normalized] : [];
      } catch {
        return [];
      }
    });
  }

  /** A malformed order is incomplete coverage, not proof of an empty book. */
  async getOpenOrdersCoverage(address: string, dex = "", { strictNativeFields = false } = {}): Promise<HyperliquidOrderCoverage> {
    let raw: unknown[];
    try {
      raw = asArray(await this.info({ type: "frontendOpenOrders", user: normalizeHyperliquidAddress(address), dex }), "frontend open orders");
    } catch (error) {
      return { dex, orders: [], malformedCount: 0, complete: false, error: error instanceof Error ? error.message : "open-order read failed" };
    }
    const orders: HyperliquidOrder[] = [];
    const seenIds = new Set<string>();
    let malformedCount = 0;
    for (const order of raw) {
      try {
        const record = asRecord(order, "open order");
        const normalized = normalizeOrder(record, dex);
        if (!normalized) {
          malformedCount += 1;
          continue;
        }
        if (strictNativeFields) {
          const flags = [record.reduceOnly, record.isPositionTpsl, record.isTrigger];
          if (flags.some((flag) => typeof flag !== "boolean") || !normalized.id || seenIds.has(normalized.id)
            || normalized.id.trim() !== normalized.id || normalized.coin.trim() !== normalized.coin) {
            malformedCount += 1;
            continue;
          }
          seenIds.add(normalized.id);
          normalized.limitPrice = nonnegativeDecimalOrNull(record.limitPx);
          const trigger = nonnegativeDecimalOrNull(record.triggerPx);
          normalized.triggerPrice = trigger === 0 ? null : trigger;
          // A zero-sized trigger can close the whole position.
          normalized.size = nonnegativeDecimalOrNull(record.sz);
          normalized.originalSize = nonnegativeDecimalOrNull(record.origSz);
        }
        orders.push(normalized);
      } catch {
        malformedCount += 1;
      }
    }
    return { dex, orders, malformedCount, complete: malformedCount === 0, error: null };
  }

  async getRecentFills(address: string, knownMarkets: Map<string, string[]>): Promise<HyperliquidFill[]> {
    const raw = asArray(await this.info({ type: "userFills", user: normalizeHyperliquidAddress(address), aggregateByTime: true }), "user fills");
    return raw.flatMap((fill) => {
      try {
        const normalized = normalizeFill(fill, knownMarkets);
        return normalized ? [normalized] : [];
      } catch {
        return [];
      }
    });
  }

  /** At most the exchange's most recent 2,000 fills; suitable for a first page only. */
  async getHistoricalFills(address: string): Promise<HyperliquidHistoricalFill[]> {
    return (await this.getHistoricalFillPage(address)).fills;
  }

  async getHistoricalFillPage(address: string): Promise<{ fills: HyperliquidHistoricalFill[]; rawCount: number }> {
    const normalizedAddress = normalizeHyperliquidAddress(address);
    const raw = asArray(await this.info({ type: "userFills", user: normalizedAddress, aggregateByTime: true }), "historical fills");
    return {
      rawCount: raw.length,
      fills: raw.flatMap((fill) => {
        try { const normalized = normalizeHistoricalFill(fill, normalizedAddress); return normalized ? [normalized] : []; } catch { return []; }
      }),
    };
  }

  /**
   * Time-bounded backfill page. Hyperliquid limits each response to 2,000 fills
   * and retains only its most recent 10,000, so callers must retain the range
   * and stop rather than claim an account's all-time history.
   */
  async getHistoricalFillsByTime(address: string, startTime: number, endTime: number): Promise<HyperliquidHistoricalFill[]> {
    return (await this.getHistoricalFillPageByTime(address, startTime, endTime)).fills;
  }

  async getHistoricalFillPageByTime(address: string, startTime: number, endTime: number): Promise<{ fills: HyperliquidHistoricalFill[]; rawCount: number }> {
    const normalizedAddress = normalizeHyperliquidAddress(address);
    const raw = asArray(await this.info({ type: "userFillsByTime", user: normalizedAddress, startTime, endTime, aggregateByTime: true }), "historical fills by time");
    return {
      rawCount: raw.length,
      fills: raw.flatMap((fill) => {
        try { const normalized = normalizeHistoricalFill(fill, normalizedAddress); return normalized ? [normalized] : []; } catch { return []; }
      }),
    };
  }

  async getPortfolioHistory(address: string): Promise<HyperliquidHistory> {
    return normalizeHistory(await this.info({ type: "portfolio", user: normalizeHyperliquidAddress(address) }));
  }

  async getUserAbstraction(address: string): Promise<unknown> {
    return this.info({ type: "userAbstraction", user: normalizeHyperliquidAddress(address) });
  }

  async getSpotClearinghouseState(address: string): Promise<unknown> {
    return this.info({ type: "spotClearinghouseState", user: normalizeHyperliquidAddress(address) });
  }

  async getSpotUsdc(address: string, accountId: string): Promise<HyperliquidSpotUsdc> {
    return normalizeUsdc(await this.getSpotClearinghouseState(address), accountId);
  }

  async getDelegatorSummary(address: string): Promise<unknown> {
    return this.info({ type: "delegatorSummary", user: normalizeHyperliquidAddress(address) });
  }

  private async getNativePerpMarketIds(): Promise<Set<string>> {
    const meta = asRecord(await this.info({ type: "meta", dex: "" }), "native perp metadata");
    const universe = asArray(meta.universe, "native perp universe");
    const ids = new Set<string>();
    for (const asset of universe) {
      const name = stringOrNull(asRecord(asset, "native perp descriptor").name);
      if (!name || name.trim() !== name || isNonNativeOrderMarket(name) || ids.has(name)) {
        throw new HyperliquidApiError("Malformed native perp universe.");
      }
      ids.add(name);
    }
    if (!ids.size) throw new HyperliquidApiError("Empty native perp universe.");
    return ids;
  }

  async getMarketContexts(dex = ""): Promise<Map<string, HyperliquidMarketContext>> {
    return normalizeContexts(await this.info({ type: "metaAndAssetCtxs", dex }), dex);
  }

  async getCandles(market: string, interval: HyperliquidCandleInterval, startTime: number, endTime = Date.now()): Promise<HyperliquidCandle[]> {
    if (!HYPERLIQUID_CANDLE_INTERVALS.includes(interval)) throw new HyperliquidApiError(`Unsupported Hyperliquid candle interval: ${interval}.`);
    const raw = asArray(await this.info({ type: "candleSnapshot", req: { coin: market, interval, startTime, endTime } }), "candles");
    return raw.flatMap((entry) => {
      const candle = asRecord(entry, "candle");
      const startedAt = timestamp(candle.t); const closedAt = timestamp(candle.T);
      if (!startedAt || !closedAt) return [];
      return [{ marketId: market, interval, startedAt, closedAt, open: numberOrNull(candle.o), high: numberOrNull(candle.h), low: numberOrNull(candle.l), close: numberOrNull(candle.c), volume: numberOrNull(candle.v), trades: numberOrNull(candle.n) }];
    });
  }

  /** Current L2 snapshot. A future collector can persist this time-stamped type unchanged. */
  async getL2Book(market: string): Promise<HyperliquidL2Book> {
    const raw = asRecord(await this.info({ type: "l2Book", coin: market }), "L2 book");
    const levels = asArray(raw.levels, "L2 book levels");
    const normalizeLevels = (entries: unknown): Array<{ price: number; size: number; orders: number | null }> => asArray(entries, "L2 price levels").flatMap((entry) => {
      const level = asRecord(entry, "L2 price level"); const price = numberOrNull(level.px); const size = numberOrNull(level.sz);
      return price === null || size === null ? [] : [{ price, size, orders: numberOrNull(level.n) }];
    });
    return { marketId: market, observedAt: timestamp(raw.time) ?? new Date().toISOString(), bids: normalizeLevels(levels[0] ?? []), asks: normalizeLevels(levels[1] ?? []) };
  }

  /** Public market-trade feed extension point; no strategy logic belongs here. */
  async getRecentTrades(market: string): Promise<HyperliquidMarketTrade[]> {
    const raw = asArray(await this.info({ type: "recentTrades", coin: market }), "recent trades");
    return raw.flatMap((entry) => {
      const trade = asRecord(entry, "market trade");
      return [{ marketId: market, side: side(trade.side), price: numberOrNull(trade.px), size: numberOrNull(trade.sz), timestamp: timestamp(trade.time), hash: stringOrNull(trade.hash) }];
    });
  }

  async getAccountSnapshot(masterAddress: string): Promise<HyperliquidAccountSnapshot> {
    const [accounts, dexes] = await Promise.all([this.getAccounts(masterAddress), this.getPerpDexes()]);
    const [states, equitySettled] = await Promise.all([
      Promise.allSettled(accounts.flatMap((account) => dexes.map(async (dex) => ({ account, dex, state: await this.getAccountState(account.address, dex.id) })))),
      Promise.allSettled(accounts.map(async (account) => {
        const spotState = await this.getSpotClearinghouseState(account.address);
        return {
          accountId: account.id,
          abstraction: await this.getUserAbstraction(account.address),
          spot: normalizeUsdc(spotState, account.id),
          delegator: await this.getDelegatorSummary(account.address),
        };
      })),
    ]);
    const successfulStates = states.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    if (!successfulStates.length) throw new HyperliquidApiError("Hyperliquid returned no usable account state.");
    const skippedRequests = [
      ...states.flatMap((result) => result.status === "rejected" ? [result.reason instanceof Error ? result.reason.message : "Account-state request failed"] : []),
      ...equitySettled.flatMap((result) => result.status === "rejected" ? [result.reason instanceof Error ? result.reason.message : "Spot-balance request failed"] : []),
    ];
    if (skippedRequests.length) throw new HyperliquidApiError("Hyperliquid account state is incomplete; retaining the last complete snapshot.");
    const openNativeMarketsByAccount = nativeOpenMarketIds(successfulStates);
    const equity = equitySettled.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    const activeStateKeys = new Set(successfulStates.filter(({ state }) => state.positions.some(({ position }) => numberOrNull(position.szi) !== 0)).map(({ account, dex }) => `${account.id}:${dex.id}`));
    const activeDexes = [...new Set(successfulStates.filter(({ account, dex }) => activeStateKeys.has(`${account.id}:${dex.id}`)).map(({ dex }) => dex.id))];
    const contextsSettled = await Promise.allSettled(activeDexes.map(async (dex) => [dex, await this.getMarketContexts(dex)] as const));
    const contexts = new Map<string, HyperliquidMarketContext>();
    contextsSettled.forEach((result) => {
      if (result.status === "fulfilled") result.value[1].forEach((context, id) => contexts.set(id, context));
      else skippedRequests.push(result.reason instanceof Error ? result.reason.message : "Market-context request failed");
    });
    const knownMarkets = new Map<string, string[]>();
    successfulStates.forEach(({ dex, state }) => state.positions.forEach(({ position }) => {
      const coin = stringOrNull(position.coin); if (!coin || numberOrNull(position.szi) === 0) return;
      const id = marketId(dex.id, coin); const keys = new Set([id, coin, displaySymbol(coin)]);
      keys.forEach((key) => knownMarkets.set(key, [...(knownMarkets.get(key) ?? []), id]));
    }));
    const nativeOrdersByAccount = new Map<string, HyperliquidOrder[]>();
    const nativeOrderResults = await Promise.allSettled(accounts.map(async (account) => {
      const coverage = await this.getOpenOrdersCoverage(account.address, "", { strictNativeFields: true });
      if (!coverage.complete) throw new HyperliquidApiError(coverage.error ?? "Incomplete native open-order data.");
      return [account.id, coverage.orders] as const;
    }));
    for (const result of nativeOrderResults) {
      if (result.status === "rejected") throw result.reason instanceof HyperliquidApiError ? result.reason : new HyperliquidApiError("Native open-order read failed.");
      nativeOrdersByAccount.set(result.value[0], result.value[1]);
    }
    const ordersByState = new Map<string, HyperliquidOrder[]>();
    for (const account of accounts) ordersByState.set(`${account.id}:`, nativeOrdersByAccount.get(account.id) ?? []);
    const hip3OrdersSettled = await Promise.allSettled(successfulStates.filter(({ account, dex }) => dex.id !== "" && activeStateKeys.has(`${account.id}:${dex.id}`)).map(async ({ account, dex }) => [`${account.id}:${dex.id}`, await this.getOpenOrders(account.address, dex.id)] as const));
    hip3OrdersSettled.forEach((result) => {
      if (result.status === "fulfilled") ordersByState.set(result.value[0], result.value[1]);
      else skippedRequests.push(result.reason instanceof Error ? result.reason.message : "Open-orders request failed");
    });
    const fillsSettled = await Promise.allSettled(accounts.map(async (account) => [account.id, await this.getRecentFills(account.address, knownMarkets)] as const));
    const fillsByAccount = new Map<string, HyperliquidFill[]>();
    fillsSettled.forEach((result) => {
      if (result.status === "fulfilled") fillsByAccount.set(result.value[0], result.value[1]);
      else skippedRequests.push(result.reason instanceof Error ? result.reason.message : "Fills request failed");
    });
    const historiesSettled = await Promise.allSettled(accounts.map(async (account) => [account.id, await this.getPortfolioHistory(account.address)] as const));
    const histories: Record<string, HyperliquidHistory> = {};
    historiesSettled.forEach((result) => {
      if (result.status === "fulfilled") histories[result.value[0]] = result.value[1];
      else skippedRequests.push(result.reason instanceof Error ? result.reason.message : "Portfolio-history request failed");
    });
    const accountStates: HyperliquidDexAccountState[] = successfulStates.map(({ account, dex, state }) => ({ accountId: account.id, dex: dex.id, accountValue: state.accountValue, totalNotional: state.totalNotional, totalMarginUsed: state.totalMarginUsed, maintenanceMarginUsed: state.maintenanceMarginUsed, withdrawable: state.withdrawable, positions: state.positions.filter(({ position }) => numberOrNull(position.szi) !== 0).length }));
    const positions = successfulStates.flatMap(({ account, dex, state }) => state.positions.flatMap(({ position }) => {
      const normalized = normalizePosition({ raw: position, account, dex: dex.id, accountValue: state.accountValue, context: contexts.get(marketId(dex.id, String(position.coin ?? ""))), orders: ordersByState.get(`${account.id}:${dex.id}`) ?? [], fills: fillsByAccount.get(account.id) ?? [] });
      return normalized ? [normalized] : [];
    }));
    const abstractionByAccount = new Map(equity.map((item) => [item.accountId, normalizeAbstractionMode(item.abstraction)]));
    const spotUsdc = equity.map((item) => item.spot);
    const stakingHypeByAccount = new Map(equity.map((item) => [item.accountId, parseStakingHype(item.delegator)]));
    const needsHypeMark = [...stakingHypeByAccount.values()].some((amount) => amount > 0);
    if (needsHypeMark && !contexts.has("HYPE")) {
      try {
        const fallback = await this.getMarketContexts("");
        fallback.forEach((context, id) => { if (!contexts.has(id)) contexts.set(id, context); });
      } catch (error) {
        skippedRequests.push(error instanceof Error ? error.message : "HYPE mark request failed");
      }
    }
    const hypeMark = contexts.get("HYPE")?.markPrice ?? null;
    if (needsHypeMark && hypeMark === null) throw new HyperliquidApiError("Hyperliquid account state is incomplete; retaining the last complete snapshot.");
    const accountSummaries: HyperliquidAccountSummary[] = accounts.map((account) => {
      const native = accountStates.find((state) => state.accountId === account.id && state.dex === "");
      const accountPositions = positions.filter((position) => position.accountId === account.id);
      const usdc = spotUsdc.find((item) => item.accountId === account.id);
      const abstractionMode = abstractionByAccount.get(account.id) ?? "disabled";
      const history = histories[account.id];
      if (usesSharedUnifiedCollateral(abstractionMode) && history?.dayAccountValue == null) {
        throw new HyperliquidApiError("Hyperliquid portfolio-day equity is unavailable; retaining the last complete snapshot.");
      }
      return resolveHyperliquidAccountSummary({
        accountId: account.id,
        abstractionMode,
        dayAccountValue: history?.dayAccountValue ?? null,
        stakingHype: stakingHypeByAccount.get(account.id) ?? 0,
        hypeMark,
        usdcTotal: usdc?.total ?? 0,
        availableAfterMaintenance: usdc?.availableAfterMaintenance ?? null,
        nativeAccountValue: native?.accountValue ?? 0,
        nativeWithdrawable: native?.withdrawable ?? 0,
        totalNotional: sum(accountStates.filter((state) => state.accountId === account.id).map((state) => state.totalNotional)),
        totalMarginUsed: sum(accountStates.filter((state) => state.accountId === account.id).map((state) => state.totalMarginUsed)),
        maintenanceMarginUsed: sum(accountStates.filter((state) => state.accountId === account.id).map((state) => state.maintenanceMarginUsed)),
        openPositions: accountPositions.length,
      });
    });
    const nativeCandidates = latentNativeCandidates(accounts, nativeOrdersByAccount, openNativeMarketsByAccount);
    const nativePerpMarketIds = nativeCandidates.size ? await this.getNativePerpMarketIds() : new Set<string>();
    for (const candidate of nativeCandidates) {
      if (!nativePerpMarketIds.has(candidate)) throw new HyperliquidApiError("A native entry candidate is missing from the Hyperliquid perp universe.");
    }
    const latentEntryOrders = buildLatentEntryOrders({ accounts, nativeOrdersByAccount, openNativeMarketsByAccount, nativePerpMarketIds });
    const masterMode = abstractionByAccount.get(accounts[0]?.id ?? "") ?? null;
    return {
      version: "hyperliquid-account-snapshot/1", source: "HYPERLIQUID", masterAddress: normalizeHyperliquidAddress(masterAddress), refreshedAt: new Date().toISOString(),
      accounts, dexes, accountStates, accountSummaries, spotUsdc, positions, latentEntryOrders, histories,
      overview: {
        accountValue: sum(accountSummaries.map((item) => item.accountValue)),
        usdcBalance: sum(accountSummaries.map((item) => item.usdcBalance)),
        availableBalance: accountSummaries.every((item) => item.availableBalance !== null) ? sum(accountSummaries.map((item) => item.availableBalance)) : null,
        availableBalanceSource: accountSummaries.find((item) => item.accountId === accounts[0]?.id)?.availableBalanceSource ?? null,
        abstractionMode: masterMode,
        totalNotional: sum(accountStates.map((state) => state.totalNotional)),
        totalMarginUsed: sum(accountStates.map((state) => state.totalMarginUsed)),
        maintenanceMarginUsed: sum(accountStates.map((state) => state.maintenanceMarginUsed)),
        withdrawable: sum(accountStates.filter((state) => state.dex === "").map((state) => state.withdrawable)),
        unrealizedPnl: sum(positions.map((position) => position.unrealizedPnl)),
        openPositions: positions.length,
      },
      diagnostics: { dexesChecked: dexes.map((dex) => dex.id || "standard"), skippedRequests },
    };
  }
}
