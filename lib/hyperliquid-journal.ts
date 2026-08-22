import type { HyperliquidAccountSnapshot } from "@/data/hyperliquid";
import { recordLiveSnapshotDecisions, type JournalWriteResult } from "@/lib/trade-review-service";

export async function recordHyperliquidJournalIfEnabled(
  snapshot: HyperliquidAccountSnapshot,
  enabled: boolean,
): Promise<JournalWriteResult | null> {
  if (!enabled) return null;
  return recordLiveSnapshotDecisions(snapshot);
}
