"use client";

/* eslint-disable react-hooks/set-state-in-effect -- saved Lab state is loaded once, then replaced from the response */

import { useEffect, useRef, useState } from "react";
import { ManualTicket } from "@/components/thousandx-lab/ManualTicket";
import { PlanEditor } from "@/components/thousandx-lab/PlanEditor";
import { RiskCheck } from "@/components/thousandx-lab/RiskCheck";
import { applyLevelRead, emptyLabForm, missingStructuralInputs, sameBound, structuralProposal, visibleTicket, type LabCheckResult, type LabForm, type LabLoad, type LevelNotice, type SavedTicket } from "@/data/thousandx-lab";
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
  const shownCheck = check?.view && scope && campaign && sameBound(check.view, { scopeId: scope.id, marketId, campaignId, planRevision: campaign.planRevision ?? -1, snapshotId }) ? check.view : null;
  const paperMainnet = (scope?.mode === "paper" && scope.network === "mainnet") || (mode === "paper" && network === "mainnet");

  function clearResult() {
    analysis.current += 1;
    setCheck(null);
    setMissing([]);
    setNotice(null);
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
      const snap = await labClient.snapshot({ scopeId: scope.id, marketId, dex: dex.trim(), coin: coin.trim().toUpperCase() }) as { error?: string; snapshotId?: string; levels?: unknown };
      if (token !== analysis.current) return;
      if (snap.error || !snap.snapshotId) {
        setForm(emptyLabForm());
        setMessage(snap.error ?? "Snapshot failed.");
        return;
      }
      setSnapshotId(snap.snapshotId);
      const applied = applyLevelRead(snap.levels);
      if (token !== analysis.current) return;
      setForm(applied.form ?? emptyLabForm());
      setNotice(applied.notice);
      const scopeForJev = scope.id;
      const snapshotForJev = snap.snapshotId;
      void labClient.jev({ scopeId: scopeForJev, snapshotId: snapshotForJev }).then((row) => {
        if (token !== analysis.current) return;
        const body = row as { status?: string; error?: string };
        setJevStatus(body.status ?? body.error ?? "FAILED");
      }).catch(() => { if (token === analysis.current) setJevStatus("FAILED"); });
    } finally {
      setBusy(false);
    }
  }

  async function validate() {
    const token = ++analysis.current;
    setCheck(null);
    setMissing([]);
    setNotice(null);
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

  async function arm() {
    if (!shownCheck || !check?.checkId || !check.ticketDigest || !campaignId) return;
    setBusy(true);
    setMessage("");
    try {
      const armed = await labClient.arm(campaignId, { checkId: check.checkId, confirmation: check.ticketDigest, idempotencyKey: crypto.randomUUID() }) as { error?: string; ticketText?: string };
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

  return <section className="page-view lab1000x"><header className="page-heading"><div><span className="label">EXPERIMENTS</span><h1>1000x Lab</h1><p>Policy {loaded?.policyId ?? "1000x-lab-day0-v1"}. {loaded?.liveArmMessage ? `${loaded.liveArmMessage}. ` : ""}Analyze reads a fresh snapshot and measures reference, zone, entry, stop, and target. Runner fraction, the cancellation list, and expiry stay blank. ARM writes a local manual ticket. Nothing is submitted.</p></div><span className="pill pill-amber">{scope?.mode === "live-read" ? scope.network.toUpperCase() : "PAPER"}</span></header>{paperMainnet && <p>Paper analysis. Market data is mainnet. Equity is the paper book, not a live account. A failed live-account read is not replaced with paper equity.</p>}{dex.trim() && <p>Namespaced DEX markets are inspection-only. Standard perps only can be sized or armed.</p>}{message && <p className="text-amber">{message}</p>}<div className="lab1000x-form"><label>Capital<select value={mode} onChange={(event) => setMode(event.target.value as "paper" | "live-read")}><option value="paper">Paper book</option><option value="live-read">Live account, read only</option></select></label><label>Network<select value={network} onChange={(event) => setNetwork(event.target.value as "testnet" | "mainnet")}><option value="mainnet">Mainnet</option><option value="testnet">Testnet</option></select></label>{mode === "live-read" && <label>Account address<input value={accountAddress} onChange={(event) => setAccountAddress(event.target.value)} placeholder="0x public address" /></label>}<button type="button" disabled={busy} onClick={() => void createScope()}>Use this capital</button><label>Saved scope<select value={scopeId} onChange={(event) => { setScopeId(event.target.value); setCampaignId(""); setSnapshotId(""); setSavedTicket(null); setForm(emptyLabForm()); clearResult(); }}><option value="">Select</option>{(loaded?.scopes ?? []).map((item) => <option key={item.id} value={item.id}>{item.mode} · {item.network} · {item.accountAddress ?? "paper book"}</option>)}</select></label><label>Ticker<input value={coin} onChange={(event) => { setCoin(event.target.value.toUpperCase()); setSnapshotId(""); setSavedTicket(null); setForm(emptyLabForm()); clearResult(); }} placeholder="ETH" /></label><label>DEX<input value={dex} onChange={(event) => { setDex(event.target.value); setSnapshotId(""); setSavedTicket(null); setForm(emptyLabForm()); clearResult(); }} placeholder="blank = standard perp" /></label><label>Campaign<select value={campaignId} onChange={(event) => { setCampaignId(event.target.value); setSnapshotId(""); setSavedTicket(null); setForm(emptyLabForm()); clearResult(); }}><option value="">New from ticker</option>{campaigns.map((item) => <option key={item.id} value={item.id}>{item.state} · {item.displaySymbol} · {item.marketId}</option>)}</select></label><button type="button" className="primary-button" disabled={busy || !scopeId} onClick={() => void analyze()}>Analyze</button><button type="button" disabled={busy || !scopeId} onClick={() => void validate()}>Validate</button></div><div className="lab1000x-grid"><PlanEditor value={form} busy={busy} onValidate={() => void validate()} onChange={(next) => { setForm(next); clearResult(); }} /><RiskCheck missing={missing} notice={notice} view={shownCheck} jevStatus={jevStatus} /><ManualTicket text={shownTicket?.ticketText ?? null} busy={busy} liveBlocked={scope?.mode === "live-read"} armEnabled={Boolean(shownCheck?.eligibility === "calculated" && shownCheck.macroPermission !== "VETO" && scope?.mode === "paper" && check?.allowed)} onArm={() => void arm()} /></div></section>;
}
