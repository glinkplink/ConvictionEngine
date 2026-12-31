"use client";

/* eslint-disable react-hooks/set-state-in-effect -- saved Lab state is loaded once, then replaced from the response */

import { useEffect, useRef, useState } from "react";
import { BookStatus } from "@/components/thousandx-lab/BookStatus";
import { CampaignPanel, type CampaignAction } from "@/components/thousandx-lab/CampaignPanel";
import { Journal } from "@/components/thousandx-lab/Journal";
import { ManualTicket } from "@/components/thousandx-lab/ManualTicket";
import { PlanEditor } from "@/components/thousandx-lab/PlanEditor";
import { ResearchNotes } from "@/components/thousandx-lab/ResearchNotes";
import { RiskCheck } from "@/components/thousandx-lab/RiskCheck";
import { TradeIdea } from "@/components/thousandx-lab/TradeIdea";
import { applyLevelRead, campaignStateLabel, emptyLabForm, missingStructuralInputs, sameBound, structuralProposal, visibleTicket, type LabCheckResult, type LabForm, type LabLoad, type LevelNotice, type SavedTicket } from "@/data/thousandx-lab";
import type { LabAssessment } from "@/engine/thousandx-lab/assessment";
import type { PlanningResult } from "@/engine/thousandx-lab/planning";
import { createAnalysisBusy, runLabAnalyze } from "@/lib/thousandx-lab/analyze-session";
import { labClient } from "@/lib/thousandx-lab/client";
import { labMarketId, resolveLabMarket, type LabMarketIdentity } from "@/lib/thousandx-lab/market-id";
import { beginScope, failedScope, readyScope, visibleBundle, type ScopeBundle } from "@/lib/thousandx-lab/scope-bundle";

const READING = "Still reading the market.";
const RESERVED = new Set(["ARMED", "MANAGING", "HALTED", "CLOSED", "CANCELLED"]);
const EMPTY_JOURNAL = { events: [] as Array<{ id: string; kind: string; createdAt: string }>, violations: [] as Array<{ id: string; rule: string; detail: string }> };
const EMPTY_RESEARCH = { assessments: [] as Array<{ id: string; coin: string; analysisState: string; createdAt: string }>, observations: [] as Array<{ id: string; coin: string; collectionStatus: string; collectedAt: string }> };

export function ThousandXLab() {
  const [loaded, setLoaded] = useState<LabLoad | null>(null);
  const [scopeId, setScopeId] = useState("");
  const [mode, setMode] = useState<"paper" | "live-read">("paper");
  const [network, setNetwork] = useState<"testnet" | "mainnet">("mainnet");
  const [accountAddress, setAccountAddress] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [snapshotId, setSnapshotId] = useState("");
  const [coin, setCoin] = useState("");
  const [dex, setDex] = useState("");
  const [coinDraft, setCoinDraft] = useState("");
  const [dexDraft, setDexDraft] = useState("");
  const [form, setForm] = useState<LabForm>(emptyLabForm());
  const [check, setCheck] = useState<LabCheckResult | null>(null);
  const [ticketRead, setTicketRead] = useState(false);
  const [savedTicket, setSavedTicket] = useState<SavedTicket | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [notice, setNotice] = useState<LevelNotice | null>(null);
  const [assessment, setAssessment] = useState<LabAssessment | null>(null);
  const [planning, setPlanning] = useState<PlanningResult | null>(null);
  const [jevStatus, setJevStatus] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [journalTick, setJournalTick] = useState(0);
  const [journalBundle, setJournalBundle] = useState<ScopeBundle<typeof EMPTY_JOURNAL>>(beginScope("", EMPTY_JOURNAL));
  const [researchBundle, setResearchBundle] = useState<ScopeBundle<typeof EMPTY_RESEARCH>>(beginScope("", EMPTY_RESEARCH));
  const analysis = useRef(createAnalysisBusy());

  async function refresh() {
    try {
      const data = await labClient.load() as LabLoad & { error?: string };
      if (data.error && data.unavailable !== true && !data.scopes) {
        setMessage(data.error);
        return;
      }
      setLoaded(data);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The book did not load.");
    }
  }

  useEffect(() => { void refresh(); }, []);

  useEffect(() => {
    if (!campaignId || !scopeId) return;
    let cancel = false;
    void labClient.ticket(campaignId).then((row) => {
      if (cancel) return;
      const body = row as SavedTicket & { error?: string };
      if (body.error || body.campaignId !== campaignId || body.scopeId !== scopeId || !body.ticketText) return;
      setSavedTicket({ campaignId: body.campaignId, scopeId: body.scopeId, snapshotId: body.snapshotId, marketId: body.marketId, ticketText: body.ticketText });
      if (body.snapshotId) setSnapshotId(body.snapshotId);
    }).catch(() => undefined);
    return () => { cancel = true; };
  }, [campaignId, scopeId]);

  useEffect(() => {
    if (!scopeId) {
      setJournalBundle(beginScope("", EMPTY_JOURNAL));
      setResearchBundle(beginScope("", EMPTY_RESEARCH));
      return;
    }
    let cancel = false;
    const requested = scopeId;
    setJournalBundle((current) => current.scopeId === requested ? { ...current, status: "loading", error: null } : beginScope(requested, EMPTY_JOURNAL));
    setResearchBundle((current) => current.scopeId === requested ? { ...current, status: "loading", error: null } : beginScope(requested, EMPTY_RESEARCH));
    void Promise.all([labClient.journal(requested), labClient.violations(requested), labClient.research(requested)]).then(([journalBody, violationBody, researchBody]) => {
      if (cancel) return;
      const journal = journalBody as { error?: string; events?: Array<{ id: string; kind: string; createdAt: string }> };
      const found = violationBody as { error?: string; violations?: Array<{ id: string; rule: string; detail: string }> };
      const research = researchBody as { error?: string; assessments?: Array<{ id: string; coin: string; analysisState: string; createdAt: string }>; observations?: Array<{ id: string; coin: string; collectionStatus: string; collectedAt: string }> };
      if (journal.error || found.error || research.error) {
        const message = journal.error ?? found.error ?? research.error ?? "The journal did not load.";
        setJournalBundle((current) => failedScope(current, requested, message, EMPTY_JOURNAL));
        setResearchBundle((current) => failedScope(current, requested, message, EMPTY_RESEARCH));
        return;
      }
      setJournalBundle(readyScope(requested, { events: journal.events ?? [], violations: found.violations ?? [] }));
      setResearchBundle(readyScope(requested, { assessments: research.assessments ?? [], observations: research.observations ?? [] }));
    }).catch((error: unknown) => {
      if (cancel) return;
      const message = error instanceof Error ? error.message : "The journal did not load.";
      setJournalBundle((current) => failedScope(current, requested, message, EMPTY_JOURNAL));
      setResearchBundle((current) => failedScope(current, requested, message, EMPTY_RESEARCH));
    });
    return () => { cancel = true; };
  }, [scopeId, journalTick]);

  const scope = loaded?.scopes?.find((item) => item.id === scopeId) ?? null;
  const campaigns = (loaded?.campaigns ?? []).filter((item) => item.scopeId === scopeId);
  const campaign = campaigns.find((item) => item.id === campaignId) ?? null;
  const book = loaded?.books?.find((item) => item.scopeId === scopeId) ?? null;
  const marketId = labMarketId(dex, coin);
  const shownTicket = visibleTicket(savedTicket, { campaignId, scopeId, snapshotId, marketId });
  function replaceCheck(value: LabCheckResult | null) {
    setTicketRead(false);
    setCheck(value);
  }
  const analysisOwnsPlan = !assessment || assessment.analysisState === "ACTIONABLE" || scope?.policyId === "1000x-lab-ticker-plan-v3";
  const shownCheck = analysisOwnsPlan && check?.view && scope && campaign && sameBound(check.view, { scopeId: scope.id, marketId, campaignId, planRevision: campaign.planRevision ?? -1, snapshotId }) ? check.view : null;
  const paperMainnet = (scope?.mode === "paper" && scope.network === "mainnet") || (mode === "paper" && network === "mainnet");
  const operatorV2 = scope?.policyId === "1000x-lab-operator-v2";
  const tickerPlanV3 = scope?.policyId === "1000x-lab-ticker-plan-v3";
  const armEnabled = Boolean(scope?.policyId !== "1000x-lab-ticker-plan-v3" && campaign && !RESERVED.has(campaign.state) && shownCheck?.eligibility === "calculated" && shownCheck.macroPermission !== "VETO" && scope?.mode === "paper" && check?.allowed && check.ticketText);

  function commitMarket(): LabMarketIdentity | { error: string } {
    const resolved = resolveLabMarket(dexDraft, coinDraft);
    if ("error" in resolved) {
      if (coin !== "" || dex !== dexDraft.trim()) {
        analysis.current.clear();
        setBusy(false);
        setSnapshotId("");
        setSavedTicket(null);
        setForm(emptyLabForm());
        replaceCheck(null);
        setMissing([]);
        setNotice(null);
        setAssessment(null);
        setPlanning(null);
        setJevStatus(null);
      }
      setCoin("");
      setDex(dexDraft.trim());
      return resolved;
    }
    const changed = resolved.coin !== coin || resolved.dex !== dex;
    setCoin(resolved.coin);
    setDex(resolved.dex);
    if (changed) {
      analysis.current.clear();
      setBusy(false);
      setSnapshotId("");
      setSavedTicket(null);
      setForm(emptyLabForm());
      replaceCheck(null);
      setMissing([]);
      setNotice(null);
      setAssessment(null);
      setPlanning(null);
      setJevStatus(null);
    }
    return resolved;
  }

  function openedMarket(market: LabMarketIdentity | { error: string }): market is LabMarketIdentity {
    if ("error" in market) {
      if (market.error === "ticker is required") setMissing(["ticker"]);
      else setMessage(market.error);
      return false;
    }
    return true;
  }

  function clearResult() {
    const token = analysis.current.clear();
    setBusy(false);
    replaceCheck(null);
    setMissing([]);
    setNotice(null);
    setAssessment(null);
    setPlanning(null);
    setMessage("");
    setJevStatus(null);
    return token;
  }

  async function createScope() {
    const token = clearResult();
    setBusy(true);
    try {
      const created = await labClient.createScope(mode === "paper" ? { mode, network, policyId: "1000x-lab-ticker-plan-v3" } : { mode, network, accountAddress }) as { error?: string; scope?: { id: string } };
      if (created.error || !created.scope) {
        setMessage(created.error ?? "Scope was not created.");
        return;
      }
      setScopeId(created.scope.id);
      setCampaignId("");
      setSnapshotId("");
      setSavedTicket(null);
      await refresh();
    } finally {
      if (analysis.current.finish(token)) setBusy(false);
    }
  }

  async function createTickerPlannerScope() {
    const token = clearResult();
    setBusy(true);
    try {
      const created = await labClient.createScope({ mode: "paper", network, policyId: "1000x-lab-ticker-plan-v3" }) as { error?: string; scope?: { id: string } };
      if (created.error || !created.scope) {
        setMessage(created.error ?? "Ticker-planning paper scope was not created.");
        return;
      }
      setMode("paper");
      setScopeId(created.scope.id);
      setCampaignId("");
      setSnapshotId("");
      setSavedTicket(null);
      await refresh();
      setMessage("Ticker planner paper scope selected. Enter a ticker and Analyze.");
    } finally {
      if (analysis.current.finish(token)) setBusy(false);
    }
  }

  async function analyze() {
    const market = commitMarket();
    const token = analysis.current.begin();
    replaceCheck(null);
    setMissing([]);
    setNotice(null);
    setAssessment(null);
    setPlanning(null);
    setMessage("");
    setJevStatus(null);
    try {
      if (!scope) {
        setMessage("Select a paper book or a live account before Analyze.");
        return;
      }
      if (!openedMarket(market)) return;
      setBusy(true);
      setMessage(READING);
      await runLabAnalyze({
        isCurrent: () => analysis.current.finish(token),
        policyId: scope.policyId,
        scopeId: scope.id,
        marketId: market.marketId,
        dex: market.dex,
        coin: market.coin,
        client: labClient,
        emptyForm: emptyLabForm,
        applyStructure: (levels) => applyLevelRead(levels),
        effects: {
          setSnapshotId, setAssessment, setPlanning, setMessage, setForm, setNotice, setCheck: replaceCheck, setCampaignId, setJevStatus, refresh,
          onShadowSettled: () => setJournalTick((tick) => tick + 1),
        },
      });
      if (analysis.current.finish(token)) {
        setJournalTick((tick) => tick + 1);
        setMessage((current) => current === READING ? "" : current);
      }
    } finally {
      if (analysis.current.finish(token)) setBusy(false);
    }
  }

  async function validate() {
    const market = commitMarket();
    const token = analysis.current.begin();
    replaceCheck(null);
    setMissing([]);
    setNotice(null);
    setAssessment(null);
    setMessage("");
    try {
      if (!scope) {
        setMessage("Select a paper book or a live account before Validate.");
        return;
      }
      if (!openedMarket(market)) return;
      const gaps = missingStructuralInputs(form);
      if (gaps.length) {
        setMissing(gaps);
        return;
      }
      const proposal = structuralProposal(form, market.coin, new Date());
      if (!proposal) {
        setMissing(gaps.length ? gaps : ["structural inputs"]);
        return;
      }
      setBusy(true);
      setMessage(READING);
      const snap = await labClient.snapshot({ scopeId: scope.id, marketId: market.marketId, dex: market.dex, coin: market.coin }) as { error?: string; snapshotId?: string };
      if (!analysis.current.finish(token)) return;
      if (snap.error || !snap.snapshotId) {
        setMessage(snap.error ?? "Snapshot failed.");
        return;
      }
      const existing = campaigns.find((item) => item.id === campaignId && item.marketId === market.marketId);
      const saved = existing && (existing.state === "DRAFT" || existing.state === "VALIDATED")
        ? await labClient.revisePlan(existing.id, { proposal }) as { error?: string; campaignId?: string }
        : await labClient.createPlan({ scopeId: scope.id, marketId: market.marketId, dex: market.dex, coin: market.coin, proposal }) as { error?: string; campaignId?: string };
      if (!analysis.current.finish(token)) return;
      if (saved.error || !saved.campaignId) {
        setMessage(saved.error ?? "Plan was not saved.");
        return;
      }
      const checked = await labClient.check(saved.campaignId, { snapshotId: snap.snapshotId }) as LabCheckResult;
      if (!analysis.current.finish(token)) return;
      if (checked.error || !checked.view) {
        setMessage(checked.error ?? "Check failed.");
        return;
      }
      setCampaignId(saved.campaignId);
      setSnapshotId(snap.snapshotId);
      await refresh();
      if (!analysis.current.finish(token)) return;
      replaceCheck(checked);
      setMessage("");
    } finally {
      if (analysis.current.finish(token)) setBusy(false);
    }
  }

  async function recheck() {
    const market = commitMarket();
    const token = analysis.current.begin();
    setMessage("");
    setNotice(null);
    setAssessment(null);
    try {
      if (!scope || !campaign || (campaign.state !== "DRAFT" && campaign.state !== "VALIDATED")) {
        setMessage("Select a saved draft before Refresh / Re-check.");
        return;
      }
      if (!openedMarket(market)) return;
      setBusy(true);
      setMessage(READING);
      const snap = await labClient.snapshot({ scopeId: scope.id, marketId: market.marketId, dex: market.dex, coin: market.coin }) as { error?: string; snapshotId?: string };
      if (!analysis.current.finish(token)) return;
      if (snap.error || !snap.snapshotId) {
        setMessage(snap.error ?? "Snapshot failed.");
        return;
      }
      const checked = await labClient.check(campaign.id, { snapshotId: snap.snapshotId }) as LabCheckResult;
      if (!analysis.current.finish(token)) return;
      if (checked.error || !checked.view) {
        setMessage(checked.error ?? "Check failed.");
        return;
      }
      setSnapshotId(snap.snapshotId);
      await refresh();
      if (!analysis.current.finish(token)) return;
      replaceCheck(checked);
      setMessage(checked.allowed ? "Evidence was refreshed against the saved plan. Confirm this ticket, then ARM." : "The saved plan was re-checked. ARM stays unavailable until this preview is clear.");
    } finally {
      if (analysis.current.finish(token)) setBusy(false);
    }
  }

  async function arm() {
    if (!shownCheck || !check?.checkId || !check.ticketDigest || !check.ticketText || !ticketRead || !campaignId) return;
    const token = analysis.current.begin();
    setBusy(true);
    setMessage("");
    try {
      const armed = await labClient.arm(campaignId, { checkId: check.checkId, confirmation: check.ticketDigest, idempotencyKey: `lab-arm:${check.checkId}`, acknowledged: true }) as LabCheckResult & { error?: string; ticketText?: string; refreshed?: boolean; confirmationRequired?: boolean };
      if (!analysis.current.finish(token)) return;
      setJournalTick((tick) => tick + 1);
      if (armed.refreshed || armed.confirmationRequired) {
        if (armed.view?.snapshotId) setSnapshotId(armed.view.snapshotId);
        replaceCheck(armed);
        setMessage("Market evidence was refreshed. Confirm this ticket, then ARM again.");
        return;
      }
      if (armed.error || !armed.ticketText) {
        setSavedTicket(null);
        setMessage(armed.error ?? "ARM failed.");
        return;
      }
      const stamped = await labClient.ticket(campaignId) as SavedTicket & { error?: string };
      if (!analysis.current.finish(token)) return;
      if (stamped.error || !stamped.ticketText || !stamped.snapshotId) {
        setMessage(stamped.error ?? "The ticket was armed, but it could not be read back.");
        await refresh();
        return;
      }
      setSavedTicket({ campaignId: stamped.campaignId, scopeId: stamped.scopeId, snapshotId: stamped.snapshotId, marketId: stamped.marketId, ticketText: stamped.ticketText });
      setSnapshotId(stamped.snapshotId);
      setMessage("Paper ticket armed. Nothing was submitted.");
      await refresh();
    } finally {
      if (analysis.current.finish(token)) setBusy(false);
    }
  }

  async function recordAction(action: CampaignAction): Promise<{ uncertain?: boolean }> {
    if (!campaignId) return { uncertain: false };
    setBusy(true);
    setMessage("");
    try {
      const result = await labClient.action(campaignId, action) as { error?: string; text?: string };
      setMessage(result.error ?? result.text ?? "Recorded.");
      await refresh();
      setJournalTick((value) => value + 1);
      return { uncertain: false };
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The campaign action failed.");
      return { uncertain: true };
    } finally {
      setBusy(false);
    }
  }

  if (loaded?.unavailable) return <section className="page-view lab1000x"><h1>1000x Lab</h1><p className="text-amber">1000x Lab requires native SQLite</p></section>;

  const journal = visibleBundle(journalBundle, scopeId, EMPTY_JOURNAL);
  const research = visibleBundle(researchBundle, scopeId, EMPTY_RESEARCH);
  const bookLabel = !scope ? "Choose a paper book to start." : scope.mode === "live-read" ? "Live account, read only." : tickerPlanV3 ? "Paper book. Ticker-to-trade planning rules." : operatorV2 ? "Paper book. Operator rules." : "Paper book. Day-0 rules.";

  return (
    <section className="page-view lab1000x">
      <header className="page-heading">
        <div>
          <span className="label">EXPERIMENTS</span>
          <h1>1000x Lab</h1>
          <p>{bookLabel} {loaded?.liveArmMessage ? `${loaded.liveArmMessage}. ` : ""}ARM writes a local manual ticket. Nothing is submitted.</p>
        </div>
        <span className="pill pill-amber">{scope?.mode === "live-read" ? scope.network.toUpperCase() : "PAPER"}</span>
      </header>
      {paperMainnet && <p>Paper analysis. Market data is mainnet. Equity is the paper book, not a live account. A failed live-account read is not replaced with paper equity.</p>}
      {dex.trim() && <p>Namespaced DEX markets are inspection-only. Standard perps only can be sized or armed.</p>}
      {message && <p className="text-amber">{message}</p>}
      <BookStatus book={book} />
      <section className="panel lab1000x-panel lab1000x-planner-bar">
        <span className="label">Ticker-to-trade planner</span>
        <div className="lab1000x-primary-controls">
          <label>Ticker<input autoFocus value={coinDraft} onChange={(event) => setCoinDraft(event.target.value)} onBlur={() => { commitMarket(); }} placeholder="ETH" /></label>
          <button type="button" className="primary-button" disabled={busy || !scopeId} onClick={() => void analyze()}>Analyze ticker</button>
          <span className="pill pill-amber">{scope ? `${scope.mode === "paper" ? "Paper" : "Live read"} · ${scope.policyId}` : "Choose a paper scope"}</span>
        </div>
        {!scope && <p>Create a ticker-planning paper scope, then enter a ticker. Nothing is submitted.</p>}
        {scope && !tickerPlanV3 && <div className="lab1000x-legacy-callout"><p>This selected scope uses legacy {scope.policyId}. Its records remain unchanged; use a new v3 scope for ticker-to-trade planning.</p><button type="button" className="primary-button" disabled={busy} onClick={() => void createTickerPlannerScope()}>Create ticker planner v3</button></div>}
        {tickerPlanV3 && <p>Measured entry, structural invalidation, maximum feasible size, and the exact placement blocker appear below.</p>}
      </section>
      <details className="lab1000x-settings">
        <summary>Capital, network, market, and legacy settings</summary>
      <div className="lab1000x-form">
        <label>Capital<select value={mode} onChange={(event) => setMode(event.target.value as "paper" | "live-read")}><option value="paper">Paper book · ticker planner v3</option><option value="live-read">Live account, read only</option></select></label>
        <label>Network<select value={network} onChange={(event) => setNetwork(event.target.value as "testnet" | "mainnet")}><option value="mainnet">Mainnet</option><option value="testnet">Testnet</option></select></label>
        {mode === "live-read" && <label>Account address<input value={accountAddress} onChange={(event) => setAccountAddress(event.target.value)} placeholder="0x public address" /></label>}
        <button type="button" disabled={busy} onClick={() => void createScope()}>Use this capital</button>
        <label>Saved scope<select value={scopeId} onChange={(event) => { setScopeId(event.target.value); setCampaignId(""); setSnapshotId(""); setSavedTicket(null); setCoin(""); setDex(""); setCoinDraft(""); setDexDraft(""); setForm(emptyLabForm()); clearResult(); }}><option value="">Select</option>{(loaded?.scopes ?? []).map((item) => <option key={item.id} value={item.id}>{item.mode} · {item.network} · {item.policyId} · {item.accountAddress ?? "paper book"}</option>)}</select></label>
        <label>DEX<input value={dexDraft} onChange={(event) => setDexDraft(event.target.value)} onBlur={() => { commitMarket(); }} placeholder="blank = standard perp" /></label>
        <label>Campaign<select value={campaignId} onChange={(event) => {
          const id = event.target.value;
          const next = campaigns.find((item) => item.id === id);
          const nextCoin = next?.coin ?? "";
          const nextDex = next?.dex ?? "";
          setCampaignId(id);
          setCoin(nextCoin);
          setDex(nextDex);
          setCoinDraft(nextCoin);
          setDexDraft(nextDex);
          setSnapshotId("");
          setSavedTicket(null);
          setForm(emptyLabForm());
          clearResult();
        }}><option value="">New from ticker</option>{campaigns.map((item) => <option key={item.id} value={item.id}>{campaignStateLabel(item.state)} · {item.displaySymbol}</option>)}</select></label>
        {(operatorV2 || tickerPlanV3) && (campaign?.state === "DRAFT" || campaign?.state === "VALIDATED") && <button type="button" disabled={busy} onClick={() => void recheck()}>Refresh / Re-check</button>}
        {!operatorV2 && !tickerPlanV3 && <button type="button" disabled={busy || !scopeId} onClick={() => void validate()}>Validate</button>}
      </div>
      </details>
      <TradeIdea planning={planning} view={shownCheck} />
      <div className="lab1000x-grid">
        {!tickerPlanV3 && <details className="panel lab1000x-panel"><summary>Legacy operator levels</summary><PlanEditor value={form} busy={busy} onValidate={operatorV2 ? undefined : () => void validate()} onChange={(next) => { setForm(next); clearResult(); }} /></details>}
        <RiskCheck missing={missing} notice={notice} view={shownCheck} jevStatus={jevStatus} assessment={assessment} />
        {!tickerPlanV3 && <ManualTicket text={shownTicket?.ticketText ?? (shownCheck ? check?.ticketText ?? null : null)} busy={busy} liveBlocked={scope?.mode === "live-read"} armEnabled={armEnabled} ticketRead={ticketRead} onTicketRead={setTicketRead} onArm={() => void arm()} />}
      </div>
      <CampaignPanel key={campaign?.id ?? "none"} campaign={campaign} paper={scope?.mode === "paper"} busy={busy} onAct={recordAction} />
      <Journal
        events={journal.records.events}
        violations={journal.records.violations}
        status={journal.status}
        error={journal.error}
        busy={busy}
        onReview={(value) => {
          void labClient.review(value).then((row) => {
            const body = row as { error?: string; text?: string };
            setMessage(body.error ?? body.text ?? "Review stored. It was not executed.");
            setJournalTick((tick) => tick + 1);
          }).catch((error: unknown) => setMessage(error instanceof Error ? error.message : "The review was not stored."));
        }}
        onReviewError={setMessage}
        onCashflow={(amount) => {
          if (!scopeId) return;
          void labClient.cashflow({ scopeId, kind: "reserve_transfer", amount, note: "" }).then((row) => {
            const body = row as { error?: string };
            setMessage(body.error ?? "Reserve transfer recorded. No funds were sent.");
            void refresh();
            setJournalTick((tick) => tick + 1);
          }).catch((error: unknown) => setMessage(error instanceof Error ? error.message : "The reserve transfer was not recorded."));
        }}
        onAck={(kind) => {
          if (!scopeId) return;
          void labClient.acknowledge({ scopeId, kind }).then((row) => {
            const body = row as { error?: string; text?: string };
            setMessage(body.error ?? body.text ?? "Acknowledgement recorded.");
            void refresh();
            setJournalTick((tick) => tick + 1);
          }).catch((error: unknown) => setMessage(error instanceof Error ? error.message : "The acknowledgement was not recorded."));
        }}
      />
      <ResearchNotes assessments={research.records.assessments} observations={research.records.observations} status={research.status} error={research.error} />
    </section>
  );
}
