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

const BODY_INJECTION = `
  <script>
    (function () {
      if (!window.__epTabAuthorized) return;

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
