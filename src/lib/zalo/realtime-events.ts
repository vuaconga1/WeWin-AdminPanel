/** Shared Socket.IO event names + lean DTOs (safe for client). */

/** Avoid path segment `socket.io` — many ad blockers 404 it in the browser. */
export const ZALO_SOCKET_PATH = "/api/zalo/realtime";

export const ZALO_ROOM_PANEL = "panel:zalo";

export function zaloConversationRoom(id: string): string {
  return `conversation:${id}`;
}

export const ZALO_SOCKET_EVENTS = {
  conversationUpsert: "conversation:upsert",
  messageNew: "message:new",
  profileUpdated: "profile:updated",
  joinConversation: "conversation:join",
  leaveConversation: "conversation:leave",
} as const;

export type ZaloConversationListItemDto = {
  id: string;
  oaId: string;
  userId: string;
  customerName: string;
  avatarUrl: string | null;
  preview: string;
  updatedAt: string;
  unread: number;
};

export type ZaloThreadMessageDto = {
  id: string;
  role: "customer" | "agent" | "system";
  text: string;
  at: string;
  agentName?: string;
  mediaType?: string | null;
  mediaUrl?: string | null;
};

export type ZaloMessageNewPayload = {
  conversationId: string;
  message: ZaloThreadMessageDto;
  conversation: ZaloConversationListItemDto;
};

export type ZaloProfileUpdatedPayload = {
  conversationId: string;
  customerName: string;
  avatarUrl: string | null;
};
