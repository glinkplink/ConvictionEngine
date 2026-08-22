export type SpotQuote = { value: number; observedAt: string; checkedAt: string; sourceUrl: string };

export async function fetchCoinbaseBtc(): Promise<SpotQuote> {
  const sourceUrl = "https://api.coinbase.com/v2/prices/BTC-USD/spot";
  const response = await fetch(sourceUrl);
  if (!response.ok) throw new Error("BTC quote unavailable");
  const json = await response.json() as { data: { amount: string } };
  const value = Number(json.data.amount);
  if (!Number.isFinite(value)) throw new Error("BTC quote incomplete");
  const now = new Date().toISOString();
  return { value, observedAt: now, checkedAt: now, sourceUrl };
}
