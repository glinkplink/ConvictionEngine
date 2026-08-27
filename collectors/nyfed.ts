export type NyFedRepoOperation = {
  operationDate: string;
  operationType: string;
  operationMethod: string;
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
      totalAmtAccepted?: number;
      totalAmtSubmitted?: number;
      note?: string;
    }>;
  };
};

function operationAmountBillions(operation: {
  totalAmt?: number;
  totalAmtAccepted?: number;
  totalAmtSubmitted?: number;
}) {
  const raw = operation.totalAmtAccepted ?? operation.totalAmt;
  return Number.isFinite(raw) ? raw! / 1_000_000_000 : Number.NaN;
}

const REPO_RESULTS_URL = "https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json";

export function isNyFedSrfOperation(operation: Pick<NyFedRepoOperation, "operationType" | "operationMethod">): boolean {
  if (/reverse repo/i.test(operation.operationType)) return false;
  if (/standing repo facility/i.test(operation.operationType)) return true;
  return /^repo$/i.test(operation.operationType.trim())
    && /full allotment/i.test(operation.operationMethod ?? "");
}

export async function fetchRecentRepoOperations(): Promise<NyFedRepoOperation[]> {
  const response = await fetch(REPO_RESULTS_URL);
  if (!response.ok) throw new Error("NY Fed repo operations unavailable");
  const checkedAt = new Date().toISOString();
  const json = await response.json() as NyFedRepoResponse;
  const operations = json.repo?.operations ?? [];
  return operations.flatMap((operation) => {
    const operationDate = operation.operationDate;
    const totalAmountBillions = operationAmountBillions(operation);
    if (!operationDate || !Number.isFinite(totalAmountBillions)) return [];
    if (new Date(`${operationDate}T23:59:59Z`).getTime() > new Date(checkedAt).getTime()) return [];
    return [{
      operationDate,
      operationType: operation.operationType ?? "Unknown",
      operationMethod: operation.operationMethod ?? "",
      totalAmountBillions,
      sourceUrl: REPO_RESULTS_URL,
    }];
  });
}

export function recentSrfStress(operations: NyFedRepoOperation[], thresholdBillions = 5) {
  const srf = operations.filter(isNyFedSrfOperation);
  const qualifying = srf.filter((operation) => operation.totalAmountBillions >= thresholdBillions);
  return {
    qualifying,
    latest: qualifying.at(-1) ?? null,
    observed: qualifying.length > 0,
  };
}
