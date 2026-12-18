"use client";

import { writeKey, type WriteAction } from "@/lib/page-access";
import { useAllowedTab } from "@/hooks/use-allowed-tab";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, RefreshCw, X } from "lucide-react";
import { refreshSidebarNotices } from "@/lib/sidebar-notices-events";
import { cachedFetch, isCacheFresh, peekCache, setCache } from "@/lib/client-cache";
import {
  HR_POSITION_OPTIONS,
  HR_TEAM_OPTIONS,
  formatHrTeams,
  normalizeHrPosition,
  normalizeVi,
  scheduledTaskStatus,
  taskDeadline,
  type HrTeamOption,
} from "@/lib/workspace/constants";
import "./workspace.css";

const BOARD_CACHE_KEY = "/api/workspace/board";
const BOARD_TTL_MS = 30_000;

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
  id: string;
  name: string;
  email: string;
  position: string;
  hrTeams: string[];
  active: boolean;
};

type StaffFormState = {
  id: string;
  fullName: string;
  email: string;
  position: string;
  hrTeams: HrTeamOption[];
  active: boolean;
};

const EMPTY_STAFF_FORM: StaffFormState = {
  id: "",
  fullName: "",
  email: "",
  position: "",
  hrTeams: [],
  active: true,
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
  dueTime: string;
  notificationTeams: string[];
  submittedAt: string;
  notified: boolean;
};

type Board = {
  creation: { teams: string[]; people: { name: string; email: string }[] };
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

const STATUSES: Record<Status, string> = {
  todo: "Chưa bắt đầu",
  doing: "Đang thực hiện",
  blocked: "Trễ deadline",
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

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    message?: string;
    code?: string;
  } | null;
  return body?.message || body?.code || `HTTP ${res.status}`;
}

export function WorkspaceApp({ allowed, writes }: { allowed: string[]; writes: string[] }) {
  const can = (tab: PageKey, action: WriteAction) => writes.includes(writeKey("workspace." + tab, action));
  const [board, setBoard] = useState<Board | null>(null);
  const [page, goToPage] = useAllowedTab<PageKey>(allowed);
  const canViewTeams = allowed.includes("teams");
  const canViewTasks = allowed.includes("tasks");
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
  const [staffForm, setStaffForm] = useState<StaffFormState>(EMPTY_STAFF_FORM);
  const staffFormRef = useRef<HTMLElement | null>(null);
  const [profileForm, setProfileForm] = useState({
    fullName: "",
    position: "",
    hrTeams: [] as HrTeamOption[],
  });
  const dialogRef = useRef<HTMLDialogElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const boardReady = Boolean(board);
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !active) return;
    const observer = new ResizeObserver(() => {
      const bounds = nav.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      if (tab.left < bounds.left || tab.right > bounds.right) {
        nav.scrollLeft += tab.left - bounds.left - (bounds.width - tab.width) / 2;
      }
    });
    observer.observe(nav);
    return () => observer.disconnect();
  }, [page, boardReady]);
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
      position: normalizeHrPosition(me?.position || ""),
      hrTeams: (me?.hrTeams || []).filter((t): t is HrTeamOption =>
        (HR_TEAM_OPTIONS as readonly string[]).includes(t),
      ),
    });
  }, []);

  /** Board omits Text descriptions; hydrate before editor/detail so save cannot wipe them. */
  const hydrateDescription = useCallback(
    async <T extends { id?: string; description?: string }>(
      kind: "tasks" | "projects",
      item: T,
    ): Promise<T> => {
      if (!item.id) return item;
      try {
        const res = await fetch(
          `/api/workspace/descriptions?kind=${kind}&id=${encodeURIComponent(item.id)}`,
          { cache: "no-store" },
        );
        if (!res.ok) return item;
        const body = (await res.json()) as { description?: string };
        return { ...item, description: body.description ?? "" };
      } catch {
        return item;
      }
    },
    [],
  );

  const openEditor = useCallback(
    async (
      kind: Kind,
      item: Partial<Team & Project & Task>,
      presets?: { projectId?: string; teamId?: string },
    ) => {
      if (kind === "tasks" || kind === "projects") {
        const hydrated = await hydrateDescription(kind, item);
        setEditor({ kind, item: hydrated, presets });
        return;
      }
      setEditor({ kind, item, presets });
    },
    [hydrateDescription],
  );

  const openDetail = useCallback(
    async (task: Task) => {
      const hydrated = await hydrateDescription("tasks", task);
      setDetailTask(hydrated);
    },
    [hydrateDescription],
  );

  const load = useCallback(async (force = false) => {
    if (!force) {
      const cached = peekCache<Board>(BOARD_CACHE_KEY);
      if (cached) {
        setBoard(cached);
        syncProfileForm(cached);
        setLoadError(null);
        setBusy(false);
        if (isCacheFresh(BOARD_CACHE_KEY)) return;
      }
    }
    if (!peekCache<Board>(BOARD_CACHE_KEY)) setBusy(true);
    setLoadError(null);
    try {
      const next = await cachedFetch<Board>(
        BOARD_CACHE_KEY,
        async () => {
          const res = await fetch(BOARD_CACHE_KEY, { cache: "no-store" });
          if (!res.ok) throw new Error(await readError(res));
          return (await res.json()) as Board;
        },
        BOARD_TTL_MS,
        { force },
      );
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
    const timer = window.setInterval(() => {
      if (!document.hidden) setBoard(current => current ? { ...current,
        tasks: current.tasks.map(task => ({ ...task, status: scheduledTaskStatus(task) })),
      } : current);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const refresh = () => { if (!document.hidden) void load(true); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (editor || detailTask) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [editor, detailTask]);

  const canCreateTask = can("tasks", "create");
  const canCreateProject = can("projects", "create");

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
      item.status === "blocked",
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
      .filter((task) => task.assignees.includes(email) || task.notified)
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
      // Board API omits Text descriptions; keep the value just saved so cards/detail stay correct.
      const description =
        typeof record.description === "string" ? record.description : "";
      const recordId =
        typeof record.id === "string" && record.id ? record.id : "";
      let patched = next;
      if (kind === "projects" && description) {
        const name = String(record.name || "");
        const teamId = String(record.teamId || next.teams.find(t => normalizeVi(t.name) === normalizeVi(String(record.teamName)))?.id || "");
        patched = {
          ...next,
          projects: next.projects.map((p) =>
            (recordId && p.id === recordId) ||
            (!recordId && p.name === name && p.teamId === teamId)
              ? { ...p, description }
              : p,
          ),
        };
      } else if (kind === "tasks" && description) {
        const name = String(record.name || "");
        patched = {
          ...next,
          tasks: next.tasks.map((t) =>
            (recordId && t.id === recordId) || (!recordId && t.name === name)
              ? { ...t, description }
              : t,
          ),
        };
      }
      setCache(BOARD_CACHE_KEY, patched, BOARD_TTL_MS);
      setBoard(patched);
      syncProfileForm(patched);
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
    if (!window.confirm(task.submittedAt
      ? "Xác nhận duyệt hoàn thành cho toàn bộ người được giao? Mốc tính đúng hạn là lúc nhân sự báo hoàn thành."
      : "Chỉ cần MỘT người báo hoàn thành là áp dụng cho TẤT CẢ người được giao. Những người còn lại không cần bấm. Công việc sẽ chờ admin xác nhận. Bạn chắc chắn muốn báo hoàn thành?")) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/workspace/tasks/${task.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, updated: task.updated }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setCache(BOARD_CACHE_KEY, next, BOARD_TTL_MS);
      setBoard(next);
      syncProfileForm(next);
      refreshSidebarNotices();
      showToast(
        task.submittedAt ? "Đã duyệt hoàn thành." : "Đã báo hoàn thành, chờ admin xác nhận.",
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
        body: JSON.stringify({
          id: staffForm.id || undefined,
          fullName: staffForm.fullName,
          email: staffForm.email,
          position: staffForm.position,
          hrTeams: staffForm.hrTeams,
          active: staffForm.active,
        }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setCache(BOARD_CACHE_KEY, next, BOARD_TTL_MS);
      setBoard(next);
      syncProfileForm(next);
      setStaffForm(EMPTY_STAFF_FORM);
      showToast(staffForm.id ? "Đã cập nhật nhân sự." : "Đã thêm nhân sự.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lưu thất bại", true);
    } finally {
      setBusy(false);
    }
  }

  function focusStaffForm() {
    window.requestAnimationFrame(() => {
      staffFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      const firstInput = staffFormRef.current?.querySelector<HTMLInputElement>(
        'input:not([type="checkbox"])',
      );
      firstInput?.focus({ preventScroll: true });
    });
  }

  function resetStaffForm() {
    setStaffForm(EMPTY_STAFF_FORM);
    focusStaffForm();
  }

  function editStaff(person: Person) {
    setStaffForm({
      id: person.id,
      fullName: person.name,
      email: person.email,
      position: normalizeHrPosition(person.position),
      hrTeams: (person.hrTeams || []).filter((t): t is HrTeamOption =>
        (HR_TEAM_OPTIONS as readonly string[]).includes(t),
      ),
      active: person.active,
    });
    focusStaffForm();
  }

  async function deleteStaff(person: Person) {
    if (!board?.user.admin || busy) return;
    if (person.email === board.user.email) {
      showToast("Không thể xoá chính bạn khỏi danh mục.", true);
      return;
    }
    const ok = window.confirm(
      `Xoá "${person.name}" (${person.email}) khỏi danh mục nhân sự?`,
    );
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch("/api/workspace/staff", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: person.id }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setCache(BOARD_CACHE_KEY, next, BOARD_TTL_MS);
      setBoard(next);
      syncProfileForm(next);
      if (staffForm.id === person.id) setStaffForm(EMPTY_STAFF_FORM);
      showToast("Đã xoá nhân sự.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Xoá thất bại", true);
    } finally {
      setBusy(false);
    }
  }

  async function deleteTeam(team: Team) {
    if (!board?.user.admin || busy) return;
    const ok = window.confirm(`Xoá team "${team.name}"? Thao tác không hoàn tác.`);
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch("/api/workspace/records", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: team.id }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setCache(BOARD_CACHE_KEY, next, BOARD_TTL_MS);
      setBoard(next);
      showToast("Đã xoá team.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Xoá thất bại", true);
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
      setCache(BOARD_CACHE_KEY, next, BOARD_TTL_MS);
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
        <button type="button" className="secondary mt-3" onClick={() => void load(true)}>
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

  const visiblePages = (Object.keys(PAGES) as PageKey[]).filter(key => allowed.includes(key));

  return (
    <div className="workspace-root">
      <div className="layout">
        <header className="topbar">
          <div className="brand">
            <small>Workspace</small>
          </div>

          <nav ref={navRef} className="nav" aria-label="Workspace">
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
            <button
              type="button"
              className="icon-button"
              title="Tải lại"
              disabled={busy}
              onClick={() => void load(true)}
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
                canCreateTask={canCreateTask}
                canCreateProject={canCreateProject}
                canViewAllTasks={canViewTasks}
                canViewProjects={allowed.includes("projects")}
                canViewTeams={canViewTeams}
                overdue={overdue}
                peopleNames={peopleNames}
                onNewTask={() => void openEditor("tasks", {})}
                onNewProject={() => void openEditor("projects", {})}
                onOpenTask={(task) => can("tasks", "update") && task.canEdit ? void openEditor("tasks", task) : void openDetail(task)}
                onGo={(p) => goToPage(p)}
                onStatus={can("tasks", "update") ? updateStatus : undefined}
              />
            ) : null}
            {page === "projects" ? (
              <ProjectsPage
                board={board}
                canCreate={canCreateProject}
                canAssign={canCreateTask}
                canEdit={can("projects", "update")}
                canViewAllTasks={canViewTasks}
                teamName={teamName}
                peopleNames={peopleNames}
                onNew={() => void openEditor("projects", {})}
                onEdit={(p) => void openEditor("projects", p)}
                onViewTasks={(projectId) => {
                  setFilters({ query: "", status: "", team: "", project: projectId });
                  if (canViewTasks) goToPage("tasks");
                }}
                onAssign={(project) =>
                  void openEditor(
                    "tasks",
                    {},
                    { projectId: project.id, teamId: project.teamId },
                  )
                }
              />
            ) : null}
            {page === "tasks" && canViewTasks ? (
              <TasksPage
                board={board}
                canCreate={canCreateTask}
                filters={filters}
                setFilters={setFilters}
                tasks={filteredTasks}
                teamName={teamName}
                projectName={projectName}
                peopleNames={peopleNames}
                overdue={overdue}
                busy={busy}
                onNew={() => void openEditor("tasks", {})}
                onEdit={(t) => can("tasks", "update") && t.canEdit ? void openEditor("tasks", t) : void openDetail(t)}
                onDetail={(t) => void openDetail(t)}
                onStatus={can("tasks", "update") ? updateStatus : undefined}
              />
            ) : null}
            {page === "my-tasks" ? (
              <MyTasksPage
                board={board}
                tasks={myTasks}
                canViewAllTasks={canViewTasks}
                teamName={teamName}
                projectName={projectName}
                overdue={overdue}
                busy={busy}
                onDetail={(t) => void openDetail(t)}
                onStatus={can("my-tasks", "update") ? updateStatus : undefined}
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
            {page === "teams" && canViewTeams ? (
              <TeamsPage
                canCreate={can("teams", "create")}
                canEdit={can("teams", "update")}
                canDelete={can("teams", "delete")}
                board={board}
                peopleNames={peopleNames}
                onNewTeam={() => void openEditor("teams", {})}
                onEditTeam={(t) => void openEditor("teams", t)}
                onDeleteTeam={deleteTeam}
                staffForm={staffForm}
                setStaffForm={setStaffForm}
                staffFormRef={staffFormRef}
                onSaveStaff={saveStaff}
                onEditStaff={editStaff}
                onDeleteStaff={deleteStaff}
                onResetStaffForm={resetStaffForm}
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
            canCreateTeam={can("teams", "create")}
            key={`${editor.kind}-${editor.item.id || "new"}`}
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

function toggleHrTeam(
  selected: HrTeamOption[],
  value: HrTeamOption,
  checked: boolean,
): HrTeamOption[] {
  if (checked) {
    return HR_TEAM_OPTIONS.filter(
      (opt) => opt === value || selected.includes(opt),
    );
  }
  return selected.filter((opt) => opt !== value);
}

function PositionSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const summary = value || "— Chọn vị trí —";

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="field hr-dropdown" ref={rootRef}>
      <span className="hr-dropdown-label">Vị trí</span>
      <div className="hr-dropdown-shell">
        <button
          type="button"
          className={`hr-dropdown-trigger${open ? " open" : ""}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className={value ? "" : "hr-dropdown-placeholder"}>
            {summary}
          </span>
          <ChevronDown className="h-4 w-4" aria-hidden />
        </button>
        {open ? (
          <div
            className="hr-dropdown-menu hr-dropdown-menu-tall"
            role="listbox"
            aria-label="Vị trí"
          >
            <button
              type="button"
              className={`hr-dropdown-option-btn${!value ? " selected" : ""}`}
              role="option"
              aria-selected={!value}
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
            >
              — Chọn vị trí —
            </button>
            {HR_POSITION_OPTIONS.map((opt) => {
              const selected = value === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  className={`hr-dropdown-option-btn${selected ? " selected" : ""}`}
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(opt);
                    setOpen(false);
                  }}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function HrTeamsMultiSelect({
  selected,
  onChange,
}: {
  selected: HrTeamOption[];
  onChange: (next: HrTeamOption[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const summary = selected.length
    ? formatHrTeams(selected)
    : "— Chọn team HR —";

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="field hr-dropdown" ref={rootRef}>
      <span className="hr-dropdown-label">Team HR</span>
      <div className="hr-dropdown-shell">
        <button
          type="button"
          className={`hr-dropdown-trigger${open ? " open" : ""}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className={selected.length ? "" : "hr-dropdown-placeholder"}>
            {summary}
          </span>
          <ChevronDown className="h-4 w-4" aria-hidden />
        </button>
        {open ? (
          <div
            className="hr-dropdown-menu"
            role="listbox"
            aria-multiselectable="true"
            aria-label="Team HR"
          >
            {HR_TEAM_OPTIONS.map((opt) => {
              const checked = selected.includes(opt);
              return (
                <label key={opt} className="hr-dropdown-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      onChange(toggleHrTeam(selected, opt, e.target.checked))
                    }
                  />
                  <span>{opt}</span>
                </label>
              );
            })}
          </div>
        ) : null}
      </div>
      <p className="hr-teams-hint">Có thể chọn nhiều team cho một tài khoản.</p>
    </div>
  );
}

function monthOptions(board: Board) {
  const keys = new Set<string>([board.today.slice(0, 7)]);
  for (const item of [...board.projects, ...board.tasks]) {
    if (item.start) keys.add(item.start.slice(0, 7));
    if (item.due) keys.add(item.due.slice(0, 7));
  }
  return [...keys].sort().reverse();
}

function inMonth(date: string, month: string) {
  return Boolean(date) && date.slice(0, 7) === month;
}

function overlapsMonth(start: string, due: string, month: string) {
  if (!month) return true;
  const from = `${month}-01`;
  const to = `${month}-31`;
  return (!start || start <= to) && (!due || due >= from);
}

function onTimeDone(task: Task) {
  if (task.status !== "done") return false;
  const finished = task.submittedAt || task.completedAt;
  return !!finished && new Date(finished).getTime() <= taskDeadline(task.due, task.dueTime);
}

function Dashboard({
  board,
  canCreateTask,
  canCreateProject,
  canViewAllTasks,
  canViewProjects,
  canViewTeams,
  overdue,
  peopleNames,
  onNewTask,
  onNewProject,
  onOpenTask,
  onGo,
  onStatus,
}: {
  board: Board;
  canCreateTask: boolean;
  canCreateProject: boolean;
  canViewAllTasks?: boolean;
  canViewProjects: boolean;
  canViewTeams: boolean;
  overdue: (t: Task) => boolean;
  peopleNames: (emails: string[]) => string;
  onNewTask: () => void;
  onNewProject: () => void;
  onOpenTask: (task: Task) => void;
  onGo: (page: PageKey) => void;
  onStatus?: (t: Task, s: Status) => void;
}) {
  const [month, setMonth] = useState(board.today.slice(0, 7));
  const [team, setTeam] = useState("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");

  const filtered = board.tasks.filter((t) => {
    if (month && !overlapsMonth(t.start, t.due, month)) return false;
    if (team && t.teamId !== team) return false;
    if (status === "late" ? !overdue(t) : status && t.status !== status) return false;
    if (!query.trim()) return true;
    const blob = [
      t.name,
      peopleNames(t.assignees),
      byId(board.teams, t.teamId)?.name,
      byId(board.projects, t.projectId)?.name,
    ]
      .join(" ")
      .toLocaleLowerCase("vi");
    return blob.includes(query.trim().toLocaleLowerCase("vi"));
  });

  const done = filtered.filter((t) => t.status === "done").length;
  const waiting = filtered.filter((t) => t.status !== "done" && !!t.submittedAt).length;
  const late = filtered.filter(overdue).length;
  const projectsInScope = board.projects.filter(
    (p) =>
      (!team || p.teamId === team) &&
      (!month || overlapsMonth(p.start, p.due, month)),
  );
  const priorityTasks = [...filtered]
    .filter((t) => t.status !== "done")
    .sort(
      (a, b) =>
        Number(overdue(b)) - Number(overdue(a)) ||
        Number(b.priority === "urgent") - Number(a.priority === "urgent") ||
        Number(b.priority === "high") - Number(a.priority === "high") ||
        a.due.localeCompare(b.due),
    )
    .slice(0, 8);

  const teamPerf = board.teams
    .map((row) => {
      const list = filtered.filter((t) => t.teamId === row.id);
      const completed = list.filter((t) => t.status === "done").length;
      return {
        id: row.id,
        name: row.name,
        total: list.length,
        completed,
        open: list.length - completed,
        late: list.filter(overdue).length,
        onTime: list.filter(onTimeDone).length,
        percent: pct(completed, list.length),
      };
    })
    .filter((row) => row.total > 0 || !team);
  const perfMax = Math.max(1, ...teamPerf.map((t) => Math.max(t.completed, t.open)));
  const assigned = filtered.length;
  const completedAll = done;
  const onTimeRate = pct(
    filtered.filter(onTimeDone).length,
    completedAll || 0,
  );

  return (
    <>
      <div className="heading">
        <div>
          <h1>Tổng quan công việc</h1>
          <p>Quản lý hiệu suất toàn hệ thống</p>
        </div>
        {canCreateTask || canCreateProject ? (
          <div className="heading-actions">
            {canCreateProject && <button type="button" className="secondary" onClick={onNewProject}>
              ＋ Dự án
            </button>}
            {canCreateTask && <button type="button" className="primary" onClick={onNewTask}>
              ＋ Giao công việc
            </button>}
          </div>
        ) : null}
      </div>

      <div className="filters">
        <select value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="">Mọi tháng</option>
          {monthOptions(board).map((key) => (
            <option key={key} value={key}>
              Tháng {key.slice(5)}/{key.slice(0, 4)}
            </option>
          ))}
        </select>
        <select value={team} onChange={(e) => setTeam(e.target.value)}>
          <option value="">Tất cả team</option>
          {board.teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Tất cả trạng thái</option>
          {(Object.keys(STATUSES) as Status[]).map((s) => (
            <option key={s} value={s}>
              {STATUSES[s]}
            </option>
          ))}
          <option value="late">Quá hạn</option>
        </select>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm công việc, nhân sự…"
        />
      </div>

      <div className="metrics">
        <div className="metric tone-blue">
          <span>Dự án</span>
          <b>{projectsInScope.length}</b>
          <small>Trong bộ lọc</small>
        </div>
        <div className="metric tone-purple">
          <span>Chưa hoàn thành</span>
          <b>{filtered.length - done}</b>
          <small>Công việc đang mở</small>
        </div>
        <div className="metric tone-green">
          <span>Đã hoàn thành</span>
          <b>{done}</b>
          <small>{pct(done, filtered.length)}% tổng công việc</small>
        </div>
        <div className="metric tone-orange">
          <span>Chờ duyệt</span>
          <b>{waiting}</b>
          <small>Cần admin xác nhận</small>
        </div>
        <div className="metric risk">
          <span>Quá hạn</span>
          <b>{late}</b>
          <small>Cần xử lý ngay</small>
        </div>
      </div>

      <div className="overview-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Tiến độ dự án</h2>
            {canViewProjects && <button type="button" className="text-button" onClick={() => onGo("projects")}>
              Xem dự án →
            </button>}
          </div>
          <ProgressList
            records={projectsInScope.slice(0, 6)}
            tasks={filtered}
            keyName="projectId"
            showRatio
          />
        </section>
        <section className="panel">
          <div className="panel-head">
            <h2>Hiệu suất theo team</h2>
            {canViewTeams ? (
              <button type="button" className="text-button" onClick={() => onGo("teams")}>
                Xem team →
              </button>
            ) : null}
          </div>
          <ProgressList
            records={board.teams.filter((t) => !team || t.id === team).slice(0, 6)}
            tasks={filtered}
            keyName="teamId"
            showRatio
          />
        </section>
      </div>

      <TeamPerformancePanel
        assigned={assigned}
        completed={completedAll}
        onTimeRate={onTimeRate}
        late={late}
        teams={teamPerf}
        max={perfMax}
      />

      <section className="panel">
        <div className="panel-head">
          <h2>Kanban công việc</h2>
          {canViewAllTasks ? (
            <button type="button" className="text-button" onClick={() => onGo("tasks")}>
              Mở trang Công việc →
            </button>
          ) : null}
        </div>
        <KanbanBoard
          tasks={filtered}
          board={board}
          onOpen={onOpenTask}
          onStatus={onStatus}
        />
      </section>

      <aside className="schedule">
        ◷ Báo cáo email hằng tuần: Thứ Hai · khoảng <strong>{board.schedule}</strong> giờ
        Việt Nam · Cron nội bộ (không dùng Apps Script)
      </aside>

      <section className="panel">
        <div className="panel-head">
          <h2>Công việc cần ưu tiên</h2>
          {canViewAllTasks ? (
            <button type="button" className="text-button" onClick={() => onGo("tasks")}>
              Xem tất cả →
            </button>
          ) : null}
        </div>
        <SimpleTaskTable
          tasks={priorityTasks}
          board={board}
          overdue={overdue}
          peopleNames={peopleNames}
          onOpen={onOpenTask}
        />
      </section>
    </>
  );
}

function TeamPerformancePanel({
  assigned,
  completed,
  onTimeRate,
  late,
  teams,
  max,
}: {
  assigned: number;
  completed: number;
  onTimeRate: number;
  late: number;
  teams: Array<{
    id: string;
    name: string;
    total: number;
    completed: number;
    open: number;
  }>;
  max: number;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Team Performance</h2>
          <p className="panel-sub">Theo công việc thật trong bộ lọc hiện tại</p>
        </div>
      </div>
      <div className="perf-metrics">
        <div>
          <span>Task được giao</span>
          <b className="tone-blue-text">{assigned}</b>
        </div>
        <div>
          <span>Đã hoàn thành</span>
          <b className="tone-green-text">{completed}</b>
        </div>
        <div>
          <span>Đúng hạn</span>
          <b className="tone-green-text">{completed ? `${onTimeRate}%` : "—"}</b>
        </div>
        <div>
          <span>Quá hạn</span>
          <b className="tone-red-text">{late}</b>
        </div>
      </div>
      {teams.length ? (
        <div className="perf-chart">
          {teams.map((team) => (
            <div key={team.id} className="perf-col">
              <div className="perf-bars">
                <div
                  className="perf-bar done"
                  style={{ height: `${Math.round((team.completed / max) * 120)}px` }}
                  title={`Hoàn thành: ${team.completed}`}
                />
                <div
                  className="perf-bar open"
                  style={{ height: `${Math.round((team.open / max) * 120)}px` }}
                  title={`Chưa hoàn thành: ${team.open}`}
                />
              </div>
              <strong>{team.name}</strong>
              <small>
                {team.completed}/{team.total}
              </small>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty">Chưa có công việc để phân tích.</div>
      )}
      <div className="perf-legend">
        <span>
          <i className="done" /> Hoàn thành
        </span>
        <span>
          <i className="open" /> Chưa hoàn thành
        </span>
      </div>
    </section>
  );
}

function TaskCompletionAction({ task, board, onStatus }: { task: Task; board: Board; onStatus?: (task: Task, status: Status) => void }) {
  if (task.status === "done") return null;
  if (task.submittedAt && !board.user.admin) return <small>Đã báo hoàn thành · Chờ admin xác nhận</small>;
  if (!task.submittedAt && !task.assignees.includes(board.user.email)) return null;
  return <button type="button" className="secondary" disabled={!onStatus} onClick={() => onStatus?.(task, "done")}>
    {task.submittedAt ? "Admin xác nhận hoàn thành" : "Báo hoàn thành"}
  </button>;
}

function KanbanBoard({
  tasks,
  board,
  onOpen,
  onStatus,
}: {
  tasks: Task[];
  board: Board;
  onOpen?: (task: Task) => void;
  onStatus?: (task: Task, status: Status) => void;
}) {
  const columns: Array<{ id: Status; label: string; tone: string }> = [
    { id: "todo", label: "Chưa bắt đầu", tone: "kanban-todo" },
    { id: "doing", label: "Đang thực hiện", tone: "kanban-doing" },
    { id: "blocked", label: "Trễ deadline", tone: "kanban-blocked" },
    { id: "done", label: "Hoàn thành", tone: "kanban-done" },
  ];

  return (
    <div className="kanban">
      {columns.map((col) => {
        const list = tasks.filter((t) => t.status === col.id);
        return (
          <section key={col.id} className={`kanban-col ${col.tone}`}>
            <header>
              <h3>{col.label}</h3>
              <span>{list.length}</span>
            </header>
            <div className="kanban-list">
              {list.length ? (
                list.map((task) => {
                  return (
                    <article key={task.id} className="kanban-card">
                      <button
                        type="button"
                        className="kanban-title"
                        onClick={() => onOpen?.(task)}
                      >
                        {task.name}
                      </button>
                      <small>Bắt đầu: {dateText(task.start)}</small>
                      <small>Kết thúc: {dateText(task.due)} {task.dueTime || "23:59"}</small>
                      {onStatus ? (
                        <TaskCompletionAction task={task} board={board} onStatus={onStatus} />
                      ) : null}
                    </article>
                  );
                })
              ) : (
                <div className="kanban-empty">Trống</div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ProgressList({
  records,
  tasks,
  keyName,
  extra,
  showRatio = false,
}: {
  records: Array<{ id: string; name: string }>;
  tasks: Task[];
  keyName: "projectId" | "teamId";
  extra?: (r: { id: string; name: string }) => string;
  showRatio?: boolean;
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
              <span>
                {showRatio && list.length ? `${done}/${list.length} · ` : ""}
                {percent}%
              </span>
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
  onOpen,
}: {
  tasks: Task[];
  board: Board;
  overdue: (t: Task) => boolean;
  peopleNames: (e: string[]) => string;
  onOpen?: (task: Task) => void;
}) {
  if (!tasks.length) return <div className="empty">Không có công việc trong danh sách này.</div>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Công việc / Dự án</th>
            <th>Team</th>
            <th>Phụ trách</th>
            <th>Deadline</th>
            <th>Ưu tiên</th>
            <th>Trạng thái</th>
            <th>Thao tác</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => {
            const projectName = byId(board.projects, task.projectId)?.name;
            return (
              <tr key={task.id}>
                <td>
                  <div className={`task-name${task.parentId ? " child" : ""}`}>
                    {onOpen ? (
                      <button type="button" className="link-button" onClick={() => onOpen(task)}>
                        {task.parentId ? "↳ " : ""}
                        {task.name}
                      </button>
                    ) : (
                      <>
                        {task.parentId ? "↳ " : ""}
                        {task.name}
                      </>
                    )}
                  </div>
                  <small>{projectName || "Công việc độc lập"}</small>
                </td>
                <td>{byId(board.teams, task.teamId)?.name || "—"}</td>
                <td>{peopleNames(task.assignees)}</td>
                <td className={overdue(task) ? "late" : undefined}>
                  {dateText(task.due)}
                  {overdue(task) ? <span className="pill risk">Quá hạn</span> : null}
                </td>
                <td>
                  <span className={`pill priority-${task.priority}`}>
                    {PRIORITIES[task.priority]}
                  </span>
                </td>
                <td>
                  <span className={`status ${task.status}`}>{STATUSES[task.status]}</span>
                </td>
                <td>
                  {onOpen ? (
                    <button type="button" className="secondary" onClick={() => onOpen(task)}>
                      Xem / sửa
                    </button>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ProjectsPage({
  board,
  canCreate,
  canAssign,
  canEdit,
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
  canAssign: boolean;
  canEdit: boolean;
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
                  {canEdit && project.canEdit ? (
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
                  {canAssign ? (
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
  onStatus?: (t: Task, s: Status) => void;
}) {
  const [view, setView] = useState<"list" | "kanban">("kanban");
  return (
    <>
      <div className="heading">
        <div>
          <h1>Công việc</h1>
          <p>Giao việc, theo dõi công việc con và cập nhật trạng thái.</p>
        </div>
        <div className="heading-actions">
          <div className="view-toggle" role="group" aria-label="Kiểu hiển thị">
            <button
              type="button"
              className={view === "kanban" ? "primary" : "secondary"}
              onClick={() => setView("kanban")}
            >
              Kanban
            </button>
            <button
              type="button"
              className={view === "list" ? "primary" : "secondary"}
              onClick={() => setView("list")}
            >
              Danh sách
            </button>
          </div>
          {canCreate ? (
            <button type="button" className="primary" onClick={onNew}>
              ＋ Giao công việc
            </button>
          ) : null}
        </div>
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
      {view === "kanban" ? (
        <section className="panel">
          <div className="panel-head">
            <h2>Bảng Kanban</h2>
          </div>
          <KanbanBoard
            tasks={tasks}
            board={board}
            onOpen={onEdit}
            onStatus={onStatus}
          />
        </section>
      ) : null}
      {view === "list" ? (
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
                        <TaskCompletionAction task={task} board={board} onStatus={onStatus} />
                        {onStatus && task.canEdit ? (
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
      ) : null}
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
  onStatus?: (t: Task, s: Status) => void;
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
                        <TaskCompletionAction task={task} board={board} onStatus={onStatus} />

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

function monthWeeks(month: string) {
  const [year, mon] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const weeks: Array<{ label: string; start: number; end: number }> = [];
  for (let day = 1; day <= lastDay; day += 7) {
    const end = Math.min(day + 6, lastDay);
    weeks.push({
      label: `${String(day).padStart(2, "0")}–${String(end).padStart(2, "0")}/${String(mon).padStart(2, "0")}`,
      start: day,
      end,
    });
  }
  return { lastDay, weeks };
}

function TimelinePage({
  board,
  teamName,
}: {
  board: Board;
  teamName: (id: string) => string;
  projectName: (id: string) => string;
}) {
  const [month, setMonth] = useState(board.today.slice(0, 7));
  const { lastDay, weeks } = monthWeeks(month);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(lastDay).padStart(2, "0")}`;
  const today = board.today;
  const todayInMonth = inMonth(today, month);
  const todayDay = todayInMonth ? Number(today.slice(8, 10)) : null;
  const tones = ["gantt-blue", "gantt-purple", "gantt-green", "gantt-orange", "gantt-navy"];

  const projects = board.projects
    .filter((p) => overlapsMonth(p.start || monthStart, p.due || monthEnd, month))
    .sort((a, b) => (a.start || "").localeCompare(b.start || ""));

  function dayOffset(date: string) {
    if (!date) return 1;
    if (date < monthStart) return 1;
    if (date > monthEnd) return lastDay;
    return Number(date.slice(8, 10));
  }

  function projectLabel(project: Project) {
    const tasks = board.tasks.filter((t) => t.projectId === project.id);
    if (!tasks.length) return "Chưa có việc";
    const done = tasks.filter((t) => t.status === "done").length;
    if (done === tasks.length) return "Hoàn thành";
    if (done === 0 && tasks.every((t) => t.status === "todo")) return "Chưa bắt đầu";
    return "Đang triển khai";
  }

  return (
    <>
      <div className="heading">
        <div>
          <h1>Timeline</h1>
          <p>Gantt theo tháng từ ngày bắt đầu / hạn của dự án thật.</p>
        </div>
        <select value={month} onChange={(e) => setMonth(e.target.value)}>
          {monthOptions(board).map((key) => (
            <option key={key} value={key}>
              Tháng {key.slice(5)}/{key.slice(0, 4)}
            </option>
          ))}
        </select>
      </div>
      <section className="panel">
        <div className="panel-head">
          <h2>
            Project Timeline – Tháng {month.slice(5)}/{month.slice(0, 4)}
          </h2>
        </div>
        {!projects.length ? (
          <div className="empty">Không có dự án trong tháng này.</div>
        ) : (
          <div className="gantt">
            <div className="gantt-head">
              <div className="gantt-name">Dự án</div>
              <div
                className="gantt-scale"
                style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}
              >
                {weeks.map((week) => (
                  <span key={week.label}>{week.label}</span>
                ))}
              </div>
            </div>
            {projects.map((project, index) => {
              const startDay = dayOffset(project.start || monthStart);
              const endDay = Math.max(startDay, dayOffset(project.due || monthEnd));
              const left = ((startDay - 1) / lastDay) * 100;
              const width = ((endDay - startDay + 1) / lastDay) * 100;
              return (
                <div key={project.id} className="gantt-row">
                  <div className="gantt-name">
                    <strong>{project.name}</strong>
                    <small>{teamName(project.teamId)}</small>
                  </div>
                  <div className="gantt-track">
                    {todayDay != null ? (
                      <i
                        className="gantt-today"
                        style={{ left: `${((todayDay - 0.5) / lastDay) * 100}%` }}
                      />
                    ) : null}
                    <div
                      className={`gantt-bar ${tones[index % tones.length]}`}
                      style={{ left: `${left}%`, width: `${Math.max(width, 4)}%` }}
                      title={`${dateText(project.start)} – ${dateText(project.due)}`}
                    >
                      <span>{projectLabel(project)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
            {todayDay != null ? (
              <div className="gantt-today-label">
                <span style={{ left: `${((todayDay - 0.5) / lastDay) * 100}%` }}>
                  {dateText(today).slice(0, 5)}
                </span>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </>
  );
}

function TeamsPage({
  canCreate,
  canEdit,
  canDelete,
  board,
  peopleNames,
  onNewTeam,
  onEditTeam,
  staffForm,
  setStaffForm,
  staffFormRef,
  onSaveStaff,
  onEditStaff,
  onDeleteStaff,
  onDeleteTeam,
  onResetStaffForm,
  profileForm,
  setProfileForm,
  onSaveProfile,
  busy,
}: {
  board: Board;
  peopleNames: (e: string[]) => string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onNewTeam: () => void;
  onEditTeam: (t: Team) => void;
  onDeleteTeam: (t: Team) => void;
  staffForm: StaffFormState;
  setStaffForm: React.Dispatch<React.SetStateAction<StaffFormState>>;
  staffFormRef: React.RefObject<HTMLElement | null>;
  onSaveStaff: (e: React.FormEvent) => void;
  onEditStaff: (person: Person) => void;
  onDeleteStaff: (person: Person) => void;
  onResetStaffForm: () => void;
  profileForm: {
    fullName: string;
    position: string;
    hrTeams: HrTeamOption[];
  };
  setProfileForm: React.Dispatch<
    React.SetStateAction<{
      fullName: string;
      position: string;
      hrTeams: HrTeamOption[];
    }>
  >;
  onSaveProfile: (e: React.FormEvent) => void;
  busy: boolean;
}) {
  const editingStaff = Boolean(staffForm.id);
  return (
    <>
      <div className="heading">
        <div>
          <h1>Team & nhân sự</h1>
          <p>Danh mục nhân sự lưu trong database AdminPanel (không dùng Google Sheet).</p>
        </div>
        {board.user.admin && canCreate ? (
          <button type="button" className="primary" onClick={onNewTeam}>
            Tạo team
          </button>
        ) : null}
      </div>

      <section className="panel" style={{ marginTop: 0 }}>
        <div className="panel-head">
          <h2>Danh mục nhân sự</h2>
          {board.user.admin && canCreate ? (
            <button
              type="button"
              className="secondary"
              onClick={onResetStaffForm}
              disabled={busy}
            >
              ＋ Thêm mới
            </button>
          ) : null}
        </div>
        {board.people.length ? (
          <div className="scroll hr-directory-scroll">
            <table>
              <thead>
                <tr>
                  <th>Tên đầy đủ</th>
                  <th>Vị trí</th>
                  <th>Team HR</th>
                  <th>Email</th>
                  <th>Trạng thái</th>
                  {board.user.admin ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {board.people.map((person) => (
                  <tr
                    key={person.id || person.email}
                    className={
                      staffForm.id && staffForm.id === person.id
                        ? "hr-row-editing"
                        : undefined
                    }
                  >
                    <td>
                      {person.name}
                      {person.email === board.user.email ? (
                        <small style={{ display: "block", color: "var(--gold)" }}>
                          Bạn
                        </small>
                      ) : null}
                    </td>
                    <td>{person.position || "—"}</td>
                    <td>{formatHrTeams(person.hrTeams)}</td>
                    <td>{person.email}</td>
                    <td>{person.active ? "Đang làm việc" : "Ngừng hoạt động"}</td>
                    {board.user.admin ? (
                      <td>
                        <div className="hr-row-actions">
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy || !canEdit}
                            onClick={() => onEditStaff(person)}
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            className="secondary danger-btn"
                            disabled={
                              busy || !canDelete || person.email === board.user.email
                            }
                            onClick={() => onDeleteStaff(person)}
                          >
                            Xoá
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">Chưa có nhân sự.</div>
        )}
      </section>

      {board.user.admin && (editingStaff ? canEdit : canCreate) ? (
        <section
          className="panel hr-form-panel"
          style={{ marginTop: 15 }}
          ref={staffFormRef as React.RefObject<HTMLElement>}
        >
          <div className="panel-head">
            <h2>{editingStaff ? "Cập nhật nhân sự" : "Thêm nhân sự"}</h2>
            {editingStaff ? (
              <button
                type="button"
                className="secondary"
                onClick={onResetStaffForm}
                disabled={busy}
              >
                Huỷ sửa
              </button>
            ) : null}
          </div>
          <form
            noValidate
            onSubmit={onSaveStaff}
            className="dialog-body hr-form-body"
            style={{ paddingTop: 0 }}
          >
            <div className="hr-form-stack">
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
            <div className="hr-form-stack">
              <PositionSelect
                value={staffForm.position}
                onChange={(position) =>
                  setStaffForm((s) => ({ ...s, position }))
                }
              />
              <HrTeamsMultiSelect
                selected={staffForm.hrTeams}
                onChange={(hrTeams) => setStaffForm((s) => ({ ...s, hrTeams }))}
              />
            </div>
            <label className="hr-active-toggle">
              <input
                type="checkbox"
                checked={staffForm.active}
                onChange={(e) =>
                  setStaffForm((s) => ({ ...s, active: e.target.checked }))
                }
              />
              <span>Đang làm việc</span>
            </label>
            <div className="dialog-actions" style={{ border: 0, padding: 0 }}>
              {editingStaff ? (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={onResetStaffForm}
                >
                  Huỷ
                </button>
              ) : null}
              <button type="submit" className="primary" disabled={busy}>
                {editingStaff ? "Cập nhật nhân sự" : "Thêm nhân sự"}
              </button>
            </div>
          </form>
        </section>
      ) : null}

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
                          <div className="hr-row-actions">
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy || !canEdit}
                              onClick={() => onEditTeam(team)}
                            >
                              Sửa
                            </button>
                            <button
                              type="button"
                              className="secondary danger-btn"
                              disabled={busy || !canDelete}
                              onClick={() => onDeleteTeam(team)}
                            >
                              Xoá
                            </button>
                          </div>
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

      {canEdit && <section className="panel hr-form-panel" style={{ marginTop: 15 }}>
        <div className="panel-head">
          <h2>Thông tin cá nhân của tôi</h2>
        </div>
        <form
          noValidate
          onSubmit={onSaveProfile}
          className="dialog-body hr-form-body"
          style={{ paddingTop: 0 }}
        >
          <p className="hr-form-lead">
            Cập nhật họ tên, vị trí và team HR. Email đăng nhập:{" "}
            <strong>{board.user.email}</strong>
          </p>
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
          <div className="hr-form-stack">
            <PositionSelect
              value={profileForm.position}
              onChange={(position) =>
                setProfileForm((s) => ({ ...s, position }))
              }
            />
            <HrTeamsMultiSelect
              selected={profileForm.hrTeams}
              onChange={(hrTeams) =>
                setProfileForm((s) => ({ ...s, hrTeams }))
              }
            />
          </div>
          <div className="dialog-actions" style={{ border: 0, padding: 0 }}>
            <button type="submit" className="primary" disabled={busy}>
              Lưu thông tin của tôi
            </button>
          </div>
        </form>
      </section>}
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
        <div>
          <h2>{task.name}</h2>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Đóng">
          <X className="h-4 w-4" aria-hidden />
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
  canCreateTeam,
  board,
  kind,
  item,
  presets,
  filters,
  busy,
  onClose,
  onSave,
}: {
  canCreateTeam: boolean;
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

  const [name, setName] = useState(item.name || "");
  const [leader, setLeader] = useState(item.leader || "");

  const usesTeamNames = kind === "tasks" || kind === "projects";
  const taskTeamOptions = useMemo(() => {
    if (!usesTeamNames) return [];
    const options = new Map<string, string>();
    const names = item.id
      ? board.teams.filter(team => team.canEdit || team.id === item.teamId).map(team => team.name)
      : board.creation.teams;
    for (const name of names) options.set(normalizeVi(name), name);
    if (canCreateTeam) {
      const used = new Set(board.people.filter(person => person.active).flatMap(person => person.hrTeams));
      for (const name of HR_TEAM_OPTIONS) {
        if (used.has(name) && !options.has(normalizeVi(name))) options.set(normalizeVi(name), name);
      }
    }
    return [...options.values()];
  }, [usesTeamNames, item.id, item.teamId, board.teams, board.creation, board.people, canCreateTeam]);
  const [teamName, setTeamName] = useState(() => {
    if (!usesTeamNames) return "";
    const current = item.teamId ? byId(board.teams, item.teamId)?.name : "";
    const preset = presets?.teamId ? byId(board.teams, presets.teamId)?.name : "";
    const filtered = filters.team ? byId(board.teams, filters.team)?.name : "";
    for (const candidate of [current, preset, filtered]) {
      if (
        candidate &&
        taskTeamOptions.some((o) => normalizeVi(o) === normalizeVi(candidate))
      ) {
        return candidate;
      }
    }
    const ownTeams = board.people.find(person => person.email === board.user.email)?.hrTeams ?? [];
    return taskTeamOptions.find(name => ownTeams.some(team => normalizeVi(team) === normalizeVi(name)))
      ?? taskTeamOptions[0] ?? "";
  });
  const effectiveTeamId =
    board.teams.find((t) => normalizeVi(t.name) === normalizeVi(teamName))?.id ||
    "";
  const [projectId, setProjectId] = useState(
    item.projectId || presets?.projectId ||
      (board.projects.some(p => p.id === filters.project && p.teamId === effectiveTeamId) ? filters.project : ""),
  );
  const [parentId, setParentId] = useState(item.parentId || "");
  const [notificationTeams, setNotificationTeams] = useState<string[]>(item.notificationTeams || []);
  const [dueTime, setDueTime] = useState(item.dueTime || "");
  const [priority, setPriority] = useState<Priority>(item.priority || "normal");
  const [start, setStart] = useState(item.start || board.today);
  const [due, setDue] = useState(item.due || board.today);
  const [description, setDescription] = useState(item.description || "");
  const [people, setPeople] = useState<string[]>(item.people || item.assignees || []);
  const [personQuery, setPersonQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  const projectsForTeam = board.projects.filter(
    (p) => kind === "tasks" || p.teamId === effectiveTeamId,
  );
  const parents = board.tasks.filter(
    (t) =>
      (kind === "tasks" || t.teamId === effectiveTeamId) &&
      t.projectId === projectId &&
      !t.parentId &&
      t.id !== item.id,
  );

  const candidates = useMemo(() => {
    const selected = new Set(people);
    const list = board.people.filter(p => p.active || selected.has(p.email));
    for (const person of board.creation.people) {
      list.push({ ...person, id: "", position: "", hrTeams: [], active: true });
    }
    const teamKey = normalizeVi(teamName);
    const rank = (person: Person) => person.email === board.user.email ? 0 : kind === "tasks" ? 1 :
      person.hrTeams.some(team => normalizeVi(team) === teamKey) ? 1 : 2;
    list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "vi"));
    people.forEach((email) => {
      if (!list.some((p) => p.email === email)) {
        list.push({
          id: "",
          name: email,
          email,
          position: "",
          hrTeams: [],
          active: false,
        });
      }
    });
    return list;
  }, [board.people, board.creation, board.user.email, people, teamName, kind]);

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
          teamName,
          teamId: effectiveTeamId,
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
          teamName: "",
          teamId: byId(board.projects, projectId)?.teamId || byId(board.tasks, parentId)?.teamId || item.teamId || "",
          projectId,
          parentId,
          notificationTeams,
          dueTime,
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

  const isNewTask = kind === "tasks" && !item.id;

  return (
    <form className="workspace-editor" noValidate onSubmit={onSubmit}>
      <div className="dialog-head">
        <div>
          <h2>
            {isNewTask
              ? "Giao công việc mới"
              : item.id
                ? `Chỉnh sửa ${labels[kind]}`
                : `Tạo ${labels[kind]}`}
          </h2>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Đóng">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="dialog-body">
        <label className="field">
          {kind === "tasks" ? "Tên công việc *" : `Tên ${labels[kind]}`}
          <input
            required
            maxLength={kind === "teams" ? 100 : 160}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={
              kind === "tasks"
                ? "Ví dụ: Kiểm tra kết quả Mock Test tháng 12"
                : undefined
            }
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
            {kind === "tasks" ? <fieldset className="people-picker">
              <legend>Phòng ban / Team nhận việc và thông báo</legend>
              <div className="people-options">{HR_TEAM_OPTIONS.map(team => <label key={team} className="person-option">
                <input type="checkbox" checked={notificationTeams.includes(team)} onChange={e => setNotificationTeams(prev => e.target.checked ? [...prev, team] : prev.filter(t => t !== team))} />
                <span>{team}</span>
              </label>)}</div>
              <small>Nhân sự đang hoạt động của phòng ban được chọn sẽ nhận thông báo. Chọn người thực hiện ở mục Nhân sự phụ trách bên dưới.</small>
            </fieldset> : (            <label className="field">
              Team
              <select
                required
                value={teamName}
                onChange={(e) => {
                  setTeamName(e.target.value);
                  setProjectId("");
                  setParentId("");
                }}
              >
                {taskTeamOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>)}


            {kind === "tasks" ? (
              <>
                <div className="pair">
                  <label className="field">
                    Dự án liên quan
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
                <fieldset className="priority-radios">
                  <legend>Mức độ ưu tiên</legend>
                  {(Object.keys(PRIORITIES) as Priority[]).map((p) => (
                    <label key={p} className={p === "urgent" ? "urgent" : undefined}>
                      <input
                        type="radio"
                        name="priority"
                        checked={priority === p}
                        onChange={() => setPriority(p)}
                      />
                      {PRIORITIES[p]}
                    </label>
                  ))}
                </fieldset>
              </>
            ) : null}

            <fieldset className="people-picker">
              <legend>
                {kind === "tasks" ? "Nhân sự phụ trách *" : "Nhân sự tham gia"}
              </legend>
              <input
                type="search"
                aria-label="Tìm nhân sự theo tên hoặc email"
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
                {kind === "tasks" ? "Deadline *" : "Hạn hoàn thành"}
                <input
                  required
                  type="date"
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                />
              </label>
            </div>
            {kind === "tasks" ? <label className="field">Giờ kết thúc (giờ Việt Nam, không bắt buộc)
              <input type="time" value={dueTime} onChange={e => setDueTime(e.target.value)} />
              <small>Để trống nghĩa là đến cuối ngày kết thúc (23:59:59).</small>
            </label> : null}
            <label className="field editor-description">
              {kind === "tasks"
                ? "Mô tả và kết quả cần bàn giao"
                : "Mô tả"}
              <textarea
                rows={3}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  kind === "tasks"
                    ? "Nội dung công việc, yêu cầu, tiêu chí hoàn thành…"
                    : undefined
                }
              />
            </label>
          </>
        )}

      </div>
      <div className="dialog-actions">
        {error ? <div className="alert" role="alert">{error}</div> : null}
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
