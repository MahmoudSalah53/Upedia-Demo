import { useEffect } from "react";
import { Room, type RpcInvocationData } from "livekit-client";

type RpcHandler = (data: RpcInvocationData) => Promise<string>;

interface UseRpcMethodOptions {
  room: Room;
  popupOpen: boolean;
  methodName: string;
  handler: RpcHandler;
  logPrefix?: string;
}

/**
 * Registers a LiveKit RPC method on the Room via `room.registerRpcMethod`.
 * Registers immediately (before `room.connect()` completes) so there is zero race
 * window when the agent joins, and unregisters cleanly on cleanup.
 */
export function useRpcMethod({
  room,
  popupOpen,
  methodName,
  handler,
  logPrefix = `[${methodName.toUpperCase()} RPC]`,
}: UseRpcMethodOptions) {
  useEffect(() => {
    if (!popupOpen) {
      return;
    }

    try {
      room.unregisterRpcMethod(methodName);
    } catch {
      // ignore if not registered yet
    }

    room.registerRpcMethod(methodName, handler);
    console.log(`${logPrefix} ✅ Registered LiveKit RPC "${methodName}"`);

    return () => {
      try {
        room.unregisterRpcMethod(methodName);
      } catch {
        // ignore cleanup errors
      }
    };
  }, [room, popupOpen, methodName, handler, logPrefix]);
}
