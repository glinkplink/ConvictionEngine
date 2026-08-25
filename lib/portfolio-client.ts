import type {
  PortfolioState,
  AssetMetadataRecord,
  PositionMetadataRecord,
  PortfolioPositionRecord,
  ImportResult,
} from "@/db/portfolio-store";
import type { PortfolioPosition } from "@/engine/conviction";

export function toPortfolioPosition(
  position: PortfolioPositionRecord,
  asset: AssetMetadataRecord | undefined,
  meta: PositionMetadataRecord | undefined,
): PortfolioPosition {
  return {
    id: position.id,
    account: "IRA",
    symbol: position.assetKey,
    instrument: position.displayInstrument,
    theme: asset?.theme ?? "",
    themeState: asset?.themeState ?? "HEALTHY",
    assetState: asset?.assetState ?? "HEALTHY",
    positionState: meta?.positionState ?? "HEALTHY",
    evidenceFreshness: meta?.evidenceFreshness ?? "UNKNOWN",
    highestConviction: meta?.highestConviction ?? false,
    nextProof: meta?.nextProof ?? "",
    invalidation: meta?.invalidation ?? "",
  };
}

export async function fetchPortfolioState(): Promise<PortfolioState> {
  const response = await fetch("/api/portfolio", { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load portfolio state.");
  return response.json() as Promise<PortfolioState>;
}

export async function importPortfolio(): Promise<ImportResult> {
  const response = await fetch("/api/portfolio/import", { method: "POST" });
  const payload = await response.json() as ImportResult;
  if (!response.ok && !payload.state) {
    throw new Error(payload.error ?? "Portfolio import failed.");
  }
  return payload;
}

export async function importPortfolioFile(file: File): Promise<ImportResult> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch("/api/portfolio/import", { method: "POST", body: form });
  const payload = await response.json() as ImportResult;
  if (!response.ok && !payload.state) {
    throw new Error(payload.error ?? "Portfolio import failed.");
  }
  return payload;
}

export async function patchAssetMetadata(
  assetKey: string,
  patch: Partial<Pick<AssetMetadataRecord, "thesis" | "theme" | "themeState" | "assetState" | "catalystDates">>,
): Promise<AssetMetadataRecord> {
  const response = await fetch(`/api/portfolio/assets/${encodeURIComponent(assetKey)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error("Failed to save asset metadata.");
  return response.json() as Promise<AssetMetadataRecord>;
}

export async function fetchPositionDetail(positionId: string) {
  const response = await fetch(`/api/portfolio/positions/${encodeURIComponent(positionId)}/detail`, { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load position detail.");
  return response.json();
}

export async function patchPositionMetadata(
  positionId: string,
  patch: Partial<Pick<PositionMetadataRecord, "positionState" | "evidenceFreshness" | "highestConviction" | "nextProof" | "invalidation">>,
): Promise<PositionMetadataRecord> {
  const response = await fetch(`/api/portfolio/positions/${encodeURIComponent(positionId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error("Failed to save position metadata.");
  return response.json() as Promise<PositionMetadataRecord>;
}
