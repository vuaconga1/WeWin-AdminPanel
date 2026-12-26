import "server-only";
import type { Server as SocketServer } from "socket.io";
import { listDeskAccountUserIds } from "@/lib/zalo-desk/access";
import {
  ZALO_DESK_SOCKET_EVENTS,
  type ZaloDeskAccountStatusPayload,
  type ZaloDeskConversationRemovedPayload,
  type ZaloDeskMessageNewPayload,
  type ZaloDeskConversationDto,
  type ZaloDeskTypingPayload,
} from "@/lib/zalo-desk/realtime-events";

declare global {
  // eslint-disable-next-line no-var
  var __wewinZaloDeskIo: SocketServer | undefined;
}

export function getZaloDeskIo(): SocketServer | null {
  return globalThis.__wewinZaloDeskIo ?? null;
}

/** Recheck campus on delivery, including sockets opened before an account edit. */
async function publishForAccount(accountId: string, event: string, payloads: readonly unknown[]): Promise<void> {
  const io = getZaloDeskIo();
  if (!io) return;
  const sockets = await io.fetchSockets();
  const ids = [...new Set(sockets.flatMap(socket => socket.data.user ? [socket.data.user.id as string] : []))];
  const allowed = new Set(await listDeskAccountUserIds(accountId, ids));
  for (const socket of sockets) {
    const user = socket.data.user;
    if (user && allowed.has(user.id)) {
      for (const payload of payloads) socket.emit(event, payload);
    }
  }
}

function publish(accountId: string, event: string, payload: unknown): void {
  void publishForAccount(accountId, event, [payload]).catch((error) => {
    console.error("[zalo-desk/realtime] delivery failed", error);
  });
}

export function publishDeskAccountStatus(payload: ZaloDeskAccountStatusPayload): void {
  publish(payload.account.id, ZALO_DESK_SOCKET_EVENTS.accountStatus, payload);
}

export function publishDeskConversationUpsert(conversation: ZaloDeskConversationDto): void {
  publish(conversation.accountId, ZALO_DESK_SOCKET_EVENTS.conversationUpsert, conversation);
}

export async function publishDeskAliasUpdates(accountId: string, rows: ZaloDeskConversationDto[]) {
  if (!rows.length) return;
  await publishForAccount(accountId, ZALO_DESK_SOCKET_EVENTS.conversationUpsert, rows.filter(row => row.accountId === accountId))
    .catch(() => console.warn("[zalo-desk] alias delivery failed"));
}

export function publishDeskConversationRemoved(payload: ZaloDeskConversationRemovedPayload): void {
  publish(payload.accountId, ZALO_DESK_SOCKET_EVENTS.conversationRemoved, payload);
}

export function publishDeskMessageNew(payload: ZaloDeskMessageNewPayload): void {
  publish(payload.conversation.accountId, ZALO_DESK_SOCKET_EVENTS.messageNew, payload);
}

export function publishDeskFriendChange(accountId: string) {
  publish(accountId, ZALO_DESK_SOCKET_EVENTS.friendChange, { accountId });
}

export function publishDeskPollChange(accountId: string): void {
  publish(accountId, ZALO_DESK_SOCKET_EVENTS.pollChange, undefined);
}

export function publishDeskTyping(payload: ZaloDeskTypingPayload): void {
  publish(payload.accountId, ZALO_DESK_SOCKET_EVENTS.typing, payload);
}
