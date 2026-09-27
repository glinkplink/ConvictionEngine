import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LLM_PERP_ANALYSIS_JSON_SCHEMA,
  PERP_LLM_ERROR_MESSAGES,
  PerpLlmError,
  validateLlmPerpAnalysis,
  type LlmPerpAnalysis,
} from "@/data/perp-llm-analysis";
import { PERP_LLM_ANALYSIS_PROMPT } from "@/lib/perp-llm-prompt";

export const DEFAULT_CODEX_MODEL = "gpt-5.6-sol";
export const DEFAULT_CODEX_REASONING_EFFORT = "medium";
export const CODEX_TIMEOUT_MS = 180_000;

const INHERITED_ENV = [
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TZ",
  "CODEX_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "TMPDIR", "TERM",
] as const;

export type CodexConfig = {
  model: string;
  reasoningEffort: string;
};

export type CodexExecArgsInput = {
  model: string;
  reasoningEffort: string;
  schemaPath: string;
  lastMessagePath: string;
  workdir: string;
  prompt: string;
};

export type CodexFailureInput = {
  exitCode?: number | null;
  timedOut?: boolean;
  stderr?: string;
  stdout?: string;
  error?: NodeJS.ErrnoException;
};

export type CodexExecResult = {
  analysis: LlmPerpAnalysis;
  rawText: string;
  stdout: string;
  stderr: string;
  usage?: Record<string, number>;
  exitCode: number | null;
};

export function resolveCodexConfig(): CodexConfig {
  return {
    model: process.env.CE_CODEX_MODEL?.trim() || DEFAULT_CODEX_MODEL,
    reasoningEffort: process.env.CE_CODEX_REASONING_EFFORT?.trim() || DEFAULT_CODEX_REASONING_EFFORT,
  };
}

export function formatLlmModelLabel(model: string, reasoningEffort: string): string {
  const modelLabel = /terra/i.test(model) ? "Terra" : /sol/i.test(model) ? "Sol" : model;
  const effortLabel = reasoningEffort ? `${reasoningEffort.charAt(0).toUpperCase()}${reasoningEffort.slice(1)}` : reasoningEffort;
  return `${modelLabel} · ${effortLabel}`;
}

export function resolveCodexBinary(): string {
  const configured = process.env.CE_CODEX_BIN?.trim();
  if (configured) return configured;
  const dirs = [...(process.env.PATH ?? "").split(path.delimiter), path.join(os.homedir(), ".local/bin")];
  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = path.join(dir, "codex");
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new PerpLlmError("CODEX_NOT_INSTALLED", PERP_LLM_ERROR_MESSAGES.CODEX_NOT_INSTALLED);
}

export function buildCodexExecArgs(input: CodexExecArgsInput): string[] {
  return [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--ignore-user-config",
    "--ignore-rules",
    "--sandbox", "read-only",
    "--color", "never",
    "--json",
    "--output-schema", input.schemaPath,
    "-o", input.lastMessagePath,
    "-C", input.workdir,
    "-m", input.model,
    "-c", `model_reasoning_effort="${input.reasoningEffort}"`,
    "-c", `approval_policy="never"`,
    input.prompt,
  ];
}

export function classifyCodexFailure(input: CodexFailureInput): PerpLlmError {
  if (input.error?.code === "ENOENT") return new PerpLlmError("CODEX_NOT_INSTALLED", PERP_LLM_ERROR_MESSAGES.CODEX_NOT_INSTALLED);
  if (input.timedOut) return new PerpLlmError("CODEX_TIMEOUT", PERP_LLM_ERROR_MESSAGES.CODEX_TIMEOUT, 504);
  const text = `${input.stderr ?? ""}\n${input.stdout ?? ""}`.toLowerCase();
  if (/\brate limit|\b429\b/.test(text)) return new PerpLlmError("CODEX_RATE_LIMITED", PERP_LLM_ERROR_MESSAGES.CODEX_RATE_LIMITED);
  if (/\busage limit|\bquota\b|\busage.{0,20}limited/.test(text)) return new PerpLlmError("CODEX_USAGE_LIMIT", PERP_LLM_ERROR_MESSAGES.CODEX_USAGE_LIMIT);
  if (/not logged in|unauthenticated|authentication required|please (log|sign) in|\b401\b/.test(text)) {
    return new PerpLlmError("CODEX_NOT_AUTHENTICATED", PERP_LLM_ERROR_MESSAGES.CODEX_NOT_AUTHENTICATED);
  }
  return new PerpLlmError("CODEX_UNAVAILABLE", input.stderr?.trim() || PERP_LLM_ERROR_MESSAGES.CODEX_UNAVAILABLE);
}

export function parseCodexStructuredOutput(text: string): LlmPerpAnalysis {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return validateLlmPerpAnalysis(JSON.parse(candidate) as unknown);
  } catch (error) {
    if (error instanceof PerpLlmError) throw error;
    throw new PerpLlmError("CODEX_MALFORMED_OUTPUT", "Codex returned malformed LLM analysis JSON: invalid JSON.");
  }
}

export function parseCodexUsage(stdout: string): Record<string, number> | undefined {
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as { usage?: unknown };
      if (event.usage && typeof event.usage === "object" && !Array.isArray(event.usage)) {
        const usage = Object.fromEntries(Object.entries(event.usage as Record<string, unknown>).filter(([, value]) => typeof value === "number")) as Record<string, number>;
        if (Object.keys(usage).length > 0) return usage;
      }
    } catch {
      continue;
    }
  }
  return undefined;
}

function childEnv(binary: string): NodeJS.ProcessEnv {
  const env = { NODE_ENV: process.env.NODE_ENV } as NodeJS.ProcessEnv;
  for (const key of INHERITED_ENV) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  const binaryDir = path.dirname(binary);
  env.PATH = env.PATH ? `${binaryDir}${path.delimiter}${env.PATH}` : binaryDir;
  return env;
}

function killProcessTree(pid: number | undefined) {
  if (pid == null) return;
  try { process.kill(pid, "SIGKILL"); } catch { /* already exited */ }
}

export async function runCodexExec(payloadJson: string, config: CodexConfig = resolveCodexConfig(), timeoutMs = CODEX_TIMEOUT_MS): Promise<CodexExecResult> {
  const binary = resolveCodexBinary();
  const workdir = mkdtempSync(path.join(os.tmpdir(), "ce-perp-codex-"));
  const schemaPath = path.join(workdir, "llm-perp-analysis.schema.json");
  const lastMessagePath = path.join(workdir, "last-message.json");
  writeFileSync(schemaPath, `${JSON.stringify(LLM_PERP_ANALYSIS_JSON_SCHEMA, null, 2)}\n`);
  const args = buildCodexExecArgs({
    model: config.model,
    reasoningEffort: config.reasoningEffort,
    schemaPath,
    lastMessagePath,
    workdir,
    prompt: PERP_LLM_ANALYSIS_PROMPT,
  });
  try {
    const result = await new Promise<{ stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }>((resolve, reject) => {
      const child = spawn(binary, args, { cwd: workdir, env: childEnv(binary), stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child.pid);
      }, timeoutMs);
      child.stdout.on("data", (chunk) => { stdout += String(chunk); });
      child.stderr.on("data", (chunk) => { stderr += String(chunk); });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(classifyCodexFailure({ error: error as NodeJS.ErrnoException }));
      });
      child.on("close", (exitCode) => {
        clearTimeout(timer);
        resolve({ stdout, stderr, exitCode, timedOut });
      });
      child.stdin.on("error", () => { /* Codex may close stdin after reading */ });
      child.stdin.end(payloadJson);
    });
    if (result.timedOut || (result.exitCode != null && result.exitCode !== 0)) {
      throw classifyCodexFailure(result);
    }
    let rawText = "";
    try {
      rawText = readFileSync(lastMessagePath, "utf8");
    } catch {
      rawText = result.stdout;
    }
    return {
      analysis: parseCodexStructuredOutput(rawText),
      rawText,
      stdout: result.stdout,
      stderr: result.stderr,
      usage: parseCodexUsage(result.stdout),
      exitCode: result.exitCode,
    };
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
}
