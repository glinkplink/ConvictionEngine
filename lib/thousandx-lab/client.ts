async function send(path: string, method: string, body?: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  return response.json();
}

export const labClient = {
  load: () => send("/api/1000x-lab", "GET"),
  createScope: (body: unknown) => send("/api/1000x-lab/scopes", "POST", body),
  snapshot: (body: unknown) => send("/api/1000x-lab/snapshots", "POST", body),
  analyze: (body: unknown) => send("/api/1000x-lab/analyze/llm", "POST", body),
  createPlan: (body: unknown) => send("/api/1000x-lab/plans", "POST", body),
  revisePlan: (id: string, body: unknown) => send(`/api/1000x-lab/plans/${id}`, "PATCH", body),
  check: (id: string, body: unknown) => send(`/api/1000x-lab/plans/${id}/check`, "POST", body),
  arm: (id: string, body: unknown) => send(`/api/1000x-lab/plans/${id}/arm`, "POST", body),
  ticket: (id: string) => send(`/api/1000x-lab/plans/${id}/ticket`, "GET"),
  action: (id: string, body: unknown) => send(`/api/1000x-lab/plans/${id}/actions`, "POST", body),
  handoff: (id: string) => send(`/api/1000x-lab/plans/${id}/handoff`, "GET"),
  cashflow: (body: unknown) => send("/api/1000x-lab/cashflows", "POST", body),
  acknowledge: (body: unknown) => send("/api/1000x-lab/acknowledgements", "POST", body),
  review: (body: unknown) => send("/api/1000x-lab/reviews", "POST", body),
  journal: (scopeId: string) => send(`/api/1000x-lab/journal?scopeId=${encodeURIComponent(scopeId)}`, "GET"),
  violations: (scopeId: string) => send(`/api/1000x-lab/violations?scopeId=${encodeURIComponent(scopeId)}`, "GET"),
  research: (scopeId: string) => send(`/api/1000x-lab/research?scopeId=${encodeURIComponent(scopeId)}`, "GET"),
  jev: (body: unknown) => send("/api/1000x-lab/jev", "POST", body),
};
