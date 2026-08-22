import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { ensureDbParentDirectory, resolveDbPath } from "./config";
import * as schema from "./schema";

let sqlite: Database.Database | null = null;
let db: BetterSQLite3Database<typeof schema> | null = null;
let activeDbPath: string | null = null;
let loggedDbPath: string | null = null;

function logDbPath(dbPath: string): void {
  if (loggedDbPath === dbPath) {
    return;
  }
  loggedDbPath = dbPath;
  console.info(`[conviction-engine] SQLite database: ${dbPath}`);
}

export function getSqliteDatabase(): Database.Database {
  const dbPath = resolveDbPath();
  if (sqlite && activeDbPath === dbPath) {
    return sqlite;
  }
  if (sqlite) {
    sqlite.close();
    sqlite = null;
    db = null;
  }
  ensureDbParentDirectory(dbPath);
  logDbPath(dbPath);
  sqlite = new Database(dbPath);
  activeDbPath = dbPath;
  return sqlite;
}

export function getSqliteDb(): BetterSQLite3Database<typeof schema> {
  if (!db || !sqlite) {
    db = drizzle(getSqliteDatabase(), { schema });
  }
  return db;
}

export function closeSqliteConnection(): void {
  if (sqlite) {
    sqlite.close();
    sqlite = null;
    db = null;
    activeDbPath = null;
    loggedDbPath = null;
  }
}
