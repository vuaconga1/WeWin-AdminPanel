"use client";

import { useContext, useEffect, useState } from "react";
import {
  ArrowDownUp,
  ChevronRight,
  Mail,
  Search,
  UserRoundPlus,
} from "lucide-react";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import type { DeskFriend } from "@/lib/zalo-desk/friend-service";
import { FriendContext, requestJson } from "./desk-friends";

type Page = { items: DeskFriend[]; total: number; hasMore: boolean };
const pageSize = 50;
const control =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-wewin-border bg-white px-3 py-2 text-sm font-medium hover:bg-wewin-bg";

export function DeskFriendDirectory({
  accountId,
  accountName,
  revision,
}: {
  accountId: string | null;
  accountName: string;
  revision: number;
}) {
  const open = useContext(FriendContext);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("asc");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setPage(null);
    setError("");
    if (!accountId) return;
    const timer = window.setTimeout(
      async () => {
        const params = new URLSearchParams({
          q: query,
          sort,
          offset: String(offset),
          take: String(pageSize),
        });
        try {
          const result: Page = await requestJson(
            `/api/zalo-desk/accounts/${accountId}/friends?${params}`,
          );
          if (live) {
            if (!result.items.length && offset) setOffset(0);
            else setPage(result);
          }
        } catch (e) {
          if (live)
            setError(
              e instanceof Error ? e.message : "Không tải được danh bạ.",
            );
        }
      },
      query ? 200 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [accountId, offset, query, sort, revision, retry]);

  const groups = new Map<string, DeskFriend[]>();
  for (const row of page?.items ?? []) {
    const initial = row.displayName.trim().normalize("NFD").charAt(0);
    const letter = /\p{L}/u.test(initial)
      ? initial.toLocaleUpperCase("vi")
      : "#";
    const group = groups.get(letter) ?? [];
    group.push(row);
    groups.set(letter, group);
  }
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-wewin-bg text-wewin-navy">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-wewin-border bg-white px-4 py-4 sm:px-6">
        <div>
          <h2 className="text-lg font-bold">Danh sách bạn bè</h2>
          <p className="text-xs text-zinc-500">{accountName}</p>
        </div>
        {open && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={control}
              onClick={() => open({ kind: "requests" })}
            >
              <Mail size={16} /> Lời mời
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-lg bg-wewin-navy px-3 py-2 text-sm font-semibold text-white"
              onClick={() => open({ kind: "find" })}
            >
              <UserRoundPlus size={16} /> Thêm bạn
            </button>
          </div>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-5">
        {accountId ? (
          <div className="mx-auto max-w-4xl rounded-2xl border border-wewin-border bg-white p-3 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <label className="flex min-w-32 flex-1 items-center gap-2 rounded-lg border border-wewin-border px-3 focus-within:border-wewin-accent-blue">
                <Search size={16} className="shrink-0 text-zinc-500" />
                <input
                  type="search"
                  className="min-w-0 flex-1 py-2 text-sm outline-none"
                  aria-label="Tìm bạn"
                  placeholder="Tìm tên hoặc số điện thoại"
                  maxLength={120}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setOffset(0);
                  }}
                />
              </label>
              <label className={control}>
                <ArrowDownUp size={15} />
                <select
                  aria-label="Sắp xếp bạn bè"
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value);
                    setOffset(0);
                  }}
                >
                  <option value="asc">Tên A–Z</option>
                  <option value="desc">Tên Z–A</option>
                </select>
              </label>
            </div>
            {error ? (
              <p role="alert" className="text-sm text-rose-700">
                {error}{" "}
                <button
                  className="underline"
                  onClick={() => setRetry((n) => n + 1)}
                >
                  Thử lại
                </button>
              </p>
            ) : !page ? (
              <p role="status" className="text-sm text-zinc-500">
                Đang tải danh bạ…
              </p>
            ) : !page.total ? (
              <p className="text-sm text-zinc-500">
                {query
                  ? "Không tìm thấy bạn phù hợp."
                  : "Danh bạ chưa có bạn bè."}
              </p>
            ) : (
              <p className="text-xs font-semibold text-zinc-500">
                {page.total} {query ? "kết quả" : "bạn bè"}
              </p>
            )}
            {Array.from(groups, ([letter, rows]) => (
              <section key={letter} className="mt-3">
                <h3 className="border-b border-wewin-border pb-1 text-xs font-bold text-wewin-accent-blue">
                  {letter}
                </h3>
                <ul>
                  {rows.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() =>
                          open?.({
                            kind: "profile",
                            peer: {
                              id: row.id,
                              name: row.displayName,
                              avatar: row.avatarUrl,
                            },
                          })
                        }
                        className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-wewin-bg"
                      >
                        <ZaloAvatar
                          name={row.displayName}
                          avatarUrl={row.avatarUrl}
                          sizeClass="h-10 w-10"
                        />
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {row.displayName}
                        </span>
                        <ChevronRight size={16} className="text-zinc-400" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {page && (offset > 0 || page.hasMore) && (
              <nav
                aria-label="Trang danh bạ"
                className="mt-4 flex items-center justify-between gap-2 border-t border-wewin-border pt-3 text-xs"
              >
                <button
                  className={control + " disabled:opacity-40"}
                  disabled={!offset}
                  onClick={() => setOffset(offset - pageSize)}
                >
                  Trang trước
                </button>
                {offset + 1}–{offset + page.items.length}
                <button
                  className={control + " disabled:opacity-40"}
                  disabled={!page.hasMore}
                  onClick={() => setOffset(offset + pageSize)}
                >
                  Trang sau
                </button>
              </nav>
            )}
          </div>
        ) : (
          <p className="text-sm text-zinc-600">
            Kết nối nick Zalo để xem danh bạ.
          </p>
        )}
      </div>
    </section>
  );
}
