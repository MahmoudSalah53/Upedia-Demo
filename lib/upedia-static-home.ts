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
  <style id="ep-upedia-widget-adjustments">
    /* Keep WhatsApp FAB clear of the bottom-right Khalid voice assistant widget */
    .wa {
      bottom: 92px !important;
      right: 22px !important;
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

const BODY_INJECTION = `
  <script>
    (function () {
      if (!window.__epTabAuthorized) return;

      window.__upediaLiveNavigate = function (rawUrl) {
        try {
          var str = String(rawUrl || "").trim();
          if (!str) return false;
          var hashIdx = str.indexOf("#");
          if (hashIdx !== -1) {
            var hash = str.slice(hashIdx);
            var target = document.querySelector(hash);
            if (target) {
              target.scrollIntoView({ behavior: "smooth", block: "start" });
              try {
                window.history.replaceState(null, "", hash);
              } catch (e) {}
              return true;
            }
          }
          if (str === "/" || str === "/ar" || str === "/ar/") {
            window.scrollTo({ top: 0, behavior: "smooth" });
            return true;
          }
          return false;
        } catch (e) {
          return false;
        }
      };

      var s = document.createElement("script");
      s.src = "/page-automation.js?v=3";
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
