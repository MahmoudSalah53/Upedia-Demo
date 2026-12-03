import { NextResponse } from "next/server";
import {
  UPEDIA_UPSTREAM,
  appendUpstreamCookies,
  filterUpstreamCookies,
} from "@/lib/upedia-proxy";

export const dynamic = "force-dynamic";

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

interface WcCartItem {
  key?: string;
  id?: number;
  quantity?: number;
  name?: string;
  sku?: string;
  permalink?: string;
  prices?: { price?: string; currency_minor_unit?: number };
}

interface WcCartResponse {
  items?: WcCartItem[];
  totals?: { total_price?: string; currency_code?: string; currency_minor_unit?: number };
}

function formatCartForRpc(cart: WcCartResponse | null) {
  const rawItems = Array.isArray(cart?.items) ? cart!.items : [];
  const items = rawItems.map((it) => {
    const minorUnit = Number(it.prices?.currency_minor_unit ?? 2);
    const divisor = Math.pow(10, minorUnit);
    const rawPrice = Number(it.prices?.price ?? 0);
    return {
      key: String(it.key || ""),
      product_id: String(it.id || ""),
      sku: String(it.sku || it.id || ""),
      name: String(it.name || ""),
      quantity: Number(it.quantity) || 1,
      price: Number.isFinite(rawPrice) ? rawPrice / divisor : undefined,
    };
  });
  return { items, favourites: [] };
}

async function fetchWcStore(
  path: string,
  options: {
    method?: string;
    cookie: string;
    nonce?: string;
    body?: Record<string, unknown>;
  },
): Promise<{ res: Response; data: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    "User-Agent": DEFAULT_UA,
    Accept: "application/json",
    Origin: UPEDIA_UPSTREAM,
    Referer: `${UPEDIA_UPSTREAM}/`,
  };
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.nonce) headers.Nonce = options.nonce;
  if (options.body) headers["Content-Type"] = "application/json";

  const res = await fetch(`${UPEDIA_UPSTREAM}${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  return { res, data };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      action?: string;
      payload?: Record<string, unknown>;
    };
    const action = String(body?.action || "").trim();
    const payload =
      body?.payload && typeof body.payload === "object" ? body.payload : {};
    const cookie = filterUpstreamCookies(request.headers.get("cookie"));

    if (action === "get_cart") {
      const { res, data } = await fetchWcStore("/wp-json/wc/store/v1/cart", {
        cookie,
      });
      const resHeaders = new Headers({ "Cache-Control": "no-store" });
      appendUpstreamCookies(resHeaders, res);
      return NextResponse.json(formatCartForRpc(data as WcCartResponse), {
        headers: resHeaders,
      });
    }

    if (action === "add_to_cart") {
      const productId = Number(payload.variation_id || payload.product_id || payload.id);
      const quantity = Math.max(1, Number(payload.quantity) || 1);
      if (!Number.isFinite(productId) || productId <= 0) {
        return NextResponse.json({ ok: false, reason: "invalid_product_id" });
      }

      // First fetch cart to obtain WooCommerce Store API Nonce & session cookie
      const cartInit = await fetchWcStore("/wp-json/wc/store/v1/cart", { cookie });
      const nonce = cartInit.res.headers.get("nonce") || "";
      const initSetCookies = cartInit.res.headers.getSetCookie?.() || [];
      const mergedCookie = [
        cookie,
        ...initSetCookies.map((c) => c.split(";")[0]),
      ]
        .filter(Boolean)
        .join("; ");

      const addBody: Record<string, unknown> = { id: productId, quantity };
      if (Array.isArray(payload.variation)) {
        addBody.variation = payload.variation;
      }

      const { res, data } = await fetchWcStore(
        "/wp-json/wc/store/v1/cart/add-item",
        {
          method: "POST",
          cookie: mergedCookie,
          nonce,
          body: addBody,
        },
      );

      const resHeaders = new Headers({ "Cache-Control": "no-store" });
      appendUpstreamCookies(resHeaders, cartInit.res);
      appendUpstreamCookies(resHeaders, res);

      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            reason: String(data.code || "store_error"),
            message: String(data.message || "Could not add course to cart"),
          },
          { headers: resHeaders },
        );
      }

      return NextResponse.json(
        { ok: true, cart: formatCartForRpc(data as WcCartResponse) },
        { headers: resHeaders },
      );
    }

    if (action === "update_cart_quantity" || action === "remove_from_cart") {
      const cartInit = await fetchWcStore("/wp-json/wc/store/v1/cart", { cookie });
      const nonce = cartInit.res.headers.get("nonce") || "";
      const items = (cartInit.data as WcCartResponse).items || [];
      const targetKey = String(payload.key || "").trim();
      const targetId = String(payload.product_id || payload.id || "").trim();
      const matched = items.find(
        (it) =>
          (targetKey && it.key === targetKey) ||
          (targetId && String(it.id) === targetId),
      );
      if (!matched?.key) {
        return NextResponse.json({ ok: false, reason: "not_in_cart" });
      }

      const endpoint =
        action === "remove_from_cart"
          ? "/wp-json/wc/store/v1/cart/remove-item"
          : "/wp-json/wc/store/v1/cart/update-item";
      const reqBody =
        action === "remove_from_cart"
          ? { key: matched.key }
          : { key: matched.key, quantity: Math.max(1, Number(payload.quantity) || 1) };

      const { res, data } = await fetchWcStore(endpoint, {
        method: "POST",
        cookie,
        nonce,
        body: reqBody,
      });

      const resHeaders = new Headers({ "Cache-Control": "no-store" });
      appendUpstreamCookies(resHeaders, res);

      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            reason: String(data.code || "store_error"),
            message: String(data.message || "Cart update failed"),
          },
          { headers: resHeaders },
        );
      }

      return NextResponse.json(
        { ok: true, cart: formatCartForRpc(data as WcCartResponse) },
        { headers: resHeaders },
      );
    }

    if (action === "search_courses") {
      const q = String(payload.query || payload.search || "").trim();
      const perPage = Math.min(20, Math.max(1, Number(payload.per_page) || 10));
      const qs = new URLSearchParams({ per_page: String(perPage) });
      if (q) qs.set("search", q);
      const { res, data } = await fetchWcStore(
        `/wp-json/wc/store/v1/products?${qs.toString()}`,
        { cookie },
      );
      if (!res.ok) {
        return NextResponse.json({ ok: false, courses: [] });
      }
      return NextResponse.json({ ok: true, courses: data });
    }

    return NextResponse.json(
      { ok: false, reason: "unknown_action" },
      { status: 400 },
    );
  } catch (error) {
    console.error("[Upedia RPC API] Error:", error);
    return NextResponse.json(
      { ok: false, reason: "server_error" },
      { status: 500 },
    );
  }
}
