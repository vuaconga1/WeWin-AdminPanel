import type { ProductId } from "@/lib/products";

export type NoticeSlice = {
  /** Open assigned tasks, or bugs still in open/review. */
  work: number;
  /** Unread feature announcements. */
  news: number;
};

export type SidebarNotices = {
  workspace: NoticeSlice;
  tickets: NoticeSlice;
  products: Partial<Record<ProductId, NoticeSlice>>;
};
