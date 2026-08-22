import type { HyperliquidApiResponse } from "@/data/hyperliquid";
import { getAppStateStore } from "@/db/app-state-store";
import { normalizeHyperliquidAddress } from "@/lib/hyperliquid-client";
import { refreshHyperliquidAccount } from "@/lib/hyperliquid-service";
import { recordHyperliquidJournalIfEnabled } from "@/lib/hyperliquid-journal";

function environmentAddress(): string | null {
  const value = process.env.HL_MASTER_ADDRESS ?? process.env.HYPERLIQUID_MASTER_ADDRESS ?? process.env.HYPERLIQUID_WALLET_ADDRESS;
  return value?.trim() || null;
}

async function load(options: { recordJournal?: boolean } = {}): Promise<HyperliquidApiResponse> {
  const store = await getAppStateStore();
  const stored = await store.readHyperliquidState();
  const saved = stored.masterAddress.trim();
  const configured = saved || environmentAddress();
  if (!configured) return { configured: false, masterAddress: null, configurationSource: null, status: null, snapshot: null };
  const result = await refreshHyperliquidAccount({
    address: configured,
    configurationSource: saved ? "SAVED" : "ENVIRONMENT",
    stored,
    store,
  });
  if (options.recordJournal && result.status === "LIVE" && result.snapshot) {
    try {
      await recordHyperliquidJournalIfEnabled(result.snapshot, true);
    } catch (error) {
      console.error("[conviction-engine] Decision Journal write failed:", error);
    }
  }
  return result;
}

export async function GET() {
  try {
    return Response.json(await load(), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to load Hyperliquid account." }, { status: 500 });
  }
}

/** Manual refresh: still public Info API reads only; journals Decision Journal entries on LIVE. */
export async function POST() {
  try {
    return Response.json(await load({ recordJournal: true }), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to load Hyperliquid account." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const payload = await request.json() as { masterAddress?: unknown };
    const masterAddress = normalizeHyperliquidAddress(payload.masterAddress as string);
    const store = await getAppStateStore();
    await store.setHyperliquidMasterAddress(masterAddress);
    return Response.json({ configured: true, masterAddress, configurationSource: "SAVED" as const });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to save Hyperliquid wallet address." }, { status: 400 });
  }
}
