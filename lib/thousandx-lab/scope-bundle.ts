export type ScopeStatus = "idle" | "loading" | "ready" | "error";

export type ScopeBundle<T> = {
  scopeId: string;
  status: ScopeStatus;
  error: string | null;
  records: T;
};

export function beginScope<T>(scopeId: string, records: T): ScopeBundle<T> {
  return { scopeId, status: scopeId ? "loading" : "idle", error: null, records };
}

/** Records from another scope are not shown while the selected scope is still loading. */
export function visibleBundle<T>(bundle: ScopeBundle<T>, scopeId: string, empty: T): ScopeBundle<T> {
  if (bundle.scopeId !== scopeId) return beginScope(scopeId, empty);
  return bundle;
}

export function readyScope<T>(scopeId: string, records: T): ScopeBundle<T> {
  return { scopeId, status: "ready", error: null, records };
}

export function failedScope<T>(current: ScopeBundle<T>, scopeId: string, error: string, empty: T): ScopeBundle<T> {
  if (current.scopeId !== scopeId) return { scopeId, status: "error", error, records: empty };
  return { ...current, status: "error", error };
}
