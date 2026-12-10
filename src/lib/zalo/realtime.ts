/**
 * In-process Socket.IO hub for Zalo inbox push.
 * Client code must only import from `@/lib/zalo/realtime-events`.
 */
import type { Server as SocketServer, Socket } from "socket.io";
import { parse as parseCookie } from "cookie";
import { COOKIE_NAME, decodeSession } from "@/lib/session";
import { isPanelRole } from "@/lib/roles";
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

function setGlobalIo(io: SocketServer | null): void {
  (globalThis as GlobalZaloIo).__wewinZaloIo = io;
}

function authenticateSocket(socket: Socket, next: (err?: Error) => void): void {
  try {
    const raw = socket.request.headers.cookie || "";
    const cookies = parseCookie(raw);
    const token = cookies[COOKIE_NAME];
    if (!token) {
      next(new Error("UNAUTHORIZED"));
      return;
    }
    const user = decodeSession(token);
    if (!user || !isPanelRole(user.role)) {
      next(new Error("UNAUTHORIZED"));
      return;
    }
    socket.data.user = user;
    next();
  } catch {
    next(new Error("UNAUTHORIZED"));
  }
}

/** Attach Socket.IO auth + rooms. Call once from custom Node server. */
export function attachZaloRealtime(io: SocketServer): void {
  setGlobalIo(io);

  io.use(authenticateSocket);

  io.on("connection", (socket) => {
    void socket.join(ZALO_ROOM_PANEL);

    socket.on(ZALO_SOCKET_EVENTS.joinConversation, (conversationId: unknown) => {
      if (typeof conversationId !== "string" || !conversationId.trim()) return;
      const id = conversationId.trim().slice(0, 64);
      void socket.join(zaloConversationRoom(id));
    });

    socket.on(ZALO_SOCKET_EVENTS.leaveConversation, (conversationId: unknown) => {
      if (typeof conversationId !== "string" || !conversationId.trim()) return;
      const id = conversationId.trim().slice(0, 64);
      void socket.leave(zaloConversationRoom(id));
    });
  });
}

export function getZaloSocketPath(): string {
  return ZALO_SOCKET_PATH;
}

export function publishConversationUpsert(
  conversation: ZaloConversationListItemDto,
): void {
  const io = getGlobalIo();
  if (!io) return;
  io.to(ZALO_ROOM_PANEL).emit(
    ZALO_SOCKET_EVENTS.conversationUpsert,
    conversation,
  );
}

export function publishMessageNew(payload: ZaloMessageNewPayload): void {
  const io = getGlobalIo();
  if (!io) return;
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
  if (!io) return;
  io.to(ZALO_ROOM_PANEL).emit(ZALO_SOCKET_EVENTS.profileUpdated, payload);
}
