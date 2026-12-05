/**
 * Outgoing LiveKit RPC call functions (website -> Upedia Academy voice assistant).
 * Uses `room.localParticipant.performRpc` exclusively (never data messages).
 *
 * Implements:
 * - `dom_elements`: tells the assistant the current URL, title, and compact elements
 * - `close_session`: tells the assistant to stop speaking and leave the room
 */

import { ParticipantKind, Room, RpcError } from "livekit-client";
import {
  serializerInstance,
  type DOMElementsJSON,
  type InteractiveElementNode,
} from "../../utils/interactiveDomSerializer";
import { collectDOMSnapshot } from "../../utils/regenAndDiff";

declare global {
  interface Window {
    __iframeDOMData: DOMElementsJSON | null;
    __iframeMode: boolean;
    __requestParentDOM: () => void;
  }
}

interface SendDOMElementsOptions {
  room: Room;
  rpcTimeout?: number;
  forceRefresh?: boolean;
}

const MAX_DOM_PAYLOAD_BYTES = 11_500; // safely below LiveKit's 15 KiB RPC limit

function findAgentIdentity(room: Room): string | undefined {
  for (const p of room.remoteParticipants.values()) {
    if (p.kind === ParticipantKind.AGENT || p.isAgent) {
      return p.identity;
    }
  }
  return undefined;
}

/**
 * Normalize absolute URL (e.g. `https://upediaacademy.com/ar/courses/`) to a clean
 * relative path + query (`/ar/courses/`).
 */
function toRelativeSiteUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl) {
    if (typeof window !== "undefined") {
      return window.location.pathname || "/";
    }
    return "/";
  }
  try {
    const parsed = new URL(rawUrl, "https://upediaacademy.com");
    const sp = new URLSearchParams(parsed.search || "");
    sp.delete("__frame");
    const qs = sp.toString() ? `?${sp.toString()}` : "";
    return (parsed.pathname || "/") + qs;
  } catch {
    return rawUrl.startsWith("/") ? rawUrl : "/";
  }
}

interface SpecDomElement {
  jsId: string;
  tag: string;
  textContent: string;
  href?: string;
}

function normalizeSpecElements(
  nodes: InteractiveElementNode[] | undefined,
): SpecDomElement[] {
  if (!Array.isArray(nodes) || nodes.length === 0) return [];

  const result: SpecDomElement[] = [];

  for (const node of nodes) {
    const raw = node as unknown as Record<string, unknown>;
    const jsId = String(raw.jsId || raw.jsid || raw.id || "").trim();
    const tag = String(raw.tag || raw.tagName || "").toLowerCase().trim() || "element";
    const href =
      typeof raw.href === "string" && raw.href.trim() ? raw.href.trim() : undefined;
    const textContent = String(
      raw.textContent ||
        raw.text ||
        raw.label ||
        raw.ariaLabel ||
        raw.placeholder ||
        raw.title ||
        "",
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);

    if (!jsId && !textContent && !href) continue;

    const item: SpecDomElement = {
      jsId: jsId || `el${result.length + 1}`,
      tag,
      textContent,
      ...(href ? { href } : {}),
    };
    result.push(item);
    if (result.length >= 180) break;
  }

  return result;
}

function byteSize(obj: unknown): number {
  const json = JSON.stringify(obj);
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(json).length;
  }
  return new Blob([json]).size;
}

function splitElementsIntoChunks(
  elements: SpecDomElement[],
  baseMeta: { ts: string; url: string; title: string; nIntr: number },
): SpecDomElement[][] {
  const chunks: SpecDomElement[][] = [];
  let current: SpecDomElement[] = [];
  const baseBytes = byteSize({ ...baseMeta, interactiveElements: [] });
  let currentBytes = baseBytes;

  for (const el of elements) {
    const elBytes = byteSize(el) + 2;
    if (current.length > 0 && currentBytes + elBytes > MAX_DOM_PAYLOAD_BYTES) {
      chunks.push(current);
      current = [el];
      currentBytes = baseBytes + elBytes;
    } else {
      current.push(el);
      currentBytes += elBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

async function getDOMElements({
  forceRefresh = false,
}: {
  forceRefresh?: boolean;
} = {}): Promise<DOMElementsJSON | null> {
  const isIframeMode = typeof window !== "undefined" && window.__iframeMode;

  if (isIframeMode) {
    if (!forceRefresh && window.__iframeDOMData) {
      return window.__iframeDOMData;
    }

    if (forceRefresh) {
      window.__iframeDOMData = null;
    }

    window.__requestParentDOM?.();

    return new Promise((resolve) => {
      let attempts = 0;
      const maxAttempts = 30; // 3 seconds

      const checkData = () => {
        if (window.__iframeDOMData) {
          resolve(window.__iframeDOMData);
          return;
        }
        attempts++;
        if (attempts % 10 === 0) {
          window.__requestParentDOM?.();
        }
        if (attempts < maxAttempts) {
          setTimeout(checkData, 100);
        } else {
          resolve(null);
        }
      };

      checkData();
    });
  }

  if (
    !serializerInstance ||
    typeof serializerInstance.getInteractiveElementsAsJson !== "function"
  ) {
    return null;
  }

  if (!window.document?.body) {
    return null;
  }

  return collectDOMSnapshot();
}

export async function callAssistantRpc(
  room: Room,
  method: "dom_elements" | "close_session",
  payload: Record<string, unknown>,
  options: { responseTimeout?: number; maxAttempts?: number } = {},
): Promise<Record<string, unknown> | null> {
  if (room.state !== "connected") return null;

  const destinationIdentity = findAgentIdentity(room);
  if (!destinationIdentity) return null;

  const responseTimeout = options.responseTimeout ?? 5000;
  const maxAttempts = options.maxAttempts ?? 10;
  const payloadStr = JSON.stringify(payload);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (room.state !== "connected") return null;
    try {
      const replyStr = await room.localParticipant.performRpc({
        destinationIdentity,
        method,
        payload: payloadStr,
        responseTimeout,
      });
      try {
        return JSON.parse(replyStr || "{}") as Record<string, unknown>;
      } catch {
        return { raw: replyStr };
      }
    } catch (error) {
      if (
        error instanceof RpcError &&
        error.code === RpcError.ErrorCode.UNSUPPORTED_METHOD &&
        attempt < maxAttempts - 1
      ) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      throw error;
    }
  }

  return null;
}

export async function sendDOMElementsRPC({
  room,
  rpcTimeout = 5000,
  forceRefresh = false,
}: SendDOMElementsOptions): Promise<void> {
  if (room.state !== "connected") return;

  const agentId = findAgentIdentity(room);
  if (!agentId) {
    console.log("[DOM ELEMENTS RPC] Agent participant not in room yet");
    return;
  }

  const domElementsJson = await getDOMElements({ forceRefresh });
  const url = toRelativeSiteUrl(domElementsJson?.url);
  const title = (domElementsJson?.title || document.title || "").trim();
  const elements = normalizeSpecElements(domElementsJson?.interactiveElements);
  const linkCount = elements.filter((e) => Boolean(e.href)).length;

  const singlePayload = { url, title, elements };

  try {
    if (byteSize(singlePayload) <= MAX_DOM_PAYLOAD_BYTES) {
      console.log(
        `[DOM ELEMENTS RPC] → performRpc("dom_elements") url=${url}, elements=${elements.length} (links=${linkCount})`,
      );
      const reply = await callAssistantRpc(room, "dom_elements", singlePayload, {
        responseTimeout: rpcTimeout,
        maxAttempts: 10,
      });
      console.log("[DOM ELEMENTS RPC] ← Reply:", reply);
      return;
    }

    const ts = String(Date.now());
    const nIntr = elements.length;
    const chunks = splitElementsIntoChunks(elements, { ts, url, title, nIntr });
    console.log(
      `[DOM ELEMENTS RPC] → performRpc("dom_elements") chunked url=${url}, nIntr=${nIntr} (links=${linkCount}), chunks=${chunks.length}`,
    );

    let lastReply: Record<string, unknown> | null = null;
    for (const chunk of chunks) {
      lastReply = await callAssistantRpc(
        room,
        "dom_elements",
        { ts, url, title, nIntr, interactiveElements: chunk },
        { responseTimeout: rpcTimeout, maxAttempts: 10 },
      );
    }
    console.log("[DOM ELEMENTS RPC] ← Reply:", lastReply);
  } catch (error) {
    console.warn(
      "[DOM ELEMENTS RPC] Failed:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

export async function sendCloseSessionRPC({
  room,
  rpcTimeout = 500,
  maxAttempts = 1,
}: {
  room: Room;
  rpcTimeout?: number;
  maxAttempts?: number;
}): Promise<void> {
  if (room.state !== "connected") return;

  try {
    console.log('[CLOSE SESSION RPC] → performRpc("close_session")');
    const reply = await callAssistantRpc(
      room,
      "close_session",
      {},
      { responseTimeout: rpcTimeout, maxAttempts },
    );
    console.log("[CLOSE SESSION RPC] ← Reply:", reply);
  } catch (error) {
    console.warn(
      "[CLOSE SESSION RPC] Failed:",
      error instanceof Error ? error.message : String(error),
    );
  }
}
