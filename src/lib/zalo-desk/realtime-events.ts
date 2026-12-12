/** Shared Socket.IO path + event names for Zalo Desk (client-safe). */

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
  messageNew: "message:new",
  joinConversation: "conversation:join",
  leaveConversation: "conversation:leave",
  joinAccount: "account:join",
  leaveAccount: "account:leave",
} as const;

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
  updatedAt: string;
};

export type ZaloDeskConversationDto = {
  id: string;
  accountId: string;
  threadId: string;
  threadType: "USER" | "GROUP";
  title: string;
  avatarUrl: string | null;
  preview: string;
  updatedAt: string;
  unread: number;
  /** Synced from Zalo pin list (getPinConversations) — not persisted in Desk DB. */
  pinned?: boolean;
  /**
   * Up to 4 member face URLs for Zalo-like collage when the group has no
   * official avatar. Ephemeral (from live API / info) — not a DB column.
   */
  memberAvatarSample?: string[];
};

export type ZaloDeskMessageDto = {
  id: string;
  conversationId: string;
  direction: "IN" | "OUT";
  fromId: string;
  fromName: string;
  body: string;
  mediaUrl: string | null;
  mediaType: string | null;
  sentAt: string;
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
