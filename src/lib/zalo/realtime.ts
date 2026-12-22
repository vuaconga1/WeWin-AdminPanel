/**
 * In-process Socket.IO publish helpers for Zalo inbox.
 * The Socket.IO server is attached in `server.mjs` onto `globalThis.__wewinZaloIo`.
 * Client code must only import from `@/lib/zalo/realtime-events`.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { effectivePages } from "@/lib/page-access";
import type { Server as SocketServer } from "socket.io";
import {
  ZALO_SOCKET_EVENTS,
  ZALO_SOCKET_PATH,
  type ZaloConversationListItemDto,
  type ZaloMessageNewPayload,
  type ZaloMessageUpdatedPayload,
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

/** Existing sockets lose chat delivery as soon as their page permission is revoked. */
async function deliver(event: string, payload: unknown) {
  const io = getGlobalIo();
  if (!io) return;
  const sockets = await io.fetchSockets();
  const ids = [...new Set(sockets.flatMap(socket => socket.data.user ? [socket.data.user.id as string] : []))];
  if (!ids.length) return;
  const users = await prisma.adminUser.findMany({
    where: { id: { in: ids } }, take: ids.length,
    select: { id: true, role: true, hiddenPages: true, grantedPages: true },
  });
  const allowed = new Set(users.filter(user => effectivePages(user).includes("zalo.oa")).map(user => user.id));
  for (const socket of sockets) {
    if (allowed.has(socket.data.user?.id)) socket.emit(event, payload);
  }
}

function publish(event: string, payload: unknown) {
  void deliver(event, payload).catch(error => console.error("[zalo-realtime] delivery failed", error));
}

export function publishConversationUpsert(
  conversation: ZaloConversationListItemDto,
): void {
  const io = getGlobalIo();
  if (!io) {
    warnMissingIo(ZALO_SOCKET_EVENTS.conversationUpsert);
    return;
  }
  publish(ZALO_SOCKET_EVENTS.conversationUpsert, conversation);
}

export function publishMessageNew(payload: ZaloMessageNewPayload): void {
  const io = getGlobalIo();
  if (!io) {
    warnMissingIo(ZALO_SOCKET_EVENTS.messageNew);
    return;
  }
  publish(ZALO_SOCKET_EVENTS.messageNew, payload);
}

export function publishMessageUpdated(
  payload: ZaloMessageUpdatedPayload,
): void {
  const io = getGlobalIo();
  if (!io) {
    warnMissingIo(ZALO_SOCKET_EVENTS.messageUpdated);
    return;
  }
  publish(ZALO_SOCKET_EVENTS.messageUpdated, payload);
}

export function publishProfileUpdated(
  payload: ZaloProfileUpdatedPayload,
): void {
  const io = getGlobalIo();
  if (!io) {
    warnMissingIo(ZALO_SOCKET_EVENTS.profileUpdated);
    return;
  }
  publish(ZALO_SOCKET_EVENTS.profileUpdated, payload);
}
