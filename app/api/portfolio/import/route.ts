import { getPortfolioStore, type ImportResult } from "@/db/portfolio-store";
import { getPersistenceMode } from "@/db/config";
import { saveBrokerageReportToImports } from "@/importers/config";

type UploadedBrokerageFile = {
  filename: string;
  bytes: Uint8Array;
};

async function readUploadedFile(request: Request): Promise<UploadedBrokerageFile | null> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) return null;
  const form = await request.formData();
  const file = form.get("file");
  if (!file) return null;
  if (!(file instanceof File)) {
    throw new Error("No brokerage report file was selected.");
  }
  return { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

export async function POST(request?: Request) {
  if (getPersistenceMode() !== "sqlite") {
    return Response.json({ error: "Portfolio import requires native SQLite persistence." }, { status: 503 });
  }
  const store = getPortfolioStore();
  store.ensureSchema();
  try {
    const uploaded = request ? await readUploadedFile(request) : null;
    if (uploaded) {
      const saved = saveBrokerageReportToImports(uploaded.filename, uploaded.bytes);
      const result = store.importFromFile(saved.savedPath);
      const payload: ImportResult = {
        ...result,
        savedFilename: saved.savedFilename,
        renamed: saved.renamed,
      };
      return Response.json(payload, { status: result.ok ? 200 : 400 });
    }
    const result = store.importLatestFromDirectory();
    return Response.json(result, { status: result.ok ? 200 : 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Brokerage import failed.";
    return Response.json({ ok: false, error: message }, { status: 400 });
  }
}
