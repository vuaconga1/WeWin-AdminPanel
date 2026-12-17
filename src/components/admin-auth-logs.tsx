"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw, Shield, Users } from "lucide-react";
import { cachedFetch, isCacheFresh, peekCache } from "@/lib/client-cache";

const AUTH_EVENTS_TTL_MS = 30_000;

type AuthEventRow = {
  id: string;
  event: "LOGIN" | "LOGOUT" | "LOGIN_FAILED";
  username: string | null;
  email: string | null;
  ip: string | null;
  userAgent: string | null;
  detail: string | null;
  createdAt: string;
  fullName: string | null;
  role: string | null;
};

type EventsResponse = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: AuthEventRow[];
  code?: string;
  message?: string;
};

const EVENT_LABEL: Record<AuthEventRow["event"], string> = {
  LOGIN: "Đăng nhập",
  LOGOUT: "Đăng xuất",
  LOGIN_FAILED: "Đăng nhập thất bại",
};

const EVENT_CLASS: Record<AuthEventRow["event"], string> = {
  LOGIN: "bg-emerald-50 text-emerald-800 border-emerald-200",
  LOGOUT: "bg-zinc-100 text-zinc-700 border-zinc-200",
  LOGIN_FAILED: "bg-rose-50 text-rose-800 border-rose-200",
};

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString("vi-VN", {
    timeZone: "Asia/Bangkok",
  });
}

export function AdminAuthLogs({ canViewAccounts }: { canViewAccounts: boolean }) {
  const [event, setEvent] = useState<"ALL" | AuthEventRow["event"]>("ALL");
  const [q, setQ] = useState("");
  const [draftQ, setDraftQ] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<EventsResponse | null>(null);

  const load = useCallback(async (force = false) => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "30",
      event,
    });
    if (q.trim()) params.set("q", q.trim());
    const cacheKey = `/api/admin/auth-events?${params}`;

    if (!force) {
      const cached = peekCache<EventsResponse>(cacheKey);
      if (cached) {
        setData(cached);
        setError(null);
        setLoading(false);
        if (isCacheFresh(cacheKey)) return;
      }
    }

    if (force || !peekCache<EventsResponse>(cacheKey)) setLoading(true);
    setError(null);
    try {
      const body = await cachedFetch<EventsResponse>(
        cacheKey,
        async () => {
          const res = await fetch(cacheKey, { cache: "no-store" });
          const json = (await res.json().catch(() => null)) as EventsResponse | null;
          if (!res.ok) {
            throw new Error(
              json?.message || json?.code || "LOAD_FAILED",
            );
          }
          return json as EventsResponse;
        },
        AUTH_EVENTS_TTL_MS,
        { force },
      );
      setData(body);
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : "FETCH_FAILED",
      );
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [event, page, q]);

  useEffect(() => {
    void load();
  }, [load]);

  function onSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setQ(draftQ.trim());
  }

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-wewin-border bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-wewin-navy text-white">
            <Shield className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-wewin-gold">
              Admin only
            </p>
            <h1 className="mt-1 text-2xl font-bold text-wewin-navy">
              Nhật ký đăng nhập / đăng xuất
            </h1>
            <p className="mt-1 text-sm text-zinc-600">
              Theo dõi lịch sử đăng nhập, đăng xuất và lần đăng nhập thất bại
              của các tài khoản panel.
            </p>
            {canViewAccounts && <div className="mt-3">
              <Link
                href="/admin/accounts"
                className="inline-flex items-center gap-1.5 rounded-lg border border-wewin-border px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
              >
                <Users className="h-3.5 w-3.5" aria-hidden />
                Quản lý tài khoản
              </Link>
            </div>}
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-wewin-border bg-white p-4 shadow-sm sm:p-5">
        <form
          noValidate
          onSubmit={onSearch}
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <label className="block min-w-0 flex-1 text-sm">
            <span className="mb-1 block text-zinc-500">Tìm tài khoản</span>
            <input
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
              placeholder="Username hoặc email"
              className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
            />
          </label>
          <label className="block text-sm sm:w-48">
            <span className="mb-1 block text-zinc-500">Loại sự kiện</span>
            <select
              value={event}
              onChange={(e) => {
                setPage(1);
                setEvent(e.target.value as typeof event);
              }}
              className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
            >
              <option value="ALL">Tất cả</option>
              <option value="LOGIN">Đăng nhập</option>
              <option value="LOGOUT">Đăng xuất</option>
              <option value="LOGIN_FAILED">Thất bại</option>
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              className="rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover"
            >
              Lọc
            </button>
            <button
              type="button"
              onClick={() => void load(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-wewin-border bg-white px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Làm mới
            </button>
          </div>
        </form>
      </section>

      <section className="overflow-hidden rounded-2xl border border-wewin-border bg-white shadow-sm">
        <div className="border-b border-wewin-border px-4 py-3 sm:px-5">
          <h2 className="text-sm font-semibold text-wewin-navy">
            Nhật ký
            {data ? (
              <span className="ml-2 font-normal text-zinc-500">
                ({data.total} sự kiện)
              </span>
            ) : null}
          </h2>
        </div>

        {loading ? (
          <p className="px-5 py-8 text-sm text-zinc-500">Đang tải…</p>
        ) : error ? (
          <p className="px-5 py-8 text-sm text-rose-700">
            Không tải được nhật ký ({error}).
          </p>
        ) : !data?.items.length ? (
          <p className="px-5 py-8 text-sm text-zinc-500">Chưa có sự kiện nào.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Thời gian</th>
                  <th className="px-4 py-3 font-semibold">Sự kiện</th>
                  <th className="px-4 py-3 font-semibold">Tài khoản</th>
                  <th className="px-4 py-3 font-semibold">IP</th>
                  <th className="px-4 py-3 font-semibold">Chi tiết</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr
                    key={row.id}
                    className="border-t border-wewin-border/80 align-top"
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-zinc-700">
                      {formatWhen(row.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${EVENT_CLASS[row.event]}`}
                      >
                        {EVENT_LABEL[row.event]}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-zinc-900">
                        {row.fullName || row.username || "—"}
                      </p>
                      <p className="text-xs text-zinc-500">
                        {[row.username, row.email, row.role]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-zinc-600">
                      {row.ip || "—"}
                    </td>
                    <td className="max-w-[280px] px-4 py-3 text-xs text-zinc-500">
                      <p className="truncate" title={row.userAgent || undefined}>
                        {row.detail || row.userAgent || "—"}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && data.totalPages > 1 ? (
          <div className="flex items-center justify-between border-t border-wewin-border px-4 py-3 text-sm">
            <p className="text-zinc-500">
              Trang {data.page}/{data.totalPages}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-wewin-border px-3 py-1.5 font-medium disabled:opacity-40"
              >
                Trước
              </button>
              <button
                type="button"
                disabled={page >= data.totalPages || loading}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-wewin-border px-3 py-1.5 font-medium disabled:opacity-40"
              >
                Sau
              </button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
