"use client";

/**
 * In-memory TTL cache + in-flight dedupe for SPA navigation.
 * Expired entries stay readable (stale-while-revalidate) until the stale
 * window ends. A few large keys are also mirrored to sessionStorage so a
 * full reload can paint the last payload before the network returns.
 */

type CacheEntry<T> = {
  data: T;
  freshUntil: number;
  staleUntil: number;
};

const STALE_EXTRA_MS = 30 * 60 * 1000;
const PERSIST_MAX_ENTRY_BYTES = 400_000;
const PERSIST_MAX_TOTAL_BYTES = 1_200_000;
const PERSIST_STORAGE_KEY = "wewin-data-cache";

/** Exact keys or prefixes worth keeping across a reload. */
const PERSIST_KEYS = ["/api/dashboard", "/api/workspace/board"];
const PERSIST_PREFIXES = ["zalo-desk:conv:"];

const store = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
let hydrated = false;

function shouldPersist(key: string): boolean {
  if (PERSIST_KEYS.includes(key)) return true;
  return PERSIST_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function hydrate(): void {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = sessionStorage.getItem(PERSIST_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CacheEntry<unknown>>;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry.staleUntil !== "number") continue;
      if (entry.staleUntil <= now) continue;
      if (!shouldPersist(key)) continue;
      if (!store.has(key)) store.set(key, entry);
    }
  } catch {
    /* ignore quota / private mode */
  }
}

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const snapshot: Record<string, CacheEntry<unknown>> = {};
    let total = 0;
    const entries = [...store.entries()]
      .filter(([key, entry]) => shouldPersist(key) && entry.staleUntil > now)
      .sort((a, b) => b[1].freshUntil - a[1].freshUntil);
    for (const [key, entry] of entries) {
      const json = JSON.stringify({ [key]: entry });
      const bytes = json.length;
      if (bytes > PERSIST_MAX_ENTRY_BYTES) continue;
      if (total + bytes > PERSIST_MAX_TOTAL_BYTES) break;
      snapshot[key] = entry;
      total += bytes;
    }
    sessionStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    /* ignore quota */
  }
}

function readEntry<T>(key: string): CacheEntry<T> | null {
  hydrate();
  const entry = store.get(key);
  if (!entry) return null;
  if (Date.now() > entry.staleUntil) {
    store.delete(key);
    return null;
  }
  return entry as CacheEntry<T>;
}

/** Fresh or stale payload. Null when missing or past the stale window. */
export function peekCache<T>(key: string): T | null {
  return readEntry<T>(key)?.data ?? null;
}

export function isCacheFresh(key: string): boolean {
  const entry = readEntry(key);
  return entry != null && Date.now() <= entry.freshUntil;
}

export function setCache<T>(key: string, data: T, ttlMs: number): void {
  const now = Date.now();
  store.set(key, {
    data,
    freshUntil: now + ttlMs,
    staleUntil: now + ttlMs + STALE_EXTRA_MS,
  });
  if (shouldPersist(key)) persist();
}

export function invalidateCache(key: string): void {
  store.delete(key);
  if (shouldPersist(key)) persist();
}

export function invalidateCachePrefix(prefix: string): void {
  let persistTouched = false;
  for (const key of store.keys()) {
    if (!key.startsWith(prefix)) continue;
    store.delete(key);
    if (shouldPersist(key)) persistTouched = true;
  }
  if (persistTouched) persist();
}

export async function cachedFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs: number,
  opts?: { force?: boolean },
): Promise<T> {
  if (!opts?.force && isCacheFresh(key)) {
    return peekCache<T>(key) as T;
  }

  if (!opts?.force) {
    const existing = inflight.get(key);
    if (existing) return existing as Promise<T>;
  }

  const promise = fetcher()
    .then((data) => {
      setCache(key, data, ttlMs);
      return data;
    })
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

type PrefetchTarget = { url: string; ttlMs: number };

const PREFETCH_DWELL_MS = 250;

let dwellTimer: ReturnType<typeof setTimeout> | null = null;
let dwellHref: string | null = null;
let activeAbort: AbortController | null = null;
let activeHref: string | null = null;

/**
 * Cheap local JSON only. Remote hubs and Zalo stay on the page that opens
 * them so a sidebar sweep cannot pile 10–30s upstream calls onto one Node
 * process.
 */
function prefetchTarget(href: string): PrefetchTarget | null {
  const url = new URL(href, "http://wewin.local");
  const path = url.pathname;
  if (path === "/") {
    const tab = url.searchParams.get("tab");
    if (tab === "sale-pipeline" || tab === "working-schedule" || tab === "leave-schedule") return null;
    return { url: "/api/dashboard", ttlMs: 45_000 };
  }
  if (path === "/workspace") return { url: "/api/workspace/board", ttlMs: 30_000 };
  if (path === "/wework") return { url: "/api/wework/bootstrap", ttlMs: 30_000 };
  // Tickets list keys include month/filters — prefetching bugs?page=1 never hits
  // the panel cache and only congests soft-nav RSC.
  return null;
}

function clearDwell(): void {
  if (dwellTimer != null) clearTimeout(dwellTimer);
  dwellTimer = null;
  dwellHref = null;
}

function abortActive(): void {
  activeAbort?.abort();
  activeAbort = null;
  activeHref = null;
}

function beginPrefetch(href: string, target: PrefetchTarget): void {
  if (isCacheFresh(target.url)) return;
  if (activeAbort) abortActive();
  const controller = new AbortController();
  activeAbort = controller;
  activeHref = href;
  void cachedFetch(
    target.url,
    async () => {
      const res = await fetch(target.url, {
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) throw new Error("PREFETCH_FAILED");
      return res.json();
    },
    target.ttlMs,
  )
    .catch(() => undefined)
    .finally(() => {
      if (activeAbort === controller) {
        activeAbort = null;
        activeHref = null;
      }
    });
}

/** Warm one cheap local JSON after a short hover/focus dwell. */
export function prefetchNavData(href: string): void {
  const target = prefetchTarget(href);
  if (!target || isCacheFresh(target.url)) return;
  clearDwell();
  dwellHref = href;
  dwellTimer = setTimeout(() => {
    dwellTimer = null;
    dwellHref = null;
    beginPrefetch(href, target);
  }, PREFETCH_DWELL_MS);
}

/** Drop a scheduled or in-flight prefetch when the pointer or focus leaves. */
export function cancelPrefetchNav(href: string): void {
  if (dwellHref === href) clearDwell();
  if (activeHref === href) abortActive();
}
