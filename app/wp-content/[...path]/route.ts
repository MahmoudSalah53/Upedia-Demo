import { NextResponse } from "next/server";
import { handleUpediaApiProxy, handleUpediaAssetProxy } from "@/lib/upedia-proxy";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return handleUpediaAssetProxy(request, `/wp-content/${path.join("/")}`);
}

export async function HEAD(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return handleUpediaAssetProxy(request, `/wp-content/${path.join("/")}`);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return handleUpediaApiProxy(request, `/wp-content/${path.join("/")}`);
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
