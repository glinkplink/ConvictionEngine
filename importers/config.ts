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
export const MAX_BROKERAGE_UPLOAD_BYTES = 32 * 1024 * 1024;

export type SavedBrokerageReport = {
  savedFilename: string;
  savedPath: string;
  renamed: boolean;
};

export function isSupportedBrokerageFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return SUPPORTED_BROKERAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function sanitizeBrokerageFilename(originalName: string): string {
  const base = path.basename(originalName.replaceAll("\\", "/")).replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!base || base === "." || base === ".." || base.includes("/") || base.includes("\\")) {
    throw new Error("Invalid brokerage report filename.");
  }
  return base;
}

function assertInsideImportsDirectory(importsPath: string, dest: string): void {
  const root = path.resolve(importsPath);
  const resolved = path.resolve(dest);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!resolved.startsWith(prefix) || path.basename(resolved) !== path.basename(dest)) {
    throw new Error("Refusing to write outside the import directory.");
  }
}

function writeUniqueImportFile(importsPath: string, filename: string, bytes: Uint8Array): SavedBrokerageReport {
  const parsed = path.parse(filename);
  for (let n = 0; n < 1000; n += 1) {
    const candidate = n === 0 ? filename : `${parsed.name}-${n}${parsed.ext}`;
    const dest = path.join(importsPath, candidate);
    assertInsideImportsDirectory(importsPath, dest);
    try {
      fs.writeFileSync(dest, bytes, { flag: "wx" });
      return { savedFilename: candidate, savedPath: dest, renamed: n > 0 };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw error;
    }
  }
  throw new Error("Could not allocate a unique import filename.");
}

export function saveBrokerageReportToImports(
  originalName: string,
  bytes: Uint8Array,
  importsPath = resolveImportsPath(),
): SavedBrokerageReport {
  const filename = sanitizeBrokerageFilename(originalName);
  if (!isSupportedBrokerageFilename(filename)) {
    throw new Error("Unsupported file type. Import a Schwab Account Summary PDF.");
  }
  if (bytes.byteLength === 0) {
    throw new Error("Brokerage report file is empty.");
  }
  if (bytes.byteLength > MAX_BROKERAGE_UPLOAD_BYTES) {
    throw new Error("Brokerage report is larger than the 32 MB upload limit.");
  }
  const root = path.resolve(importsPath);
  fs.mkdirSync(root, { recursive: true });
  return writeUniqueImportFile(root, filename, bytes);
}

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
