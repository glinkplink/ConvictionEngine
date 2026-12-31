import { labResponse } from "@/lib/thousandx-lab/http";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return labResponse((service) => service.handoff(id));
}
