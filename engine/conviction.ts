export type HumanLayerState = "STRENGTHENING" | "HEALTHY" | "CAUTION" | "FAILED";
export type PositionStructureState = "STRONG" | "HEALTHY" | "CAUTION" | "FAILED";

export type PortfolioPosition = {
  id: string;
  account: "IRA" | "PERPS";
  symbol: string;
  instrument: string;
  theme: string;
  themeState: HumanLayerState;
  assetState: HumanLayerState;
  positionState: PositionStructureState;
  evidenceFreshness: "FRESH" | "AGING" | "STALE" | "UNKNOWN";
  highestConviction: boolean;
  nextProof: string;
  invalidation: string;
};

export type ConvictionDecision = {
  action: "ADD ELIGIBLE" | "HOLD" | "HOLD · DON'T ADD" | "STOP ADDING · REVIEW" | "REPLACE / EXIT" | "EXIT" | "MACRO MONETIZATION";
  tone: "green" | "cyan" | "amber" | "red";
  macroPermission: string;
  why: string[];
  changes: { action: string; condition: string }[];
};

export function decidePosition(position: PortfolioPosition, macroCode: string): ConvictionDecision {
  const macro = macroCode.toUpperCase();
  const baseChanges = [
    { action: "Add", condition: "Fresh evidence, highest-conviction status, and healthy theme, asset, and instrument." },
    { action: "Trim", condition: "Sizing, financing, concentration, or instrument survival deteriorates." },
    { action: "Exit", condition: "Theme, asset, or position fails—or the macro regime reaches B2/C." },
  ];
  if (macro === "B2" || macro.startsWith("C")) return { action: "MACRO MONETIZATION", tone: "red", macroPermission: "Adds prohibited · staged monetization controls", why: ["The macro override supersedes position-level conviction."], changes: baseChanges };
  if (position.themeState === "FAILED" || position.assetState === "FAILED") return { action: "EXIT", tone: "red", macroPermission: "Risk-on does not protect a failed thesis", why: [position.themeState === "FAILED" ? "The broader theme is recorded as failed." : "The specific asset thesis is recorded as failed."], changes: baseChanges };
  if (position.positionState === "FAILED") return { action: "REPLACE / EXIT", tone: "red", macroPermission: "Risk-on · exact instrument veto", why: ["This instrument cannot reliably survive the thesis window."], changes: baseChanges };
  if (position.themeState === "CAUTION" || position.assetState === "CAUTION") return { action: "STOP ADDING · REVIEW", tone: "amber", macroPermission: "Risk-on · benefit of doubt removed", why: ["Theme or asset evidence is contested; B1 removes permission to add marginal risk."], changes: baseChanges };
  if (position.positionState === "CAUTION") return { action: "HOLD · DON'T ADD", tone: "amber", macroPermission: "Risk-on · selective adds only", why: ["The thesis is intact, but this exact instrument or entry needs repair."], changes: baseChanges };
  if (macro === "B1" && position.highestConviction && position.evidenceFreshness === "FRESH") return { action: "ADD ELIGIBLE", tone: "cyan", macroPermission: "Risk-on · selective adds permitted", why: ["Theme, asset, and instrument are healthy.", "Evidence is fresh and the position is marked highest conviction."], changes: baseChanges };
  return { action: "HOLD", tone: "green", macroPermission: macro === "B1" ? "Risk-on · no new marginal heat" : "Risk-on", why: ["Theme, asset, and instrument remain intact.", position.evidenceFreshness !== "FRESH" ? "Evidence must be refreshed before a new add is eligible." : "No independent add authorization is recorded."], changes: baseChanges };
}
