import { dtccTreasuryFailsExpiresAt, type DatedValue, type ObservationStatus } from "./evidence.ts";

export type FundingComponentId =
  | "sofr"
  | "sofr25"
  | "sofr99"
  | "tgcr"
  | "iorb"
  | "srf_facility"
  | "treasury_fails_one_year"
  | "treasury_fails_three_year"
  | "dealer_prime";

export type FundingFredPayload = {
  kind: "FRED_SERIES";
  series: string;
  value: number;
  history: DatedValue[];
};

export type FundingRepoOperation = {
  operationDate: string;
  operationType: string;
  totalAmountBillions: number;
  sourceUrl: string;
};

export type FundingRepoPayload = {
  kind: "NYFED_REPO";
  operations: FundingRepoOperation[];
};

export type FundingDtccPayload = {
  kind: "DTCC_TREASURY_FAILS";
  value: number;
  history: DatedValue[];
  units: "USD";
};

export type FundingComponentObservation = {
  id: FundingComponentId;
  label: string;
  observed_at: string;
  checked_at: string;
  released_at?: string;
  expires_at: string;
  source_url: string;
  payload: FundingFredPayload | FundingRepoPayload | FundingDtccPayload;
};

export type FundingComponentRequirement = {
  id: FundingComponentId;
  label: string;
  implemented: boolean;
};

export const FUNDING_COMPONENT_REQUIREMENTS: readonly FundingComponentRequirement[] = [
  { id: "sofr", label: "SOFR", implemented: true },
  { id: "sofr25", label: "SOFR 25th percentile", implemented: true },
  { id: "sofr99", label: "SOFR 99th percentile", implemented: true },
  { id: "tgcr", label: "TGCR", implemented: true },
  { id: "iorb", label: "IORB", implemented: true },
  { id: "srf_facility", label: "NY Fed facility operations", implemented: true },
  { id: "treasury_fails_one_year", label: "DTCC one-year Treasury fails", implemented: true },
  { id: "treasury_fails_three_year", label: "Three-year Treasury-fails comparison", implemented: false },
  { id: "dealer_prime", label: "Dealer/prime reduction review", implemented: false },
];

/** Rate and facility components that must be current before Signal 3 can evaluate repo facts. */
export const FUNDING_GATE_REQUIRED_COMPONENT_IDS: readonly FundingComponentId[] = [
  "sofr",
  "sofr25",
  "sofr99",
  "tgcr",
  "iorb",
  "srf_facility",
];

function time(value?: string): number {
  if (!value) return Number.NaN;
  return new Date(value).getTime();
}

export function evaluateFundingComponentStatus(component: FundingComponentObservation, now: string): ObservationStatus {
  const observed = time(component.observed_at);
  const checked = time(component.checked_at);
  const released = component.released_at ? time(component.released_at) : null;
  const asOf = time(now);
  if (![observed, checked, asOf].every(Number.isFinite)) return "UNKNOWN";
  if (observed > checked || checked > asOf) return "UNKNOWN";
  if (released !== null && (!Number.isFinite(released) || observed > released || released > checked)) return "UNKNOWN";
  if (component.id === "treasury_fails_one_year") {
    if (!component.released_at || released === null) return "UNKNOWN";
    const expires = time(dtccTreasuryFailsExpiresAt(component.observed_at, component.released_at));
    if (!Number.isFinite(expires) || expires < observed) return "UNKNOWN";
    return asOf > expires ? "STALE" : "VALID";
  }
  const expires = time(component.expires_at);
  if (!Number.isFinite(expires) || expires < observed) return "UNKNOWN";
  return asOf > expires ? "STALE" : "VALID";
}

export function retainFundingComponent(
  previous: FundingComponentObservation | undefined,
  candidate: FundingComponentObservation,
): FundingComponentObservation | undefined {
  if (evaluateFundingComponentStatus(candidate, candidate.checked_at) === "UNKNOWN") return previous;
  if (!previous) return candidate;
  const candidateObserved = time(candidate.observed_at);
  const previousObserved = time(previous.observed_at);
  if (candidateObserved < previousObserved) return previous;
  if (candidateObserved === previousObserved && time(candidate.checked_at) <= time(previous.checked_at)) return previous;
  return candidate;
}

export function aggregateFundingComponentCoverage(
  components: FundingComponentObservation[],
  requirements: readonly FundingComponentRequirement[],
  now: string,
): {
  coverage: "FULL" | "PARTIAL" | "UNKNOWN";
  statuses: Array<{ id: FundingComponentId; label: string; status: ObservationStatus | "MISSING" | "DEFERRED" }>;
} {
  const byId = new Map(components.map((component) => [component.id, component]));
  const statuses = requirements.map((requirement) => {
    if (!requirement.implemented) return { id: requirement.id, label: requirement.label, status: "DEFERRED" as const };
    const component = byId.get(requirement.id);
    return {
      id: requirement.id,
      label: requirement.label,
      status: component ? evaluateFundingComponentStatus(component, now) : "MISSING" as const,
    };
  });
  const unusable = (status: ObservationStatus | "MISSING" | "DEFERRED") =>
    status === "MISSING" || status === "STALE" || status === "UNKNOWN";
  const gateBlockingIncomplete = statuses.some((item) =>
    FUNDING_GATE_REQUIRED_COMPONENT_IDS.includes(item.id) && unusable(item.status)
  );
  if (gateBlockingIncomplete) return { coverage: "UNKNOWN", statuses };
  const incompleteCoverage = statuses.some((item) => item.status === "DEFERRED" || unusable(item.status));
  return {
    coverage: incompleteCoverage ? "PARTIAL" : "FULL",
    statuses,
  };
}
