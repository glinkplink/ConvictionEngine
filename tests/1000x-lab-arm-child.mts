import fs from "node:fs";
import Database from "better-sqlite3";

import { openSqliteLabStore } from "../db/sqlite-thousandx-lab-store.ts";
import { createLabService } from "../lib/thousandx-lab/service.ts";

function emit(body: unknown) {
  fs.writeSync(1, `${JSON.stringify(body)}\n`);
}

let result: { ok: boolean; error?: string; closeError?: string } = { ok: false, error: "child produced no result" };
try {
  const input = JSON.parse(process.argv[2]) as { file: string; campaignId: string; checkId: string; confirmation: string; key: string };
  const db = new Database(input.file);
  try {
    const service = createLabService(openSqliteLabStore(db), { now: () => new Date("2026-09-26T18:30:00.000Z") });
    await service.arm(input.campaignId, { checkId: input.checkId, confirmation: input.confirmation, idempotencyKey: input.key, acknowledged: true });
    result = { ok: true };
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? (error.message || error.name) : String(error) };
  } finally {
    try {
      db.close();
    } catch (error) {
      result = { ...result, closeError: error instanceof Error ? error.message : String(error) };
    }
  }
} catch (error) {
  result = { ok: false, error: error instanceof Error ? (error.message || error.name) : String(error) };
}
emit(result);
process.exitCode = result.ok ? 0 : 1;
