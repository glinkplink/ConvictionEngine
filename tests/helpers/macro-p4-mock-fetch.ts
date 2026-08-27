function yahooChartResponse(endDate = "2026-08-26", days = 260) {
  const end = Date.parse(`${endDate}T20:00:00.000Z`);
  const timestamps: number[] = [];
  const closes: number[] = [];
  const highs: number[] = [];
  const lows: number[] = [];
  const volumes: number[] = [];
  const adjcloses: number[] = [];
  for (let index = days - 1; index >= 0; index -= 1) {
    const price = 100 + (days - index) * 0.1;
    timestamps.push(Math.floor((end - index * 86_400_000) / 1000));
    closes.push(price);
    highs.push(price + 1);
    lows.push(price - 1);
    volumes.push(1_000_000);
    adjcloses.push(price);
  }
  return {
    chart: {
      result: [{
        timestamp: timestamps,
        indicators: {
          quote: [{ high: highs, low: lows, close: closes, volume: volumes }],
          adjclose: [{ adjclose: adjcloses }],
        },
      }],
    },
  };
}

function fredCsv(series: string) {
  const rows = [
    "2026-08-24,3.64",
    "2026-08-25,3.65",
    "2026-08-26,3.90",
  ];
  if (series === "DEXJPUS") {
    return "date,DEXJPUS\n2026-08-14,148.50\n2026-08-21,149.20\n";
  }
  if (series === "VIXCLS") {
    return "date,VIXCLS\n2026-08-24,15.10\n2026-08-25,15.40\n2026-08-26,16.20\n";
  }
  if (series === "BAMLC0A4CBBB" || series === "BAMLH0A0HYM2" || series === "BAA10Y") {
    return `date,${series}\n2026-08-24,3.50\n2026-08-25,3.55\n2026-08-26,3.60\n`;
  }
  return `date,${series}\n${rows.join("\n")}\n`;
}

function defiLlamaSupply() {
  const base = Date.parse("2026-07-01T00:00:00.000Z") / 1000;
  return Array.from({ length: 40 }, (_, index) => ({
    date: base + index * 86_400,
    totalCirculatingUSD: { peggedUSD: 120_000_000_000 + index * 1_000_000 },
  }));
}

function krakenOhlc(pair: string) {
  const start = Math.floor(Date.parse("2026-08-27T08:00:00.000Z") / 1000);
  const rows = Array.from({ length: 8 }, (_, index) => [
    start + index * 3600,
    "0.9999",
    "1.0001",
    "0.9998",
    "1.0000",
    "0.99995",
    "1000",
    12,
  ]);
  return { result: { [pair]: rows } };
}

function bitstampTrades() {
  const start = Date.parse("2026-08-27T08:00:00.000Z");
  return Array.from({ length: 12 }, (_, index) => ({
    amount: "1000",
    date: String(Math.floor((start + index * 300_000) / 1000)),
    price: "0.99995",
  }));
}

const NY_FED_REPO = {
  repo: {
    operations: [
      {
        operationDate: "2026-08-26",
        operationType: "Repo",
        operationMethod: "Full Allotment",
        totalAmtAccepted: 3_000_000_000,
        lastUpdated: "2026-08-26 08:30:31",
      },
      {
        operationDate: "2026-08-26",
        operationType: "Repo",
        operationMethod: "Full Allotment",
        totalAmtAccepted: 3_000_000_000,
        lastUpdated: "2026-08-26 14:30:31",
      },
      {
        operationDate: "2026-08-25",
        operationType: "Reverse Repo",
        operationMethod: "Fixed Rate",
        totalAmtAccepted: 40_000_000_000,
        lastUpdated: "2026-08-25 08:30:31",
      },
    ],
  },
};

export function installMacroP4MockFetch() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("query1.finance.yahoo.com")) {
      return new Response(JSON.stringify(yahooChartResponse()), { status: 200 });
    }
    if (url.includes("fred.stlouisfed.org/graph/fredgraph.csv")) {
      const series = decodeURIComponent(url.split("id=")[1] ?? "SERIES");
      return new Response(fredCsv(series), { status: 200 });
    }
    if (url.includes("markets.newyorkfed.org")) {
      return new Response(JSON.stringify(NY_FED_REPO), { status: 200 });
    }
    if (url.includes("api.coinbase.com")) {
      return new Response(JSON.stringify({ data: { amount: "65000" } }), { status: 200 });
    }
    if (url.includes("stablecoins.llama.fi")) {
      return new Response(JSON.stringify(defiLlamaSupply()), { status: 200 });
    }
    if (url.includes("api.kraken.com")) {
      const pair = url.includes("USDCUSD") ? "USDCUSD" : "USDTUSD";
      return new Response(JSON.stringify(krakenOhlc(pair)), { status: 200 });
    }
    if (url.includes("bitstamp.net")) {
      return new Response(JSON.stringify(bitstampTrades()), { status: 200 });
    }
    if (url.includes("tether.to/page-data")) {
      return new Response(JSON.stringify({
        result: {
          data: {
            reports: {
              nodes: [{
                reportDate: "June 30, 2026",
                updatedAt: "August 1, 2026",
                reportFile: { file: { url: "https://tether.to/report.pdf" } },
              }],
            },
          },
        },
      }), { status: 200 });
    }
    if (url.includes("circle.com/en/transparency")) {
      return new Response(
        '<html><a href="https://example.com/USDCAttestationReports/2026/August%2020">report</a></html>',
        { status: 200 },
      );
    }
    return originalFetch(input);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = originalFetch;
  };
}
