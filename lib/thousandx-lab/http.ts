import { getPersistenceMode } from "@/db/config";
import { IllegalAction } from "@/engine/thousandx-lab/state-machine";
import { LAB_SQLITE_REQUIRED } from "@/engine/thousandx-lab/policy";
import { LabValidationError } from "@/engine/thousandx-lab/validation";
import type { LabService } from "@/lib/thousandx-lab/service";

export function labUnavailable(): boolean {
  return getPersistenceMode() !== "sqlite";
}

export async function labResponse(work: (service: LabService) => unknown): Promise<Response> {
  if (labUnavailable()) return Response.json({ unavailable: true, error: LAB_SQLITE_REQUIRED }, { status: 503 });
  try {
    const { openSqliteLabStore } = await import("@/db/sqlite-thousandx-lab-store");
    const { createLabService } = await import("@/lib/thousandx-lab/service");
    return Response.json(await work(createLabService(openSqliteLabStore())));
  } catch (error) {
    const status = typeof error === "object" && error && "status" in error && typeof error.status === "number" ? error.status : error instanceof LabValidationError || error instanceof IllegalAction ? 400 : 500;
    const message = error instanceof Error ? error.message : "Lab request failed";
    const code = typeof error === "object" && error && "code" in error ? error.code : "error";
    return Response.json({ error: message, code }, { status });
  }
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
