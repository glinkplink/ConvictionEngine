import { defineConfig } from "drizzle-kit";
import os from "node:os";
import path from "node:path";

const defaultDbPath = path.join(os.homedir(), "data", "conviction-engine", "db", "conviction.sqlite");

export default defineConfig({
  out: "./drizzle",
  schema: "./db/schema.ts",
  dialect: "sqlite",
  dbCredentials: {
    url: process.env.CE_DB_PATH ?? defaultDbPath,
  },
});
