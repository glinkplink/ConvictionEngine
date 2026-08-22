import { getPortfolioStore } from "@/db/portfolio-store";
import { getPersistenceMode } from "@/db/config";

export async function GET() {
  if (getPersistenceMode() !== "sqlite") {
    return Response.json({ error: "Portfolio import requires native SQLite persistence." }, { status: 503 });
  }
  const store = getPortfolioStore();
  store.ensureSchema();
  return Response.json(store.readState());
}
