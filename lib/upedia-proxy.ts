import { NextResponse } from "next/server";

export const UPEDIA_UPSTREAM = "https://upediaacademy.com";
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const INTERNAL_COOKIE_PREFIXES = [
  "__ep_staging_auth",
  "__ep_entry_pass",
  "livekit_",
];

const STATIC_EXT_RE =
  /\.(?:css|js|mjs|map|json|xml|txt|ico|png|jpe?g|webp|avif|gif|svg|woff2?|ttf|eot|otf|mp4|webm|ogg|mp3|wav|pdf|zip)$/i;

export function getRequestOrigin(request: Request): {
  origin: string;
  host: string;
  proto: string;
} {
  const url = new URL(request.url);
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost || request.headers.get("host") || url.host;
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const proto = forwardedProto || url.protocol.replace(":", "") || "http";
  return { origin: `${proto}://${host}`, host, proto };
}

export function detectLocaleFromPath(pathname: string): "ar" | "en" {
  return /^\/ar(?:\/|$)/i.test(pathname || "") ? "ar" : "en";
}

export type DemoBlockedReason = "checkout" | "auth";

export function isCheckoutPathServer(pathStr: string): boolean {
  const raw = String(pathStr || "");
  if (!raw) return false;
  return (
    /(?:^|\/)(?:ar\/)?(?:checkout|lp-checkout(?:-\d+)?|wc-api)(?:\/|\?|#|$)/i.test(
      raw,
    ) ||
    /(?:^|\/)(?:order-pay|add-payment-method)(?:\/|\?|#|$)/i.test(raw) ||
    /[?&](?:pay_for_order|wc-ajax=(?:checkout|wc_stripe_create_order|wc_stripe_create_payment_intent|wc_stripe_create_and_confirm_setup_intent))(?:=|&|$)/i.test(
      raw,
    )
  );
}

export function isAuthPathServer(pathStr: string): boolean {
  const raw = String(pathStr || "");
  if (!raw) return false;
  return (
    /(?:^|\/)(?:ar\/)?(?:login|signin|sign-in|register|signup|sign-up|account|my-account|user-account|user-login|user-register|forgot-password|reset-password|lost-password|lp-profile|wp-login\.php|wp-register\.php)(?:\/|\?|#|$)/i.test(
      raw,
    ) ||
    /[?&](?:loginSocial|action=(?:register|lostpassword|rp|resetpass))(?:=|&|$)/i.test(
      raw,
    )
  );
}

export function getDemoBlockedReasonServer(
  pathStr: string,
): DemoBlockedReason | null {
  if (isCheckoutPathServer(pathStr)) return "checkout";
  if (isAuthPathServer(pathStr)) return "auth";
  return null;
}

function resolveSafeReturnFrameUrl(
  request: Request,
  requestOrigin: string,
  locale: "ar" | "en",
): string {
  const fallback = locale === "ar" ? "/ar?__frame=1" : "/?__frame=1";
  const referer = request.headers.get("referer");
  if (!referer) return fallback;
  try {
    const parsed = new URL(referer);
    if (parsed.origin !== requestOrigin) return fallback;
    const refPath = stripTrailingSlash(parsed.pathname || "/");
    const refFull = `${refPath}${parsed.search || ""}`;
    if (
      getDemoBlockedReasonServer(refFull) !== null ||
      /^\/(?:ar\/)?cart(?:\/|$)/i.test(refPath)
    ) {
      return fallback;
    }
    const sp = new URLSearchParams(parsed.search || "");
    sp.set("__frame", "1");
    const qs = sp.toString();
    return `${refPath}${qs ? `?${qs}` : ""}${parsed.hash || ""}`;
  } catch {
    return fallback;
  }
}

function cleanSetCookieHeader(rawCookie: string): string {
  return rawCookie
    .replace(/;\s*Secure/gi, "")
    .replace(/;\s*SameSite=Strict/gi, "; SameSite=Lax")
    .replace(/;\s*Domain=[^;]+/gi, "");
}

export function appendUpstreamCookies(
  target: Headers,
  upstreamRes: Response,
): void {
  const upstreamCookies = upstreamRes.headers.getSetCookie
    ? upstreamRes.headers.getSetCookie()
    : [upstreamRes.headers.get("set-cookie") || ""].filter(Boolean);

  for (const rawCookie of upstreamCookies) {
    if (!rawCookie) continue;
    target.append("Set-Cookie", cleanSetCookieHeader(rawCookie));
  }
}

export function filterUpstreamCookies(incomingCookie: string | null): string {
  if (!incomingCookie) return "";
  return incomingCookie
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      if (!part) return false;
      const eq = part.indexOf("=");
      const name = (eq === -1 ? part : part.slice(0, eq)).trim();
      return !INTERNAL_COOKIE_PREFIXES.some((prefix) => name.startsWith(prefix));
    })
    .join("; ");
}

function stripTrailingSlash(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  return pathname.replace(/\/+$/, "") || "/";
}

function ensureWpTrailingSlash(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  if (pathname.endsWith("/") || /\.[a-z0-9]+$/i.test(pathname)) return pathname;
  return `${pathname}/`;
}

function rewriteUpstreamLocation(
  rawLocation: string,
  addFrameParam: boolean,
): string {
  let loc = rawLocation.trim();
  try {
    if (/^https?:\/\/(?:www\.)?upediaacademy\.com(?:\/|$)/i.test(loc)) {
      const parsed = new URL(loc);
      loc = stripTrailingSlash(parsed.pathname || "/") + parsed.search + parsed.hash;
    }
  } catch {
    // keep as-is
  }
  if (loc.startsWith("/") && !loc.startsWith("//")) {
    try {
      const u = new URL(loc, "http://localhost");
      const cleanPath = stripTrailingSlash(u.pathname || "/");
      if (addFrameParam) {
        u.searchParams.set("__frame", "1");
      }
      loc = cleanPath + (u.search || "") + (u.hash || "");
    } catch {
      // ignore
    }
  }
  return loc;
}

function rewriteUpediaUrls(
  text: string,
  requestOrigin: string,
  requestHost: string,
  relativeOnly = false,
): string {
  const escapedOrigin = requestOrigin.replace(/\//g, "\\/");
  let out = text;

  if (relativeOnly) {
    // Useful for CSS url(...) so styles work across any host/port
    out = out.replace(/https?:\/\/(?:www\.)?upediaacademy\.com/gi, "");
    out = out.replace(/(?<![:\w])\/\/(?:www\.)?upediaacademy\.com/gi, "");
    return out;
  }

  out = out.replace(
    /https?:\/\/(?:www\.)?upediaacademy\.com/gi,
    requestOrigin,
  );
  out = out.replace(
    /https?:\\\/\\\/(?:www\.)?upediaacademy\.com/gi,
    escapedOrigin,
  );
  out = out.replace(
    /(?<![:\w])\/\/(?:www\.)?upediaacademy\.com/gi,
    `//${requestHost}`,
  );
  // Ensure Upedia secondary media host loads over HTTPS even on http://localhost
  out = out.replace(
    /(?<![:\w])\/\/(?:www\.)?upediaworld\.net/gi,
    "https://upediaworld.net",
  );
  return out;
}

export function buildHostShellHtml(
  locale: "ar" | "en",
  localPath: string,
  search: string,
  blockedNoticeOnLoad: DemoBlockedReason | null = null,
): string {
  const normalizedPath = stripTrailingSlash(localPath || (locale === "ar" ? "/ar" : "/"));
  const params = new URLSearchParams(search || "");
  params.set("__frame", "1");
  const initialFrameSrc = `${normalizedPath}?${params.toString()}`;
  const defaultTitle =
    locale === "ar"
      ? "أكاديمية يوبيديا | Upedia Academy"
      : "Upedia Academy — Online English & School Courses";
  const officialUrl =
    locale === "ar"
      ? "https://upediaacademy.com/ar/"
      : "https://upediaacademy.com/";

  return `<!DOCTYPE html>
<html lang="${locale}" dir="${locale === "ar" ? "rtl" : "ltr"}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
  <meta name="robots" content="noindex, nofollow, noarchive" />
  <title>${defaultTitle}</title>
  <link rel="icon" href="/wp-content/uploads/2023/09/cropped-site-icon-32x32.webp" sizes="32x32" />
  <style id="ep-tab-guard-style">html { visibility: hidden; }</style>
  <script>
    (function () {
      try {
        if (window.sessionStorage.getItem("__ep_tab_verified") !== "1") {
          var nextTarget = window.location.pathname + window.location.search + window.location.hash;
          window.location.replace("/__auth/reenter?next=" + encodeURIComponent(nextTarget));
          return;
        }
      } catch (e) {}
      window.__epTabAuthorized = true;
      var gs = document.getElementById("ep-tab-guard-style");
      if (gs) gs.remove();
    })();
  </script>
  <style>
    :root {
      --ep-bar-h: 38px;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #ffffff;
    }
    #eracoda-top-disclaimer {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      min-height: 38px;
      z-index: 2147483640;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 6px 14px;
      background: linear-gradient(90deg, #0b1424 0%, #101c33 50%, #0b1424 100%);
      border-bottom: 1px solid rgba(240, 165, 40, 0.35);
      color: #cbd5e1;
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, Roboto, sans-serif;
      font-size: 12.5px;
      line-height: 1.45;
      text-align: center;
      box-sizing: border-box;
      flex-wrap: wrap;
    }
    #eracoda-top-disclaimer .ep-top-logo {
      height: 13px;
      width: auto;
      display: block;
      flex: 0 0 auto;
    }
    #eracoda-top-disclaimer .ep-top-sep {
      width: 1px;
      height: 14px;
      background: rgba(255, 255, 255, 0.16);
      flex: 0 0 auto;
    }
    #eracoda-top-disclaimer strong {
      color: #ffffff;
      font-weight: 600;
    }
    #eracoda-top-disclaimer a {
      color: #f0a528;
      font-weight: 600;
      text-decoration: none;
      direction: ltr;
      unicode-bidi: isolate;
      margin-inline-start: 4px;
    }
    #eracoda-top-disclaimer a:hover {
      text-decoration: underline;
    }
    #upedia-live-frame {
      position: fixed;
      top: var(--ep-bar-h);
      left: 0;
      right: 0;
      bottom: 0;
      width: 100vw;
      height: calc(100vh - var(--ep-bar-h));
      border: none;
      margin: 0;
      padding: 0;
      z-index: 1;
      background: #ffffff;
    }
    #lk-iframe-embed-wrapper {
      bottom: 0 !important;
      right: 0 !important;
    }
    #eracoda-demo-checkout-overlay {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(7, 12, 22, 0.76);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, Roboto, sans-serif;
    }
    #eracoda-demo-checkout-overlay.open {
      display: flex;
    }
    #eracoda-demo-checkout-card {
      position: relative;
      width: 100%;
      max-width: 440px;
      background: linear-gradient(180deg, #101c33 0%, #0b1424 100%);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 16px;
      padding: 28px 24px 24px;
      color: #e2e8f0;
      text-align: center;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
    }
    #eracoda-demo-checkout-close {
      position: absolute;
      top: 12px;
      inset-inline-end: 12px;
      width: 32px;
      height: 32px;
      border: 0;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.06);
      color: #94a3b8;
      font-size: 20px;
      line-height: 1;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background .15s, color .15s;
    }
    #eracoda-demo-checkout-close:hover {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
    }
    #eracoda-demo-checkout-logo {
      height: 28px;
      width: auto;
      display: block;
      margin: 0 auto 16px;
    }
    #eracoda-demo-checkout-title {
      margin: 0 0 10px;
      font-size: 18px;
      font-weight: 700;
      color: #ffffff;
    }
    #eracoda-demo-checkout-body {
      margin: 0 0 22px;
      font-size: 14px;
      line-height: 1.8;
      color: #cbd5e1;
    }
    #eracoda-demo-checkout-body strong {
      color: #f0a528;
      font-weight: 600;
    }
    .eracoda-demo-actions {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    #eracoda-demo-checkout-go {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      width: 100%;
      height: 44px;
      border-radius: 10px;
      background: #f0a528;
      color: #0b1424;
      font-size: 14.5px;
      font-weight: 700;
      text-decoration: none;
      transition: background .15s;
    }
    #eracoda-demo-checkout-go:hover {
      background: #f5b942;
    }
    #eracoda-demo-checkout-back {
      width: 100%;
      height: 42px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.04);
      color: #cbd5e1;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
      transition: background .15s, color .15s;
    }
    #eracoda-demo-checkout-back:hover {
      background: rgba(255, 255, 255, 0.1);
      color: #ffffff;
    }
    /* AI Voice Assistant show_products / show_courses overlay (grid + side-by-side compare) */
    #eracoda-products-overlay {
      position: fixed;
      inset: 0;
      top: var(--ep-bar-h);
      z-index: 2147483645;
      display: none;
      align-items: flex-end;
      justify-content: center;
      padding: 20px;
      background: rgba(15, 23, 42, 0.56);
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, Roboto, sans-serif;
      box-sizing: border-box;
    }
    #eracoda-products-overlay.open {
      display: flex;
    }
    #eracoda-products-panel {
      width: 100%;
      max-width: 1080px;
      max-height: calc(100vh - var(--ep-bar-h) - 44px);
      background: #ffffff;
      border-radius: 18px;
      box-shadow: 0 24px 64px rgba(15, 23, 42, 0.35);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      color: #0f172a;
    }
    .ep-prod-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 20px;
      border-bottom: 1px solid #e2e8f0;
      background: #f8fafc;
    }
    .ep-prod-title-wrap {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .ep-prod-badge {
      background: #f8b003;
      color: #0f172a;
      font-size: 11.5px;
      font-weight: 700;
      padding: 3px 9px;
      border-radius: 999px;
      flex: 0 0 auto;
    }
    .ep-prod-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: #0f172a;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ep-prod-close {
      width: 34px;
      height: 34px;
      border: 0;
      border-radius: 999px;
      background: #e2e8f0;
      color: #334155;
      font-size: 20px;
      line-height: 1;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
    }
    .ep-prod-close:hover {
      background: #cbd5e1;
      color: #0f172a;
    }
    .ep-prod-body {
      padding: 18px 20px 24px;
      overflow-y: auto;
      flex: 1 1 auto;
    }
    .ep-prod-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(225px, 1fr));
      gap: 14px;
    }
    .ep-prod-card {
      position: relative;
      display: flex;
      flex-direction: column;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 12px;
      background: #ffffff;
      cursor: pointer;
      transition: transform .15s, box-shadow .15s, border-color .15s;
      text-align: start;
    }
    .ep-prod-card:hover {
      transform: translateY(-2px);
      border-color: #f8b003;
      box-shadow: 0 10px 24px rgba(15, 23, 42, 0.1);
    }
    .ep-prod-index {
      position: absolute;
      top: 10px;
      inset-inline-start: 10px;
      z-index: 2;
      min-width: 24px;
      height: 24px;
      padding: 0 6px;
      border-radius: 999px;
      background: #0f172a;
      color: #ffffff;
      font-size: 12px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .ep-prod-img-wrap {
      position: relative;
      width: 100%;
      height: 155px;
      border-radius: 10px;
      background: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      margin-bottom: 10px;
    }
    .ep-prod-img-wrap img {
      max-width: 90%;
      max-height: 90%;
      object-fit: contain;
    }
    .ep-prod-pills {
      position: absolute;
      top: 8px;
      inset-inline-end: 8px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      align-items: flex-end;
    }
    .ep-pill {
      font-size: 10.5px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 999px;
    }
    .ep-pill-disc { background: #dc2626; color: #ffffff; }
    .ep-pill-best { background: #fef3c7; color: #92400e; }
    .ep-pill-oos { background: #f1f5f9; color: #64748b; }
    .ep-prod-brand {
      font-size: 11.5px;
      font-weight: 600;
      color: #64748b;
      margin-bottom: 4px;
    }
    .ep-prod-name {
      font-size: 13.5px;
      font-weight: 600;
      color: #0f172a;
      line-height: 1.45;
      margin-bottom: 8px;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .ep-prod-price-row {
      display: flex;
      align-items: baseline;
      gap: 8px;
      margin-top: auto;
      margin-bottom: 8px;
      flex-wrap: wrap;
    }
    .ep-prod-price {
      font-size: 16px;
      font-weight: 800;
      color: #0f172a;
    }
    .ep-prod-base {
      font-size: 12px;
      color: #94a3b8;
      text-decoration: line-through;
    }
    .ep-prod-attrs {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .ep-attr-chip {
      font-size: 11px;
      padding: 2px 7px;
      border-radius: 6px;
      background: #f1f5f9;
      color: #475569;
    }
    .ep-compare-wrap {
      overflow-x: auto;
    }
    .ep-compare-table {
      width: 100%;
      border-collapse: collapse;
      min-width: 520px;
    }
    .ep-compare-table th,
    .ep-compare-table td {
      border: 1px solid #e2e8f0;
      padding: 10px 12px;
      vertical-align: top;
      font-size: 13px;
    }
    .ep-compare-table th {
      background: #f8fafc;
      font-weight: 700;
      color: #334155;
      width: 150px;
      text-align: start;
    }
    .ep-compare-btn {
      margin-top: 8px;
      width: 100%;
      height: 36px;
      border: 0;
      border-radius: 8px;
      background: #f8b003;
      color: #0f172a;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
    }
    .ep-compare-btn:hover {
      background: #e09f00;
    }
  </style>
</head>
<body>
  <div id="eracoda-top-disclaimer" dir="${locale === "ar" ? "rtl" : "ltr"}">
    <img class="ep-top-logo" src="/eracoda-logo-dark.png" alt="EraCoda" />
    <span class="ep-top-sep" aria-hidden="true"></span>
    <span id="eracoda-top-disclaimer-text"></span>
  </div>

  <iframe
    id="upedia-live-frame"
    src="about:blank"
    allow="fullscreen *; geolocation *; autoplay *; clipboard-write *"
  ></iframe>

  <div id="eracoda-products-overlay" role="dialog" aria-modal="true" aria-labelledby="eracoda-products-title">
    <div id="eracoda-products-panel">
      <div class="ep-prod-header">
        <div class="ep-prod-title-wrap">
          <span class="ep-prod-badge" id="eracoda-products-count"></span>
          <h2 class="ep-prod-title" id="eracoda-products-title"></h2>
        </div>
        <button type="button" class="ep-prod-close" id="eracoda-products-close" aria-label="Close">&times;</button>
      </div>
      <div class="ep-prod-body" id="eracoda-products-body"></div>
    </div>
  </div>

  <div id="eracoda-demo-checkout-overlay" role="dialog" aria-modal="true" aria-labelledby="eracoda-demo-checkout-title">
    <div id="eracoda-demo-checkout-card">
      <button type="button" id="eracoda-demo-checkout-close" aria-label="Close">&times;</button>
      <img id="eracoda-demo-checkout-logo" src="/eracoda-logo-dark.png" alt="EraCoda" />
      <h2 id="eracoda-demo-checkout-title">هذا الموقع للعرض والتجربة فقط</h2>
      <p id="eracoda-demo-checkout-body"></p>
      <div class="eracoda-demo-actions">
        <a id="eracoda-demo-checkout-go" href="${officialUrl}" target="_blank" rel="noopener noreferrer"></a>
        <button type="button" id="eracoda-demo-checkout-back"></button>
      </div>
    </div>
  </div>

  <script>
    (function () {
      if (!window.__epTabAuthorized) return;
      var INITIAL_FRAME_SRC = ${JSON.stringify(initialFrameSrc)};
      var frame = document.getElementById("upedia-live-frame");
      var topBar = document.getElementById("eracoda-top-disclaimer");
      var topBarText = document.getElementById("eracoda-top-disclaimer-text");
      var checkoutOverlay = document.getElementById("eracoda-demo-checkout-overlay");
      var checkoutCard = document.getElementById("eracoda-demo-checkout-card");
      var checkoutTitle = document.getElementById("eracoda-demo-checkout-title");
      var checkoutBody = document.getElementById("eracoda-demo-checkout-body");
      var checkoutGo = document.getElementById("eracoda-demo-checkout-go");
      var checkoutBack = document.getElementById("eracoda-demo-checkout-back");
      var checkoutClose = document.getElementById("eracoda-demo-checkout-close");

      function syncTopBarHeight() {
        if (!topBar) return;
        var h = topBar.offsetHeight || 38;
        document.documentElement.style.setProperty("--ep-bar-h", h + "px");
      }

      function detectLangFromPath(pathStr) {
        if (/^\\/ar(?:\\/|$)/i.test(pathStr || "")) return "ar";
        return "en";
      }

      function updateTopDisclaimerBar(langHint) {
        if (!topBar || !topBarText) return;
        var activeLang =
          langHint === "ar" || langHint === "en"
            ? langHint
            : detectLangFromPath(window.location.pathname);
        if (activeLang === "ar") {
          document.documentElement.lang = "ar";
          document.documentElement.dir = "rtl";
          topBar.setAttribute("dir", "rtl");
          topBarText.innerHTML =
            'هذه <strong>بيئة عرض وتجربة تقنية</strong> من EraCoda لاستعراض المساعد الصوتي، وليست الموقع الرسمي لأكاديمية يوبيديا — للتسجيل الفعلي: <a href="https://upediaacademy.com/ar/" target="_blank" rel="noopener noreferrer">upediaacademy.com</a>';
        } else {
          document.documentElement.lang = "en";
          document.documentElement.dir = "ltr";
          topBar.setAttribute("dir", "ltr");
          topBarText.innerHTML =
            '<strong>Technical Demo</strong> by EraCoda for AI voice assistant preview — Not the official Upedia Academy website. For official enrollment visit <a href="https://upediaacademy.com/" target="_blank" rel="noopener noreferrer">upediaacademy.com</a>';
        }
        syncTopBarHeight();
      }

      updateTopDisclaimerBar(${JSON.stringify(locale)});
      window.addEventListener("resize", syncTopBarHeight);

      if (frame) {
        frame.src = INITIAL_FRAME_SRC;
      }

      function isCheckoutPath(pathStr) {
        var raw = String(pathStr || "");
        return (
          /(?:^|\\/)(?:ar\\/)?(?:checkout|lp-checkout(?:-\\d+)?|wc-api)(?:\\/|\\?|#|$)/i.test(raw) ||
          /(?:^|\\/)(?:order-pay|add-payment-method)(?:\\/|\\?|#|$)/i.test(raw) ||
          /[?&](?:pay_for_order|wc-ajax=(?:checkout|wc_stripe_create_order|wc_stripe_create_payment_intent|wc_stripe_create_and_confirm_setup_intent))(?:=|&|$)/i.test(raw)
        );
      }

      function isAuthPath(pathStr) {
        var raw = String(pathStr || "");
        return (
          /(?:^|\\/)(?:ar\\/)?(?:login|signin|sign-in|register|signup|sign-up|account|my-account|user-account|user-login|user-register|forgot-password|reset-password|lost-password|lp-profile|wp-login\\.php|wp-register\\.php)(?:\\/|\\?|#|$)/i.test(raw) ||
          /[?&](?:loginSocial|action=(?:register|lostpassword|rp|resetpass))(?:=|&|$)/i.test(raw)
        );
      }

      function getBlockedReason(pathStr) {
        if (isCheckoutPath(pathStr)) return "checkout";
        if (isAuthPath(pathStr)) return "auth";
        return null;
      }

      window.__showEraCodaCheckoutModal = function (preferredLang, reason) {
        if (!checkoutOverlay || !checkoutCard) return;
        var activeLang =
          preferredLang === "ar" || preferredLang === "en"
            ? preferredLang
            : detectLangFromPath(window.location.pathname);
        var isAuthReason = reason === "auth";

        if (activeLang === "ar") {
          checkoutCard.setAttribute("dir", "rtl");
          checkoutTitle.textContent = "هذا الموقع للعرض والتجربة فقط";
          checkoutBody.innerHTML = isAuthReason
            ? "هذه بيئة عرض تقنية مقدّمة من <strong>EraCoda</strong> لتجربة المساعد الصوتي الذكي، ولا يمكن تسجيل الدخول أو إنشاء حساب أو إدارة الحساب من خلالها. للتسجيل أو الدخول لحسابك يُرجى التوجه إلى الموقع الرسمي لأكاديمية يوبيديا (Upedia Academy)."
            : "هذه بيئة عرض تقنية مقدّمة من <strong>EraCoda</strong> لتجربة المساعد الصوتي الذكي، ولا يمكن إتمام عمليات الدفع أو الاشتراك من خلالها. للتسجيل الفعلي يُرجى التوجه إلى الموقع الرسمي لأكاديمية يوبيديا (Upedia Academy).";
          checkoutGo.textContent = "التوجه إلى موقع يوبيديا الرسمي (upediaacademy.com)";
          checkoutGo.setAttribute("href", "https://upediaacademy.com/ar/");
          checkoutBack.textContent = "العودة للتصفح";
        } else {
          checkoutCard.setAttribute("dir", "ltr");
          checkoutTitle.textContent = "Demo Environment Only";
          checkoutBody.innerHTML = isAuthReason
            ? "This site is a technical demo by <strong>EraCoda</strong> to showcase the AI voice assistant. Login, registration, and account access are disabled here. To sign in or create an account, please visit the official Upedia Academy website."
            : "This site is a technical demo by <strong>EraCoda</strong> to showcase the AI voice assistant. Checkout and real payments are disabled here. To enroll in a course, please visit the official Upedia Academy website.";
          checkoutGo.textContent = "Go to Official Upedia Academy (upediaacademy.com)";
          checkoutGo.setAttribute("href", "https://upediaacademy.com/");
          checkoutBack.textContent = "Continue Browsing";
        }
        checkoutOverlay.classList.add("open");
      };

      function closeCheckoutModal() {
        if (checkoutOverlay) checkoutOverlay.classList.remove("open");
      }

      if (checkoutClose) checkoutClose.addEventListener("click", closeCheckoutModal);
      if (checkoutBack) checkoutBack.addEventListener("click", closeCheckoutModal);
      if (checkoutOverlay) {
        checkoutOverlay.addEventListener("click", function (ev) {
          if (ev.target === checkoutOverlay) closeCheckoutModal();
        });
      }
      window.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape") {
          closeCheckoutModal();
          if (typeof window.__upediaCloseProducts === "function") {
            window.__upediaCloseProducts();
          }
        }
      });

      // Course / Product results & side-by-side comparison overlay (for show_products / show_courses RPC)
      var productsOverlay = document.getElementById("eracoda-products-overlay");
      var productsPanel = document.getElementById("eracoda-products-panel");
      var productsTitle = document.getElementById("eracoda-products-title");
      var productsCount = document.getElementById("eracoda-products-count");
      var productsBody = document.getElementById("eracoda-products-body");
      var productsClose = document.getElementById("eracoda-products-close");

      function escapeHtml(str) {
        return String(str == null ? "" : str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      function pickLocalized(val, lang) {
        if (!val) return "";
        if (typeof val === "string") return val;
        return val[lang] || val.ar || val.en || "";
      }

      function formatPrice(amount, lang, currency) {
        if (typeof amount === "string" && /[$£€]|USD|SAR|EGP/i.test(amount)) {
          return amount;
        }
        var num = Number(amount);
        if (!isFinite(num)) return "";
        var formatted = num.toLocaleString("en-US");
        var cur = currency || "$";
        if (cur === "$") return "$" + formatted;
        return lang === "ar" ? formatted + " " + cur : cur + " " + formatted;
      }

      window.__upediaCloseProducts = function () {
        if (productsOverlay) productsOverlay.classList.remove("open");
      };

      if (productsClose) productsClose.addEventListener("click", window.__upediaCloseProducts);
      if (productsOverlay) {
        productsOverlay.addEventListener("click", function (ev) {
          if (ev.target === productsOverlay) window.__upediaCloseProducts();
        });
      }

      window.__upediaShowProducts = function (payload) {
        if (!productsOverlay || !productsPanel || !productsBody) return false;
        var data = payload && typeof payload === "object" ? payload : {};
        var products = Array.isArray(data.products)
          ? data.products
          : Array.isArray(data.courses)
            ? data.courses
            : [];
        var layout = data.layout === "compare" ? "compare" : "grid";
        var activeLang = detectLangFromPath(window.location.pathname);
        var langPrefix = activeLang === "ar" ? "/ar" : "";

        productsPanel.setAttribute("dir", activeLang === "ar" ? "rtl" : "ltr");
        if (productsTitle) {
          productsTitle.textContent =
            data.title ||
            (layout === "compare"
              ? activeLang === "ar" ? "مقارنة الدورات" : "Course Comparison"
              : activeLang === "ar" ? "الدورات المتاحة" : "Available Courses");
        }
        if (productsCount) {
          var totalNum = typeof data.total === "number" ? data.total : products.length;
          productsCount.textContent =
            activeLang === "ar" ? totalNum + " دورة" : totalNum + " courses";
        }

        if (products.length === 0) {
          productsBody.innerHTML =
            '<div style="text-align:center;padding:36px 12px;color:#64748b;font-size:14px;">' +
            (activeLang === "ar" ? "لا توجد دورات مطابقة حالياً." : "No matching courses found.") +
            "</div>";
          productsOverlay.classList.add("open");
          return true;
        }

        if (layout === "compare") {
          var attrKeysMap = {};
          var attrKeys = [];
          for (var i = 0; i < products.length; i++) {
            var attrs = products[i] && products[i].attributes;
            if (attrs && typeof attrs === "object") {
              var ks = Object.keys(attrs);
              for (var k = 0; k < ks.length; k++) {
                if (!attrKeysMap[ks[k]]) {
                  attrKeysMap[ks[k]] = true;
                  attrKeys.push(ks[k]);
                }
              }
            }
          }

          var html = '<div class="ep-compare-wrap"><table class="ep-compare-table"><thead><tr><th></th>';
          for (var c = 0; c < products.length; c++) {
            var p = products[c] || {};
            var pName = pickLocalized(p.name || p.title, activeLang);
            var pBrand = pickLocalized(p.category || p.brand, activeLang);
            var pUrl = pickLocalized(p.url || p.permalink, activeLang) || (langPrefix + "/product/" + (p.slug || p.id || "") + "/");
            var thumb = p.thumbnail || p.image || "";
            html +=
              '<td style="min-width:190px;">' +
              '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">' +
              '<span style="background:#0f172a;color:#fff;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;">#' + (c + 1) + "</span>" +
              "</div>" +
              (thumb ? '<div class="ep-prod-img-wrap" style="height:120px;"><img src="' + escapeHtml(thumb) + '" alt="' + escapeHtml(pName) + '" /></div>' : "") +
              '<div class="ep-prod-brand">' + escapeHtml(pBrand) + "</div>" +
              '<div class="ep-prod-name">' + escapeHtml(pName) + "</div>" +
              '<button type="button" class="ep-compare-btn" data-ep-open-url="' + escapeHtml(pUrl) + '">' +
              (activeLang === "ar" ? "عرض الدورة" : "View Course") +
              "</button></td>";
          }
          html += "</tr></thead><tbody>";

          html += "<tr><th>" + (activeLang === "ar" ? "السعر" : "Price") + "</th>";
          for (var c2 = 0; c2 < products.length; c2++) {
            var pr = (products[c2] && products[c2].price) || {};
            var finalVal = typeof pr === "object" ? (pr.final ?? pr.amount ?? pr.min) : pr;
            var baseVal = typeof pr === "object" ? pr.base : null;
            var cur = typeof pr === "object" ? pr.currency : "$";
            var finalStr = formatPrice(finalVal, activeLang, cur);
            var baseStr = baseVal && Number(baseVal) > Number(finalVal) ? formatPrice(baseVal, activeLang, cur) : "";
            html +=
              '<td><div class="ep-prod-price">' + escapeHtml(finalStr || "—") + "</div>" +
              (baseStr ? '<div class="ep-prod-base">' + escapeHtml(baseStr) + "</div>" : "") +
              "</td>";
          }
          html += "</tr>";

          for (var a = 0; a < attrKeys.length; a++) {
            var aKey = attrKeys[a];
            html += "<tr><th>" + escapeHtml(aKey) + "</th>";
            for (var c3 = 0; c3 < products.length; c3++) {
              var aVal = products[c3] && products[c3].attributes ? products[c3].attributes[aKey] : "—";
              html += "<td>" + escapeHtml(aVal || "—") + "</td>";
            }
            html += "</tr>";
          }
          html += "</tbody></table></div>";
          productsBody.innerHTML = html;
        } else {
          var gridHtml = '<div class="ep-prod-grid">';
          for (var g = 0; g < products.length; g++) {
            var item = products[g] || {};
            var name = pickLocalized(item.name || item.title, activeLang);
            var brand = pickLocalized(item.category || item.brand, activeLang);
            var url = pickLocalized(item.url || item.permalink, activeLang) || (langPrefix + "/product/" + (item.slug || item.id || "") + "/");
            var priceObj = item.price || {};
            var disc = typeof priceObj === "object" ? (Number(priceObj.discountPercent) || 0) : 0;
            var finalRaw = typeof priceObj === "object" ? (priceObj.final ?? priceObj.amount ?? priceObj.min) : priceObj;
            var baseRaw = typeof priceObj === "object" ? priceObj.base : null;
            var curCode = typeof priceObj === "object" ? priceObj.currency : "$";
            var finalTxt = formatPrice(finalRaw, activeLang, curCode);
            var baseTxt = baseRaw && Number(baseRaw) > Number(finalRaw) ? formatPrice(baseRaw, activeLang, curCode) : "";
            var attrsObj = item.attributes && typeof item.attributes === "object" ? item.attributes : {};
            var attrEntries = Object.entries(attrsObj).slice(0, 3);
            var thumbUrl = item.thumbnail || item.image || "";

            gridHtml +=
              '<div class="ep-prod-card" role="button" tabindex="0" data-ep-open-url="' + escapeHtml(url) + '">' +
              '<span class="ep-prod-index">' + (g + 1) + "</span>" +
              '<div class="ep-prod-img-wrap">' +
              (thumbUrl ? '<img src="' + escapeHtml(thumbUrl) + '" alt="' + escapeHtml(name) + '" loading="lazy" />' : "") +
              '<div class="ep-prod-pills">' +
              (disc > 0 ? '<span class="ep-pill ep-pill-disc">-' + disc + "%</span>" : "") +
              (item.isBestSeller ? '<span class="ep-pill ep-pill-best">' + (activeLang === "ar" ? "الأكثر طلباً" : "Popular") + "</span>" : "") +
              "</div></div>" +
              '<div class="ep-prod-brand">' + escapeHtml(brand) + "</div>" +
              '<div class="ep-prod-name">' + escapeHtml(name) + "</div>" +
              (finalTxt
                ? '<div class="ep-prod-price-row">' +
                  '<span class="ep-prod-price">' + escapeHtml(finalTxt) + "</span>" +
                  (baseTxt ? '<span class="ep-prod-base">' + escapeHtml(baseTxt) + "</span>" : "") +
                  "</div>"
                : "") +
              (attrEntries.length
                ? '<div class="ep-prod-attrs">' +
                  attrEntries.map(function (kv) {
                    return '<span class="ep-attr-chip">' + escapeHtml(kv[1]) + "</span>";
                  }).join("") +
                  "</div>"
                : "") +
              "</div>";
          }
          gridHtml += "</div>";
          productsBody.innerHTML = gridHtml;
        }

        var openTargets = productsBody.querySelectorAll("[data-ep-open-url]");
        for (var t = 0; t < openTargets.length; t++) {
          openTargets[t].addEventListener("click", function () {
            var targetUrl = this.getAttribute("data-ep-open-url");
            window.__upediaCloseProducts();
            if (targetUrl && typeof window.__upediaLiveNavigate === "function") {
              window.__upediaLiveNavigate(targetUrl);
            }
          });
        }

        productsOverlay.classList.add("open");
        return true;
      };
      window.__upediaShowCourses = window.__upediaShowProducts;

      var INITIAL_BLOCKED_REASON = ${JSON.stringify(blockedNoticeOnLoad)};
      if (INITIAL_BLOCKED_REASON) {
        try {
          var homeRoute = ${JSON.stringify(locale === "ar" ? "/ar" : "/")};
          window.history.replaceState(null, "", homeRoute);
          window.__upediaCurrentUrl = "https://upediaacademy.com" + homeRoute;
        } catch (e) {}
        setTimeout(function () {
          window.__showEraCodaCheckoutModal(${JSON.stringify(locale)}, INITIAL_BLOCKED_REASON);
        }, 250);
      }

      function normalizePath(p) {
        if (!p || p === "/") return "/";
        return p.replace(/\\/+$/, "") || "/";
      }

      function toFrameUrl(pathname, search, hash) {
        var params = new URLSearchParams(search || "");
        params.set("__frame", "1");
        var qs = params.toString();
        return normalizePath(pathname || "/") + (qs ? "?" + qs : "") + (hash || "");
      }

      // Clean any leftover __frame param from the top-level browser URL bar
      try {
        var topUrl = new URL(window.location.href);
        if (topUrl.searchParams.has("__frame")) {
          topUrl.searchParams.delete("__frame");
          var cleanTop =
            topUrl.pathname +
            (topUrl.searchParams.toString() ? "?" + topUrl.searchParams.toString() : "") +
            topUrl.hash;
          window.history.replaceState(null, "", cleanTop);
        }
      } catch (e) {}

      if (window.location.hash && frame) {
        frame.src = toFrameUrl(window.location.pathname, window.location.search, window.location.hash);
      }

      window.__upediaCurrentUrl =
        "https://upediaacademy.com" + window.location.pathname + window.location.search + window.location.hash;

      function isPanelElementVisible(el, win) {
        if (!el || !el.isConnected) return false;
        if (el.getAttribute("aria-hidden") === "true") return false;
        if (el.getAttribute("data-state") === "closed") return false;
        try {
          var st = (win || window).getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") {
            return false;
          }
        } catch (e) {}
        return el.getClientRects().length > 0;
      }

      function getLiveFrameContext() {
        try {
          var fWin = frame && frame.contentWindow;
          var fDoc = frame && (frame.contentDocument || (fWin && fWin.document));
          return { frameWin: fWin || null, frameDoc: fDoc || null };
        } catch (e) {
          return { frameWin: null, frameDoc: null };
        }
      }

      window.__upediaRefreshCart = function () {
        try {
          var ctx = getLiveFrameContext();
          if (ctx.frameWin && ctx.frameWin.jQuery) {
            ctx.frameWin.jQuery(ctx.frameDoc.body).trigger("wc_fragment_refresh");
            return true;
          }
        } catch (e) {}
        return false;
      };

      window.__upediaOpenCart = function () {
        if (typeof window.__upediaCloseProducts === "function") {
          window.__upediaCloseProducts();
        }
        closeCheckoutModal();
        var lang = detectLangFromPath(window.location.pathname);
        var cartUrl = lang === "ar" ? "/ar/cart/" : "/cart/";
        var ok = window.__upediaLiveNavigate(cartUrl);
        return Promise.resolve({ ok: Boolean(ok) });
      };

      window.__upediaClosePanel = function () {
        if (checkoutOverlay && checkoutOverlay.classList.contains("open")) {
          closeCheckoutModal();
          return Promise.resolve({ ok: true });
        }

        if (productsOverlay && productsOverlay.classList.contains("open")) {
          if (typeof window.__upediaCloseProducts === "function") {
            window.__upediaCloseProducts();
          } else {
            productsOverlay.classList.remove("open");
          }
          return Promise.resolve({ ok: true });
        }

        var pCtx = getLiveFrameContext();
        if (!pCtx.frameDoc || !pCtx.frameWin) {
          return Promise.resolve({ ok: false, reason: "not_open" });
        }

        var popupSelectors = [
          ".pum-overlay.pum-active",
          "#thim-popup-login.active",
          ".elementor-popup-modal",
          '[role="dialog"]',
          '[role="alertdialog"]',
          '[aria-modal="true"]',
          ".mfp-wrap",
          '[class*="cookie" i]',
        ].join(", ");

        var rawCandidates = Array.prototype.slice.call(pCtx.frameDoc.querySelectorAll(popupSelectors));
        var visiblePopups = rawCandidates.filter(function (el) {
          return isPanelElementVisible(el, pCtx.frameWin);
        });

        if (visiblePopups.length === 0) {
          return Promise.resolve({ ok: false, reason: "not_open" });
        }

        var topPopup = visiblePopups[visiblePopups.length - 1];
        var closeBtn = topPopup.querySelector(
          '.pum-close, .close-popup, .mfp-close, .dialog-close-button, button[aria-label*="close" i], button[aria-label*="إغلاق"]'
        );
        if (closeBtn && typeof closeBtn.click === "function") {
          try {
            closeBtn.click();
          } catch (e) {}
          return Promise.resolve({ ok: true });
        }

        try {
          var escEv = new pCtx.frameWin.KeyboardEvent("keydown", {
            key: "Escape",
            code: "Escape",
            keyCode: 27,
            which: 27,
            bubbles: true,
            cancelable: true,
          });
          topPopup.dispatchEvent(escEv);
          pCtx.frameDoc.dispatchEvent(escEv);
        } catch (e) {}
        return Promise.resolve({ ok: true });
      };

      window.__upediaLiveNavigate = function (rawUrl, forceReload) {
        try {
          if (typeof window.__upediaCloseProducts === "function") {
            window.__upediaCloseProducts();
          }

          var parsed = new URL(rawUrl, window.location.origin);

          var isUpediaHost =
            parsed.hostname === "upediaacademy.com" ||
            parsed.hostname === "www.upediaacademy.com" ||
            parsed.origin === window.location.origin;

          if (!isUpediaHost) {
            return false;
          }

          var targetPath = parsed.pathname || "/";
          var targetLang = detectLangFromPath(targetPath);
          var currentLang = detectLangFromPath(window.location.pathname);

          var blockedReason = getBlockedReason(targetPath + (parsed.search || ""));
          if (blockedReason) {
            window.__showEraCodaCheckoutModal(targetLang, blockedReason);
            return true;
          }

          var targetSearchParams = new URLSearchParams(parsed.search || "");
          targetSearchParams.delete("__frame");
          var targetSearch = targetSearchParams.toString()
            ? "?" + targetSearchParams.toString()
            : "";
          var targetHash = parsed.hash || "";
          var cleanUrl = targetPath + targetSearch + targetHash;

          window.history.pushState(null, "", cleanUrl);
          window.__upediaCurrentUrl = "https://upediaacademy.com" + cleanUrl;
          updateTopDisclaimerBar(targetLang);

          if (frame) {
            try {
              var currentFrameLoc = frame.contentWindow && frame.contentWindow.location;
              if (
                !forceReload &&
                currentLang === targetLang &&
                currentFrameLoc &&
                currentFrameLoc.origin === window.location.origin &&
                currentFrameLoc.pathname === targetPath &&
                currentFrameLoc.search === targetSearch &&
                targetHash
              ) {
                currentFrameLoc.hash = targetHash;
                return true;
              }
            } catch (e) {}

            frame.src = toFrameUrl(targetPath, targetSearch, targetHash);
          }
          return true;
        } catch (err) {
          console.error("[Upedia Live Proxy] Navigation error:", err);
          return false;
        }
      };

      window.__btechLiveNavigate = window.__upediaLiveNavigate;
      window.__alawalyLiveNavigate = window.__upediaLiveNavigate;

      window.addEventListener("message", function (event) {
        if (!event.data || !event.data.type) return;

        if (event.data.type === "upedia-frame-load") {
          var path = event.data.path || "/";
          var searchParams = new URLSearchParams(event.data.search || "");
          searchParams.delete("__frame");
          var search = searchParams.toString() ? "?" + searchParams.toString() : "";
          var hash = event.data.hash || "";
          var title = event.data.title;
          var cleanUrl = path + search + hash;

          if (
            window.location.pathname + window.location.search + window.location.hash !==
            cleanUrl
          ) {
            window.history.replaceState(null, "", cleanUrl);
          }
          if (title) {
            document.title = title;
          }
          window.__upediaCurrentUrl = "https://upediaacademy.com" + cleanUrl;
          updateTopDisclaimerBar(detectLangFromPath(path));
        }

        if (event.data.type === "upedia-frame-navigate" && event.data.url) {
          window.__upediaLiveNavigate(event.data.url, Boolean(event.data.forceReload));
        }

        if (event.data.type === "upedia-demo-checkout-blocked") {
          window.__showEraCodaCheckoutModal(event.data.lang, event.data.reason);
        }
      });

      window.addEventListener("popstate", function () {
        if (!frame) return;
        var nextLang = detectLangFromPath(window.location.pathname);
        var popBlocked = getBlockedReason(window.location.pathname + (window.location.search || ""));
        if (popBlocked) {
          var homePath = nextLang === "ar" ? "/ar" : "/";
          window.history.replaceState(null, "", homePath);
          window.__upediaCurrentUrl = "https://upediaacademy.com" + homePath;
          updateTopDisclaimerBar(nextLang);
          frame.src = toFrameUrl(homePath, "", "");
          window.__showEraCodaCheckoutModal(nextLang, popBlocked);
          return;
        }
        updateTopDisclaimerBar(nextLang);
        var nextUrl = toFrameUrl(
          window.location.pathname,
          window.location.search,
          window.location.hash
        );
        frame.src = nextUrl;
      });
    })();
  </script>

  <script>
    (function () {
      if (!window.__epTabAuthorized) return;
      var s = document.createElement("script");
      s.src = "/page-automation.js?v=1";
      s.setAttribute("data-lk-sandbox-id", window.location.origin);
      document.body.appendChild(s);
    })();
  </script>
</body>
</html>`;
}

function transformUpediaHtml(
  html: string,
  locale: "ar" | "en",
  requestOrigin: string,
  requestHost: string,
): string {
  let output = html;

  // 1. Neutralize Cloudflare Rocket Loader / insights / challenge scripts if present
  output = output.replace(
    /\s+type=(["'])[a-f0-9]+-text\/javascript\1/gi,
    "",
  );
  output = output.replace(
    /<script\b[^>]*rocket-loader\.min\.js[^>]*>\s*<\/script>/gi,
    "",
  );
  output = output.replace(
    /<script\b[^>]*cloudflareinsights\.com\/beacon\.min\.js[^>]*>\s*<\/script>/gi,
    "",
  );
  output = output.replace(
    /<script>\(function\(\)\{[\s\S]*?__CF\$cv\$params[\s\S]*?\}\)\(\);<\/script>/gi,
    "",
  );

  // 2. Ensure WP-Optimize header jQuery bundle runs synchronously before inline RevSlider/Owl scripts
  output = output.replace(
    /<script\b([^>]*?)\s+defer(?:\s*=\s*(?:"defer"|'defer'|""|''))?([^>]*\bid=(["'])wpo_min-header-0-js\3[^>]*)>/gi,
    "<script$1$2>",
  );

  // 2b. Neutralize live Stripe SDK & WooCommerce Stripe Express Checkout / UPE scripts & preloads in demo mode
  output = output.replace(
    /<script\b[^>]*src=(["'])[^"']*(?:js\.stripe\.com|woocommerce-gateway-stripe\/build\/(?:express-checkout|upe))[^"']*\1[^>]*>\s*<\/script>/gi,
    "",
  );
  output = output.replace(
    /<link\b[^>]*href=(["'])[^"']*(?:js\.stripe\.com|woocommerce-gateway-stripe\/build\/(?:express-checkout|upe))[^"']*\1[^>]*\/?>/gi,
    "",
  );

  // 2c. Guard against Upedia WP-Optimize duplicate `window.lodash = _.noConflict()` calls
  // (which invoke Underscore.noConflict() on the 2nd call, wiping window._ and breaking wp.template / WooCommerce variations)
  output = output.replace(
    /window\.lodash\s*=\s*_\.noConflict\(\)\s*;?/g,
    "if(!window.lodash&&window._&&typeof window._.noConflict==='function'){window.lodash=window._.noConflict();}",
  );
  // Bust browser cache for patched WP-Optimize footer JS bundles so users get the fix immediately
  output = output.replace(
    /(\/wp-content\/cache\/wpo-minify\/[^"'\s)]+\.min\.js)(?!\?_ep=)/gi,
    "$1?_ep=2",
  );

  // 3. Rewrite all upediaacademy.com URLs (plain, JSON-escaped, protocol-relative) to same-origin
  output = rewriteUpediaUrls(output, requestOrigin, requestHost, false);

  const bridgeScript = `
<style id="eracoda-upedia-adjustments">
  /* Keep bottom-right clear for the EraCoda Voice Assistant widget */
  .joinchat,
  .joinchat.joinchat--right {
    right: auto !important;
    left: var(--sep, 20px) !important;
  }
  .joinchat .joinchat__button {
    right: auto !important;
    left: 8px !important;
  }
  .joinchat .joinchat__tooltip {
    right: auto !important;
    left: calc(16px + var(--s, 60px)) !important;
  }
  /* Hide broken cross-domain CF7 reCAPTCHA v3 badge box behind the voice popup */
  .grecaptcha-badge {
    display: none !important;
    visibility: hidden !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }
  /* Hide Stripe Express Checkout (Apple Pay / Google Pay / Link) & any embedded billing/payment forms in demo mode */
  #wc-stripe-express-checkout-element,
  #wc-stripe-express-checkout-button-separator,
  .wc-stripe-express-checkout-button,
  .wcpay-express-checkout-wrapper,
  #customer_details,
  .woocommerce-billing-fields,
  .woocommerce-additional-fields,
  #payment .wc_payment_methods,
  #payment .payment_box,
  #wc-stripe-checkout-session-data,
  #wc-stripe-upe-form {
    display: none !important;
  }
  /* Hide theme built-in login/register popup modal so our EraCoda demo notice handles all auth clicks cleanly */
  #thim-popup-login {
    display: none !important;
  }
  #back-to-top {
    bottom: 92px !important;
  }
</style>
<script>
  (function () {
    // 1. Strip internal __frame=1 query param from iframe URL cleanly
    try {
      var initUrl = new URL(window.location.href);
      if (initUrl.searchParams.has("__frame")) {
        initUrl.searchParams.delete("__frame");
        var cleanInit =
          initUrl.pathname +
          (initUrl.searchParams.toString() ? "?" + initUrl.searchParams.toString() : "") +
          initUrl.hash;
        window.history.replaceState(null, "", cleanInit);
      }
    } catch (e) {}

    // 2. Helpers for language detection & demo checkout/auth guards
    function isCheckoutPath(urlStr) {
      var raw = String(urlStr || "");
      return (
        /(?:^|\\/)(?:ar\\/)?(?:checkout|lp-checkout(?:-\\d+)?|wc-api)(?:\\/|\\?|#|$)/i.test(raw) ||
        /(?:^|\\/)(?:order-pay|add-payment-method)(?:\\/|\\?|#|$)/i.test(raw) ||
        /[?&]pay_for_order(?:=|&|$)/i.test(raw)
      );
    }

    function isAuthPath(urlStr) {
      var raw = String(urlStr || "");
      return (
        /(?:^|\\/)(?:ar\\/)?(?:login|signin|sign-in|register|signup|sign-up|account|my-account|user-account|user-login|user-register|forgot-password|reset-password|lost-password|lp-profile|wp-login\\.php|wp-register\\.php)(?:\\/|\\?|#|$)/i.test(raw) ||
        /[?&](?:loginSocial|action=(?:register|lostpassword|rp|resetpass))(?:=|&|$)/i.test(raw)
      );
    }

    function getBlockedReason(urlStr) {
      if (isCheckoutPath(urlStr)) return "checkout";
      if (isAuthPath(urlStr)) return "auth";
      return null;
    }

    function isWcCheckoutAjax(urlStr) {
      var raw = String(urlStr || "");
      return (
        /[?&]wc-ajax=(?:checkout|wc_stripe_create_order|wc_stripe_create_payment_intent|wc_stripe_create_and_confirm_setup_intent|wc_stripe_express_checkout_[^&]*)(?:&|$)/i.test(raw) ||
        /\\/wp-json\\/(?:wc\\/store\\/v1|lp\\/v1)\\/checkout(?:\\/|\\?|$)/i.test(raw) ||
        /[?&]action=(?:learnpress_checkout|woocommerce_checkout|wc_stripe_create_order)(?:&|$)/i.test(raw)
      );
    }

    function detectCurrentLang() {
      if (/^\\/ar(?:\\/|$)/i.test(window.location.pathname)) return "ar";
      return ${JSON.stringify(locale)};
    }

    function detectLangFromPathname(pathname) {
      return /^\\/ar(?:\\/|$)/i.test(pathname || "") ? "ar" : "en";
    }

    function normalizeBtnText(raw) {
      return String(raw || "")
        .replace(/[\\u064B-\\u065F\\u0670\\u0640]/g, "")
        .replace(/[إأآ]/g, "ا")
        .replace(/ة/g, "ه")
        .replace(/ى/g, "ي")
        .replace(/\\s+/g, " ")
        .trim()
        .toLowerCase();
    }

    function notifyDemoBlocked(reason) {
      var lang = detectCurrentLang();
      var effectiveReason = reason === "auth" ? "auth" : "checkout";
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(
          { type: "upedia-demo-checkout-blocked", lang: lang, reason: effectiveReason },
          "*"
        );
      } else {
        window.alert(
          lang === "ar"
            ? "هذا الموقع للعرض والتجربة فقط من EraCoda. للتسجيل الفعلي يرجى زيارة الموقع الرسمي https://upediaacademy.com/ar/"
            : "Demo environment only by EraCoda. Please visit https://upediaacademy.com/ for official enrollment."
        );
      }
    }

    function notifyCheckoutBlocked() {
      notifyDemoBlocked("checkout");
    }

    // 3. Rewrite any remaining upediaacademy.com network calls to same-origin
    function rewriteNetworkUrl(rawUrl) {
      if (typeof rawUrl !== "string" || !rawUrl) return rawUrl;
      try {
        var u = new URL(rawUrl, window.location.origin);
        if (u.hostname === "upediaacademy.com" || u.hostname === "www.upediaacademy.com") {
          return u.pathname + u.search + u.hash;
        }
      } catch (e) {}
      return rawUrl;
    }

    var origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      var urlStr =
        typeof url === "string"
          ? url
          : url && typeof url.toString === "function"
            ? url.toString()
            : "";
      if (urlStr) {
        var blocked = getBlockedReason(urlStr);
        if (blocked || isWcCheckoutAjax(urlStr)) {
          notifyDemoBlocked(blocked || "checkout");
          args[1] = "/api/upedia-upstream?blocked=" + (blocked || "checkout");
        } else {
          args[1] = rewriteNetworkUrl(urlStr);
        }
      }
      return origOpen.apply(this, args);
    };

    var origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function (input, init) {
        try {
          var targetStr =
            typeof input === "string"
              ? input
              : input && typeof input === "object" && typeof input.url === "string"
                ? input.url
                : "";
          if (targetStr) {
            var parsedTarget = new URL(targetStr, window.location.origin);
            var fullTargetPath = parsedTarget.pathname + (parsedTarget.search || "");
            var fetchBlocked = getBlockedReason(fullTargetPath);
            if (
              (parsedTarget.origin === window.location.origin ||
                parsedTarget.hostname === "upediaacademy.com" ||
                parsedTarget.hostname === "www.upediaacademy.com") &&
              (fetchBlocked || isWcCheckoutAjax(fullTargetPath))
            ) {
              notifyDemoBlocked(fetchBlocked || "checkout");
              return Promise.resolve(
                new Response(JSON.stringify({ demoBlocked: true, result: "failure" }), {
                  status: 403,
                  headers: { "Content-Type": "application/json" },
                })
              );
            }
          }
          if (typeof input === "string") {
            input = rewriteNetworkUrl(input);
          } else if (input && typeof input === "object" && typeof input.url === "string") {
            var newUrl = rewriteNetworkUrl(input.url);
            if (newUrl !== input.url) {
              input = new Request(newUrl, input);
            }
          }
        } catch (e) {}
        return origFetch.call(this, input, init);
      };
    }

    // 4. Demo Checkout Guard (buttons, links & forms)
    var CHECKOUT_EXACT_TEXTS = {
      "checkout": true,
      "secure checkout": true,
      "continue to checkout": true,
      "proceed to checkout": true,
      "go to checkout": true,
      "complete order": true,
      "complete payment": true,
      "complete enrollment": true,
      "place order": true,
      "pay for order": true,
      "continue to payment": true,
      "pay now": true,
      "اتمام الطلب": true,
      "التقدم لاتمام الطلب": true,
      "متابعه الدفع": true,
      "المتابعه للدفع": true,
      "اتمام الدفع": true,
      "اكمال الدفع": true,
      "اتمام الشراء": true,
      "تاكيد الطلب": true,
      "اكمال الطلب": true,
      "انهاء الطلب": true,
      "الانتقال للدفع": true,
      "ادفع الان": true,
      "الدفع الان": true,
      "الدفع": true,
      "سداد": true,
    };

    var SAFE_BUTTON_TEXTS = {
      "add to cart": true,
      "register now": true,
      "select options": true,
      "view cart": true,
      "continue shopping": true,
      "update cart": true,
      "apply coupon": true,
      "remove": true,
      "try demo": true,
      "book free demo": true,
      "اضف الي السله": true,
      "اضف للسله": true,
      "سجل الان": true,
      "عرض السله": true,
      "تحديث السله": true,
      "تطبيق القسيمه": true,
      "حذف": true,
      "ازاله": true,
      "احجز حصه تجريبيه": true,
    };

    function isEnabledProductRegisterBtn(el) {
      if (!el || !el.classList) return false;
      if (!el.classList.contains("single_add_to_cart_button")) return false;
      if (
        el.disabled ||
        el.classList.contains("disabled") ||
        el.classList.contains("wc-variation-selection-needed") ||
        el.classList.contains("wc-variation-is-unavailable")
      ) {
        return false;
      }
      return true;
    }

    function isCheckoutTriggerElement(el) {
      if (!el) return false;
      if (el.id === "place_order") return true;
      if (el.getAttribute && el.getAttribute("name") === "woocommerce_checkout_place_order") {
        return true;
      }
      // On Upedia, clicking an enabled product "Register now" / "التسجيل" button redirects straight to checkout
      if (isEnabledProductRegisterBtn(el)) {
        return true;
      }

      var href = (el.getAttribute && el.getAttribute("href")) || "";
      if (href && isCheckoutPath(href)) return true;

      var cls = String(el.className || "").toLowerCase();
      if (
        cls.indexOf("checkout-button") !== -1 ||
        cls.indexOf("wc-forward-checkout") !== -1 ||
        cls.indexOf("lp-button-checkout") !== -1 ||
        (/\\bcheckout\\b/.test(cls) &&
          el.closest &&
          el.closest(".woocommerce-mini-cart__buttons, .wc-proceed-to-checkout, .widget_shopping_cart_content"))
      ) {
        return true;
      }

      if (
        el.closest &&
        el.closest(".wc-proceed-to-checkout, .woocommerce-checkout-payment, #payment") &&
        !/terms|privacy|refund|policy/i.test(href)
      ) {
        return true;
      }

      var txt = normalizeBtnText(el.innerText || el.textContent || el.value || "");
      if (!txt || txt.length > 100) return false;
      if (SAFE_BUTTON_TEXTS[txt]) return false;
      if (CHECKOUT_EXACT_TEXTS[txt]) return true;
      return false;
    }

    function isAuthTriggerElement(el) {
      if (!el) return false;
      if (el.classList && el.classList.contains("single_add_to_cart_button")) {
        return false;
      }
      var href = (el.getAttribute && el.getAttribute("href")) || "";
      if (href && isAuthPath(href)) return true;
      if (el.classList && el.classList.contains("js-show-popup")) return true;
      if (el.getAttribute && el.getAttribute("data-plugin") === "nsl") return true;
      if (
        el.closest &&
        el.closest(".thim-link-login, .thim-login-popup, #thim-popup-login")
      ) {
        return true;
      }
      return false;
    }

    // 5. Sync navigation state with parent Host Shell
    var notifyTimer = null;
    function notifyParent() {
      if (!window.parent || window.parent === window) return;
      if (notifyTimer) clearTimeout(notifyTimer);
      notifyTimer = setTimeout(function () {
        notifyTimer = null;
        var sp = new URLSearchParams(window.location.search || "");
        sp.delete("__frame");
        var cleanSearch = sp.toString() ? "?" + sp.toString() : "";
        window.parent.postMessage(
          {
            type: "upedia-frame-load",
            path: window.location.pathname,
            search: cleanSearch,
            hash: window.location.hash || "",
            title: document.title || "",
          },
          "*"
        );
      }, 100);
    }

    var origPushState = history.pushState;
    history.pushState = function (_state, _title, url) {
      var pushBlocked = url ? getBlockedReason(url) : null;
      if (pushBlocked) {
        notifyDemoBlocked(pushBlocked);
        return;
      }
      var ret = origPushState.apply(this, arguments);
      setTimeout(notifyParent, 60);
      return ret;
    };

    var origReplaceState = history.replaceState;
    history.replaceState = function (_state, _title, url) {
      var repBlocked = url ? getBlockedReason(url) : null;
      if (repBlocked) {
        notifyDemoBlocked(repBlocked);
        return;
      }
      var ret = origReplaceState.apply(this, arguments);
      setTimeout(notifyParent, 60);
      return ret;
    };

    document.addEventListener("DOMContentLoaded", function () {
      notifyParent();
      // Defense-in-depth: if an embedded WooCommerce/LearnPress checkout form ever renders inline, show demo modal
      try {
        if (document.querySelector("form.woocommerce-checkout, form.lp-checkout-form, #place_order")) {
          notifyCheckoutBlocked();
        }
      } catch (e) {}
      try {
        var titleEl = document.querySelector("title");
        if (titleEl && typeof MutationObserver !== "undefined") {
          new MutationObserver(notifyParent).observe(titleEl, {
            childList: true,
            characterData: true,
            subtree: true,
          });
        }
      } catch (e) {}
    });
    window.addEventListener("load", notifyParent);
    window.addEventListener("hashchange", notifyParent);
    window.addEventListener("popstate", notifyParent);

    // Fallback: if this page is ever opened outside the Host Shell, mount the voice agent directly
    if (window.self === window.top) {
      window.addEventListener("DOMContentLoaded", function () {
        if (!document.querySelector('script[src^="/page-automation.js"]')) {
          var s = document.createElement("script");
          s.src = "/page-automation.js?v=1";
          s.setAttribute("data-lk-sandbox-id", window.location.origin);
          document.body.appendChild(s);
        }
      });
    }

    // 6. Intercept form submissions to checkout, direct-checkout registration, or login/register
    document.addEventListener(
      "submit",
      function (e) {
        var form = e.target;
        if (!form || !form.getAttribute) return;
        var action = form.getAttribute("action") || "";
        var formName = String(form.getAttribute("name") || "").toLowerCase();
        var isCheckoutForm =
          isCheckoutPath(action) ||
          formName === "checkout" ||
          form.id === "order_review" ||
          (form.classList &&
            (form.classList.contains("woocommerce-checkout") ||
              form.classList.contains("lp-checkout-form")));
        var isProductRegisterForm =
          form.classList &&
          form.classList.contains("cart") &&
          Boolean(
            form.querySelector(
              "button.single_add_to_cart_button:not(.disabled):not([disabled]):not(.wc-variation-selection-needed)"
            )
          );
        if (isCheckoutForm || isProductRegisterForm) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === "function") {
            e.stopImmediatePropagation();
          }
          notifyDemoBlocked("checkout");
          return;
        }
        var isAuthForm =
          isAuthPath(action) ||
          formName === "loginpopopform" ||
          formName === "registerformpopup" ||
          (form.classList &&
            (form.classList.contains("woocommerce-form-login") ||
              form.classList.contains("woocommerce-form-register") ||
              form.classList.contains("lost_reset_password")));
        if (isAuthForm) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === "function") {
            e.stopImmediatePropagation();
          }
          notifyDemoBlocked("auth");
        }
      },
      true
    );

    // 7. Capture-phase click interceptor for Checkout/Auth Guard + AR/EN Switcher + Internal Links
    document.addEventListener(
      "click",
      function (e) {
        var target = e.target;
        if (!target || typeof target.closest !== "function") return;

        var clickable = target.closest("button, a, input[type='submit'], [role='button']");
        if (clickable && isCheckoutTriggerElement(clickable)) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === "function") {
            e.stopImmediatePropagation();
          }
          notifyDemoBlocked("checkout");
          return;
        }
        if (clickable && isAuthTriggerElement(clickable)) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === "function") {
            e.stopImmediatePropagation();
          }
          notifyDemoBlocked("auth");
          return;
        }

        var link = target.closest("a[href]");
        if (!link) return;
        var rawHref = link.getAttribute("href") || "";
        if (
          !rawHref ||
          rawHref.startsWith("#") ||
          rawHref.startsWith("mailto:") ||
          rawHref.startsWith("tel:") ||
          rawHref.startsWith("javascript:")
        ) {
          return;
        }

        try {
          var parsed = new URL(rawHref, window.location.origin);

          var linkBlocked = getBlockedReason(parsed.pathname + (parsed.search || ""));
          if (linkBlocked) {
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === "function") {
              e.stopImmediatePropagation();
            }
            notifyDemoBlocked(linkBlocked);
            return;
          }

          var isSameOrUpedia =
            parsed.origin === window.location.origin ||
            parsed.hostname === "upediaacademy.com" ||
            parsed.hostname === "www.upediaacademy.com";

          if (!isSameOrUpedia) return;

          // Keep internal media/download links or target=_blank links inside iframe if they are site pages
          var isAssetFile = /\\.(?:mp4|pdf|zip|png|jpe?g|webp|gif|svg)$/i.test(parsed.pathname);
          if (isAssetFile) return;

          var sp = new URLSearchParams(parsed.search || "");
          sp.delete("__frame");
          var qs = sp.toString() ? "?" + sp.toString() : "";
          var localTarget = (parsed.pathname || "/") + qs + (parsed.hash || "");

          var curLang = detectCurrentLang();
          var targetLang = detectLangFromPathname(parsed.pathname);

          // Cross-locale AR <-> EN language switcher: sync Host Shell cleanly
          if (targetLang !== curLang || parsed.hostname === "upediaacademy.com" || parsed.hostname === "www.upediaacademy.com") {
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === "function") {
              e.stopImmediatePropagation();
            }
            if (window.parent && window.parent !== window) {
              window.parent.postMessage(
                {
                  type: "upedia-frame-navigate",
                  url: localTarget,
                  forceReload: targetLang !== curLang,
                },
                "*"
              );
            } else {
              window.location.href = localTarget;
            }
          }
        } catch (err) {}
      },
      true
    );
  })();
</script>`;

  if (/<head[^>]*>/i.test(output)) {
    output = output.replace(/<head[^>]*>/i, (match) => `${match}${bridgeScript}`);
  } else {
    output = bridgeScript + output;
  }

  return output;
}

const SKIP_FORWARD_HEADERS = new Set([
  "host",
  "origin",
  "referer",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "accept-encoding",
  "upgrade-insecure-requests",
]);

/**
 * Proxy static WordPress assets (/wp-content/*, /wp-includes/*, etc.).
 * Rewrites hardcoded upediaacademy.com URLs inside CSS & JS so fonts & AJAX work 100% same-origin.
 * Supports HTTP Range streaming for MP4 videos and audio.
 */
export async function handleUpediaAssetProxy(
  request: Request,
  upstreamPathname: string,
): Promise<Response> {
  const reqUrl = new URL(request.url);
  const upstreamParams = new URLSearchParams(reqUrl.searchParams);
  upstreamParams.delete("_ep");
  const upstreamSearch = upstreamParams.toString()
    ? `?${upstreamParams.toString()}`
    : "";
  const { origin: requestOrigin, host: requestHost } = getRequestOrigin(request);
  const upstreamUrl = `${UPEDIA_UPSTREAM}${upstreamPathname}${upstreamSearch}`;

  const forwardHeaders = new Headers({
    "User-Agent": request.headers.get("user-agent") || DEFAULT_UA,
    Accept: request.headers.get("accept") || "*/*",
    Referer: `${UPEDIA_UPSTREAM}/`,
  });

  for (const h of ["range", "if-none-match", "if-modified-since"]) {
    const val = request.headers.get(h);
    if (val) forwardHeaders.set(h, val);
  }

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers: forwardHeaders,
      redirect: "follow",
      cache: "no-store",
    });

    if (upstreamRes.status === 304) {
      return new NextResponse(null, { status: 304 });
    }

    const contentType =
      upstreamRes.headers.get("content-type") || "application/octet-stream";
    const resHeaders = new Headers({
      "Content-Type": contentType,
      "Access-Control-Allow-Origin": "*",
    });

    for (const h of [
      "cache-control",
      "etag",
      "last-modified",
      "accept-ranges",
      "content-range",
      "content-disposition",
    ]) {
      const val = upstreamRes.headers.get(h);
      if (val) resHeaders.set(h, val);
    }

    if (request.method === "HEAD") {
      const cl = upstreamRes.headers.get("content-length");
      if (cl) resHeaders.set("Content-Length", cl);
      return new NextResponse(null, {
        status: upstreamRes.status,
        headers: resHeaders,
      });
    }

    // Rewrite absolute domain references in CSS so all @font-face and background url() are same-origin
    if (contentType.includes("text/css") || upstreamPathname.endsWith(".css")) {
      const cssText = await upstreamRes.text();
      const rewritten = rewriteUpediaUrls(
        cssText,
        requestOrigin,
        requestHost,
        true,
      );
      resHeaders.set("Cache-Control", "public, max-age=3600");
      return new NextResponse(rewritten, {
        status: upstreamRes.status,
        headers: resHeaders,
      });
    }

    // Rewrite absolute domain references in JS so REST/AJAX roots point to our proxy origin
    if (
      contentType.includes("javascript") ||
      upstreamPathname.endsWith(".js")
    ) {
      const jsText = await upstreamRes.text();
      let rewritten = rewriteUpediaUrls(
        jsText,
        requestOrigin,
        requestHost,
        false,
      );
      // Fix Upedia WP-Optimize bug: duplicate `window.lodash = _.noConflict()` calls (8x in footer bundle)
      // invoke Underscore.noConflict() on the 2nd call, setting window._ = undefined and crashing
      // wp.template() during WooCommerce variation selection (leaving "Register now" permanently disabled).
      if (rewritten.includes("_.noConflict")) {
        rewritten = rewritten.replace(
          /window\.lodash\s*=\s*_\.noConflict\(\)\s*;?/g,
          "if(!window.lodash&&window._&&typeof window._.noConflict==='function'){window.lodash=window._.noConflict();}",
        );
      }
      resHeaders.set("Cache-Control", "public, max-age=600");
      resHeaders.set("Vary", "Host, X-Forwarded-Proto");
      return new NextResponse(rewritten, {
        status: upstreamRes.status,
        headers: resHeaders,
      });
    }

    // Stream binary assets (fonts, images, MP4 videos) directly.
    // Do NOT forward upstream Content-Length on compressed streams: Node fetch decompresses
    // gzip/br transparently, so forwarding the compressed length triggers ERR_CONTENT_LENGTH_MISMATCH.
    if (
      upstreamRes.status === 206 &&
      !upstreamRes.headers.get("content-encoding")
    ) {
      const cl = upstreamRes.headers.get("content-length");
      if (cl) resHeaders.set("Content-Length", cl);
    }
    return new NextResponse(upstreamRes.body, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch (error) {
    console.error("[Upedia Asset Proxy] Error:", upstreamUrl, error);
    return new NextResponse("Upstream asset unavailable", { status: 502 });
  }
}

/**
 * Proxy dynamic WordPress/WooCommerce AJAX & REST API endpoints (/wp-json/*, /ar/wp-json/*, /wp-admin/admin-ajax.php, ?wc-ajax=*).
 */
export async function handleUpediaApiProxy(
  request: Request,
  upstreamPathname: string,
): Promise<Response> {
  const reqUrl = new URL(request.url);
  const { origin: requestOrigin, host: requestHost } = getRequestOrigin(request);

  const wcAjaxAction = (reqUrl.searchParams.get("wc-ajax") || "").toLowerCase();
  const queryAdminAction = (reqUrl.searchParams.get("action") || "").toLowerCase();
  const isBlockedCheckoutApi =
    getDemoBlockedReasonServer(`${upstreamPathname}${reqUrl.search}`) !== null ||
    wcAjaxAction === "checkout" ||
    /^wc_stripe_(?:create_order|create_payment_intent|create_and_confirm_setup_intent|express_checkout_)/.test(
      wcAjaxAction,
    ) ||
    /\/(?:wc\/store\/v1|lp\/v1)\/checkout(?:\/|$)/i.test(upstreamPathname) ||
    /\/(?:ar\/)?wc-api(?:\/|$)/i.test(upstreamPathname) ||
    queryAdminAction === "learnpress_checkout" ||
    queryAdminAction === "woocommerce_checkout" ||
    queryAdminAction === "thim_login_ajax" ||
    queryAdminAction === "thim_register_ajax";

  if (isBlockedCheckoutApi) {
    return NextResponse.json(
      { demoBlocked: true, result: "failure", messages: "This action is disabled in demo mode." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const upstreamUrl = `${UPEDIA_UPSTREAM}${upstreamPathname}${reqUrl.search}`;
  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const bodyBuffer = hasBody ? await request.arrayBuffer() : undefined;

  // Block checkout & auth actions submitted inside admin-ajax.php POST bodies
  if (
    bodyBuffer &&
    bodyBuffer.byteLength > 0 &&
    /\/admin-ajax\.php$/i.test(upstreamPathname)
  ) {
    const ct = (request.headers.get("content-type") || "").toLowerCase();
    if (
      ct.includes("application/x-www-form-urlencoded") ||
      ct.includes("multipart/form-data") ||
      ct.includes("text/plain")
    ) {
      const bodyText = new TextDecoder().decode(bodyBuffer);
      if (
        /(?:^|[&;\s"'])action=(?:learnpress_checkout|woocommerce_checkout|wc_stripe_create_order|thim_login_ajax|thim_register_ajax)(?:&|$)/i.test(
          bodyText,
        ) ||
        /name="action"[\r\n\s]+(?:learnpress_checkout|woocommerce_checkout|wc_stripe_create_order|thim_login_ajax|thim_register_ajax)/i.test(
          bodyText,
        )
      ) {
        return NextResponse.json(
          { demoBlocked: true, result: "failure", messages: "This action is disabled in demo mode." },
          { status: 403, headers: { "Cache-Control": "no-store" } },
        );
      }
    }
  }

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      SKIP_FORWARD_HEADERS.has(lower) ||
      lower.startsWith("sec-") ||
      lower.startsWith("x-forwarded-") ||
      lower.startsWith("x-vercel-")
    ) {
      return;
    }
    if (lower === "cookie") {
      const cleaned = filterUpstreamCookies(value);
      if (cleaned) forwardHeaders.set("cookie", cleaned);
      return;
    }
    forwardHeaders.set(key, value);
  });

  forwardHeaders.set("Origin", UPEDIA_UPSTREAM);
  forwardHeaders.set("Referer", `${UPEDIA_UPSTREAM}/`);
  if (!forwardHeaders.has("user-agent")) {
    forwardHeaders.set("User-Agent", DEFAULT_UA);
  }

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: forwardHeaders,
      body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined,
      redirect: "manual",
      cache: "no-store",
    });

    const resHeaders = new Headers({
      "Cache-Control": "no-store, no-cache, must-revalidate",
    });
    appendUpstreamCookies(resHeaders, upstreamRes);

    for (const h of [
      "content-type",
      "nonce",
      "cart-token",
      "x-wp-total",
      "x-wp-totalpages",
      "x-wc-store-api-nonce",
    ]) {
      const val = upstreamRes.headers.get(h);
      if (val) resHeaders.set(h, val);
    }

    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      const rawLoc = upstreamRes.headers.get("location");
      if (rawLoc) {
        resHeaders.set("Location", rewriteUpstreamLocation(rawLoc, false));
      }
      return new NextResponse(null, {
        status: upstreamRes.status,
        headers: resHeaders,
      });
    }

    const contentType = upstreamRes.headers.get("content-type") || "";
    if (
      contentType.includes("application/json") ||
      contentType.includes("text/")
    ) {
      const text = await upstreamRes.text();
      const rewritten = rewriteUpediaUrls(text, requestOrigin, requestHost, false);
      return new NextResponse(rewritten, {
        status: upstreamRes.status,
        headers: resHeaders,
      });
    }

    const buf = await upstreamRes.arrayBuffer();
    return new NextResponse(buf, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch (error) {
    console.error("[Upedia API Proxy] Error:", upstreamUrl, error);
    return NextResponse.json(
      { error: "Upstream API request failed" },
      { status: 502 },
    );
  }
}

/**
 * Main page proxy handler for all Upedia Academy routes (/, /ar/, /courses/, /product/*, etc.).
 */
export async function handleUpediaPageRequest(
  request: Request,
  slug?: string[],
): Promise<Response> {
  const requestUrl = new URL(request.url);
  const { origin: requestOrigin, host: requestHost } = getRequestOrigin(request);

  const rawPathname = requestUrl.pathname || "/";
  const localPath =
    rawPathname === "/"
      ? "/"
      : slug && slug.length > 0
        ? `/${slug.join("/")}${rawPathname.endsWith("/") ? "/" : ""}`
        : rawPathname;

  const locale = detectLocaleFromPath(localPath);

  // 1. Direct WooCommerce AJAX (?wc-ajax=...) or WP system endpoints -> proxy raw without Host Shell
  if (
    requestUrl.searchParams.has("wc-ajax") ||
    localPath === "/wp-comments-post.php" ||
    localPath === "/xmlrpc.php" ||
    localPath.startsWith("/cdn-cgi/") ||
    localPath.endsWith("/feed/") ||
    localPath === "/feed"
  ) {
    return handleUpediaApiProxy(request, localPath);
  }

  // 2. Direct static files (e.g. sitemap.xml, images, fonts) -> proxy as asset
  if (STATIC_EXT_RE.test(localPath)) {
    return handleUpediaAssetProxy(request, localPath);
  }

  // 3. XHR / JSON POSTs on regular pages -> proxy raw
  const isAjaxRequest =
    request.headers.get("x-requested-with")?.toLowerCase() === "xmlhttprequest" ||
    (request.headers.get("accept") || "").includes("application/json");
  if (isAjaxRequest && request.method.toUpperCase() !== "GET") {
    return handleUpediaApiProxy(request, localPath);
  }

  const upstreamSearchParams = new URLSearchParams(requestUrl.searchParams);
  upstreamSearchParams.delete("__frame");
  const cleanSearch = upstreamSearchParams.toString()
    ? `?${upstreamSearchParams.toString()}`
    : "";

  const method = request.method.toUpperCase();
  const secFetchDest = request.headers.get("sec-fetch-dest");
  const isFrameRequest =
    secFetchDest === "iframe" ||
    method !== "GET" ||
    (secFetchDest !== "document" && requestUrl.searchParams.get("__frame") === "1");

  const blockedReason = getDemoBlockedReasonServer(`${localPath}${cleanSearch}`);

  // 4. Top-level browser GET -> Serve persistent Host Shell (EraCoda top bar + live iframe + Voice Agent)
  // If user navigated directly to a checkout/login/register/account URL, redirect back to Home & open demo modal.
  if (!isFrameRequest && method === "GET") {
    const effectivePath = blockedReason
      ? locale === "ar"
        ? "/ar"
        : "/"
      : stripTrailingSlash(localPath);
    const effectiveSearch = blockedReason ? "" : cleanSearch;
    const shellHtml = buildHostShellHtml(
      locale,
      effectivePath,
      effectiveSearch,
      blockedReason,
    );
    return new NextResponse(shellHtml, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate",
        Vary: "Sec-Fetch-Dest",
      },
    });
  }

  // 5. Never proxy checkout or login/register/account pages inside the iframe either
  if (blockedReason) {
    if (method !== "GET") {
      return NextResponse.json(
        { demoBlocked: true, reason: blockedReason, error: "This action is disabled in demo mode" },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
    const returnUrl = resolveSafeReturnFrameUrl(request, requestOrigin, locale);
    return new NextResponse(
      `<!DOCTYPE html><html><body><script>try{window.parent.postMessage({type:"upedia-demo-checkout-blocked",lang:${JSON.stringify(locale)},reason:${JSON.stringify(blockedReason)}},"*");}catch(e){}window.location.replace(${JSON.stringify(returnUrl)});</script></body></html>`,
      {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      },
    );
  }

  // 6. Inside iframe (GET or form POST like WooCommerce Add to Cart): fetch live page from upediaacademy.com
  // WordPress canonical URLs use trailing slashes; always request with trailing slash to avoid 301 <-> 308 loops.
  const upstreamPath = ensureWpTrailingSlash(localPath);
  const upstreamUrl = `${UPEDIA_UPSTREAM}${upstreamPath}${cleanSearch}`;
  const cleanedCookie = filterUpstreamCookies(request.headers.get("cookie"));
  const hasBody = method !== "GET" && method !== "HEAD";
  const bodyBuffer = hasBody ? await request.arrayBuffer() : undefined;

  const forwardHeaders: Record<string, string> = {
    "User-Agent": request.headers.get("user-agent") || DEFAULT_UA,
    Accept:
      request.headers.get("accept") ||
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language":
      locale === "ar"
        ? "ar,en-US;q=0.9,en;q=0.8"
        : "en-US,en;q=0.9,ar;q=0.8",
    Origin: UPEDIA_UPSTREAM,
    Referer: `${UPEDIA_UPSTREAM}${upstreamPath}`,
  };
  if (cleanedCookie) {
    forwardHeaders.Cookie = cleanedCookie;
  }
  const reqContentType = request.headers.get("content-type");
  if (reqContentType && hasBody) {
    forwardHeaders["Content-Type"] = reqContentType;
  }

  try {
    let upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: forwardHeaders,
      body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined,
      redirect: "manual",
      cache: "no-store",
    });

    const responseHeaders = new Headers({
      "Cache-Control": "no-store, no-cache, must-revalidate",
      Vary: "Sec-Fetch-Dest",
    });
    appendUpstreamCookies(responseHeaders, upstreamRes);

    // Guard against canonical same-path trailing-slash redirects from WordPress
    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      const firstLoc = upstreamRes.headers.get("location");
      if (firstLoc) {
        try {
          const parsedLoc = new URL(firstLoc, UPEDIA_UPSTREAM);
          if (
            (parsedLoc.hostname === "upediaacademy.com" ||
              parsedLoc.hostname === "www.upediaacademy.com") &&
            stripTrailingSlash(parsedLoc.pathname) === stripTrailingSlash(localPath) &&
            parsedLoc.search === cleanSearch
          ) {
            upstreamRes = await fetch(parsedLoc.toString(), {
              method: "GET",
              headers: forwardHeaders,
              redirect: "manual",
              cache: "no-store",
            });
            appendUpstreamCookies(responseHeaders, upstreamRes);
          }
        } catch {
          // ignore
        }
      }
    }

    // Handle 3xx redirects (e.g. /cart/ -> /courses/ or /cart/ -> /checkout/ or auth redirects)
    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      const rawLoc = upstreamRes.headers.get("location");
      if (rawLoc) {
        const redirectBlockedReason = getDemoBlockedReasonServer(rawLoc);
        if (redirectBlockedReason) {
          const blockedLang: "ar" | "en" =
            /^https?:\/\/[^/]+\/ar(?:\/|$)|^\/ar(?:\/|$)/i.test(rawLoc)
              ? "ar"
              : locale;
          const returnUrl = resolveSafeReturnFrameUrl(
            request,
            requestOrigin,
            blockedLang,
          );
          responseHeaders.set("Content-Type", "text/html; charset=utf-8");
          return new NextResponse(
            `<!DOCTYPE html><html><body><script>try{window.parent.postMessage({type:"upedia-demo-checkout-blocked",lang:${JSON.stringify(blockedLang)},reason:${JSON.stringify(redirectBlockedReason)}},"*");}catch(e){}window.location.replace(${JSON.stringify(returnUrl)});</script></body></html>`,
            {
              status: 200,
              headers: responseHeaders,
            },
          );
        }
        responseHeaders.set("Location", rewriteUpstreamLocation(rawLoc, true));
      }
      return new NextResponse(null, {
        status: upstreamRes.status,
        headers: responseHeaders,
      });
    }

    const contentType =
      upstreamRes.headers.get("content-type") || "text/html; charset=utf-8";

    if (!contentType.includes("text/html")) {
      const buf = await upstreamRes.arrayBuffer();
      responseHeaders.set("Content-Type", contentType);
      return new NextResponse(buf, {
        status: upstreamRes.status,
        headers: responseHeaders,
      });
    }

    const rawHtml = await upstreamRes.text();
    const transformedHtml = transformUpediaHtml(
      rawHtml,
      locale,
      requestOrigin,
      requestHost,
    );
    responseHeaders.set("Content-Type", "text/html; charset=utf-8");

    return new NextResponse(transformedHtml, {
      status: upstreamRes.status,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error("[Upedia Proxy] Page fetch error:", upstreamUrl, error);
    return new NextResponse(
      `<!DOCTYPE html><html lang="${locale}" dir="${locale === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8" /><title>Upedia Academy</title></head><body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0b1424;color:#e2e8f0;text-align:center;padding:24px;"><div><h2 style="margin:0 0 12px;">${locale === "ar" ? "تعذر تحميل الصفحة مؤقتاً" : "Unable to load page right now"}</h2><p style="color:#94a3b8;margin:0 0 20px;">${locale === "ar" ? "يرجى المحاولة مرة أخرى بعد لحظات." : "Please try refreshing in a moment."}</p><button onclick="window.location.reload()" style="padding:10px 20px;border-radius:8px;border:0;background:#f0a528;color:#0b1424;font-weight:700;cursor:pointer;">${locale === "ar" ? "إعادة المحاولة" : "Retry"}</button></div></body></html>`,
      {
        status: 502,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      },
    );
  }
}
