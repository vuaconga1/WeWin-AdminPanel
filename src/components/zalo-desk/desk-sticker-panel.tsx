"use client";

import { useEffect, useRef, useState } from "react";
import { Clock, Loader2, Search, X } from "lucide-react";

export type DeskSticker = {
  id: number;
  cateId: number;
  type: number;
  text: string;
  thumbUrl: string;
};

type StickerCategory = {
  id: number;
  name: string;
  iconUrl: string;
  total: number;
};

type Props = {
  accountId: string;
  busy: boolean;
  initialQuery?: string;
  onClose: () => void;
  onSend: (sticker: DeskSticker) => void;
  onSessionExpired: () => void;
};

const RECENT_LIMIT = 30;
const catalogMemory = new Map<string, StickerCategory[]>();
const packMemory = new Map<string, DeskSticker[]>();
const catalogInflight = new Map<string, Promise<StickerCategory[]>>();

function packMemoryKey(accountId: string, cateId: number): string {
  return `${accountId}:${cateId}`;
}

function recentKey(accountId: string): string {
  return `wewin.zaloDesk.recentStickers.v1:${accountId}`;
}

function readStickers(raw: unknown): DeskSticker[] {
  if (!Array.isArray(raw)) return [];
  const out: DeskSticker[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "number" || !Number.isInteger(row.id) || row.id <= 0) continue;
    if (typeof row.cateId !== "number" || !Number.isInteger(row.cateId) || row.cateId < 0) continue;
    if (typeof row.thumbUrl !== "string" || !row.thumbUrl.startsWith("https://")) continue;
    out.push({
      id: row.id,
      cateId: row.cateId,
      type: typeof row.type === "number" && Number.isInteger(row.type) ? row.type : 0,
      text: typeof row.text === "string" ? row.text.slice(0, 80) : "",
      thumbUrl: row.thumbUrl,
    });
  }
  return out;
}

function readCategories(raw: unknown): StickerCategory[] {
  if (!Array.isArray(raw)) return [];
  const out: StickerCategory[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "number" || !Number.isInteger(row.id) || row.id <= 0) continue;
    out.push({
      id: row.id,
      name: typeof row.name === "string" && row.name.trim() ? row.name : `Bộ ${row.id}`,
      iconUrl: typeof row.iconUrl === "string" && row.iconUrl.startsWith("https://") ? row.iconUrl : "",
      total: typeof row.total === "number" && Number.isInteger(row.total) ? row.total : 0,
    });
  }
  return out;
}

function readRecents(accountId: string): DeskSticker[] {
  try {
    const raw = localStorage.getItem(recentKey(accountId));
    if (!raw) return [];
    return readStickers(JSON.parse(raw) as unknown).slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

function rememberRecent(accountId: string, sticker: DeskSticker) {
  const next = [sticker, ...readRecents(accountId).filter((row) => row.id !== sticker.id)].slice(
    0,
    RECENT_LIMIT,
  );
  try {
    localStorage.setItem(recentKey(accountId), JSON.stringify(next));
  } catch {
    // Private mode can reject storage; the sticker still sends.
  }
}

function PackIcon({ url, name }: { url: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return (
      <span className="text-[11px] font-semibold text-[#52647c]">{name.slice(0, 1) || "•"}</span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      className="h-7 w-7 object-contain"
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

export function DeskStickerPanel({
  accountId,
  busy,
  initialQuery = "",
  onClose,
  onSend,
  onSessionExpired,
}: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [categories, setCategories] = useState<StickerCategory[]>([]);
  const [activeCateId, setActiveCateId] = useState<number | "recent" | null>(null);
  const [stickers, setStickers] = useState<DeskSticker[]>([]);
  const [searchHits, setSearchHits] = useState<DeskSticker[]>([]);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recents, setRecents] = useState<DeskSticker[]>([]);
  const packCache = useRef(new Map<number, DeskSticker[]>());
  const packRequest = useRef(0);
  const searchRequest = useRef(0);
  const searchAbort = useRef<AbortController | null>(null);

  async function fetchJson(url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const res = await fetch(url, { credentials: "include", signal });
    const data = (await res.json()) as Record<string, unknown>;
    if (data.code === "ZALO_SESSION_EXPIRED") {
      onSessionExpired();
      throw new Error("SESSION");
    }
    if (!res.ok) {
      throw new Error(
        typeof data.message === "string" && data.message
          ? data.message
          : "Không tải được sticker",
      );
    }
    return data;
  }

  function rememberPack(cateId: number, rows: DeskSticker[]) {
    packCache.current.set(cateId, rows);
    packMemory.set(packMemoryKey(accountId, cateId), rows);
  }

  function cachedPack(cateId: number): DeskSticker[] | undefined {
    return packCache.current.get(cateId) ?? packMemory.get(packMemoryKey(accountId, cateId));
  }

  async function loadCatalog(): Promise<StickerCategory[]> {
    const cached = catalogMemory.get(accountId);
    if (cached) return cached;
    const pending = catalogInflight.get(accountId);
    if (pending) return pending;
    const job = fetchJson(
      `/api/zalo-desk/stickers?accountId=${encodeURIComponent(accountId)}`,
    )
      .then((data) => {
        const rows = readCategories(data.categories);
        catalogMemory.set(accountId, rows);
        return rows;
      })
      .finally(() => {
        if (catalogInflight.get(accountId) === job) catalogInflight.delete(accountId);
      });
    catalogInflight.set(accountId, job);
    return job;
  }

  async function loadPack(cateId: number, token: number) {
    const cached = cachedPack(cateId);
    if (cached) {
      rememberPack(cateId, cached);
      if (token === packRequest.current) {
        setStickers(cached);
        setLoading(false);
      }
      return;
    }
    const data = await fetchJson(
      `/api/zalo-desk/stickers?accountId=${encodeURIComponent(accountId)}&cateId=${cateId}`,
    );
    const rows = readStickers(data.stickers);
    rememberPack(cateId, rows);
    if (token !== packRequest.current) return;
    setStickers(rows);
    setLoading(false);
  }

  useEffect(() => {
    let cancelled = false;
    packCache.current = new Map();
    setRecents(readRecents(accountId));
    setQuery(initialQuery);
    setSearchHits([]);
    setSearching(false);
    setError(null);
    const token = ++packRequest.current;
    const cachedCatalog = catalogMemory.get(accountId);
    if (cachedCatalog) {
      setCategories(cachedCatalog);
      const first = cachedCatalog[0]?.id ?? null;
      setActiveCateId(first ?? (readRecents(accountId).length > 0 ? "recent" : null));
      const cachedFirst = first != null ? cachedPack(first) : undefined;
      if (cachedFirst) {
        setStickers(cachedFirst);
        setLoading(false);
      } else {
        setLoading(true);
      }
    } else {
      setLoading(true);
    }

    void (async () => {
      try {
        const rows = await loadCatalog();
        if (cancelled) return;
        setCategories(rows);
        const first = rows[0]?.id ?? null;
        setActiveCateId(first ?? (readRecents(accountId).length > 0 ? "recent" : null));
        if (first != null) {
          await loadPack(first, token);
          const neighbor = rows[1]?.id;
          if (neighbor != null && !cachedPack(neighbor)) {
            void fetchJson(
              `/api/zalo-desk/stickers?accountId=${encodeURIComponent(accountId)}&cateId=${neighbor}`,
            )
              .then((pack) => {
                rememberPack(neighbor, readStickers(pack.stickers));
              })
              .catch(() => undefined);
          }
        } else if (!cancelled) {
          setStickers([]);
          setLoading(false);
        }
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        if (err instanceof Error && err.message === "SESSION") return;
        setError(err instanceof Error ? err.message : "Không tải được sticker");
      }
    })();

    return () => {
      cancelled = true;
    };
    // fetchJson/loadPack close over accountId, which is the effect dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      searchRequest.current += 1;
      setSearching(false);
      setSearchHits([]);
      return;
    }
    const timer = window.setTimeout(() => {
      const token = ++searchRequest.current;
      setSearching(true);
      const controller = new AbortController();
      searchAbort.current = controller;
      void fetchJson(
        `/api/zalo-desk/stickers?accountId=${encodeURIComponent(accountId)}&q=${encodeURIComponent(q)}&take=48`,
        controller.signal,
      )
        .then((data) => {
          if (token !== searchRequest.current) return;
          setSearchHits(readStickers(data.stickers));
          setError(null);
        })
        .catch((err: unknown) => {
          if (token !== searchRequest.current) return;
          if (err instanceof Error && (err.message === "SESSION" || err.name === "AbortError")) return;
          setSearchHits([]);
          setError(err instanceof Error ? err.message : "Không tải được sticker");
        })
        .finally(() => {
          if (token === searchRequest.current) setSearching(false);
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      searchAbort.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, accountId]);

  function selectCategory(cateId: number | "recent") {
    setQuery("");
    setSearching(false);
    setSearchHits([]);
    setError(null);
    setActiveCateId(cateId);
    if (cateId === "recent") {
      setStickers(readRecents(accountId));
      setLoading(false);
      return;
    }
    const token = ++packRequest.current;
    const cached = cachedPack(cateId);
    if (cached) {
      rememberPack(cateId, cached);
      setStickers(cached);
      setLoading(false);
    } else {
      setLoading(true);
      setStickers([]);
    }
    void loadPack(cateId, token).catch((err: unknown) => {
      if (token !== packRequest.current) return;
      setLoading(false);
      if (err instanceof Error && err.message === "SESSION") return;
      setError(err instanceof Error ? err.message : "Không tải được sticker");
    });
  }

  const searchMode = query.trim().length > 0;
  const visible = searchMode ? searchHits : activeCateId === "recent" ? recents : stickers;
  const activeCategory =
    typeof activeCateId === "number"
      ? categories.find((category) => category.id === activeCateId)
      : null;
  const heading = searchMode
    ? "Kết quả tìm kiếm"
    : activeCateId === "recent"
      ? "Gần đây"
      : activeCategory?.name || "Sticker";

  return (
    <div className="absolute bottom-full left-0 right-0 z-20 flex h-[min(340px,48vh)] flex-col overflow-hidden border-t border-[#e6e8eb] bg-white shadow-[0_-6px_18px_rgba(15,23,42,0.08)]">
      <div className="flex items-center gap-2 border-b border-[#eef0f2] px-3 py-2">
        <Search className="h-4 w-4 shrink-0 text-zinc-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm sticker"
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
        />
        <button
          type="button"
          onClick={onClose}
          className="grid h-7 w-7 place-items-center rounded-lg hover:bg-[#f0f2f5]"
          aria-label="Đóng sticker"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="truncate px-3 pt-2 text-[12px] font-medium text-[#52647c]">{heading}</div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {loading || (searching && visible.length === 0) ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Đang tải sticker…
          </div>
        ) : visible.length === 0 ? (
          <p className="py-10 text-center text-[12px] text-zinc-400">
            {error ||
              (searchMode
                ? "Không có sticker khớp từ khóa"
                : activeCateId === "recent"
                  ? "Chưa gửi sticker nào trên máy này"
                  : "Bộ này chưa có sticker")}
          </p>
        ) : (
          <div className="grid grid-cols-4 gap-1 sm:grid-cols-6 lg:grid-cols-8">
            {visible.map((sticker) => (
              <button
                key={`${sticker.cateId}-${sticker.id}`}
                type="button"
                disabled={busy}
                title={sticker.text || String(sticker.id)}
                onClick={() => {
                  rememberRecent(accountId, sticker);
                  setRecents(readRecents(accountId));
                  onSend(sticker);
                }}
                className="grid h-[72px] place-items-center rounded-xl hover:bg-[#f3f7fb] disabled:opacity-50"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={sticker.thumbUrl}
                  alt={sticker.text || "sticker"}
                  className="h-14 w-14 object-contain"
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  decoding="async"
                />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex gap-1 overflow-x-auto border-t border-[#eef0f2] px-2 py-1.5">
        <button
          type="button"
          title="Gần đây"
          aria-label="Gần đây"
          onClick={() => selectCategory("recent")}
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${
            !searchMode && activeCateId === "recent"
              ? "bg-[#e8f1ff] ring-1 ring-[#005ae0]"
              : "hover:bg-[#f3f7fb]"
          }`}
        >
          <Clock className="h-4 w-4 text-[#52647c]" />
        </button>
        {categories.map((category) => (
          <button
            key={category.id}
            type="button"
            title={category.name}
            aria-label={category.name}
            onClick={() => selectCategory(category.id)}
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${
              !searchMode && activeCateId === category.id
                ? "bg-[#e8f1ff] ring-1 ring-[#005ae0]"
                : "hover:bg-[#f3f7fb]"
            }`}
          >
            <PackIcon url={category.iconUrl} name={category.name} />
          </button>
        ))}
      </div>
    </div>
  );
}
