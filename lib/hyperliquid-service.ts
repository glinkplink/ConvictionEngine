import type { HyperliquidApiResponse, HyperliquidStoredState } from "@/data/hyperliquid";
import { HyperliquidClient, normalizeHyperliquidAddress } from "@/lib/hyperliquid-client";

export type HyperliquidSnapshotStore = {
  saveHyperliquidLastGoodSnapshot(snapshot: NonNullable<HyperliquidApiResponse["snapshot"]>): Promise<void> | void;
};

export async function refreshHyperliquidAccount({
  address,
  configurationSource,
  stored,
  store,
  client = new HyperliquidClient(),
}: {
  address: string;
  configurationSource: "SAVED" | "ENVIRONMENT";
  stored: HyperliquidStoredState;
  store: HyperliquidSnapshotStore;
  client?: HyperliquidClient;
}): Promise<HyperliquidApiResponse> {
  const masterAddress = normalizeHyperliquidAddress(address);
  try {
    const snapshot = await client.getAccountSnapshot(masterAddress);
    await store.saveHyperliquidLastGoodSnapshot(snapshot);
    return { configured: true, masterAddress, configurationSource, status: "LIVE", snapshot };
  } catch (error) {
    const cached = stored.lastGoodSnapshot;
    if (cached && normalizeHyperliquidAddress(cached.masterAddress) === masterAddress) {
      return {
        configured: true, masterAddress, configurationSource, status: "STALE", snapshot: cached,
        error: error instanceof Error ? error.message : "Hyperliquid API unavailable; showing the last successful refresh.",
      };
    }
    return {
      configured: true, masterAddress, configurationSource, status: "ERROR", snapshot: null,
      error: error instanceof Error ? error.message : "Hyperliquid API unavailable.",
    };
  }
}
