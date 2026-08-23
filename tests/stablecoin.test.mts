import assert from "node:assert/strict";
import test from "node:test";
import {
  decomposeSupplyChanges,
  evaluateIssuerReportFreshness,
  evaluatePegDuration,
  evaluateStablecoinGate,
  PEG_RED,
  PEG_YELLOW,
  rejectFuturePegHours,
  type IssuerReportFreshness,
  type IssuerSupplySeries,
  type PegVenueSeries,
} from "../engine/stablecoin.ts";
import { volumeWeightedHourlyPegHours } from "../collectors/stablecoin.ts";

const CHECKED_AT = "2026-08-22T16:00:00.000Z";
const CADENCE = "Hourly peg / daily supply";
const SUPPLY_START = "2026-07-18";
const PEG_START = Date.parse("2026-08-22T08:00:00.000Z");

function datedSupply(symbol: "USDT" | "USDC", values: number[], start = SUPPLY_START) {
  const history = values.map((value, index) => {
    const date = new Date(`${start}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + index);
    return { date: date.toISOString().slice(0, 10), value };
  });
  return {
    symbol,
    sourceUrl: `https://stablecoins.llama.fi/stablecoincharts/all?stablecoin=${symbol === "USDT" ? 1 : 2}`,
    observedAt: `${history.at(-1)!.date}T20:00:00.000Z`,
    history,
  } satisfies IssuerSupplySeries;
}

function pegHours(symbol: "USDT" | "USDC", venue: string, values: number[], startMs = PEG_START) {
  return values.map((vwap, index) => ({
    timestamp: new Date(startMs + index * 3_600_000).toISOString(),
    vwap,
  }));
}

function pegSeries(symbol: "USDT" | "USDC", venue: string, values: number[]): PegVenueSeries {
  const hours = pegHours(symbol, venue, values);
  return {
    venue,
    symbol,
    sourceUrl: `https://example.com/${venue}/${symbol}`,
    observedAt: hours.at(-1)!.timestamp,
    hours,
  };
}

function fullPegSeries(depeg = false) {
  const calm = depeg ? 0.994 : 0.9998;
  const hours = Array.from({ length: 8 }, () => calm);
  return [
    pegSeries("USDT", "Kraken", hours),
    pegSeries("USDT", "Bitstamp", hours),
    pegSeries("USDC", "Kraken", Array.from({ length: 8 }, () => 0.9999)),
    pegSeries("USDC", "Bitstamp", Array.from({ length: 8 }, () => 0.9999)),
  ];
}

function fullSupply(contraction = false, switching = false) {
  const usdt = switching
    ? Array.from({ length: 35 }, (_, index) => 100e9 - (index >= 28 ? (index - 27) * 5e9 : 0))
    : contraction
      ? Array.from({ length: 35 }, (_, index) => 100e9 - index * 0.5e9)
      : Array.from({ length: 35 }, () => 100e9);
  const usdc = switching
    ? Array.from({ length: 35 }, (_, index) => 80e9 + (index >= 28 ? (index - 27) * 5e9 : 0))
    : contraction
      ? Array.from({ length: 35 }, (_, index) => 80e9 - index * 0.4e9)
      : Array.from({ length: 35 }, () => 80e9);
  return [datedSupply("USDT", usdt), datedSupply("USDC", usdc)];
}

function issuerReports(staleBetween = false): IssuerReportFreshness[] {
  const tetherPublished = staleBetween ? "2026-04-01T20:00:00.000Z" : "2026-08-01T20:00:00.000Z";
  const circlePublished = staleBetween ? "2026-07-01T20:00:00.000Z" : "2026-08-20T20:00:00.000Z";
  return [
    evaluateIssuerReportFreshness("USDT", "2026-06-30", tetherPublished, "https://tether.to/transparency", 100, CHECKED_AT),
    evaluateIssuerReportFreshness("USDC", "2026-08-15", circlePublished, "https://www.circle.com/en/transparency", 10, CHECKED_AT),
  ];
}

test("peg yellow requires two venues below 0.995 for six consecutive hours", () => {
  const calm = evaluateStablecoinGate({
    pegSeries: fullPegSeries(false),
    supply: fullSupply(),
    issuerReports: issuerReports(),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(calm.pegYellow, false);
  assert.equal(calm.yellow, false);

  const hot = evaluateStablecoinGate({
    pegSeries: fullPegSeries(true),
    supply: fullSupply(),
    issuerReports: issuerReports(),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(hot.pegYellow, true);
  assert.equal(hot.yellow, true);
  assert.ok(hot.pegHoursBelowYellow >= 6);
});

test("peg red requires the Canon 0.98 threshold plus four-week supply drop and funding stress", () => {
  const deepHours = [0.979];
  const deepPeg = [
    pegSeries("USDT", "Kraken", deepHours),
    pegSeries("USDT", "Bitstamp", deepHours),
    pegSeries("USDC", "Kraken", deepHours),
    pegSeries("USDC", "Bitstamp", deepHours),
  ];
  const supply = [
    datedSupply("USDT", Array.from({ length: 35 }, (_, index) => 100e9 * (1 - index * 0.02))),
    datedSupply("USDC", Array.from({ length: 35 }, (_, index) => 80e9 * (1 - index * 0.02))),
  ];

  const withoutFunding = evaluateStablecoinGate({
    pegSeries: deepPeg,
    supply,
    issuerReports: issuerReports(),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(withoutFunding.pegRed, true);
  assert.equal(withoutFunding.supplyRed, true);
  assert.equal(withoutFunding.red, false);

  const withFunding = evaluateStablecoinGate({
    pegSeries: deepPeg,
    supply,
    issuerReports: issuerReports(),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: true,
  });
  assert.equal(withFunding.red, true);
});

test("a stale or missing reserve report blocks calm but does not hide live peg warnings", () => {
  const staleReserve = evaluateStablecoinGate({
    pegSeries: fullPegSeries(true),
    supply: fullSupply(),
    issuerReports: issuerReports(true),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(staleReserve.yellow, true);
  assert.equal(staleReserve.reserveObservationStatus, "STALE");
  assert.equal(staleReserve.coverage, "PARTIAL");
  assert.equal(staleReserve.canCertifyCalm, false);

  const missingReserve = evaluateStablecoinGate({
    pegSeries: fullPegSeries(false),
    supply: fullSupply(),
    issuerReports: [],
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(missingReserve.reserveObservationStatus, "UNKNOWN");
  assert.equal(missingReserve.coverage, "PARTIAL");
  assert.equal(missingReserve.canCertifyCalm, false);
});

test("one issuer can warn from two venues while incomplete coverage still blocks calm", () => {
  const usdtOnly = evaluateStablecoinGate({
    pegSeries: fullPegSeries(true).filter((row) => row.symbol === "USDT"),
    supply: fullSupply(),
    issuerReports: issuerReports(),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(usdtOnly.yellow, true);
  assert.equal(usdtOnly.coverage, "PARTIAL");
  assert.equal(usdtOnly.canCertifyCalm, false);
});

test("issuer switching with flat aggregate supply is not a run", () => {
  const evaluation = evaluateStablecoinGate({
    pegSeries: fullPegSeries(false),
    supply: fullSupply(false, true),
    issuerReports: issuerReports(),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(evaluation.issuerYellow, false);
  assert.ok(evaluation.decomposition);
  assert.ok(evaluation.decomposition!.reallocation > 0);
  assert.equal(evaluation.decomposition!.netExit, 0);
});

test("issuer contraction yellow requires aggregate contraction beyond reallocation", () => {
  const evaluation = evaluateStablecoinGate({
    pegSeries: fullPegSeries(false),
    supply: fullSupply(true),
    issuerReports: issuerReports(),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(evaluation.issuerYellow, true);
  assert.ok(evaluation.decomposition!.netExit > 0);
});

test("supply decomposition computes expansion contraction reallocation and net exit", () => {
  const decomposition = decomposeSupplyChanges({ USDT: -4e9, USDC: 2e9 });
  assert.equal(decomposition.expansion, 2e9);
  assert.equal(decomposition.contraction, 4e9);
  assert.equal(decomposition.reallocation, 2e9);
  assert.equal(decomposition.netExit, 2e9);
});

test("one venue failure blocks peg voting and calm certification", () => {
  const oneVenue = [
    pegSeries("USDT", "Kraken", Array.from({ length: 8 }, () => 0.994)),
    pegSeries("USDC", "Kraken", Array.from({ length: 8 }, () => 0.9999)),
  ];
  const evaluation = evaluateStablecoinGate({
    pegSeries: oneVenue,
    supply: fullSupply(),
    issuerReports: issuerReports(),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(evaluation.venueCount, 1);
  assert.equal(evaluation.pegYellow, false);
  assert.equal(evaluation.canCertifyCalm, false);
  assert.equal(evaluation.coverage, "PARTIAL");
});

test("stale and future-dated observations cannot certify calm", () => {
  const stale = evaluateStablecoinGate({
    pegSeries: fullPegSeries(false).map((row) => ({ ...row, observedAt: "2026-07-01T20:00:00.000Z" })),
    supply: fullSupply(),
    issuerReports: issuerReports(true),
    checkedAt: CHECKED_AT,
    cadence: CADENCE,
    frontEndFundingStress: false,
  });
  assert.equal(stale.canCertifyCalm, false);
  assert.match(stale.explanation, /calm certification/i);

  const futureHours = rejectFuturePegHours([
    { timestamp: "2026-08-23T20:00:00.000Z", vwap: 0.99 },
    { timestamp: "2026-08-21T20:00:00.000Z", vwap: 0.999 },
  ], CHECKED_AT);
  assert.equal(futureHours.length, 1);
});

test("issuer reserve reports are stale or unknown between publications", () => {
  const tether = evaluateIssuerReportFreshness("USDT", "2026-03-31", "2026-04-30T20:00:00.000Z", "https://tether.to", 100, CHECKED_AT);
  assert.equal(tether.reserveFreshness, "STALE");
  assert.match(tether.detail, /UNKNOWN between USDT reports/i);

  const circle = evaluateIssuerReportFreshness("USDC", "2026-08-01", "2026-08-20T20:00:00.000Z", "https://circle.com", 10, CHECKED_AT);
  assert.equal(circle.reserveFreshness, "CURRENT");
});

test("evaluatePegDuration enforces venue count and hour thresholds", () => {
  const duration = evaluatePegDuration(fullPegSeries(true), PEG_YELLOW);
  assert.equal(duration.qualifying, true);
  const shallow = evaluatePegDuration(fullPegSeries(false), PEG_RED);
  assert.equal(shallow.qualifying, false);
  assert.ok(PEG_YELLOW > PEG_RED);
});

test("Bitstamp peg history is volume-weighted from trades, not an OHLC average", () => {
  const hours = volumeWeightedHourlyPegHours([
    { date: String(Date.parse("2026-08-22T08:10:00.000Z") / 1_000), price: "0.9900", amount: "1" },
    { date: String(Date.parse("2026-08-22T08:20:00.000Z") / 1_000), price: "1.0000", amount: "9" },
    { date: String(Date.parse("2026-08-22T09:10:00.000Z") / 1_000), price: "0.9990", amount: "5" },
  ]);
  assert.equal(hours.length, 2);
  assert.equal(hours[0]!.vwap, 0.999);
  assert.equal(hours[1]!.vwap, 0.999);
});
