"use client";

import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  ZALO_SOCKET_EVENTS,
  ZALO_SOCKET_PATH,
  type ZaloConversationListItemDto,
  type ZaloMessageNewPayload,
  type ZaloMessageUpdatedPayload,
  type ZaloProfileUpdatedPayload,
} from "@/lib/zalo/realtime-events";

export type ZaloSocketStatus = "connecting" | "live" | "offline";

type Handlers = {
  onConversationUpsert?: (row: ZaloConversationListItemDto) => void;
  onMessageNew?: (payload: ZaloMessageNewPayload) => void;
  onMessageUpdated?: (payload: ZaloMessageUpdatedPayload) => void;
  onProfileUpdated?: (payload: ZaloProfileUpdatedPayload) => void;
};

export function useZaloSocket(
  selectedConversationId: string | null,
  handlers: Handlers,
): ZaloSocketStatus {
  const [status, setStatus] = useState<ZaloSocketStatus>("connecting");
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const selectedRef = useRef(selectedConversationId);
  selectedRef.current = selectedConversationId;
  const socketRef = useRef<Socket | null>(null);
  const joinedRef = useRef<string | null>(null);

  useEffect(() => {
    // Prefer polling first: nginx/WS upgrade has been flaky on admin.wewin.edu.vn
    // (console: "WebSocket connection failed"). Polling still delivers message:new.
    const socket = io({
      path: ZALO_SOCKET_PATH,
      withCredentials: true,
      transports: ["polling", "websocket"],
      upgrade: true,
      reconnection: true,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 10_000,
    });
    socketRef.current = socket;
    setStatus("connecting");

    socket.on("connect", () => {
      setStatus("live");
      const id = selectedRef.current;
      if (id) {
        socket.emit(ZALO_SOCKET_EVENTS.joinConversation, id);
        joinedRef.current = id;
      }
    });
    socket.on("disconnect", () => setStatus("offline"));
    // Do not flip to offline on transient upgrade errors — reconnect handles it.
    socket.on("connect_error", () => {
      if (!socket.connected) setStatus("offline");
    });

    socket.on(
      ZALO_SOCKET_EVENTS.conversationUpsert,
      (row: ZaloConversationListItemDto) => {
        handlersRef.current.onConversationUpsert?.(row);
      },
    );
    socket.on(ZALO_SOCKET_EVENTS.messageNew, (payload: ZaloMessageNewPayload) => {
      handlersRef.current.onMessageNew?.(payload);
    });
    socket.on(
      ZALO_SOCKET_EVENTS.messageUpdated,
      (payload: ZaloMessageUpdatedPayload) => {
        handlersRef.current.onMessageUpdated?.(payload);
      },
    );
    socket.on(
      ZALO_SOCKET_EVENTS.profileUpdated,
      (payload: ZaloProfileUpdatedPayload) => {
        handlersRef.current.onProfileUpdated?.(payload);
      },
    );

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      joinedRef.current = null;
    };
  }, []);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return;

    const prev = joinedRef.current;
    if (prev && prev !== selectedConversationId) {
      socket.emit(ZALO_SOCKET_EVENTS.leaveConversation, prev);
      joinedRef.current = null;
    }
    if (selectedConversationId && socket.connected) {
      socket.emit(ZALO_SOCKET_EVENTS.joinConversation, selectedConversationId);
      joinedRef.current = selectedConversationId;
    }
  }, [selectedConversationId]);

  return status;
}
