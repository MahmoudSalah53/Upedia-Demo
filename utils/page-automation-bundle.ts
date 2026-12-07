/**
 * Page Automation Bundle — Upedia Academy
 * Unified DOM collection and action execution for iframe mode.
 */

import serializerInstance, {
  DOMElementsJSON,
  InteractiveElementNode,
} from "./interactiveDomSerializer";
import SiteAutomation from "./siteAutomation";
import {
  selectStations,
  setTripTypeAndDateISO,
  setPassengers,
} from "./custom";
import {
  setChangeDetectionCallback,
  initializeChangeDetection,
} from "./changeDetection";
import {
  setAddedOrRemovedCallback,
  setUrlChangeCallback,
  collectDOMSnapshot,
} from "./regenAndDiff";
import {
  openProduct,
  selectOptions,
  startRegistration,
  getPageState,
  exposeKhalidConsoleHelpers,
} from "./khalidRpc";

void serializerInstance;

// ===== Check if running as script tag (has data-lk-sandbox-id) =====
const scriptTag = document.querySelector<HTMLScriptElement>(
  "script[data-lk-sandbox-id]",
);
const sandboxIdAttribute = scriptTag?.dataset.lkSandboxId;
const isScriptTagMode = !!sandboxIdAttribute;

// ===== State Management =====
let lastDOMSnapshot: DOMElementsJSON | null = null;
let iframeWindow: Window | null = null;

// ===== Live Upedia Iframe DOM Collection =====
function normalizeUpediaHref(rawHref: string, baseOrigin: string): string | null {
  const trimmed = String(rawHref || "").trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("javascript:") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:")
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed, baseOrigin);
    const host = parsed.hostname.toLowerCase();
    const isInternal =
      parsed.origin === baseOrigin ||
      host === "upediaacademy.com" ||
      host === "www.upediaacademy.com";
    if (!isInternal) return null;

    const pathname = parsed.pathname || "/";
    if (
      pathname.startsWith("/_next/") ||
      pathname.startsWith("/api/") ||
      pathname.startsWith("/wp-content/") ||
      pathname.startsWith("/wp-includes/") ||
      pathname.startsWith("/wp-json/") ||
      pathname.startsWith("/wp-admin/") ||
      pathname.startsWith("/cdn-cgi/")
    ) {
      return null;
    }

    const sp = new URLSearchParams(parsed.search || "");
    sp.delete("__frame");
    const qs = sp.toString() ? `?${sp.toString()}` : "";
    return pathname + qs;
  } catch {
    return null;
  }
}

function getElementLabel(el: HTMLElement): string {
  const direct = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
  if (direct) return direct.slice(0, 100);
  const aria = (el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
  if (aria) return aria.slice(0, 100);
  const title = (el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
  if (title) return title.slice(0, 100);
  const imgAlt = (el.querySelector("img[alt]")?.getAttribute("alt") || "")
    .replace(/\s+/g, " ")
    .trim();
  if (imgAlt) return imgAlt.slice(0, 100);
  const placeholder = ((el as HTMLInputElement).placeholder || "").replace(/\s+/g, " ").trim();
  if (placeholder) return placeholder.slice(0, 100);
  return "";
}

function isRenderedVisible(el: HTMLElement, view: Window): boolean {
  if (!el.isConnected) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;
  try {
    const style = view.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
  } catch {
    // ignore
  }
  return el.getClientRects().length > 0;
}

function classifyLinkPriority(href: string): number {
  if (
    /^\/(?:ar\/)?$/i.test(href) ||
    /^\/(?:ar\/)?(?:courses|try-demo|subscribe|contact|about-us|stories|cart|account|my-account)(?:\/|\?|$)/i.test(
      href,
    )
  ) {
    return 0;
  }
  if (/^\/(?:ar\/)?product-category\//i.test(href)) return 1;
  if (/^\/(?:ar\/)?product\//i.test(href)) return 2;
  return 4;
}

function collectLiveUpediaDOM(): DOMElementsJSON | null {
  try {
    const liveFrame = document.getElementById("upedia-live-frame") as HTMLIFrameElement | null;
    if (!liveFrame) return null;
    const frameDoc = liveFrame.contentDocument;
    const frameWin = liveFrame.contentWindow;
    if (!frameDoc || !frameDoc.body || !frameWin) return null;

    const framePath = frameWin.location?.pathname || "";
    const useFrameLoc =
      framePath && framePath !== "blank" && !frameWin.location.href.startsWith("about:");
    const rawPath = useFrameLoc ? framePath : window.location.pathname || "/";
    const rawSearch = useFrameLoc ? frameWin.location.search || "" : window.location.search || "";
    const sp = new URLSearchParams(rawSearch);
    sp.delete("__frame");
    const cleanUrl = rawPath + (sp.toString() ? `?${sp.toString()}` : "");
    const title = (frameDoc.title || document.title || "").trim();
    const baseOrigin = frameWin.location.origin || window.location.origin;

    const linkByHref = new Map<
      string,
      { priority: number; node: InteractiveElementNode; visible: boolean }
    >();
    const controls: InteractiveElementNode[] = [];
    let counter = 0;

    const ensureJsId = (el: HTMLElement, prefix: string): string => {
      const existing = el.getAttribute("data-js-id");
      if (existing) return existing;
      counter++;
      const id = `${prefix}${counter}`;
      try {
        el.setAttribute("data-js-id", id);
      } catch {
        // ignore
      }
      return id;
    };

    const anchors = frameDoc.body.querySelectorAll<HTMLAnchorElement>("a[href]");
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const rawHref = a.getAttribute("href") || "";
      const normHref = normalizeUpediaHref(rawHref, baseOrigin);
      if (!normHref) continue;

      const visible = isRenderedVisible(a, frameWin);
      const priority = classifyLinkPriority(normHref);
      if (!visible && priority > 2) continue;

      const textContent = getElementLabel(a);
      const prev = linkByHref.get(normHref);
      if (prev) {
        if (
          (!prev.visible && visible) ||
          (textContent.length > (prev.node.textContent || "").length && prev.visible === visible)
        ) {
          prev.visible = visible;
          prev.node = {
            jsId: ensureJsId(a, "a"),
            tag: "a",
            textContent: textContent || normHref,
            href: normHref,
          };
        }
        continue;
      }

      linkByHref.set(normHref, {
        priority,
        visible,
        node: {
          jsId: ensureJsId(a, "a"),
          tag: "a",
          textContent: textContent || normHref,
          href: normHref,
        },
      });
    }

    const ctrlEls = frameDoc.body.querySelectorAll<HTMLElement>(
      'button, input:not([type="hidden"]), select, textarea, [role="button"]',
    );
    for (let i = 0; i < ctrlEls.length && controls.length < 40; i++) {
      const el = ctrlEls[i];
      if (!isRenderedVisible(el, frameWin)) continue;
      const tag = el.tagName.toLowerCase();
      const label = getElementLabel(el);
      const nameAttr = el.getAttribute("name") || el.getAttribute("id") || "";
      if (!label && !nameAttr) continue;

      controls.push({
        jsId: ensureJsId(el, tag === "button" ? "btn" : "el"),
        tag,
        textContent: label || nameAttr,
      });
    }

    const sortedLinks = Array.from(linkByHref.values())
      .sort((a, b) => a.priority - b.priority)
      .map((entry) => entry.node);

    const tier01 = sortedLinks.filter((n) => classifyLinkPriority(n.href || "") <= 1);
    const tier2 = sortedLinks.filter((n) => classifyLinkPriority(n.href || "") === 2).slice(0, 60);
    const tier4 = sortedLinks.filter((n) => classifyLinkPriority(n.href || "") > 2).slice(0, 25);

    const interactiveElements: InteractiveElementNode[] = [
      ...tier01,
      ...tier2,
      ...controls,
      ...tier4,
    ].slice(0, 180);

    return {
      ts: String(Date.now()),
      url: cleanUrl,
      title,
      nIntr: interactiveElements.length,
      interactiveElements,
    };
  } catch (err) {
    console.warn("[Page Automation] collectLiveUpediaDOM fallback:", err);
    return null;
  }
}

function collectDOM(): DOMElementsJSON {
  return collectLiveUpediaDOM() || collectDOMSnapshot();
}

// ===== Action Execution =====
interface ActionResult {
  success: boolean;
  error?: string;
  [key: string]: unknown;
}

async function executeAction(
  action: string,
  data: Record<string, unknown>,
): Promise<ActionResult> {
  try {
    switch (action) {
      case "click_button": {
        const jsId = data.jsId as string;
        const success = SiteAutomation.click_button(jsId);
        if (success) return { success: true };
        const lastErr = (
          SiteAutomation as unknown as { lastError?: string }
        ).lastError;
        return {
          success: false,
          error:
            lastErr === "Button is disabled"
              ? "Button is disabled"
              : "Element not found",
        };
      }

      case "upedia_rpc": {
        const rpcAction = String(data.rpcAction || "").trim();
        const rpcPayload =
          data.payload && typeof data.payload === "object"
            ? (data.payload as Record<string, unknown>)
            : {};
        if (!rpcAction) {
          return { success: false, ok: false, reason: "missing_action" };
        }

        const res = await fetch("/api/upedia-rpc", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ action: rpcAction, payload: rpcPayload }),
        });
        const rpcResult = (await res.json()) as Record<string, unknown>;

        const win = window as unknown as { __upediaRefreshCart?: () => boolean };
        if (
          rpcResult.ok === true &&
          (rpcAction === "add_to_cart" ||
            rpcAction === "update_cart_quantity" ||
            rpcAction === "remove_from_cart")
        ) {
          win.__upediaRefreshCart?.();
        }

        return {
          success: rpcResult.ok !== false,
          ...rpcResult,
        };
      }

      case "open_cart": {
        const win = window as unknown as {
          __upediaOpenCart?: () =>
            | Promise<{ ok: boolean; reason?: string } | boolean>
            | { ok: boolean; reason?: string }
            | boolean;
        };
        if (typeof win.__upediaOpenCart !== "function") {
          return { success: false, ok: false, reason: "cart_unavailable" };
        }
        const rawRes = await win.__upediaOpenCart();
        if (typeof rawRes === "boolean") {
          return { success: rawRes, ok: rawRes };
        }
        const ok = rawRes?.ok === true;
        return {
          success: ok,
          ok,
          ...(!ok && rawRes?.reason ? { reason: rawRes.reason } : {}),
        };
      }

      case "close_panel": {
        const panel = String(data.panel || "popup").trim().toLowerCase();
        const win = window as unknown as {
          __upediaClosePanel?: (
            panel: string,
          ) =>
            | Promise<{ ok: boolean; reason?: string } | boolean>
            | { ok: boolean; reason?: string }
            | boolean;
        };
        if (typeof win.__upediaClosePanel !== "function") {
          return { success: false, ok: false, reason: "not_open" };
        }
        const rawRes = await win.__upediaClosePanel(panel);
        if (typeof rawRes === "boolean") {
          return {
            success: rawRes,
            ok: rawRes,
            ...(rawRes ? {} : { reason: "not_open" }),
          };
        }
        const ok = rawRes?.ok === true;
        return {
          success: ok,
          ok,
          ...(!ok ? { reason: rawRes?.reason || "not_open" } : {}),
        };
      }

      case "show_products":
      case "show_courses": {
        const win = window as unknown as {
          __upediaShowProducts?: (payload: Record<string, unknown>) => boolean;
        };
        const ok = win.__upediaShowProducts
          ? win.__upediaShowProducts(data)
          : false;
        return { success: ok, ok };
      }

      case "fill_input": {
        const success = SiteAutomation.fill_input(
          data.jsId as string,
          (data.value as string) || "",
        );
        return { success, error: success ? undefined : "Element not found" };
      }

      case "select_option": {
        const success = SiteAutomation.select_option(
          data.jsId as string,
          (data.optionText as string) || (data.optionValue as string) || "",
        );
        return { success, error: success ? undefined : "Option not found" };
      }

      case "set_checkbox": {
        const success = SiteAutomation.set_checkbox(
          data.jsId as string,
          data.checked as boolean | undefined,
        );
        return { success, error: success ? undefined : "Element not found" };
      }

      case "set_radio": {
        const success = SiteAutomation.set_radio(
          data.jsId as string,
          data.value as string | undefined,
        );
        return { success, error: success ? undefined : "Element not found" };
      }

      case "navigate": {
        if (data.url) {
          const success = SiteAutomation.navigate(data.url as string);
          return { success, error: success ? undefined : "Navigation failed" };
        }
        return { success: false, error: "No URL provided" };
      }

      case "open_product": {
        const res = await openProduct(data);
        return { success: res.ok, ...res };
      }

      case "select_options": {
        const res = await selectOptions(data);
        return { success: res.ok, ...res };
      }

      case "start_registration": {
        const res = await startRegistration(data);
        return { success: res.ok, ...res };
      }

      case "get_page_state": {
        const state = getPageState();
        return { success: true, ok: true, state };
      }

      case "open_mat_select": {
        const success = SiteAutomation.open_mat_select(data.jsId as string);
        return { success, error: success ? undefined : "Element not found" };
      }

      case "select_mat_option": {
        if (data.jsId) {
          const success = SiteAutomation.select_mat_option(data.jsId as string);
          if (success) return { success: true };
        }
        if (data.optionText) {
          const options = document.querySelectorAll("mat-option");
          for (const opt of Array.from(options)) {
            if ((opt as HTMLElement).textContent?.trim() === data.optionText) {
              (opt as HTMLElement).click();
              return { success: true };
            }
          }
        }
        return { success: false, error: "Mat-option not found" };
      }

      case "select_stations": {
        const departureName = data.departureName as string;
        const arrivalName = data.arrivalName as string;
        if (!departureName || !arrivalName) {
          return { success: false, error: "departureName and arrivalName required" };
        }
        const ok = selectStations(departureName, arrivalName);
        return { success: ok, error: ok ? undefined : "select_stations failed" };
      }

      case "set_trip_type_and_date": {
        const tripType = data.tripType as string;
        const departureDateISO = data.departureDateISO as string;
        const returnDateISO = data.returnDateISO as string | undefined;
        if (!tripType || !departureDateISO) {
          return { success: false, error: "tripType and departureDateISO required" };
        }
        const ok = setTripTypeAndDateISO(tripType, departureDateISO, returnDateISO);
        return { success: ok, error: ok ? undefined : "set_trip_type_and_date failed" };
      }

      case "set_passengers": {
        const adults = typeof data.adults === "number" ? data.adults : 0;
        const children = typeof data.children === "number" ? data.children : 0;
        const infants = typeof data.infants === "number" ? data.infants : 0;
        const ok = setPassengers(
          Math.max(1, adults),
          Math.max(0, children),
          Math.max(0, infants),
        );
        return { success: ok, error: ok ? undefined : "set_passengers failed" };
      }

      default:
        return { success: false, error: `Unknown action: ${action}` };
    }
  } catch (error) {
    return { success: false, error: (error as Error).message };
  }
}

function sendDOM(domData: DOMElementsJSON): void {
  window.postMessage(
    {
      type: "voice-agent-dom-result",
      data: domData,
    },
    "*",
  );
  console.log("[Page Automation] DOM sent:", domData.nIntr, "elements");
}

function handleChangeDetection(data: {
  jsid: string;
  tag: string;
  type?: string | null;
  eventType: "click" | "change";
  value?: string | null;
  checked?: boolean | null;
  selectedOption?: string | null;
}): void {
  window.postMessage(
    {
      type: "voice-agent-element-changed",
      data,
    },
    "*",
  );
  setTimeout(() => {
    const newDOM = collectDOM();
    lastDOMSnapshot = newDOM;
    sendDOM(newDOM);
  }, 200);
}

function handleDOMChange(): void {
  const newDOM = collectDOM();
  lastDOMSnapshot = newDOM;
  sendDOM(newDOM);
}

function handleUrlChange(): void {
  const newDOM = collectDOM();
  lastDOMSnapshot = newDOM;
  sendDOM(newDOM);
}

function handleMessage(event: MessageEvent): void {
  if (event.source !== window) return;
  if (!event.data || !event.data.type) return;

  if (event.data.type === "voice-agent-collect-dom") {
    const domData = collectDOM();
    lastDOMSnapshot = domData;
    sendDOM(domData);
  }

  if (event.data.type === "voice-agent-execute-action") {
    const { action, data, requestId } = event.data;
    executeAction(action, data || {})
      .then((result) => {
        window.postMessage(
          {
            type: "voice-agent-action-result",
            requestId,
            ...result,
          },
          "*",
        );
      })
      .catch((err) => {
        window.postMessage(
          {
            type: "voice-agent-action-result",
            requestId,
            success: false,
            error: err instanceof Error ? err.message : String(err),
          },
          "*",
        );
      });
  }
}

declare global {
  interface Window {
    __voiceAgentPageAutomation: {
      collectDOM: typeof collectDOM;
      executeAction: typeof executeAction;
    };
  }
}

window.__voiceAgentPageAutomation = {
  collectDOM,
  executeAction,
};
exposeKhalidConsoleHelpers();

function createIframeEmbed(): void {
  if (!sandboxIdAttribute) return;

  if (document.getElementById("lk-iframe-embed-wrapper")) {
    return;
  }

  const wrapper = document.createElement("div");
  wrapper.id = "lk-iframe-embed-wrapper";
  let shrinkTimer: number | null = null;
  const SHRINK_DELAY_MS = 600;
  wrapper.style.cssText = `
    position: fixed !important;
    bottom: 0px !important;
    right: 0px !important;
    z-index: 2147483647 !important;
    width: 104px !important;
    height: 104px !important;
    border: none !important;
    background: transparent !important;
    pointer-events: auto !important;
  `;

  const iframe = document.createElement("iframe");
  iframe.id = "lk-embed-iframe";

  try {
    const embedUrl = new URL("/embed-popup", sandboxIdAttribute);
    iframe.src = embedUrl.toString();
  } catch (e) {
    console.error("[Page Automation] Invalid sandbox ID:", sandboxIdAttribute, e);
    return;
  }

  iframe.style.cssText = `
    width: 100% !important;
    height: 100% !important;
    border: none !important;
    background: transparent !important;
    overflow: visible !important;
    pointer-events: auto !important;
  `;

  iframe.allow = "microphone *; autoplay *";
  iframe.setAttribute("allowtransparency", "true");

  window.addEventListener("message", (event) => {
    try {
      const serverOrigin = new URL(sandboxIdAttribute).origin;
      if (event.origin !== serverOrigin) {
        return;
      }
    } catch {
      return;
    }

    if (!event.data || !event.data.type) {
      return;
    }

    const messageType = event.data.type;

    if (messageType === "lk-embed-resize") {
      const { width, height } = event.data;
      if (typeof width === "number" && typeof height === "number") {
        const currentWidth = wrapper.offsetWidth;
        const currentHeight = wrapper.offsetHeight;
        const isShrinking = width < currentWidth || height < currentHeight;
        const applyResize = (): void => {
          wrapper.style.width = `${width}px`;
          wrapper.style.height = `${height}px`;
        };

        if (shrinkTimer !== null) {
          window.clearTimeout(shrinkTimer);
          shrinkTimer = null;
        }

        if (isShrinking) {
          shrinkTimer = window.setTimeout(() => {
            applyResize();
            shrinkTimer = null;
          }, SHRINK_DELAY_MS);
        } else {
          applyResize();
        }
      }
    }

    if (messageType === "lk-embed-ready") {
      iframeWindow = iframe.contentWindow;
      const pushSnapshot = () => {
        const domData = collectDOM();
        lastDOMSnapshot = domData;
        sendDOMToIframe(domData);
        return domData;
      };
      setTimeout(() => {
        const first = pushSnapshot();
        setTimeout(() => {
          const second = pushSnapshot();
          if ((first.nIntr || 0) === 0 && (second.nIntr || 0) === 0) {
            setTimeout(pushSnapshot, 1800);
          }
        }, 1400);
      }, 300);
    }

    if (messageType === "lk-request-dom") {
      const domData = collectDOM();
      lastDOMSnapshot = domData;
      sendDOMToIframe(domData);
    }

    if (messageType === "lk-execute-action") {
      const { action, data, requestId } = event.data;
      executeAction(action, data || {})
        .then((result) => {
          if (iframeWindow) {
            iframeWindow.postMessage(
              {
                type: "lk-action-result",
                requestId,
                ...result,
              },
              "*",
            );
          }

          if (
            action === "open_cart" ||
            action === "close_panel" ||
            action === "get_page_state"
          ) {
            // Avoid redundant DOM pushes
          } else if (action === "navigate" || action === "open_product") {
            setTimeout(() => {
              const domData = collectDOM();
              lastDOMSnapshot = domData;
              sendDOMToIframe(domData);
            }, 600);
          } else {
            setTimeout(() => {
              const domData = collectDOM();
              lastDOMSnapshot = domData;
              sendDOMToIframe(domData);
            }, 450);
          }
        })
        .catch((err) => {
          if (iframeWindow) {
            iframeWindow.postMessage(
              {
                type: "lk-action-result",
                requestId,
                success: false,
                error: err instanceof Error ? err.message : String(err),
              },
              "*",
            );
          }
        });
    }

    if (messageType === "lk-request-open-popup") {
      if (iframeWindow) {
        iframeWindow.postMessage({ type: "lk-open-popup" }, "*");
      }
    }
  });

  iframe.onload = () => {
    iframeWindow = iframe.contentWindow;
  };

  wrapper.appendChild(iframe);
  document.body.appendChild(wrapper);
}

function sendDOMToIframe(domData: DOMElementsJSON): void {
  if (iframeWindow) {
    iframeWindow.postMessage(
      {
        type: "lk-dom-data",
        data: domData,
      },
      "*",
    );
  }
}

function init(): void {
  initializeChangeDetection();

  if (isScriptTagMode) {
    let domSyncTimerA: number | null = null;
    let domSyncTimerB: number | null = null;

    const scheduleIframeDOMSync = (delayMs: number, secondPassMs?: number) => {
      if (domSyncTimerA !== null) {
        window.clearTimeout(domSyncTimerA);
        domSyncTimerA = null;
      }
      if (domSyncTimerB !== null) {
        window.clearTimeout(domSyncTimerB);
        domSyncTimerB = null;
      }
      domSyncTimerA = window.setTimeout(() => {
        domSyncTimerA = null;
        const newDOM = collectDOM();
        lastDOMSnapshot = newDOM;
        sendDOMToIframe(newDOM);
      }, delayMs);
      if (typeof secondPassMs === "number") {
        domSyncTimerB = window.setTimeout(() => {
          domSyncTimerB = null;
          const newDOM = collectDOM();
          lastDOMSnapshot = newDOM;
          sendDOMToIframe(newDOM);
        }, secondPassMs);
      }
    };

    setChangeDetectionCallback((data) => {
      window.postMessage(
        {
          type: "voice-agent-element-changed",
          data,
        },
        "*",
      );
      scheduleIframeDOMSync(250);
    });

    setAddedOrRemovedCallback(() => {
      scheduleIframeDOMSync(300);
    });

    setUrlChangeCallback(() => {
      scheduleIframeDOMSync(350);
    });

    window.addEventListener("message", (event: MessageEvent) => {
      if (event.data && event.data.type === "upedia-frame-load") {
        scheduleIframeDOMSync(300, 1200);
      }
    });

    const liveFrameEl = document.getElementById("upedia-live-frame");
    if (liveFrameEl) {
      liveFrameEl.addEventListener("load", () => {
        scheduleIframeDOMSync(350, 1300);
      });
    }

    createIframeEmbed();
  } else {
    setChangeDetectionCallback(handleChangeDetection);
    setAddedOrRemovedCallback(handleDOMChange);
    setUrlChangeCallback(handleUrlChange);
  }

  window.addEventListener("message", handleMessage);
  lastDOMSnapshot = collectDOM();

  if (!isScriptTagMode) {
    window.postMessage({ type: "voice-agent-dom-collector-ready" }, "*");
  }
}

void lastDOMSnapshot;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
