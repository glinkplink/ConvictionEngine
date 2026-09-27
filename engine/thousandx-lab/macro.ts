export type LabMacroFact = { code: string; fresh: boolean } | null;

export type LabMacroPermission = "NOT EVALUATED" | "VETO";

export const LAB_MACRO_VETO_REASON = "CE macro B2/C blocks new Lab risk";

export function labMacroPermission(fact: LabMacroFact): { permission: LabMacroPermission; vetoNewRisk: boolean } {
  if (!fact || fact.fresh !== true || typeof fact.code !== "string" || !fact.code.trim()) {
    return { permission: "NOT EVALUATED", vetoNewRisk: false };
  }
  const code = fact.code.trim().toUpperCase();
  if (code === "B2" || code.startsWith("C")) return { permission: "VETO", vetoNewRisk: true };
  return { permission: "NOT EVALUATED", vetoNewRisk: false };
}
