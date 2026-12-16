import "server-only";
import type { API } from "zca-js";
import { isWeakOrGarbageDeskBody } from "./message-body";
import { linkContent } from "./media-parse";

type Page = Awaited<ReturnType<API["getConversationMedia"]>>;
type Kind = "media" | "link" | "file";
type RawItem = Page["items"][number];

function idText(value: unknown) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  return /^[1-9]\d*$/.test(String(value)) ? String(value) : null;
}

function firstUrl(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && /^https?:\/\/[^\s<>"]+$/i.test(value.trim()) && URL.canParse(value)) {
      return value.trim();
    }
  }
  return null;
}

export function normalizeStoreItem(item: RawItem, kind: Kind) {
  const time = Number(item.created_time ?? item.createdTime ?? item.ts);
  const date = new Date(time < 1e11 ? time * 1000 : time);
  const sentAt = time > 0 && Number.isFinite(date.getTime()) ? date : null;
  const thumbUrl = firstUrl(item.thumb_url, item.previewThumb, item.thumb, item.thumbUrl);
  const videoUrl = kind === "media" ? firstUrl(item.videoUrl, item.video_url) : null;
  const src = videoUrl || firstUrl(item.src_url, item.srcUrl, item.url, item.href, item.link,
    item.file_url, item.fileUrl, item.videoUrl, item.hdUrl);
  const video = Boolean(videoUrl) || /video/i.test(item.type) || /\.(mp4|mov|m4v|webm)([?#]|$)/i.test(src ?? "") ||
    (Number(item.sub_type) === 2 && !/\.(png|jpg|jpeg|gif|webp|jxl|avif)([?#]|$)/i.test(src ?? ""));
  const mediaType = kind === "media" ? video ? "video" : "image" : kind;
  const url = src || (mediaType === "image" ? thumbUrl : null);
  const title = [item.caption, item.title, item.file_name, item.fileName, item.name, item.description, item.msg]
    .find((t): t is string => typeof t === "string" && Boolean(t.trim()))?.trim().slice(0, 8000) ?? "";
  const body = mediaType === "link" && url ? linkContent(url, title, item.msg).body
    : title || (mediaType === "file" ? "[File]" : video ? "[Video]" : "[Image]");
  return {
    id: String(item.id ?? item.global_msg_id ?? item.client_msg_id ?? url),
    globalId: idText(item.global_msg_id ?? item.globalMsgId ?? item.msgId),
    clientId: idText(item.client_msg_id ?? item.clientMsgId ?? item.cliMsgId),
    owner: idText(item.owner_id ?? item.ownerId),
    sentAt, url, thumbUrl, mediaType, title, body,
    fileSize: Number(item.file_size) || null,
  };
}

export type StoreAttachment = ReturnType<typeof normalizeStoreItem>;
type LocalMessage = {
  zaloMsgId: string | null;
  cliMsgId: string | null;
  sentAt: Date;
  fromId: string;
  body: string;
  mediaType: string | null;
  mediaUrl: string | null;
};

// Match only inside the authorized group. Never guess by list position or nearest time.
export function findStoreAttachment(row: LocalMessage, items: StoreAttachment[]) {
  const candidates = items.filter(item => item.url && (
    (row.zaloMsgId && item.globalId === row.zaloMsgId) ||
    (row.cliMsgId && item.clientId === row.cliMsgId &&
      !(item.globalId && row.zaloMsgId && item.globalId !== row.zaloMsgId))
  ));
  if (candidates.length) return candidates.length === 1 ? candidates[0] : null;
  if (row.mediaUrl || !isWeakOrGarbageDeskBody(row.body)) return null;
  const exact = items.filter(item => item.url && item.owner === row.fromId &&
    item.sentAt?.getTime() === row.sentAt.getTime() &&
    !(item.clientId && row.cliMsgId && item.clientId !== row.cliMsgId) &&
    !(item.globalId && row.zaloMsgId && item.globalId !== row.zaloMsgId));
  return exact.length === 1 ? exact[0] : null;
}

export function storePatch(row: LocalMessage, item: StoreAttachment) {
  if (!item.url) return null;
  const weak = isWeakOrGarbageDeskBody(row.body);
  const body = item.mediaType === "link"
    ? weak ? item.body : linkContent(item.url, item.title, row.body).body
    : weak ? item.body : row.body;
  return {
    mediaUrl: item.url,
    mediaType: item.mediaType,
    body: body.slice(0, 8000),
    ...(item.globalId && !row.zaloMsgId ? { zaloMsgId: item.globalId } : {}),
    ...(item.clientId && !row.cliMsgId ? { cliMsgId: item.clientId } : {}),
  };
}

// The thread, sidebar and soft refresh share requests within one live login.
type CachedPage = { until: number; pending: Promise<Page | null> };
const pages = new WeakMap<API, Map<string, CachedPage>>();

export function fetchStorePage(api: API, groupId: string, mediaType: Kind, limit = 50, lastId?: string | number) {
  let cache = pages.get(api);
  if (!cache) {
    cache = new Map();
    pages.set(api, cache);
  }
  const key = JSON.stringify([groupId, mediaType, limit, lastId]);
  const cached = cache.get(key);
  if (cached && cached.until > Date.now()) return cached.pending;
  const pending = (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let page: Page | null = null;
    try {
      const load = async () => {
        page = await api.getConversationMedia({ groupId, mediaType, limit, lastId }).catch(() => null);
        if (page?.isLimitPermission || lastId != null || mediaType !== "media") return page;
        const preview = typeof api.getMediaStorePreview === "function"
          ? await api.getMediaStorePreview(groupId, limit).catch(() => []) : [];
        if (!Array.isArray(preview) || !preview.length) return page;
        const items = new Map<string, RawItem>();
        for (const item of [...preview, ...(page?.items ?? [])]) {
          if (/file|link/i.test(item.type)) continue;
          items.set(String(item.global_msg_id || item.client_msg_id || item.id), item);
        }
        return { items: [...items.values()], has_more: page?.has_more ?? 0,
          last_id: page?.last_id ?? 0, isLimitPermission: false };
      };
      return await Promise.race([
        load(),
        new Promise<Page | null>(resolve => { timer = setTimeout(() => resolve(page), 3500); }),
      ]);
    } catch {
      return page;
    } finally {
      clearTimeout(timer);
    }
  })();
  if (cache.size >= 96) cache.delete(cache.keys().next().value!);
  cache.set(key, { pending, until: Date.now() + 30_000 });
  return pending;
}

export async function groupAttachments(api: API, groupId: string, oldest?: Date) {
  const lists = await Promise.all((["media", "file", "link"] as const).map(async kind => {
    const items: StoreAttachment[] = [];
    const started = Date.now();
    let cursor: number | string | undefined;
    for (let page = 0; page < 4; page++) {
      const result = await fetchStorePage(api, groupId, kind, 50, cursor);
      if (!result || !Array.isArray(result.items) || !result.items.length) break;
      for (const raw of result.items) {
        if (raw.group_id && String(raw.group_id).replace(/^g/, "") !== groupId.replace(/^g/, "")) continue;
        const item = normalizeStoreItem(raw, kind);
        if (item.url) items.push(item);
      }
      if (Date.now() - started > 1200 || !oldest || !Number(result.has_more) || !result.last_id || cursor === result.last_id ||
          items.some(item => item.sentAt && item.sentAt <= oldest)) break;
      cursor = result.last_id;
    }
    return items;
  }));
  return [...new Map(lists.flat().map(item => [item.mediaType + ":" + item.id, item])).values()];
}
