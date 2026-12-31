import { randomUUID } from "node:crypto";

import type { AccountStateRow, CampaignRow, CashflowRow, LabStore, ReceiptRow, ScopeRow, SnapshotRow } from "@/db/thousandx-lab-store";
import { isHyperliquidAddress, normalizeHyperliquidAddress } from "@/lib/hyperliquid-client";
import { ARM_FACTS_SERIALIZER_VERSION, ARM_SERIALIZER_VERSION, canonicalJson, sha256Text } from "@/lib/thousandx-lab/hash";
import { buildHandoffPacket } from "@/lib/thousandx-lab/handoff";
import { assembleLabSnapshot, labDisplaySymbol, readLabMarket, type LabMarketFacts, type LabReadRequest, type LabSnapshotPayload } from "@/lib/thousandx-lab/snapshot";
import { resolveLabMarket } from "@/lib/thousandx-lab/market-id";
import { classifyPerpTheme } from "@/engine/perp-risk";
import { cooldownReasons, fresh4h, isoWeek, rollWeekOpen, stopoutLockUntil, weeklyLockUntil, type Attempt } from "@/engine/thousandx-lab/cooldowns";
import { LAB_MACRO_VETO_REASON, labMacroPermission, type LabMacroFact, type LabMacroPermission } from "@/engine/thousandx-lab/macro";
import { campaignNav, cashPosition, equityAfterCashflow, evaluateMilestones, type CashflowKind } from "@/engine/thousandx-lab/milestones";
import { cancellationReasons, predicatesFor } from "@/engine/thousandx-lab/cancellations";
import { assessLabMarket, narrativeEnvelope, type AssessmentEvidence, type LabAssessment } from "@/engine/thousandx-lab/assessment";
import { claimCatalog, operatorEnvelope, verifyModelOutput, verifyNarrative } from "@/engine/thousandx-lab/echo";
import { bindPlanFacts, measurePlanGeometry, planFactsIntact, type PlanFacts, type PlanGeometry } from "@/engine/thousandx-lab/facts";
import { LAB_POLICY, LAB_POLICY_ID, LAB_POLICY_V2_ID, LAB_POLICY_V3_ID, LAB_STANDARD_PERPS_ONLY, LAB_THEME_CLASSIFICATION_INCOMPLETE, LIVE_ARM_BLOCK_MESSAGE, policyDigestFor } from "@/engine/thousandx-lab/policy";
import { assess, refreshBlockers, type Assessment, type OpenRisk } from "@/engine/thousandx-lab/risk";
import { readLabLevels } from "@/engine/thousandx-lab/levels";
import { buildOperatorSkeleton } from "@/engine/thousandx-lab/skeleton";
import { buildTickerPlan } from "@/engine/thousandx-lab/planning";
import { currentEligibilityErrors, setupErrors } from "@/engine/thousandx-lab/setups";
import { IllegalAction, assertTighterStop, transition } from "@/engine/thousandx-lab/state-machine";
import { RUNNER_EXIT_RULE, emergencyInstruction, formatTicket } from "@/engine/thousandx-lab/ticket";
import { LAB_NARRATIVE_OUTPUT_SCHEMA, LAB_NARRATIVE_PROMPT, LAB_NARRATIVE_PROMPT_VERSION, LAB_PROMPT_VERSION, runLabCodex, type LabCodexResult } from "@/lib/thousandx-lab/lab-codex";
import { JEV_FUTURE_EVALUATION, JEV_RUBRIC_VERSION, JEV_SAMPLING_RULE, collectJev, marketEvidenceHash, observationKey, projectJevEvidence } from "@/lib/thousandx-lab/jev";
import { ingestErrors, parseManagerReview, parseProposal, type PlannerProposal } from "@/engine/thousandx-lab/validation";

export class LabServiceError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(message: string, status = 400, code = "rejected", details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Reader = (request: LabReadRequest) => Promise<LabMarketFacts>;

const CASHFLOW_KINDS = new Set<CashflowKind>(["deposit", "withdraw", "reserve_transfer", "reserve_return"]);
const RESERVED_STATES = new Set(["ARMED", "MANAGING", "HALTED"]);

export function createLabService(store: LabStore, deps: { now?: () => Date; reader?: Reader; jevFetch?: typeof fetch; jevApiKey?: string | null; jevTimeoutMs?: number; macroFact?: () => LabMacroFact; codexEnabled?: boolean; codexRun?: (input: { promptContext: string; prompt?: string; schema?: unknown }) => Promise<LabCodexResult> } = {}) {
  const now = deps.now ?? (() => new Date());
  const reader = deps.reader ?? readLabMarket;
  const readMacro = deps.macroFact ?? (() => null);
  const jevTimeoutMs = deps.jevTimeoutMs ?? 8000;
  const stamp = () => now().toISOString();

  function requireScope(id: string): ScopeRow {
    const scope = store.getScope(id);
    if (!scope) throw new LabServiceError("unknown scope", 404, "not_found");
    assertPolicy(scope);
    return scope;
  }

  function requireCampaign(id: string): CampaignRow {
    const campaign = store.getCampaign(id);
    if (!campaign) throw new LabServiceError("unknown campaign", 404, "not_found");
    return campaign;
  }

  function loadPayload(row: SnapshotRow): LabSnapshotPayload {
    if (sha256Text(row.payloadJson) !== row.digest) throw new LabServiceError("snapshot digest mismatch", 409, "integrity");
    return JSON.parse(row.payloadJson) as LabSnapshotPayload;
  }

  function equityFor(scope: ScopeRow, account: AccountStateRow, payload: LabSnapshotPayload): { tradingEquity: number | null; equitySource: "paper" | "venue" | "unknown"; margin: number | null } {
    if (scope.mode === "paper") return { tradingEquity: account.paperTradingEquity, equitySource: "paper", margin: null };
    if (payload.equitySource !== "venue" || payload.accountAddress !== scope.accountAddress || payload.tradingEquity === null) {
      return { tradingEquity: null, equitySource: "unknown", margin: null };
    }
    return { tradingEquity: payload.tradingEquity, equitySource: "venue", margin: payload.marginUsed };
  }

  function openRisks(scopeId: string, exceptId: string): { risks: OpenRisk[]; unknown: boolean; unclassifiedMaterial: boolean } {
    const risks: OpenRisk[] = [];
    let unknown = false;
    let unclassifiedMaterial = false;
    for (const other of store.listCampaigns(scopeId)) {
      if (other.id === exceptId || other.reserved !== 1 || !RESERVED_STATES.has(other.state)) continue;
      const receipt = store.receiptForCampaign(other.id);
      const envelope = receipt ? verifiedEnvelope(receipt) : null;
      const originalNotional = envelope && typeof envelope.ticket.totalNotional === "number" ? envelope.ticket.totalNotional : null;
      const leverage = envelope && typeof envelope.ticket.leverage === "number" ? envelope.ticket.leverage : null;
      const originalLoss = envelope && typeof envelope.assessment.r0 === "number" ? envelope.assessment.r0 : null;
      const originalQty = envelope?.ticket.quantities?.reduce((sum, qty) => sum + qty, 0) ?? null;
      const reservedScale = originalLoss !== null && originalLoss > 0 && other.authorizedR0 !== null && Number.isFinite(other.authorizedR0)
        ? Math.min(1, Math.max(0, other.authorizedR0 / originalLoss))
        : null;
      const quantityScale = originalQty !== null && originalQty > 0 && other.quantity !== null && Number.isFinite(other.quantity)
        ? Math.min(1, Math.max(0, other.quantity / originalQty))
        : null;
      const scale = reservedScale ?? quantityScale ?? 1;
      const notional = originalNotional === null ? null : originalNotional * scale;
      const plannedLoss = originalLoss === null ? null : originalLoss * scale;
      if (plannedLoss === null || notional === null || leverage === null) {
        unknown = true;
        continue;
      }
      const theme = classifyPerpTheme(other.coin, other.dex);
      if (theme === "UNCLASSIFIED") {
        if (plannedLoss > 0) unclassifiedMaterial = true;
        continue;
      }
      risks.push({ campaignId: other.id, theme, plannedLoss, notional, leverage });
    }
    return { risks, unknown, unclassifiedMaterial };
  }

  function receiptR0(campaign: CampaignRow): number | null {
    const receipt = store.receiptForCampaign(campaign.id);
    const envelope = receipt ? verifiedEnvelope(receipt) : null;
    const r0 = envelope?.assessment.r0;
    if (typeof r0 !== "number" || !Number.isFinite(r0) || !(r0 > 0)) return null;
    return r0;
  }

  function originalQuantity(campaign: CampaignRow): number | null {
    const receipt = store.receiptForCampaign(campaign.id);
    const envelope = receipt ? verifiedEnvelope(receipt) : null;
    const quantities = envelope?.ticket.quantities;
    if (!quantities?.length) return null;
    const total = quantities.reduce((sum, qty) => sum + qty, 0);
    return Number.isFinite(total) && total > 0 ? total : null;
  }

  function completionQualifies(campaign: CampaignRow): boolean {
    const scope = store.getScope(campaign.scopeId);
    if (!scope) return false;
    const paper = scope.mode === "paper" ? 1 : 0;
    if (campaign.paper !== paper || campaign.state !== "CLOSED") return false;
    if (campaign.actualNetPnl === null || !Number.isFinite(campaign.actualNetPnl) || campaign.actualNetPnl === 0) return false;
    if (campaign.exitReason !== "stopout" && campaign.exitReason !== "simulated_close") return false;
    return originalQuantity(campaign) !== null;
  }

  function attemptsFor(scopeId: string, thesisId: string, exceptId: string): { attempts: Attempt[]; priorCandle: number | null; stopouts: Date[] } {
    const attempts: Attempt[] = [];
    let priorCandle: number | null = null;
    const stopouts: Date[] = [];
    for (const other of store.listCampaigns(scopeId)) {
      if (other.id === exceptId) continue;
      if (other.thesisId === thesisId && other.armedAt) {
        if (priorCandle === null || (other.signalCandleMs ?? 0) > priorCandle) priorCandle = other.signalCandleMs;
        const knownPnl = other.actualNetPnl !== null && Number.isFinite(other.actualNetPnl);
        attempts.push({
          thesisId,
          at: new Date(other.armedAt),
          realizedLoss: knownPnl ? Math.max(0, -(other.actualNetPnl ?? 0)) : null,
          originalR0: receiptR0(other),
        });
      }
      if (other.exitReason === "stopout" && other.closedAt && other.actualNetPnl !== null && Number.isFinite(other.actualNetPnl)) stopouts.push(new Date(other.closedAt));
    }
    return { attempts, priorCandle, stopouts };
  }

  function completedCount(scopeId: string): number {
    return store.listCampaigns(scopeId).filter((item) => completionQualifies(item)).length;
  }

  function boundSnapshot(scope: ScopeRow, marketId: string, snapshotId: unknown): SnapshotRow | null {
    if (scope.policyId !== LAB_POLICY_V2_ID && scope.policyId !== LAB_POLICY_V3_ID) return null;
    if (typeof snapshotId !== "string" || !snapshotId) throw new LabServiceError("versioned Lab policy requires the bound snapshot");
    const snapshot = store.getSnapshot(snapshotId);
    if (!snapshot || snapshot.scopeId !== scope.id || snapshot.marketId !== marketId || snapshot.network !== scope.network) {
      throw new LabServiceError("snapshot identity does not match the scope and market", 409, "identity");
    }
    return snapshot;
  }

  function geometryFor(scope: ScopeRow, proposal: PlannerProposal, snapshot: SnapshotRow): PlanGeometry {
    const payload = loadPayload(snapshot);
    if (snapshot.scopeId !== scope.id || snapshot.network !== scope.network || payload.network !== scope.network || payload.marketId !== snapshot.marketId) {
      throw new LabServiceError("snapshot identity does not match the scope and market", 409, "identity");
    }
    const mtf = scope.policyId === LAB_POLICY_V3_ID
      ? buildTickerPlan(payload, assessLabMarket(payload, evidenceTime(snapshot), assessmentEvidence(scope, snapshot), { scopeId: scope.id, snapshotId: snapshot.id }), evidenceTime(snapshot), snapshot.asOf).candidate
      : null;
    const measured = measurePlanGeometry({
      policyId: scope.policyId,
      snapshotId: snapshot.id,
      snapshotDigest: snapshot.digest,
      atr4h: payload.atr4h,
      volumeRatio4h: payload.volumeRatio4h,
      candles: payload.candles4h,
      proposal,
      predicateIds: predicatesFor(proposal.setup).map((item) => item.id),
      measuredSwing: mtf?.obstacle ?? undefined,
      structuralRoomR: mtf?.obstacleR ?? undefined,
    });
    if ("predicate" in measured) throw new LabServiceError(measured.predicate);
    return measured;
  }

  function assessmentEvidence(scope: ScopeRow, snapshot: SnapshotRow): AssessmentEvidence {
    return { network: scope.network, marketId: snapshot.marketId, dex: snapshot.dex, coin: snapshot.coin, displaySymbol: snapshot.displaySymbol, evidenceAsOf: snapshot.asOf };
  }

  function rememberAssessment(scope: ScopeRow, snapshot: SnapshotRow, payload: LabSnapshotPayload, assessment: LabAssessment): { row: ReturnType<LabStore["upsertAssessment"]> | null; error: string | null } {
    try {
      return {
        row: store.upsertAssessment({
          id: randomUUID(),
          analysisId: assessment.analysisId,
          scopeId: scope.id,
          snapshotId: snapshot.id,
          network: snapshot.network,
          marketId: snapshot.marketId,
          dex: snapshot.dex,
          coin: snapshot.coin,
          analysisState: assessment.analysisState,
          episodeBarOpen: assessment.identity.completed4hOpen,
          marketEvidenceHash: marketEvidenceHash(assessment, payload.candles4h),
          assessmentJson: canonicalJson(assessment),
          policyId: scope.policyId,
          schemaVersion: assessment.schemaVersion,
          createdAt: stamp(),
        }),
        error: null,
      };
    } catch (error) {
      return { row: null, error: error instanceof Error ? error.message : "assessment was not stored" };
    }
  }

  function recordAttempt(row: Parameters<LabStore["insertAttempt"]>[0]): boolean {
    try {
      store.insertAttempt(row);
      return true;
    } catch {
      return false;
    }
  }

  function campaignForSnapshot(scopeId: string, snapshotId: string): string | null {
    const events = store.listEvents(scopeId).filter((row) => row.kind === "PLAN_FACTS" && row.campaignId);
    for (let index = events.length - 1; index >= 0; index -= 1) {
      try {
        const parsed = JSON.parse(events[index].payloadJson) as { facts?: { snapshotId?: string } };
        if (parsed.facts?.snapshotId === snapshotId) return events[index].campaignId;
      } catch {
        continue;
      }
    }
    return null;
  }

  function evidenceTime(snapshot: SnapshotRow): Date {
    const parsed = snapshot.asOf === null ? Number.NaN : Date.parse(snapshot.asOf);
    if (!Number.isFinite(parsed)) throw new LabServiceError("snapshot evidence time is missing");
    return new Date(parsed);
  }

  function v2Geometry(scope: ScopeRow, proposal: PlannerProposal, snapshot: SnapshotRow): PlanGeometry {
    const payload = loadPayload(snapshot);
    if (payload.network !== scope.network || payload.marketId !== snapshot.marketId) {
      throw new LabServiceError("snapshot identity does not match the scope and market", 409, "identity");
    }
    if (scope.policyId !== LAB_POLICY_V3_ID) {
      const skeleton = buildOperatorSkeleton(payload, evidenceTime(snapshot));
      if (skeleton.status === "NO_STRUCTURE") throw new LabServiceError(skeleton.predicate);
      const conflict = executionConflict(proposal, skeleton.proposal);
      if (conflict) throw new LabServiceError(`proposal does not match the operator skeleton (${conflict})`);
      return geometryFor(scope, proposal, snapshot);
    }
    const assessed = assessLabMarket(payload, evidenceTime(snapshot), assessmentEvidence(scope, snapshot), { scopeId: scope.id, snapshotId: snapshot.id });
    const expected = buildTickerPlan(payload, assessed, evidenceTime(snapshot), snapshot.asOf).candidate?.proposal ?? null;
    if (!expected) throw new LabServiceError("no placement-ready deterministic candidate exists");
    const conflict = executionConflict(proposal, expected);
    if (conflict) throw new LabServiceError(`proposal does not match the versioned planning skeleton (${conflict})`);
    return geometryFor(scope, proposal, snapshot);
  }

  function writeFacts(scopeId: string, campaignId: string, geometry: PlanGeometry, binding: { planId: string; revision: number; proposalHash: string }) {
    const sealed = bindPlanFacts(geometry, binding);
    store.insertEvent({
      id: randomUUID(), scopeId, campaignId, kind: "PLAN_FACTS",
      payloadJson: canonicalJson(sealed), createdAt: stamp(),
    });
    store.assignSnapshotCampaign(scopeId, sealed.facts.snapshotId, campaignId);
    return sealed;
  }

  function sealedFacts(scope: ScopeRow, plan: { id: string; campaignId: string; revision: number; proposalHash: string }): { facts: PlanFacts; digest: string } | null {
    if (scope.policyId !== LAB_POLICY_V2_ID && scope.policyId !== LAB_POLICY_V3_ID) return null;
    const rows = store.listEvents(scope.id).filter((row) => row.kind === "PLAN_FACTS" && row.campaignId === plan.campaignId);
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const parsed = JSON.parse(rows[index].payloadJson) as { facts?: PlanFacts; digest?: string };
      if (!parsed.facts || typeof parsed.digest !== "string") continue;
      const sealed = { facts: parsed.facts, digest: parsed.digest };
      if (planFactsIntact(sealed, plan) && sealed.facts.policyId === scope.policyId && sealed.facts.snapshotDigest.length > 0) {
        const source = store.getSnapshot(sealed.facts.snapshotId);
        if (!source) throw new LabServiceError("sealed plan snapshot is missing", 409, "integrity");
        if (source.digest !== sealed.facts.snapshotDigest || source.scopeId !== scope.id) {
          throw new LabServiceError("plan facts do not match the bound snapshot", 409, "integrity");
        }
        return sealed;
      }
    }
    throw new LabServiceError("plan facts are missing or do not match this plan", 409, "integrity");
  }

  function planSnapshot(scope: ScopeRow, campaign: CampaignRow, plan: { id: string; campaignId: string; revision: number; proposalHash: string }): SnapshotRow | null {
    if (scope.policyId === LAB_POLICY_V2_ID || scope.policyId === LAB_POLICY_V3_ID) {
      const sealed = sealedFacts(scope, plan);
      if (!sealed) return null;
      const bound = store.getSnapshot(sealed.facts.snapshotId);
      if (!bound || bound.scopeId !== scope.id || bound.marketId !== campaign.marketId) return null;
      return bound;
    }
    const check = store.latestCheck(campaign.id);
    if (!check || check.planId !== plan.id) return null;
    const snapshot = store.getSnapshot(check.snapshotId);
    if (!snapshot || snapshot.scopeId !== scope.id || snapshot.marketId !== campaign.marketId) return null;
    return snapshot;
  }

  function evaluate(campaign: CampaignRow, proposal: PlannerProposal, snapshot: SnapshotRow, scope: ScopeRow, account: AccountStateRow, plan: { id: string; campaignId: string; revision: number; proposalHash: string }) {
    const payload = loadPayload(snapshot);
    if (snapshot.scopeId !== scope.id || snapshot.network !== scope.network || snapshot.marketId !== campaign.marketId || snapshot.dex !== campaign.dex || payload.marketId !== campaign.marketId || payload.network !== scope.network) {
      throw new LabServiceError("snapshot identity does not match the scope and market", 409, "identity");
    }
    const equity = equityFor(scope, account, payload);
    const flows = cashPosition(store.listCashflows(scope.id).map((row) => ({ kind: row.kind as CashflowKind, amount: row.amount })));
    const current = now();
    const tradingEquity = equity.tradingEquity ?? Number.NaN;
    const week = Number.isFinite(tradingEquity) ? rollWeekOpen(account.weekId, account.weekOpenTradingEquity, current, tradingEquity) : { week: account.weekId ?? "", equity: account.weekOpenTradingEquity ?? Number.NaN };
    const blockers = refreshBlockers({
      readErrors: payload.readErrors,
      mark: payload.mark,
      atr4h: payload.atr4h,
      szDecimals: payload.szDecimals,
      maxLeverage: payload.maxLeverage,
      regime: payload.regime,
      btcRegime: payload.btcRegime,
      relReturn7d: payload.relReturn7d,
      relReturn20d: payload.relReturn20d,
      tradingEquity: equity.tradingEquity,
      asOf: snapshot.asOf,
      equitySource: equity.equitySource,
      accountAsOf: snapshot.accountAsOf,
      addressConfigured: scope.mode === "live-read",
      orderCoverageComplete: payload.orderCoverageComplete,
      now: current,
    });
    const evidenceFresh = blockers.length === 0 && Number.isFinite(tradingEquity);
    const history = attemptsFor(scope.id, campaign.thesisId, campaign.id);
    const exposure = openRisks(scope.id, campaign.id);
    const sealed = sealedFacts(scope, plan);
    const macro = labMacroPermission(readMacro());
    let frozenRow: SnapshotRow | null = null;
    if (sealed) {
      frozenRow = planSnapshot(scope, campaign, plan);
      if (!frozenRow) throw new LabServiceError("sealed plan snapshot is missing", 409, "integrity");
    }
    if (!evidenceFresh) {
      return {
        assessment: freshnessAssessment(blockers),
        evidenceFresh,
        payload,
        week,
        weeklyUntil: null,
        breachWeek: account.weeklyBreachWeek,
        flows,
        macro,
        sealed,
      };
    }
    const atr = sealed ? sealed.facts.atr4h : payload.atr4h;
    const structure = sealed && frozenRow
      ? [
          ...measuredStructureReasons(scope.policyId, proposal, loadPayload(frozenRow), evidenceTime(frozenRow), scope, frozenRow),
          ...currentEligibilityErrors(proposal, {
            regime: payload.regime,
            btcRegime: payload.btcRegime,
            relReturn7d: payload.relReturn7d,
            relReturn20d: payload.relReturn20d,
            atr4h: payload.atr4h,
            mark: payload.mark,
            volumeRatio4h: payload.volumeRatio4h,
            oiStalled: payload.oiStalled,
            candles4h: payload.candles4h,
          }),
        ]
      : setupErrors(proposal, {
        regime: payload.regime,
        btcRegime: payload.btcRegime,
        relReturn7d: payload.relReturn7d,
        relReturn20d: payload.relReturn20d,
        atr4h: atr,
        mark: payload.mark,
        volumeRatio4h: payload.volumeRatio4h,
        oiStalled: payload.oiStalled,
        candles4h: payload.candles4h,
      });
    const extra = [...blockers, ...structure];
    if (sealed) {
      extra.push(...cancellationReasons(sealed.facts, { mark: payload.mark, candles: payload.candles4h, now: current }));
    }
    if (exposure.unknown) extra.push("reserved exposure is UNKNOWN");
    if (exposure.unclassifiedMaterial || classifyPerpTheme(campaign.coin, campaign.dex) === "UNCLASSIFIED") extra.push(LAB_THEME_CLASSIFICATION_INCOMPLETE);
    if (campaign.dex !== "") extra.push(LAB_STANDARD_PERPS_ONLY);
    if (macro.vetoNewRisk) extra.push(LAB_MACRO_VETO_REASON);
    const theme = classifyPerpTheme(campaign.coin, campaign.dex);
    const cooldown = evidenceFresh ? cooldownReasons({
      now: current,
      stopoutTimes: history.stopouts,
      weekOpenEquity: week.equity,
      tradingEquity,
      weeklyLockExisting: account.weeklyLockUntil ? new Date(account.weeklyLockUntil) : null,
      weeklyBreachWeek: account.weeklyBreachWeek,
      attempts: history.attempts,
      thesisId: campaign.thesisId,
      fresh: fresh4h(proposal.fresh_4h_signal, history.priorCandle, payload.candles4h.at(-1)?.timeMs ?? null),
      newDownside: 0,
    }) : { reasons: [], weeklyUntil: null, breachWeek: account.weeklyBreachWeek };
    extra.push(...cooldown.reasons);
    let assessment = assess({
      tradingEquity,
      protectedReserve: flows.reserve,
      externalPrincipal: flows.external,
      lockedMilestone: account.lockedMilestone,
      highWater: account.highWaterNav,
      protectionAckMilestone: account.protectionAckMilestone,
      latch: account.dayLatchDay && account.dayLatchFraction !== null && account.dayLatchDollarCeiling !== null ? { day: account.dayLatchDay, fraction: account.dayLatchFraction, dollarCeiling: account.dayLatchDollarCeiling } : null,
      now: current,
      completedCampaigns: completedCount(scope.id),
      openRisks: exposure.risks,
      theme,
      proposal,
      atr,
      szDecimals: payload.szDecimals,
      maxLeverage: payload.maxLeverage,
      makerFee: payload.makerFee,
      takerFee: payload.takerFee,
      extraReasons: extra,
      existingMargin: equity.margin,
      reserveActualRisk: scope.policyId === LAB_POLICY_V3_ID,
    });
    if (evidenceFresh && assessment.calculated && assessment.r0 !== null && history.attempts.length && assessment.r0 > 0) {
      const retry = cooldownReasons({
        now: current,
        stopoutTimes: [],
        weekOpenEquity: week.equity,
        tradingEquity,
        weeklyLockExisting: null,
        weeklyBreachWeek: cooldown.breachWeek,
        attempts: history.attempts,
        thesisId: campaign.thesisId,
        fresh: fresh4h(proposal.fresh_4h_signal, history.priorCandle, payload.candles4h.at(-1)?.timeMs ?? null),
        newDownside: assessment.r0,
      });
      const added = retry.reasons.filter((reason) => !assessment.reasons.includes(reason) && reason !== "weekly equity loss cooldown");
      if (added.length) {
        assessment = { ...assessment, allowed: false, reasons: [...assessment.reasons, ...added], quantities: [], displayedRungPrices: [], notionals: [], takeProfits: [], leverage: null, plannedLoss: 0, displayedPlannedLoss: 0, totalNotional: 0 };
      }
    }
    return { assessment, evidenceFresh, payload, week, weeklyUntil: cooldown.weeklyUntil, breachWeek: cooldown.breachWeek, flows, macro, sealed };
  }

  function persistAccount(account: AccountStateRow, evaluated: ReturnType<typeof evaluate>) {
    const milestoneState = evaluated.assessment.milestone;
    if (!evaluated.evidenceFresh || !evaluated.assessment.calculated || !milestoneState || evaluated.assessment.highWater === null || !evaluated.assessment.latch) return false;
    const milestone = milestoneState.milestone;
    const next = {
      ...account,
      highWaterNav: evaluated.assessment.highWater,
      lockedMilestone: milestone,
      dayLatchDay: evaluated.assessment.latch.day,
      dayLatchFraction: evaluated.assessment.latch.fraction,
      dayLatchDollarCeiling: evaluated.assessment.latch.dollarCeiling,
      weekId: evaluated.week.week,
      weekOpenTradingEquity: evaluated.week.equity,
      weeklyLockUntil: evaluated.weeklyUntil ? evaluated.weeklyUntil.toISOString() : account.weeklyLockUntil,
      weeklyBreachWeek: evaluated.breachWeek,
      revision: account.revision + 1,
      updatedAt: stamp(),
    };
    if (!store.updateAccount(next, account.revision)) throw new LabServiceError("account state changed; retry the check", 409, "conflict");
    if (milestone !== null && milestoneState.protectedFloor !== null && !store.listMilestones(account.scopeId).some((row) => row.milestone === milestone)) {
      store.insertMilestone({
        id: randomUUID(), scopeId: account.scopeId, milestone, lockedAt: stamp(),
        protectedFloor: milestoneState.protectedFloor,
        milestoneBasis: milestoneState.milestoneBasis,
        campaignNav: milestoneState.campaignNav,
      });
    }
    return true;
  }

  function previewTicketText(scope: ScopeRow, campaign: CampaignRow, proposal: PlannerProposal, evaluated: ReturnType<typeof evaluate>): string | null {
    const assessment = evaluated.assessment;
    if (!assessment.allowed || evaluated.payload.szDecimals === null || assessment.leverage === null || assessment.displayedStop === null) return null;
    return formatTicket({
      paper: scope.mode === "paper", network: scope.network, symbol: campaign.displaySymbol, marketId: campaign.marketId, dex: campaign.dex, side: proposal.side,
      leverage: assessment.leverage, quantities: assessment.quantities, prices: assessment.displayedRungPrices, stop: assessment.displayedStop,
      takeProfits: assessment.takeProfits, szDecimals: evaluated.payload.szDecimals, estimates: true,
      runnerRule: scope.policyId === LAB_POLICY_V3_ID ? "If still open at expiry, close the remaining filled size with a reduce-only order after checking the venue position." : RUNNER_EXIT_RULE,
    });
  }

  function ticketBody(assessment: Assessment) {
    return {
      leverage: assessment.leverage,
      quantities: assessment.quantities,
      prices: assessment.displayedRungPrices,
      stop: assessment.displayedStop,
      takeProfits: assessment.takeProfits,
      r0: assessment.r0,
      displayedPlannedLoss: assessment.displayedPlannedLoss,
      totalNotional: assessment.totalNotional,
      plannedLoss: assessment.plannedLoss,
    };
  }

  function violation(scopeId: string, campaignId: string | null, rule: string, command: string, detail: string) {
    store.insertViolation({ id: randomUUID(), scopeId, campaignId, rule, command, detail, createdAt: stamp() });
  }

  function applyPaperBook(scopeId: string, nextEquity: number) {
    if (!Number.isFinite(nextEquity)) throw new LabServiceError("paper equity is not finite");
    const account = store.getAccount(scopeId);
    if (!account) throw new LabServiceError("account state is missing", 404, "not_found");
    const flows = cashPosition(store.listCashflows(scopeId).map((row) => ({ kind: row.kind as CashflowKind, amount: row.amount })));
    const rolled = rollWeekOpen(account.weekId, account.weekOpenTradingEquity, now(), account.paperTradingEquity);
    const milestoneState = evaluateMilestones(nextEquity, flows.reserve, flows.external, account.lockedMilestone);
    const nav = milestoneState.campaignNav;
    const highWater = account.highWaterNav === null ? nav : Math.max(account.highWaterNav, nav);
    const weekly = weeklyLockUntil(
      rolled.equity,
      nextEquity,
      now(),
      account.weeklyLockUntil ? new Date(account.weeklyLockUntil) : null,
      account.weeklyBreachWeek,
    );
    const next = {
      ...account,
      paperTradingEquity: nextEquity,
      highWaterNav: highWater,
      lockedMilestone: milestoneState.milestone,
      weekId: rolled.week,
      weekOpenTradingEquity: rolled.equity,
      weeklyLockUntil: weekly.until ? weekly.until.toISOString() : account.weeklyLockUntil,
      weeklyBreachWeek: weekly.breachWeek,
      revision: account.revision + 1,
      updatedAt: stamp(),
    };
    if (!store.updateAccount(next, account.revision)) throw new LabServiceError("account state changed; retry", 409, "conflict");
    const milestone = milestoneState.milestone;
    if (milestone !== null && milestoneState.protectedFloor !== null && !store.listMilestones(scopeId).some((row) => row.milestone === milestone)) {
      store.insertMilestone({
        id: randomUUID(), scopeId, milestone, lockedAt: stamp(),
        protectedFloor: milestoneState.protectedFloor,
        milestoneBasis: milestoneState.milestoneBasis,
        campaignNav: milestoneState.campaignNav,
      });
    }
  }

  function addPaperEquity(scopeId: string, delta: number) {
    if (delta === 0) return;
    const account = store.getAccount(scopeId);
    if (!account) throw new LabServiceError("account state is missing", 404, "not_found");
    applyPaperBook(scopeId, account.paperTradingEquity + delta);
  }

  function marketCampaigns(scopeId: string, marketId: string): CampaignRow[] {
    return store.listCampaigns(scopeId).filter((row) => row.marketId === marketId);
  }

  function openCampaign(scopeId: string, marketId: string): CampaignRow | null {
    return marketCampaigns(scopeId, marketId).filter((row) => row.state === "DRAFT" || row.state === "VALIDATED").at(-1) ?? null;
  }

  function analysisBinding(scopeId: string, marketId: string) {
    const open = openCampaign(scopeId, marketId);
    const plan = open?.planId ? store.getPlan(open.planId) : null;
    return {
      campaignId: open?.id ?? null,
      campaignRevision: open?.revision ?? null,
      planId: open?.planId ?? null,
      planRevision: plan?.revision ?? null,
      existingIds: new Set(marketCampaigns(scopeId, marketId).map((row) => row.id)),
    };
  }

  function analysisMoved(scopeId: string, marketId: string, binding: ReturnType<typeof analysisBinding>): { campaignId: string | null } | null {
    if (binding.campaignId) {
      const current = store.getCampaign(binding.campaignId);
      const planRevision = current?.planId ? store.getPlan(current.planId)?.revision ?? null : null;
      const samePlan = current?.planId === binding.planId && planRevision === binding.planRevision;
      const editable = current?.state === "DRAFT" || current?.state === "VALIDATED";
      if (!current || !editable || current.revision !== binding.campaignRevision || !samePlan) return { campaignId: binding.campaignId };
    }
    const newcomer = marketCampaigns(scopeId, marketId).find((row) => !binding.existingIds.has(row.id));
    return newcomer ? { campaignId: newcomer.id } : null;
  }

  async function enrichProposal(scope: ScopeRow, snapshot: SnapshotRow, payload: LabSnapshotPayload, skeleton: Extract<ReturnType<typeof buildOperatorSkeleton>, { status: "STRUCTURE" }>) {
    const deterministic = skeleton.proposal;
    const enabled = deps.codexEnabled ?? process.env.CE_LAB_CODEX === "1";
    if (!enabled) return { proposal: deterministic, status: "DISABLED" as const, reason: "Codex enrichment is disabled", model: null, reasoningEffort: null, contextualNotes: null };
    const envelope = operatorEnvelope({
      scopeId: scope.id, network: scope.network, marketId: snapshot.marketId, dex: snapshot.dex, coin: snapshot.coin,
      snapshotId: snapshot.id, snapshotDigest: snapshot.digest, policyId: scope.policyId, policyDigest: scope.policyDigest, configDigest: scope.configDigest,
      triggerClose: new Date(skeleton.triggerCloseMs).toISOString(), measuredSwing: skeleton.measuredSwing, structuralRoomR: skeleton.structuralRoomR,
      theme: classifyPerpTheme(snapshot.coin, snapshot.dex), predicateIds: skeleton.predicateIds, proposal: deterministic,
    });
    const runner = deps.codexRun ?? runLabCodex;
    let result: LabCodexResult;
    try {
      result = await runner({ promptContext: canonicalJson({ envelope, claimCatalog: claimCatalog(envelope), mark: payload.mark, atr4h: payload.atr4h, funding: payload.funding, openInterest: payload.openInterest, regime: payload.regime, relReturn7d: payload.relReturn7d, relReturn20d: payload.relReturn20d }) });
    } catch (error) {
      return { proposal: deterministic, status: "UNAVAILABLE" as const, reason: error instanceof Error ? error.message : "Codex is unavailable", model: null, reasoningEffort: null, contextualNotes: null };
    }
    if (!result.ok) return { proposal: deterministic, status: result.status, reason: result.reason, model: null, reasoningEffort: null, contextualNotes: null };
    const verified = verifyModelOutput(envelope, result.output);
    if (!verified.ok) return { proposal: deterministic, status: "REJECTED" as const, reason: verified.code, model: null, reasoningEffort: null, contextualNotes: null };
    return {
      proposal: {
        ...deterministic,
        evidence_for: verified.qualitative.evidence_for,
        evidence_against: verified.qualitative.evidence_against,
        unknowns: verified.qualitative.unknowns.length ? verified.qualitative.unknowns : deterministic.unknowns,
        model_if_known: result.model,
      },
      status: "AVAILABLE" as const,
      reason: null,
      model: result.model,
      reasoningEffort: result.reasoningEffort,
      contextualNotes: verified.qualitative.contextual_notes,
    };
  }

  async function narrateAssessment(assessment: LabAssessment) {
    const deterministic = assessment.narrative;
    const enabled = deps.codexEnabled ?? process.env.CE_LAB_CODEX === "1";
    if (assessment.analysisState !== "DEVELOPING" && assessment.analysisState !== "NO_SETUP") {
      return { narrative: deterministic, status: "DISABLED" as const, reason: "narrative is only for an incomplete setup", invoked: false };
    }
    if (!enabled) return { narrative: deterministic, status: "DISABLED" as const, reason: "Codex enrichment is disabled", invoked: false };
    const envelope = narrativeEnvelope(assessment);
    const runner = deps.codexRun ?? runLabCodex;
    let result: LabCodexResult;
    try {
      result = await runner({
        promptContext: canonicalJson({ envelope, claimCatalog: claimCatalog(envelope), assessment }),
        prompt: LAB_NARRATIVE_PROMPT,
        schema: LAB_NARRATIVE_OUTPUT_SCHEMA,
      });
    } catch (error) {
      return { narrative: deterministic, status: "UNAVAILABLE" as const, reason: error instanceof Error ? error.message : "Codex is unavailable", invoked: true };
    }
    if (!result.ok) return { narrative: deterministic, status: result.status, reason: result.reason, invoked: true };
    const verified = verifyNarrative(envelope, result.output);
    if (!verified.ok) return { narrative: deterministic, status: "REJECTED" as const, reason: verified.code, invoked: true };
    return { narrative: { ...verified.narrative, source: "codex" as const }, status: "AVAILABLE" as const, reason: null, invoked: true, promptVersion: LAB_NARRATIVE_PROMPT_VERSION };
  }

  function evidenceIsStale(snapshot: SnapshotRow, scope: ScopeRow): boolean {
    const current = now().getTime();
    const asOf = snapshot.asOf === null ? Number.NaN : Date.parse(snapshot.asOf);
    const staleMs = LAB_POLICY.staleAccountSeconds * 1000;
    if (!Number.isFinite(asOf) || asOf > current || current - asOf > staleMs) return true;
    if (scope.mode === "live-read") {
      const accountStamp = snapshot.accountAsOf;
      const accountAsOf = accountStamp === null ? Number.NaN : Date.parse(accountStamp);
      return !Number.isFinite(accountAsOf) || accountAsOf > current || current - accountAsOf > staleMs;
    }
    return false;
  }

  function storedReduce(scopeId: string, campaignId: string, body: Record<string, unknown>) {
    const reportId = typeof body.reportId === "string" ? body.reportId.trim() : "";
    if (!reportId) return null;
    const existing = store.operatorReportByKey(scopeId, reportId);
    if (!existing) return null;
    const fraction = typeof body.reduceFraction === "number" && Number.isFinite(body.reduceFraction) ? body.reduceFraction : null;
    const pnl = typeof body.realizedPnl === "number" && Number.isFinite(body.realizedPnl) ? body.realizedPnl : null;
    const termsHash = fraction !== null && pnl !== null ? sha256Text(canonicalJson({ action: "reduce", reduceFraction: fraction, realizedPnl: pnl })) : "";
    if (existing.campaignId !== campaignId || existing.termsHash !== termsHash) {
      throw new LabServiceError("report identity was already used for different terms", 409, "conflict");
    }
    const stored = JSON.parse(existing.resultJson) as { ok: true; released: boolean; text: string };
    return { ...stored, idempotent: true as const, reportId };
  }

  function legalTransition(scopeId: string, campaign: CampaignRow, action: string): string | { error: LabServiceError } {
    try {
      return transition(campaign.state, action);
    } catch (error) {
      const illegal = error instanceof IllegalAction ? error : new IllegalAction("illegal_transition", "rejected");
      violation(scopeId, campaign.id, illegal.rule, action, illegal.detail);
      return { error: new LabServiceError(illegal.detail, 400, "violation") };
    }
  }

  function marketIdentity(dex: unknown, coin: unknown, marketId: unknown) {
    if (typeof dex !== "string" || typeof coin !== "string" || !coin.trim() || typeof marketId !== "string") throw new LabServiceError("market id, DEX, and coin do not match");
    const resolved = resolveLabMarket(dex, coin);
    if ("error" in resolved) throw new LabServiceError(resolved.error);
    if (resolved.marketId !== marketId) throw new LabServiceError("market id, DEX, and coin do not match");
    return resolved;
  }

  function scopeBook(scopeId: string) {
    const scope = store.getScope(scopeId);
    const account = store.getAccount(scopeId);
    const position = cashPosition(store.listCashflows(scopeId).map((row) => ({ kind: row.kind as CashflowKind, amount: row.amount })));
    const milestones = store.listMilestones(scopeId);
    const campaigns = store.listCampaigns(scopeId);
    const open = campaigns.filter((campaign) => campaign.reserved === 1 && RESERVED_STATES.has(campaign.state));
    const live = scope?.mode === "live-read";
    let tradingEquity: number | null = live ? null : account?.paperTradingEquity ?? null;
    let equityState: "paper" | "venue" | "unknown" | "stale" = live ? "unknown" : "paper";
    if (live && scope) {
      const venue = venueEquity(scope);
      tradingEquity = venue.equity;
      equityState = venue.state;
    }
    const reserve = live ? 0 : position.reserve;
    const external = live ? 0 : position.external;
    const locked = live ? null : account?.lockedMilestone ?? null;
    const milestoneState = tradingEquity === null ? null : evaluateMilestones(tradingEquity, reserve, external, locked);
    const floor = live ? null : milestoneState?.protectedFloor ?? milestones.find((row) => row.milestone === locked)?.protectedFloor ?? null;
    let bookRisk: number | null = 0;
    const byTheme = new Map<string, number>();
    for (const campaign of open) {
      if (campaign.authorizedR0 === null || bookRisk === null) {
        bookRisk = null;
        continue;
      }
      bookRisk += campaign.authorizedR0;
      byTheme.set(campaign.theme, (byTheme.get(campaign.theme) ?? 0) + campaign.authorizedR0);
    }
    let themeName: string | null = null;
    let themeRisk: number | null = bookRisk === null ? null : 0;
    if (themeRisk !== null) {
      for (const [theme, risk] of byTheme) {
        if (themeName === null || risk > themeRisk) {
          themeName = theme;
          themeRisk = risk;
        }
      }
    }
    const basis = milestoneState?.riskBasis ?? null;
    const stopouts = campaigns.flatMap((campaign) => campaign.exitReason === "stopout" && campaign.closedAt && campaign.actualNetPnl !== null && Number.isFinite(campaign.actualNetPnl) ? [new Date(campaign.closedAt)] : []);
    const stopoutUntil = stopoutLockUntil(stopouts, now());
    const weeklyUntil = account?.weeklyLockUntil ? new Date(account.weeklyLockUntil) : null;
    return {
      scopeId,
      equityState,
      tradingEquity,
      protectedReserve: live ? null : position.reserve,
      nav: tradingEquity === null || (live && equityState === "unknown") ? null : campaignNav(tradingEquity, live ? 0 : position.reserve),
      highWaterNav: live ? null : account?.highWaterNav ?? null,
      lockedMilestone: locked,
      protectedFloor: floor,
      openCampaigns: open.length,
      openSlots: Math.max(0, LAB_POLICY.maxCampaigns - open.length),
      maxCampaigns: LAB_POLICY.maxCampaigns,
      bookRisk,
      bookCap: basis === null ? null : basis * LAB_POLICY.maxTotalOpenRiskFraction,
      themeRisk,
      themeName,
      themeCap: basis === null ? null : basis * LAB_POLICY.maxCorrelatedThemeRiskFraction,
      weeklyLockUntil: weeklyUntil && weeklyUntil.getTime() > now().getTime() ? weeklyUntil.toISOString() : null,
      stopoutLockUntil: stopoutUntil ? stopoutUntil.toISOString() : null,
    };
  }

  function venueEquity(scope: ScopeRow): { equity: number | null; state: "venue" | "stale" | "unknown" } {
    const latest = store.latestSnapshot(scope.id);
    if (!latest) return { equity: null, state: "unknown" };
    let payload: LabSnapshotPayload;
    try {
      payload = loadPayload(latest);
    } catch {
      return { equity: null, state: "unknown" };
    }
    const equity = payload.tradingEquity;
    const identified = payload.equitySource === "venue" && payload.accountAddress === scope.accountAddress && typeof equity === "number" && Number.isFinite(equity);
    if (!identified || equity === null) return { equity: null, state: "unknown" };
    return { equity, state: evidenceIsStale(latest, scope) ? "stale" : "venue" };
  }

  const service = {
    load() {
      const scopes = store.listScopes();
      return {
        unavailable: false,
        policyId: LAB_POLICY_ID,
        policy: LAB_POLICY,
        liveArmBlocked: true,
        liveArmMessage: LIVE_ARM_BLOCK_MESSAGE,
        scopes,
        accounts: scopes.map((scope) => store.getAccount(scope.id)),
        campaigns: scopes.flatMap((scope) => store.listCampaigns(scope.id).map((campaign) => ({ ...campaign, planRevision: campaign.planId ? store.getPlan(campaign.planId)?.revision ?? null : null }))),
        snapshots: scopes.flatMap((scope) => store.listSnapshotSummaries(scope.id)),
        milestones: scopes.flatMap((scope) => store.listMilestones(scope.id)),
        books: scopes.map((scope) => scopeBook(scope.id)),
      };
    },

    createScope(input: unknown) {
      const body = object(input, ["mode", "network", "accountAddress", "policyId"]);
      const mode = body.mode === "paper" || body.mode === "live-read" ? body.mode : null;
      const network = body.network === "testnet" || body.network === "mainnet" ? body.network : null;
      if (!mode || !network) throw new LabServiceError("mode and network are required");
      if (mode === "paper" && body.accountAddress) throw new LabServiceError("paper scopes do not attach an account");
      if (mode === "live-read" && (typeof body.accountAddress !== "string" || !isHyperliquidAddress(body.accountAddress))) throw new LabServiceError("live-read requires the actual account address");
      const created = stamp();
      const policyId = mode === "paper"
        ? (body.policyId === LAB_POLICY_V2_ID || body.policyId === LAB_POLICY_V3_ID ? body.policyId : LAB_POLICY_V2_ID)
        : LAB_POLICY_ID;
      const digest = policyDigestFor(policyId);
      if (!digest) throw new LabServiceError("policy/config digest mismatch", 409, "integrity");
      const scope: ScopeRow = {
        id: randomUUID(), mode, network, accountAddress: mode === "live-read" ? normalizeHyperliquidAddress(String(body.accountAddress)) : null,
        policyId, policyDigest: digest, configDigest: digest, adoptionStatus: "unresolved", revision: 1, createdAt: created, updatedAt: created,
      };
      store.transaction(() => {
        store.insertScope(scope);
        store.insertAccount({ scopeId: scope.id, highWaterNav: null, lockedMilestone: null, dayLatchDay: null, dayLatchFraction: null, dayLatchDollarCeiling: null, weekId: isoWeek(now()), weekOpenTradingEquity: LAB_POLICY.dryRunTradingEquity, weeklyLockUntil: null, weeklyBreachWeek: null, protectionAckMilestone: null, humanRecovery: 0, paperTradingEquity: LAB_POLICY.dryRunTradingEquity, revision: 1, updatedAt: created });
      });
      return { scope, paper: mode === "paper", liveArmBlocked: mode === "live-read", liveArmMessage: LIVE_ARM_BLOCK_MESSAGE };
    },

    async takeSnapshot(input: unknown) {
      const body = object(input, ["scopeId", "marketId", "dex", "coin"]);
      const scope = requireScope(String(body.scopeId ?? ""));
      const { dex, coin, marketId } = marketIdentity(body.dex, body.coin, body.marketId);
      const current = now();
      let facts: LabMarketFacts;
      try {
        facts = await reader({ network: scope.network, mode: scope.mode, accountAddress: scope.accountAddress, marketId, dex, coin, now: current });
      } catch (error) {
        store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: null, kind: "SNAPSHOT_FAILED", payloadJson: canonicalJson({ error: error instanceof Error ? error.message : "read failed" }), createdAt: stamp() });
        throw new LabServiceError(error instanceof Error ? error.message : "market read failed", 502, "read_failed");
      }
      if (scope.mode === "live-read" && facts.equitySource !== "venue") facts.tradingEquity = null;
      const samples = store.listOi(scope.network, marketId).map((row) => ({ atMs: Date.parse(row.sampledAt), oi: row.oi }));
      if (facts.openInterest !== null && Number.isFinite(facts.openInterest)) samples.push({ atMs: current.getTime(), oi: facts.openInterest });
      const equitySource = scope.mode === "paper" ? "paper" as const : facts.equitySource;
      const tradingEquity = scope.mode === "paper" ? store.getAccount(scope.id)?.paperTradingEquity ?? null : facts.tradingEquity;
      const payload = assembleLabSnapshot({ facts, oiSamples: samples, now: current, network: scope.network, marketId, dex, coin, displaySymbol: labDisplaySymbol(coin), accountAddress: scope.accountAddress, equitySource, tradingEquity });
      const payloadJson = canonicalJson(payload);
      const row: SnapshotRow = {
        id: randomUUID(), scopeId: scope.id, network: scope.network, marketId, dex, coin, displaySymbol: labDisplaySymbol(coin),
        asOf: current.toISOString(), accountAsOf: scope.mode === "live-read" ? facts.accountAsOf : null,
        payloadJson, coverageJson: canonicalJson(facts.orderCoverage), digest: sha256Text(payloadJson), createdAt: current.toISOString(),
      };
      store.transaction(() => {
        store.insertSnapshot(row);
        if (facts.openInterest !== null && Number.isFinite(facts.openInterest)) {
          store.insertOi({ id: randomUUID(), scopeId: scope.id, network: scope.network, marketId, dex, oi: facts.openInterest, sampledAt: current.toISOString() });
        }
      });
      const assessment = assessLabMarket(payload, current, { network: scope.network, marketId, dex, coin, displaySymbol: labDisplaySymbol(coin), evidenceAsOf: row.asOf }, { scopeId: scope.id, snapshotId: row.id });
      const levels = scope.policyId === LAB_POLICY_V2_ID ? buildOperatorSkeleton(payload, current)
        : scope.policyId === LAB_POLICY_V3_ID ? buildTickerPlan(payload, assessment, current, row.asOf) : readLabLevels(payload, current);
      const remembered = rememberAssessment(scope, row, payload, assessment);
      return { snapshotId: row.id, asOf: row.asOf, accountAsOf: row.accountAsOf, digest: row.digest, readErrors: payload.readErrors, oiStalled: payload.oiStalled, regime: payload.regime, equitySource: payload.equitySource, network: scope.network, paper: scope.mode === "paper", requests: facts.requests, levels, assessment, researchPersistence: remembered.error ? "unavailable" as const : "stored" as const, researchReason: remembered.error };
    },

    createPlan(input: unknown) {
      const body = object(input, ["scopeId", "marketId", "dex", "coin", "proposal", "snapshotId"]);
      const scope = requireScope(String(body.scopeId ?? ""));
      const { dex, coin, marketId, displaySymbol } = marketIdentity(body.dex, body.coin, body.marketId);
      const proposal = parseProposal(body.proposal);
      if (proposal.symbol !== displaySymbol) throw new LabServiceError("proposal symbol is the display symbol; the market id is stored separately");
      const errors = ingestErrors(proposal, now());
      if (errors.length) throw new LabServiceError(errors.join("; "));
      const snapshot = boundSnapshot(scope, marketId, body.snapshotId);
      const geometry = snapshot ? v2Geometry(scope, proposal, snapshot) : null;
      const created = stamp();
      const campaignId = randomUUID();
      const planId = randomUUID();
      const proposalJson = canonicalJson(proposal);
      const proposalHash = sha256Text(proposalJson);
      store.transaction(() => {
        store.insertCampaign({
          id: campaignId, scopeId: scope.id, state: "DRAFT", symbol: proposal.symbol, marketId, dex, coin, displaySymbol: labDisplaySymbol(coin),
          side: proposal.side, setup: proposal.setup, thesisId: thesisId(proposal, scope.policyId), thesis: proposal.thesis, theme: classifyPerpTheme(coin, dex),
          provider: proposal.provider, revision: 1, createdAt: created, armedAt: null, closedAt: null, planId, authorizedR0: null, stopPrice: null,
          quantity: null, exitReason: null, signalCandleMs: null, actualNetPnl: null, appliedNetPnl: null, reserved: 0, paper: scope.mode === "paper" ? 1 : 0, operatorReportedStop: null,
        });
        store.insertPlan({ id: planId, campaignId, scopeId: scope.id, revision: 1, proposalJson, proposalHash, createdAt: created });
        if (geometry) writeFacts(scope.id, campaignId, geometry, { planId, revision: 1, proposalHash });
        store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId, kind: "DRAFT", payloadJson: canonicalJson({ planId }), createdAt: created });
      });
      return { campaignId, planId, state: "DRAFT", decision: proposal.decision, paper: scope.mode === "paper" };
    },

    revisePlan(campaignId: string, input: unknown) {
      const body = object(input, ["proposal", "snapshotId"]);
      const result = store.transaction(() => {
        const campaign = requireCampaign(campaignId);
        if (campaign.state !== "DRAFT" && campaign.state !== "VALIDATED") {
          const message = `cannot edit a ${campaign.state} plan`;
          violation(campaign.scopeId, campaign.id, "locked_plan", "edit", message);
          return { error: new LabServiceError(message, 409, "locked_plan") };
        }
        const proposal = parseProposal(body.proposal);
        if (proposal.symbol !== campaign.displaySymbol) throw new LabServiceError("proposal symbol does not match the campaign display symbol");
        const errors = ingestErrors(proposal, now());
        if (errors.length) throw new LabServiceError(errors.join("; "));
        const scope = requireScope(campaign.scopeId);
        const snapshot = boundSnapshot(scope, campaign.marketId, body.snapshotId);
        const geometry = snapshot ? v2Geometry(scope, proposal, snapshot) : null;
        const latest = store.latestPlan(campaign.id);
        const proposalJson = canonicalJson(proposal);
        const plan = { id: randomUUID(), campaignId: campaign.id, scopeId: campaign.scopeId, revision: (latest?.revision ?? 0) + 1, proposalJson, proposalHash: sha256Text(proposalJson), createdAt: stamp() };
        store.insertPlan(plan);
        if (geometry) writeFacts(scope.id, campaign.id, geometry, { planId: plan.id, revision: plan.revision, proposalHash: plan.proposalHash });
        store.invalidateChecks(campaign.id);
        const next = {
          ...campaign, state: "DRAFT", planId: plan.id, revision: campaign.revision + 1,
          side: proposal.side, setup: proposal.setup, thesisId: thesisId(proposal, scope.policyId), thesis: proposal.thesis, theme: classifyPerpTheme(campaign.coin, campaign.dex), provider: proposal.provider,
        };
        if (!store.updateCampaign(next, campaign.revision)) throw new LabServiceError("campaign changed; retry the edit", 409, "conflict");
        return { error: null, campaignId: campaign.id, planId: plan.id, revision: plan.revision, state: "DRAFT" as const };
      });
      if (result.error) throw result.error;
      return result;
    },

    check(campaignId: string, input: unknown) {
      const body = object(input, ["snapshotId"]);
      const snapshotId = typeof body.snapshotId === "string" ? body.snapshotId : "";
      const checked = store.transaction(() => {
        const campaign = requireCampaign(campaignId);
        const scope = requireScope(campaign.scopeId);
        const account = store.getAccount(scope.id);
        const plan = store.latestPlan(campaign.id);
        const snapshot = store.getSnapshot(snapshotId);
        if (!account || !plan || !snapshot) throw new LabServiceError("snapshot, plan, or account state is missing", 404, "not_found");
        if (sha256Text(plan.proposalJson) !== plan.proposalHash) {
          violation(scope.id, campaign.id, "locked_plan", "check", "proposal hash mismatch");
          const halted = { ...campaign, state: "HALTED", reserved: campaign.reserved === 1 || campaign.state === "ARMED" ? 1 : campaign.reserved, revision: campaign.revision + 1 };
          if (!store.updateCampaign(halted, campaign.revision)) throw new LabServiceError("campaign changed; retry the check", 409, "conflict");
          return { error: new LabServiceError("proposal hash mismatch", 409, "integrity") };
        }
        const proposal = parseProposal(JSON.parse(plan.proposalJson));
        const evaluated = evaluate(campaign, proposal, snapshot, scope, account, plan);
        const preview = ticketBody(evaluated.assessment);
        const previewJson = canonicalJson(preview);
        const ticketText = previewTicketText(scope, campaign, proposal, evaluated);
        store.invalidateChecks(campaign.id);
        const checkId = randomUUID();
        store.insertCheck({
          id: checkId, planId: plan.id, campaignId: campaign.id, scopeId: scope.id, snapshotId: snapshot.id, planRevision: plan.revision,
          assessmentJson: canonicalJson({ ...evaluated.assessment, planFactsDigest: evaluated.sealed?.digest ?? null }), ticketPreviewJson: previewJson, ticketDigest: sha256Text(previewJson),
          policyDigest: scope.policyDigest, configDigest: scope.configDigest, snapshotDigest: snapshot.digest,
          allowed: evaluated.assessment.allowed ? 1 : 0, persistedAccount: 0, valid: 1, createdAt: stamp(),
        });
        if (campaign.state === "DRAFT" || campaign.state === "VALIDATED") {
          const state = evaluated.assessment.allowed ? "VALIDATED" : "DRAFT";
          if (state !== campaign.state) {
            const next = { ...campaign, state, revision: campaign.revision + 1 };
            if (!store.updateCampaign(next, campaign.revision)) throw new LabServiceError("campaign changed; retry the check", 409, "conflict");
          }
        }
        const view = decisionView({ assessment: evaluated.assessment, proposal, snapshot, planRevision: plan.revision, campaign, scope, macroPermission: evaluated.macro.permission });
        return { error: null, checkId, allowed: evaluated.assessment.allowed, reasons: evaluated.assessment.reasons, ticket: preview, ticketText, ticketDigest: sha256Text(previewJson), persistedAccount: false, paper: scope.mode === "paper", liveArmBlocked: scope.mode === "live-read", assessment: { ...publicAssessment(evaluated.assessment, evaluated.macro.permission), completedCampaigns: completedCount(scope.id) }, view };
      });
      if (checked.error) throw checked.error;
      return checked;
    },

    async arm(campaignId: string, input: unknown) {
      const body = object(input, ["checkId", "confirmation", "idempotencyKey", "acknowledged"]);
      const checkId = typeof body.checkId === "string" ? body.checkId : "";
      const confirmation = typeof body.confirmation === "string" ? body.confirmation : "";
      const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
      if (!checkId || !confirmation || !idempotencyKey) throw new LabServiceError("check id, confirmation, and idempotency key are required");
      const existingCampaign = requireCampaign(campaignId);
      const scope = requireScope(existingCampaign.scopeId);
      if (scope.mode !== "paper") throw new LabServiceError(LIVE_ARM_BLOCK_MESSAGE, 403, "live_arm_blocked");
      if (body.acknowledged !== true) throw new LabServiceError("read the displayed ticket and confirm it before ARM");
      const existingReceipt = store.receiptByKey(scope.id, idempotencyKey);
      if (existingReceipt) {
        if (existingReceipt.campaignId === campaignId && existingReceipt.checkId === checkId && existingReceipt.confirmation === confirmation) {
          return { idempotent: true, receiptId: existingReceipt.id, ticketText: existingReceipt.ticketText, receiptHash: existingReceipt.receiptHash };
        }
        throw new LabServiceError("idempotency key was already used for different terms", 409, "conflict");
      }
      if (scope.policyId === LAB_POLICY_V3_ID) {
        throw new LabServiceError("Top-of-book evidence is required before a v3 resting ticket can be armed", 409, "placement_recheck_required");
      }
      if (scope.policyId === LAB_POLICY_V2_ID || scope.policyId === LAB_POLICY_V3_ID) {
        const preview = store.getCheck(checkId);
        const account = store.getAccount(scope.id);
        const bound = preview ? store.getSnapshot(preview.snapshotId) : null;
        if (preview && account && bound && preview.valid === 1 && preview.campaignId === campaignId && evidenceIsStale(bound, scope)) {
          const snap = await service.takeSnapshot({ scopeId: scope.id, marketId: existingCampaign.marketId, dex: existingCampaign.dex, coin: existingCampaign.coin });
          const checked = service.check(campaignId, { snapshotId: snap.snapshotId });
          return { refreshed: true, idempotent: false, submitted: false, confirmationRequired: true, ...checked };
        }
      }
      return store.transaction(() => {
        const campaign = requireCampaign(campaignId);
        const account = store.getAccount(scope.id);
        const plan = store.latestPlan(campaign.id);
        const check = store.getCheck(checkId);
        const prior = store.receiptByKey(scope.id, idempotencyKey);
        if (!account || !plan || !check || check.campaignId !== campaign.id || check.valid !== 1 || check.planId !== plan.id) throw new LabServiceError("confirmation does not match the current check", 409, "conflict");
        const snapshot = store.getSnapshot(check.snapshotId);
        if (!snapshot) throw new LabServiceError("snapshot is missing", 404, "not_found");
        if (prior) {
          if (prior.checkId === check.id && prior.confirmation === confirmation) return { idempotent: true, receiptId: prior.id, ticketText: prior.ticketText, receiptHash: prior.receiptHash };
          throw new LabServiceError("idempotency key was already used for different terms", 409, "conflict");
        }
        const proposal = parseProposal(JSON.parse(plan.proposalJson));
        const evaluated = evaluate(campaign, proposal, snapshot, scope, account, plan);
        const recordedDigest = (JSON.parse(check.assessmentJson) as { planFactsDigest?: string | null }).planFactsDigest ?? null;
        if ((scope.policyId === LAB_POLICY_V2_ID || scope.policyId === LAB_POLICY_V3_ID) && (!evaluated.sealed || recordedDigest !== evaluated.sealed.digest)) {
          throw new LabServiceError("plan facts do not match this plan", 409, "integrity");
        }
        const previewJson = canonicalJson(ticketBody(evaluated.assessment));
        const ticketDigest = sha256Text(previewJson);
        if (confirmation !== check.ticketDigest) throw new LabServiceError("confirmation does not match the displayed ticket", 409, "conflict");
        if (campaign.dex !== "" || evaluated.assessment.reasons.includes(LAB_STANDARD_PERPS_ONLY)) throw new LabServiceError(LAB_STANDARD_PERPS_ONLY, 409, "universe");
        if (evaluated.assessment.reasons.includes(LAB_THEME_CLASSIFICATION_INCOMPLETE)) throw new LabServiceError(LAB_THEME_CLASSIFICATION_INCOMPLETE, 409, "theme");
        if (evaluated.assessment.reasons.includes(LAB_MACRO_VETO_REASON)) throw new LabServiceError(LAB_MACRO_VETO_REASON, 409, "macro");
        if (ticketDigest !== check.ticketDigest || !evaluated.assessment.allowed || !evaluated.evidenceFresh || evaluated.payload.szDecimals === null || evaluated.assessment.leverage === null || evaluated.assessment.displayedStop === null) {
          throw new LabServiceError("terms changed; run another check and confirm the new ticket", 409, "conflict", { reasons: evaluated.assessment.reasons });
        }
        const ticketText = formatTicket({
          paper: true, network: scope.network, symbol: campaign.displaySymbol, marketId: campaign.marketId, dex: campaign.dex, side: proposal.side,
          leverage: evaluated.assessment.leverage, quantities: evaluated.assessment.quantities, prices: evaluated.assessment.displayedRungPrices,
          stop: evaluated.assessment.displayedStop, takeProfits: evaluated.assessment.takeProfits, szDecimals: evaluated.payload.szDecimals, estimates: true,
        });
        const envelope = {
          serializerVersion: evaluated.sealed ? ARM_FACTS_SERIALIZER_VERSION : ARM_SERIALIZER_VERSION,
          proposalHash: plan.proposalHash,
          planFactsDigest: evaluated.sealed?.digest ?? null,
          proposal,
          scope: { id: scope.id, mode: scope.mode, network: scope.network, accountAddress: scope.accountAddress },
          market: { marketId: campaign.marketId, dex: campaign.dex, coin: campaign.coin, displaySymbol: campaign.displaySymbol },
          policyId: scope.policyId, policyDigest: scope.policyDigest, configDigest: scope.configDigest,
          snapshotId: snapshot.id, snapshotDigest: snapshot.digest,
          ticket: JSON.parse(previewJson) as unknown,
          ticketText,
          assessment: { allowed: true, reasons: evaluated.assessment.reasons, r0: evaluated.assessment.r0, riskFraction: evaluated.assessment.riskFraction, bookRisk: evaluated.assessment.bookRisk, themeRisk: evaluated.assessment.themeRisk, leverage: evaluated.assessment.leverage, liquidationMultiple: evaluated.assessment.liquidationMultiple, fundingReview: evaluated.assessment.fundingReview, macroPermission: evaluated.macro.permission },
        };
        const canonicalBytes = canonicalJson(envelope);
        const hash = sha256Text(canonicalBytes);
        if (campaign.state === "ARMED" || campaign.state === "MANAGING" || campaign.state === "HALTED") throw new LabServiceError("campaign is already locked", 409, "conflict");
        persistAccount(account, evaluated);
        const receiptId = randomUUID();
        store.insertReceipt({
          id: receiptId, planId: plan.id, checkId: check.id, campaignId: campaign.id, scopeId: scope.id, snapshotId: snapshot.id,
          proposalHash: plan.proposalHash, receiptHash: hash, canonicalBytes, serializerVersion: envelope.serializerVersion,
          ticketJson: previewJson, ticketText, confirmation, idempotencyKey, createdAt: stamp(),
        });
        const armed = {
          ...campaign, state: transition(campaign.state === "DRAFT" ? transition("DRAFT", "validate") : campaign.state, "arm"), revision: campaign.revision + 1,
          armedAt: stamp(), planId: plan.id, authorizedR0: evaluated.assessment.r0, stopPrice: evaluated.assessment.displayedStop, quantity: evaluated.assessment.quantities.reduce((sum, qty) => sum + qty, 0),
          signalCandleMs: evaluated.sealed?.facts.triggerOpenMs ?? evaluated.payload.candles4h.at(-1)?.timeMs ?? null, reserved: 1,
        };
        if (!store.updateCampaign(armed, campaign.revision)) throw new LabServiceError("campaign changed; retry ARM", 409, "conflict");
        store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: campaign.id, kind: "ARM", payloadJson: canonicalJson({ receiptId, hash, submitted: false, paper: true, macroPermission: evaluated.macro.permission }), createdAt: stamp() });
        return { idempotent: false, receiptId, receiptHash: hash, ticketText, submitted: false, paper: true };
      });
    },

    ticket(campaignId: string) {
      const campaign = requireCampaign(campaignId);
      const receipt = store.receiptForCampaign(campaign.id);
      if (!receipt) throw new LabServiceError("no locked ticket", 404, "not_found");
      const envelope = verifiedEnvelope(receipt);
      if (!envelope) {
        violation(campaign.scopeId, campaign.id, "integrity", "ticket", "receipt hash mismatch");
        throw new LabServiceError("stored receipt failed tamper detection", 409, "integrity");
      }
      const plan = store.latestPlan(campaign.id);
      return {
        ticketText: envelope.ticketText, receiptHash: receipt.receiptHash, proposalHash: receipt.proposalHash, serializerVersion: receipt.serializerVersion,
        paper: campaign.paper === 1, submitted: false, campaignId: campaign.id, scopeId: campaign.scopeId, snapshotId: receipt.snapshotId,
        marketId: campaign.marketId, planRevision: plan?.revision ?? null,
      };
    },

    act(campaignId: string, input: unknown) {
      const body = object(input, ["action", "phase", "reduceFraction", "newStop", "realizedPnl", "outcome", "reportId"]);
      const action = typeof body.action === "string" ? body.action : "";
      const phase = body.phase === "operator-report" ? "operator-report" : body.phase === undefined || body.phase === "instruction" ? "instruction" : null;
      if (!phase) throw new LabServiceError("phase must be instruction or operator-report");
      const acted = store.transaction(() => {
        const campaign = requireCampaign(campaignId);
        const scope = requireScope(campaign.scopeId);
        if (!["cancel", "reduce", "close", "tighten"].includes(action)) {
          violation(scope.id, campaign.id, "illegal_command", action || "unknown", "only cancel, reduce, close, and tighten are accepted");
          return { error: new LabServiceError("only cancel, reduce, close, and tighten are accepted", 400, "violation") };
        }
        const plan = store.latestPlan(campaign.id);
        const proposal = plan ? parseProposal(JSON.parse(plan.proposalJson)) : null;
        const entry = proposal?.entry_rungs[0]?.price ?? null;
        if (action === "tighten") {
          const nextStop = typeof body.newStop === "number" && Number.isFinite(body.newStop) ? body.newStop : null;
          const currentStop = campaign.operatorReportedStop ?? campaign.stopPrice;
          if (nextStop === null || currentStop === null || entry === null) {
            violation(scope.id, campaign.id, "widen_stop", "tighten", "tighten requires a finite stop on the loss side of entry");
            return { error: new LabServiceError("tighten requires a finite stop on the loss side of entry", 400, "violation") };
          }
          try {
            assertTighterStop(campaign.side, currentStop, nextStop, entry);
          } catch (error) {
            const illegal = error instanceof IllegalAction ? error : new IllegalAction("widen_stop", "rejected");
            violation(scope.id, campaign.id, illegal.rule, "tighten", illegal.detail);
            return { error: new LabServiceError(illegal.detail, 400, "violation") };
          }
        }
        if (phase === "instruction") {
          const text = emergencyInstruction(action, action === "tighten" ? `Proposed stop ${String(body.newStop)}. The locked receipt was not changed.` : "Reduce-only. Do not add size.");
          store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: campaign.id, kind: "INSTRUCTION", payloadJson: canonicalJson({ action, phase, text }), createdAt: stamp() });
          return { ok: true, released: false, text, paper: scope.mode === "paper" };
        }
        if (scope.mode !== "paper") {
          store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: campaign.id, kind: "OPERATOR_STATEMENT", payloadJson: canonicalJson({ action, realizedPnl: body.realizedPnl ?? null }), createdAt: stamp() });
          return { ok: true, released: false, text: "Recorded as an operator statement. Live completion does not release reserved risk until a completion standard is adopted." };
        }
        if (action === "reduce") {
          const replay = storedReduce(scope.id, campaign.id, body);
          if (replay) return replay;
        }
        const exitReason = body.outcome === "stopped" ? "stopout" : "simulated_close";
        if (campaign.state === "CLOSED" || campaign.state === "CANCELLED") {
          const sameClose = action === "close" && campaign.state === "CLOSED" && campaign.exitReason === exitReason && campaign.actualNetPnl === body.realizedPnl;
          const sameCancel = action === "cancel" && body.outcome === "unfilled" && campaign.state === "CANCELLED" && campaign.exitReason === "cancel";
          if (sameClose || sameCancel) return { ok: true, idempotent: true, released: campaign.reserved === 0, text: "Duplicate paper report ignored. The recorded outcome was not changed." };
          violation(scope.id, campaign.id, "immutable_outcome", action, "terminal outcome is immutable");
          return { error: new LabServiceError("terminal outcome is immutable", 409, "immutable") };
        }
        if (action === "cancel" && body.outcome === "unfilled") {
          const nextState = legalTransition(scope.id, campaign, "cancel");
          if (typeof nextState !== "string") return nextState;
          if (nextState !== "CANCELLED") return { error: new LabServiceError(`${action} is not a completion from ${campaign.state}`, 400, "violation") };
          const next = { ...campaign, state: nextState, revision: campaign.revision + 1, reserved: 0, exitReason: "cancel", closedAt: stamp() };
          if (!store.updateCampaign(next, campaign.revision)) throw new LabServiceError("campaign changed", 409, "conflict");
          store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: campaign.id, kind: "OPERATOR_REPORT", payloadJson: canonicalJson({ action, outcome: "unfilled", paper: true }), createdAt: stamp() });
          return { ok: true, idempotent: false, released: true, countedCompletion: false, text: "PAPER cancellation recorded. No venue order was sent." };
        }
        if (action === "close" || action === "reduce") {
          if (typeof body.realizedPnl !== "number" || !Number.isFinite(body.realizedPnl)) throw new LabServiceError("realized outcome UNKNOWN");
          const nextState = legalTransition(scope.id, campaign, action);
          if (typeof nextState !== "string") return nextState;
          if (action === "reduce") {
            const reportId = typeof body.reportId === "string" ? body.reportId.trim() : "";
            if (!reportId) throw new LabServiceError("paper reduce requires a report identity");
            const fraction = typeof body.reduceFraction === "number" ? body.reduceFraction : null;
            if (fraction === null || !(fraction > 0) || fraction > 1) return { error: new LabServiceError("reduce fraction must be greater than 0 and at most 1", 400, "violation") };
            const currentQty = campaign.quantity;
            const currentR0 = campaign.authorizedR0;
            if (currentQty === null || currentR0 === null || !(currentQty > 0)) return { error: new LabServiceError("remaining size is unknown", 400, "violation") };
            const applied = (campaign.appliedNetPnl ?? 0) + body.realizedPnl;
            addPaperEquity(scope.id, body.realizedPnl);
            const remaining = currentQty * (1 - fraction);
            const flattened = !(remaining > 1e-9);
            const quantity = flattened ? 0 : remaining;
            const authorizedR0 = flattened ? currentR0 : currentR0 * (1 - fraction);
            const termsHash = sha256Text(canonicalJson({ action: "reduce", reduceFraction: fraction, realizedPnl: body.realizedPnl }));
            const next = { ...campaign, state: nextState, revision: campaign.revision + 1, appliedNetPnl: applied, quantity, authorizedR0, reserved: 1 };
            if (!store.updateCampaign(next, campaign.revision)) throw new LabServiceError("campaign changed", 409, "conflict");
            const text = quantity > 1e-9
              ? "PAPER reduce recorded. Remaining size and reserved risk were reduced. A full simulated close still completes the campaign."
              : "PAPER reduce recorded. Remaining size is zero. Reserved risk stays until an explicit close.";
            const result = { ok: true as const, idempotent: false, released: false, reportId, text };
            store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: campaign.id, kind: "OPERATOR_REPORT", payloadJson: canonicalJson({ action, reportId, reduceFraction: fraction, quantity, authorizedR0, realizedPnl: body.realizedPnl, applied: body.realizedPnl, released: false }), createdAt: stamp() });
            store.insertOperatorReport({ id: randomUUID(), scopeId: scope.id, campaignId: campaign.id, reportId, termsHash, resultJson: canonicalJson(result), createdAt: stamp() });
            return result;
          }
          if (nextState !== "CLOSED") return { error: new LabServiceError(`${action} is not a completion from ${campaign.state}`, 400, "violation") };
          const applied = campaign.appliedNetPnl ?? 0;
          const delta = body.realizedPnl - applied;
          addPaperEquity(scope.id, delta);
          const next = { ...campaign, state: "CLOSED", revision: campaign.revision + 1, reserved: 0, exitReason, actualNetPnl: body.realizedPnl, appliedNetPnl: body.realizedPnl, closedAt: stamp() };
          if (!store.updateCampaign(next, campaign.revision)) throw new LabServiceError("campaign changed", 409, "conflict");
          store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: campaign.id, kind: "OPERATOR_REPORT", payloadJson: canonicalJson({ action, exitReason, realizedPnl: body.realizedPnl, appliedDelta: delta, paper: true }), createdAt: stamp() });
          return { ok: true, idempotent: false, released: true, countedCompletion: completionQualifies(next), paper: true, text: "PAPER completion recorded. This does not qualify a live scope." };
        }
        if (action === "tighten") {
          const nextState = legalTransition(scope.id, campaign, "tighten");
          if (typeof nextState !== "string") return nextState;
          const next = { ...campaign, state: nextState, operatorReportedStop: Number(body.newStop), revision: campaign.revision + 1 };
          if (!store.updateCampaign(next, campaign.revision)) throw new LabServiceError("campaign changed", 409, "conflict");
          store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: campaign.id, kind: "OPERATOR_REPORT", payloadJson: canonicalJson({ action, stop: body.newStop, receiptUnchanged: true }), createdAt: stamp() });
          return { ok: true, idempotent: false, released: false, text: "PAPER tighter stop recorded. The locked receipt was not rewritten." };
        }
        throw new LabServiceError("unsupported operator report");
      });
      if ("error" in acted && acted.error) throw acted.error;
      return acted;
    },

    cashflow(input: unknown) {
      const body = object(input, ["scopeId", "kind", "amount", "note"]);
      const scope = requireScope(String(body.scopeId ?? ""));
      const kind = typeof body.kind === "string" && CASHFLOW_KINDS.has(body.kind as CashflowKind) ? body.kind as CashflowKind : null;
      const amount = body.amount;
      if (!kind || typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) throw new LabServiceError("cashflow amount must be a positive finite number");
      if (scope.mode !== "paper") throw new LabServiceError("paper cashflows are not applied to a live account");
      const note = typeof body.note === "string" ? body.note : "";
      return store.transaction(() => {
        const account = store.getAccount(scope.id);
        if (!account) throw new LabServiceError("account state is missing", 404, "not_found");
        const existing = store.listCashflows(scope.id).map((row: CashflowRow) => ({ kind: row.kind as CashflowKind, amount: row.amount }));
        let nextEquity = account.paperTradingEquity;
        let nextPosition = cashPosition(existing);
        try {
          const position = cashPosition(existing);
          nextEquity = equityAfterCashflow(kind, amount, account.paperTradingEquity, position);
          nextPosition = cashPosition([...existing, { kind, amount }]);
          const beforeNav = account.paperTradingEquity + position.reserve;
          const afterNav = nextEquity + nextPosition.reserve;
          if ((kind === "reserve_transfer" || kind === "reserve_return") && Math.abs(afterNav - beforeNav) > 1e-6) throw new Error("reserve transfer did not conserve NAV");
        } catch (error) {
          throw new LabServiceError(error instanceof LabServiceError ? error.message : error instanceof Error ? error.message : "cashflow rejected");
        }
        const before = account.lockedMilestone;
        store.insertCashflow({ id: randomUUID(), scopeId: scope.id, kind, amount, note, createdAt: stamp() });
        applyPaperBook(scope.id, nextEquity);
        const saved = store.getAccount(scope.id);
        const after = saved?.lockedMilestone ?? null;
        const totals = cashPosition(store.listCashflows(scope.id).map((row: CashflowRow) => ({ kind: row.kind as CashflowKind, amount: row.amount })));
        return { ...totals, tradingEquity: nextEquity, nav: nextEquity + totals.reserve, lockedMilestone: after, milestoneUnchanged: before === after, sent: false };
      });
    },

    acknowledge(input: unknown) {
      const body = object(input, ["scopeId", "kind"]);
      const scope = requireScope(String(body.scopeId ?? ""));
      if (body.kind !== "protection" && body.kind !== "recovery") throw new LabServiceError("acknowledgement kind must be protection or recovery");
      return store.transaction(() => {
        const account = store.getAccount(scope.id);
        if (!account) throw new LabServiceError("account state is missing", 404, "not_found");
        if (body.kind === "protection") {
          if (account.lockedMilestone === null) throw new LabServiceError("no milestone is locked");
          const next = { ...account, protectionAckMilestone: account.lockedMilestone, revision: account.revision + 1, updatedAt: stamp() };
          if (!store.updateAccount(next, account.revision)) throw new LabServiceError("account state changed", 409, "conflict");
          store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: null, kind: "PROTECTION_ACK", payloadJson: canonicalJson({ milestone: account.lockedMilestone, sent: false }), createdAt: stamp() });
          return { ok: true, text: `Protection acknowledgement recorded for ${account.lockedMilestone}. No transfer was sent. The floor was not lowered.` };
        }
        const next = { ...account, humanRecovery: 1, revision: account.revision + 1, updatedAt: stamp() };
        if (!store.updateAccount(next, account.revision)) throw new LabServiceError("account state changed", 409, "conflict");
        store.insertEvent({ id: randomUUID(), scopeId: scope.id, campaignId: null, kind: "RECOVERY_ACK", payloadJson: canonicalJson({ restoresCapacity: false }), createdAt: stamp() });
        return { ok: true, text: "Recovery acknowledgement recorded. It does not lower the Lab protected capital floor or restore risk capacity." };
      });
    },

    review(input: unknown) {
      const review = parseManagerReview(input);
      const campaign = requireCampaign(review.campaign_id);
      store.insertEvent({ id: randomUUID(), scopeId: campaign.scopeId, campaignId: campaign.id, kind: "MANAGEMENT_REVIEW", payloadJson: canonicalJson(review), createdAt: stamp() });
      return { ok: true, executed: false, text: "Review stored. It was not executed and it did not change the locked ticket." };
    },

    journal(scopeId: string) {
      requireScope(scopeId);
      return { events: store.listEvents(scopeId) };
    },

    violations(scopeId: string) {
      requireScope(scopeId);
      return { violations: store.listViolations(scopeId) };
    },

    async collectShadow(input: unknown) {
      const body = object(input, ["scopeId", "snapshotId", "analysisId"]);
      const scope = requireScope(String(body.scopeId ?? ""));
      const snapshotId = typeof body.snapshotId === "string" ? body.snapshotId : "";
      const snapshot = store.getSnapshot(snapshotId);
      if (!snapshot || snapshot.scopeId !== scope.id) throw new LabServiceError("snapshot is missing", 404, "not_found");
      const payload = loadPayload(snapshot);
      const assessment = assessLabMarket(payload, evidenceTime(snapshot), assessmentEvidence(scope, snapshot), { scopeId: scope.id, snapshotId: snapshot.id });
      if (typeof body.analysisId === "string" && body.analysisId !== assessment.analysisId) {
        throw new LabServiceError("analysis identity does not match the snapshot", 409, "identity");
      }
      const stored = rememberAssessment(scope, snapshot, payload, assessment);
      const view = (collection: "captured" | "partially captured" | "unavailable", reason: string | null) => ({
        collection, reason, analysisId: assessment.analysisId, snapshotId: snapshot.id, influencedDecision: false as const,
      });
      const noteAttempt = (status: string, requestHash: string | null, error: string | null) => {
        const recorded = recordAttempt({ id: randomUUID(), scopeId: scope.id, snapshotId: snapshot.id, analysisId: assessment.analysisId, status, requestHash, error, collectedAt: stamp() });
        return recorded ? error : `${error ?? "collection failed"}. The attempt was not recorded.`;
      };
      if (!stored.row) return view("unavailable", noteAttempt("FAILED", null, stored.error));
      if (assessment.analysisState === "INSUFFICIENT") {
        return view("unavailable", noteAttempt("INSUFFICIENT", null, assessment.dataFailure ?? assessment.headline));
      }
      const projected = projectJevEvidence(assessment);
      const evidenceHash = marketEvidenceHash(assessment, payload.candles4h);
      const apiKey = deps.jevApiKey !== undefined ? deps.jevApiKey : process.env.TYPESAFE_API_KEY?.trim() || null;
      const collected = await collectJev({ apiKey, state: projected.state, questions: projected.questions, availability: projected.availability, timeoutMs: jevTimeoutMs, fetchImpl: deps.jevFetch });
      if (collected.status !== "COMPLETE" && collected.status !== "PARTIAL") {
        return view("unavailable", noteAttempt(collected.status, collected.requestHash, collected.error));
      }
      const candidate = assessment.closestSetup === "A" ? assessment.setupA : assessment.closestSetup === "B" ? assessment.setupB : null;
      const campaignId = campaignForSnapshot(scope.id, snapshot.id);
      const key = observationKey({
        scopeId: scope.id, marketEvidenceHash: evidenceHash, answers: collected.answers, questionIds: Object.keys(projected.questions),
        resolvedModel: collected.resolvedModel, policyId: scope.policyId, schemaVersion: assessment.schemaVersion,
      });
      let saved: ReturnType<LabStore["insertObservation"]>;
      try {
        saved = store.insertObservation({
          id: randomUUID(),
          observationKey: key,
          assessmentId: stored.row.id,
          analysisId: assessment.analysisId,
          snapshotId: snapshot.id,
          scopeId: scope.id,
          network: snapshot.network,
          marketId: snapshot.marketId,
          dex: snapshot.dex,
          coin: snapshot.coin,
          episodeBarOpen: assessment.identity.completed4hOpen,
          marketEvidenceHash: evidenceHash,
          requestHash: collected.requestHash,
          snapshotDigest: snapshot.digest,
          policyId: scope.policyId,
          policyDigest: scope.policyDigest,
          schemaVersion: assessment.schemaVersion,
          rubricVersion: JEV_RUBRIC_VERSION,
          requestedModel: collected.requestedModel,
          resolvedModel: collected.resolvedModel,
          analysisState: assessment.analysisState,
          candidateSetup: candidate?.setup ?? null,
          candidateSide: assessment.side,
          campaignId,
          outcomeJson: null,
          answersJson: canonicalJson(collected.answers),
          availabilityJson: canonicalJson(collected.availability),
          collectionStatus: collected.status,
          evidenceAsOf: snapshot.asOf,
          collectedAt: stamp(),
          responseJson: collected.responseJson,
          error: collected.error,
        });
      } catch (error) {
        return view("unavailable", noteAttempt("FAILED", collected.requestHash, error instanceof Error ? error.message : "observation was not stored"));
      }
      try {
        store.insertObservationLink({
          id: randomUUID(), observationId: saved.row.id, observationKey: saved.row.observationKey, scopeId: scope.id, snapshotId: snapshot.id,
          analysisId: assessment.analysisId, assessmentId: stored.row.id, campaignId, requestHash: collected.requestHash, collectedAt: stamp(),
        });
      } catch (error) {
        return view("unavailable", noteAttempt("FAILED", collected.requestHash, error instanceof Error ? error.message : "observation link was not stored"));
      }
      return view(collected.status === "COMPLETE" ? "captured" : "partially captured", collected.error);
    },

    research(scopeId: string) {
      requireScope(scopeId);
      const assessments = store.listAssessments(scopeId);
      const observations = store.listObservations(scopeId);
      const seen = new Set(assessments.map((row) => row.analysisId));
      for (const observation of observations) {
        if (seen.has(observation.analysisId)) continue;
        const linked = store.getAssessmentByAnalysisId(observation.analysisId);
        if (!linked) continue;
        seen.add(linked.analysisId);
        assessments.push(linked);
      }
      return {
        samplingRule: JEV_SAMPLING_RULE,
        futureEvaluation: JEV_FUTURE_EVALUATION,
        assessments,
        observations,
        links: store.listObservationLinks(scopeId),
        attempts: store.listAttempts(scopeId),
      };
    },

    async analyze(input: unknown) {
      const body = object(input, ["scopeId", "snapshotId", "coin"]);
      const scope = requireScope(String(body.scopeId ?? ""));
      const snapshotId = typeof body.snapshotId === "string" ? body.snapshotId : "";
      const coin = typeof body.coin === "string" ? body.coin.trim().toUpperCase() : "";
      const snapshot = store.getSnapshot(snapshotId);
      if (!snapshot || snapshot.scopeId !== scope.id || snapshot.coin !== coin) throw new LabServiceError("snapshot identity does not match the scope and market", 409, "identity");
      const payload = loadPayload(snapshot);
      if (payload.network !== scope.network || payload.marketId !== snapshot.marketId || payload.coin !== snapshot.coin) {
        throw new LabServiceError("snapshot identity does not match the scope and market", 409, "identity");
      }
      const assessed = assessLabMarket(payload, evidenceTime(snapshot), assessmentEvidence(scope, snapshot), { scopeId: scope.id, snapshotId: snapshot.id });
      const remembered = rememberAssessment(scope, snapshot, payload, assessed);
      const researchPersistence = remembered.error ? "unavailable" as const : "stored" as const;
      if (assessed.analysisState === "INSUFFICIENT") {
        return { status: "INSUFFICIENT", analysisState: assessed.analysisState, assessment: assessed, saved: false, codexInvoked: false, researchPersistence, researchReason: remembered.error };
      }
      if (assessed.analysisState === "ACTIONABLE" && scope.policyId !== LAB_POLICY_V2_ID && scope.policyId !== LAB_POLICY_V3_ID) {
        throw new LabServiceError("operator analysis requires 1000x-lab-operator-v2");
      }
      if (scope.policyId === LAB_POLICY_V3_ID) {
        const planning = buildTickerPlan(payload, assessed, evidenceTime(snapshot), snapshot.asOf);
        if (planning.candidate?.proposal) {
          const binding = analysisBinding(scope.id, snapshot.marketId);
          const persisted = store.transaction(() => {
            const late = analysisMoved(scope.id, snapshot.marketId, binding);
            if (late) return { status: "LATE" as const, saved: false as const, campaignId: late.campaignId, planId: null, check: undefined };
            const saved = binding.campaignId
              ? service.revisePlan(binding.campaignId, { proposal: planning.candidate!.proposal, snapshotId: snapshot.id })
              : service.createPlan({ scopeId: scope.id, marketId: snapshot.marketId, dex: snapshot.dex, coin: snapshot.coin, proposal: planning.candidate!.proposal, snapshotId: snapshot.id });
            return { status: "SAVED" as const, saved: true as const, campaignId: saved.campaignId, planId: saved.planId, check: service.check(saved.campaignId, { snapshotId: snapshot.id }) };
          });
          return { ...persisted, analysisState: assessed.analysisState, assessment: assessed, planning, proposal: planning.candidate.proposal, codexInvoked: false, researchPersistence, researchReason: remembered.error };
        }
        return {
          status: planning.tradeIdea, analysisState: assessed.analysisState, assessment: assessed, planning,
          proposal: planning.candidate?.proposal ?? undefined, saved: false, codexInvoked: false,
          researchPersistence, researchReason: remembered.error,
        };
      }
      const skeleton = buildOperatorSkeleton(payload, evidenceTime(snapshot));
      if (assessed.analysisState !== "ACTIONABLE" || skeleton.status !== "STRUCTURE") {
        if (assessed.analysisState === "ACTIONABLE") {
          return { status: "NO_SETUP", analysisState: "NO_SETUP" as const, assessment: { ...assessed, analysisState: "NO_SETUP" as const, headline: "No qualifying 1000x setup. No action required." }, saved: false, codexInvoked: false, researchPersistence, researchReason: remembered.error };
        }
        const narrated = await narrateAssessment(assessed);
        return {
          status: assessed.analysisState,
          analysisState: assessed.analysisState,
          assessment: { ...assessed, narrative: narrated.narrative },
          enrichment: narrated.status,
          reason: narrated.reason,
          saved: false,
          codexInvoked: narrated.invoked,
          researchPersistence,
          researchReason: remembered.error,
        };
      }
      const binding = analysisBinding(scope.id, snapshot.marketId);
      const enriched = await enrichProposal(scope, snapshot, payload, skeleton);
      const provenance = {
        snapshotId: snapshot.id, snapshotDigest: snapshot.digest, asOf: snapshot.asOf, status: enriched.status, reason: enriched.reason,
        model: enriched.model, reasoningEffort: enriched.reasoningEffort, promptVersion: LAB_PROMPT_VERSION, policyId: scope.policyId, contextualNotes: enriched.contextualNotes,
      };
      const persisted = store.transaction(() => {
        const late = analysisMoved(scope.id, snapshot.marketId, binding);
        if (late) {
          if (late.campaignId) {
            store.insertEvent({
              id: randomUUID(), scopeId: scope.id, campaignId: late.campaignId, kind: "LATE_ENRICHMENT",
              payloadJson: canonicalJson(provenance), createdAt: stamp(),
            });
          }
          return { status: "LATE" as const, saved: false as const, campaignId: late.campaignId, planId: null, enrichment: enriched.status, reason: enriched.reason };
        }
        const saved = binding.campaignId
          ? service.revisePlan(binding.campaignId, { proposal: enriched.proposal, snapshotId: snapshot.id })
          : service.createPlan({ scopeId: scope.id, marketId: snapshot.marketId, dex: snapshot.dex, coin: snapshot.coin, proposal: enriched.proposal, snapshotId: snapshot.id });
        store.insertEvent({
          id: randomUUID(), scopeId: scope.id, campaignId: saved.campaignId, kind: "ENRICHMENT",
          payloadJson: canonicalJson(provenance), createdAt: stamp(),
        });
        const checked = service.check(saved.campaignId, { snapshotId: snapshot.id });
        return { status: "SAVED" as const, saved: true as const, campaignId: saved.campaignId, planId: saved.planId, enrichment: enriched.status, reason: enriched.reason, check: checked };
      });
      if (persisted.status === "LATE") return { ...persisted, researchPersistence, researchReason: remembered.error };
      return { ...persisted, analysisState: "ACTIONABLE" as const, assessment: assessed, proposal: enriched.proposal, researchPersistence, researchReason: remembered.error };
    },

    handoff(campaignId: string) {
      const campaign = requireCampaign(campaignId);
      const scope = requireScope(campaign.scopeId);
      const plan = store.latestPlan(campaign.id);
      const snapshot = plan ? planSnapshot(scope, campaign, plan) : null;
      const proposal = plan ? parseProposal(JSON.parse(plan.proposalJson)) : null;
      const payload = snapshot ? loadPayload(snapshot) : null;
      return { packet: buildHandoffPacket({ role: "planner", proposal, payload, campaignId: campaign.id }), invokedModel: false };
    },
  };
  return service;
}

function assertPolicy(scope: ScopeRow) {
  const digest = policyDigestFor(scope.policyId);
  if (!digest || scope.policyDigest !== digest || scope.configDigest !== digest) {
    throw new LabServiceError("policy/config digest mismatch", 409, "integrity");
  }
}

function verifiedEnvelope(receipt: ReceiptRow): { ticketText: string; ticket: { totalNotional?: number; leverage?: number; quantities?: number[] }; assessment: { r0?: number } } | null {
  if (sha256Text(receipt.canonicalBytes) !== receipt.receiptHash) return null;
  try {
    const envelope = JSON.parse(receipt.canonicalBytes) as { ticketText?: unknown; ticket?: { totalNotional?: number; leverage?: number; quantities?: unknown }; assessment?: { r0?: number } };
    if (typeof envelope.ticketText !== "string" || !envelope.ticket || typeof envelope.ticket !== "object") return null;
    const quantities = Array.isArray(envelope.ticket.quantities) ? envelope.ticket.quantities.filter((item): item is number => typeof item === "number" && Number.isFinite(item)) : undefined;
    return { ticketText: envelope.ticketText, ticket: { totalNotional: envelope.ticket.totalNotional, leverage: envelope.ticket.leverage, quantities }, assessment: envelope.assessment ?? {} };
  } catch {
    return null;
  }
}

function decisionView(input: { assessment: Assessment; proposal: PlannerProposal; snapshot: SnapshotRow; planRevision: number; campaign: CampaignRow; scope: ScopeRow; macroPermission: LabMacroPermission }) {
  const sized = input.assessment.allowed;
  const calculated = input.assessment.calculated;
  const milestone = calculated ? input.assessment.milestone : null;
  return {
    eligibility: sized ? "calculated" as const : "blocked" as const,
    macroPermission: input.macroPermission,
    blockers: input.assessment.reasons,
    direction: input.proposal.side,
    setup: input.proposal.setup,
    entryPrices: sized && input.assessment.displayedRungPrices.length ? input.assessment.displayedRungPrices : input.proposal.entry_rungs.map((rung) => rung.price),
    entryCondition: "Operator-supplied structural levels. The Lab does not invent a swing window, support zone, or target.",
    quantities: input.assessment.quantities,
    quantityStatus: sized ? "planned" as const : "not sized" as const,
    stop: sized ? input.assessment.displayedStop : input.proposal.structural_stop,
    stopStatus: sized ? "planned" as const : "operator input" as const,
    takeProfits: input.assessment.takeProfits,
    operatorTargets: input.proposal.targets,
    runnerQuantity: input.assessment.runnerQuantity,
    bindingConstraint: input.assessment.bindingConstraint,
    runnerRule: input.scope.policyId === LAB_POLICY_V3_ID ? "At expiry, manually close any remaining filled runner after verifying venue size." : RUNNER_EXIT_RULE,
    expiry: input.proposal.expiry,
    cancellation: input.proposal.cancellation_conditions,
    dollarRisk: sized ? input.assessment.displayedPlannedLoss : null,
    authorizedR0: calculated ? input.assessment.r0 : null,
    riskFraction: calculated ? input.assessment.riskFraction : null,
    riskBasis: milestone ? milestone.riskBasis : null,
    bookRisk: calculated ? input.assessment.bookRisk : null,
    themeRisk: calculated ? input.assessment.themeRisk : null,
    theme: classifyPerpTheme(input.campaign.coin, input.campaign.dex),
    marginRequired: sized ? input.assessment.marginRequired : null,
    marginReserve: calculated ? input.assessment.marginReserve : null,
    leverage: input.assessment.leverage,
    policyId: input.scope.policyId,
    snapshotAsOf: input.snapshot.asOf,
    snapshotId: input.snapshot.id,
    planRevision: input.planRevision,
    marketId: input.campaign.marketId,
    scopeId: input.scope.id,
    campaignId: input.campaign.id,
    estimates: ["fees", "slippage", "funding", "liquidation distance"],
    hypothetical: input.scope.mode === "paper",
    liveAuthorized: false,
    remainingSize: "unknown",
  };
}

const NARRATIVE_FIELDS = new Set([
  "thesis", "strongest_bear_case", "positioning_assessment", "evidence_for", "evidence_against", "unknowns",
  "factual_invalidation", "model_if_known", "timestamp", "correlated_theme",
]);

function freshnessAssessment(reasons: string[]): Assessment {
  return {
    allowed: false,
    calculated: false,
    reasons,
    milestone: null,
    highWater: null,
    drawdownFromH: null,
    stage: null,
    riskFraction: null,
    r0: null,
    latch: null,
    leverage: null,
    quantities: [],
    rungPrices: [],
    displayedRungPrices: [],
    notionals: [],
    totalNotional: null,
    plannedLoss: null,
    displayedPlannedLoss: null,
    friction: null,
    frictionR: null,
    fundingR: null,
    fundingReview: false,
    marginRequired: null,
    marginReserve: null,
    liquidationMultiple: null,
    stop: null,
    displayedStop: null,
    takeProfits: [],
    runnerQuantity: null,
    bindingConstraint: null,
    bookRisk: null,
    themeRisk: null,
    protectionBlocked: false,
  };
}

function measuredStructureReasons(policyId: string, proposal: PlannerProposal, payload: LabSnapshotPayload, at: Date, scope?: ScopeRow, snapshot?: SnapshotRow): string[] {
  if (policyId === LAB_POLICY_V3_ID) {
    if (!scope || !snapshot) return ["planning snapshot is missing"];
    const assessment = assessLabMarket(payload, at, { network: scope.network, marketId: snapshot.marketId, dex: snapshot.dex, coin: snapshot.coin, displaySymbol: snapshot.displaySymbol, evidenceAsOf: snapshot.asOf }, { scopeId: scope.id, snapshotId: snapshot.id });
    const planned = buildTickerPlan(payload, assessment, at, snapshot.asOf).candidate?.proposal;
    if (!planned) return ["no placement-ready deterministic candidate exists"];
    const conflict = executionConflict(proposal, planned);
    return conflict ? [`proposal does not match the measured setup (${conflict})`] : [];
  }
  const measured = buildOperatorSkeleton(payload, at);
  if (measured.status === "NO_STRUCTURE") return [measured.predicate];
  const conflict = executionConflict(proposal, measured.proposal);
  return conflict ? [`proposal does not match the measured setup (${conflict})`] : [];
}

function executionConflict(submitted: PlannerProposal, skeleton: PlannerProposal): string | null {
  const keys = new Set([...Object.keys(submitted), ...Object.keys(skeleton)]);
  for (const key of [...keys].sort()) {
    if (NARRATIVE_FIELDS.has(key)) continue;
    const left = (submitted as unknown as Record<string, unknown>)[key];
    const right = (skeleton as unknown as Record<string, unknown>)[key];
    if (canonicalJson(left) !== canonicalJson(right)) return key;
  }
  return null;
}

function thesisId(proposal: PlannerProposal, policyId: string): string {
  if (policyId === LAB_POLICY_V2_ID) {
    const structure = [
      proposal.symbol, proposal.side, proposal.setup, proposal.reference_level,
      proposal.support_zone.low, proposal.support_zone.high,
      proposal.entry_rungs.map((rung) => `${rung.price}:${rung.risk_weight}`).join(","),
      proposal.structural_stop, proposal.expiry,
    ].join("|");
    return sha256Text(structure).slice(0, 16);
  }
  const normalized = proposal.thesis.toLowerCase().split(/\s+/).filter(Boolean).join(" ");
  return sha256Text(`${proposal.symbol}|${proposal.side}|${proposal.setup}|${normalized}`).slice(0, 16);
}

function publicAssessment(assessment: Assessment, macroPermission: LabMacroPermission) {
  const milestone = assessment.calculated ? assessment.milestone : null;
  return {
    stage: assessment.calculated ? assessment.stage : null,
    riskFraction: assessment.calculated ? assessment.riskFraction : null,
    r0: assessment.calculated ? assessment.r0 : null,
    highWater: assessment.calculated ? assessment.highWater : null,
    drawdownFromH: assessment.calculated ? assessment.drawdownFromH : null,
    milestone: milestone?.milestone ?? null,
    labProtectedCapitalFloor: milestone?.protectedFloor ?? null,
    cushion: milestone?.cushion ?? null,
    riskBasis: milestone?.riskBasis ?? null,
    objectiveNav: milestone?.objectiveNav ?? null,
    bookRisk: assessment.calculated ? assessment.bookRisk : null,
    themeRisk: assessment.calculated ? assessment.themeRisk : null,
    marginReserve: assessment.calculated ? assessment.marginReserve : null,
    liquidationMultiple: assessment.liquidationMultiple,
    fundingReview: assessment.fundingReview,
    frictionR: assessment.calculated ? assessment.frictionR : null,
    feeSource: "estimate",
    notCePermission: true,
    macroPermission,
  };
}

function object(value: unknown, allowed: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LabServiceError("request body must be an object");
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!allowed.includes(key)) throw new LabServiceError(`${key} is not allowed`);
  return body;
}

export type LabService = ReturnType<typeof createLabService>;
