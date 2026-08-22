"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Snapshot } from "@/data/canonical";
import { defaultAppState, hasMeaningfulLegacyState, type AppState } from "@/data/app-state";
import type { PortfolioState } from "@/db/portfolio-store";
import type { HyperliquidApiResponse } from "@/data/hyperliquid";
import type { RefreshReport } from "@/engine/evidence";
import type { ManualEvidenceEntry } from "@/manual-evidence/model";
import {
  fetchAppState,
  hasLocalLegacyMigrationMarker,
  markLegacyBrowserMigrated,
  migrateLegacyAppState,
  patchAppState,
  readLegacyBrowserState,
  writeLegacyBrowserBackup,
} from "@/lib/app-state-client";
import type { HydrationStatus } from "@/lib/ira-view-mode";
import { createLatestWinsGate } from "@/lib/latest-wins";
import { fetchPortfolioState } from "@/lib/portfolio-client";

type HistoryItem = { id: number; snapshot_at: string; trigger: string; snapshot: Snapshot };

export function useAppHydration(initialSnapshot: Snapshot) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [referenceTime, setReferenceTime] = useState(() => Date.now());
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  const [swvxx, setSwvxxState] = useState("");
  const [manualEntries, setManualEntriesState] = useState<ManualEvidenceEntry[]>([]);
  const [stateError, setStateError] = useState<string | null>(null);

  const [portfolio, setPortfolio] = useState<PortfolioState | null>(null);
  const [portfolioStatus, setPortfolioStatus] = useState<HydrationStatus>("loading");
  const [portfolioError, setPortfolioError] = useState<string | null>(null);

  const [hyperliquid, setHyperliquid] = useState<HyperliquidApiResponse | null>(null);
  const [hyperliquidStatus, setHyperliquidStatus] = useState<HydrationStatus>("loading");
  const [hyperliquidError, setHyperliquidError] = useState<string | null>(null);
  const [hyperliquidRefreshing, setHyperliquidRefreshing] = useState(false);

  const hlGate = useRef(createLatestWinsGate());
  const mounted = useRef(false);
  const activeHydrationGeneration = useRef(0);

  const isMountedFor = useCallback((generation?: number) => (
    mounted.current && (generation === undefined || generation === activeHydrationGeneration.current)
  ), []);

  const applyAppState = useCallback((state: AppState) => {
    setSwvxxState(state.swvxx_pct);
    setManualEntriesState(state.manual_evidence);
  }, []);

  const persistAppState = useCallback(async (patch: Partial<AppState>) => {
    const result = await patchAppState(patch);
    applyAppState(result.state);
    writeLegacyBrowserBackup(result.state);
    setStateError(null);
    return result.state;
  }, [applyAppState]);

  const setSwvxx = useCallback((value: string) => {
    setSwvxxState(value);
    void persistAppState({ swvxx_pct: value }).catch((error) => {
      setStateError(error instanceof Error ? error.message : "Failed to save SWVXX allocation");
    });
  }, [persistAppState]);

  const setManualEntries = useCallback((value: ManualEvidenceEntry[]) => {
    setManualEntriesState(value);
    void persistAppState({ manual_evidence: value }).catch((error) => {
      setStateError(error instanceof Error ? error.message : "Failed to save manual evidence");
    });
  }, [persistAppState]);

  const replacePortfolio = useCallback((state: PortfolioState) => {
    setPortfolio(state);
    setPortfolioStatus("ready");
    setPortfolioError(null);
  }, []);

  const loadPortfolio = useCallback(async (options?: { initial?: boolean; generation?: number }) => {
    if (options?.initial) setPortfolioStatus("loading");
    try {
      const state = await fetchPortfolioState();
      if (!isMountedFor(options?.generation)) return;
      setPortfolio(state);
      setPortfolioStatus("ready");
      setPortfolioError(null);
    } catch (error) {
      if (!isMountedFor(options?.generation)) return;
      setPortfolioStatus("error");
      setPortfolioError(error instanceof Error ? error.message : "Failed to load portfolio.");
    }
  }, [isMountedFor]);

  const retryPortfolio = useCallback(async () => {
    await loadPortfolio();
  }, [loadPortfolio]);

  const fetchHyperliquid = useCallback(async (force: boolean, options?: { manageRefreshing?: boolean; generation?: number }) => {
    const requestId = hlGate.current.begin();
    const manageRefreshing = options?.manageRefreshing ?? true;
    if (manageRefreshing) setHyperliquidRefreshing(true);
    try {
      const response = await fetch("/api/hyperliquid", {
        method: force ? "POST" : "GET",
        cache: "no-store",
      });
      const result = await response.json() as HyperliquidApiResponse & { error?: string };
      if (!hlGate.current.isLatest(requestId) || !isMountedFor(options?.generation)) return;
      if (!response.ok) throw new Error(result.error ?? "Failed to load Hyperliquid account.");
      setHyperliquid(result);
      setHyperliquidStatus(result.status === "LIVE" || result.status === null ? "ready" : "error");
      setHyperliquidError(result.error ?? null);
    } catch (error) {
      if (!hlGate.current.isLatest(requestId) || !isMountedFor(options?.generation)) return;
      const message = error instanceof Error ? error.message : "Failed to load Hyperliquid account.";
      setHyperliquid((prev) => {
        if (prev?.snapshot) {
          return { ...prev, status: "STALE", error: message };
        }
        return {
          configured: prev?.configured ?? true,
          masterAddress: prev?.masterAddress ?? null,
          configurationSource: prev?.configurationSource ?? null,
          status: "ERROR",
          snapshot: null,
          error: message,
        };
      });
      setHyperliquidStatus("error");
      setHyperliquidError(message);
    } finally {
      if (hlGate.current.isLatest(requestId) && isMountedFor(options?.generation) && manageRefreshing) {
        setHyperliquidRefreshing(false);
      }
    }
  }, [isMountedFor]);

  const refreshHyperliquid = useCallback(async (force = false) => {
    await fetchHyperliquid(force);
  }, [fetchHyperliquid]);

  const connectHyperliquid = useCallback(async (address: string) => {
    const patchId = hlGate.current.begin();
    setHyperliquidRefreshing(true);
    try {
      const response = await fetch("/api/hyperliquid", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ masterAddress: address }),
      });
      const result = await response.json() as { error?: string };
      if (!hlGate.current.isLatest(patchId) || !isMountedFor()) return;
      if (!response.ok) throw new Error(result.error ?? "Failed to save Hyperliquid wallet address.");
      if (hlGate.current.isLatest(patchId)) {
        // The forced refresh receives its own generation and owns the refreshing
        // lifecycle, so a completed PATCH cannot clear a newer request's state.
        await fetchHyperliquid(true);
      }
    } catch (error) {
      if (!hlGate.current.isLatest(patchId) || !isMountedFor()) return;
      const message = error instanceof Error ? error.message : "Failed to save Hyperliquid wallet address.";
      setHyperliquid((prev) => {
        if (prev?.snapshot) {
          return { ...prev, status: "STALE", error: message };
        }
        return {
          configured: false,
          masterAddress: null,
          configurationSource: null,
          status: "ERROR",
          snapshot: null,
          error: message,
        };
      });
      setHyperliquidStatus("error");
      setHyperliquidError(message);
    } finally {
      if (hlGate.current.isLatest(patchId) && isMountedFor()) {
        setHyperliquidRefreshing(false);
      }
    }
  }, [fetchHyperliquid, isMountedFor]);

  const refreshSnapshots = useCallback(async (): Promise<RefreshReport | null> => {
    const response = await fetch("/api/snapshots", { method: "POST" });
    const data = await response.json() as { latest?: Snapshot; history?: HistoryItem[]; report?: RefreshReport; error?: string };
    if (!response.ok || !data.latest) throw new Error(data.error ?? "Refresh failed");
    if (!isMountedFor()) return null;
    setSnapshot(data.latest);
    if (data.history) setHistory(data.history);
    setReferenceTime(Date.now());
    setSnapshotError(null);
    return data.report ?? null;
  }, [isMountedFor]);

  useEffect(() => {
    mounted.current = true;
    const generation = activeHydrationGeneration.current + 1;
    activeHydrationGeneration.current = generation;

    const loadAppState = async () => {
      try {
        const legacy = readLegacyBrowserState();
        let appStateResponse = await fetchAppState();
        if (!appStateResponse.migration?.legacy_browser_migrated_at && !hasLocalLegacyMigrationMarker() && hasMeaningfulLegacyState(legacy)) {
          const migrated = await migrateLegacyAppState(legacy);
          appStateResponse = migrated;
          if (migrated.imported && migrated.migration?.legacy_browser_migrated_at) {
            markLegacyBrowserMigrated(migrated.migration.legacy_browser_migrated_at);
          }
        }
        if (!isMountedFor(generation)) return;
        applyAppState(appStateResponse.state);
        writeLegacyBrowserBackup(appStateResponse.state);
        setStateError(null);
      } catch (error) {
        if (!isMountedFor(generation)) return;
        applyAppState(defaultAppState());
        setStateError(error instanceof Error ? error.message : "Application state unavailable");
      }
    };

    const loadSnapshots = async () => {
      try {
        const response = await fetch("/api/snapshots", { cache: "no-store" });
        if (!response.ok) throw new Error("Stored history is unavailable.");
        const data = await response.json() as { latest?: Snapshot; history?: HistoryItem[] };
        if (!isMountedFor(generation)) return;
        if (data.latest) setSnapshot(data.latest);
        if (data.history) setHistory(data.history);
        setReferenceTime(Date.now());
        setSnapshotError(null);
      } catch (error) {
        if (!isMountedFor(generation)) return;
        setSnapshotError(error instanceof Error ? error.message : "Stored history is unavailable; the bundled verified snapshot is retained.");
      }
    };

    void Promise.allSettled([
      loadAppState(),
      loadSnapshots(),
      loadPortfolio({ initial: true, generation }),
      fetchHyperliquid(false, { generation }),
    ]);

    return () => {
      if (activeHydrationGeneration.current === generation) mounted.current = false;
    };
  }, [applyAppState, fetchHyperliquid, isMountedFor, loadPortfolio]);

  return {
    snapshot,
    history,
    referenceTime,
    snapshotError,
    refreshSnapshots,
    swvxx,
    setSwvxx,
    manualEntries,
    setManualEntries,
    stateError,
    portfolio,
    portfolioStatus,
    portfolioError,
    retryPortfolio,
    replacePortfolio,
    hyperliquid,
    hyperliquidStatus,
    hyperliquidError,
    hyperliquidRefreshing,
    refreshHyperliquid,
    connectHyperliquid,
  };
}
