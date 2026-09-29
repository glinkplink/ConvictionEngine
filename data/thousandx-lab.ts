export type LabLoad = {
  unavailable?: boolean;
  error?: string;
  policyId?: string;
  liveArmBlocked?: boolean;
  liveArmMessage?: string;
  scopes?: LabScope[];
  accounts?: Array<Record<string, unknown> | null>;
  campaigns?: LabCampaign[];
  snapshots?: LabSnapshotSummary[];
  milestones?: Array<Record<string, unknown>>;
  books?: LabBook[];
};

export type LabBook = {
  scopeId: string;
  equityState: "paper" | "venue" | "unknown" | "stale";
  tradingEquity: number | null;
  protectedReserve: number | null;
  nav: number | null;
  highWaterNav: number | null;
  lockedMilestone: number | null;
  protectedFloor: number | null;
  openCampaigns: number;
  openSlots: number;
  maxCampaigns: number;
  bookRisk: number | null;
  bookCap: number | null;
  themeRisk: number | null;
  themeName: string | null;
  themeCap: number | null;
  weeklyLockUntil: string | null;
  stopoutLockUntil: string | null;
};

export type LabScope = {
  id: string;
  mode: "paper" | "live-read";
  network: "testnet" | "mainnet";
  accountAddress: string | null;
  policyId: string;
  adoptionStatus: string;
};

const CAMPAIGN_STATE_LABELS: Record<string, string> = {
  DRAFT: "Draft",
  VALIDATED: "Checked",
  ARMED: "Armed",
  MANAGING: "Managing",
  HALTED: "Halted",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

export function campaignStateLabel(state: string): string {
  return CAMPAIGN_STATE_LABELS[state] ?? "Saved campaign";
}

export function riskCheckHeading(input: { missing: boolean; blocked: boolean; checked?: boolean; headline: string | null; notice: string | null }): string {
  if (input.missing) return "INPUT REQUIRED";
  if (input.blocked) return "Blocked";
  if (input.headline) return input.headline;
  if (input.checked) return "Setup and risk calculation";
  if (input.notice) return input.notice;
  return "No result yet";
}

export function blockedResult(blockers: string[]): { heading: "Blocked"; reason: string; next: string } {
  const reason = blockers.length ? blockers.join("; ") : "The check did not clear.";
  const needsEvidence = blockers.some((item) => /stale|UNKNOWN|incomplete|future/i.test(item));
  return {
    heading: "Blocked",
    reason,
    next: needsEvidence ? "Refresh the market evidence, then check again." : "Resolve these blockers before ARM.",
  };
}

export type LabCampaign = {
  id: string;
  scopeId: string;
  state: string;
  displaySymbol: string;
  marketId: string;
  coin?: string;
  dex: string;
  theme?: string;
  side: string;
  setup: string;
  paper: number;
  reserved: number;
  authorizedR0?: number | null;
  quantity?: number | null;
  stopPrice?: number | null;
  planId: string | null;
  revision?: number;
  planRevision?: number | null;
};

export type LabSnapshotSummary = {
  id: string;
  scopeId: string;
  network: string;
  marketId: string;
  dex: string;
  displaySymbol: string;
  asOf: string | null;
  accountAsOf: string | null;
};

export type LabCheckResult = {
  error?: string;
  checkId?: string;
  allowed?: boolean;
  reasons?: string[];
  ticketDigest?: string;
  ticketText?: string | null;
  persistedAccount?: boolean;
  paper?: boolean;
  liveArmBlocked?: boolean;
  assessment?: {
    labProtectedCapitalFloor: number | null;
    riskBasis: number | null;
    r0: number | null;
    riskFraction: number | null;
    objectiveNav: number | null;
    fundingReview: boolean;
    feeSource: string;
    notCePermission: boolean;
    macroPermission?: "NOT EVALUATED" | "VETO";
    bookRisk?: number | null;
    themeRisk?: number | null;
  };
  view?: LabDecisionView;
};

export type LabDecisionView = {
  eligibility: "calculated" | "blocked";
  macroPermission: "NOT EVALUATED" | "VETO";
  blockers: string[];
  direction: string;
  setup: string;
  entryPrices: number[];
  entryCondition: string;
  quantities: number[];
  quantityStatus: "planned" | "not sized";
  stop: number | null;
  stopStatus: string;
  takeProfits: Array<{ price: number; quantity: number; fraction: number }>;
  runnerQuantity: number | null;
  runnerRule: string;
  bindingConstraint?: string | null;
  expiry: string;
  cancellation: string[];
  dollarRisk: number | null;
  authorizedR0: number | null;
  riskFraction: number | null;
  riskBasis: number | null;
  bookRisk: number | null;
  themeRisk: number | null;
  theme: string;
  marginRequired: number | null;
  marginReserve: number | null;
  leverage: number | null;
  policyId: string;
  snapshotAsOf: string | null;
  snapshotId: string;
  planRevision: number;
  marketId: string;
  scopeId: string;
  campaignId: string;
  estimates: string[];
  hypothetical: boolean;
  liveAuthorized: boolean;
  remainingSize: string;
};

export type LabForm = {
  side: "" | "LONG" | "SHORT";
  setup: "" | "A" | "B";
  thesis: string;
  strongestBear: string;
  invalidation: string;
  positioning: string;
  reference: string;
  supportLow: string;
  supportHigh: string;
  entry: string;
  stop: string;
  target: string;
  runnerFraction: string;
  pullbackBars: string;
  consolidationBars: string;
  expiry: string;
  fresh4h: boolean;
  cancellation: string;
};

export function emptyLabForm(): LabForm {
  return {
    side: "", setup: "", thesis: "", strongestBear: "", invalidation: "", positioning: "",
    reference: "", supportLow: "", supportHigh: "", entry: "", stop: "", target: "", runnerFraction: "",
    pullbackBars: "", consolidationBars: "", expiry: "", fresh4h: false, cancellation: "",
  };
}

export function missingStructuralInputs(form: LabForm): string[] {
  const missing: string[] = [];
  if (form.side !== "LONG" && form.side !== "SHORT") missing.push("direction");
  if (form.setup !== "A" && form.setup !== "B") missing.push("setup");
  if (!form.thesis.trim()) missing.push("thesis");
  if (!form.strongestBear.trim()) missing.push("bear case");
  if (!form.invalidation.trim()) missing.push("invalidation");
  if (!form.positioning.trim()) missing.push("positioning");
  for (const [key, label] of [
    ["reference", "reference level"],
    ["supportLow", "support low"],
    ["supportHigh", "support high"],
    ["entry", "entry"],
    ["stop", "stop"],
    ["target", "target"],
  ] as const) {
    const value = Number(form[key]);
    if (!form[key].trim() || !Number.isFinite(value) || value <= 0) missing.push(label);
  }
  const runner = Number(form.runnerFraction);
  if (!form.runnerFraction.trim() || !Number.isFinite(runner) || runner < 0 || runner >= 1) missing.push("runner fraction");
  if (form.setup === "B") {
    const bars = Number(form.pullbackBars);
    if (!form.pullbackBars.trim() || !Number.isInteger(bars)) missing.push("pullback bars");
  }
  if (form.setup === "A") {
    const bars = Number(form.consolidationBars);
    if (!form.consolidationBars.trim() || !Number.isInteger(bars)) missing.push("consolidation bars");
  }
  if (!form.expiry.trim() || !Number.isFinite(Date.parse(`${form.expiry}T23:59:59Z`))) missing.push("expiry");
  return missing;
}

export type LevelNotice = { heading: string; text: string };

function levelNumber(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return String(value);
}

function levelText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function formFromLevelProposal(proposal: Record<string, unknown>): LabForm | null {
  const side = proposal.side === "LONG" || proposal.side === "SHORT" ? proposal.side : null;
  const setup = proposal.setup === "A" || proposal.setup === "B" ? proposal.setup : null;
  if (!side || !setup) return null;
  const zone = proposal.support_zone;
  if (!zone || typeof zone !== "object" || Array.isArray(zone)) return null;
  const zoneRecord = zone as Record<string, unknown>;
  const rungs = proposal.entry_rungs;
  const targets = proposal.targets;
  if (!Array.isArray(rungs) || !rungs[0] || typeof rungs[0] !== "object") return null;
  if (!Array.isArray(targets) || !targets[0] || typeof targets[0] !== "object") return null;
  const reference = levelNumber(proposal.reference_level);
  const supportLow = levelNumber(zoneRecord.low);
  const supportHigh = levelNumber(zoneRecord.high);
  const entry = levelNumber((rungs[0] as Record<string, unknown>).price);
  const stop = levelNumber(proposal.structural_stop);
  const target = levelNumber((targets[0] as Record<string, unknown>).price);
  if (!reference || !supportLow || !supportHigh || !entry || !stop || !target) return null;
  const bars = (value: unknown) => typeof value === "number" && Number.isInteger(value) ? String(value) : "";
  const runner = typeof proposal.runner_fraction === "number" && Number.isFinite(proposal.runner_fraction) ? String(proposal.runner_fraction) : "";
  const expiry = typeof proposal.expiry === "string" ? proposal.expiry.slice(0, 10) : "";
  const cancellation = Array.isArray(proposal.cancellation_conditions) ? proposal.cancellation_conditions.filter((item) => typeof item === "string").join("\n") : "";
  return {
    side,
    setup,
    thesis: levelText(proposal.thesis),
    strongestBear: levelText(proposal.strongest_bear_case),
    invalidation: levelText(proposal.factual_invalidation),
    positioning: levelText(proposal.positioning_assessment),
    reference,
    supportLow,
    supportHigh,
    entry,
    stop,
    target,
    runnerFraction: runner,
    pullbackBars: bars(proposal.pullback_bars),
    consolidationBars: bars(proposal.consolidation_bars),
    expiry,
    fresh4h: proposal.fresh_4h_signal === true,
    cancellation,
  };
}

export function applyLevelRead(value: unknown): { form: LabForm | null; notice: LevelNotice } {
  const unread = { form: null, notice: { heading: "NO STRUCTURE", text: "Level read is unknown. No plan was saved." } };
  if (!value || typeof value !== "object" || Array.isArray(value)) return unread;
  const read = value as { status?: unknown; predicate?: unknown; proposal?: unknown };
  if (read.status === "NO_STRUCTURE") {
    const predicate = typeof read.predicate === "string" && read.predicate.trim() ? read.predicate.trim() : "Level read is unknown.";
    return { form: null, notice: { heading: "NO STRUCTURE", text: `${predicate} No plan was saved.` } };
  }
  if (read.status !== "STRUCTURE" || !read.proposal || typeof read.proposal !== "object" || Array.isArray(read.proposal)) return unread;
  const form = formFromLevelProposal(read.proposal as Record<string, unknown>);
  if (!form) return unread;
  if (form.runnerFraction && form.expiry && form.cancellation) {
    return { form, notice: { heading: "Operator ticket", text: "3R and 5R exits, the runner, and expiry come from Lab policy. Qualitative notes cannot change them." } };
  }
  return {
    form,
    notice: {
      heading: "Levels measured",
      text: "Runner fraction, the cancellation list, and expiry are undefined. No plan was saved and the check was not run.",
    },
  };
}

export function structuralProposal(form: LabForm, symbol: string, now: Date): Record<string, unknown> | null {
  if (missingStructuralInputs(form).length || !symbol.trim()) return null;
  const runner = Number(form.runnerFraction);
  return {
    provider: "human",
    model_if_known: null,
    timestamp: now.toISOString(),
    symbol: symbol.trim().toUpperCase(),
    side: form.side,
    setup: form.setup,
    decision: "ENTER",
    thesis: form.thesis.trim(),
    strongest_bear_case: form.strongestBear.trim(),
    factual_invalidation: form.invalidation.trim(),
    benchmark: "BTC",
    correlated_theme: "",
    reference_level: Number(form.reference),
    support_zone: { low: Number(form.supportLow), high: Number(form.supportHigh) },
    entry_rungs: [{ price: Number(form.entry), risk_weight: 1 }],
    structural_stop: Number(form.stop),
    targets: [{ type: "PRICE", fraction: Number((1 - runner).toFixed(8)), price: Number(form.target), r_multiple: null }],
    runner_fraction: runner,
    expiry: new Date(`${form.expiry}T23:59:59Z`).toISOString(),
    cancellation_conditions: form.cancellation.split("\n").map((item) => item.trim()).filter(Boolean),
    next_review: null,
    event_blackout: false,
    positioning_assessment: form.positioning.trim(),
    evidence_for: [],
    evidence_against: [],
    unknowns: [],
    consolidation_bars: form.setup === "A" ? Number(form.consolidationBars) : null,
    pullback_bars: form.setup === "B" ? Number(form.pullbackBars) : null,
    fresh_4h_signal: form.fresh4h,
  };
}

export type LabBound = { scopeId: string; marketId: string; campaignId: string; planRevision: number; snapshotId: string };

export function sameBound(bound: LabBound | null | undefined, selection: LabBound): boolean {
  if (!bound) return false;
  return bound.scopeId === selection.scopeId && bound.marketId === selection.marketId && bound.campaignId === selection.campaignId && bound.planRevision === selection.planRevision && bound.snapshotId === selection.snapshotId;
}

export type SavedTicket = { campaignId: string; scopeId: string; snapshotId: string; marketId: string; ticketText: string };

export function visibleTicket(ticket: SavedTicket | null, selection: { campaignId: string; scopeId: string; snapshotId: string; marketId: string }): SavedTicket | null {
  if (!ticket) return null;
  if (ticket.campaignId !== selection.campaignId || ticket.scopeId !== selection.scopeId || ticket.marketId !== selection.marketId) return null;
  if (selection.snapshotId && ticket.snapshotId !== selection.snapshotId) return null;
  return ticket;
}
