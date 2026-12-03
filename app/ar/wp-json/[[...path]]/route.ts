import { NextResponse } from "next/server";
import { handleUpediaApiProxy } from "@/lib/upedia-proxy";

export const dynamic = "force-dynamic";

async function proxy(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  const { path } = await context.params;
  const suffix = path && path.length > 0 ? `/${path.join("/")}` : "/";
  return handleUpediaApiProxy(request, `/ar/wp-json${suffix}`);
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
