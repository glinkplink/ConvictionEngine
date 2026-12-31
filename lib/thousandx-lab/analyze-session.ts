import type { LabAssessment } from "@/engine/thousandx-lab/assessment";
import type { PlanningResult } from "@/engine/thousandx-lab/planning";
import type { LabCheckResult, LabForm, LevelNotice } from "@/data/thousandx-lab";

type SnapshotBody = { error?: string; snapshotId?: string; levels?: unknown; assessment?: LabAssessment };
type AnalyzeBody = {
  error?: string;
  status?: string;
  analysisState?: string;
  enrichment?: string;
  reason?: string;
  codexInvoked?: boolean;
  campaignId?: string;
  proposal?: unknown;
  check?: LabCheckResult;
  assessment?: LabAssessment;
  planning?: PlanningResult;
};
type JevBody = { collection?: string; reason?: string; analysisId?: string; snapshotId?: string; error?: string };

/** Owns the in-flight Lab action. Input changes release the lock; a newer request keeps it. */
export function createAnalysisBusy() {
  let current = 0;
  return {
    begin() {
      current += 1;
      return current;
    },
    clear() {
      current += 1;
      return current;
    },
    finish(token: number) {
      return token === current;
    },
  };
}

export type AnalyzeSessionClient = {
  snapshot: (body: unknown) => Promise<unknown>;
  analyze: (body: unknown) => Promise<unknown>;
  jev: (body: unknown) => Promise<unknown>;
  load: () => Promise<unknown>;
};

export type AnalyzeSessionEffects = {
  setSnapshotId: (id: string) => void;
  setAssessment: (value: LabAssessment | null) => void;
  setMessage: (value: string) => void;
  setForm: (form: LabForm) => void;
  setNotice: (notice: LevelNotice | null) => void;
  setCheck: (check: LabCheckResult | null) => void;
  setCampaignId: (id: string) => void;
  setJevStatus: (value: string | null) => void;
  setPlanning?: (value: PlanningResult | null) => void;
  refresh: () => Promise<void>;
  onShadowSettled?: () => void;
};

function jevLabel(body: JevBody): string {
  if (body.collection === "captured") return "captured";
  if (body.collection === "partially captured") return `partially captured. ${body.reason ?? "some questions were not collected"}`.trim();
  return `unavailable. ${body.reason ?? body.error ?? "collection failed"}`.trim();
}

export async function runLabAnalyze(input: {
  isCurrent: () => boolean;
  policyId: string;
  scopeId: string;
  marketId: string;
  dex: string;
  coin: string;
  client: AnalyzeSessionClient;
  emptyForm: () => LabForm;
  applyStructure: (levels: unknown) => { form: LabForm | null; notice: LevelNotice | null };
  effects: AnalyzeSessionEffects;
}): Promise<void> {
  const { effects, client, isCurrent } = input;
  const snap = await client.snapshot({ scopeId: input.scopeId, marketId: input.marketId, dex: input.dex, coin: input.coin }) as SnapshotBody;
  if (!isCurrent()) return;
  if (snap.error || !snap.snapshotId) {
    effects.setForm(input.emptyForm());
    effects.setMessage(snap.error ?? "Snapshot failed.");
    return;
  }
  effects.setSnapshotId(snap.snapshotId);
  if (snap.assessment) effects.setAssessment(snap.assessment);
  const analysisId = snap.assessment?.analysisId ?? null;
  if (isCurrent()) {
    effects.setJevStatus("collecting");
    void client.jev({ scopeId: input.scopeId, snapshotId: snap.snapshotId, analysisId }).then((row) => {
      const body = row as JevBody;
      const matches = (!body.snapshotId || body.snapshotId === snap.snapshotId) && (!analysisId || !body.analysisId || body.analysisId === analysisId);
      if (isCurrent() && matches) effects.setJevStatus(jevLabel(body));
      effects.onShadowSettled?.();
    }).catch(() => {
      if (isCurrent()) effects.setJevStatus("unavailable. collection failed");
      effects.onShadowSettled?.();
    });
  }
  const operator = input.policyId === "1000x-lab-operator-v2" || input.policyId === "1000x-lab-ticker-plan-v3";
  const needsNarrative = operator || (snap.assessment != null && snap.assessment.analysisState !== "ACTIONABLE");
  if (!needsNarrative) {
    const applied = input.applyStructure(snap.levels);
    if (!isCurrent()) return;
    effects.setForm(applied.form ?? input.emptyForm());
    effects.setNotice(applied.notice);
    return;
  }
  let analyzed: AnalyzeBody;
  try {
    analyzed = await client.analyze({ scopeId: input.scopeId, snapshotId: snap.snapshotId, coin: input.coin }) as AnalyzeBody;
  } catch (error) {
    if (isCurrent()) effects.setMessage(error instanceof Error ? error.message : "Qualitative analysis unavailable.");
    return;
  }
  if (!isCurrent()) return;
  if (analyzed.error) {
    effects.setMessage(analyzed.error);
    return;
  }
  if (analyzed.assessment) effects.setAssessment(analyzed.assessment);
  if (analyzed.planning) effects.setPlanning?.(analyzed.planning);
  if (input.policyId === "1000x-lab-ticker-plan-v3") {
    if (analyzed.campaignId) effects.setCampaignId(analyzed.campaignId);
    if (analyzed.check?.view) effects.setCheck(analyzed.check);
    try { await effects.refresh(); } catch (error) { if (isCurrent()) effects.setMessage(error instanceof Error ? error.message : "Refresh failed."); }
    return;
  }
  if (operator && analyzed.analysisState === "ACTIONABLE" && analyzed.proposal) {
    if (analyzed.enrichment && analyzed.enrichment !== "AVAILABLE") effects.setMessage(`Qualitative analysis unavailable: ${analyzed.reason ?? analyzed.enrichment}.`);
    const applied = input.applyStructure({ status: "STRUCTURE", proposal: analyzed.proposal });
    effects.setForm(applied.form ?? input.emptyForm());
    effects.setNotice(applied.notice);
    if (analyzed.campaignId) effects.setCampaignId(analyzed.campaignId);
    if (analyzed.check?.view) effects.setCheck(analyzed.check);
    try {
      await effects.refresh();
    } catch (error) {
      if (isCurrent()) effects.setMessage(error instanceof Error ? error.message : "Refresh failed.");
    }
    return;
  }
  effects.setForm(input.emptyForm());
  effects.setNotice(null);
  effects.setCheck(null);
  if (!analyzed.assessment && snap.assessment) effects.setAssessment(snap.assessment);
  if (analyzed.codexInvoked && analyzed.enrichment && analyzed.enrichment !== "AVAILABLE") {
    effects.setMessage(`Qualitative analysis unavailable: ${analyzed.reason ?? analyzed.enrichment}.`);
  }
}
