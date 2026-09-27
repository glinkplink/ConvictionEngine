import { labResponse } from "@/lib/thousandx-lab/http";

export async function GET(request: Request) {
  const scopeId = new URL(request.url).searchParams.get("scopeId") ?? "";
  return labResponse((service) => service.violations(scopeId));
}