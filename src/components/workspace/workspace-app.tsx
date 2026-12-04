"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { refreshSidebarNotices } from "@/lib/sidebar-notices-events";
import "./workspace.css";

type Status = "todo" | "doing" | "blocked" | "done";
type Priority = "normal" | "high" | "urgent";
type PageKey =
  | "dashboard"
  | "projects"
  | "tasks"
  | "my-tasks"
  | "timeline"
  | "teams";
type Kind = "teams" | "projects" | "tasks";

type Person = {
  name: string;
  email: string;
  position: string;
  team: string;
  active: boolean;
};

type Team = {
  id: string;
  name: string;
  leader: string;
  updated: string;
  canEdit: boolean;
};

type Project = {
  id: string;
  name: string;
  description: string;
  teamId: string;
  people: string[];
  start: string;
  due: string;
  updated: string;
  canEdit: boolean;
};

type Task = {
  id: string;
  name: string;
  description: string;
  teamId: string;
  projectId: string;
  parentId: string;
  status: Status;
  priority: Priority;
  assignees: string[];
  start: string;
  due: string;
  updated: string;
  canEdit: boolean;
  parentName: string;
  completedAt: string;
};

type Board = {
  user: { email: string; name: string; admin: boolean };
  people: Person[];
  teams: Team[];
  projects: Project[];
  tasks: Task[];
  today: string;
  schedule: string;
};

const PAGES: Record<PageKey, string> = {
  dashboard: "Tổng quan",
  projects: "Dự án",
  tasks: "Công việc",
  "my-tasks": "Công việc của tôi",
  timeline: "Timeline",
  teams: "Team & nhân sự",
};

function parseWorkspacePage(value: string | null): PageKey {
  if (
    value === "dashboard" ||
    value === "projects" ||
    value === "tasks" ||
    value === "my-tasks" ||
    value === "timeline" ||
    value === "teams"
  ) {
    return value;
  }
  return "dashboard";
}

const STATUSES: Record<Status, string> = {
  todo: "Chưa bắt đầu",
  doing: "Đang làm",
  blocked: "Đang vướng",
  done: "Hoàn thành",
};

const PRIORITIES: Record<Priority, string> = {
  normal: "Bình thường",
  high: "Cao",
  urgent: "Khẩn",
};

function byId<T extends { id: string }>(list: T[], id: string) {
  return list.find((item) => item.id === id);
}

function dateText(date: string) {
  return date ? date.split("-").reverse().join("/") : "—";
}

function pct(done: number, total: number) {
  return total ? Math.round((done * 100) / total) : 0;
}

function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(-2)
      .map((w) => w[0] || "")
      .join("")
      .toUpperCase() || "?"
  );
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    message?: string;
    code?: string;
  } | null;
  return body?.message || body?.code || `HTTP ${res.status}`;
}

export function WorkspaceApp() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [board, setBoard] = useState<Board | null>(null);
  const [page, setPage] = useState<PageKey>(() => parseWorkspacePage(tabParam));
  const goToPage = useCallback(
    (next: PageKey) => {
      setPage(next);
      router.replace(`${pathname}?tab=${next}`, { scroll: false });
    },
    [pathname, router],
  );

  useEffect(() => {
    const next = parseWorkspacePage(tabParam);
    if (next !== page) setPage(next);
    if (tabParam !== next) {
      router.replace(`${pathname}?tab=${next}`, { scroll: false });
    }
  }, [tabParam, page, pathname, router]);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(
    null,
  );
  const [filters, setFilters] = useState({
    query: "",
    team: "",
    project: "",
    status: "",
  });
  const [editor, setEditor] = useState<{
    kind: Kind;
    item: Partial<Team & Project & Task>;
    presets?: { projectId?: string; teamId?: string };
  } | null>(null);
  const [detailTask, setDetailTask] = useState<Task | null>(null);
  const [staffForm, setStaffForm] = useState({
    fullName: "",
    email: "",
    position: "",
    hrTeam: "",
  });
  const [profileForm, setProfileForm] = useState({
    fullName: "",
    position: "",
    hrTeam: "",
  });
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((text: string, error = false) => {
    setToast({ text, error });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const syncProfileForm = useCallback((next: Board) => {
    const me = next.people.find((p) => p.email === next.user.email);
    setProfileForm({
      fullName: me?.name || next.user.name || "",
      position: me?.position || "",
      hrTeam: me?.team || "",
    });
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/workspace/board", { cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setBoard(next);
      syncProfileForm(next);
    } catch (err) {
      const message = err instanceof Error ? err.message : "LOAD_FAILED";
      if (!board) setLoadError(message);
      else showToast(message, true);
    } finally {
      setBusy(false);
    }
  }, [board, showToast, syncProfileForm]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (editor || detailTask) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [editor, detailTask]);

  // "Công việc" (all tasks) is admin-only. OFFICE/ACA only see "Công việc của tôi".
  useEffect(() => {
    if (board && !board.user.admin && page === "tasks") {
      goToPage("my-tasks");
    }
  }, [board, page, goToPage]);

  const canCreate = !!board?.teams.some((t) => t.canEdit);

  const personName = useCallback(
    (email: string) =>
      board?.people.find((p) => p.email === email)?.name || email,
    [board],
  );

  const peopleNames = useCallback(
    (emails: string[]) => emails.map(personName).join(", "),
    [personName],
  );

  const teamName = useCallback(
    (id: string) => byId(board?.teams || [], id)?.name || "—",
    [board],
  );

  const projectName = useCallback(
    (id: string) => (id ? byId(board?.projects || [], id)?.name || "—" : "Độc lập"),
    [board],
  );

  const overdue = useCallback(
    (item: { status: Status; due: string }) =>
      !!board && item.status !== "done" && item.due < board.today,
    [board],
  );

  const filteredTasks = useMemo(() => {
    if (!board) return [];
    const query = filters.query.trim().toLocaleLowerCase("vi");
    const tasks = board.tasks
      .filter(
        (task) =>
          (!filters.team || task.teamId === filters.team) &&
          (!filters.project || task.projectId === filters.project) &&
          (!filters.status || task.status === filters.status) &&
          (!query ||
            [task.name, task.parentName, projectName(task.projectId), peopleNames(task.assignees)]
              .join(" ")
              .toLocaleLowerCase("vi")
              .includes(query)),
      )
      .sort((a, b) => a.due.localeCompare(b.due));

    const groups = new Map<string, Task[]>();
    tasks.forEach((task) => {
      if (!task.parentId) return;
      const list = groups.get(task.parentId) || [];
      list.push(task);
      groups.set(task.parentId, list);
    });
    const parents = new Set(tasks.filter((t) => !t.parentId).map((t) => t.id));
    return tasks
      .filter((task) => !parents.has(task.parentId))
      .flatMap((task) => [task, ...(groups.get(task.id) || [])]);
  }, [board, filters, peopleNames, projectName]);

  const myTasks = useMemo(() => {
    if (!board) return [];
    const email = board.user.email;
    return board.tasks
      .filter((task) => task.assignees.includes(email))
      .sort((a, b) => {
        const aDone = a.status === "done" ? 1 : 0;
        const bDone = b.status === "done" ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return a.due.localeCompare(b.due);
      });
  }, [board]);

  async function saveRecord(kind: Kind, record: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/workspace/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, record }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setBoard(next);
      syncProfileForm(next);
      setEditor(null);
      if (kind === "tasks") refreshSidebarNotices();
      showToast(`Đã lưu ${kind === "teams" ? "team" : kind === "projects" ? "dự án" : "công việc"}.`);
    } catch (err) {
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function updateStatus(task: Task, status: Status) {
    setBusy(true);
    try {
      const res = await fetch(`/api/workspace/tasks/${task.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, updated: task.updated }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setBoard(next);
      syncProfileForm(next);
      refreshSidebarNotices();
      showToast(
        status === "done" ? "Đã xác nhận hoàn thành công việc." : "Đã cập nhật trạng thái.",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Cập nhật thất bại", true);
    } finally {
      setBusy(false);
    }
  }

  async function saveStaff(e: React.FormEvent) {
    e.preventDefault();
    if (!board?.user.admin || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/workspace/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...staffForm, active: true }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setBoard(next);
      syncProfileForm(next);
      setStaffForm({ fullName: "", email: "", position: "", hrTeam: "" });
      showToast("Đã lưu nhân sự.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lưu thất bại", true);
    } finally {
      setBusy(false);
    }
  }

  async function saveMyProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!board || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/workspace/staff/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profileForm),
      });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setBoard(next);
      syncProfileForm(next);
      showToast("Đã cập nhật thông tin cá nhân.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lưu thất bại", true);
    } finally {
      setBusy(false);
    }
  }

  if (loadError && !board) {
    return (
      <div className="workspace-root p-6">
        <p className="alert">{loadError}</p>
        <button type="button" className="secondary mt-3" onClick={() => void load()}>
          Tải lại
        </button>
      </div>
    );
  }

  if (!board) {
    return (
      <div className="workspace-root p-6 text-sm text-zinc-500">Đang tải Workspace…</div>
    );
  }

  const roleLabel = board.user.admin
    ? "Quản trị viên"
    : canCreate
      ? "Trưởng nhóm"
      : "Nhân sự";

  const isAdmin = board.user.admin;
  const visiblePages = (Object.keys(PAGES) as PageKey[]).filter(
    (key) => key !== "tasks" || isAdmin,
  );

  return (
    <div className="workspace-root">
      <div className="layout">
        <header className="topbar">
          <div className="brand">
            <img
              src="/wewin-logo.png"
              alt="WeWIN Education"
              className="h-9 w-auto shrink-0 mix-blend-screen"
            />
            <small>Workspace</small>
          </div>

          <nav className="nav" aria-label="Workspace">
            {visiblePages.map((key) => (
              <button
                key={key}
                type="button"
                aria-current={page === key ? "page" : undefined}
                onClick={() => goToPage(key)}
              >
                {PAGES[key]}
              </button>
            ))}
          </nav>

          <div className="topbar-end">
            <div className="account">
              <span className="avatar">{initials(board.user.name)}</span>
              <span className="account-text">
                <strong>{board.user.name}</strong>
                <small>{roleLabel}</small>
              </span>
            </div>
            <button
              type="button"
              className="icon-button"
              title="Tải lại"
              disabled={busy}
              onClick={() => void load()}
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="ws-main-wrap">
          <main className="ws-main">
            {page === "dashboard" ? (
              <Dashboard
                board={board}
                canCreate={canCreate}
                canViewAllTasks={isAdmin}
                overdue={overdue}
                peopleNames={peopleNames}
                onNewTask={() => setEditor({ kind: "tasks", item: {} })}
                onGo={(p) => goToPage(p)}
              />
            ) : null}
            {page === "projects" ? (
              <ProjectsPage
                board={board}
                canCreate={canCreate}
                canViewAllTasks={isAdmin}
                teamName={teamName}
                peopleNames={peopleNames}
                onNew={() => setEditor({ kind: "projects", item: {} })}
                onEdit={(p) => setEditor({ kind: "projects", item: p })}
                onViewTasks={(projectId) => {
                  setFilters({ query: "", status: "", team: "", project: projectId });
                  if (isAdmin) goToPage("tasks");
                }}
                onAssign={(project) =>
                  setEditor({
                    kind: "tasks",
                    item: {},
                    presets: { projectId: project.id, teamId: project.teamId },
                  })
                }
              />
            ) : null}
            {page === "tasks" && isAdmin ? (
              <TasksPage
                board={board}
                canCreate={canCreate}
                filters={filters}
                setFilters={setFilters}
                tasks={filteredTasks}
                teamName={teamName}
                projectName={projectName}
                peopleNames={peopleNames}
                overdue={overdue}
                busy={busy}
                onNew={() => setEditor({ kind: "tasks", item: {} })}
                onEdit={(t) => setEditor({ kind: "tasks", item: t })}
                onDetail={setDetailTask}
                onStatus={updateStatus}
              />
            ) : null}
            {page === "my-tasks" ? (
              <MyTasksPage
                board={board}
                tasks={myTasks}
                canViewAllTasks={isAdmin}
                teamName={teamName}
                projectName={projectName}
                overdue={overdue}
                busy={busy}
                onDetail={setDetailTask}
                onStatus={updateStatus}
                onGoAll={() => goToPage("tasks")}
              />
            ) : null}
            {page === "timeline" ? (
              <TimelinePage
                board={board}
                teamName={teamName}
                projectName={projectName}
              />
            ) : null}
            {page === "teams" ? (
              <TeamsPage
                board={board}
                peopleNames={peopleNames}
                onNewTeam={() => setEditor({ kind: "teams", item: {} })}
                onEditTeam={(t) => setEditor({ kind: "teams", item: t })}
                staffForm={staffForm}
                setStaffForm={setStaffForm}
                onSaveStaff={saveStaff}
                profileForm={profileForm}
                setProfileForm={setProfileForm}
                onSaveProfile={saveMyProfile}
                busy={busy}
              />
            ) : null}
          </main>
        </div>
      </div>

      <dialog
        ref={dialogRef}
        onClose={() => {
          setEditor(null);
          setDetailTask(null);
        }}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        {detailTask ? (
          <TaskDetail
            task={detailTask}
            teamName={teamName}
            projectName={projectName}
            peopleNames={peopleNames}
            board={board}
            onClose={() => setDetailTask(null)}
          />
        ) : null}
        {editor ? (
          <RecordEditor
            board={board}
            kind={editor.kind}
            item={editor.item}
            presets={editor.presets}
            filters={filters}
            busy={busy}
            onClose={() => setEditor(null)}
            onSave={saveRecord}
          />
        ) : null}
      </dialog>

      {toast ? (
        <div className={`toast${toast.error ? " error" : ""}`} role="status">
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}

function Dashboard({
  board,
  canCreate,
  canViewAllTasks,
  overdue,
  peopleNames,
  onNewTask,
  onGo,
}: {
  board: Board;
  canCreate: boolean;
  canViewAllTasks?: boolean;
  overdue: (t: Task) => boolean;
  peopleNames: (emails: string[]) => string;
  onNewTask: () => void;
  onGo: (page: PageKey) => void;
}) {
  const done = board.tasks.filter((t) => t.status === "done").length;
  const late = board.tasks.filter(overdue).length;
  const upcoming = board.tasks
    .filter((t) => t.status !== "done")
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, 6);

  return (
    <>
      <div className="heading">
        <div>
          <h1>Tổng quan công việc</h1>
          <p>Tiến độ dự án và công việc theo từng team.</p>
        </div>
        {canCreate ? (
          <button type="button" className="primary" onClick={onNewTask}>
            Tạo công việc
          </button>
        ) : null}
      </div>
      <div className="metrics">
        <div className="metric">
          <span>Dự án</span>
          <b>{board.projects.length}</b>
          <small>Trong phạm vi của bạn</small>
        </div>
        <div className="metric">
          <span>Chưa hoàn thành</span>
          <b>{board.tasks.length - done}</b>
          <small>Tất cả công việc đang mở</small>
        </div>
        <div className="metric">
          <span>Đã hoàn thành</span>
          <b>{done}</b>
          <small>{pct(done, board.tasks.length)}% tổng công việc</small>
        </div>
        <div className="metric risk">
          <span>Quá hạn</span>
          <b>{late}</b>
          <small>Việc đang mở đã qua hạn</small>
        </div>
      </div>
      <div className="overview-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Tiến độ dự án</h2>
            <button type="button" className="text-button" onClick={() => onGo("projects")}>
              Xem dự án →
            </button>
          </div>
          <ProgressList
            records={board.projects.slice(0, 5)}
            tasks={board.tasks}
            keyName="projectId"
          />
        </section>
        <section className="panel">
          <div className="panel-head">
            <h2>Tiến độ theo team</h2>
            <button type="button" className="text-button" onClick={() => onGo("teams")}>
              Xem team →
            </button>
          </div>
          <ProgressList
            records={board.teams.slice(0, 5)}
            tasks={board.tasks}
            keyName="teamId"
            extra={(r) => ` · ${peopleNames([(r as Team).leader])}`}
          />
        </section>
      </div>
      <aside className="schedule">
        Báo cáo email hằng tuần · Thứ Hai, khoảng <strong>{board.schedule}</strong> giờ
        Việt Nam (gửi qua cron nội bộ, không dùng Apps Script).
      </aside>
      <section className="panel">
        <div className="panel-head">
          <h2>Công việc cần theo dõi</h2>
          {canViewAllTasks ? (
            <button type="button" className="text-button" onClick={() => onGo("tasks")}>
              Xem công việc →
            </button>
          ) : null}
        </div>
        <SimpleTaskTable
          tasks={upcoming}
          board={board}
          overdue={overdue}
          peopleNames={peopleNames}
        />
      </section>
    </>
  );
}

function ProgressList({
  records,
  tasks,
  keyName,
  extra,
}: {
  records: Array<{ id: string; name: string }>;
  tasks: Task[];
  keyName: "projectId" | "teamId";
  extra?: (r: { id: string; name: string }) => string;
}) {
  if (!records.length) return <div className="empty">Chưa có dữ liệu.</div>;
  return (
    <div className="progress-list">
      {records.map((record) => {
        const list = tasks.filter((t) => t[keyName] === record.id);
        const done = list.filter((t) => t.status === "done").length;
        const percent = pct(done, list.length);
        return (
          <div key={record.id} className="progress-row">
            <div className="title">
              <span>{record.name}</span>
              <span>{percent}%</span>
            </div>
            <div className="bar">
              <i style={{ width: `${percent}%` }} />
            </div>
            <small>
              {done}/{list.length} công việc hoàn thành
              {extra?.(record) || ""}
            </small>
          </div>
        );
      })}
    </div>
  );
}

function SimpleTaskTable({
  tasks,
  board,
  overdue,
  peopleNames,
}: {
  tasks: Task[];
  board: Board;
  overdue: (t: Task) => boolean;
  peopleNames: (e: string[]) => string;
}) {
  if (!tasks.length) return <div className="empty">Không có công việc trong danh sách này.</div>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Công việc</th>
            <th>Team</th>
            <th>Người thực hiện</th>
            <th>Hạn</th>
            <th>Trạng thái</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => (
            <tr key={task.id}>
              <td>
                <div className={`task-name${task.parentId ? " child" : ""}`}>
                  {task.parentId ? "↳ " : ""}
                  {task.name}
                </div>
              </td>
              <td>{byId(board.teams, task.teamId)?.name || "—"}</td>
              <td>{peopleNames(task.assignees)}</td>
              <td className={overdue(task) ? "late" : undefined}>
                {dateText(task.due)}
                {overdue(task) ? <small>Quá hạn</small> : null}
              </td>
              <td>
                <span className={`status ${task.status}`}>{STATUSES[task.status]}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProjectsPage({
  board,
  canCreate,
  canViewAllTasks,
  teamName,
  peopleNames,
  onNew,
  onEdit,
  onViewTasks,
  onAssign,
}: {
  board: Board;
  canCreate: boolean;
  canViewAllTasks?: boolean;
  teamName: (id: string) => string;
  peopleNames: (e: string[]) => string;
  onNew: () => void;
  onEdit: (p: Project) => void;
  onViewTasks: (id: string) => void;
  onAssign: (p: Project) => void;
}) {
  return (
    <>
      <div className="heading">
        <div>
          <h1>Dự án</h1>
          <p>Phân bổ nhân sự, theo dõi thời hạn và công việc trong từng dự án.</p>
        </div>
        {canCreate ? (
          <button type="button" className="primary" onClick={onNew}>
            Tạo dự án
          </button>
        ) : null}
      </div>
      {board.projects.length ? (
        <div className="cards">
          {board.projects.map((project) => {
            const tasks = board.tasks.filter((t) => t.projectId === project.id);
            const done = tasks.filter((t) => t.status === "done").length;
            const percent = pct(done, tasks.length);
            return (
              <article key={project.id} className="panel project-card">
                <div className="card-top">
                  <small>{teamName(project.teamId)}</small>
                  {project.canEdit ? (
                    <button type="button" className="secondary" onClick={() => onEdit(project)}>
                      Sửa
                    </button>
                  ) : null}
                </div>
                <h2>{project.name}</h2>
                <div className="dates">
                  {dateText(project.start)} – {dateText(project.due)}
                </div>
                <p>
                  {project.description ? `${project.description}\n` : ""}
                  Nhân sự: {peopleNames(project.people) || "Chưa phân bổ"}
                </p>
                <div className="progress-label">
                  <span>
                    {done}/{tasks.length} công việc hoàn thành
                  </span>
                  <strong>{percent}%</strong>
                </div>
                <div className="bar">
                  <i style={{ width: `${percent}%` }} />
                </div>
                <div className="card-actions">
                  {canViewAllTasks ? (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => onViewTasks(project.id)}
                    >
                      Xem công việc
                    </button>
                  ) : null}
                  {project.canEdit ? (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => onAssign(project)}
                    >
                      Giao việc
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="panel">
          <div className="empty">Chưa có dự án.</div>
        </div>
      )}
    </>
  );
}

function TasksPage({
  board,
  canCreate,
  filters,
  setFilters,
  tasks,
  teamName,
  projectName,
  peopleNames,
  overdue,
  busy,
  onNew,
  onEdit,
  onDetail,
  onStatus,
}: {
  board: Board;
  canCreate: boolean;
  filters: { query: string; team: string; project: string; status: string };
  setFilters: React.Dispatch<
    React.SetStateAction<{ query: string; team: string; project: string; status: string }>
  >;
  tasks: Task[];
  teamName: (id: string) => string;
  projectName: (id: string) => string;
  peopleNames: (e: string[]) => string;
  overdue: (t: Task) => boolean;
  busy: boolean;
  onNew: () => void;
  onEdit: (t: Task) => void;
  onDetail: (t: Task) => void;
  onStatus: (t: Task, s: Status) => void;
}) {
  return (
    <>
      <div className="heading">
        <div>
          <h1>Công việc</h1>
          <p>Giao việc, theo dõi công việc con và cập nhật trạng thái.</p>
        </div>
        {canCreate ? (
          <button type="button" className="primary" onClick={onNew}>
            Tạo công việc
          </button>
        ) : null}
      </div>
      <div className="filters">
        <input
          type="search"
          placeholder="Tìm công việc hoặc người thực hiện"
          value={filters.query}
          onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
        />
        <select
          value={filters.team}
          onChange={(e) => setFilters((f) => ({ ...f, team: e.target.value }))}
        >
          <option value="">Tất cả team</option>
          {board.teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select
          value={filters.project}
          onChange={(e) => setFilters((f) => ({ ...f, project: e.target.value }))}
        >
          <option value="">Tất cả dự án</option>
          {board.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          value={filters.status}
          onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
        >
          <option value="">Mọi trạng thái</option>
          {(Object.keys(STATUSES) as Status[]).map((s) => (
            <option key={s} value={s}>
              {STATUSES[s]}
            </option>
          ))}
        </select>
      </div>
      <section className="panel">
        {!tasks.length ? (
          <div className="empty">Không có công việc trong danh sách này.</div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Công việc</th>
                  <th>Team</th>
                  <th>Người thực hiện</th>
                  <th>Hạn</th>
                  <th>Trạng thái</th>
                  <th>Cập nhật</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id}>
                    <td>
                      <div className={`task-name${task.parentId ? " child" : ""}`}>
                        {task.parentId ? "↳ " : ""}
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => onDetail(task)}
                        >
                          {task.name}
                        </button>
                        <small>
                          {projectName(task.projectId)}
                          {task.parentName ? ` · ${task.parentName}` : ""}
                          {task.priority !== "normal"
                            ? ` · Ưu tiên ${PRIORITIES[task.priority].toLowerCase()}`
                            : ""}
                        </small>
                      </div>
                    </td>
                    <td>{teamName(task.teamId)}</td>
                    <td>{peopleNames(task.assignees)}</td>
                    <td className={overdue(task) ? "late" : undefined}>
                      {dateText(task.due)}
                      {overdue(task) ? <small>Quá hạn</small> : null}
                    </td>
                    <td>
                      <span className={`status ${task.status}`}>
                        {STATUSES[task.status]}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <select
                          value={task.status}
                          disabled={busy}
                          aria-label={`Đổi trạng thái ${task.name}`}
                          onChange={(e) =>
                            onStatus(task, e.target.value as Status)
                          }
                        >
                          {(Object.keys(STATUSES) as Status[]).map((s) => (
                            <option key={s} value={s}>
                              {STATUSES[s]}
                            </option>
                          ))}
                        </select>
                        {task.canEdit ? (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => onEdit(task)}
                          >
                            Sửa
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function MyTasksPage({
  board,
  tasks,
  canViewAllTasks,
  teamName,
  projectName,
  overdue,
  busy,
  onDetail,
  onStatus,
  onGoAll,
}: {
  board: Board;
  tasks: Task[];
  canViewAllTasks?: boolean;
  teamName: (id: string) => string;
  projectName: (id: string) => string;
  overdue: (t: Task) => boolean;
  busy: boolean;
  onDetail: (t: Task) => void;
  onStatus: (t: Task, s: Status) => void;
  onGoAll: () => void;
}) {
  const openTasks = tasks.filter((t) => t.status !== "done");
  const doneTasks = tasks.filter((t) => t.status === "done");

  return (
    <>
      <div className="heading">
        <div>
          <h1>Công việc của tôi</h1>
          <p>
            Việc được giao cho {board.user.name}. Sau khi xong, nhấn{" "}
            <strong>Hoàn thành</strong> để xác nhận.
          </p>
        </div>
        {canViewAllTasks ? (
          <button type="button" className="secondary" onClick={onGoAll}>
            Xem tất cả công việc
          </button>
        ) : null}
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>
            Việc chưa xong
            <span style={{ fontWeight: 400, color: "var(--muted)", marginLeft: 8 }}>
              ({openTasks.length})
            </span>
          </h2>
        </div>
        {!openTasks.length ? (
          <div className="empty">Bạn không còn công việc chưa hoàn thành.</div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Công việc</th>
                  <th>Team</th>
                  <th>Hạn</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {openTasks.map((task) => (
                  <tr key={task.id}>
                    <td>
                      <div className={`task-name${task.parentId ? " child" : ""}`}>
                        {task.parentId ? "↳ " : ""}
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => onDetail(task)}
                        >
                          {task.name}
                        </button>
                        <small>
                          {projectName(task.projectId)}
                          {task.priority !== "normal"
                            ? ` · Ưu tiên ${PRIORITIES[task.priority].toLowerCase()}`
                            : ""}
                        </small>
                      </div>
                    </td>
                    <td>{teamName(task.teamId)}</td>
                    <td className={overdue(task) ? "late" : undefined}>
                      {dateText(task.due)}
                      {overdue(task) ? <small>Quá hạn</small> : null}
                    </td>
                    <td>
                      <span className={`status ${task.status}`}>
                        {STATUSES[task.status]}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <select
                          value={task.status}
                          disabled={busy}
                          aria-label={`Đổi trạng thái ${task.name}`}
                          onChange={(e) =>
                            onStatus(task, e.target.value as Status)
                          }
                        >
                          {(Object.keys(STATUSES) as Status[])
                            .filter((s) => s !== "done")
                            .map((s) => (
                              <option key={s} value={s}>
                                {STATUSES[s]}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy}
                          onClick={() => onStatus(task, "done")}
                        >
                          Hoàn thành
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" style={{ marginTop: 15 }}>
        <div className="panel-head">
          <h2>
            Đã hoàn thành
            <span style={{ fontWeight: 400, color: "var(--muted)", marginLeft: 8 }}>
              ({doneTasks.length})
            </span>
          </h2>
        </div>
        {!doneTasks.length ? (
          <div className="empty">Chưa có công việc hoàn thành.</div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Công việc</th>
                  <th>Team</th>
                  <th>Hạn</th>
                  <th>Hoàn thành</th>
                </tr>
              </thead>
              <tbody>
                {doneTasks.map((task) => (
                  <tr key={task.id}>
                    <td>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => onDetail(task)}
                      >
                        {task.name}
                      </button>
                      <small style={{ display: "block" }}>
                        {projectName(task.projectId)}
                      </small>
                    </td>
                    <td>{teamName(task.teamId)}</td>
                    <td>{dateText(task.due)}</td>
                    <td>
                      <span className="status done">{STATUSES.done}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function TimelinePage({
  board,
  teamName,
  projectName,
}: {
  board: Board;
  teamName: (id: string) => string;
  projectName: (id: string) => string;
}) {
  const rows = [
    ...board.projects.map((p) => ({
      ...p,
      status: "project" as const,
      parentId: "",
    })),
    ...board.tasks,
  ].sort((a, b) => a.start.localeCompare(b.start) || a.due.localeCompare(b.due));

  if (!rows.length) {
    return (
      <>
        <div className="heading">
          <div>
            <h1>Timeline</h1>
            <p>Ngày bắt đầu và hạn hoàn thành của dự án và công việc.</p>
          </div>
        </div>
        <div className="panel">
          <div className="empty">Chưa có mốc thời gian.</div>
        </div>
      </>
    );
  }

  const first = rows[0].start;
  const last = rows.reduce((max, item) => (item.due > max ? item.due : max), first);
  const days = (from: string, to: string) =>
    Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  const total = days(first, last) + 1;

  return (
    <>
      <div className="heading">
        <div>
          <h1>Timeline</h1>
          <p>Ngày bắt đầu và hạn hoàn thành của dự án và công việc.</p>
        </div>
      </div>
      <section className="panel">
        <div className="panel-head">
          <h2>
            {dateText(first)} – {dateText(last)}
          </h2>
        </div>
        <div className="timeline-key">
          Dự án màu vàng · Công việc hiển thị theo trạng thái
        </div>
        <div className="scroll">
          <div className="timeline-list">
            {rows.map((item) => (
              <div key={`${item.status}-${item.id}`} className="timeline-row">
                <span>
                  {"parentId" in item && item.parentId ? "↳ " : ""}
                  {item.name}
                  <br />
                  <small>
                    {item.status === "project"
                      ? `Dự án · ${teamName(item.teamId)}`
                      : `${STATUSES[item.status as Status]} · ${projectName(
                          "projectId" in item ? item.projectId : "",
                        )}`}
                  </small>
                </span>
                <div className="timeline-track">
                  <i
                    className={item.status}
                    style={{
                      left: `${(days(first, item.start) / total) * 100}%`,
                      width: `${((days(item.start, item.due) + 1) / total) * 100}%`,
                    }}
                  />
                  <label>
                    {dateText(item.start)} – {dateText(item.due)}
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

function TeamsPage({
  board,
  peopleNames,
  onNewTeam,
  onEditTeam,
  staffForm,
  setStaffForm,
  onSaveStaff,
  profileForm,
  setProfileForm,
  onSaveProfile,
  busy,
}: {
  board: Board;
  peopleNames: (e: string[]) => string;
  onNewTeam: () => void;
  onEditTeam: (t: Team) => void;
  staffForm: {
    fullName: string;
    email: string;
    position: string;
    hrTeam: string;
  };
  setStaffForm: React.Dispatch<
    React.SetStateAction<{
      fullName: string;
      email: string;
      position: string;
      hrTeam: string;
    }>
  >;
  onSaveStaff: (e: React.FormEvent) => void;
  profileForm: { fullName: string; position: string; hrTeam: string };
  setProfileForm: React.Dispatch<
    React.SetStateAction<{ fullName: string; position: string; hrTeam: string }>
  >;
  onSaveProfile: (e: React.FormEvent) => void;
  busy: boolean;
}) {
  return (
    <>
      <div className="heading">
        <div>
          <h1>Team & nhân sự</h1>
          <p>Danh mục nhân sự lưu trong database AdminPanel (không dùng Google Sheet).</p>
        </div>
        {board.user.admin ? (
          <button type="button" className="primary" onClick={onNewTeam}>
            Tạo team
          </button>
        ) : null}
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>Thông tin cá nhân của tôi</h2>
        </div>
        <form
          noValidate
          onSubmit={onSaveProfile}
          className="dialog-body"
          style={{ paddingTop: 0 }}
        >
          <p style={{ margin: "0 0 12px", color: "var(--muted)", fontSize: 13 }}>
            Cập nhật họ tên, vị trí và team HR. Email đăng nhập:{" "}
            <strong>{board.user.email}</strong>
          </p>
          <div className="pair">
            <label className="field">
              Họ tên
              <input
                required
                maxLength={160}
                value={profileForm.fullName}
                onChange={(e) =>
                  setProfileForm((s) => ({ ...s, fullName: e.target.value }))
                }
              />
            </label>
            <label className="field">
              Vị trí
              <input
                maxLength={160}
                value={profileForm.position}
                onChange={(e) =>
                  setProfileForm((s) => ({ ...s, position: e.target.value }))
                }
              />
            </label>
          </div>
          <div className="pair">
            <label className="field">
              Team HR
              <input
                maxLength={100}
                value={profileForm.hrTeam}
                onChange={(e) =>
                  setProfileForm((s) => ({ ...s, hrTeam: e.target.value }))
                }
              />
            </label>
            <div className="field" aria-hidden>
              <span style={{ visibility: "hidden" }}>.</span>
              <div className="dialog-actions" style={{ border: 0, padding: 0, marginTop: 0 }}>
                <button type="submit" className="primary" disabled={busy}>
                  Lưu thông tin của tôi
                </button>
              </div>
            </div>
          </div>
        </form>
      </section>

      <section className="panel" style={{ marginTop: 15 }}>
        <div className="panel-head">
          <h2>Danh sách team</h2>
        </div>
        {board.teams.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Team</th>
                  <th>Trưởng nhóm</th>
                  <th>Email</th>
                  <th>Công việc</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {board.teams.map((team) => {
                  const all = board.tasks.filter((t) => t.teamId === team.id);
                  const done = all.filter((t) => t.status === "done").length;
                  return (
                    <tr key={team.id}>
                      <td>
                        <strong>{team.name}</strong>
                      </td>
                      <td>{peopleNames([team.leader])}</td>
                      <td>{team.leader}</td>
                      <td>
                        {done}/{all.length} hoàn thành
                      </td>
                      <td>
                        {board.user.admin ? (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => onEditTeam(team)}
                          >
                            Sửa
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">
            Chưa có team. Quản trị viên có thể tạo team và chọn trưởng nhóm.
          </div>
        )}
      </section>

      <section className="panel" style={{ marginTop: 15 }}>
        <div className="panel-head">
          <h2>Danh mục nhân sự</h2>
        </div>
        {board.people.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Tên đầy đủ</th>
                  <th>Vị trí</th>
                  <th>Team HR</th>
                  <th>Email</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {board.people.map((person) => (
                  <tr key={person.email}>
                    <td>
                      {person.name}
                      {person.email === board.user.email ? (
                        <small style={{ display: "block", color: "var(--gold)" }}>
                          Bạn
                        </small>
                      ) : null}
                    </td>
                    <td>{person.position || "—"}</td>
                    <td>{person.team || "—"}</td>
                    <td>{person.email}</td>
                    <td>{person.active ? "Đang làm việc" : "Ngừng hoạt động"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">Chưa có nhân sự.</div>
        )}
      </section>

      {board.user.admin ? (
        <section className="panel" style={{ marginTop: 15 }}>
          <div className="panel-head">
            <h2>Thêm / cập nhật nhân sự</h2>
          </div>
          <form
            noValidate
            onSubmit={onSaveStaff}
            className="dialog-body"
            style={{ paddingTop: 0 }}
          >
            <div className="pair">
              <label className="field">
                Họ tên
                <input
                  required
                  maxLength={160}
                  value={staffForm.fullName}
                  onChange={(e) =>
                    setStaffForm((s) => ({ ...s, fullName: e.target.value }))
                  }
                />
              </label>
              <label className="field">
                Email
                <input
                  required
                  type="email"
                  maxLength={128}
                  value={staffForm.email}
                  onChange={(e) =>
                    setStaffForm((s) => ({ ...s, email: e.target.value }))
                  }
                />
              </label>
            </div>
            <div className="pair">
              <label className="field">
                Vị trí
                <input
                  maxLength={160}
                  value={staffForm.position}
                  onChange={(e) =>
                    setStaffForm((s) => ({ ...s, position: e.target.value }))
                  }
                />
              </label>
              <label className="field">
                Team HR
                <input
                  maxLength={100}
                  value={staffForm.hrTeam}
                  onChange={(e) =>
                    setStaffForm((s) => ({ ...s, hrTeam: e.target.value }))
                  }
                />
              </label>
            </div>
            <div className="dialog-actions" style={{ border: 0, padding: 0 }}>
              <button type="submit" className="primary" disabled={busy}>
                Lưu nhân sự
              </button>
            </div>
          </form>
        </section>
      ) : null}
    </>
  );
}

function TaskDetail({
  task,
  teamName,
  projectName,
  peopleNames,
  board,
  onClose,
}: {
  task: Task;
  teamName: (id: string) => string;
  projectName: (id: string) => string;
  peopleNames: (e: string[]) => string;
  board: Board;
  onClose: () => void;
}) {
  const leader = byId(board.teams, task.teamId)?.leader;
  const rows = [
    ["Dự án", projectName(task.projectId)],
    ["Team", teamName(task.teamId)],
    ["Người thực hiện", peopleNames(task.assignees)],
    ["Trưởng nhóm", leader ? peopleNames([leader]) : "—"],
    ["Thời gian", `${dateText(task.start)} – ${dateText(task.due)}`],
    ["Trạng thái", STATUSES[task.status]],
    ["Mô tả", task.description || "—"],
  ];
  return (
    <>
      <div className="dialog-head">
        <h2>{task.name}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Đóng">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="dialog-body">
        {rows.map(([label, value]) => (
          <div key={label}>
            <strong>{label}</strong>
            <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {value}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function RecordEditor({
  board,
  kind,
  item,
  presets,
  filters,
  busy,
  onClose,
  onSave,
}: {
  board: Board;
  kind: Kind;
  item: Partial<Team & Project & Task>;
  presets?: { projectId?: string; teamId?: string };
  filters: { team: string; project: string };
  busy: boolean;
  onClose: () => void;
  onSave: (kind: Kind, record: Record<string, unknown>) => Promise<void>;
}) {
  const labels = { teams: "team", projects: "dự án", tasks: "công việc" };
  const editableTeams = board.teams.filter((t) => t.canEdit);
  const defaultTeam =
    item.teamId ||
    presets?.teamId ||
    (byId(board.teams, filters.team)?.canEdit ? filters.team : "") ||
    editableTeams[0]?.id ||
    "";

  const [name, setName] = useState(item.name || "");
  const [leader, setLeader] = useState(item.leader || "");
  const [teamId, setTeamId] = useState(defaultTeam);
  const [projectId, setProjectId] = useState(
    item.projectId || presets?.projectId || filters.project || "",
  );
  const [parentId, setParentId] = useState(item.parentId || "");
  const [status, setStatus] = useState<Status>(item.status || "todo");
  const [priority, setPriority] = useState<Priority>(item.priority || "normal");
  const [start, setStart] = useState(item.start || board.today);
  const [due, setDue] = useState(item.due || board.today);
  const [description, setDescription] = useState(item.description || "");
  const [people, setPeople] = useState<string[]>(item.people || item.assignees || []);
  const [personQuery, setPersonQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  const projectsForTeam = board.projects.filter((p) => p.teamId === teamId);
  const parents = board.tasks.filter(
    (t) =>
      t.teamId === teamId &&
      t.projectId === projectId &&
      !t.parentId &&
      t.id !== item.id,
  );

  const candidates = useMemo(() => {
    const selected = new Set(people);
    const list = board.people.filter((p) => p.active || selected.has(p.email));
    people.forEach((email) => {
      if (!list.some((p) => p.email === email)) {
        list.push({
          name: email,
          email,
          position: "",
          team: "",
          active: false,
        });
      }
    });
    return list;
  }, [board.people, people]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    try {
      if (kind === "teams") {
        await onSave("teams", {
          id: item.id || "",
          updated: item.updated || "",
          name,
          leader,
        });
      } else if (kind === "projects") {
        await onSave("projects", {
          id: item.id || "",
          updated: item.updated || "",
          name,
          description,
          teamId,
          people,
          start,
          due,
        });
      } else {
        await onSave("tasks", {
          id: item.id || "",
          updated: item.updated || "",
          name,
          description,
          teamId,
          projectId,
          parentId,
          status,
          priority,
          assignees: people,
          start,
          due,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lưu thất bại");
    }
  }

  return (
    <form noValidate onSubmit={onSubmit}>
      <div className="dialog-head">
        <h2>
          {item.id ? "Chỉnh sửa" : "Tạo"} {labels[kind]}
        </h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Đóng">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="dialog-body">
        <label className="field">
          Tên {labels[kind]}
          <input
            required
            maxLength={kind === "teams" ? 100 : 160}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        {kind === "teams" ? (
          <label className="field">
            Trưởng nhóm
            <select
              required
              value={leader}
              onChange={(e) => setLeader(e.target.value)}
            >
              <option value="">Chọn trưởng nhóm</option>
              {board.people
                .filter((p) => p.active || p.email === item.leader)
                .map((p) => (
                  <option key={p.email} value={p.email}>
                    {p.name} · {p.email}
                  </option>
                ))}
            </select>
          </label>
        ) : (
          <>
            <label className="field">
              Team
              <select
                required
                value={teamId}
                onChange={(e) => {
                  setTeamId(e.target.value);
                  setProjectId("");
                  setParentId("");
                }}
              >
                {editableTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>

            {kind === "tasks" ? (
              <>
                <div className="pair">
                  <label className="field">
                    Dự án
                    <select
                      value={projectId}
                      onChange={(e) => {
                        setProjectId(e.target.value);
                        setParentId("");
                      }}
                    >
                      <option value="">Công việc độc lập</option>
                      {projectsForTeam.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Công việc cha
                    <select
                      value={parentId}
                      onChange={(e) => setParentId(e.target.value)}
                    >
                      <option value="">Công việc chính</option>
                      {parents.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="pair">
                  <label className="field">
                    Trạng thái
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as Status)}
                    >
                      {(Object.keys(STATUSES) as Status[]).map((s) => (
                        <option key={s} value={s}>
                          {STATUSES[s]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Mức ưu tiên
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as Priority)}
                    >
                      {(Object.keys(PRIORITIES) as Priority[]).map((p) => (
                        <option key={p} value={p}>
                          {PRIORITIES[p]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            ) : null}

            <fieldset className="people-picker">
              <legend>
                {kind === "tasks" ? "Người thực hiện *" : "Nhân sự tham gia"}
              </legend>
              <input
                type="search"
                placeholder="Tìm theo tên hoặc email"
                value={personQuery}
                onChange={(e) => setPersonQuery(e.target.value)}
              />
              <div className="people-options">
                {candidates.map((person) => {
                  const q = personQuery.trim().toLocaleLowerCase("vi");
                  const hidden =
                    !!q &&
                    !`${person.name} ${person.email} ${person.position}`
                      .toLocaleLowerCase("vi")
                      .includes(q);
                  if (hidden) return null;
                  return (
                    <label key={person.email} className="person-option">
                      <input
                        type="checkbox"
                        checked={people.includes(person.email)}
                        onChange={(e) => {
                          setPeople((prev) =>
                            e.target.checked
                              ? [...prev, person.email]
                              : prev.filter((x) => x !== person.email),
                          );
                        }}
                      />
                      <span>
                        {person.name} · {person.email}
                        {person.position ? ` · ${person.position}` : ""}
                        {person.active ? "" : " · Ngừng hoạt động"}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="pair">
              <label className="field">
                Ngày bắt đầu
                <input
                  required
                  type="date"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </label>
              <label className="field">
                Hạn hoàn thành
                <input
                  required
                  type="date"
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                />
              </label>
            </div>
            <label className="field">
              Mô tả
              <textarea
                rows={3}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
          </>
        )}

        {error ? <div className="alert">{error}</div> : null}
      </div>
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={onClose}>
          Hủy
        </button>
        <button type="submit" className="primary" disabled={busy}>
          Lưu
        </button>
      </div>
    </form>
  );
}
