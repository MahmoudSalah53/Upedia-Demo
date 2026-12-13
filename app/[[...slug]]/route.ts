import { handleStaticUpediaHomeRequest } from "@/lib/upedia-static-home";

export const dynamic = "force-dynamic";

export async function GET() {
  return handleStaticUpediaHomeRequest();
}

export async function HEAD() {
  return handleStaticUpediaHomeRequest();
}
