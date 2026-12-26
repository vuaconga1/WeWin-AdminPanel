"use client";

import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  ZALO_DESK_SOCKET_EVENTS,
  ZALO_DESK_SOCKET_PATH,
  type ZaloDeskAccountStatusPayload,
  type ZaloDeskConversationDto,
  type ZaloDeskConversationRemovedPayload,
  type ZaloDeskMessageNewPayload,
  type ZaloDeskTypingPayload,
} from "@/lib/zalo-desk/realtime-events";

export type ZaloDeskSocketStatus = "connecting" | "live" | "offline";

type Handlers = {
  onFriendChange?: () => void;
  onPollChange?: () => void;
  onAccountStatus?: (payload: ZaloDeskAccountStatusPayload) => void;
  onConversationUpsert?: (row: ZaloDeskConversationDto) => void;
  onConversationRemoved?: (payload: ZaloDeskConversationRemovedPayload) => void;
  onMessageNew?: (payload: ZaloDeskMessageNewPayload) => void;
  onTyping?: (payload: ZaloDeskTypingPayload) => void;
};

export function useZaloDeskSocket(
  selectedAccountId: string | null,
  selectedConversationId: string | null,
  handlers: Handlers,
): ZaloDeskSocketStatus {
  const [status, setStatus] = useState<ZaloDeskSocketStatus>("connecting");
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const accountRef = useRef(selectedAccountId);
  accountRef.current = selectedAccountId;
  const conversationRef = useRef(selectedConversationId);
  conversationRef.current = selectedConversationId;
  const socketRef = useRef<Socket | null>(null);
  const joinedAccountRef = useRef<string | null>(null);
  const joinedConvRef = useRef<string | null>(null);

  useEffect(() => {
    const socket = io({
      path: ZALO_DESK_SOCKET_PATH,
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
      const accountId = accountRef.current;
      if (accountId) {
        socket.emit(ZALO_DESK_SOCKET_EVENTS.joinAccount, accountId);
        joinedAccountRef.current = accountId;
      }
      const convId = conversationRef.current;
      if (convId) {
        socket.emit(ZALO_DESK_SOCKET_EVENTS.joinConversation, convId);
        joinedConvRef.current = convId;
      }
    });
    socket.on("disconnect", () => setStatus("offline"));
    socket.on("connect_error", () => {
      if (!socket.connected) setStatus("offline");
    });

    socket.on(
      ZALO_DESK_SOCKET_EVENTS.accountStatus,
      (payload: ZaloDeskAccountStatusPayload) => {
        handlersRef.current.onAccountStatus?.(payload);
      },
    );
    socket.on(
      ZALO_DESK_SOCKET_EVENTS.conversationUpsert,
      (row: ZaloDeskConversationDto) => {
        handlersRef.current.onConversationUpsert?.(row);
      },
    );
    socket.on(
      ZALO_DESK_SOCKET_EVENTS.conversationRemoved,
      (payload: ZaloDeskConversationRemovedPayload) => {
        handlersRef.current.onConversationRemoved?.(payload);
      },
    );
    socket.on(ZALO_DESK_SOCKET_EVENTS.friendChange, ({ accountId }: { accountId: string }) => {
      if (accountRef.current === accountId) handlersRef.current.onFriendChange?.();
    });
    socket.on(ZALO_DESK_SOCKET_EVENTS.pollChange, () => handlersRef.current.onPollChange?.());
    socket.on(
      ZALO_DESK_SOCKET_EVENTS.messageNew,
      (payload: ZaloDeskMessageNewPayload) => {
        handlersRef.current.onMessageNew?.(payload);
      },
    );
    socket.on(
      ZALO_DESK_SOCKET_EVENTS.typing,
      (payload: ZaloDeskTypingPayload) => {
        handlersRef.current.onTyping?.(payload);
      },
    );

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    const prev = joinedAccountRef.current;
    if (prev && prev !== selectedAccountId) {
      socket.emit(ZALO_DESK_SOCKET_EVENTS.leaveAccount, prev);
    }
    if (selectedAccountId) {
      socket.emit(ZALO_DESK_SOCKET_EVENTS.joinAccount, selectedAccountId);
    }
    joinedAccountRef.current = selectedAccountId;
  }, [selectedAccountId]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    const prev = joinedConvRef.current;
    if (prev && prev !== selectedConversationId) {
      socket.emit(ZALO_DESK_SOCKET_EVENTS.leaveConversation, prev);
    }
    if (selectedConversationId) {
      socket.emit(ZALO_DESK_SOCKET_EVENTS.joinConversation, selectedConversationId);
    }
    joinedConvRef.current = selectedConversationId;
  }, [selectedConversationId]);

  return status;
}
