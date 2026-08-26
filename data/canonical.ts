import { expiresAt, type EvidencePath, type RefreshReport } from "@/engine/evidence";
import type { FundingComponentObservation } from "@/engine/funding-components";

export type FreshnessClass = "LIVE" | "CURRENT" | "STALE" | "UNKNOWN" | "MANUAL";
export type Coverage = "FULL" | "PARTIAL" | "MANUAL" | "UNKNOWN";

export type Signal = {
  signal_id: number;
  name: string;
  domain: string;
  current_value: string;
  effective_at: string;
  retrieved_at: string;
  observed_at?: string;
  checked_at?: string;
  released_at?: string;
  available_at?: string;
  expires_at?: string;
  evidence_path?: EvidencePath;
  funding_components?: FundingComponentObservation[];
  source: string;
  source_url: string;
  freshness: FreshnessClass;
  coverage: Coverage;
  threshold: string;
  status: string;
  state_vote: string;
  explanation: string;
  cadence: string;
  fallback: string;
  last_change: string;
};

export const SIGNAL_3_CADENCE = "Daily" as const;

export type PathComponent = {
  condition: string;
  state: "SATISFIED" | "MISSING" | "STALE" | "WATCH";
  nearest: string;
};

export type Snapshot = {
  snapshot_at: string;
  previous_snapshot_at: string | null;
  state: {
    code: string;
    label: string;
    posture: string;
    cm_badge: string;
    cs_badge: string;
    transmission_badge: string;
    interpretation: string;
  };
  market: Record<string, { price: string; day_pct: number; freshness: FreshnessClass }>;
  signals: Signal[];
  b2: { slow: PathComponent[]; fast: PathComponent[] };
  why_still_long: string[];
  why_b1: string[];
  active_vetoes: string[];
  what_changed: { kind: "better" | "worse" | "neutral"; text: string }[];
  data_quality: { live: number; current: number; stale: number; unknown: number; manual: number; coverage_pct: number };
  refresh_report?: RefreshReport;
};

const observedAt = "2026-08-12T20:51:00-04:00";
const urls = {
  finra: "https://www.finra.org/rules-guidance/key-topics/margin-accounts/margin-statistics",
  fred: "https://fred.stlouisfed.org/",
  nyfed: "https://markets.newyorkfed.org/",
  cboe: "https://www.cboe.com/tradable_products/vix/",
  sec: "https://www.sec.gov/edgar/search/",
  canonical: "#canonical-rule",
};

const seedSignalRecords: Signal[] = [
  {
    signal_id: 1, name: "Runnable leverage", domain: "Vulnerability",
    current_value: "$1.502T · +49.0% YoY", effective_at: "2026-06-30T16:00:00-04:00", retrieved_at: observedAt,
    source: "FINRA Margin Statistics", source_url: urls.finra, freshness: "CURRENT", coverage: "FULL",
    threshold: "WATCH if margin >25% YoY while QQQ/SPY is within 3% of six-month high; forced-flow confirmer only after two monthly declines totaling ≥10% plus equity break.",
    status: "WATCH", state_vote: "0 actionable votes", explanation: "Vulnerability is high, but leverage alone cannot trigger an unwind state.",
    cadence: "Monthly · FINRA third week after month-end", fallback: "Last verified FINRA release; mark STALE after the canonical monthly window.", last_change: "+6.11% MoM",
  },
  {
    signal_id: 2, name: "Yen / volatility", domain: "Fast funding",
    current_value: "VIX 14.55 · yen move below trigger", effective_at: observedAt, retrieved_at: observedAt,
    source: "Cboe VIX + market FX", source_url: urls.cboe, freshness: "LIVE", coverage: "PARTIAL",
    threshold: "Yellow: yen +5%/10 sessions AND VIX >25 (or MOVE >120).",
    status: "CLEAR", state_vote: "No yellow", explanation: "VIX is far below the coupled-shock threshold; the yen leg also remains below threshold.",
    cadence: "Hourly", fallback: "Daily official close; retain the last verified observation and mark STALE.", last_change: "VIX −4.78%",
  },
  {
    signal_id: 3, name: "Dollar / repo funding", domain: "Fast funding",
    current_value: "SOFR 3.64% vs IORB 3.65%", effective_at: "2026-08-11T08:00:00-04:00", retrieved_at: observedAt,
    source: "NY Fed / Federal Reserve", source_url: urls.nyfed, freshness: "CURRENT", coverage: "PARTIAL",
    threshold: "Yellow requires any two repo stress facts; red requires persistence plus facility use or documented dealer/prime reduction.",
    status: "PARTIAL — NO YELLOW", state_vote: "No confirmed yellow", explanation: "Pulled components are calm, but TGCR, fails, facilities, and dealer coverage are not fully wired. Partial evidence is not green.",
    cadence: SIGNAL_3_CADENCE, fallback: "FRED mirror, then last verified official release marked STALE.", last_change: "SOFR −1 bp vs IORB",
  },
  {
    signal_id: 4, name: "Equity qVWAP", domain: "Equity structure",
    current_value: "QQQ + SOXX structure intact", effective_at: observedAt, retrieved_at: observedAt,
    source: "Frozen split-adjusted OHLCV method", source_url: urls.canonical, freshness: "CURRENT", coverage: "FULL",
    threshold: "Confirmed failure requires both QQQ and SOXX below quarterly VWAP in same/adjacent week, failed reclaim/lower high, then another below close.",
    status: "INTACT", state_vote: "No failure vote", explanation: "The canonical Aug 12 qVWAP assessment remains intact. Price alone is never substituted for the frozen OHLCV calculation.",
    cadence: "Daily calculation", fallback: "No proxy calculation; keep last verified result and mark STALE.", last_change: "No confirmed break",
  },
  {
    signal_id: 5, name: "Breadth", domain: "Vulnerability",
    current_value: "RSP +0.18% vs SPY +0.26%", effective_at: observedAt, retrieved_at: observedAt,
    source: "RSP / SPY market data", source_url: urls.canonical, freshness: "CURRENT", coverage: "FULL",
    threshold: "Yellow multiplier only: RSP/SPY 13-week low while SPY is within 3% of 26-week high for two weekly closes.",
    status: "NEUTRAL", state_vote: "0 actionable votes", explanation: "Equal weight lagged slightly, but no canonical two-week breadth trigger is confirmed.",
    cadence: "Daily; weekly confirmation", fallback: "Last verified daily series marked STALE; missing data cannot vote.", last_change: "RSP lagged SPY by 8 bp",
  },
  {
    signal_id: 6, name: "Broad credit", domain: "Broad credit",
    current_value: "BBB 0.98% · HY 2.72% · Baa–10Y 1.62%", effective_at: "2026-08-11T16:00:00-04:00", retrieved_at: observedAt,
    source: "FRED / ICE BofA", source_url: urls.fred, freshness: "CURRENT", coverage: "FULL",
    threshold: "Yellow: Baa–10Y +50 bp/63 obs; red +100 bp. BBB +40 or HY +100 confirms.",
    status: "CLEAR", state_vote: "No yellow", explanation: "Broad credit remains tight and is an active veto on B2/C escalation.",
    cadence: "Daily · T+1", fallback: "Last verified FRED observation; mark STALE after release window.", last_change: "No material widening",
  },
  {
    signal_id: 7, name: "AI issuer credit", domain: "AI / private transmission",
    current_value: "Specific concentration warning", effective_at: observedAt, retrieved_at: observedAt,
    source: "Issuer filings / TRACE / rating actions", source_url: urls.sec, freshness: "CURRENT", coverage: "PARTIAL",
    threshold: "Yellow: frozen-basket median +50 bp/63 sessions with breadth, or relevant downgrade; red on +100 bp, failed financing, covenant/guarantee/lender loss.",
    status: "YELLOW", state_vote: "AI-private warning", explanation: "Issuer and neocloud concentration is specific, while recent financings remain executable rather than broadly failing.",
    cadence: "Daily + event driven", fallback: "Filings and rating actions; UNKNOWN where the frozen basket lacks public marks.", last_change: "No broad financing failure",
  },
  {
    signal_id: 8, name: "Semi-liquid private credit", domain: "AI / private transmission",
    current_value: "Pressure present; no red cluster", effective_at: observedAt, retrieved_at: observedAt,
    source: "Fund reports / tenders / filings", source_url: urls.sec, freshness: "CURRENT", coverage: "PARTIAL",
    threshold: "Yellow: requests over limits at ≥2 vehicles or accepted redemptions > subscriptions for two periods; red: ≥2 gates/prorations plus NAV/funding deterioration.",
    status: "YELLOW", state_vote: "AI-private warning", explanation: "Pressure is present but has not joined broad NAV or warehouse deterioration strongly enough for B2/C.",
    cadence: "Event / filing driven", fallback: "Last disclosed tender/redemption data; undisclosed periods remain UNKNOWN.", last_change: "No new qualifying gate",
  },
  {
    signal_id: 9, name: "Warehouse / revolver terms", domain: "AI / private transmission",
    current_value: "No qualifying multi-borrower cluster", effective_at: observedAt, retrieved_at: observedAt,
    source: "SEC filings / credit agreements", source_url: urls.sec, freshness: "MANUAL", coverage: "MANUAL",
    threshold: "Yellow within 90d: ≥2 borrowers with ≥100 bp cost increase, ≥5 pp advance-rate cut, ≥10% availability cut, or one material nonrenewal; red on failed refinance/deficiency/covenant/lender loss.",
    status: "NO CONFIRMED YELLOW", state_vote: "No independent escalation", explanation: "Private terms remain a material data gap. No evidence is inferred from silence.",
    cadence: "Event / filing driven", fallback: "Manual filing review; otherwise UNKNOWN, never green.", last_change: "No verified amendment added",
  },
  {
    signal_id: 10, name: "Same-generation compute", domain: "AI / private transmission",
    current_value: "Utilization / renewals not confirmed broken", effective_at: observedAt, retrieved_at: observedAt,
    source: "Operator disclosures + market datasets", source_url: urls.canonical, freshness: "CURRENT", coverage: "PARTIAL",
    threshold: "Yellow: rental/resale/utilization −15%/13 weeks in two datasets or failed renewal; red −30% plus renewal/haircut/covenant/lender-loss fact.",
    status: "INTACT", state_vote: "Compute-failure veto", explanation: "No two-dataset decline sufficient to vote yellow is established.",
    cadence: "Weekly / event driven", fallback: "Last verified two-dataset comparison; single-source anecdotes cannot vote.", last_change: "No failed renewal verified",
  },
  {
    signal_id: 11, name: "Physical clearing", domain: "AI / private transmission",
    current_value: "Low vacancy · high preleasing · power constrained", effective_at: "2026-06-30T16:00:00-04:00", retrieved_at: observedAt,
    source: "CBRE / JLL quarterly reports", source_url: urls.canonical, freshness: "CURRENT", coverage: "FULL",
    threshold: "Yellow only when deliverable supply meets vacancy >5% and preleasing <60%, or cancellations join falling utilization/pricing.",
    status: "SCARCITY VETO", state_vote: "No yellow", explanation: "Power delay alone is scarcity, not bearish demand evidence.",
    cadence: "Quarterly", fallback: "Alternate major broker report; retain prior quarter and mark STALE after window.", last_change: "Scarcity veto remains active",
  },
  {
    signal_id: 12, name: "Crypto collateral", domain: "Crypto plumbing",
    current_value: "BTC $63,512 · crypto-local deleveraging", effective_at: observedAt, retrieved_at: observedAt,
    source: "BTC market / ETF / derivatives data", source_url: urls.canonical, freshness: "LIVE", coverage: "PARTIAL",
    threshold: "Yellow multiplier: BTC/QQQ −15%/13 weeks plus ETF outflows or extreme leverage; red only with OI contraction, extreme liquidation and external red.",
    status: "WATCH", state_vote: "Multiplier only", explanation: "BTC remains below its 2025 high, but no red forced-liquidation cluster is established.",
    cadence: "Hourly + daily", fallback: "Spot price alone is partial; derivatives unavailable means UNKNOWN for leverage legs.", last_change: "BTC −0.27%",
  },
  {
    signal_id: 13, name: "Stablecoin exit / peg", domain: "Crypto plumbing",
    current_value: "No aggregate USDT/USDC run cluster", effective_at: observedAt, retrieved_at: observedAt,
    source: "Issuer supply + multi-venue peg data", source_url: urls.canonical, freshness: "CURRENT", coverage: "PARTIAL",
    threshold: "Yellow: peg <0.995 for ≥6h across ≥2 venues, or issuer −3%/week with aggregate contraction; red requires peg <0.98 plus USDT/USDC −5%/4 weeks and front-end stress.",
    status: "CLEAR — PARTIAL", state_vote: "No run signal", explanation: "The seed shows resilience, but partial coverage cannot be treated as a full green certification.",
    cadence: "Hourly peg / daily supply", fallback: "Issuer attestations and last verified supply; missing venue coverage is UNKNOWN.", last_change: "No qualifying depeg",
  },
  {
    signal_id: 14, name: "Intervention / stabilization", domain: "Intervention",
    current_value: "D0 · no nonroutine intervention", effective_at: observedAt, retrieved_at: observedAt,
    source: "Fed / Treasury / NY Fed official releases", source_url: urls.nyfed, freshness: "CURRENT", coverage: "FULL",
    threshold: "D1 on nonroutine operational action; D2 only after five days of improving funding, stable yen/vol, no new forced-flow low and no worsening credit.",
    status: "NONE", state_vote: "D0/D1/D2 inactive", explanation: "D2 is not relevant because the system is not in D1/C.",
    cadence: "Event driven + daily check", fallback: "Official releases only; media reports cannot promote D-state alone.", last_change: "No state change",
  },
];

export const seedSignals: Signal[] = seedSignalRecords.map((signal) => ({
  ...signal,
  observed_at: signal.effective_at,
  checked_at: signal.retrieved_at,
  expires_at: expiresAt(signal.effective_at, signal.cadence),
  evidence_path: signal.coverage === "FULL" ? "AUTOMATED" : signal.coverage === "MANUAL" ? "HUMAN_VERIFIED" : "PARTIAL",
}));

export const seedSnapshot: Snapshot = {
  snapshot_at: observedAt,
  previous_snapshot_at: null,
  state: {
    code: "B1", label: "YELLOW at A boundary", posture: "STRONGLY RISK-ON",
    cm_badge: "C-M INACTIVE", cs_badge: "C-S INACTIVE", transmission_badge: "T0",
    interpretation: "Exit preparation without broad selling. No new net marginal-risk heat; preserve exposure to intact leaders while preparing the B2 sale path.",
  },
  market: {
    QQQ: { price: "$723.70", day_pct: 0.73074, freshness: "LIVE" }, SOXX: { price: "$546.61", day_pct: 2.37551, freshness: "LIVE" },
    SPY: { price: "$772.49", day_pct: 0.25696, freshness: "LIVE" }, RSP: { price: "$221.08", day_pct: 0.18125, freshness: "LIVE" },
    BTC: { price: "$63,512", day_pct: -0.27008, freshness: "LIVE" }, VIX: { price: "14.55", day_pct: -4.78, freshness: "LIVE" },
  },
  signals: seedSignals,
  b2: {
    slow: [
      { condition: "QQQ/SOXX confirmed qVWAP failure", state: "MISSING", nearest: "Both structures remain intact" },
      { condition: "Fundamental / financing anchor", state: "WATCH", nearest: "AI issuer + private-credit warnings; no qualifying break" },
      { condition: "Breadth / forced-flow confirmation", state: "MISSING", nearest: "No two-week breadth trigger" },
    ],
    fast: [
      { condition: "Yen +5%/10d with VIX >25", state: "MISSING", nearest: "VIX 14.55 · 10.45 points below threshold" },
      { condition: "Actual funding stress", state: "MISSING", nearest: "SOFR 1 bp below IORB; full repo coverage partial" },
      { condition: "Discrete financing / covenant / margin event with forced flow", state: "MISSING", nearest: "No confirmed event" },
    ],
  },
  why_still_long: ["QQQ/SOXX structure remains intact.", "Fast-shock yen/volatility and funding gates are not satisfied.", "Broad credit remains calm and vetoes escalation.", "Physical compute scarcity and intact same-generation economics remain active vetoes."],
  why_b1: ["Runnable leverage is extreme: FINRA margin debt +49.0% YoY.", "AI issuer / neocloud credit concentration is a specific warning.", "Semi-liquid private-credit pressure is a second specific warning.", "The exit path must be prepared before structure breaks."],
  active_vetoes: ["Broad credit calm", "QQQ/SOXX structure intact", "Compute scarcity", "No actual funding stress"],
  what_changed: [
    { kind: "better", text: "VIX fell to 14.55, moving farther from the >25 fast-shock threshold." },
    { kind: "better", text: "Broad-credit observations remain tight rather than stress-confirming." },
    { kind: "neutral", text: "SOXX +2.38%, QQQ +0.73%; equal weight lagged slightly." },
    { kind: "neutral", text: "No state change: B1/YELLOW at A boundary remains controlling." },
  ],
  data_quality: { live: 2, current: 11, stale: 0, unknown: 0, manual: 1, coverage_pct: 43 },
};

export const clearingClock = [
  { dates: "2026–27", phase: "Execution / coverage", tests: "Delivery · acceptance · rent commencement · draw eligibility · DSCR · construction-to-operating conversion", active: true },
  { dates: "2028–30", phase: "Primary economic clearing", tests: "Customer release · recontracting · amortization · project refinancing · residual value · ABS ARDs", active: false },
  { dates: "2029", phase: "Modal monitoring center", tests: "Peak overlap of resets and refinancing; explicitly zero deterministic calendar weight", active: false },
  { dates: "2031–32", phase: "Refinance / recontracting tail", tests: "Later neocloud maturities · customer endpoints · ARDs", active: false },
];

export const convictionLayers = [
  { code: "MACRO", state: "B1", label: "Controls permission to press or exit", note: "B2/C always overrides conviction." },
  { code: "TH", state: "MANUAL", label: "Theme state", note: "Structural thesis, financing, demand and crowding." },
  { code: "AS", state: "MANUAL", label: "Asset state", note: "Fundamentals, financing, execution and relative strength." },
  { code: "POS", state: "MANUAL", label: "Position state", note: "Entry structure, drawdown envelope and sizing." },
];

export const knownEvents = [
  { date: "2026–27", type: "Coverage", title: "Delivery, acceptance, rent commencement and DSCR tests", status: "WINDOW" },
  { date: "2028–30", type: "Clearing", title: "Renewal, recontracting, amortization and residual-value tests", status: "PRIMARY" },
  { date: "2031–32", type: "Tail", title: "Later refinancing, customer endpoints and ABS ARDs", status: "TAIL" },
];

export const canonicalRules = seedSignals.map((signal) => ({
  signal_id: signal.signal_id,
  name: signal.name,
  domain: signal.domain,
  threshold: signal.threshold,
  cadence: signal.cadence,
  source_hierarchy: signal.source,
  fallback: signal.fallback,
}));
