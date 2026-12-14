import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

let cachedRawHtml: string | null = null;

function getRawHomeHtml(): string {
  if (!cachedRawHtml) {
    const filePath = path.join(process.cwd(), "lib", "upedia-home.html");
    cachedRawHtml = fs.readFileSync(filePath, "utf8");
  }
  return cachedRawHtml;
}

const HEAD_INJECTION = `
  <meta name="robots" content="noindex, nofollow, noarchive" />
  <style id="ep-tab-guard-style">html { visibility: hidden; }</style>
  <style id="eracoda-top-disclaimer-style">
    :root {
      --ep-bar-h: 38px;
    }
    body {
      padding-top: var(--ep-bar-h, 38px) !important;
    }
    header {
      top: var(--ep-bar-h, 38px) !important;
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
  </style>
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
      if (gs && gs.parentNode) gs.parentNode.removeChild(gs);
    })();
  </script>
`;

const TOP_DISCLAIMER_HTML = `
  <div id="eracoda-top-disclaimer" dir="ltr">
    <img class="ep-top-logo" src="/eracoda-logo-dark.png" alt="EraCoda" />
    <span class="ep-top-sep" aria-hidden="true"></span>
    <span id="eracoda-top-disclaimer-text"><strong>Technical Demo</strong> by EraCoda for AI voice assistant preview — Not the official Upedia Academy website. For official enrollment visit <a href="https://upediaacademy.com/" target="_blank" rel="noopener noreferrer">upediaacademy.com</a></span>
  </div>
`;

const BODY_INJECTION = `
  <script>
    (function () {
      if (!window.__epTabAuthorized) return;

      function syncTopBarHeight() {
        var topBar = document.getElementById("eracoda-top-disclaimer");
        if (!topBar) return;
        var h = Math.max(38, Math.ceil(topBar.getBoundingClientRect().height));
        document.documentElement.style.setProperty("--ep-bar-h", h + "px");
      }
      syncTopBarHeight();
      window.addEventListener("resize", syncTopBarHeight);

      window.__upediaLiveNavigate = function (rawUrl) {
        try {
          var str = String(rawUrl || "").trim();
          if (!str) return true;

          // Parse URL (relative or absolute) without ever reloading the page
          var parsed = new URL(str, window.location.origin);
          var host = parsed.hostname.toLowerCase();
          var isInternal =
            parsed.origin === window.location.origin ||
            host === "upediaacademy.com" ||
            host === "www.upediaacademy.com" ||
            host === "upedia-demo.vercel.app";

          // Keep external links (e.g. wa.me, tel:) out of top-level reload
          if (!isInternal) {
            return true;
          }

          var pathname = (parsed.pathname || "/").toLowerCase();
          var hash = parsed.hash || "";

          // 1. Explicit #hash anchor
          if (hash) {
            var hashTarget = document.querySelector(hash);
            if (hashTarget) {
              hashTarget.scrollIntoView({ behavior: "smooth", block: "start" });
              try {
                window.history.replaceState(null, "", hash);
              } catch (e) {}
              return true;
            }
          }

          // 2. Product page -> use SPA openProduct helper if available
          if (pathname.indexOf("/product/") !== -1) {
            if (typeof window.openProduct === "function") {
              window.openProduct({ path: parsed.pathname });
              return true;
            }
            var progEl = document.getElementById("programmes");
            if (progEl) progEl.scrollIntoView({ behavior: "smooth", block: "start" });
            try {
              window.history.replaceState(null, "", "#programmes");
            } catch (e) {}
            return true;
          }

          // 3. Map common Upedia routes to homepage sections (SPA scroll, zero reload)
          var sectionId = null;
          if (/program|course|product-category|shop|package/.test(pathname)) {
            sectionId = "programmes";
          } else if (/tutor|teacher/.test(pathname)) {
            sectionId = "tutors";
          } else if (/faq|question/.test(pathname)) {
            sectionId = "faq";
          } else if (/review|stor|testimonial/.test(pathname)) {
            sectionId = "reviews";
          } else if (/ambassador/.test(pathname)) {
            sectionId = "ambassadors";
          } else if (/method|teach|how/.test(pathname)) {
            sectionId = "method";
          } else if (/start|placement|demo|register|book|checkout|login|cart/.test(pathname)) {
            sectionId = "start";
          }

          if (sectionId) {
            var secEl = document.getElementById(sectionId);
            if (secEl) {
              secEl.scrollIntoView({ behavior: "smooth", block: "start" });
              try {
                window.history.replaceState(null, "", "#" + sectionId);
              } catch (e) {}
              return true;
            }
          }

          // 4. Home or any other internal path -> smooth scroll to top (never reload)
          window.scrollTo({ top: 0, behavior: "smooth" });
          try {
            window.history.replaceState(null, "", "/");
          } catch (e) {}
          return true;
        } catch (e) {
          return true;
        }
      };

      var s = document.createElement("script");
      s.src = "/page-automation.js?v=4";
      s.setAttribute("data-lk-sandbox-id", window.location.origin);
      document.body.appendChild(s);
    })();
  </script>
`;

export function buildStaticUpediaHomeHtml(): string {
  let html = getRawHomeHtml();

  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `${HEAD_INJECTION}</head>`);
  } else {
    html = HEAD_INJECTION + html;
  }

  if (/<body[^>]*>/i.test(html)) {
    html = html.replace(/<body[^>]*>/i, (match) => `${match}${TOP_DISCLAIMER_HTML}`);
  } else {
    html = TOP_DISCLAIMER_HTML + html;
  }

  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${BODY_INJECTION}</body>`);
  } else {
    html = html + BODY_INJECTION;
  }

  return html;
}

export function handleStaticUpediaHomeRequest(): Response {
  const html = buildStaticUpediaHomeHtml();
  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}
