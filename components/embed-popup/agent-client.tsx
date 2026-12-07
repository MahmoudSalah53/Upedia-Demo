"use client";

/**
 * Agent Client Component
 * Main entry point for the Upedia Academy LiveKit voice agent popup/iframe.
 */

import { useEffect, useMemo, useState } from "react";
import { Room, setLogLevel } from "livekit-client";

if (typeof window !== "undefined") {
  setLogLevel("error");
}
import {
  RoomAudioRenderer,
  RoomContext,
  StartAudio,
} from "@livekit/components-react";
import { Trigger } from "@/components/embed-popup/trigger";
import useConnectionDetails from "@/hooks/use-connection-details";
import { type AppConfig, EmbedErrorDetails } from "@/lib/types";
import "@/utils/siteAutomation";
import "@/utils/interactiveDomSerializer";
import { useRpcMethod } from "@/hooks/use-rpc-method";
import { rpcHandlers } from "@/components/embed-popup/rpc-handlers";

declare global {
  interface Window {
    __popupOpen?: boolean;
  }
}

import {
  useCookieState,
  useTabSync,
  useRoomEvents,
  useRoomConnection,
  usePopupModeEvents,
  useIframeModeEvents,
  useDOMChangeDetection,
  useAgentDetection,
  usePopupToggle,
} from "@/components/embed-popup/agent-logic/hooks";

export type EmbedFixedAgentClientProps = {
  appConfig: AppConfig;
};

function AgentClient({ appConfig }: EmbedFixedAgentClientProps) {
  const room = useMemo(() => new Room(), []);
  const [error, setError] = useState<EmbedErrorDetails | null>(null);

  const { popupOpen, setPopupOpen } = useCookieState();

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.__popupOpen = popupOpen;
    }
  }, [popupOpen]);

  const { isManualCloseRef, handleTogglePopup } = usePopupToggle({
    setPopupOpen,
    setError,
  });

  const {
    connectionDetails,
    error: connectionError,
    existingOrRefreshConnectionDetails,
  } = useConnectionDetails(appConfig);

  useEffect(() => {
    if (connectionError) {
      setError({
        title: "Failed to connect to server",
        description: connectionError.message,
      });
    }
  }, [connectionError]);

  const { tabId } = useTabSync({
    popupOpen,
    room,
    onTakeover: () => {
      isManualCloseRef.current = false;
      setPopupOpen(false);
    },
  });

  useRoomEvents({
    room,
    popupOpen,
    isManualCloseRef,
    setError,
  });

  useRoomConnection({
    room,
    popupOpen,
    appConfig,
    connectionDetails,
    existingOrRefreshConnectionDetails,
    isManualCloseRef,
    tabId,
    setError,
  });

  usePopupModeEvents({
    popupOpen,
    isManualCloseRef,
  });

  useIframeModeEvents({
    popupOpen,
    room,
    connectionDetails,
    isManualCloseRef,
    setPopupOpen,
  });

  useDOMChangeDetection({
    room,
    popupOpen,
  });

  useAgentDetection({
    room,
    popupOpen,
    setError,
  });

  // Register Upedia Academy LiveKit RPC methods (registered before room.connect())
  useRpcMethod({
    room,
    popupOpen,
    methodName: "open_product",
    handler: rpcHandlers.open_product,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "select_options",
    handler: rpcHandlers.select_options,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "start_registration",
    handler: rpcHandlers.start_registration,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "get_page_state",
    handler: rpcHandlers.get_page_state,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "navigate",
    handler: rpcHandlers.navigate,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "close_panel",
    handler: rpcHandlers.close_panel,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "add_to_cart",
    handler: rpcHandlers.add_to_cart,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "update_cart_quantity",
    handler: rpcHandlers.update_cart_quantity,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "remove_from_cart",
    handler: rpcHandlers.remove_from_cart,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "get_cart",
    handler: rpcHandlers.get_cart,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "show_products",
    handler: rpcHandlers.show_products,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "show_courses",
    handler: rpcHandlers.show_courses,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "checkout",
    handler: rpcHandlers.checkout,
  });

  // Generic DOM automation fallbacks
  useRpcMethod({
    room,
    popupOpen,
    methodName: "click_button",
    handler: rpcHandlers.click_button,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "fill_input",
    handler: rpcHandlers.fill_input,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "set_radio",
    handler: rpcHandlers.set_radio,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "set_checkbox",
    handler: rpcHandlers.set_checkbox,
  });

  useRpcMethod({
    room,
    popupOpen,
    methodName: "select_option",
    handler: rpcHandlers.select_option,
  });

  return (
    <RoomContext.Provider value={room}>
      {popupOpen && <RoomAudioRenderer />}
      <StartAudio label="Start Audio" />

      <Trigger
        error={error}
        popupOpen={popupOpen}
        onToggle={handleTogglePopup}
      />
    </RoomContext.Provider>
  );
}

export default AgentClient;
