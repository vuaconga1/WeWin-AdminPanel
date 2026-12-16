import "server-only";

import type { API } from "zca-js";
import { stickerCdnUrl } from "@/lib/zalo-desk/media-parse";

export type StickerCategoryDto = {
  id: number;
  name: string;
  iconUrl: string;
  total: number;
};

export type StickerItemDto = {
  id: number;
  cateId: number;
  type: number;
  text: string;
  thumbUrl: string;
};

/** Safety cap so one pack cannot blow the JSON response. Zalo packs are far smaller. */
const MAX_PACK = 240;
const CATALOG_TTL_MS = 30 * 60 * 1000;
const EMPTY_TTL_MS = 60 * 1000;
const MAX_PACK_CACHE = 48;
const MAX_OWNED_LOOKUP = 40;

type Timed<T> = { at: number; value: T };

type StickerCacheState = {
  catalog: Map<string, Timed<StickerCategoryDto[]>>;
  packs: Map<string, Timed<StickerItemDto[]>>;
  catalogInflight: Map<string, Promise<StickerCategoryDto[]>>;
  packInflight: Map<string, Promise<StickerItemDto[]>>;
};

declare global {
  // eslint-disable-next-line no-var
  var __zaloDeskStickerCache: StickerCacheState | undefined;
}

function cacheState(): StickerCacheState {
  if (!globalThis.__zaloDeskStickerCache) {
    globalThis.__zaloDeskStickerCache = {
      catalog: new Map(),
      packs: new Map(),
      catalogInflight: new Map(),
      packInflight: new Map(),
    };
  }
  return globalThis.__zaloDeskStickerCache;
}

function fresh<T>(entry: Timed<T> | undefined, ttl: number): T | null {
  if (!entry) return null;
  if (Date.now() - entry.at > ttl) return null;
  return entry.value;
}

function unwrap(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return raw;
  try {
    return unwrap(JSON.parse(trimmed) as unknown);
  } catch {
    return raw;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function pickPositive(...vals: unknown[]): number | null {
  for (const value of vals) {
    const n =
      typeof value === "number"
        ? value
        : typeof value === "string" && /^-?\d+$/.test(value.trim())
          ? Number(value.trim())
          : NaN;
    if (Number.isInteger(n) && n > 0 && n < 2_000_000_000) return n;
  }
  return null;
}

function pickNonNegative(...vals: unknown[]): number | null {
  for (const value of vals) {
    const n =
      typeof value === "number"
        ? value
        : typeof value === "string" && /^-?\d+$/.test(value.trim())
          ? Number(value.trim())
          : NaN;
    if (Number.isInteger(n) && n >= 0 && n < 2_000_000_000) return n;
  }
  return null;
}

function httpsUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!/^https:\/\/[^\s<>"\x00-\x1f]+$/i.test(trimmed)) return "";
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

const LIST_KEYS = [
  "categories",
  "cate_list",
  "cateList",
  "stickers",
  "sticker_list",
  "stickerList",
  "list",
  "data",
] as const;

function collectList(raw: unknown, depth = 0): unknown[] {
  const data = unwrap(raw);
  if (Array.isArray(data)) return data;
  if (depth > 4) return [];
  const rec = asRecord(data);
  if (!rec) return [];
  for (const key of LIST_KEYS) {
    if (!(key in rec)) continue;
    const child = unwrap(rec[key]);
    if (Array.isArray(child)) return child;
    const nested = collectList(child, depth + 1);
    if (nested.length > 0) return nested;
  }
  return [];
}

function parseCategory(raw: unknown): StickerCategoryDto | null {
  const rec = asRecord(unwrap(raw));
  if (!rec) return null;
  const id = pickPositive(rec.id, rec.cate_id, rec.cateId, rec.cid);
  if (!id) return null;
  const nameRaw = rec.name ?? rec.cate_name ?? rec.cateName ?? rec.title ?? "";
  const name = typeof nameRaw === "string" ? nameRaw.trim().slice(0, 80) : "";
  const iconUrl =
    httpsUrl(rec.iconUrl) ||
    httpsUrl(rec.icon_url) ||
    httpsUrl(rec.thumbUrl) ||
    httpsUrl(rec.thumb_url) ||
    httpsUrl(rec.icon) ||
    "";
  const total = pickNonNegative(rec.totalImage, rec.total_image, rec.total) ?? 0;
  return { id, name: name || `Bộ ${id}`, iconUrl, total };
}

export function parseStickerCategories(raw: unknown): StickerCategoryDto[] {
  const out: StickerCategoryDto[] = [];
  const seen = new Set<number>();
  for (const item of collectList(raw)) {
    const category = parseCategory(item);
    if (!category || seen.has(category.id)) continue;
    seen.add(category.id);
    out.push(category);
  }
  return out;
}

export function parseOwnedCategoryIds(raw: unknown): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const item of collectList(raw)) {
    const id =
      typeof item === "number" || typeof item === "string"
        ? pickPositive(item)
        : pickPositive(
            asRecord(item)?.id,
            asRecord(item)?.cate_id,
            asRecord(item)?.cateId,
            asRecord(item)?.cid,
            asRecord(item)?.cate,
          );
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function mapSticker(raw: unknown, fallbackCateId: number): StickerItemDto | null {
  const rec = asRecord(unwrap(raw));
  if (!rec) return null;
  const id = pickPositive(rec.id, rec.sticker_id, rec.stickerId, rec.sid);
  if (!id) return null;
  const cateId = pickNonNegative(rec.cateId, rec.cate_id, rec.cateID) ?? fallbackCateId;
  const type = pickNonNegative(rec.type) ?? 0;
  const text = typeof rec.text === "string" ? rec.text.slice(0, 80) : "";
  const thumbUrl =
    httpsUrl(rec.stickerWebpUrl) ||
    httpsUrl(rec.sticker_webp_url) ||
    httpsUrl(rec.stickerUrl) ||
    httpsUrl(rec.sticker_url) ||
    httpsUrl(rec.webpUrl) ||
    httpsUrl(rec.url) ||
    stickerCdnUrl(id);
  return { id, cateId, type, text, thumbUrl };
}

export function parseStickerDetails(raw: unknown, fallbackCateId = 0): StickerItemDto[] {
  const list = collectList(raw);
  const source = list.length > 0 ? list : [raw];
  const out: StickerItemDto[] = [];
  const seen = new Set<number>();
  for (const item of source) {
    const directId =
      typeof item === "number" || typeof item === "string" ? pickPositive(item) : null;
    if (directId) {
      if (seen.has(directId)) continue;
      seen.add(directId);
      out.push({
        id: directId,
        cateId: fallbackCateId,
        type: 0,
        text: "",
        thumbUrl: stickerCdnUrl(directId),
      });
      if (out.length >= MAX_PACK) break;
      continue;
    }
    const mapped = mapSticker(item, fallbackCateId);
    if (!mapped || seen.has(mapped.id)) continue;
    seen.add(mapped.id);
    out.push(mapped);
    if (out.length >= MAX_PACK) break;
  }
  return out;
}

function orderOwnedFirst(
  categories: StickerCategoryDto[],
  owned: number[],
): StickerCategoryDto[] {
  if (owned.length === 0) return categories;
  const rank = new Map(owned.map((id, index) => [id, index]));
  return [...categories].sort((a, b) => {
    const ar = rank.get(a.id);
    const br = rank.get(b.id);
    if (ar == null && br == null) return 0;
    if (ar == null) return 1;
    if (br == null) return -1;
    return ar - br;
  });
}

async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item === undefined) continue;
      out[index] = await fn(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

async function fetchCatalog(api: API): Promise<StickerCategoryDto[]> {
  let categories: StickerCategoryDto[] = [];
  let catalogError: unknown = null;
  try {
    categories = parseStickerCategories(await api.getStickerCategoriesV2());
  } catch (err) {
    catalogError = err;
  }

  let owned: number[] = [];
  try {
    owned = parseOwnedCategoryIds(await api.getPersonalizedStickerList());
  } catch {
    owned = [];
  }

  const known = new Set(categories.map((category) => category.id));
  const missing = owned.filter((id) => !known.has(id)).slice(0, MAX_OWNED_LOOKUP);
  if (missing.length > 0) {
    const extras = await mapPool(missing, 3, async (id) => {
      try {
        return parseCategory(await api.getStickerCategoryData(id)) ?? {
          id,
          name: `Bộ ${id}`,
          iconUrl: "",
          total: 0,
        };
      } catch {
        return { id, name: `Bộ ${id}`, iconUrl: "", total: 0 };
      }
    });
    categories = [...categories, ...extras];
  }

  if (categories.length === 0 && owned.length === 0 && catalogError) {
    throw catalogError;
  }
  return orderOwnedFirst(categories, owned);
}

export async function loadStickerCatalog(
  accountId: string,
  api: API,
): Promise<StickerCategoryDto[]> {
  const state = cacheState();
  const cached = state.catalog.get(accountId);
  const ttl = cached && cached.value.length === 0 ? EMPTY_TTL_MS : CATALOG_TTL_MS;
  const hit = fresh(cached, ttl);
  if (hit) return hit;

  const pending = state.catalogInflight.get(accountId);
  if (pending) return pending;

  const job = fetchCatalog(api)
    .then((categories) => {
      state.catalog.set(accountId, { at: Date.now(), value: categories });
      return categories;
    })
    .finally(() => {
      state.catalogInflight.delete(accountId);
    });
  state.catalogInflight.set(accountId, job);
  return job;
}

export async function loadStickerPack(
  accountId: string,
  api: API,
  cateId: number,
): Promise<StickerItemDto[]> {
  const state = cacheState();
  const key = `${accountId}:${cateId}`;
  const cached = state.packs.get(key);
  if (cached) {
    const ttl = cached.value.length === 0 ? EMPTY_TTL_MS : CATALOG_TTL_MS;
    const hit = fresh(cached, ttl);
    if (hit) {
      state.packs.delete(key);
      state.packs.set(key, cached);
      return hit;
    }
  }

  const pending = state.packInflight.get(key);
  if (pending) return pending;

  const job = api
    .getStickerCategoryDetail(cateId)
    .then((raw) => parseStickerDetails(raw, cateId))
    .then((stickers) => {
      state.packs.delete(key);
      if (state.packs.size >= MAX_PACK_CACHE) {
        const oldest = state.packs.keys().next().value;
        if (oldest) state.packs.delete(oldest);
      }
      state.packs.set(key, { at: Date.now(), value: stickers });
      return stickers;
    })
    .finally(() => {
      state.packInflight.delete(key);
    });
  state.packInflight.set(key, job);
  return job;
}

export async function searchDeskStickers(
  api: API,
  keyword: string,
  take: number,
): Promise<StickerItemDto[]> {
  const ids = await api.getStickers(keyword);
  const slice = (Array.isArray(ids) ? ids : [])
    .filter((id): id is number => Number.isInteger(id) && id > 0)
    .slice(0, take);
  if (slice.length === 0) return [];
  const details = await api.getStickersDetail(slice);
  return parseStickerDetails(details).slice(0, take);
}
