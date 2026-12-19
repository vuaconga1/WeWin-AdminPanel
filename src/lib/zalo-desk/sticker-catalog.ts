import "server-only";

import type { API } from "zca-js";
import { stickerCdnUrl } from "@/lib/zalo-desk/media-parse";
import { withSyncTimeout } from "@/lib/zalo-desk/sync-timeout";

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
const MAX_CATALOG = 500;
const CATALOG_TTL_MS = 30 * 60 * 1000;
const SEARCH_TTL_MS = 10 * 60 * 1000;
const EMPTY_TTL_MS = 60 * 1000;
const MAX_PACK_CACHE = 64;
const MAX_SEARCH_CACHE = 80;
const MAX_OWNED_LOOKUP = 40;
const SDK_TIMEOUT_MS = 12_000;
const ALL_CATE_TIMEOUT_MS = 12_000;
const ALL_CATE_HOST = "zalo-api.zadn.vn";
const ALL_CATE_PATH = "/api/emoticon/pcweb/getAllCate";

type Timed<T> = { at: number; value: T };

const CATALOG_CACHE_VER = 3;

type StickerCacheState = {
  ver: number;
  catalog: Map<string, Timed<StickerCategoryDto[]>>;
  packs: Map<string, Timed<StickerItemDto[]>>;
  keywords: Map<string, Timed<string[]>>;
  searches: Map<string, Timed<StickerItemDto[]>>;
  catalogInflight: Map<string, Promise<StickerCategoryDto[]>>;
  packInflight: Map<string, Promise<StickerItemDto[]>>;
  keywordInflight: Map<string, Promise<string[]>>;
  searchInflight: Map<string, Promise<StickerItemDto[]>>;
};

declare global {
  // eslint-disable-next-line no-var
  var __zaloDeskStickerCache: StickerCacheState | undefined;
}

function cacheState(): StickerCacheState {
  const current = globalThis.__zaloDeskStickerCache;
  if (
    !current?.keywords ||
    !current.keywordInflight ||
    !current.searches ||
    !current.searchInflight ||
    current.ver !== CATALOG_CACHE_VER
  ) {
    globalThis.__zaloDeskStickerCache = {
      ver: CATALOG_CACHE_VER,
      catalog: new Map(),
      packs: current?.packs ?? new Map(),
      keywords: current?.keywords ?? new Map(),
      searches: current?.searches ?? new Map(),
      catalogInflight: new Map(),
      packInflight: current?.packInflight ?? new Map(),
      keywordInflight: current?.keywordInflight ?? new Map(),
      searchInflight: current?.searchInflight ?? new Map(),
    };
  }
  return globalThis.__zaloDeskStickerCache!;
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
  "sticker_cates",
  "exCateIds",
  "cateIds",
  "cate_ids",
  "list",
  "data",
] as const;

function collectList(raw: unknown, depth = 0): unknown[] {
  const data = unwrap(raw);
  if (Array.isArray(data)) return data;
  if (depth > 4) return [];
  const rec = asRecord(data);
  if (!rec) return [];
  let empty: unknown[] | null = null;
  for (const key of LIST_KEYS) {
    if (!(key in rec)) continue;
    const child = unwrap(rec[key]);
    if (Array.isArray(child)) {
      if (child.length > 0) return child;
      empty ??= child;
      continue;
    }
    const nested = collectList(child, depth + 1);
    if (nested.length > 0) return nested;
  }
  return empty ?? [];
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
    httpsUrl(rec.iconPreview) ||
    httpsUrl(rec.thumbImg) ||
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
    const category =
      parseCategory(item) ??
      (() => {
        const id =
          typeof item === "number" || typeof item === "string" ? pickPositive(item) : null;
        return id ? { id, name: `Bộ ${id}`, iconUrl: "", total: 0 } : null;
      })();
    if (!category || seen.has(category.id)) continue;
    seen.add(category.id);
    out.push(category);
    if (out.length >= MAX_CATALOG) break;
  }
  return out;
}

/** Zalo PC `getAllCate` URL from category/list v2. Only the official HTTPS catalog host is allowed. */
export function safeStickerCatalogUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim().replace(/^http:\/\//i, "https://"));
    if (url.protocol !== "https:") return null;
    if (url.hostname !== ALL_CATE_HOST) return null;
    if (url.pathname !== ALL_CATE_PATH) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function parseAllCateCategories(raw: unknown, keepIds: Iterable<number> = []): StickerCategoryDto[] {
  const keep = new Set(keepIds);
  const data = unwrap(raw);
  const list = Array.isArray(data) ? data : collectList(raw);
  const out: StickerCategoryDto[] = [];
  const seen = new Set<number>();
  for (const item of list) {
    const rec = asRecord(unwrap(item));
    const category = parseCategory(item);
    if (!category || seen.has(category.id)) continue;
    const hidden = rec ? pickNonNegative(rec.is_hidden, rec.isHidden) ?? 0 : 0;
    const status = rec ? pickNonNegative(rec.status) ?? 0 : 0;
    if (!keep.has(category.id) && (hidden !== 0 || status === 2)) continue;
    seen.add(category.id);
    out.push(category);
    if (out.length >= MAX_CATALOG) break;
  }
  return out;
}

export function parseStickerSuggestKeywords(raw: unknown): string[] {
  const data = unwrap(raw);
  const rec = asRecord(data);
  const lists: unknown[] = [];
  if (Array.isArray(data)) lists.push(data);
  if (rec) {
    lists.push(rec.keywords, rec.sdata, asRecord(rec.suggest_data)?.sdata);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    const rows = Array.isArray(unwrap(list)) ? (unwrap(list) as unknown[]) : [];
    for (const item of rows) {
      const keyword =
        typeof item === "string"
          ? item
          : typeof asRecord(item)?.keyword === "string"
            ? String(asRecord(item)?.keyword)
            : "";
      const normalized = keyword.trim().slice(0, 40);
      if (!normalized) continue;
      const key = normalized.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(normalized);
      if (out.length >= 4000) return out;
    }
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

function mergeCategories(
  preferred: StickerCategoryDto[],
  extra: StickerCategoryDto[],
): StickerCategoryDto[] {
  const out: StickerCategoryDto[] = [];
  const seen = new Set<number>();
  for (const category of [...preferred, ...extra]) {
    if (seen.has(category.id)) continue;
    seen.add(category.id);
    out.push(category);
    if (out.length >= MAX_CATALOG) break;
  }
  return out;
}

async function fetchAllCate(
  dataUrl: unknown,
  keepIds: Iterable<number> = [],
): Promise<StickerCategoryDto[]> {
  const url = safeStickerCatalogUrl(dataUrl);
  if (!url) return [];
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(ALL_CATE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) return [];
    return parseAllCateCategories(await response.json(), keepIds);
  } catch {
    return [];
  }
}

async function fetchCatalog(api: API): Promise<StickerCategoryDto[]> {
  let categories: StickerCategoryDto[] = [];
  let catalogError: unknown = null;
  let dataUrl: unknown = null;
  let extraIds: number[] = [];
  try {
    const rawV2 = await withSyncTimeout(api.getStickerCategoriesV2(), SDK_TIMEOUT_MS);
    const rec = asRecord(unwrap(rawV2));
    dataUrl = rec?.dataUrl ?? rec?.data_url ?? null;
    extraIds = parseOwnedCategoryIds({
      list: rec?.exCateIds ?? rec?.ex_cate_ids ?? rec?.cateIds ?? [],
    });
    categories = parseStickerCategories(rawV2);
  } catch (err) {
    catalogError = err;
  }

  let owned: number[] = [];
  try {
    owned = parseOwnedCategoryIds(
      await withSyncTimeout(api.getPersonalizedStickerList(), SDK_TIMEOUT_MS),
    );
  } catch {
    owned = [];
  }

  const keepIds = [...owned, ...extraIds];
  const allCate = await fetchAllCate(dataUrl, keepIds);
  if (allCate.length > 0) {
    categories = mergeCategories(allCate, categories);
  } else if (extraIds.length > 0) {
    categories = mergeCategories(
      categories,
      extraIds.map((id) => ({ id, name: `Bộ ${id}`, iconUrl: "", total: 0 })),
    );
  }

  const known = new Set(categories.map((category) => category.id));
  const missing = [
    ...keepIds.filter((id) => !known.has(id)),
    ...categories.filter((category) => !category.iconUrl || category.name.startsWith("Bộ ")).map((category) => category.id),
  ]
    .filter((id, index, all) => all.indexOf(id) === index)
    .slice(0, MAX_OWNED_LOOKUP);
  if (missing.length > 0) {
    const extras = await mapPool(missing, 3, async (id) => {
      try {
        return parseCategory(await withSyncTimeout(api.getStickerCategoryData(id), 8_000)) ?? {
          id,
          name: `Bộ ${id}`,
          iconUrl: "",
          total: 0,
        };
      } catch {
        return { id, name: `Bộ ${id}`, iconUrl: "", total: 0 };
      }
    });
    const extraById = new Map(extras.map((category) => [category.id, category]));
    categories = [
      ...categories.map((category) => extraById.get(category.id) ?? category),
      ...extras.filter((category) => !known.has(category.id)),
    ];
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

  const job = withSyncTimeout(api.getStickerCategoryDetail(cateId), SDK_TIMEOUT_MS)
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
  accountId = "",
): Promise<StickerItemDto[]> {
  const state = cacheState();
  const cacheKey = `${accountId}:${take}:${keyword.trim().toLowerCase()}`;
  const cached = state.searches.get(cacheKey);
  if (cached) {
    const ttl = cached.value.length === 0 ? EMPTY_TTL_MS : SEARCH_TTL_MS;
    const hit = fresh(cached, ttl);
    if (hit) {
      state.searches.delete(cacheKey);
      state.searches.set(cacheKey, cached);
      return hit;
    }
  }

  const pending = state.searchInflight.get(cacheKey);
  if (pending) return pending;

  const job = (async () => {
    const ids = await withSyncTimeout(api.getStickers(keyword), SDK_TIMEOUT_MS);
    const slice = (Array.isArray(ids) ? ids : [])
      .filter((id): id is number => Number.isInteger(id) && id > 0)
      .slice(0, take);
    if (slice.length === 0) return [] as StickerItemDto[];
    const details = await withSyncTimeout(api.getStickersDetail(slice), SDK_TIMEOUT_MS);
    return parseStickerDetails(details).slice(0, take);
  })()
    .then((stickers) => {
      state.searches.delete(cacheKey);
      if (state.searches.size >= MAX_SEARCH_CACHE) {
        const oldest = state.searches.keys().next().value;
        if (oldest) state.searches.delete(oldest);
      }
      state.searches.set(cacheKey, { at: Date.now(), value: stickers });
      return stickers;
    })
    .finally(() => {
      state.searchInflight.delete(cacheKey);
    });
  state.searchInflight.set(cacheKey, job);
  return job;
}

export async function loadStickerSuggestKeywords(
  accountId: string,
  api: API,
): Promise<string[]> {
  const state = cacheState();
  const cached = state.keywords.get(accountId);
  const ttl = cached && cached.value.length === 0 ? EMPTY_TTL_MS : CATALOG_TTL_MS;
  const hit = fresh(cached, ttl);
  if (hit) return hit;

  const pending = state.keywordInflight.get(accountId);
  if (pending) return pending;

  const job = withSyncTimeout(api.getStickerSuggestKeywords(), SDK_TIMEOUT_MS)
    .then((raw) => parseStickerSuggestKeywords(raw))
    .catch(() => [] as string[])
    .then((keywords) => {
      state.keywords.set(accountId, { at: Date.now(), value: keywords });
      return keywords;
    })
    .finally(() => {
      state.keywordInflight.delete(accountId);
    });
  state.keywordInflight.set(accountId, job);
  return job;
}
