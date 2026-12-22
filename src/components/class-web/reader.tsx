"use client";
import { useEffect, useState, useRef, type ReactNode } from "react";
import {
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  History,
  MessageSquareText,
  NotebookPen,
  LockKeyhole,
  PencilLine,
  ArrowRight,
} from "lucide-react";
import { dayVN, lessonFields, type Board, type Roster } from "@/lib/class-web";
import {
  asDate,
  combineDay,
  defaultDay,
  emptyDay,
  foldText,
  liveDays,
  meaningful,
  slots,
  type DayData,
} from "@/lib/class-sessions";
import type { detail, calendar } from "@/server/class-web/classes";
import type { Table } from "@/server/academic/contract";
import { request, readError, lostAccess } from "./request";
import { StaffLine, roleLabels } from "./my-classes";
import { ReadState, Skeleton, updated } from "./read-state";
import s from "./style.module.css";
import v from "./view.module.css";

type Detail = Awaited<ReturnType<typeof detail>>;
type Calendar = Awaited<ReturnType<typeof calendar>>;
const titles = [
  "Buổi học",
  "Điểm danh",
  "Điểm buổi học",
  "Báo bài",
  "Bài kiểm tra",
  "Nhận xét",
  "Lịch sử",
];
const icons = [
  CalendarDays,
  CheckSquare,
  NotebookPen,
  BookOpen,
  ClipboardList,
  MessageSquareText,
  History,
];
const skills: Record<string, string> = {
  L: "Nghe",
  R: "Đọc",
  W: "Viết",
  S: "Nói",
  "R&W": "Đọc và viết",
};
const vnDay = (d: string) =>
  new Date(d + "T00:00:00Z").toLocaleDateString("vi-VN", {
    weekday: "long",
    timeZone: "Asia/Ho_Chi_Minh",
  }) +
  ", " +
  asDate(d);

function usePart<T>(url: string, refresh: () => void) {
  const [result, set] = useState<{ url: string; value?: T; error?: string }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!url) return;
    let current = true;
    request<T>(url)
      .then((value) => {
        if (current) set({ url, value });
      })
      .catch((e) => {
        if (!current) return;
        set({ url, error: readError(e) });
        if (lostAccess(e)) refresh();
      });
    return () => {
      current = false;
    };
  }, [url, attempt, refresh]);
  const part = result?.url === url ? result : undefined;
  return {
    value: part?.value,
    notice: part?.error ? (
      <p role="alert">
        {part.error}{" "}
        <button
          onClick={() => {
            set(undefined);
            retry((n) => n + 1);
          }}
        >
          Thử lại
        </button>
      </p>
    ) : url && !part ? (
      <Skeleton label="Đang tải dữ liệu đã lưu…" />
    ) : null,
  };
}

function Text({ value, links = false }: { value: string; links?: boolean }) {
  if (!meaningful(value)) return <span className={v.muted}>Chưa có nội dung</span>;
  if (!links) return <span className={v.copy}>{value}</span>;
  return (
    <span className={v.copy}>
      {value.split(/(https?:\/\/[^\s<>"']+)/gi).map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer">
            Mở tài liệu {Math.ceil(i / 2)} ↗
          </a>
        ) : (
          part
        ),
      )}
    </span>
  );
}

function People({
  students,
  columns,
  values,
}: {
  students: Roster;
  columns: string[];
  values: (code: string, i: number) => ReactNode[];
}) {
  if (!students.length) return <p>Không có học viên để hiển thị.</p>;
  return (
    <table className={v.people}>
      <thead>
        <tr>
          <th scope="col">Học viên</th>
          {columns.map((label, i) => (
            <th key={i} scope="col">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {students.map(({ name, code }, i) => (
          <tr key={code + ":" + i}>
            <th scope="row">
              {name}
              <small>{code}</small>
            </th>
            {values(code, i).map((val, j) => (
              <td key={j}>
                <span aria-hidden="true" className={v.mobileLabel}>
                  {columns[j]}
                </span>
                <div>{val}</div>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Report({ day }: { day: DayData }) {
  return (
    <div className={v.grid}>
      {lessonFields.map((label, i) => (
        <article className={v.note} key={label}>
          <h3>{label}</h3>
          <Text value={day.lesson[i]} links={i >= 3} />
        </article>
      ))}
    </div>
  );
}
function Attendance({
  day,
  board,
  overview,
  missing,
}: {
  day: DayData;
  board?: Board | null;
  overview: boolean;
  missing: boolean;
}) {
  const [filter, set] = useState("");
  const unknown = missing ? "Chưa có dữ liệu" : "Chưa điểm danh";
  const options = Array.from(
    new Set([...(board?.attendance || []), ...Object.values(day.marks), unknown]),
  );
  const label = (code: string) => day.marks[code] || unknown;
  const counts = options.map((x) => day.roster.filter((r) => label(r.code) === x).length);
  const selected = day.roster.filter((r) => !filter || label(r.code) === filter);
  return (
    <>
      {!overview && (
        <div className={v.chips}>
          <button aria-pressed={!filter} onClick={() => set("")}>
            Tất cả ({day.roster.length})
          </button>
          {options.map((x, i) => (
            <button key={x} aria-pressed={filter === x} onClick={() => set(x)}>
              {x} ({counts[i]})
            </button>
          ))}
        </div>
      )}
      <People
        students={selected}
        columns={overview ? ["Điểm danh", "Điểm buổi học"] : ["Điểm danh"]}
        values={(code) => {
          const mark = (
            <span className={v.mark} data-kind={label(code)}>
              {label(code)}
            </span>
          );
          return overview ? [mark, day.daily[code] || "—"] : [mark];
        }}
      />
    </>
  );
}

function DailySection({
  tab,
  day,
  board,
  missing = false,
}: {
  tab: number;
  day: DayData;
  board?: Board | null;
  missing?: boolean;
}) {
  if (tab === 3) return <Report day={day} />;
  if (tab === 2)
    return (
      <People
        students={day.roster}
        columns={["Điểm / nhận xét"]}
        values={(code) => [day.daily[code] || "Chưa có điểm"]}
      />
    );
  return (
    <Attendance
      overview={tab === 0}
      day={day}
      board={board}
      missing={missing || (!board && !Object.keys(day.marks).length)}
    />
  );
}

function Tests({ board, students, enter }: { board: Board; students: Roster; enter?:(id:string)=>void }) {
  const [id, choose] = useState("");
  const test = board.tests.find((t) => t.id === id) ?? board.tests.at(-1);
  if (!test)
    return <p>Chưa tìm thấy bài kiểm tra. Nếu lớp đã có điểm, hãy nhờ Học vụ kiểm tra mẫu bài.</p>;
  return (
    <>
      <label className={v.picker}>
        Mini/Mocktest
        <select value={test.id} onChange={(e) => choose(e.target.value)}>
          {board.tests.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      {enter && <button className={s.primary} onClick={()=>enter(test.id)}>Mở bài kiểm tra · {test.label}</button>}
      <People
        students={students}
        columns={test.skills.map((x) => skills[x] || x)}
        values={(code) =>
          test.skills.map(
            (_, i) => board.values["T:" + test.id + ":" + i + ":" + code] || "Chưa có điểm",
          )
        }
      />
    </>
  );
}

function Feedback({ board, students }: { board: Board; students: Roster }) {
  const [q, find] = useState(""),
    [id, choose] = useState("");
  const list = students.filter((r) => foldText(r.name + " " + r.code).includes(foldText(q.trim())));
  const i = Math.max(
      0,
      list.findIndex((r) => r.code === id),
    ),
    current = list[i];
  return (
    <>
      <p>Nhận xét hiện tại của lớp. Để xem các bản đã lưu, vào Lịch sử.</p>
      <div className={v.feedback}>
        <div>
          <input
            type="search"
            aria-label="Tìm học viên"
            placeholder="Tên hoặc mã học viên"
            value={q}
            onChange={(e) => find(e.target.value)}
          />
          <div className={v.choices}>
            {list.map((r) => (
              <button key={r.code} aria-pressed={r === current} onClick={() => choose(r.code)}>
                {r.name} · {r.code}
              </button>
            ))}
          </div>
          {current && (
            <select
              className={v.mobileSelect}
              aria-label="Chọn học viên"
              value={current.code}
              onChange={(e) => choose(e.target.value)}
            >
              {list.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name} · {r.code}
                </option>
              ))}
            </select>
          )}
        </div>
        {current ? (
          <div>
            <div className={v.between}>
              <div aria-live="polite">
                <h3>
                  {current.name} · {i + 1}/{list.length}
                </h3>
                <small>{current.code}</small>
              </div>
              <div className={v.actions}>
                <button
                  aria-label="Học viên trước"
                  disabled={!i}
                  onClick={() => choose(list[i - 1].code)}
                >
                  <ChevronLeft aria-hidden size={18} />
                </button>
                <button
                  aria-label="Học viên tiếp theo"
                  disabled={i === list.length - 1}
                  onClick={() => choose(list[i + 1].code)}
                >
                  <ChevronRight aria-hidden size={18} />
                </button>
              </div>
            </div>
            {board.feedback.map((x, j) => (
              <div className={v.criteria} key={j}>
                <h3>{x}</h3>
                <Text value={board.values["F:" + String.fromCharCode(67 + j) + ":" + current.code]} />
              </div>
            ))}
          </div>
        ) : (
          <p>Không tìm thấy học viên.</p>
        )}
      </div>
    </>
  );
}

type Saved = {
  periods: string[];
  labels?: string[];
  data: null | { status: string; payload: Table[] | null };
};
function SavedRecords({ url, reload }: { url: string; reload: () => void }) {
  const [kind, change] = useState("tests"),
    [period, choose] = useState(""),
    [index, setIndex] = useState(0);
  const saved = usePart<Saved>(
    url + "?section=" + kind + "&period=" + encodeURIComponent(period || "legacy"),
    reload,
  );
  const { periods = [], labels, data } = saved.value || {};
  useEffect(() => {
    if (periods.length && !periods.includes(period)) {
      choose(periods[0]);
      setIndex(0);
    }
  }, [period, periods]);
  const tables = data?.payload || [],
    table = tables[index];
  return (
    <>
      <div className={v.actions}>
        <select
          aria-label="Loại dữ liệu đã lưu"
          value={kind}
          onChange={(e) => {
            change(e.target.value);
            choose("");
            setIndex(0);
          }}
        >
          <option value="tests">Bài kiểm tra</option>
          <option value="feedback">Nhận xét đã phát hành</option>
        </select>
        {!!periods.length && (
          <select
            aria-label="Kỳ lưu"
            value={period}
            onChange={(e) => {
              choose(e.target.value);
              setIndex(0);
            }}
          >
            {periods.map((p, i) => (
              <option value={p} key={p}>
                {labels?.[i] || (p === "legacy" ? "Các kỳ cũ" : p.split("-").reverse().join("/"))}
              </option>
            ))}
          </select>
        )}
        {tables.length > 1 && (
          <select
            aria-label="Bài kiểm tra đã lưu"
            value={index}
            onChange={(e) => setIndex(+e.target.value)}
          >
            {tables.map((t, i) => (
              <option key={i} value={i}>
                {t.title}
              </option>
            ))}
          </select>
        )}
      </div>
      {saved.notice ||
        (data?.status === "error" ? (
          <p role="alert">Không đọc được kỳ đã chọn. Vui lòng liên hệ Học vụ.</p>
        ) : table ? (
          <>
            <h3>{table.title}</h3>
            <People
              students={table.rows.map(([code, name]) => ({ code, name }))}
              columns={table.columns.slice(2).map((s) => skills[s] || s)}
              values={(_, i) => table.rows[i].slice(2).map((v) => v || "—")}
            />
          </>
        ) : (
          <p>Chưa có {kind === "tests" ? "bài kiểm tra" : "nhận xét"} đã lưu cho kỳ này.</p>
        ))}
    </>
  );
}

export function Archive({
  url,
  dates,
  initial,
  reload,
}: {
  url: string;
  dates: string[];
  initial: string;
  reload: () => void;
}) {
  const [type, setType] = useState(1),
    [month, setMonth] = useState(initial.slice(0, 7)),
    [chosen, choose] = useState(initial);
  const months = Array.from(new Set(dates.map((d) => d.slice(0, 7)))).reverse();
  const current = months.includes(month) ? month : months[0];
  const inMonth = dates.filter((d) => d.startsWith(current));
  const day = inMonth.includes(chosen) ? chosen : inMonth.at(-1);
  const history = usePart<Calendar>(type < 4 && day ? url + "?section=calendar&day=" + day : "", reload);
  return (
    <>
      <div className={v.chips}>
        {["Điểm danh", "Điểm buổi học", "Báo bài", "Bài kiểm tra & nhận xét"].map((x, i) => (
          <button key={x} aria-pressed={type === i + 1} onClick={() => setType(i + 1)}>
            {x}
          </button>
        ))}
      </div>
      {type === 4 ? (
        <SavedRecords url={url} reload={reload} />
      ) : !day ? (
        <p>Chưa có buổi học đã lưu.</p>
      ) : (
        <>
          <div className={v.actions}>
            <select aria-label="Tháng đã lưu" value={current} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {m.split("-").reverse().join("/")}
                </option>
              ))}
            </select>
            <select aria-label="Buổi đã lưu" value={day} onChange={(e) => choose(e.target.value)}>
              {inMonth.map((d) => (
                <option value={d} key={d}>
                  {vnDay(d)}
                </option>
              ))}
            </select>
          </div>
          {history.notice ||
            (history.value?.session ? (
              <DailySection tab={type} key={day} day={history.value.session} />
            ) : (
              <p>Chưa có dữ liệu buổi này.</p>
            ))}
        </>
      )}
    </>
  );
}

export function ClassArchive({
  url,
  initial,
  reload,
}: {
  url: string;
  initial: string;
  reload: () => void;
}) {
  const archived = usePart<Calendar>(url + "?section=calendar", reload);
  return (
    <>
      {archived.notice}
      <Archive url={url} dates={archived.value?.dates || []} initial={initial} reload={reload} />
    </>
  );
}

export function Reader({ data, reload, error, startEntry }: {
  data: Detail; reload: () => void; error: string;
  startEntry?: (tab: number, day: string, testId?:string) => void;
}) {
  const [tab, change] = useState(0),
    [chosen, setDay] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const today = dayVN(),
    { board, roster } = data;
  const historyUrl = "/api/my-classes/" + data.id + "/history";
  const archived = usePart<Calendar>(historyUrl + "?section=calendar", reload);
  const live = board ? liveDays(board, roster, today) : {};
  const old = archived.value?.dates || [];
  const dates = Array.from(new Set([...old, ...data.days])).sort();
  const day = chosen || defaultDay(data.schedule, dates, today);
  const previous = dates.filter((d) => d < day).at(-1),
    next = dates.find((d) => d > day);
  const historic = old.includes(day);
  const past = usePart<Calendar>(
    historic && tab <= 3 ? historyUrl + "?section=calendar&day=" + day : "",
    reload,
  );
  const included = roster.filter((r) => board?.members.includes(r.code));
  // Don't flash today's roster while the archive is still loading.
  const datedOnly = historic || day < today;
  const unknownSize = datedOnly && !past.value?.session?.roster.length;
  const session = datedOnly
    ? combineDay(live[day], past.value?.session ?? emptyDay())
    : live[day] || emptyDay(included);
  const hours = slots(data.schedule, day);
  const open = (i: number) => {
    if (session && board && archived.value) setDay(day);
    change(i);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: false }));
  };
  const attending = session?.roster.filter((r) => session.marks[r.code]).length || 0;
  const scored = session?.roster.filter((r) => session.daily[r.code]).length || 0;
  const count = session?.roster.length || 0;
  const lesson = session?.lesson.some(meaningful);
  const todayHasClass = slots(data.schedule, today).length > 0;
  const closest = day !== today && !todayHasClass && day === dates.at(-1);
  const loadingArchive = tab <= 3 && !chosen && !todayHasClass && !data.days.length && !archived.value;
  const waiting = historic && !live[day] ? past.notice : loadingArchive ? archived.notice : null;
  const checkingSaved = historic && live[day] && tab <= 3 && !past.value;
  const missing = (!historic && !live[day]) || (datedOnly && !attending);
  useEffect(() => {
    if (!chosen && board && archived.value) setDay(day);
  }, [chosen, board, archived.value, day]);
  return (
    <>
      <div className={s.head}>
        <div>
          <small>
            WeWIN Education · {data.code} · {data.branch}
          </small>
          <h1>{data.name}</h1>
          <p>
            {roleLabels(data.roles) || "Quản lý"} · {data.size ?? roster.length} học viên hiện tại
          </p>
          <p>{data.schedule || "Chưa có lịch học"}</p>
        </div>
        {startEntry ? (
          <button type="button" onClick={() => startEntry(1, today)}>
            <PencilLine size={17} aria-hidden /> {data.canEdit ? "Nhập liệu hôm nay" : "Kiểm tra và gửi"}
          </button>
        ) : <span className={v.readonly}><LockKeyhole size={15} aria-hidden />Chỉ xem</span>}
      </div>
      <div className={v.between} role="status">
        <p>{startEntry
          ? data.drafts.length ? "Có dữ liệu đang chờ ghi vào Google Sheets. Mở phần nhập liệu để kiểm tra."
            : data.canPublish ? "Kiểm tra nội dung và người nhận trước khi gửi. Chỉ gửi ở một nơi."
            : "Bạn có thể nhập trên web. Gửi báo bài và Zalo vẫn thực hiện trên Google Sheets."
          : "Bạn đang xem dữ liệu lớp. Việc nhập liệu vẫn thực hiện trên Google Sheets."}</p>
        <div className={v.actions}>
          <ReadState state={data.readState} />
          <small>{updated(data.updatedAt)}</small>
        </div>
      </div>
      {error && (
        <p role="alert">
          {error} <button onClick={reload}>Thử lại</button>
        </p>
      )}
      {data.readProblem && (
        <p className={v.notice}>
          {board ? "Chưa thể cập nhật. Bạn đang xem bản lưu gần nhất." : "Chưa tải được dữ liệu lớp."}{" "}
          {data.retryAt &&
            "Hệ thống sẽ thử lại từ " +
              new Date(data.retryAt).toLocaleTimeString("vi-VN", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Asia/Ho_Chi_Minh",
              }) +
              "."}
        </p>
      )}
      {data.issue && <p className={v.notice}>{data.issue}</p>}
      {board && !!data.excluded && (
        <div className={v.notice}>
          Đã xác nhận {data.verified} học viên.{" "}
          {data.manager ? (
            <details>
              <summary>{data.excluded} mã cần đối chiếu</summary>
              {roster
                .filter((r) => !board.members.includes(r.code))
                .map((r) => (
                  <div key={r.code}>
                    {r.name} · {r.code} — Chưa khớp hồ sơ lớp. Kiểm tra ghi danh, tên và liên kết hồ sơ.
                  </div>
                ))}
              {board.excluded
                .filter((code) => !roster.some((r) => r.code === code))
                .map((code) => (
                  <div key={code}>{code} — Không thuộc danh sách đang học.</div>
                ))}
            </details>
          ) : (
            "Một số hồ sơ chưa khớp. Vui lòng liên hệ Học vụ."
          )}
        </div>
      )}
      {tab <= 3 && (
        <div className={v.dateBar}>
          <label>
            <span>Ngày học</span>
            <select aria-label="Chọn ngày học" value={day} onChange={(e) => setDay(e.target.value)}>
              {Array.from(new Set([today, day, ...dates]))
                .sort()
                .reverse()
                .map((d) => (
                  <option key={d} value={d}>
                    {vnDay(d)}
                    {d === today ? " · Hôm nay" : ""}
                  </option>
                ))}
            </select>
          </label>
          <div>
            {!historic &&
              hours.map((t) => (
                <strong key={t.start}>
                  {t.start}
                  {t.end ? " – " + t.end : ""}{" "}
                </strong>
              ))}
            {closest && <small>Buổi gần nhất có dữ liệu</small>}
            {historic && (
              <small>{live[day] ? "Buổi học có dữ liệu lưu" : "Dữ liệu tại thời điểm lưu"}</small>
            )}
          </div>
          <div className={v.actions}>
            <button
              disabled={!previous}
              aria-label="Buổi trước"
              onClick={() => previous && setDay(previous)}
            >
              <ChevronLeft size={18} />
              <span>Buổi trước</span>
            </button>
            <button disabled={day === today} onClick={() => setDay(today)}>
              Hôm nay
            </button>
            <button disabled={!next} aria-label="Buổi sau" onClick={() => next && setDay(next)}>
              <span>Buổi sau</span>
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      )}
      <nav className={v.nav} aria-label="Thông tin lớp">
        {titles.map((label, i) => (
          <button key={i} aria-pressed={tab === i} onClick={() => open(i)}>
            {label}
          </button>
        ))}
      </nav>
      {tab !== 0 && (
        <div className={v.mobileNav}>
          <button onClick={() => open(0)}>
            <ChevronLeft size={16} /> Buổi học
          </button>
          <select value={tab} aria-label="Chuyển mục" onChange={(e) => open(+e.target.value)}>
            {titles.map((x, i) => (
              <option key={i} value={i}>
                {x}
              </option>
            ))}
          </select>
        </div>
      )}
      {!tab && (
        <nav aria-label="Xem thêm" className={v.shortcuts}>
          {icons.slice(1).map((Icon, i) => (
            <button key={i} onClick={() => open(i + 1)}>
              <Icon size={20} aria-hidden />
              {titles[i + 1]}
            </button>
          ))}
        </nav>
      )}
      <section className={s.block}>
        <h2 ref={heading} tabIndex={-1}>
          {tab === 0 ? "Tình hình buổi học" : titles[tab]}
        </h2>
        {startEntry && tab === 5 && board?.tests.length && data.canEdit ?
          <button onClick={()=>startEntry(5,today)}>Nhập nhận xét</button>:null}
        {startEntry &&
          tab <= 3 &&
          (data.manager || Date.now() < Date.parse(day + "T16:00:00Z") + 86400000) &&
          (!!live[day] || (day.slice(0, 7) === today.slice(0, 7) && !historic)) && (
          <div className={v.actions}>
            {(tab===0 || tab===1) && day===today && data.canEdit &&
              <button className={s.primary} onClick={()=>startEntry(1,day)}>Điểm danh hôm nay</button>}
            {(tab===0 || tab===2) && data.canEdit &&
              <button onClick={()=>startEntry(2,day)}>Nhập điểm · {asDate(day)}</button>}
            {(tab===0 || tab===3 || data.canPublish) &&
              <button onClick={()=>startEntry(3,day)}>{data.canPublish?"Kiểm tra báo bài":"Nhập báo bài"} · {asDate(day)}</button>}
          </div>
        )}
        {tab === 0 && (
          <p>
            <StaffLine staff={data.staff} />
          </p>
        )}
        {archived.value?.partial && tab !== 4 && tab !== 5 && (
          <p className={v.notice}>Một số kỳ lưu chưa đọc được. Hãy liên hệ Học vụ nếu thiếu buổi học.</p>
        )}
        {checkingSaved && past.notice}
        {tab === 6 ? (
          <>
            {archived.notice}
            <Archive url={historyUrl} dates={old} initial={day} reload={reload} />
          </>
        ) : !board && (!historic || tab > 3) ? (
          <div>
            {!data.readProblem && (
              <Skeleton label="Đang chuẩn bị dữ liệu lớp. Bạn có thể quay lại sau." />
            )}
            <button onClick={reload}>Kiểm tra lại</button>
          </div>
        ) : tab === 4 && board ? (
          <Tests board={board} students={included} enter={startEntry?(id)=>startEntry(4,today,id):undefined} />
        ) : tab === 5 && board ? (
          <Feedback board={board} students={included} />
        ) : waiting || !session ? (
          <>{waiting || "Không có dữ liệu buổi học."}</>
        ) : (
          <>
            {unknownSize && tab !== 3 && (
              <p className={v.notice}>
                Chưa có danh sách đầy đủ của buổi này. Chỉ hiển thị học viên có điểm hoặc điểm danh trong
                ngày.
              </p>
            )}
            {tab === 0 && (
              <div className={v.summary}>
                {[
                  [
                    "Điểm danh",
                    !count
                      ? "Chưa có danh sách"
                      : missing
                        ? "Chưa có dữ liệu"
                        : unknownSize
                          ? attending + " học viên đã điểm danh"
                          : attending + "/" + count + " học viên",
                    "Xem điểm danh",
                  ],
                  [
                    "Điểm buổi học",
                    !count
                      ? "Chưa có danh sách"
                      : !scored
                        ? "Chưa có dữ liệu"
                        : unknownSize
                          ? scored + " học viên có điểm"
                          : scored + "/" + count + " đã có điểm",
                    "Xem điểm",
                  ],
                  [
                    "Báo bài",
                    lesson ? "Đã có nội dung" : checkingSaved ? "Chưa đủ dữ liệu" : "Chưa có nội dung",
                    "Xem báo bài",
                  ],
                ].map(([title, value, action], i) => (
                  <button key={i} onClick={() => open(i + 1)}>
                    <span>{title}</span>
                    <strong>{value}</strong>
                    <span>
                      {action} <ArrowRight aria-hidden size={15} />
                    </span>
                  </button>
                ))}
              </div>
            )}
            {!historic && !live[day] && (
              <p className={v.notice}>
                {day === today && !hours.length ? "Hôm nay chưa có lịch học được xác nhận. " : ""}Chưa có
                dữ liệu buổi học này.
              </p>
            )}
            {tab === 0 && (
              <>
                <h3>
                  {unknownSize ? "Học viên có dữ liệu" : "Danh sách học viên"} ({count})
                </h3>
                {board && !historic && (
                  <p>
                    {board.zalo
                      ? "Lớp có hỗ trợ báo bài qua Zalo."
                      : "Lớp không tạo tin Zalo hằng buổi."}
                  </p>
                )}
              </>
            )}
            <DailySection
              key={day + ":" + tab}
              tab={tab}
              day={session}
              board={historic ? null : board}
              missing={missing}
            />
          </>
        )}
      </section>
    </>
  );
}
