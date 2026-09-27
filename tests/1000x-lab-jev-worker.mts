import Database from "better-sqlite3";

import { SqliteThousandXLabStore } from "../db/sqlite-thousandx-lab-store.ts";

const [dbPath, key] = process.argv.slice(2);
const db = new Database(dbPath);
db.pragma("busy_timeout = 5000");
const store = new SqliteThousandXLabStore(db);
store.ensureSchema();
store.insertObservation({
  id: "obs-worker",
  observationKey: key,
  assessmentId: "assessment",
  analysisId: "analysis",
  snapshotId: "snapshot",
  scopeId: "scope",
  network: "mainnet",
  marketId: "ETH",
  dex: "",
  coin: "ETH",
  episodeBarOpen: "2026-01-05T16:00:00.000Z",
  marketEvidenceHash: "evidence",
  requestHash: "request",
  snapshotDigest: "digest",
  policyId: "1000x-lab-operator-v2",
  policyDigest: "policy",
  schemaVersion: "1000x-lab-assessment-3",
  rubricVersion: "1000x-lab-jev-rubric-1",
  requestedModel: "jev-latest",
  resolvedModel: "jev-1.13.0",
  analysisState: "DEVELOPING",
  candidateSetup: "A",
  candidateSide: "LONG",
  campaignId: null,
  outcomeJson: null,
  answersJson: "{}",
  availabilityJson: "[]",
  collectionStatus: "COMPLETE",
  evidenceAsOf: "2026-01-05T20:00:00.000Z",
  collectedAt: "2026-01-05T20:00:01.000Z",
  error: null,
});
db.close();
