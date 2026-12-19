/** Client cache for Desk sticker keywords and search hits. */

import { cachedFetch } from "@/lib/client-cache";
import type { DeskSticker } from "@/components/zalo-desk/desk-sticker-panel";

const KEYWORD_TTL_MS = 30 * 60 * 1000;
const SEARCH_TTL_MS = 10 * 60 * 1000;
const SEARCH_CACHE_MAX = 80;

type SearchCacheEntry = { at: number; stickers: DeskSticker[] };

const searchCache = new Map<string, SearchCacheEntry>();
const searchInflight = new Map<string, Promise<DeskSticker[]>>();

function searchKey(accountId: string, keyword: string, take: number): string {
  return `${accountId}:${take}:${keyword}`;
}

function readSearchCache(key: string): DeskSticker[] | null {
  const hit = searchCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > SEARCH_TTL_MS) {
    searchCache.delete(key);
    return null;
  }
  searchCache.delete(key);
  searchCache.set(key, hit);
  return hit.stickers;
}

function writeSearchCache(key: string, stickers: DeskSticker[]) {
  searchCache.delete(key);
  if (searchCache.size >= SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value;
    if (oldest) searchCache.delete(oldest);
  }
  searchCache.set(key, { at: Date.now(), stickers });
}

export function peekStickerSearch(
  accountId: string,
  keyword: string,
  take: number,
): DeskSticker[] | null {
  return readSearchCache(searchKey(accountId, keyword, take));
}

export async function loadDeskStickerKeywords(accountId: string): Promise<string[]> {
  return cachedFetch(
    `zalo-desk:sticker-kw:${accountId}`,
    async () => {
      const res = await fetch(
        `/api/zalo-desk/stickers?accountId=${encodeURIComponent(accountId)}&keywords=1`,
        { credentials: "include" },
      );
      const data = (await res.json()) as { keywords?: unknown };
      if (!res.ok || !Array.isArray(data.keywords)) {
        throw new Error("KEYWORDS_FAILED");
      }
      return data.keywords
        .filter((item): item is string => typeof item === "string")
        .slice(0, 4000);
    },
    KEYWORD_TTL_MS,
  );
}

export async function searchDeskStickerHits(
  accountId: string,
  keyword: string,
  take: number,
): Promise<DeskSticker[]> {
  const key = searchKey(accountId, keyword, take);
  const cached = readSearchCache(key);
  if (cached) return cached;

  const pending = searchInflight.get(key);
  if (pending) return pending;

  const job = fetch(
    `/api/zalo-desk/stickers?accountId=${encodeURIComponent(accountId)}&q=${encodeURIComponent(keyword)}&take=${take}`,
    { credentials: "include" },
  )
    .then(async (res) => {
      const data = (await res.json()) as { stickers?: DeskSticker[] };
      if (!res.ok) throw new Error("STICKER_SEARCH_FAILED");
      const stickers = Array.isArray(data.stickers) ? data.stickers.slice(0, take) : [];
      writeSearchCache(key, stickers);
      return stickers;
    })
    .finally(() => {
      if (searchInflight.get(key) === job) searchInflight.delete(key);
    });

  searchInflight.set(key, job);
  return job;
}
