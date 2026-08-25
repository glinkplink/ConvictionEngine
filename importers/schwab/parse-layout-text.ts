import type { InstrumentType, NormalizedHolding, ParsedSchwabExport } from "./types.ts";
import { decodeSchwabOptionSymbol, expirationToIso, formatOptionInstrument } from "./option-symbol.ts";

const MONEY = /\$([\d,]+(?:\.\d+)?)/g;
const DATA_LINE = /^\s*([\d,.]+)\s+\$([\d,.]+)\s+.*?\$([\d,.]+)\s+.*?\$([\d,.]+)/;
const HOLDINGS_PCT = /([\d.]+)%\s*$/;
const SECTION_TOTAL = /^\s*(Equities|ETFs & Closed End Funds|Options|Cash & Money Market)\s+Total/i;
const OPTION_DATE_LINE = /^\s*(\d{2}\/\d{2}\/\d{4})\s+([\d,.]+)\s+\$([\d,.]+)\s+.*?\$([\d,.]+)/;
const UPDATED_LINE = /Updated:\s*(\d{1,2}:\d{2}:\d{2}\s+(?:AM|PM)\s+ET,\s*\d{2}\/\d{2}\/\d{4})/i;
const IRA_NAV = /Roth Contributory IRA[\s\S]*?\$[\d,.]+\s+\$([\d,]+\.\d{2})/;

function parseMoney(value: string): number {
  return Number(value.replace(/,/g, ""));
}

function extractMoneyValues(line: string): number[] {
  return [...line.matchAll(MONEY)].map((match) => parseMoney(match[1]));
}

function parseSnapshotUpdatedAt(text: string): string | null {
  const match = text.match(UPDATED_LINE);
  if (!match) return null;
  const parts = match[1].match(/(\d{1,2}):(\d{2}):(\d{2})\s+(AM|PM)\s+ET,\s+(\d{2})\/(\d{2})\/(\d{4})/i);
  if (!parts) return null;
  let hour = Number(parts[1]);
  const minute = Number(parts[2]);
  const second = Number(parts[3]);
  const ampm = parts[4].toUpperCase();
  const month = Number(parts[5]);
  const day = Number(parts[6]);
  const year = Number(parts[7]);
  if (ampm === "PM" && hour < 12) hour += 12;
  if (ampm === "AM" && hour === 12) hour = 0;
  const isoLocal = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}-04:00`;
  const parsed = new Date(isoLocal);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function parseIraAccountRow(text: string): { accountNav: number | null; accountCashAndInvestments: number | null } {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /Roth Contributory IRA/.test(line));
  if (start < 0) return { accountNav: null, accountCashAndInvestments: null };

  const windowLines = [lines[start]];
  for (let i = start + 1; i < lines.length && windowLines.length < 3; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) break;
    if (/^(Positions|Account Name|Equities|ETFs|Options|Cash & Money Market|Disclosures)\b/i.test(trimmed)) break;
    windowLines.push(lines[i]);
  }

  const window = windowLines.join("\n");
  const monies = extractMoneyValues(window);
  if (monies.length >= 2) {
    return {
      accountNav: monies[monies.length - 2] ?? null,
      accountCashAndInvestments: monies[monies.length - 1] ?? null,
    };
  }

  const legacy = window.match(IRA_NAV) ?? text.match(IRA_NAV);
  return {
    accountNav: legacy ? parseMoney(legacy[1]) : monies[0] ?? null,
    accountCashAndInvestments: null,
  };
}

type SectionName = "equities" | "etfs" | "options" | "cash";

function sectionFromHeader(line: string): SectionName | null {
  if (/^\s*Equities\s*$/i.test(line)) return "equities";
  if (/^\s*ETFs & Closed End Funds\s*$/i.test(line)) return "etfs";
  if (/^\s*Options\s*$/i.test(line)) return "options";
  if (/^\s*Cash & Money Market\s*$/i.test(line)) return "cash";
  return null;
}

function instrumentTypeForSection(section: SectionName): InstrumentType {
  if (section === "equities") return "equity";
  if (section === "etfs") return "etf";
  if (section === "options") return "option";
  return "cash";
}

function isNoiseLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^(Symbol|Price Change|Day Change|Quantity|Price|Market Value|Cost Basis|Ratings|Reinvest|% of Holdings)/i.test(trimmed)) return true;
  if (/^Disclosures$/i.test(trimmed)) return true;
  if (/^\([\d.]+%\)$/i.test(trimmed)) return true;
  if (/^More$/i.test(trimmed)) return true;
  if (/^Ratings$/i.test(trimmed)) return true;
  if (/^--$/i.test(trimmed)) return true;
  return false;
}

function isSectionTotal(line: string): boolean {
  return SECTION_TOTAL.test(line);
}

function parseEquityOrEtfBlock(
  lines: string[],
  start: number,
  section: SectionName,
): { holding: NormalizedHolding | null; next: number; ignored: number } {
  let i = start;
  const symbolLine = lines[i]?.trim() ?? "";
  if (!symbolLine || isNoiseLine(symbolLine) || isSectionTotal(symbolLine)) {
    return { holding: null, next: i + 1, ignored: 1 };
  }

  const symbol = symbolLine.split(/\s+/)[0];
  if (!symbol || !/^[A-Z][A-Z0-9.]{0,9}$/.test(symbol)) {
    return { holding: null, next: i + 1, ignored: 1 };
  }

  i += 1;
  let description = "";
  let dataLine = "";
  let holdingsPct: number | null = null;

  while (i < lines.length) {
    const line = lines[i];
    if (sectionFromHeader(line) || isSectionTotal(line)) break;
    if (decodeSchwabOptionSymbol(line.trim())) break;
    if (/^[A-Z][A-Z0-9.]{0,9}\s+\d{2}\/\d{2}\/\d{4}/.test(line.trim())) break;

    const trimmed = line.trim();
    if (DATA_LINE.test(line) || /^\d{2}\/\d{2}\/\d{4}\s+[\d.]+\s+\$/.test(trimmed)) {
      dataLine = line;
      const pctMatch = trimmed.match(HOLDINGS_PCT);
      if (pctMatch) holdingsPct = Number(pctMatch[1]);
      i += 1;
      break;
    }
    if (trimmed && !isNoiseLine(trimmed) && !/^[+-]?[\d.]+%/.test(trimmed)) {
      description = trimmed;
    }
    i += 1;
  }

  if (!dataLine) {
    return { holding: null, next: i, ignored: 1 };
  }

  const dataMatch = dataLine.match(DATA_LINE);
  if (!dataMatch) {
    return { holding: null, next: i, ignored: 1 };
  }

  const quantity = parseMoney(dataMatch[1]);
  const currentPrice = parseMoney(dataMatch[2]);
  const marketValue = parseMoney(dataMatch[3]);
  const averageCost = parseMoney(dataMatch[4]);
  const unrealizedPnl = marketValue - averageCost;
  const unrealizedPnlPct = averageCost > 0 ? (unrealizedPnl / averageCost) * 100 : null;
  const instrumentType = instrumentTypeForSection(section);
  const assetKey = symbol;
  const displayInstrument = instrumentType === "etf" ? "ETF" : "Shares";

  const holding: NormalizedHolding = {
    brokerageSymbol: symbol,
    assetKey,
    description,
    instrumentType,
    quantity,
    side: "long",
    averageCost,
    currentPrice,
    marketValue,
    unrealizedPnl,
    unrealizedPnlPct,
    holdingsPct,
    underlying: assetKey,
    optionType: null,
    strike: null,
    expiration: null,
    contracts: null,
    displayInstrument,
  };

  return { holding, next: i, ignored: 0 };
}

function parseOptionBlock(
  lines: string[],
  start: number,
): { holding: NormalizedHolding | null; next: number; ignored: number } {
  let i = start;
  const headerLine = lines[i]?.trim() ?? "";
  const decoded = decodeSchwabOptionSymbol(headerLine);
  if (!decoded) {
    return { holding: null, next: i + 1, ignored: 1 };
  }

  i += 1;
  let dataLine = "";
  let holdingsPct: number | null = null;

  while (i < lines.length) {
    const line = lines[i];
    if (sectionFromHeader(line) || isSectionTotal(line)) break;
    if (decodeSchwabOptionSymbol(line.trim())) break;

    const trimmed = line.trim();
    const dateMatch = trimmed.match(OPTION_DATE_LINE);
    if (dateMatch || DATA_LINE.test(line)) {
      dataLine = line;
      const pctMatch = trimmed.match(HOLDINGS_PCT);
      if (pctMatch) holdingsPct = Number(pctMatch[1]);
      i += 1;
      break;
    }
    if (/^\d{2}\.\d{2}\s+C$/i.test(trimmed)) {
      i += 1;
      continue;
    }
    i += 1;
  }

  if (!dataLine) {
    return { holding: null, next: i, ignored: 1 };
  }

  const qtyMatch = dataLine.match(/\d{2}\/\d{2}\/\d{4}\s+([\d,.]+)/);
  const monies = extractMoneyValues(dataLine);
  if (!qtyMatch || monies.length < 3) {
    return { holding: null, next: i, ignored: 1 };
  }
  const quantity = parseMoney(qtyMatch[1]);
  const currentPrice = monies[0];
  const marketValue = monies[1];
  const averageCost = monies[2];

  const unrealizedPnl = marketValue - averageCost;
  const unrealizedPnlPct = averageCost > 0 ? (unrealizedPnl / averageCost) * 100 : null;
  const expirationIso = expirationToIso(decoded.expiration);
  const displayInstrument = formatOptionInstrument(
    decoded.underlying,
    expirationIso,
    decoded.strike,
    decoded.optionType,
    quantity,
  );

  const holding: NormalizedHolding = {
    brokerageSymbol: decoded.brokerageSymbol,
    assetKey: decoded.underlying,
    description: "",
    instrumentType: "option",
    quantity,
    side: "long",
    averageCost,
    currentPrice,
    marketValue,
    unrealizedPnl,
    unrealizedPnlPct,
    holdingsPct,
    underlying: decoded.underlying,
    optionType: decoded.optionType,
    strike: decoded.strike,
    expiration: expirationIso,
    contracts: quantity,
    displayInstrument,
  };

  return { holding, next: i, ignored: 0 };
}

function parseCashBlock(
  lines: string[],
  start: number,
  symbol: "SWVXX" | "CASH",
): { holding: NormalizedHolding | null; next: number; ignored: number } {
  let i = start;
  const line = lines[i]?.trim() ?? "";
  const matchesSymbol = symbol === "SWVXX"
    ? line.startsWith("SWVXX")
    : /^Cash\b/i.test(line) && !/^Cash &/i.test(line);
  if (!matchesSymbol) {
    return { holding: null, next: i + 1, ignored: line ? 1 : 0 };
  }

  i += 1;
  let dataLine = "";
  let holdingsPct: number | null = null;

  while (i < lines.length) {
    const current = lines[i];
    if (sectionFromHeader(current) || isSectionTotal(current)) break;
    if (/^(SWVXX|Cash)\b/i.test(current.trim()) && !/^Cash &/i.test(current.trim())) break;
    if (DATA_LINE.test(current)) {
      dataLine = current;
      const pctMatch = current.trim().match(HOLDINGS_PCT);
      if (pctMatch) holdingsPct = Number(pctMatch[1]);
      i += 1;
      break;
    }
    i += 1;
  }

  if (!dataLine) {
    return { holding: null, next: i, ignored: 1 };
  }

  const dataMatch = dataLine.match(DATA_LINE);
  if (!dataMatch) {
    return { holding: null, next: i, ignored: 1 };
  }

  const quantity = parseMoney(dataMatch[1]);
  const currentPrice = parseMoney(dataMatch[2]);
  const marketValue = parseMoney(dataMatch[3]);
  const averageCost = parseMoney(dataMatch[4]);

  const holding: NormalizedHolding = symbol === "SWVXX"
    ? {
        brokerageSymbol: "SWVXX",
        assetKey: "SWVXX",
        description: "SCHWAB PRIME ADVANTAGE MONEY INVESTOR",
        instrumentType: "cash",
        quantity,
        side: "long",
        averageCost,
        currentPrice,
        marketValue,
        unrealizedPnl: 0,
        unrealizedPnlPct: 0,
        holdingsPct,
        underlying: "SWVXX",
        optionType: null,
        strike: null,
        expiration: null,
        contracts: null,
        displayInstrument: "Money market",
      }
    : {
        brokerageSymbol: "CASH",
        assetKey: "CASH",
        description: "Uninvested cash",
        instrumentType: "cash",
        quantity,
        side: "long",
        averageCost,
        currentPrice,
        marketValue,
        unrealizedPnl: 0,
        unrealizedPnlPct: 0,
        holdingsPct,
        underlying: null,
        optionType: null,
        strike: null,
        expiration: null,
        contracts: null,
        displayInstrument: "Cash",
      };

  return { holding, next: i, ignored: 0 };
}

export function parseSchwabAccountSummaryText(text: string): ParsedSchwabExport {
  const lines = text.split(/\r?\n/);
  const snapshotUpdatedAt = parseSnapshotUpdatedAt(text);
  const { accountNav, accountCashAndInvestments } = parseIraAccountRow(text);
  const holdings: NormalizedHolding[] = [];
  const warnings: string[] = [];
  const sectionTotals: Record<string, number> = {};
  let rowsParsed = 0;
  let rowsIgnored = 0;
  let section: SectionName | null = null;
  let inPositions = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^Positions\s*$/i.test(trimmed)) {
      inPositions = true;
      continue;
    }
    if (!inPositions) continue;

    const sectionHeader = sectionFromHeader(line);
    if (sectionHeader) {
      section = sectionHeader;
      continue;
    }

    if (isSectionTotal(line)) {
      const totalMatch = line.match(SECTION_TOTAL);
      if (totalMatch) {
        const monies = extractMoneyValues(line);
        if (monies.length > 0) sectionTotals[totalMatch[1]] = monies[0];
      }
      continue;
    }

    if (!section || isNoiseLine(trimmed)) continue;

    rowsParsed += 1;
    if (section === "options") {
      if (!decodeSchwabOptionSymbol(trimmed)) continue;
      const result = parseOptionBlock(lines, i);
      rowsIgnored += result.ignored;
      if (result.holding) holdings.push(result.holding);
      i = result.next - 1;
      continue;
    }

    if (section === "cash") {
      if (/^Cash\b/i.test(trimmed) && !/^Cash &/i.test(trimmed)) {
        const result = parseCashBlock(lines, i, "CASH");
        rowsIgnored += result.ignored;
        if (result.holding) holdings.push(result.holding);
        i = result.next - 1;
        continue;
      }
      if (!trimmed.startsWith("SWVXX")) continue;
      const result = parseCashBlock(lines, i, "SWVXX");
      rowsIgnored += result.ignored;
      if (result.holding) holdings.push(result.holding);
      i = result.next - 1;
      continue;
    }

    const result = parseEquityOrEtfBlock(lines, i, section);
    rowsIgnored += result.ignored;
    if (result.holding) holdings.push(result.holding);
    i = result.next - 1;
  }

  if (holdings.length === 0) {
    warnings.push("No holdings parsed from export text.");
  }

  return {
    snapshotUpdatedAt,
    accountLabel: "Roth Contributory IRA",
    accountNav,
    accountCashAndInvestments,
    holdings,
    rowsParsed,
    rowsIgnored,
    warnings,
    sectionTotals,
  };
}
