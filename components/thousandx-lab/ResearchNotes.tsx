"use client";

const STATE_LABELS: Record<string, string> = {
  ACTIONABLE: "A setup is ready",
  DEVELOPING: "Still developing",
  NO_SETUP: "No setup",
  INSUFFICIENT: "Evidence is missing",
};

function when(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unknown";
  return date.toLocaleString();
}

export function ResearchNotes({ assessments, observations, status, error }: {
  assessments: Array<{ id: string; coin: string; analysisState: string; createdAt: string }>;
  observations: Array<{ id: string; coin: string; collectionStatus: string; collectedAt: string }>;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
}) {
  return (
    <section className="panel lab1000x-panel">
      <span className="label">Research</span>
      <h2>Assessments and shadow notes</h2>
      <p>These notes do not change a check, a size, or an armed ticket.</p>
      {status === "loading" && <p>Loading research notes for this book.</p>}
      {status === "error" && <p className="text-amber">{error ?? "Research notes did not load."}</p>}
      {status === "ready" && assessments.length === 0 && observations.length === 0 && <p>No research notes for this book yet.</p>}
      {assessments.length > 0 && (
        <ul>{assessments.slice(-8).reverse().map((row) => <li key={row.id}>{row.coin} · {STATE_LABELS[row.analysisState] ?? "Saved assessment"} · {when(row.createdAt)}</li>)}</ul>
      )}
      {observations.length > 0 && (
        <ul>{observations.slice(-8).reverse().map((row) => <li key={row.id}>{row.coin} · Shadow note {row.collectionStatus === "COMPLETE" ? "captured" : row.collectionStatus === "PARTIAL" ? "partial" : "not captured"} · {when(row.collectedAt)}</li>)}</ul>
      )}
    </section>
  );
}
