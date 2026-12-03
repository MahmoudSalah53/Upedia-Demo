import { handleUpediaAssetProxy } from "@/lib/upedia-proxy";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return handleUpediaAssetProxy(request, `/wp-includes/${path.join("/")}`);
}

export async function HEAD(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return handleUpediaAssetProxy(request, `/wp-includes/${path.join("/")}`);
}
