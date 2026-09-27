import { labResponse, readJson } from "@/lib/thousandx-lab/http";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const body = await readJson(request);
  return labResponse((service) => service.revisePlan(id, body));
}
