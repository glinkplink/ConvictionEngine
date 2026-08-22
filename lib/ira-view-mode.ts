import type { PortfolioState } from "@/db/portfolio-store";

export type HydrationStatus = "loading" | "ready" | "error";
export type IraViewMode = "loading" | "empty" | "error" | "holdings";

export function iraViewMode(
  status: HydrationStatus,
  portfolio: PortfolioState | null,
  error: string | null,
): IraViewMode {
  if (status === "loading") return "loading";
  if (status === "error" || error !== null) {
    if (portfolio && portfolio.positions.length > 0) return "holdings";
    return "error";
  }
  if (!portfolio || portfolio.positions.length === 0) return "empty";
  return "holdings";
}
