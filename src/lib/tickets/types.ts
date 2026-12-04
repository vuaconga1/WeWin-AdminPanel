import type {
  TicketPriorityValue,
  TicketStatusValue,
} from "@/lib/tickets/constants";

/** JSON shapes returned by /api/tickets/* (client-safe). */

export type BugRow = {
  id: string;
  code: string;
  title: string;
  system: string;
  team: string;
  branch: string;
  reporterName: string;
  priority: TicketPriorityValue;
  status: TicketStatusValue;
  owner: string | null;
  hasPhoto: boolean;
  createdAt: string;
  updatedAt: string;
};

export type BugHistoryItem = {
  id: string;
  status: TicketStatusValue;
  owner: string | null;
  note: string;
  actorName: string;
  createdAt: string;
};

export type BugPhoto = { id: string };

export type BugDetail = BugRow & {
  description: string;
  resolution: string;
  photos: BugPhoto[];
  history: BugHistoryItem[];
};

export type BugList = {
  items: BugRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: { all: number } & Record<TicketStatusValue, number>;
};

export type FeatureItem = {
  id: string;
  title: string;
  system: string;
  version: string;
  effectiveDate: string;
  authorName: string;
  description: string;
  guide: string;
  url: string;
  createdAt: string;
  read: boolean;
};

export type FeatureList = {
  items: FeatureItem[];
  total: number;
  unread: number;
};

export type ArchiveMonth = { month: string; bugs: number; features: number };
