export const SIGNAL_7_BASKET_MAP_VERSION = "2026-Q3-v1";
export const SIGNAL_7_BASKET_FROZEN_AT = "2026-07-01T00:00:00.000Z";

export const SIGNAL_7_FROZEN_SENIOR_ISSUERS = ["ORCL", "CRWV", "EQIX", "DLR"] as const;
export const SIGNAL_7_ELIGIBLE_DEBT_ISSUERS = ["APLD", "NBIS", "IREN"] as const;
export const SIGNAL_7_CANON_ISSUERS = [
  ...SIGNAL_7_FROZEN_SENIOR_ISSUERS,
  ...SIGNAL_7_ELIGIBLE_DEBT_ISSUERS,
] as const;

export type Signal7CanonIssuer = typeof SIGNAL_7_CANON_ISSUERS[number];
export type Signal7IssuerEligibility = "LIVE" | "UNRESOLVED";

export type Signal7LiveInstrument = {
  ticker: Signal7CanonIssuer;
  legalName: string;
  description: string;
  cusip: string;
  isin: string;
  couponPct: number;
  maturity: string;
  seniority: "SENIOR_UNSECURED";
  currency: "USD";
  identitySourceUrl: string;
};

export type Signal7MapRow = {
  ticker: Signal7CanonIssuer;
  eligibility: Signal7IssuerEligibility;
  legalName: string;
  unresolvedReason?: string;
  instrument?: Signal7LiveInstrument;
};

const ORCL_4_950_2031: Signal7LiveInstrument = {
  ticker: "ORCL",
  legalName: "Oracle Corporation",
  description: "4.950% Notes due February 4, 2031",
  cusip: "68389XDX0",
  isin: "US68389XDX03",
  couponPct: 4.95,
  maturity: "2031-02-04",
  seniority: "SENIOR_UNSECURED",
  currency: "USD",
  identitySourceUrl: "https://www.sec.gov/Archives/edgar/data/1341439/000119312526033882/d44245dfwp.htm",
};

const EQIX_2_150_2030: Signal7LiveInstrument = {
  ticker: "EQIX",
  legalName: "Equinix, Inc.",
  description: "2.150% Senior Notes due July 15, 2030",
  cusip: "29444UBH8",
  isin: "US29444UBH86",
  couponPct: 2.15,
  maturity: "2030-07-15",
  seniority: "SENIOR_UNSECURED",
  currency: "USD",
  identitySourceUrl: "https://www.sec.gov/Archives/edgar/data/1101239/000119312520163801/d932576dfwp.htm",
};

const DLR_3_600_2029: Signal7LiveInstrument = {
  ticker: "DLR",
  legalName: "Digital Realty Trust, L.P.",
  description: "3.600% Notes due July 1, 2029",
  cusip: "25389JAU0",
  isin: "US25389JAU07",
  couponPct: 3.6,
  maturity: "2029-07-01",
  seniority: "SENIOR_UNSECURED",
  currency: "USD",
  identitySourceUrl: "https://www.sec.gov/Archives/edgar/data/1297996/000119312519169393/d762785dfwp.htm",
};

export const SIGNAL_7_BASKET_MAP: readonly Signal7MapRow[] = [
  {
    ticker: "ORCL",
    eligibility: "LIVE",
    legalName: ORCL_4_950_2031.legalName,
    instrument: ORCL_4_950_2031,
  },
  {
    ticker: "CRWV",
    eligibility: "UNRESOLVED",
    legalName: "CoreWeave, Inc.",
    unresolvedReason: "Senior notes are disclosed in SEC 8-K indentures, but those filings leave CUSIP and ISIN blank. A temporary Regulation S CUSIP is not the 144A TRACE issue and is not used.",
  },
  {
    ticker: "EQIX",
    eligibility: "LIVE",
    legalName: EQIX_2_150_2030.legalName,
    instrument: EQIX_2_150_2030,
  },
  {
    ticker: "DLR",
    eligibility: "LIVE",
    legalName: DLR_3_600_2029.legalName,
    instrument: DLR_3_600_2029,
  },
  {
    ticker: "APLD",
    eligibility: "UNRESOLVED",
    legalName: "Applied Digital Corporation",
    unresolvedReason: "Disclosed debt is subsidiary senior secured notes. The 8-Ks do not print a CUSIP or ISIN.",
  },
  {
    ticker: "NBIS",
    eligibility: "UNRESOLVED",
    legalName: "Nebius Group N.V.",
    unresolvedReason: "Convertible note indentures do not print a note CUSIP or ISIN. The ordinary-share CUSIP is not a TRACE bond identifier.",
  },
  {
    ticker: "IREN",
    eligibility: "UNRESOLVED",
    legalName: "IREN Limited",
    unresolvedReason: "Convertible note indentures use CUSIP placeholders and do not print an assigned identifier.",
  },
];

export function liveSignal7Instruments(map: readonly Signal7MapRow[] = SIGNAL_7_BASKET_MAP): Signal7LiveInstrument[] {
  return map.flatMap((row) => (row.eligibility === "LIVE" && row.instrument ? [row.instrument] : []));
}

export function unresolvedSignal7Issuers(map: readonly Signal7MapRow[] = SIGNAL_7_BASKET_MAP): Signal7MapRow[] {
  return map.filter((row) => row.eligibility === "UNRESOLVED");
}
