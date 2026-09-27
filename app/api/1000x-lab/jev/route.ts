import { labResponse, readJson } from "@/lib/thousandx-lab/http";

export async function POST(request: Request) {
  const body = await readJson(request);
  return labResponse((service) => service.collectShadow(body));
}
