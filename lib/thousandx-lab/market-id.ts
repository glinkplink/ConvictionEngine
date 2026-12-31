/**
 * Market id shared by the Lab page and the server.
 * Namespace and symbol are normalized separately. A ticker that already names the DEX is not prefixed again.
 * Conflicting namespaces are rejected.
 */

export type LabMarketIdentity = {
  dex: string;
  coin: string;
  marketId: string;
  displaySymbol: string;
};

export function resolveLabMarket(dexInput: string, tickerInput: string): LabMarketIdentity | { error: string } {
  const dex = dexInput.trim();
  const ticker = tickerInput.trim();
  if (!ticker) return { error: "ticker is required" };
  const colon = ticker.indexOf(":");
  let tickerNamespace = "";
  let symbol = ticker;
  if (colon >= 0) {
    tickerNamespace = ticker.slice(0, colon).trim();
    symbol = ticker.slice(colon + 1).trim();
    if (!tickerNamespace || !symbol || symbol.includes(":")) return { error: "ticker namespace and symbol must both be present" };
  }
  if (/\s/.test(symbol)) return { error: "symbol is not a market symbol" };
  const coin = symbol.toUpperCase();
  if (!coin) return { error: "symbol is not a market symbol" };
  if (tickerNamespace && dex && tickerNamespace.toLowerCase() !== dex.toLowerCase()) return { error: "ticker namespace conflicts with the DEX" };
  if (tickerNamespace && !dex) return { error: "ticker namespace conflicts with the DEX" };
  const marketId = dex ? `${dex}:${coin}` : coin;
  return { dex, coin, marketId, displaySymbol: coin };
}

/** Canonical id for a DEX and coin. A conflicting namespace does not produce an id. */
export function labMarketId(dex: string, coin: string): string {
  const resolved = resolveLabMarket(dex, coin);
  return "error" in resolved ? "" : resolved.marketId;
}
