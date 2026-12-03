import { NextResponse } from "next/server";
import { handleUpediaApiProxy } from "@/lib/upedia-proxy";

export const dynamic = "force-dynamic";

async function proxy(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  const { path } = await context.params;
  const suffix = path && path.length > 0 ? `/${path.join("/")}` : "/";
  return handleUpediaApiProxy(request, `/wp-admin${suffix}`);
}

export const GET = proxy;
export const POST = proxy;

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
