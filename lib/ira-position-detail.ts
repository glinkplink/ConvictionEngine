import type { PortfolioPositionRecord, PortfolioState } from "@/db/portfolio-store";
import type { Snapshot } from "@/data/canonical";
import { decidePosition, type ConvictionDecision, type HumanLayerState, type PositionStructureState } from "@/engine/conviction";
import {
  evaluateOptionExitPlan,
  type OptionExitPlan,
  classificationDisplayLabel,
  statusDisplayLabel,
} from "@/engine/option-exit-plan";
import type { UnderlyingQuote } from "@/collectors/underlying-quote";
import { getUnderlyingQuote } from "@/collectors/underlying-quote";
import { toPortfolioPosition } from "@/lib/portfolio-client";
import {
  computeIraPortfolioMetrics,
  concentrationForPosition,
  positionAllocationPct,
  resolveUnderlyingTicker,
  type IraConcentrationRow,
} from "@/lib/ira-portfolio-metrics";

export type IraPositionConcentrationView = {
  underlying: string;
  totalAllocationPct: number | null;
  sharesAllocationPct: number | null;
  etfAllocationPct: number | null;
  optionsAllocationPct: number | null;
  currentContractAllocationPct: number | null;
  totalMarketValue: number;
  instrumentCount: number;
  instrumentSummary: string;
};

export type IraPositionPlanView = {
  allocationPct: number | null;
  invalidation: string | null;
  nextProof: string | null;
  action: string;
  thesisState: string;
};

export type IraCeAssessmentView = {
  action: string;
  tone: ConvictionDecision["tone"];
  macroPermission: string;
  layers: Array<{ layer: string; state: string; muted?: boolean }>;
  why: string[];
  contractLayer: string;
};

export type IraPositionDetailPayload = {
  positionId: string;
  isOption: boolean;
  headerTitle: string;
  headerSubtitle: string;
  classificationLabel: string | null;
  metrics: Record<string, string | number | null>;
  optionExitPlan: OptionExitPlan | null;
  positionPlan: IraPositionPlanView | null;
  concentration: IraPositionConcentrationView | null;
  ceAssessment: IraCeAssessmentView;
  thesis: {
    assetKey: string;
    thesis: string;
    theme: string;
    themeState: HumanLayerState;
    assetState: HumanLayerState;
    catalystDates: string[];
  };
  positionMeta: {
    positionState: PositionStructureState;
    nextProof: string;
    invalidation: string;
    highestConviction: boolean;
    evidenceFreshness: string;
  };
  brokerage: {
    snapshotTimestamp: string | null;
    brokerageSymbol: string;
    importedMark: number | null;
    importedQuantity: number;
    source: string;
    freshness: string | null;
    underlyingQuoteObservedAt: string | null;
    underlyingQuoteSource: string | null;
    underlyingQuoteStatus: string | null;
  };
  dataQualityLabel: string;
  optionDataLabel: string;
};

function formatOptionTitle(position: PortfolioPositionRecord): string {
  if (!position.expiration || position.strike == null || !position.optionType) {
    return position.displayInstrument;
  }
  const date = new Date(`${position.expiration}T00:00:00Z`);
  const month = date.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const year = date.getUTCFullYear();
  const typeLabel = position.optionType === "call" ? "Call" : "Put";
  const underlying = position.underlying ?? position.assetKey;
  return `${underlying} · ${month} ${year} $${position.strike} ${typeLabel}`;
}

function formatPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}

function humanLayer(state: HumanLayerState | null | undefined): string {
  if (!state) return "Not evaluated";
  return state.charAt(0) + state.slice(1).toLowerCase().replace(/_/g, " ");
}

function buildConcentrationView(
  row: IraConcentrationRow | null,
  position: PortfolioPositionRecord,
  currentContractAllocationPct: number | null,
): IraPositionConcentrationView | null {
  if (!row) return null;
  return {
    underlying: row.ticker,
    totalAllocationPct: row.allocationPct,
    sharesAllocationPct: row.sharesAllocationPct,
    etfAllocationPct: row.etfAllocationPct,
    optionsAllocationPct: row.optionsAllocationPct,
    currentContractAllocationPct,
    totalMarketValue: row.totalValue,
    instrumentCount: row.instruments.length,
    instrumentSummary: row.instrumentSummary,
  };
}

function buildCeAssessment(
  snapshot: Snapshot,
  portfolio: PortfolioState,
  position: PortfolioPositionRecord,
  optionExitPlan: OptionExitPlan | null,
): IraCeAssessmentView {
  const asset = portfolio.assets[position.assetKey];
  const meta = portfolio.positionMeta[position.id];
  const conviction = toPortfolioPosition(position, asset, meta);
  const decision = decidePosition(conviction, snapshot.state.code);

  const contractLayer = optionExitPlan
    ? optionExitPlan.unavailableReason ?? statusDisplayLabel(optionExitPlan.status)
    : "Not evaluated";

  return {
    action: decision.action,
    tone: decision.tone,
    macroPermission: decision.macroPermission,
    layers: [
      { layer: "Macro", state: snapshot.state.posture },
      { layer: "Theme", state: humanLayer(asset?.themeState), muted: !asset?.themeState },
      { layer: "Asset", state: humanLayer(asset?.assetState), muted: !asset?.assetState },
      { layer: "Position", state: humanLayer(meta?.positionState), muted: !meta?.positionState },
      { layer: "Contract", state: contractLayer },
    ],
    why: decision.why,
    contractLayer,
  };
}

export async function buildIraPositionDetail(
  portfolio: PortfolioState,
  position: PortfolioPositionRecord,
  snapshot: Snapshot,
  quoteOverride?: UnderlyingQuote,
): Promise<IraPositionDetailPayload> {
  const asset = portfolio.assets[position.assetKey];
  const meta = portfolio.positionMeta[position.id];
  const metrics = computeIraPortfolioMetrics({
    positions: portfolio.positions,
    accountValue: portfolio.portfolioNav,
    accountCashAndInvestments: portfolio.accountCashAndInvestments,
  });
  const concentrationRow = concentrationForPosition(metrics, position);
  const currentAlloc = positionAllocationPct(metrics, position);
  const isOption = position.instrumentType === "option";
  const underlyingTicker = resolveUnderlyingTicker(position) ?? position.assetKey;

  let quote: UnderlyingQuote;
  if (quoteOverride) {
    quote = quoteOverride;
  } else if (isOption || position.instrumentType === "equity" || position.instrumentType === "etf") {
    quote = await getUnderlyingQuote(underlyingTicker);
  } else {
    quote = { symbol: underlyingTicker, price: null, observedAt: null, source: "", status: "UNAVAILABLE" };
  }

  let optionExitPlan: OptionExitPlan | null = null;
  if (isOption && position.strike != null && position.expiration && position.optionType) {
    optionExitPlan = evaluateOptionExitPlan({
      asOf: new Date().toISOString().slice(0, 10),
      position: {
        underlying: underlyingTicker,
        optionType: position.optionType,
        strike: position.strike,
        expiration: position.expiration,
        contracts: position.contracts ?? position.quantity,
        costBasis: position.averageCost,
        mark: position.currentPrice,
        marketValue: position.marketValue,
        unrealizedPnl: position.unrealizedPnl,
        unrealizedPnlPct: position.unrealizedPnlPct,
      },
      market: {
        underlyingPrice: quote.price,
        underlyingPriceObservedAt: quote.observedAt,
        underlyingQuoteStatus: quote.status,
        delta: null,
        theta: null,
        iv: null,
        bid: null,
        ask: null,
        volume: null,
        openInterest: null,
      },
      thesis: {
        themeState: asset?.themeState ?? null,
        assetState: asset?.assetState ?? null,
        positionState: meta?.positionState ?? null,
        invalidation: meta?.invalidation ?? null,
        nextProof: meta?.nextProof ?? null,
        catalystDates: asset?.catalystDates ?? [],
      },
    });
  }

  const ceAssessment = buildCeAssessment(snapshot, portfolio, position, optionExitPlan);
  const conviction = toPortfolioPosition(position, asset, meta);
  const decision = decidePosition(conviction, snapshot.state.code);

  const positionPlan: IraPositionPlanView | null = !isOption ? {
    allocationPct: currentAlloc,
    invalidation: meta?.invalidation || null,
    nextProof: meta?.nextProof || null,
    action: decision.action,
    thesisState: humanLayer(asset?.assetState),
  } : null;

  const pnlPct = position.unrealizedPnlPct;
  const headerSubtitleParts = [
    isOption
      ? `${position.contracts ?? position.quantity} contract${(position.contracts ?? position.quantity) === 1 ? "" : "s"}`
      : `${position.quantity} shares`,
    pnlPct != null ? `${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(1)}%` : null,
    currentAlloc != null ? `${currentAlloc.toFixed(1)}% of IRA` : null,
    optionExitPlan ? classificationDisplayLabel(optionExitPlan.classification) : null,
  ].filter(Boolean);

  const metricRecord: Record<string, string | number | null> = {
    marketValue: position.marketValue,
    costBasis: position.averageCost,
    unrealizedPnl: position.unrealizedPnl,
    unrealizedPnlPct: position.unrealizedPnlPct,
    mark: position.currentPrice,
    contracts: isOption ? (position.contracts ?? position.quantity) : null,
    strike: position.strike,
    expiration: position.expiration,
    dte: optionExitPlan?.dte ?? null,
    underlyingPrice: quote.price,
    moneynessPct: optionExitPlan?.moneynessPct != null ? optionExitPlan.moneynessPct * 100 : null,
    breakeven: optionExitPlan?.breakeven ?? null,
    allocationPct: currentAlloc,
  };

  const dataQualityLabel = optionExitPlan
    ? optionExitPlan.dataQuality
    : quote.status === "STALE" ? "STALE" : quote.price != null ? "GOOD" : "INSUFFICIENT";

  const optionDataLabel = optionExitPlan?.optionData ?? "CORE_ONLY";

  return {
    positionId: position.id,
    isOption,
    headerTitle: isOption ? formatOptionTitle(position) : `${position.assetKey}${position.description ? ` · ${position.description}` : ""}`,
    headerSubtitle: headerSubtitleParts.join(" · "),
    classificationLabel: optionExitPlan ? classificationDisplayLabel(optionExitPlan.classification) : null,
    metrics: metricRecord,
    optionExitPlan,
    positionPlan,
    concentration: buildConcentrationView(concentrationRow, position, currentAlloc),
    ceAssessment,
    thesis: {
      assetKey: position.assetKey,
      thesis: asset?.thesis ?? "",
      theme: asset?.theme ?? "",
      themeState: asset?.themeState ?? "HEALTHY",
      assetState: asset?.assetState ?? "HEALTHY",
      catalystDates: asset?.catalystDates ?? [],
    },
    positionMeta: {
      positionState: meta?.positionState ?? "HEALTHY",
      nextProof: meta?.nextProof ?? "",
      invalidation: meta?.invalidation ?? "",
      highestConviction: meta?.highestConviction ?? false,
      evidenceFreshness: meta?.evidenceFreshness ?? "UNKNOWN",
    },
    brokerage: {
      snapshotTimestamp: portfolio.sourceUpdatedAt ?? portfolio.portfolioUpdatedAt,
      brokerageSymbol: position.brokerageSymbol,
      importedMark: position.currentPrice,
      importedQuantity: position.quantity,
      source: "Schwab PDF import",
      freshness: portfolio.freshness,
      underlyingQuoteObservedAt: quote.observedAt,
      underlyingQuoteSource: quote.source,
      underlyingQuoteStatus: quote.status,
    },
    dataQualityLabel,
    optionDataLabel,
  };
}

export { formatMoney, formatPct, formatOptionTitle, classificationDisplayLabel, statusDisplayLabel };
