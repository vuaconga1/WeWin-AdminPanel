import type { ProductId } from "@/lib/products";

export type NoticeSlice = {
  /** Open assigned tasks, or unseen new bug tickets. */
  work: number;
  /** Unread feature announcements, or unread Zalo (OA + Desk) messages. */
  news: number;
};

export type SidebarNotices = {
  workspace: NoticeSlice;
  tickets: NoticeSlice;
  /** Sum of OA + Desk conversation unreadCount (messaging-style). */
  zalo: NoticeSlice;
  /** Unread Zalo OA threads (for hub tab badge). */
  zaloOa: number;
  /** Unread Zalo Desk threads (for hub tab badge; 0 if no access). */
  zaloDesk: number;
  products: Partial<Record<ProductId, NoticeSlice>>;
};
