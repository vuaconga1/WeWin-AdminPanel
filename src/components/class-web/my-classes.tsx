"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronRight,
  RefreshCw,
  CalendarDays,
  BookOpen,
  CircleAlert,
  Search,
  Clock3,
} from "lucide-react";
import { dayVN, type Staff } from "@/lib/class-web";
import { asDate, foldText } from "@/lib/class-sessions";
import type { listClasses } from "@/server/class-web/classes";
import { Editor } from "./editor";
import { request, lostAccess, readError } from "./request";
import { ReadState, Skeleton, updated } from "./read-state";
import v from "./view.module.css";
import s from "./style.module.css";

type Result = Awaited<ReturnType<typeof listClasses>>;
type Identity = {
  name: string;
  classes: string[];
  users: { id: string; username: string }[];
  links: { scope: string; userId: string }[];
};
export function roleLabels(roles: string[]) {
  return roles
    .map((r) => (r === "TA" ? "Trợ giảng" : r === "GV2" ? "Giáo viên 2" : "Giáo viên"))
    .join(", ");
}
export function StaffLine({ staff }: { staff: Staff }) {
  return (
    <span>
      {staff.map((p) => roleLabels([p.role]) + ": " + p.name).join(" · ") || "Chưa có phân công"}
    </span>
  );
}
export function MyClasses({ id, account }: { id?: string; account: string }) {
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
        <Directory account={account} />
      )}
    </div>
  );
}
type Row = Result["rows"][number];
const matchRole = (row: Row, role: string) => !role || row.roles.some((r) => r.startsWith(role));
const filters = [
  "Tất cả trạng thái",
  "Học hôm nay",
  "Cần kiểm tra",
  "Đã có dữ liệu",
  "Đang chờ hoặc đang tải",
  "Không tải được",
  "Dữ liệu cũ",
];

function Directory({ account }: { account: string }) {
  const [data, setData] = useState<Result>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const [tab, setTab] = useState(""),
    [branch, setBranch] = useState(""),
    [q, setQ] = useState(""),
    [filter, setFilter] = useState(0);
  const position = useRef<number | null>(null),
    seq = useRef(0);
  const key = "class-list:" + account;
  const load = useCallback(async () => {
    const token = ++seq.current;
    setLoading(true);
    try {
      const next = await request<Result>("/api/my-classes");
      if (token === seq.current) {
        setData(next);
        setError("");
      }
    } catch (e) {
      if (token === seq.current) {
        if (lostAccess(e)) setData(undefined);
        setError(readError(e));
      }
    } finally {
      if (token === seq.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
      if (saved) {
        const prev = JSON.parse(saved);
        if (Date.now() - prev.when < 3600000) {
          setTab(prev.tab);
          setBranch(prev.branch);
          setQ(prev.q);
          setFilter(prev.filter);
          position.current = prev.y;
        }
      }
    } catch {
      /* Browser storage can be disabled. */
    }
    const refresh = () => {
      if (!document.hidden) void load();
    };
    void load();
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      seq.current++;
    };
  }, [load, key]);
  useEffect(() => {
    if (!data) return;
    if (position.current != null) {
      window.scrollTo(0, position.current);
      position.current = null;
    }
    if (!data.validUntil) return;
    const timer = setTimeout(
      () => {
        setData(undefined);
        void load();
      },
      Math.max(0, data.validUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [data, load]);
  function remember() {
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({ tab, branch, q, filter, y: window.scrollY, when: Date.now() }),
      );
    } catch {}
  }
  const today = dayVN();
  const query = foldText(q.trim());
  const base = (data?.rows || []).filter(
    (c) =>
      (!branch || c.branch === branch) &&
      foldText([c.name, c.code, ...c.staff.map((p) => p.name)].join(" ")).includes(query),
  );
  const matches = (c: Row) =>
    [
      true,
      c.rank !== 3,
      c.needsCheck,
      c.readState === "ready",
      ["empty", "queued", "loading"].includes(c.readState),
      c.readState === "error",
      c.readState === "stale",
    ][filter];
  const available = base.filter(matches);
  const rows = available
    .filter((c) => data?.manager || matchRole(c, tab))
    .sort(
      (a, b) => a.rank - b.rank || a.start.localeCompare(b.start) || a.name.localeCompare(b.name, "vi"),
    );
  const groups = [
    { title: "Lịch học hôm nay", icon: CalendarDays, rows: rows.filter((c) => c.rank !== 3) },
    { title: "Các lớp khác", icon: BookOpen, rows: rows.filter((c) => c.rank === 3) },
  ];
  const counts = [
    base.length,
    base.filter((c) => c.rank !== 3).length,
    base.filter((c) => c.needsCheck).length,
  ];
  const icons = [BookOpen, CalendarDays, CircleAlert];
  return (
    <>
      <div className={s.head}>
        <div>
          <small>WeWIN Education</small>
          <h1>Lớp của tôi</h1>
          <p>
            {new Date().toLocaleDateString("vi-VN", { dateStyle: "full", timeZone: "Asia/Ho_Chi_Minh" })}
            {data && !data.manager
              ? " · Hôm nay bạn có " + data.rows.filter((c) => c.rank !== 3).length + " lớp"
              : ""}
          </p>
        </div>
        <div className={v.actions}>
          {data?.readOnly && <span className={v.readonly}>Chỉ xem</span>}
          <button onClick={load} disabled={loading}>
            <RefreshCw aria-hidden size={16} />
            {loading ? "Đang tải…" : "Làm mới"}
          </button>
        </div>
      </div>
      {error && (
        <p role="alert">
          {error} <button onClick={load}>Thử lại</button>
        </p>
      )}
      {!data && loading && <Skeleton label="Đang tải danh sách lớp…" />}
      {data && (
        <>
          {data.manager && (
            <div className={v.stats}>
              {["Tổng số lớp", "Học hôm nay", "Cần kiểm tra"].map((label, i) => {
                const Icon = icons[i];
                return (
                  <button key={label} onClick={() => setFilter(i)} aria-pressed={filter === i}>
                    <Icon size={21} aria-hidden />
                    <span>{label}</span>
                    <strong>{counts[i]}</strong>
                  </button>
                );
              })}
            </div>
          )}
          <div className={v.filters}>
            <label className={v.query}>
              <Search size={18} aria-hidden />
              <input
                type="search"
                aria-label="Tìm lớp hoặc giáo viên"
                placeholder="Tên lớp, mã lớp, giáo viên…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </label>
            <select aria-label="Cơ sở" value={branch} onChange={(e) => setBranch(e.target.value)}>
              <option value="">Tất cả cơ sở</option>
              <option>NTL</option>
              <option>XVNT</option>
            </select>
            <select aria-label="Trạng thái" value={filter} onChange={(e) => setFilter(+e.target.value)}>
              {filters.map((x, i) => (
                <option key={x} value={i}>
                  {x}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                setTab("");
                setBranch("");
                setFilter(0);
                setQ("");
              }}
            >
              Xóa lọc
            </button>
          </div>
          {!data.manager && (
            <div className={v.chips}>
              {[
                ["", "Tất cả"],
                ["GV", "Giáo viên"],
                ["TA", "Trợ giảng"],
              ].map(([role, title]) => (
                <button key={role} onClick={() => setTab(role)} aria-pressed={tab === role}>
                  {title} ({available.filter((c) => matchRole(c, role)).length})
                </button>
              ))}
            </div>
          )}
          <p role="status">
            {rows.length} lớp · {branch || "Tất cả cơ sở"}
          </p>
          {!rows.length && (
            <p className={s.block}>
              {data.rows.length
                ? "Không có lớp phù hợp. Hãy thử xóa bộ lọc."
                : "Chưa có lớp được xác minh. Vui lòng liên hệ Học vụ."}
            </p>
          )}
          {groups.map(
            ({ title, icon: Icon, rows: items }) =>
              items.length > 0 && (
                <section key={title} className={s.block}>
                  <h2>
                    <Icon size={20} aria-hidden />
                    {title} <span className={v.count}>{items.length}</span>
                  </h2>
                  {items.map((c) => (
                    <Link
                      key={c.id}
                      className={v.row}
                      href={"/my-classes/" + c.id}
                      prefetch={false}
                      onClick={remember}
                    >
                      <div>
                        {c.start && (
                          <span className={v.time}>
                            <Clock3 aria-hidden size={15} />
                            {c.start}
                            {c.end ? " – " + c.end : ""} ·{" "}
                            {c.rank === 0 ? "Đang học" : c.rank === 1 ? "Sắp học" : "Đã qua giờ"}
                          </span>
                        )}
                        <strong>{c.name}</strong>
                        <p>
                          {c.code} · {c.branch} ·{" "}
                          {c.size ? c.size + " học viên" : "Chưa có học viên trong danh sách"}
                        </p>
                      </div>
                      <div>
                        {data.manager ? <StaffLine staff={c.staff} /> : <b>{roleLabels(c.roles)}</b>}
                        <p>{c.schedule || "Chưa có lịch học"}</p>
                      </div>
                      <div>
                        <ReadState
                          state={c.needsCheck && c.readState === "ready" ? "check" : c.readState}
                        />
                        {c.rank === 3 && c.lastDay && c.lastDay !== today && (
                          <p>Buổi gần nhất: {asDate(c.lastDay)}</p>
                        )}
                        {c.rank !== 1 &&
                          (c.rank < 3 || c.lastDay === today) &&
                          c.size > 0 &&
                          c.pendingAttendance != null &&
                          !c.needsCheck &&
                          c.readState === "ready" && (
                            <p>
                              {c.pendingAttendance
                                ? c.pendingAttendance + " chưa điểm danh"
                                : "Đã điểm danh"}{" "}
                              · {c.hasLesson ? "Đã có báo bài" : "Chưa có báo bài"}
                            </p>
                          )}
                        {c.updatedAt && <small>{updated(c.updatedAt)}</small>}
                      </div>
                      <span className={v.open}>
                        Xem lớp <ChevronRight size={16} aria-hidden />
                      </span>
                    </Link>
                  ))}
                </section>
              ),
          )}
          {data.admin && <Identities reload={load} />}
        </>
      )}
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
