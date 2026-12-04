"use client";

/**
 * Lightweight in-memory TTL cache + in-flight request deduplication for
 * client-side SPA navigation. Cleared automatically on full page reload/logout.
 */

type CacheEntry<T> = {
  data: T;
  expiresAt: number;
};

const store = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();

export function peekCache<T>(key: string): T | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  return entry.data as T;
}

export function setCache<T>(key: string, data: T, ttlMs: number): void {
  store.set(key, { data, expiresAt: Date.now() + ttlMs });
}

export function invalidateCache(key: string): void {
  store.delete(key);
}

export function invalidateCachePrefix(prefix: string): void {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}

export async function cachedFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs: number,
  opts?: { force?: boolean },
): Promise<T> {
  if (!opts?.force) {
    const hit = peekCache<T>(key);
    if (hit !== null) return hit;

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
