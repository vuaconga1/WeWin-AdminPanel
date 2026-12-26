/** Shared Socket.IO path + event names for Zalo Desk (client-safe). */

import type { DeskOperatorDto } from "@/lib/zalo-desk/operator-appearance";
import type { DeskMessageMeta, DeskReactionDto } from "@/lib/zalo-desk/message-meta";

export const ZALO_DESK_SOCKET_PATH = "/api/zalo-desk/realtime";

export const ZALO_DESK_ROOM_PANEL = "panel:zalo-desk";

export function deskAccountRoom(accountId: string): string {
  return `account:${accountId}`;
}

export function deskConversationRoom(id: string): string {
  return `conversation:${id}`;
}

export const ZALO_DESK_SOCKET_EVENTS = {
  accountStatus: "account:status",
  conversationUpsert: "conversation:upsert",
  conversationRemoved: "conversation:removed",
  messageNew: "message:new",
  typing: "typing",
  pollChange: "poll:change",
  friendChange: "friend:change",
  joinConversation: "conversation:join",
  leaveConversation: "conversation:leave",
  joinAccount: "account:join",
  leaveAccount: "account:leave",
} as const;

export type ZaloDeskConversationRemovedPayload = {
  accountId: string;
  conversationId: string;
  /** Surviving conversation after a phone-sync remap merge, if any. */
  mergedIntoId?: string | null;
};

export type ZaloDeskAccountDto = {
  id: string;
  label: string;
  displayName: string | null;
  zaloOwnId: string | null;
  avatarUrl: string | null;
  status: "PENDING_QR" | "CONNECTED" | "DISCONNECTED" | "ERROR";
  lastError: string | null;
  /** ISO time when first-login ~30d history finished; null = not synced yet. */
  historySyncedAt: string | null;
  /** ISO time of last connect catch-up finish (every connect). */
  lastCatchUpAt: string | null;
  /** Messages inserted during the last catch-up run. */
  lastCatchUpInserted: number | null;
  /** True while preload/old_messages catch-up is in flight for this nick. */
  historyCatchUpRunning?: boolean;
  /** ISO time of the last successful phone backup import. */
  lastPhoneSyncAt: string | null;
  /** Rows inserted by the last phone backup import. */
  lastPhoneSyncInserted: number | null;
  /** Ephemeral phone-backup phase. Omitted when idle. */
  phoneSyncPhase?:
    | "awaiting_confirm"
    | "packaging"
    | "importing"
    | "done"
    | "declined"
    | "error";
  /** Short Vietnamese status for the phone-backup banner. */
  phoneSyncDetail?: string | null;
  /** Rows inserted by the in-flight or just-finished phone backup. */
  phoneSyncInserted?: number | null;
  phoneSyncUpdated?: number | null;
  updatedAt: string;
};

export type ZaloDeskConversationDto = {
  id: string;
  accountId: string;
  threadId: string;
  threadType: "USER" | "GROUP";
  title: string;
  nickname?: string | null;
  avatarUrl: string | null;
  preview: string;
  previewAuthor?: string | null;
  updatedAt: string;
  unread: number;
  unresolved: boolean;
  /** Synced from Zalo pin list (getPinConversations) — not persisted in Desk DB. */
  pinned?: boolean;
  /**
   * Up to 4 member face URLs for Zalo-like collage when the group has no
   * official avatar. Ephemeral (from live API / info) — not a DB column.
   */
  memberAvatarSample?: string[];
  peerSeenMsgId?: string | null;
  peerDeliveredMsgId?: string | null;
  /** Contact phone when Desk already knows it. Used by conversation search. */
  phone?: string | null;
};

export type ZaloDeskMessageDto = {
  id: string;
  conversationId: string;
  direction: "IN" | "OUT";
  fromId: string;
  fromName: string;
  operator?: DeskOperatorDto;
  body: string;
  mediaUrl: string | null;
  mediaType: string | null;
  /** Card preview image. For contacts this is the QR image supplied by Zalo. */
  thumbUrl: string | null;
  sentAt: string;
  /** Zalo global msg id — required for react / delete / quote / pin. */
  zaloMsgId: string | null;
  /** Zalo client msg id — required for react / delete / quote / pin. */
  cliMsgId: string | null;
  meta?: DeskMessageMeta | null;
  recalled?: boolean;
  reactions?: DeskReactionDto[];
};

export type ZaloDeskTypingPayload = {
  accountId: string;
  conversationId: string;
  threadId: string;
  fromId: string;
  fromName: string;
};

export type ZaloDeskMessageNewPayload = {
  conversationId: string;
  message: ZaloDeskMessageDto;
  conversation: ZaloDeskConversationDto;
};

export type ZaloDeskAccountStatusPayload = {
  account: ZaloDeskAccountDto;
  qrImageBase64?: string | null;
};
