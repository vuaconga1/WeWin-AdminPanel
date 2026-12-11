import type { ProductId } from "@/lib/products";

export type NoticeSlice = {
  /** Open assigned tasks, or unseen new bug tickets. */
  work: number;
  /** Unread feature announcements, or unread Zalo OA messages. */
  news: number;
};

export type SidebarNotices = {
  workspace: NoticeSlice;
  tickets: NoticeSlice;
  /** Sum of ZaloConversation.unreadCount (messaging-style). */
  zalo: NoticeSlice;
  products: Partial<Record<ProductId, NoticeSlice>>;
};
