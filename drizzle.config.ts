import { defineConfig } from "drizzle-kit";
import { DEFAULT_DB_PATH } from "./db/config";

export default defineConfig({
  out: "./drizzle",
  schema: "./db/schema.ts",
  dialect: "sqlite",
  dbCredentials: {
    url: process.env.CE_DB_PATH ?? DEFAULT_DB_PATH,
  },
});
