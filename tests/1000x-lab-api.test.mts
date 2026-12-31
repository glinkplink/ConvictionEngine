import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { GET as loadLab } from "../app/api/1000x-lab/route.ts";
import { POST as createScope } from "../app/api/1000x-lab/scopes/route.ts";
import { POST as takeSnapshot } from "../app/api/1000x-lab/snapshots/route.ts";
import { POST as review } from "../app/api/1000x-lab/reviews/route.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { ALLOWED_INFO_TYPES, INFO_ENDPOINTS } from "../lib/thousandx-lab/snapshot.ts";

const originalPersistence = process.env.CE_PERSISTENCE;
const originalDbPath = process.env.CE_DB_PATH;

function useTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-api-"));
  process.env.CE_PERSISTENCE = "sqlite";
  process.env.CE_DB_PATH = path.join(dir, "lab.sqlite");
  closeSqliteConnection();
}

function restoreEnv() {
  if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
  else process.env.CE_PERSISTENCE = originalPersistence;
  if (originalDbPath === undefined) delete process.env.CE_DB_PATH;
  else process.env.CE_DB_PATH = originalDbPath;
  closeSqliteConnection();
}

test("D1 reports Lab unavailable before native SQLite is used", async () => {
  process.env.CE_PERSISTENCE = "d1";
  const response = await loadLab();
  assert.equal(response.status, 503);
  const body = await response.json() as { error?: string; unavailable?: boolean };
  assert.equal(body.unavailable, true);
  assert.equal(body.error, "1000x Lab requires native SQLite");
  const route = fs.readFileSync(new URL("../app/api/1000x-lab/route.ts", import.meta.url), "utf8");
  assert.equal(route.includes("sqlite-thousandx-lab-store"), false);
  restoreEnv();
});

test("hydration does not call Info, and an explicit snapshot stays on the allowlist", async () => {
  useTempDb();
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url);
    const type = JSON.parse(String(init?.body ?? "{}")).type as string;
    calls.push(`${target} ${type}`);
    if (type === "metaAndAssetCtxs") return Response.json([{ universe: [{ name: "BTC", szDecimals: 0, maxLeverage: 40 }] }, [{ markPx: "100", midPx: "100", funding: "0", openInterest: "1", prevDayPx: "90", dayNtlVlm: "1" }]]);
    return Response.json([]);
  }) as typeof fetch;
  try {
    const loaded = await loadLab();
    assert.equal(loaded.status, 200);
    assert.equal(calls.length, 0);
    const created = await createScope(new Request("http://local/api/1000x-lab/scopes", { method: "POST", body: JSON.stringify({ mode: "paper", network: "testnet" }) }));
    const scope = await created.json() as { scope?: { id: string } };
    const snapped = await takeSnapshot(new Request("http://local/api/1000x-lab/snapshots", { method: "POST", body: JSON.stringify({ scopeId: scope.scope?.id, marketId: "BTC", dex: "", coin: "BTC" }) }));
    assert.equal(snapped.status, 200);
    assert.ok(calls.length > 0);
    assert.ok(calls.every((call) => call.startsWith(INFO_ENDPOINTS.testnet)));
    assert.ok(calls.every((call) => ALLOWED_INFO_TYPES.has(call.split(" ").at(-1) ?? "")));
    assert.equal(calls.some((call) => call.includes("/exchange")), false);
    const reviewed = await review(new Request("http://local/api/1000x-lab/reviews", { method: "POST", body: JSON.stringify({ campaign_id: "missing" }) }));
    assert.equal(reviewed.status, 400);
    assert.equal(calls.some((call) => call.includes("exchange")), false);
  } finally {
    globalThis.fetch = original;
    restoreEnv();
  }
});

test("Lab sources do not gain an execution path", () => {
  const roots = ["engine/thousandx-lab", "lib/thousandx-lab", "app/api/1000x-lab", "components/thousandx-lab", "components/ThousandXLab.tsx", "db/sqlite-thousandx-lab-store.ts"];
  const banned = ["/exchange", "Exchange", "privateKey", "signL1Action", "telegram", "websocket", "setInterval"];
  for (const root of roots) {
    const full = path.join(process.cwd(), root);
    const files = fs.statSync(full).isDirectory() ? fs.readdirSync(full, { recursive: true }).map(String) : [""];
    for (const file of files) {
      const target = path.join(full, file);
      if (!fs.statSync(target).isFile()) continue;
      const text = fs.readFileSync(target, "utf8").toLowerCase();
      for (const word of banned) assert.equal(text.includes(word.toLowerCase()), false, `${target} contains ${word}`);
    }
  }
  const engineDir = path.join(process.cwd(), "engine/thousandx-lab");
  for (const file of fs.readdirSync(engineDir)) {
    const text = fs.readFileSync(path.join(engineDir, file), "utf8").toLowerCase();
    assert.equal(text.includes("jev"), false, `${file} is decision code and cannot reference JEV`);
    assert.equal(text.includes("typesafe"), false, file);
  }
});
