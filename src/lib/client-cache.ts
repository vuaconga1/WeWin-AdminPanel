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

/** One primary JSON request per sidebar destination. Keys match panel cache keys. */
function prefetchTarget(href: string): PrefetchTarget | null {
  const url = new URL(href, "http://wewin.local");
  const path = url.pathname;
  if (path === "/") {
    const tab = url.searchParams.get("tab");
    if (tab === "sale-pipeline" || tab === "working-schedule") return null;
    return { url: "/api/dashboard", ttlMs: 45_000 };
  }
  if (path === "/workspace") return { url: "/api/workspace/board", ttlMs: 30_000 };
  if (path === "/tickets") return { url: "/api/tickets/bugs?page=1", ttlMs: 30_000 };
  if (path === "/academic") return { url: "/api/admin/academic", ttlMs: 30_000 };
  if (path === "/zalo") {
    const tab = url.searchParams.get("tab");
    if (tab === "oa") {
      return { url: "/api/zalo/conversations?take=50", ttlMs: 30_000 };
    }
    // xvnt / ntl / legacy desk — warm desk accounts list
    return { url: "/api/zalo-desk/accounts", ttlMs: 30_000 };
  }
  if (path === "/admin/accounts") {
    return { url: "/api/admin/users?page=1&pageSize=30&role=ALL", ttlMs: 30_000 };
  }
  if (path === "/admin") {
    return {
      url: "/api/admin/auth-events?page=1&pageSize=30&event=ALL",
      ttlMs: 30_000,
    };
  }
  if (path === "/p/ielts") {
    const source = url.searchParams.get("tab") === "cambridge" ? "cambridge" : "ielts";
    return { url: `/api/placement?source=${source}&take=50`, ttlMs: 45_000 };
  }
  if (path === "/p/exam") return { url: "/api/exam-attempts?take=50", ttlMs: 45_000 };
  if (path === "/p/toeic") return { url: "/api/toeic-attempts?take=50", ttlMs: 45_000 };
  if (path === "/p/vstep") return { url: "/api/vstep-attempts?take=50", ttlMs: 45_000 };
  if (path === "/p/dailytalk") {
    return { url: "/api/dailytalk-admin?section=overview", ttlMs: 30_000 };
  }
  if (path === "/p/chinese") {
    return { url: "/api/placement?source=chinese&take=50", ttlMs: 45_000 };
  }
  return null;
}

/** Warm the destination JSON on sidebar hover. Deduped; ignores failures. */
export function prefetchNavData(href: string): void {
  const target = prefetchTarget(href);
  if (!target || isCacheFresh(target.url)) return;
  void cachedFetch(
    target.url,
    async () => {
      const res = await fetch(target.url, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("PREFETCH_FAILED");
      return res.json();
    },
    target.ttlMs,
  ).catch(() => undefined);
}
