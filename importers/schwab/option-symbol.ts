export type DecodedOption = {
  underlying: string;
  expiration: string;
  strike: number;
  optionType: "call" | "put";
  brokerageSymbol: string;
};

const OPTION_LINE = /^([A-Z]+)\s+(\d{2}\/\d{2}\/\d{4})\s+([\d.]+)\s+([CP])([A-Z]+)$/;

export function decodeSchwabOptionSymbol(line: string): DecodedOption | null {
  const trimmed = line.trim();
  const match = trimmed.match(OPTION_LINE);
  if (!match) return null;
  const [, underlying, expiration, strikeStr, cp, suffix] = match;
  if (suffix !== underlying) return null;
  const strike = Number(strikeStr);
  if (!Number.isFinite(strike)) return null;
  return {
    underlying,
    expiration,
    strike,
    optionType: cp === "C" ? "call" : "put",
    brokerageSymbol: trimmed,
  };
}

export function formatOptionInstrument(
  underlying: string,
  expiration: string,
  strike: number,
  optionType: "call" | "put",
  contracts: number,
): string {
  const date = new Date(expiration);
  const month = date.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const year = date.getUTCFullYear();
  const typeLabel = optionType === "call" ? "Call" : "Put";
  const contractLabel = contracts === 1 ? "1 contract" : `${contracts} contracts`;
  return `${underlying} ${month} ${year} $${strike} ${typeLabel} · ${contractLabel}`;
}

export function expirationToIso(mmddyyyy: string): string {
  const [mm, dd, yyyy] = mmddyyyy.split("/").map(Number);
  return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}
