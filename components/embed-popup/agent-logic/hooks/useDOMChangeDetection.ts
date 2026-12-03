/**
 * DOM Change Detection Hook
 * Sets up callbacks for DOM mutations and URL changes:
 * - Change detection callback
 * - Added/Removed elements callback
 * - URL change callback
 * - Iframe DOM updates
 */

import { useEffect, useRef } from "react";
import { Room, RoomEvent } from "livekit-client";
import { setChangeDetectionCallback } from "@/utils/changeDetection";
import {
  setAddedOrRemovedCallback,
  setUrlChangeCallback,
} from "@/utils/regenAndDiff";
import { sendDOMElementsRPC } from "../../rpc-senders";

interface UseDOMChangeDetectionOptions {
  room: Room;
  popupOpen: boolean;
}

export function useDOMChangeDetection({
  room,
  popupOpen,
}: UseDOMChangeDetectionOptions) {
  const lastIframeDomHashRef = useRef<string>("");

  // Set up change detection callbacks
  useEffect(() => {
    if (!popupOpen) {
      setChangeDetectionCallback(null);
      return;
    }

    const updateCallback = () => {
      console.log("[DOM DETECTION] Updating change detection callback:", {
        popupOpen,
        roomState: room.state,
      });

      if (room.state === "connected") {
        console.log("[DOM DETECTION] Setting change detection callback");
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        setChangeDetectionCallback((_data) => {
          sendDOMElementsRPC({ room, forceRefresh: true });
        });

        console.log("[DOM DETECTION] Setting AddedOrRemovedDetection callback");
        setAddedOrRemovedCallback(() => {
          sendDOMElementsRPC({ room, forceRefresh: true });
        });

        console.log("[DOM DETECTION] Setting URL change callback");
        setUrlChangeCallback(() => {
          console.log(
            "[DOM DETECTION] URL changed, sending full dom_elements RPC"
          );
          sendDOMElementsRPC({ room });
        });
      } else {
        console.log(
          "[DOM DETECTION] Clearing callback - room.state:",
          room.state
        );
        setChangeDetectionCallback(null);
        setAddedOrRemovedCallback(null);
        setUrlChangeCallback(null);
      }
    };

    updateCallback();

    const handleConnectionStateChanged = () => {
      updateCallback();
    };

    room.on(RoomEvent.Connected, handleConnectionStateChanged);
    room.on(RoomEvent.Disconnected, handleConnectionStateChanged);

    return () => {
      room.off(RoomEvent.Connected, handleConnectionStateChanged);
      room.off(RoomEvent.Disconnected, handleConnectionStateChanged);
      console.log("[DOM DETECTION] Cleaning up change detection callback");
      setChangeDetectionCallback(null);
    };
  }, [room, popupOpen]);

  // Listen for iframe DOM updates (iframe mode only)
  useEffect(() => {
    if (!popupOpen) return;

    const isIframeMode = typeof window !== "undefined" && window.__iframeMode;
    if (!isIframeMode) return;

    const computePageSignature = (domData: unknown) => {
      if (!domData || typeof domData !== "object") return "";
      const data = domData as {
        url?: string | null;
        title?: string | null;
        interactiveElements?: Array<{ href?: string | null }>;
      };
      const els = Array.isArray(data.interactiveElements) ? data.interactiveElements : [];
      const linkCount = els.filter((e) => Boolean(e && e.href)).length;
      return `${data.url || ""}|${data.title || ""}|${linkCount}`;
    };

    const handleIframeDOMUpdated = (event: Event) => {
      const customEvent = event as CustomEvent;
      const domData = customEvent.detail;

      const sig = computePageSignature(domData);
      if (!sig || sig === lastIframeDomHashRef.current) {
        return;
      }
      lastIframeDomHashRef.current = sig;

      if (room.state === "connected") {
        console.log(
          "[DOM DETECTION] Page changed → sending dom_elements RPC:",
          domData?.url,
        );
        sendDOMElementsRPC({ room, forceRefresh: false });
      }
    };

    window.addEventListener("iframe-dom-updated", handleIframeDOMUpdated);
    console.log("[DOM DETECTION] Listening for iframe-dom-updated events");

    return () => {
      window.removeEventListener("iframe-dom-updated", handleIframeDOMUpdated);
    };
  }, [room, popupOpen]);
}

