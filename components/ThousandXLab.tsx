"use client";

/* eslint-disable react-hooks/set-state-in-effect -- saved Lab state is loaded once, then replaced from the response */

import { useEffect, useRef, useState } from "react";
import { ManualTicket } from "@/components/thousandx-lab/ManualTicket";
import { PlanEditor } from "@/components/thousandx-lab/PlanEditor";
import { RiskCheck } from "@/components/thousandx-lab/RiskCheck";
import { applyLevelRead, emptyLabForm, missingStructuralInputs, sameBound, structuralProposal, visibleTicket, type LabCheckResult, type LabForm, type LabLoad, type LevelNotice, type SavedTicket } from "@/data/thousandx-lab";
import type { LabAssessment } from "@/engine/thousandx-lab/assessment";
import { labClient } from "@/lib/thousandx-lab/client";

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
  const [form, setForm] = useState<LabForm>(emptyLabForm());
  const [check, setCheck] = useState<LabCheckResult | null>(null);
  const [savedTicket, setSavedTicket] = useState<SavedTicket | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [notice, setNotice] = useState<LevelNotice | null>(null);
  const [assessment, setAssessment] = useState<LabAssessment | null>(null);
  const [jevStatus, setJevStatus] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const analysis = useRef(0);

  async function refresh() {
    const data = await labClient.load() as LabLoad;
    setLoaded(data);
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
    });
    return () => { cancel = true; };
  }, [campaignId, scopeId]);

  const scope = loaded?.scopes?.find((item) => item.id === scopeId) ?? null;
  const campaigns = (loaded?.campaigns ?? []).filter((item) => item.scopeId === scopeId);
  const campaign = campaigns.find((item) => item.id === campaignId) ?? null;
  const marketId = dex.trim() ? `${dex.trim()}:${coin.trim().toUpperCase()}` : coin.trim().toUpperCase();
  const shownTicket = visibleTicket(savedTicket, { campaignId, scopeId, snapshotId, marketId });
  const analysisOwnsPlan = !assessment || assessment.analysisState === "ACTIONABLE";
  const shownCheck = analysisOwnsPlan && check?.view && scope && campaign && sameBound(check.view, { scopeId: scope.id, marketId, campaignId, planRevision: campaign.planRevision ?? -1, snapshotId }) ? check.view : null;
  const paperMainnet = (scope?.mode === "paper" && scope.network === "mainnet") || (mode === "paper" && network === "mainnet");
  const operatorV2 = scope?.policyId === "1000x-lab-operator-v2";

  function watchJev(token: number, scopeForJev: string, snapshotForJev: string, analysisId: string | null) {
    setJevStatus("collecting");
    void labClient.jev({ scopeId: scopeForJev, snapshotId: snapshotForJev, analysisId }).then((row) => {
      if (token !== analysis.current) return;
      const body = row as { collection?: string; reason?: string; analysisId?: string; snapshotId?: string; error?: string };
      if (body.snapshotId && body.snapshotId !== snapshotForJev) return;
      if (analysisId && body.analysisId && body.analysisId !== analysisId) return;
      if (body.collection === "captured") setJevStatus("captured");
      else if (body.collection === "partially captured") setJevStatus(`partially captured. ${body.reason ?? "some questions were not collected"}`.trim());
      else setJevStatus(`unavailable. ${body.reason ?? body.error ?? "collection failed"}`.trim());
    }).catch(() => { if (token === analysis.current) setJevStatus("unavailable. collection failed"); });
  }

  function clearResult() {
    analysis.current += 1;
    setCheck(null);
    setMissing([]);
    setNotice(null);
    setAssessment(null);
    setMessage("");
    setJevStatus(null);
  }

  async function createScope() {
    clearResult();
    setBusy(true);
    try {
      const created = await labClient.createScope(mode === "paper" ? { mode, network } : { mode, network, accountAddress }) as { error?: string; scope?: { id: string } };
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
      setBusy(false);
    }
  }

  async function analyze() {
    const token = ++analysis.current;
    setCheck(null);
    setMissing([]);
    setNotice(null);
    setAssessment(null);
    setMessage("");
    setJevStatus(null);
    if (!scope) {
      setMessage("Select a paper book or a live account before Analyze.");
      return;
    }
    if (!coin.trim()) {
      setMissing(["ticker"]);
      return;
    }
    setBusy(true);
    try {
      const snap = await labClient.snapshot({ scopeId: scope.id, marketId, dex: dex.trim(), coin: coin.trim().toUpperCase() }) as { error?: string; snapshotId?: string; levels?: unknown; assessment?: LabAssessment };
      if (token !== analysis.current) return;
      if (snap.error || !snap.snapshotId) {
        setForm(emptyLabForm());
        setMessage(snap.error ?? "Snapshot failed.");
        return;
      }
      setSnapshotId(snap.snapshotId);
      if (scope.policyId === "1000x-lab-operator-v2") {
        const analyzed = await labClient.analyze({ scopeId: scope.id, snapshotId: snap.snapshotId, coin: coin.trim().toUpperCase() }) as {
          error?: string; status?: string; analysisState?: string; enrichment?: string; reason?: string; codexInvoked?: boolean; campaignId?: string; proposal?: unknown; check?: LabCheckResult; assessment?: LabAssessment;
        };
        if (token !== analysis.current) return;
        if (analyzed.error) {
          setMessage(analyzed.error);
          return;
        }
        if (analyzed.analysisState === "ACTIONABLE" && analyzed.proposal) {
          if (analyzed.enrichment && analyzed.enrichment !== "AVAILABLE") setMessage(`Qualitative analysis unavailable: ${analyzed.reason ?? analyzed.enrichment}.`);
          const appliedTicket = applyLevelRead({ status: "STRUCTURE", proposal: analyzed.proposal });
          setForm(appliedTicket.form ?? emptyLabForm());
          setNotice(appliedTicket.notice);
          setAssessment(analyzed.assessment ?? null);
          if (analyzed.campaignId) setCampaignId(analyzed.campaignId);
          if (analyzed.check?.view) setCheck(analyzed.check);
          await refresh();
        } else {
          setForm(emptyLabForm());
          setNotice(null);
          setCheck(null);
          setAssessment(analyzed.assessment ?? snap.assessment ?? null);
          if (analyzed.codexInvoked && analyzed.enrichment && analyzed.enrichment !== "AVAILABLE") setMessage(`Qualitative analysis unavailable: ${analyzed.reason ?? analyzed.enrichment}.`);
        }
        watchJev(token, scope.id, snap.snapshotId, analyzed.assessment?.analysisId ?? snap.assessment?.analysisId ?? null);
        return;
      }
      if (snap.assessment && snap.assessment.analysisState !== "ACTIONABLE") {
        const analyzed = await labClient.analyze({ scopeId: scope.id, snapshotId: snap.snapshotId, coin: coin.trim().toUpperCase() }) as {
          error?: string; assessment?: LabAssessment; enrichment?: string; reason?: string; codexInvoked?: boolean;
        };
        if (token !== analysis.current) return;
        setForm(emptyLabForm());
        setNotice(null);
        setCheck(null);
        setAssessment(analyzed.assessment ?? snap.assessment);
        if (analyzed.codexInvoked && analyzed.enrichment && analyzed.enrichment !== "AVAILABLE") setMessage(`Qualitative analysis unavailable: ${analyzed.reason ?? analyzed.enrichment}.`);
        watchJev(token, scope.id, snap.snapshotId, analyzed.assessment?.analysisId ?? snap.assessment.analysisId);
        return;
      }
      const applied = applyLevelRead(snap.levels);
      if (token !== analysis.current) return;
      setAssessment(snap.assessment ?? null);
      setForm(applied.form ?? emptyLabForm());
      setNotice(applied.notice);
      watchJev(token, scope.id, snap.snapshotId, snap.assessment?.analysisId ?? null);
    } finally {
      setBusy(false);
    }
  }

  async function validate() {
    const token = ++analysis.current;
    setCheck(null);
    setMissing([]);
    setNotice(null);
    setAssessment(null);
    setMessage("");
    if (!scope) {
      setMessage("Select a paper book or a live account before Validate.");
      return;
    }
    if (!coin.trim()) {
      setMissing(["ticker"]);
      return;
    }
    const gaps = missingStructuralInputs(form);
    if (gaps.length) {
      setMissing(gaps);
      return;
    }
    const proposal = structuralProposal(form, coin, new Date());
    if (!proposal) {
      setMissing(gaps.length ? gaps : ["structural inputs"]);
      return;
    }
    setBusy(true);
    try {
      const snap = await labClient.snapshot({ scopeId: scope.id, marketId, dex: dex.trim(), coin: coin.trim().toUpperCase() }) as { error?: string; snapshotId?: string };
      if (token !== analysis.current) return;
      if (snap.error || !snap.snapshotId) {
        setMessage(snap.error ?? "Snapshot failed.");
        return;
      }
      const existing = campaigns.find((item) => item.id === campaignId && item.marketId === marketId);
      const saved = existing && (existing.state === "DRAFT" || existing.state === "VALIDATED")
        ? await labClient.revisePlan(existing.id, { proposal }) as { error?: string; campaignId?: string }
        : await labClient.createPlan({ scopeId: scope.id, marketId, dex: dex.trim(), coin: coin.trim().toUpperCase(), proposal }) as { error?: string; campaignId?: string };
      if (token !== analysis.current) return;
      if (saved.error || !saved.campaignId) {
        setMessage(saved.error ?? "Plan was not saved.");
        return;
      }
      const checked = await labClient.check(saved.campaignId, { snapshotId: snap.snapshotId }) as LabCheckResult;
      if (token !== analysis.current) return;
      if (checked.error || !checked.view) {
        setMessage(checked.error ?? "Check failed.");
        return;
      }
      setCampaignId(saved.campaignId);
      setSnapshotId(snap.snapshotId);
      await refresh();
      if (token !== analysis.current) return;
      setCheck(checked);
    } finally {
      setBusy(false);
    }
  }

  async function recheck() {
    const token = ++analysis.current;
    setMessage("");
    setNotice(null);
    setAssessment(null);
    if (!scope || !campaign || (campaign.state !== "DRAFT" && campaign.state !== "VALIDATED")) {
      setMessage("Select a saved draft before Refresh / Re-check.");
      return;
    }
    if (!coin.trim()) {
      setMissing(["ticker"]);
      return;
    }
    setBusy(true);
    try {
      const snap = await labClient.snapshot({ scopeId: scope.id, marketId, dex: dex.trim(), coin: coin.trim().toUpperCase() }) as { error?: string; snapshotId?: string };
      if (token !== analysis.current) return;
      if (snap.error || !snap.snapshotId) {
        setMessage(snap.error ?? "Snapshot failed.");
        return;
      }
      const checked = await labClient.check(campaign.id, { snapshotId: snap.snapshotId }) as LabCheckResult;
      if (token !== analysis.current) return;
      if (checked.error || !checked.view) {
        setMessage(checked.error ?? "Check failed.");
        return;
      }
      setSnapshotId(snap.snapshotId);
      await refresh();
      if (token !== analysis.current) return;
      setCheck(checked);
      setMessage(checked.allowed ? "Evidence was refreshed against the saved plan. Confirm this ticket, then ARM." : "The saved plan was re-checked. ARM stays unavailable until this preview is clear.");
    } finally {
      setBusy(false);
    }
  }

  async function arm() {
    if (!shownCheck || !check?.checkId || !check.ticketDigest || !campaignId) return;
    setBusy(true);
    setMessage("");
    try {
      const armed = await labClient.arm(campaignId, { checkId: check.checkId, confirmation: check.ticketDigest, idempotencyKey: crypto.randomUUID() }) as LabCheckResult & { error?: string; ticketText?: string; refreshed?: boolean; confirmationRequired?: boolean };
      if (armed.refreshed || armed.confirmationRequired) {
        if (armed.view?.snapshotId) setSnapshotId(armed.view.snapshotId);
        setCheck(armed);
        setMessage("Market evidence was refreshed. Confirm this ticket, then ARM again.");
        return;
      }
      if (armed.error || !armed.ticketText) {
        setSavedTicket(null);
        setMessage(armed.error ?? "ARM failed.");
        return;
      }
      setSavedTicket({ campaignId, scopeId, snapshotId, marketId, ticketText: armed.ticketText });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  if (loaded?.unavailable) return <section className="page-view lab1000x"><h1>1000x Lab</h1><p className="text-amber">1000x Lab requires native SQLite</p></section>;

  return <section className="page-view lab1000x"><header className="page-heading"><div><span className="label">EXPERIMENTS</span><h1>1000x Lab</h1><p>Policy {scope?.policyId ?? loaded?.policyId ?? "1000x-lab-day0-v1"}. {loaded?.liveArmMessage ? `${loaded.liveArmMessage}. ` : ""}{operatorV2 ? "Analyze reports the market even when no setup is ready. A paper ticket is saved only for an actionable Setup A or B. Qualitative notes cannot change those terms." : "Analyze reads a fresh snapshot. An actionable setup fills reference, zone, entry, stop, and target. Otherwise it reports the regime and the failed conditions. Runner fraction, the cancellation list, and expiry stay blank."} ARM writes a local manual ticket. Nothing is submitted.</p></div><span className="pill pill-amber">{scope?.mode === "live-read" ? scope.network.toUpperCase() : "PAPER"}</span></header>{paperMainnet && <p>Paper analysis. Market data is mainnet. Equity is the paper book, not a live account. A failed live-account read is not replaced with paper equity.</p>}{dex.trim() && <p>Namespaced DEX markets are inspection-only. Standard perps only can be sized or armed.</p>}{message && <p className="text-amber">{message}</p>}<div className="lab1000x-form"><label>Capital<select value={mode} onChange={(event) => setMode(event.target.value as "paper" | "live-read")}><option value="paper">Paper book</option><option value="live-read">Live account, read only</option></select></label><label>Network<select value={network} onChange={(event) => setNetwork(event.target.value as "testnet" | "mainnet")}><option value="mainnet">Mainnet</option><option value="testnet">Testnet</option></select></label>{mode === "live-read" && <label>Account address<input value={accountAddress} onChange={(event) => setAccountAddress(event.target.value)} placeholder="0x public address" /></label>}<button type="button" disabled={busy} onClick={() => void createScope()}>Use this capital</button><label>Saved scope<select value={scopeId} onChange={(event) => { setScopeId(event.target.value); setCampaignId(""); setSnapshotId(""); setSavedTicket(null); setForm(emptyLabForm()); clearResult(); }}><option value="">Select</option>{(loaded?.scopes ?? []).map((item) => <option key={item.id} value={item.id}>{item.mode} · {item.network} · {item.accountAddress ?? "paper book"}</option>)}</select></label><label>Ticker<input value={coin} onChange={(event) => { setCoin(event.target.value.toUpperCase()); setSnapshotId(""); setSavedTicket(null); setForm(emptyLabForm()); clearResult(); }} placeholder="ETH" /></label><label>DEX<input value={dex} onChange={(event) => { setDex(event.target.value); setSnapshotId(""); setSavedTicket(null); setForm(emptyLabForm()); clearResult(); }} placeholder="blank = standard perp" /></label><label>Campaign<select value={campaignId} onChange={(event) => { setCampaignId(event.target.value); setSnapshotId(""); setSavedTicket(null); setForm(emptyLabForm()); clearResult(); }}><option value="">New from ticker</option>{campaigns.map((item) => <option key={item.id} value={item.id}>{item.state} · {item.displaySymbol} · {item.marketId}</option>)}</select></label><button type="button" className="primary-button" disabled={busy || !scopeId} onClick={() => void analyze()}>Analyze</button>{operatorV2 && (campaign?.state === "DRAFT" || campaign?.state === "VALIDATED") && <button type="button" disabled={busy} onClick={() => void recheck()}>Refresh / Re-check</button>}{!operatorV2 && <button type="button" disabled={busy || !scopeId} onClick={() => void validate()}>Validate</button>}</div><div className="lab1000x-grid"><PlanEditor value={form} busy={busy} onValidate={operatorV2 ? undefined : () => void validate()} onChange={(next) => { setForm(next); clearResult(); }} /><RiskCheck missing={missing} notice={notice} view={shownCheck} jevStatus={jevStatus} assessment={assessment} /><ManualTicket text={shownTicket?.ticketText ?? null} busy={busy} liveBlocked={scope?.mode === "live-read"} armEnabled={Boolean(shownCheck?.eligibility === "calculated" && shownCheck.macroPermission !== "VETO" && scope?.mode === "paper" && check?.allowed)} onArm={() => void arm()} /></div></section>;
}
