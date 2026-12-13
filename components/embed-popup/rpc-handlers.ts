/**
 * LiveKit RPC method handlers for Upedia Academy voice assistant.
 * Registered via `room.registerRpcMethod` in agent-client.tsx.
 */

import type { RpcInvocationData } from "livekit-client";
import SiteAutomation from "@/utils/siteAutomation";
import {
  openProduct as localOpenProduct,
  selectOptions as localSelectOptions,
  startRegistration as localStartRegistration,
  getPageState as localGetPageState,
} from "@/utils/khalidRpc";

declare global {
  interface Window {
    __iframeMode: boolean;
    __executeParentAction: (
      action: string,
      data: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;
    __upediaShowProducts?: (payload: Record<string, unknown>) => boolean;
    __upediaShowCourses?: (payload: Record<string, unknown>) => boolean;
    __upediaOpenCart?: () =>
      | Promise<{ ok: boolean; reason?: string } | boolean>
      | { ok: boolean; reason?: string }
      | boolean;
    __upediaClosePanel?: (
      panel: string,
    ) =>
      | Promise<{ ok: boolean; reason?: string } | boolean>
      | { ok: boolean; reason?: string }
      | boolean;
    __upediaRefreshCart?: () => boolean;
    __showEraCodaCheckoutModal?: (lang?: string, reason?: "checkout" | "auth") => void;
    __upediaCurrentUrl?: string;
  }
}

function parsePayload(data: { payload?: string | unknown }): Record<string, unknown> {
  if (!data || data.payload === undefined || data.payload === null || data.payload === "") {
    return {};
  }
  if (typeof data.payload === "string") {
    try {
      const parsed = JSON.parse(data.payload);
      return parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : { value: parsed };
    } catch {
      return { value: data.payload };
    }
  }
  if (typeof data.payload === "object") {
    return data.payload as Record<string, unknown>;
  }
  return {};
}

const isIframeMode = (): boolean =>
  typeof window !== "undefined" && window.__iframeMode === true;

function detectActiveLang(hintUrl?: string): "ar" | "en" {
  const fromHint = String(hintUrl || "");
  if (/^\/ar(?:\/|$|\?)/i.test(fromHint) || /upediaacademy\.com\/ar(?:\/|$|\?)/i.test(fromHint)) {
    return "ar";
  }
  if (typeof window !== "undefined") {
    const iframeDomUrl = window.__iframeDOMData?.url || "";
    if (/^\/ar(?:\/|$|\?)/i.test(iframeDomUrl) || /upediaacademy\.com\/ar(?:\/|$|\?)/i.test(iframeDomUrl)) {
      return "ar";
    }
    if (/^\/ar(?:\/|$)/i.test(window.location.pathname)) {
      return "ar";
    }
  }
  return "en";
}

function formatActionReply(
  raw: Record<string, unknown> | null | undefined,
  defaultFailReason: string,
  options: { includeCart?: boolean } = {},
): string {
  const rec = raw && typeof raw === "object" ? raw : {};
  const hasErrorKey = typeof rec.error === "string" && rec.error.trim().length > 0;

  if (rec.ok === true && !hasErrorKey) {
    const out: Record<string, unknown> = { ok: true };
    if (options.includeCart && rec.cart) {
      out.cart = rec.cart;
    }
    return JSON.stringify(out);
  }

  const reason = String(rec.reason || defaultFailReason).trim() || defaultFailReason;
  const msg = typeof rec.message === "string" && rec.message.trim() ? rec.message.trim() : undefined;
  return JSON.stringify({
    ok: false,
    reason,
    ...(msg ? { message: msg } : {}),
  });
}

function isCheckoutTarget(page?: string, url?: string): boolean {
  const normalizedPage = String(page || "").trim().toLowerCase();
  if (
    normalizedPage === "checkout" ||
    normalizedPage === "payment" ||
    normalizedPage === "pay" ||
    normalizedPage === "order-pay" ||
    normalizedPage === "lp-checkout"
  ) {
    return true;
  }
  const raw = String(url || "");
  return (
    /(?:^|\/)(?:ar\/)?(?:checkout|lp-checkout(?:-\d+)?|wc-api)(?:\/|\?|#|$)/i.test(
      raw,
    ) ||
    /(?:^|\/)(?:order-pay|add-payment-method)(?:\/|\?|#|$)/i.test(raw) ||
    /[?&](?:pay_for_order|wc-ajax=checkout)(?:=|&|$)/i.test(raw)
  );
}

async function runParentAction(
  action: string,
  data: Record<string, unknown>,
  fallbackExecutor?: () => Promise<Record<string, unknown>> | Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (isIframeMode() && typeof window.__executeParentAction === "function") {
    return window.__executeParentAction(action, data);
  }
  if (fallbackExecutor) {
    return await fallbackExecutor();
  }
  return { ok: false, reason: "bridge_unavailable" };
}

async function callUpediaRpcServer(
  action: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (isIframeMode() && typeof window.__executeParentAction === "function") {
    const res = await window.__executeParentAction("upedia_rpc", {
      rpcAction: action,
      payload,
    });
    const clean = { ...res };
    if (action === "get_cart") {
      delete clean.success;
      delete clean.ok;
    } else {
      delete clean.success;
    }
    return clean;
  }

  const res = await fetch("/api/upedia-rpc", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ action, payload }),
  });
  return (await res.json()) as Record<string, unknown>;
}

function isAuthTarget(page?: string, url?: string): boolean {
  const normalizedPage = String(page || "").trim().toLowerCase();
  if (
    normalizedPage === "login" ||
    normalizedPage === "signin" ||
    normalizedPage === "sign-in" ||
    normalizedPage === "register" ||
    normalizedPage === "signup" ||
    normalizedPage === "sign-up" ||
    normalizedPage === "account" ||
    normalizedPage === "my-account" ||
    normalizedPage === "profile"
  ) {
    return true;
  }
  const raw = String(url || "");
  return (
    /(?:^|\/)(?:ar\/)?(?:login|signin|sign-in|register|signup|sign-up|account|my-account|user-account|user-login|user-register|forgot-password|reset-password|lost-password|lp-profile|wp-login\.php|wp-register\.php)(?:\/|\?|#|$)/i.test(
      raw,
    ) ||
    /[?&](?:loginSocial|action=(?:register|lostpassword|rp|resetpass))(?:=|&|$)/i.test(
      raw,
    )
  );
}

function formatKhalidRpcReply(
  raw: Record<string, unknown> | null | undefined,
  defaultError: string,
): string {
  const rec = raw && typeof raw === "object" ? raw : {};
  const isOk = rec.ok === true && !rec.error;
  if (isOk) {
    const out: Record<string, unknown> = { ok: true };
    if (rec.state !== undefined) out.state = rec.state;
    if (rec.modal_open !== undefined) out.modal_open = rec.modal_open;
    if (rec.demo_mode !== undefined) out.demo_mode = rec.demo_mode;
    return JSON.stringify(out);
  }
  const error =
    String(rec.error || rec.reason || defaultError).trim() || defaultError;
  const message =
    typeof rec.message === "string" && rec.message.trim()
      ? rec.message.trim()
      : undefined;
  return JSON.stringify({
    ok: false,
    error,
    ...(message ? { message } : {}),
  });
}

function resolveUpediaNavigateUrl(payload: Record<string, unknown>): {
  mode: "checkout" | "auth" | "cart" | "product" | "url";
  url?: string;
  lang: "ar" | "en";
} {
  const rawPath = String(payload.path ?? "").trim();
  const rawUrl = String(payload.url ?? rawPath ?? payload.route ?? "").trim();
  const page = String(payload.page ?? "").trim().toLowerCase();
  const explicitLang = String(payload.lang ?? payload.language ?? "").trim().toLowerCase();
  const lang: "ar" | "en" =
    explicitLang === "ar"
      ? "ar"
      : explicitLang === "en"
        ? "en"
        : detectActiveLang(rawPath || rawUrl);
  const prefix = lang === "ar" ? "/ar" : "";

  if (isCheckoutTarget(page, rawPath || rawUrl)) {
    return { mode: "checkout", lang };
  }

  if (isAuthTarget(page, rawPath || rawUrl)) {
    return { mode: "auth", lang };
  }

  if (page === "cart" || /(?:^|\/)(?:ar\/)?cart(?:\/|\?|#|$)/i.test(rawPath || rawUrl)) {
    return { mode: "cart", url: `${prefix}/cart/`, lang };
  }

  if (rawUrl.startsWith("#") || rawPath.startsWith("#")) {
    return { mode: "url", url: rawUrl || rawPath, lang };
  }

  if (page === "home") {
    return { mode: "url", url: "#top", lang };
  }

  if (page === "courses" || page === "shop" || page === "programmes" || page === "programs") {
    return { mode: "url", url: "#programmes", lang };
  }

  if (page === "try_demo" || page === "demo" || page === "start" || page === "placement_test") {
    return { mode: "url", url: "#start", lang };
  }

  if (page === "method" || page === "why") {
    return { mode: "url", url: "#method", lang };
  }

  if (page === "upedian_method") {
    return { mode: "url", url: "#upedian-method", lang };
  }

  if (page === "tutors" || page === "teachers") {
    return { mode: "url", url: "#tutors", lang };
  }

  if (page === "ambassadors") {
    return { mode: "url", url: "#ambassadors", lang };
  }

  if (page === "faq" || page === "faqs") {
    return { mode: "url", url: "#faq", lang };
  }

  if (page === "stories" || page === "reviews") {
    return { mode: "url", url: "#reviews", lang };
  }

  if (
    page === "product" ||
    page === "course" ||
    /^\/(?:ar\/)?product\/[^/?#]+/i.test(rawPath)
  ) {
    if (/^\/(?:ar\/)?product\/[^/?#]+/i.test(rawPath)) {
      return { mode: "product", url: rawPath, lang };
    }
    const slug = String(payload.slug || payload.id || "")
      .trim()
      .replace(/^\/+|\/+$/g, "");
    if (slug) {
      return {
        mode: "product",
        url: `${prefix}/product/${encodeURIComponent(slug)}`,
        lang,
      };
    }
  }

  if (page === "category") {
    const category = String(payload.category || payload.slug || "")
      .trim()
      .replace(/^\/+|\/+$/g, "");
    if (category) {
      return { mode: "url", url: `${prefix}/product-category/${category}/`, lang };
    }
  }

  if (page === "search") {
    const query = String(payload.query || "").trim();
    const target = query
      ? `${prefix || ""}/?s=${encodeURIComponent(query)}&post_type=product`
      : `${prefix}/courses/`;
    return { mode: "url", url: target, lang };
  }

  if (rawPath) {
    return { mode: "url", url: rawPath, lang };
  }

  if (rawUrl) {
    return { mode: "url", url: rawUrl, lang };
  }

  return { mode: "url", url: prefix ? `${prefix}/` : "/", lang };
}

export const rpcHandlers = {
  open_product: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      console.log("[OPEN_PRODUCT RPC] Payload:", payload);
      const res = await runParentAction("open_product", payload, async () => {
        return (await localOpenProduct(payload)) as unknown as Record<string, unknown>;
      });
      return formatKhalidRpcReply(res, "navigation_failed");
    } catch (error) {
      console.error("[OPEN_PRODUCT RPC] Error:", error);
      return JSON.stringify({
        ok: false,
        error: "navigation_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  select_options: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      console.log("[SELECT_OPTIONS RPC] Payload:", payload);
      const res = await runParentAction("select_options", payload, async () => {
        return (await localSelectOptions(payload)) as unknown as Record<string, unknown>;
      });
      return formatKhalidRpcReply(res, "selection_failed");
    } catch (error) {
      console.error("[SELECT_OPTIONS RPC] Error:", error);
      return JSON.stringify({
        ok: false,
        error: "selection_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  start_registration: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      console.log("[START_REGISTRATION RPC] Payload:", payload);
      const res = await runParentAction("start_registration", payload, async () => {
        return (await localStartRegistration(payload)) as unknown as Record<string, unknown>;
      });
      return formatKhalidRpcReply(res, "registration_failed");
    } catch (error) {
      console.error("[START_REGISTRATION RPC] Error:", error);
      return JSON.stringify({
        ok: false,
        error: "registration_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  get_page_state: async (): Promise<string> => {
    try {
      const res = await runParentAction("get_page_state", {}, () => ({
        ok: true,
        state: localGetPageState(),
      }));
      if (res && typeof res === "object" && res.state && typeof res.state === "object") {
        return JSON.stringify(res.state);
      }
      return JSON.stringify({
        path: "/",
        url: typeof window !== "undefined" ? window.location.origin : "",
        page_type: "other",
        title: "Upedia Academy",
      });
    } catch (error) {
      console.error("[GET_PAGE_STATE RPC] Error:", error);
      return JSON.stringify({
        ok: false,
        error: "state_unavailable",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  navigate: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const resolved = resolveUpediaNavigateUrl(payload);
      console.log("[NAVIGATE RPC] Resolved:", resolved, "from payload:", payload);

      if (resolved.mode === "product" && resolved.url) {
        const res = await runParentAction(
          "open_product",
          { ...payload, path: resolved.url },
          async () => {
            return (await localOpenProduct({
              ...payload,
              path: resolved.url,
            })) as unknown as Record<string, unknown>;
          },
        );
        return formatKhalidRpcReply(res, "navigation_failed");
      }

      if (resolved.mode === "checkout" || resolved.mode === "auth") {
        const blockReason = resolved.mode === "auth" ? "auth" : "checkout";
        if (typeof window !== "undefined") {
          try {
            window.parent?.postMessage(
              {
                type: "upedia-demo-checkout-blocked",
                lang: resolved.lang,
                reason: blockReason,
              },
              "*",
            );
            window.__showEraCodaCheckoutModal?.(resolved.lang, blockReason);
          } catch {
            // ignore
          }
        }
        return JSON.stringify({
          ok: false,
          reason: "demo_mode",
          message:
            blockReason === "auth"
              ? resolved.lang === "ar"
                ? "هذه بيئة عرض وتجربة تقنية فقط ولا يمكن تسجيل الدخول أو إنشاء حساب هنا. يُرجى زيارة الموقع الرسمي لأكاديمية يوبيديا upediaacademy.com."
                : "This is a technical demo environment by EraCoda. Login and registration are disabled — please visit upediaacademy.com."
              : resolved.lang === "ar"
                ? "هذه بيئة عرض وتجربة تقنية فقط ولا يمكن إتمام الدفع أو الاشتراك هنا. للتسجيل الفعلي يُرجى زيارة الموقع الرسمي لأكاديمية يوبيديا upediaacademy.com."
                : "This is a technical demo environment by EraCoda. Real checkout is disabled — please visit upediaacademy.com to enroll.",
        });
      }

      if (resolved.mode === "cart") {
        const res = await runParentAction("open_cart", { lang: resolved.lang }, async () => {
          if (typeof window.__upediaOpenCart === "function") {
            const r = await window.__upediaOpenCart();
            return typeof r === "boolean" ? { ok: r } : r;
          }
          return { ok: false, reason: "cart_unavailable" };
        });
        return formatActionReply(res, "cart_unavailable");
      }

      const targetUrl = resolved.url || "/";
      const res = await runParentAction("navigate", { url: targetUrl }, () => {
        const ok = SiteAutomation.navigate(targetUrl);
        return { ok, success: ok };
      });

      const ok = (res.ok === true || res.success === true) && !res.error;
      if (ok) {
        return JSON.stringify({ ok: true });
      }
      const failMsg = typeof res.message === "string" && res.message.trim() ? res.message.trim() : undefined;
      return JSON.stringify({
        ok: false,
        reason: String(res.reason || "navigation_failed"),
        ...(failMsg ? { message: failMsg } : {}),
      });
    } catch (error) {
      console.error("[NAVIGATE RPC] Error:", error);
      return JSON.stringify({
        ok: false,
        reason: "navigation_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  close_panel: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const panel = String(payload.panel || "popup").trim().toLowerCase();
      const res = await runParentAction("close_panel", { panel }, async () => {
        if (typeof window.__upediaClosePanel === "function") {
          const r = await window.__upediaClosePanel(panel);
          return typeof r === "boolean"
            ? { ok: r, ...(r ? {} : { reason: "not_open" }) }
            : r;
        }
        return { ok: false, reason: "not_open" };
      });
      return formatActionReply(res, "not_open");
    } catch (error) {
      console.error("[CLOSE_PANEL RPC] Error:", error);
      return JSON.stringify({
        ok: false,
        reason: "close_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  add_to_cart: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const result = await callUpediaRpcServer("add_to_cart", payload);
      return formatActionReply(result, "store_error", { includeCart: true });
    } catch (error) {
      return JSON.stringify({
        ok: false,
        reason: "store_error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  update_cart_quantity: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const result = await callUpediaRpcServer("update_cart_quantity", payload);
      return formatActionReply(result, "store_error", { includeCart: true });
    } catch (error) {
      return JSON.stringify({
        ok: false,
        reason: "store_error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  remove_from_cart: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const result = await callUpediaRpcServer("remove_from_cart", payload);
      return formatActionReply(result, "store_error", { includeCart: true });
    } catch (error) {
      return JSON.stringify({
        ok: false,
        reason: "store_error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  get_cart: async (): Promise<string> => {
    try {
      const result = await callUpediaRpcServer("get_cart", {});
      return JSON.stringify({
        items: Array.isArray(result.items) ? result.items : [],
        favourites: [],
      });
    } catch {
      return JSON.stringify({ items: [], favourites: [] });
    }
  },

  show_products: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const res = await runParentAction("show_products", payload, () => {
        const ok = window.__upediaShowProducts?.(payload) ?? false;
        return { ok };
      });
      return formatActionReply(
        { ok: (res.ok === true || res.success === true) && !res.error, reason: res.reason },
        "render_failed",
      );
    } catch (error) {
      return JSON.stringify({
        ok: false,
        reason: "render_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  },

  show_courses: async (data: RpcInvocationData): Promise<string> => {
    return rpcHandlers.show_products(data);
  },

  checkout: async (): Promise<string> => {
    const lang = detectActiveLang();
    if (typeof window !== "undefined") {
      try {
        window.parent?.postMessage(
          { type: "upedia-demo-checkout-blocked", lang },
          "*",
        );
        window.__showEraCodaCheckoutModal?.(lang);
      } catch {
        // ignore
      }
    }
    return JSON.stringify({
      ok: false,
      reason: "demo_mode",
      message:
        lang === "ar"
          ? "هذا الموقع للعرض والتجربة فقط من EraCoda ولا يمكن إتمام الدفع أو الاشتراك هنا. للتسجيل الفعلي يرجى زيارة upediaacademy.com."
          : "This is a technical demo environment by EraCoda. Real checkout is disabled — please visit https://upediaacademy.com/ to enroll.",
    });
  },

  // ===== Generic DOM Automation RPCs =====

  click_button: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const rawJsid = payload.jsid ?? payload.jsId ?? payload.value;
      const jsid = typeof rawJsid === "number" ? String(rawJsid) : String(rawJsid || "");
      if (!jsid) return JSON.stringify({ ok: false, reason: "not_found" });

      const res = await runParentAction("click_button", { jsId: jsid }, () => ({
        ok: SiteAutomation.click_button(jsid),
      }));
      const ok = res.ok === true || res.success === true;
      return JSON.stringify(ok ? { ok: true } : { ok: false, reason: "not_found" });
    } catch {
      return JSON.stringify({ ok: false, reason: "not_found" });
    }
  },

  fill_input: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const jsid = String(payload.jsid || "");
      const text = String(payload.text ?? payload.value ?? "");
      if (!jsid) return JSON.stringify({ ok: false, reason: "invalid_jsid" });

      const res = await runParentAction(
        "fill_input",
        { jsId: jsid, value: text },
        () => ({ ok: SiteAutomation.fill_input(jsid, text) }),
      );
      const ok = res.ok === true || res.success === true;
      return JSON.stringify(ok ? { ok: true } : { ok: false, reason: "not_found" });
    } catch {
      return JSON.stringify({ ok: false, reason: "fill_failed" });
    }
  },

  set_radio: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const jsid = String(payload.jsid || "");
      if (!jsid) return JSON.stringify({ ok: false, reason: "invalid_jsid" });
      const res = await runParentAction(
        "set_radio",
        { jsId: jsid, checked: true },
        () => ({ ok: SiteAutomation.set_radio(jsid, String(payload.value || "")) }),
      );
      const ok = res.ok === true || res.success === true;
      return JSON.stringify(ok ? { ok: true } : { ok: false, reason: "not_found" });
    } catch {
      return JSON.stringify({ ok: false, reason: "radio_failed" });
    }
  },

  set_checkbox: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const jsid = String(payload.jsid || "");
      const checked = typeof payload.checked === "boolean" ? payload.checked : undefined;
      if (!jsid) return JSON.stringify({ ok: false, reason: "invalid_jsid" });
      const res = await runParentAction(
        "set_checkbox",
        { jsId: jsid, checked: checked !== false },
        () => ({ ok: SiteAutomation.set_checkbox(jsid, checked) }),
      );
      const ok = res.ok === true || res.success === true;
      return JSON.stringify(ok ? { ok: true } : { ok: false, reason: "not_found" });
    } catch {
      return JSON.stringify({ ok: false, reason: "checkbox_failed" });
    }
  },

  select_option: async (data: RpcInvocationData): Promise<string> => {
    try {
      const payload = parsePayload(data);
      const jsid = String(payload.jsid || "");
      const valueOrText = String(payload.value ?? payload.text ?? payload.valueOrText ?? "");
      if (!jsid || !valueOrText) {
        return JSON.stringify({ ok: false, reason: "invalid_params" });
      }
      const res = await runParentAction(
        "select_option",
        { jsId: jsid, optionText: valueOrText, optionValue: valueOrText },
        () => ({ ok: SiteAutomation.select_option(jsid, valueOrText) }),
      );
      const ok = res.ok === true || res.success === true;
      return JSON.stringify(ok ? { ok: true } : { ok: false, reason: "not_found" });
    } catch {
      return JSON.stringify({ ok: false, reason: "select_failed" });
    }
  },
};
