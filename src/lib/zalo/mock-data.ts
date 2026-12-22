/** Zalo OA UI model. Conversations come from API later — keep inbox empty for now. */

export type ZaloOaId = "oa-wewin-shared";

export type ZaloOaBranch = "NTL" | "XVNT" | "ALL";

export type ZaloOaAccount = {
  id: ZaloOaId;
  label: string;
  shortLabel: string;
  branch: ZaloOaBranch;
  /** Official Account display name */
  oaName: string;
  /** Zalo OA numeric id (shared NTL + XVNT) */
  externalOaId: string;
  connected: boolean;
  unread: number;
};

export type ZaloMessageRole = "customer" | "agent" | "system";

export type ZaloMessage = {
  id: string;
  role: ZaloMessageRole;
  text: string;
  at: string;
  agentName?: string;
  mediaType?: string | null;
  mediaUrl?: string | null;
  mediaName?: string | null;
  mediaSize?: number | null;
  zaloMsgId?: string | null;
  quoteZaloMsgId?: string | null;
  quotePreview?: string | null;
  reactions?: { icon: string; from: string; at: string }[];
  payload?: Record<string, unknown> | null;
  deliveredAt?: string | null;
  seenAt?: string | null;
};

export type ZaloConversation = {
  id: string;
  oaId: ZaloOaId | string;
  /** Zalo user_id (OA-scoped). */
  userId?: string;
  customerName: string;
  avatarUrl?: string | null;
  preview: string;
  updatedAt: string;
  unread: number;
  tags: string[];
  phone?: string;
  messages: ZaloMessage[];
};

/** One OA shared by both branches — external id filled from env on the page. */
export const ZALO_OA_ACCOUNTS: ZaloOaAccount[] = [
  {
    id: "oa-wewin-shared",
    label: "OA WeWIN",
    shortLabel: "WeWIN",
    branch: "ALL",
    oaName: "WeWIN Education",
    externalOaId: "",
    connected: false,
    unread: 0,
  },
];

/** No mock inbox — wait for Zalo webhook / OA API. */
export const ZALO_CONVERSATIONS: ZaloConversation[] = [];

export function isZaloOaId(value: string | null | undefined): value is ZaloOaId {
  return value === "oa-wewin-shared";
}
