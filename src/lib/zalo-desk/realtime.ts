import "server-only";
import type { Server as SocketServer } from "socket.io";
import {
  ZALO_DESK_ROOM_PANEL,
  ZALO_DESK_SOCKET_EVENTS,
  deskAccountRoom,
  deskConversationRoom,
  type ZaloDeskAccountStatusPayload,
  type ZaloDeskConversationRemovedPayload,
  type ZaloDeskMessageNewPayload,
  type ZaloDeskConversationDto,
} from "@/lib/zalo-desk/realtime-events";

declare global {
  // eslint-disable-next-line no-var
  var __wewinZaloDeskIo: SocketServer | undefined;
}

export function getZaloDeskIo(): SocketServer | null {
  return globalThis.__wewinZaloDeskIo ?? null;
}

export function publishDeskAccountStatus(payload: ZaloDeskAccountStatusPayload): void {
  const io = getZaloDeskIo();
  if (!io) return;
  io.to(ZALO_DESK_ROOM_PANEL).emit(ZALO_DESK_SOCKET_EVENTS.accountStatus, payload);
  io.to(deskAccountRoom(payload.account.id)).emit(
    ZALO_DESK_SOCKET_EVENTS.accountStatus,
    payload,
  );
}

export function publishDeskConversationUpsert(conversation: ZaloDeskConversationDto): void {
  const io = getZaloDeskIo();
  if (!io) return;
  io.to(ZALO_DESK_ROOM_PANEL).emit(ZALO_DESK_SOCKET_EVENTS.conversationUpsert, conversation);
  io.to(deskAccountRoom(conversation.accountId)).emit(
    ZALO_DESK_SOCKET_EVENTS.conversationUpsert,
    conversation,
  );
}

export function publishDeskConversationRemoved(
  payload: ZaloDeskConversationRemovedPayload,
): void {
  const io = getZaloDeskIo();
  if (!io) return;
  io.to(ZALO_DESK_ROOM_PANEL).emit(
    ZALO_DESK_SOCKET_EVENTS.conversationRemoved,
    payload,
  );
  io.to(deskAccountRoom(payload.accountId)).emit(
    ZALO_DESK_SOCKET_EVENTS.conversationRemoved,
    payload,
  );
}

export function publishDeskMessageNew(payload: ZaloDeskMessageNewPayload): void {
  const io = getZaloDeskIo();
  if (!io) return;
  io.to(ZALO_DESK_ROOM_PANEL).emit(ZALO_DESK_SOCKET_EVENTS.messageNew, payload);
  io.to(deskAccountRoom(payload.conversation.accountId)).emit(
    ZALO_DESK_SOCKET_EVENTS.messageNew,
    payload,
  );
  io.to(deskConversationRoom(payload.conversationId)).emit(
    ZALO_DESK_SOCKET_EVENTS.messageNew,
    payload,
  );
}
