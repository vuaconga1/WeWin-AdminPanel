import "server-only";
import type { API } from "zca-js";
import { prisma } from "@/lib/db";
import { linkContent, type ParsedDeskMedia } from "@/lib/zalo-desk/media-parse";
import {
  isGenericLinkThumb,
  mergeDeskMessageMeta,
  parseDeskMessageMeta,
  type DeskMessageMeta,
} from "@/lib/zalo-desk/message-meta";

type Preview = { href: string; title: string; desc: string; src: string; thumb: string };

const POSITIVE_TTL_MS = 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 2 * 60 * 1000;

const cache = new Map<string, { at: number; ttl: number; value: Preview | null }>();
const inflight = new Map<string, Promise<Preview | null>>();

function httpsUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const url = value.trim();
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return "";
  return url;
}

function isDirectFile(url: string): boolean {
  return /\.(?:jpe?g|png|gif|webp|jxl|avif|bmp|mp4|webm|mov|m4v|pdf|zip)(?:$|[?#])/i.test(url)
    || /(?:^|\.)(?:zdn|zadn)\.vn\//i.test(url)
    || /video-stal|\.dlmd\.me\//i.test(url);
}

/** Zalo builds the sheet/article card with parseLink. Cache so a thread open does not refetch. */
export async function loadLinkPreview(api: API, link: string): Promise<Preview | null> {
  const key = link.trim();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value;
  const pending = inflight.get(key);
  if (pending) return pending;

  const run = (async (): Promise<Preview | null> => {
    try {
      const res = await Promise.race([
        api.parseLink(key),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
      const data = res && typeof res === "object" && "data" in res ? res.data : null;
      const href = httpsUrl(data?.href) || key;
      const title = typeof data?.title === "string" ? data.title.trim().slice(0, 300) : "";
      const desc = typeof data?.desc === "string" ? data.desc.trim().slice(0, 500) : "";
      const src = typeof data?.src === "string" ? data.src.trim().slice(0, 200) : "";
      const rawThumb = httpsUrl(data?.thumb);
      const thumb = rawThumb && !isGenericLinkThumb(rawThumb) ? rawThumb : "";
      if (!thumb && !title && !desc) {
        cache.set(key, { at: Date.now(), ttl: NEGATIVE_TTL_MS, value: null });
        return null;
      }
      const value = { href, title, desc, src, thumb };
      cache.set(key, { at: Date.now(), ttl: POSITIVE_TTL_MS, value });
      return value;
    } catch {
      cache.set(key, { at: Date.now(), ttl: NEGATIVE_TTL_MS, value: null });
      return null;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, run);
  return run;
}

function pageTarget(parsed: ParsedDeskMedia): string | null {
  if (parsed.mediaType && parsed.mediaType !== "link") return null;
  const fromMedia = parsed.mediaType === "link" ? httpsUrl(parsed.mediaUrl) : "";
  if (fromMedia) return fromMedia;
  const text = parsed.body.trim();
  return /^https?:\/\/\S+$/i.test(text) ? httpsUrl(text) : "";
}

/** Fill title + preview image for a link Zalo would render as a card. */
export async function enrichParsedLink(api: API, parsed: ParsedDeskMedia): Promise<ParsedDeskMedia> {
  const url = pageTarget(parsed);
  const realThumb = parsed.thumbUrl && !isGenericLinkThumb(parsed.thumbUrl) ? parsed.thumbUrl : "";
  if (!url || (realThumb && parsed.meta?.link?.title) || isDirectFile(url)) {
    if (!parsed.mediaType && url) return { ...parsed, mediaType: "link", mediaUrl: url };
    return parsed;
  }
  const preview = await loadLinkPreview(api, url);
  if (!preview) {
    return parsed.mediaType === "link" ? parsed : { ...parsed, mediaType: "link", mediaUrl: url };
  }
  const current = parsed.body.trim();
  const userText = !current || current === url || current === "[media]" ? "" : current;
  return {
    ...linkContent(preview.href || url, preview.title, userText || undefined, preview.thumb || undefined),
    meta: mergeDeskMessageMeta(parsed.meta, {
      link: {
        title: preview.title || undefined,
        description: preview.desc || undefined,
        src: preview.src || undefined,
      },
    }) ?? parsed.meta,
  };
}

type StoredLink = {
  id: string;
  body: string;
  mediaType: string | null;
  mediaUrl: string | null;
  thumbUrl: string | null;
  meta?: unknown;
};

function linkMetaOf(row: StoredLink): DeskMessageMeta | null {
  return parseDeskMessageMeta(row.meta);
}

/** Persist previews for the links on the open page. Bounded so one thread cannot fan out. */
export async function applyLinkPreviews(api: API, rows: StoredLink[]): Promise<void> {
  const jobs = rows.filter((row) => {
    if (row.mediaType && row.mediaType !== "link") return false;
    const url = row.mediaType === "link" ? httpsUrl(row.mediaUrl) : httpsUrl(row.body.trim());
    if (!url || isDirectFile(url) || !(row.mediaType === "link" || row.body.trim() === url)) return false;
    const meta = linkMetaOf(row);
    const missingPreview = !meta?.link?.title && !meta?.link?.description;
    const genericThumb = isGenericLinkThumb(row.thumbUrl);
    return missingPreview || genericThumb || !row.thumbUrl;
  }).slice(0, 8);
  let cursor = 0;
  async function worker() {
    while (cursor < jobs.length) {
      const row = jobs[cursor++];
      if (!row) return;
      const url = (row.mediaType === "link" ? httpsUrl(row.mediaUrl) : httpsUrl(row.body.trim()));
      if (!url) continue;
      const preview = await loadLinkPreview(api, url);
      if (!preview?.thumb && !preview?.title && !preview?.desc) continue;
      const next = linkContent(preview.href || url, preview.title, undefined, preview.thumb || undefined);
      const thumbUrl = next.thumbUrl ?? null;
      const meta = mergeDeskMessageMeta(linkMetaOf(row), {
        link: {
          title: preview.title || undefined,
          description: preview.desc || undefined,
          src: preview.src || undefined,
        },
      });
      if (
        thumbUrl === row.thumbUrl &&
        row.mediaType === "link" &&
        row.mediaUrl === (next.mediaUrl || row.mediaUrl) &&
        linkMetaOf(row)?.link?.title === meta?.link?.title &&
        linkMetaOf(row)?.link?.description === meta?.link?.description
      ) {
        continue;
      }
      const updated = await prisma.zaloDeskMessage.updateMany({
        where: { id: row.id, body: row.body },
        data: {
          mediaType: "link",
          mediaUrl: next.mediaUrl || row.mediaUrl,
          thumbUrl,
          meta: meta ?? undefined,
        },
      });
      if (!updated.count) continue;
      row.mediaType = "link";
      row.mediaUrl = next.mediaUrl || row.mediaUrl;
      row.thumbUrl = thumbUrl;
      row.meta = meta;
    }
  }
  const workers = Math.min(3, jobs.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
}
