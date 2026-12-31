import { labResponse } from "@/lib/thousandx-lab/http";

export async function GET() {
  return labResponse((service) => service.load());
}
