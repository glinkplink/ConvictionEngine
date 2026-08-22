import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_IMPORTS_PATH = "/home/q/Documents/Data/conviction-engine-v4/imports";

function expandHome(value: string): string {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

export function resolveImportsPath(): string {
  const configured = process.env.CE_IMPORTS_PATH?.trim();
  if (configured) return path.resolve(expandHome(configured));
  return DEFAULT_IMPORTS_PATH;
}

export const SUPPORTED_BROKERAGE_EXTENSIONS = [".pdf"] as const;

export function listImportCandidates(importsPath = resolveImportsPath()): string[] {
  if (!fs.existsSync(importsPath)) return [];
  return fs.readdirSync(importsPath)
    .filter((name) => SUPPORTED_BROKERAGE_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext)))
    .map((name) => path.join(importsPath, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
}

export function latestImportFile(importsPath = resolveImportsPath()): string | null {
  const candidates = listImportCandidates(importsPath);
  return candidates[0] ?? null;
}
