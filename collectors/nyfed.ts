export type NyFedRepoOperation = {
  operationDate: string;
  operationType: string;
  totalAmountBillions: number;
  sourceUrl: string;
};

type NyFedRepoResponse = {
  repo?: {
    operations?: Array<{
      operationDate?: string;
      operationType?: string;
      operationMethod?: string;
      totalAmt?: number;
      note?: string;
    }>;
  };
};

const REPO_RESULTS_URL = "https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json";

export async function fetchRecentRepoOperations(): Promise<NyFedRepoOperation[]> {
  const response = await fetch(REPO_RESULTS_URL);
  if (!response.ok) throw new Error("NY Fed repo operations unavailable");
  const checkedAt = new Date().toISOString();
  const json = await response.json() as NyFedRepoResponse;
  const operations = json.repo?.operations ?? [];
  return operations.flatMap((operation) => {
    const operationDate = operation.operationDate;
    const totalAmt = operation.totalAmt;
    if (!operationDate || !Number.isFinite(totalAmt)) return [];
    if (new Date(`${operationDate}T23:59:59Z`).getTime() > new Date(checkedAt).getTime()) return [];
    return [{
      operationDate,
      operationType: operation.operationType ?? "Unknown",
      totalAmountBillions: totalAmt / 1_000_000_000,
      sourceUrl: REPO_RESULTS_URL,
    }];
  });
}

export function recentSrfStress(operations: NyFedRepoOperation[], thresholdBillions = 5) {
  const srf = operations.filter((operation) => /standing repo facility/i.test(operation.operationType));
  const qualifying = srf.filter((operation) => operation.totalAmountBillions >= thresholdBillions);
  return {
    qualifying,
    latest: qualifying.at(-1) ?? null,
    observed: qualifying.length > 0,
  };
}
