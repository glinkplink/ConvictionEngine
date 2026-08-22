export type AutomationMode = "AUTO" | "SEMI-AUTO" | "MANUAL";
export type SystemRole = "MACRO STATE" | "MANIA HEAT" | "PORTFOLIO POLICY" | "CONTEXT ONLY";

export type ResearchInput = {
  id: string;
  name: string;
  decisionQuestion: string;
  timing: "LEADING" | "COINCIDENT" | "LAGGING" | "MIXED";
  source: string;
  sourceUrl: string;
  cadence: string;
  cost: string;
  automation: AutomationMode;
  failureModes: string;
  history: string;
  systemRole: SystemRole;
  disposition: "WIRE" | "PILOT" | "MANUAL" | "REJECT";
};

export const researchInputs: ResearchInput[] = [
  {
    id: "MH-01", name: "Equity call appetite", decisionQuestion: "Speculative demand acceleration through calls versus broad cash participation.",
    timing: "COINCIDENT", source: "Cboe options volume + put/call history", sourceUrl: "https://www.cboe.com/us/options/market_statistics/historical_data/",
    cadence: "Daily", cost: "Free", automation: "AUTO", failureModes: "0DTE/index hedging can masquerade as speculation; separate equity calls from index/ETF activity.",
    history: "Long daily history; product mix changes require percentile normalization.", systemRole: "MANIA HEAT", disposition: "WIRE",
  },
  {
    id: "MH-02", name: "Speculative equity breadth", decisionQuestion: "Leadership broadening into small, low-quality, and unprofitable equities.",
    timing: "COINCIDENT", source: "Exchange prices + SEC Companyfacts profitability classification", sourceUrl: "https://www.sec.gov/search-filings/edgar-application-programming-interfaces",
    cadence: "Daily prices / quarterly fundamentals", cost: "Free", automation: "SEMI-AUTO", failureModes: "Survivorship, IPO churn and stale profitability labels; freeze the universe at each observation.",
    history: "Price history is deep; point-in-time quality classification is harder before XBRL.", systemRole: "MANIA HEAT", disposition: "PILOT",
  },
  {
    id: "MH-03", name: "Leveraged-product demand", decisionQuestion: "Geared exposure growing faster than the underlying market.",
    timing: "COINCIDENT", source: "Issuer shares outstanding + SEC fund filings", sourceUrl: "https://www.sec.gov/data-research/sec-markets-data",
    cadence: "Daily issuer / monthly filings", cost: "Free, engineering-heavy", automation: "SEMI-AUTO", failureModes: "AUM confounds flows with returns; use shares outstanding/creations where available.",
    history: "Fragmented across issuers and product launches.", systemRole: "MANIA HEAT", disposition: "PILOT",
  },
  {
    id: "MH-04", name: "Speculative issuance", decisionQuestion: "Market receptivity for surging IPO and high-risk primary issuance.",
    timing: "LAGGING", source: "SEC EDGAR S-1/F-1/424B filing stream", sourceUrl: "https://www.sec.gov/search-filings",
    cadence: "Daily filings / weekly rollup", cost: "Free", automation: "AUTO", failureModes: "Filing counts are not priced deals; amendments and SPACs require de-duplication.",
    history: "Deep EDGAR history, but consistent machine-readable coverage improves after 2001.", systemRole: "MANIA HEAT", disposition: "WIRE",
  },
  {
    id: "MH-05", name: "Crypto breadth + leverage", decisionQuestion: "Crypto risk breadth alongside rising leverage and collateral fragility.",
    timing: "LEADING", source: "CFTC COT + venue public market APIs", sourceUrl: "https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm",
    cadence: "Hourly venues / weekly CFTC", cost: "Free", automation: "SEMI-AUTO", failureModes: "Offshore venue history and symbol coverage change; liquidations are not comparable across venues.",
    history: "Good regulated-futures history; fragmented offshore history.", systemRole: "MANIA HEAT", disposition: "PILOT",
  },
  {
    id: "PL-01", name: "Repo facility + rate stack", decisionQuestion: "Transmission of Treasury collateral stress into actual funding use.",
    timing: "LEADING", source: "New York Fed SOFR/TGCR/SRF/RRP operations", sourceUrl: "https://www.newyorkfed.org/markets/desk-operations/repo",
    cadence: "Daily / operation-level", cost: "Free", automation: "AUTO", failureModes: "Holiday timing and technical operations need explicit calendars; facility availability is not usage.",
    history: "Strong official history, with regime breaks in facility design.", systemRole: "MACRO STATE", disposition: "WIRE",
  },
  {
    id: "AI-01", name: "AI issuer financing breadth", decisionQuestion: "Financing availability across the frozen issuer basket versus only the strongest names.",
    timing: "LEADING", source: "FINRA TRACE + SEC filings + rating actions", sourceUrl: "https://www.finra.org/filing-reporting/trace/faq",
    cadence: "Daily / event-driven", cost: "Mixed; full marks may be paid", automation: "SEMI-AUTO", failureModes: "Sparse bonds, basket drift and private marks; never infer calm from no print.",
    history: "TRACE is deep; issuer basket must be frozen and versioned.", systemRole: "MACRO STATE", disposition: "PILOT",
  },
  {
    id: "PC-01", name: "Private-credit liquidity", decisionQuestion: "Redemption, tender, and NAV deterioration across multiple vehicles.",
    timing: "LEADING", source: "SEC BDC datasets + interval-fund filings", sourceUrl: "https://www.sec.gov/data-research/sec-markets-data",
    cadence: "Quarterly / event-driven", cost: "Free, manual review", automation: "SEMI-AUTO", failureModes: "Disclosures are lagged and inconsistent; dark terms remain unknown.",
    history: "Improving XBRL depth; tender/redemption terms require document extraction.", systemRole: "MACRO STATE", disposition: "PILOT",
  },
  {
    id: "CR-01", name: "Stablecoin supply + exits", decisionQuestion: "Crypto collateral leaving the system versus rotating between issuers.",
    timing: "LEADING", source: "Circle weekly reserves + Tether quarterly reports + venue pegs", sourceUrl: "https://www.circle.com/transparency",
    cadence: "Hourly peg / daily supply / weekly reserves", cost: "Free", automation: "AUTO", failureModes: "Chain bridges and venue fragmentation can double-count supply; issuer reports have different cadences.",
    history: "Useful but shorter and structurally changing.", systemRole: "MACRO STATE", disposition: "WIRE",
  },
  {
    id: "AI-02", name: "AI economic clearing", decisionQuestion: "Delivered capacity producing utilization, cash flow, and refinancing evidence beyond construction spend.",
    timing: "MIXED", source: "Census/BEA buildout data + issuer contracts and financing filings", sourceUrl: "https://www.federalreserve.gov/econres/notes/feds-notes/the-ai-buildout-and-the-economy-publicly-available-data-to-assess-ais-impact-20260717.html",
    cadence: "Monthly / quarterly / event-driven", cost: "Free + dark-data effort", automation: "MANUAL", failureModes: "Construction is input, not clearing; renewals, residual values and covenants remain mostly dark.",
    history: "Public macro series are deep; AI-specific contract evidence is short.", systemRole: "CONTEXT ONLY", disposition: "MANUAL",
  },
];

export const maniaPillars = [
  { id: "breadth", label: "Speculative breadth", sourceId: "MH-02", state: "UNKNOWN", note: "Point-in-time low-quality universe not wired." },
  { id: "options", label: "Call appetite", sourceId: "MH-01", state: "UNKNOWN", note: "Equity/index/ETF separation not wired." },
  { id: "leverage", label: "Leveraged products", sourceId: "MH-03", state: "UNKNOWN", note: "Creation/redemption feed not normalized." },
  { id: "issuance", label: "Speculative issuance", sourceId: "MH-04", state: "UNKNOWN", note: "Priced-deal de-duplication not wired." },
  { id: "crypto", label: "Crypto breadth + leverage", sourceId: "MH-05", state: "UNKNOWN", note: "Cross-venue history not normalized." },
] as const;

export const capitalPolicy = [
  { band: "BASE", sweep: "25%", trigger: "A/B1 while Mania Heat is unclassified, NORMAL or BROADENING", posture: "Press intact themes; bank every realized winner." },
  { band: "MATURE", sweep: "33%", trigger: "HOT Mania Heat with at least 3/5 eligible pillars", posture: "Keep participating; increase permanence automatically." },
  { band: "LATE", sweep: "50%", trigger: "EUPHORIC heat plus at least two active distribution/flow components", posture: "Stop recycling half of realized profit into cycle risk." },
  { band: "OVERRIDE", sweep: "75%+", trigger: "Canonical B2/C transition", posture: "Active monetization ladder controls; this is not merely a larger sweep." },
] as const;

export type PositionRole = "CORE" | "TACTICAL" | "CONVEX" | "LOTTO" | "HEDGE";

export const iraDemo = {
  label: "DUMMY / PLACEHOLDER DATA", nav: 10000, cash: 2500, swvxx: 1750, swvxxPct: 17.5, floor: 1500,
  banked: 750, sweepRate: 25, equities: 4200, options: 3300, optionPremiumAtRisk: 3300, pendingBids: 800,
  clusters: [{ name: "Real assets", risk: 34 }, { name: "AI / memory", risk: 27 }, { name: "Special situations", risk: 18 }, { name: "Permanent capital", risk: 21 }],
  positions: [
    { symbol: "EXAMPLE · USAS", instrument: "Shares", role: "CORE" as PositionRole, weight: "18%", conviction: "GREEN", horizon: "2026–28", expiry: "—", buffer: "—", invalidation: "Theme financing + asset failure", catalyst: "Quarterly operating proof" },
    { symbol: "EXAMPLE · MOS", instrument: "Jan 2028 50C", role: "CONVEX" as PositionRole, weight: "12%", conviction: "GREEN", horizon: "2026–27", expiry: "Jan 2028", buffer: "STRONG", invalidation: "Supply thesis breaks", catalyst: "Next earnings / realized pricing" },
    { symbol: "EXAMPLE · BIOTECH", instrument: "1-month call", role: "LOTTO" as PositionRole, weight: "3%", conviction: "YELLOW", horizon: "3–9 months", expiry: "30 days", buffer: "INCOMPATIBLE", invalidation: "Instrument expires before thesis", catalyst: "Unverified event date" },
  ],
  scenarios: [
    { name: "All option premium lost", navAfter: 6700, lossPct: 33, permanent: 1750, largest: "Defined-loss options" },
    { name: "High-beta equities −30%", navAfter: 8740, lossPct: 12.6, permanent: 1750, largest: "Equity beta" },
    { name: "Real-assets cluster −35%", navAfter: 8810, lossPct: 11.9, permanent: 1750, largest: "Real-assets cluster" },
  ],
};

export const perpsDemo = {
  label: "DUMMY / PLACEHOLDER DATA", accountValue: 1000, upnl: 180, upnlPct: 18, marginUsage: 42, notional: 4100,
  stopRisk: 86, stopRiskPct: 8.6, afterTpRisk: 51, correlatedHeat: "ELEVATED",
  clusters: [{ name: "Crypto beta", risk: 58 }, { name: "Metals", risk: 26 }, { name: "Other", risk: 16 }],
  positions: [
    { symbol: "EXAMPLE · SOL", role: "TACTICAL" as PositionRole, entry: "$80.00", mark: "$92.00", leverage: "4×", liquidation: "$61.00", stop: "$84.00", tp: "$96 / $108", risk: "$44 · 4.4% AV", notional: "$1,800", cluster: "Crypto beta" },
    { symbol: "EXAMPLE · GOLD", role: "CORE" as PositionRole, entry: "$4,100", mark: "$4,260", leverage: "3×", liquidation: "$3,520", stop: "$4,090", tp: "$4,450", risk: "$24 · 2.4% AV", notional: "$1,500", cluster: "Metals" },
    { symbol: "EXAMPLE · BNB", role: "TACTICAL" as PositionRole, entry: "$640", mark: "$656", leverage: "3×", liquidation: "$500", stop: "$632", tp: "$690", risk: "$18 · 1.8% AV", notional: "$800", cluster: "Crypto beta" },
  ],
  scenarios: [
    { name: "All current stops hit", navAfter: 914, lossPct: 8.6, permanent: 0, largest: "Crypto beta" },
    { name: "Stops + 35% slippage", navAfter: 884, lossPct: 11.6, permanent: 0, largest: "Gap/slippage" },
    { name: "Crypto cluster liquidates", navAfter: 580, lossPct: 42, permanent: 0, largest: "Crypto beta" },
    { name: "Partial TPs, then stops", navAfter: 1029, lossPct: -2.9, permanent: 0, largest: "Residual stop risk" },
  ],
};

export const convictionExamples = [
  { asset: "EXAMPLE · USAS", macro: "B1", theme: "TH-GREEN", assetState: "AF-GREEN", position: "PS-GREEN", action: "HOLD / ADD-ELIGIBLE", tone: "green", reasons: ["Macro permits risk", "Precious-metals theme intact", "Asset financing intact", "Position can survive thesis window"] },
  { asset: "EXAMPLE · MOS", macro: "B1", theme: "TH-GREEN", assetState: "AF-GREEN", position: "PS-YELLOW", action: "HOLD · NO CHASE", tone: "amber", reasons: ["Macro permits risk", "Theme intact", "Asset proof pending", "Options sizing near sleeve limit"] },
  { asset: "EXAMPLE · 1M CALL", macro: "B1", theme: "TH-GREEN", assetState: "AF-GREEN", position: "PS-RED", action: "REPLACE / EXIT", tone: "red", reasons: ["Thesis may be valid", "Instrument expires before thesis window", "Position layer overrides lower-layer optimism"] },
] as const;

export const dataDebt = [
  { rank: 1, feed: "Dynamic freshness evaluator", score: 96, category: "AUTOMATED", why: "Current UI labels nine-day-old hourly data LIVE.", next: "Cadence-aware aging with gate blocking." },
  { rank: 2, feed: "Repo rate/facility stack", score: 88, category: "AUTOMATED", why: "Funding gate is only partially covered.", next: "Wire NY Fed SOFR/TGCR/SRF/RRP and calendars." },
  { rank: 3, feed: "Cboe equity-call series", score: 82, category: "AUTOMATED", why: "Core Mania pillar; clean daily source.", next: "Normalize product mix and rolling percentiles." },
  { rank: 4, feed: "Stablecoin supply + venue pegs", score: 78, category: "AUTOMATED", why: "Existing signal is partial but highly automatable.", next: "Issuer supply plus two-venue duration checks." },
  { rank: 5, feed: "AI issuer frozen basket", score: 71, category: "SEMI-AUTO", why: "Specific credit is a B1 warning and possible anchor.", next: "Version basket, TRACE marks, filings and rating events." },
  { rank: 6, feed: "Private-credit tenders", score: 66, category: "SEMI-AUTO", why: "Important but lagged and document-heavy.", next: "Extract requests, limits, acceptance and NAV change." },
  { rank: 7, feed: "Warehouse / residual dark data", score: 52, category: "MANUAL / DARK", why: "High decision value but poor public observability.", next: "Structured review queue; never infer from silence." },
] as const;

export const auditFindings = {
  keep: ["14-signal deterministic board and exact-rule drawer", "B1/B2 slow and fast path separation", "Immutable snapshots and portable JSON", "Canonical clearing clock with zero calendar vote", "Macro → theme → asset → position precedence"],
  improve: ["Single dense page hierarchy", "Stored freshness labels do not age in the browser", "Coverage and freshness are visually conflated", "Gate cards omit source freshness and explicit blockers", "Conviction page explains architecture but does not operate it"],
  demote: ["Duplicate YES / still-long conclusion", "Market tape as a full-width priority surface", "Repeated prose cards with equal visual weight", "Clearing clock and history in the daily navigation", "Green system-online treatment when the snapshot itself is old"],
  missing: ["Mania Heat and eligible-input rules", "Capital permanence and SWVXX ratchet", "IRA / Perps decision views", "Deterministic stress scenarios", "Data Debt and automation priority", "24h / 7d / since-state-change comparison semantics"],
};
