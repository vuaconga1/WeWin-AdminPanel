/**
 * In-process Socket.IO publish helpers for Zalo inbox.
 * The Socket.IO server is attached in `server.mjs` onto `globalThis.__wewinZaloIo`.
 * Client code must only import from `@/lib/zalo/realtime-events`.
 */
import "server-only";
import type { Server as SocketServer } from "socket.io";
import {
  ZALO_ROOM_PANEL,
  ZALO_SOCKET_EVENTS,
  ZALO_SOCKET_PATH,
  zaloConversationRoom,
  type ZaloConversationListItemDto,
  type ZaloMessageNewPayload,
  type ZaloProfileUpdatedPayload,
} from "@/lib/zalo/realtime-events";

type GlobalZaloIo = typeof globalThis & {
  __wewinZaloIo?: SocketServer | null;
};

function getGlobalIo(): SocketServer | null {
  return (globalThis as GlobalZaloIo).__wewinZaloIo ?? null;
}

export function getZaloSocketPath(): string {
  return ZALO_SOCKET_PATH;
}

function warnMissingIo(event: string): void {
  if (process.env.NODE_ENV === "production") return;
  console.warn(
    `[zalo-realtime] skip ${event}: Socket.IO not attached (run via node server.mjs; webhook host must be this process)`,
  );
}

export function publishConversationUpsert(
  conversation: ZaloConversationListItemDto,
): void {
  const io = getGlobalIo();
  if (!io) {
    warnMissingIo(ZALO_SOCKET_EVENTS.conversationUpsert);
    return;
  }
  io.to(ZALO_ROOM_PANEL).emit(
    ZALO_SOCKET_EVENTS.conversationUpsert,
    conversation,
  );
}

export function publishMessageNew(payload: ZaloMessageNewPayload): void {
  const io = getGlobalIo();
  if (!io) {
    warnMissingIo(ZALO_SOCKET_EVENTS.messageNew);
    return;
  }
  io.to(ZALO_ROOM_PANEL).emit(ZALO_SOCKET_EVENTS.messageNew, payload);
  io.to(zaloConversationRoom(payload.conversationId)).emit(
    ZALO_SOCKET_EVENTS.messageNew,
    payload,
  );
}

export function publishProfileUpdated(
  payload: ZaloProfileUpdatedPayload,
): void {
  const io = getGlobalIo();
  if (!io) {
    warnMissingIo(ZALO_SOCKET_EVENTS.profileUpdated);
    return;
  }
  io.to(ZALO_ROOM_PANEL).emit(ZALO_SOCKET_EVENTS.profileUpdated, payload);
}
