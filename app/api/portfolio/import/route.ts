import { getPortfolioStore } from "@/db/portfolio-store";
import { getPersistenceMode } from "@/db/config";

export async function POST() {
  if (getPersistenceMode() !== "sqlite") {
    return Response.json({ error: "Portfolio import requires native SQLite persistence." }, { status: 503 });
  }
  const store = getPortfolioStore();
  store.ensureSchema();
  const result = store.importLatestFromDirectory();
  return Response.json(result, { status: result.ok ? 200 : 400 });
}
