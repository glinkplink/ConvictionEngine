import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

import { parseSchwabAccountSummaryText } from "./parse-layout-text.ts";
import type { ParsedSchwabExport } from "./types.ts";

export function extractPdfLayoutText(filePath: string): string {
  return execFileSync("pdftotext", ["-layout", filePath, "-"], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
}

export function fileSha256(filePath: string): string {
  const data = fs.readFileSync(filePath);
  return createHash("sha256").update(data).digest("hex");
}

export function parseSchwabAccountSummaryPdf(filePath: string): ParsedSchwabExport {
  const text = extractPdfLayoutText(filePath);
  return parseSchwabAccountSummaryText(text);
}
