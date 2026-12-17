"use client";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, RefreshCw, CalendarDays, BookOpen } from "lucide-react";
import { scheduleTime, dayVN, type Staff } from "@/lib/class-web";
import type { listClasses } from "@/server/class-web/classes";
import { Editor } from "./editor";
import { request, clock } from "./request";
import s from "./style.module.css";

type Result = Awaited<ReturnType<typeof listClasses>>;
type Identity = {
  name: string;
  classes: string[];
  users: { id: string; username: string }[];
  links: { scope: string; userId: string }[];
};
const fold = (v: string) =>
  v
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
export function roleLabels(roles: string[]) {
  return roles
    .map((r) => (r === "TA" ? "Trợ giảng" : r === "GV2" ? "Giáo viên 2" : "Giáo viên"))
    .join(", ");
}
export function StaffLine({ staff }: { staff: Staff }) {
  return <span>{staff.map((p) => p.role + ": " + p.name).join(" · ") || "Chưa có phân công"}</span>;
}
export function MyClasses({ id }: { id?: string }) {
  return (
    <div className={s.page}>
      {id ? (
        <>
          <Link className={s.back} href="/my-classes">
            <ArrowLeft size={17} />
            Lớp của tôi
          </Link>
          <Editor id={id} />
        </>
      ) : (
        <Directory />
      )}
    </div>
  );
}
function Directory() {
  const [data, setData] = useState<Result>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const [tab, setTab] = useState(""),
    [q, setQ] = useState(""),
    [branch, setBranch] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await request("/api/my-classes"));
      setError("");
    } catch (e) {
      setData(undefined);
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (!document.hidden) void load();
    }, 120000);
    return () => clearInterval(t);
  }, [load]);
  const now = new Date(),
    today = dayVN();
  const all = (data?.rows || []).map((c) => ({ ...c, time: scheduleTime(c.schedule, today) }));
  const matches = (roles: string[], filter: string) => !filter || roles.some((r) => r.startsWith(filter));
  const rows = all
    .filter(
      (c) =>
        matches(c.roles, tab) &&
        (!branch || branch === c.branch) &&
        fold(c.name + " " + c.code).includes(fold(q.trim())),
    )
    .sort(
      (a, b) =>
        (a.time || "99").localeCompare(b.time || "99") ||
        Number(a.locked) - Number(b.locked) ||
        a.name.localeCompare(b.name, "vi"),
    );
  const groups = [
    { title: "Lịch dạy hôm nay", items: rows.filter((c) => c.time), icon: CalendarDays },
    {
      title: "Đang làm hoặc cần kiểm tra",
      items: rows.filter((c) => !c.time && (c.issue || (c.started && !c.locked))),
      icon: BookOpen,
    },
    {
      title: "Các lớp khác",
      items: rows.filter((c) => !c.time && !c.issue && (!c.started || c.locked)),
      icon: BookOpen,
    },
  ];
  return (
    <>
      <div className={s.head}>
        <div>
          <small>WeWIN Education</small>
          <h1>Lớp của tôi</h1>
          <p>
            {now.toLocaleDateString("vi-VN", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
              timeZone: "Asia/Ho_Chi_Minh",
            })}
          </p>
        </div>
        <button onClick={load} disabled={loading} aria-label="Làm mới danh sách">
          <RefreshCw size={16} />
          Làm mới
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <div className={s.tools}>
            <div className={s.tabs}>
              {[
                ["", "Tất cả"],
                ["GV", "Giáo viên"],
                ["TA", "Trợ giảng"],
              ]
                .filter(([id]) => !data.manager || !id)
                .map(([id, label]) => (
                  <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
                    {label} ({all.filter((c) => matches(c.roles, id)).length})
                  </button>
                ))}
            </div>
            <select aria-label="Cơ sở" value={branch} onChange={(e) => setBranch(e.target.value)}>
              <option value="">Tất cả cơ sở</option>
              <option>NTL</option>
              <option>XVNT</option>
            </select>
            <input
              type="search"
              aria-label="Tìm lớp"
              placeholder="Tên hoặc mã lớp"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          {!rows.length && (
            <p className={s.block}>
              {all.length
                ? "Không có lớp khớp bộ lọc."
                : "Chưa có lớp được xác minh. Vui lòng kiểm tra phân công hoặc liên hệ Academic."}
            </p>
          )}
          {groups.map(
            ({ title, items, icon: Icon }) =>
              items.length > 0 && (
                <section key={title} className={s.block}>
                  <h2>
                    <Icon size={20} />
                    {title} ({items.length})
                  </h2>
                  {items.map((c) => (
                    <Link key={c.id} className={s.classRow} href={"/my-classes/" + c.id} prefetch={false}>
                      <div>
                        <b>{c.name}</b>
                        <p>
                          {c.code} · {c.branch} · {c.size} học viên
                        </p>
                      </div>
                      <div>
                        <strong>{roleLabels(c.roles) || "Quản lý"}</strong>
                        <p>{c.schedule || "Chưa có lịch"}</p>
                      </div>
                      <div>
                        <span className={c.issue ? s.warn : s.badge}>
                          {c.issue
                            ? "Cần kiểm tra"
                            : c.locked
                              ? "Buổi đã khóa"
                              : c.time
                                ? "Hôm nay " + c.time
                                : "Vào lớp"}
                        </span>
                        {c.pendingAttendance != null && (
                          <p>
                            {c.pendingAttendance
                              ? c.pendingAttendance + " chưa điểm danh"
                              : "Đã điểm danh"}{" "}
                            · {c.hasLesson ? "Đã nhập báo bài" : "Chưa nhập báo bài"}
                          </p>
                        )}
                        <p>{clock(c.updatedAt)}</p>
                      </div>
                      <ChevronRight size={19} />
                    </Link>
                  ))}
                </section>
              ),
          )}
          {data.admin && <Identities reload={load} />}
        </>
      )}
      {loading && !data && <p role="status">Đang tải lớp…</p>}
    </>
  );
}
function Identities({ reload }: { reload: () => Promise<void> }) {
  const [list, setList] = useState<Identity[]>(),
    [error, setError] = useState("");
  const fetchList = async (body?: unknown) => {
    try {
      setList(await request("/api/admin/teaching-identities", body));
      setError("");
      if (body) await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <details
      className={s.block}
      onToggle={(e) => {
        if (e.currentTarget.open && !list) void fetchList();
      }}
    >
      <summary>Xử lý trùng tài khoản phân công (Admin)</summary>
      {error && <p role="alert">{error}</p>}
      {list?.length === 0 && <p>Không có tên nào cần xác minh.</p>}
      {list?.map((x) => (
        <div key={x.name} className={s.person}>
          <b>{x.name}</b>
          {!x.users.length ? (
            <p>Chưa có tài khoản trùng khớp: {x.classes.join(", ")}</p>
          ) : (
            <>
              <p>
                Chỉ chọn tài khoản chính nếu các tài khoản cùng một người. Nếu khác người, chỉ gán theo
                lớp.
              </p>
              {["*", ...x.classes].map((scope) => (
                <form
                  key={scope + JSON.stringify(x.links)}
                  className={s.tools}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const userId = new FormData(e.currentTarget).get("user");
                    if (
                      confirm(
                        "Xác nhận phân công cho " +
                          x.name +
                          " tại " +
                          (scope === "*" ? "mọi lớp trùng tên" : scope) +
                          "?",
                      )
                    )
                      void fetchList({ name: x.name, scope, userId });
                  }}
                >
                  <label>
                    {scope === "*" ? "Tài khoản chính" : scope}{" "}
                    <select
                      name="user"
                      defaultValue={x.links.find((l) => l.scope === scope)?.userId || ""}
                    >
                      <option value="">Không chỉ định</option>
                      {x.users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.username}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button>Lưu phân công</button>
                </form>
              ))}
            </>
          )}
        </div>
      ))}
    </details>
  );
}
