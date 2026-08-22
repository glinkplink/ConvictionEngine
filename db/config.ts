import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type PersistenceMode = "sqlite" | "d1";

export const DEFAULT_DB_PATH = "/home/q/Documents/Data/conviction-engine-v4/db/conviction.sqlite";

function expandHome(value: string): string {
  if (value === "~") {
    return os.homedir();
  }
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

export function resolveDbPath(): string {
  const configured = process.env.CE_DB_PATH?.trim();
  if (configured) {
    return path.resolve(expandHome(configured));
  }
  return DEFAULT_DB_PATH;
}

export function getPersistenceMode(): PersistenceMode {
  const configured = process.env.CE_PERSISTENCE?.trim().toLowerCase();
  if (configured === "d1" || configured === "sqlite") {
    return configured;
  }
  return "sqlite";
}

export function ensureDbParentDirectory(dbPath: string): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}
