"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, CheckCircle2, X } from "lucide-react";
import { refreshSidebarNotices } from "@/lib/sidebar-notices-events";
import { cachedFetch, peekCache, setCache } from "@/lib/client-cache";

const POLL_MS = 60_000;
const MY_TASKS_CACHE_KEY = "/api/workspace/my-tasks";
const MY_TASKS_TTL_MS = 45_000;
const POPUP_FLAG = "wewin_show_task_notify";

type NoticeTask = {
  id: string;
  name: string;
  status: "todo" | "doing" | "blocked" | "done";
  priority: "normal" | "high" | "urgent";
  due: string;
  dueTime: string;
  submittedAt: string;
  reviewNote?: string;
  canComplete: boolean;
  updated: string;
  teamName: string;
  projectName: string;
  overdue: boolean;
};

type Payload = {
  today: string;
  openCount: number;
  overdueCount: number;
  items: NoticeTask[];
  code?: string;
  message?: string;
};

const STATUS_LABEL: Record<NoticeTask["status"], string> = {
  todo: "Chưa bắt đầu",
  doing: "Đang thực hiện",
  blocked: "Đang vướng",
  done: "Hoàn thành",
};

function dateText(date: string) {
  return date ? date.split("-").reverse().join("/") : "—";
}

export function PanelTaskNotifications({ canComplete, noticeCount, userId }: {
  canComplete: boolean;
  noticeCount?: number;
  userId: string;
}) {
  const cacheKey = MY_TASKS_CACHE_KEY + ":" + userId;
  const [open, setOpen] = useState(false);
  const [popup, setPopup] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [data, setData] = useState<Payload | null>(() =>
    peekCache<Payload>(cacheKey),
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const fetchedOnce = useRef(false);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const body = await cachedFetch<Payload>(
        cacheKey,
        async () => {
          const res = await fetch(MY_TASKS_CACHE_KEY, {
            cache: "no-store",
            signal: AbortSignal.timeout(8_000),
          });
          const json = (await res.json().catch(() => null)) as Payload | null;
          if (!res.ok) {
            throw new Error(json?.message || json?.code || "LOAD_FAILED");
          }
          return json as Payload;
        },
        MY_TASKS_TTL_MS,
        { force },
      );
      setError(null);
      setData(body);
      return body;
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "FETCH_FAILED");
      return null;
    } finally {
      setLoading(false);
    }
  }, [cacheKey]);

  useEffect(() => {
    let cancelled = false;
    try {
      if (!fetchedOnce.current && sessionStorage.getItem(POPUP_FLAG) === "1") {
        void load(false).then(body => {
          if (cancelled || fetchedOnce.current) return;
          fetchedOnce.current = true;
          sessionStorage.removeItem(POPUP_FLAG);
          if (body && body.openCount > 0) setPopup(true);
        }).catch(() => undefined);
      }
    } catch {
      /* A browser can block sessionStorage. */
    }
    return () => { cancelled = true; };
  }, [load]);

  useEffect(() => {
    if (!open && !popup) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(false);
    }, POLL_MS);

    function onVisible() {
      if (document.visibilityState === "visible") void load(false);
    }
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, open, popup]);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  async function completeTask(task: NoticeTask) {
    if (busyId) return;
    if (!window.confirm("Chỉ cần MỘT người báo hoàn thành là áp dụng cho TẤT CẢ người được giao. Những người còn lại không cần bấm. Công việc sẽ chờ admin xác nhận. Bạn chắc chắn muốn báo hoàn thành?")) return;
    setBusyId(task.id);
    try {
      const res = await fetch(`/api/workspace/my-tasks/${task.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updated: task.updated }),
      });
      const body = (await res.json().catch(() => null)) as Payload | null;
      if (!res.ok) {
        setError(body?.message || body?.code || "COMPLETE_FAILED");
        return;
      }
      if (body) setCache(cacheKey, body, MY_TASKS_TTL_MS);
      setData(body);
      setError(null);
      refreshSidebarNotices();
    } catch {
      setError("FETCH_FAILED");
    } finally {
      setBusyId(null);
    }
  }

  const count = data?.openCount ?? 0;
  const badgeCount = noticeCount ?? count;
  const overdueCount = data?.overdueCount ?? 0;

  function TaskList({ forPopup }: { forPopup?: boolean }) {
    if (!data && loading) return <p className="px-3 py-4 text-sm text-zinc-500" role="status">Đang tải công việc…</p>;
    if (error && !data) {
      return (
        <p className="px-3 py-4 text-sm text-rose-700">
          Không tải được thông báo ({error}).
        </p>
      );
    }
    if (!data?.items.length) {
      return (
        <p className="px-3 py-4 text-sm text-zinc-500">
          Không có công việc chưa hoàn thành.
        </p>
      );
    }
    return (
      <ul className={`divide-y divide-zinc-100 ${forPopup ? "max-h-[50vh] overflow-y-auto" : "max-h-80 overflow-y-auto"}`}>
        {data.items.map((task) => (
          <li key={task.id} className="px-3 py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-wewin-navy">
                  {task.name}
                </p>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {[task.teamName, task.projectName, STATUS_LABEL[task.status]]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p
                  className={`mt-1 text-xs font-medium ${
                    task.overdue ? "text-rose-700" : "text-zinc-600"
                  }`}
                >
                  Hạn {dateText(task.due)} {task.dueTime || "23:59"}
                  {task.submittedAt ? " · Chờ admin xác nhận" : ""}
                  {task.overdue ? " · Quá hạn" : ""}
                </p>
                {task.reviewNote && !task.submittedAt ? (
                  <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
                    Cần sửa: {task.reviewNote}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                disabled={!!busyId || !!task.submittedAt}
                hidden={!canComplete || !task.canComplete}
                onClick={() => void completeTask(task)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                {busyId === task.id ? "…" : task.submittedAt ? "Đã báo hoàn thành" : "Báo hoàn thành"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen(!open);
          if (!open) void load();
        }}
        className="relative grid h-10 w-10 place-items-center rounded-lg text-white/90 hover:bg-white/10"
        aria-label="Thông báo công việc"
        aria-expanded={open}
      >
        <Bell className="h-5 w-5" aria-hidden />
        {badgeCount > 0 ? (
          <span className="absolute right-1.5 top-1.5 grid min-w-[1.1rem] place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-4 text-white">
            {badgeCount > 99 ? "99+" : badgeCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="fixed right-3 top-16 z-50 max-h-[calc(100dvh-5rem)] w-[min(100vw-1.5rem,22rem)] overflow-y-auto rounded-xl border border-wewin-border bg-white text-zinc-900 shadow-xl md:absolute md:right-0 md:top-full md:mt-2">
          <div className="flex items-center justify-between border-b border-zinc-100 px-3 py-2.5">
            <div>
              <p className="text-sm font-semibold text-wewin-navy">
                Công việc được giao
              </p>
              <p className="text-[11px] text-zinc-500">
                {count} chưa xong
                {overdueCount ? ` · ${overdueCount} quá hạn` : ""}
              </p>
            </div>
            <Link
              href="/workspace"
              className="text-xs font-semibold text-wewin-accent-blue hover:underline"
              onClick={() => setOpen(false)}
            >
              Workspace
            </Link>
          </div>
          <TaskList />
        </div>
      ) : null}

      {popup ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <button
            type="button"
            className="wewin-curtain-backdrop absolute inset-0 bg-wewin-navy/50"
            aria-label="Đóng"
            onClick={() => setPopup(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="task-notify-title"
            className="wewin-curtain-popup relative z-[81] max-h-[calc(100dvh-2rem)] w-[min(100%,28rem)] overflow-y-auto rounded-2xl border border-wewin-border bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-wewin-gold">
                  Nhắc việc
                </p>
                <h2
                  id="task-notify-title"
                  className="mt-1 text-lg font-bold text-wewin-navy"
                >
                  Công việc & deadline chưa hoàn thành
                </h2>
                <p className="mt-1 text-sm text-zinc-600">
                  Bạn có {count} việc chưa xong
                  {overdueCount ? ` (trong đó ${overdueCount} quá hạn)` : ""}.
                </p>
              </div>
              <button
                type="button"
                className="grid h-9 w-9 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
                onClick={() => setPopup(false)}
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <TaskList forPopup />
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-100 px-4 py-3">
              <Link
                href="/workspace"
                className="rounded-lg border border-wewin-border px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                onClick={() => setPopup(false)}
              >
                Mở Workspace
              </Link>
              <button
                type="button"
                className="rounded-lg bg-wewin-navy px-3 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover"
                onClick={() => setPopup(false)}
              >
                Đã hiểu
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
