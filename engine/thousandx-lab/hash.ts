import { createHash } from "node:crypto";

export const ARM_SERIALIZER_VERSION = "lab-arm-envelope-v1";
export const ARM_FACTS_SERIALIZER_VERSION = "lab-arm-envelope-v2";

export function canonicalJson(value: unknown): string {
  const canonical = canonicalize(value);
  if (canonical === undefined) throw new Error("canonical JSON rejects unsupported values");
  return JSON.stringify(canonical);
}

export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function sha256Canonical(value: unknown): string {
  return sha256Text(canonicalJson(value));
}

function canonicalize(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("canonical JSON rejects nonfinite numbers");
    return value;
  }
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.map((item) => {
      const next = canonicalize(item);
      return next === undefined ? null : next;
    });
  }
  if (typeof value === "object") {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const next = canonicalize(source[key]);
      if (next !== undefined) sorted[key] = next;
    }
    return sorted;
  }
  throw new Error("canonical JSON rejects unsupported values");
}
