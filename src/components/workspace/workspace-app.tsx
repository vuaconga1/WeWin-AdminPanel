"use client";

import { writeKey, type WriteAction } from "@/lib/page-access";
import { useAllowedTab } from "@/hooks/use-allowed-tab";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  CornerDownRight,
  Download,
  Pencil,
  RefreshCw,
  Search,
  Users,
  X,
} from "lucide-react";
import { refreshSidebarNotices } from "@/lib/sidebar-notices-events";
import { cachedFetch, isCacheFresh, peekCache, setCache } from "@/lib/client-cache";
import {
  HR_POSITION_OPTIONS,
  HR_TEAM_OPTIONS,
  PROJECT_COLOR_SWATCHES,
  WORKSPACE_KANBAN_COLUMNS,
  formatHrTeams,
  isDarkHexColor,
  isTaskDueToday,
  isTaskOnTime,
  isTaskOverdue,
  normalizeHexColor,
  normalizeHrPosition,
  normalizeHrTeams,
  normalizeVi,
  taskKanbanColumn,
  taskReportDepartments,
  type HrTeamOption,
  type WorkspaceKanbanColumnKey,
} from "@/lib/workspace/constants";
import "./workspace.css";

const BOARD_CACHE_KEY = "/api/workspace/board";
const BOARD_TTL_MS = 30_000;

type Status = "todo" | "doing" | "blocked" | "done";
type Priority = "normal" | "high" | "urgent";
type TaskActionMode = "submit" | "approve" | "return";
type TaskActionState = {
  mode: TaskActionMode;
  task: Task;
  returnStatus?: Status;
};
type TaskActionFn = (
  task: Task,
  action: "set_status" | "submit" | "approve" | "return",
  status: Status,
  note?: string,
) => Promise<void>;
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
  bgColor: string;
  teamId: string;
  notificationTeams: string[];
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
  completionNote: string;
  reviewNote: string;
  reviewedAt: string;
  reviewedByEmail: string;
  approvedAt: string;
  createdAt: string;
  overdue: boolean;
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
  blocked: "Đang vướng",
  done: "Hoàn thành",
};

const PRIORITIES: Record<Priority, string> = {
  normal: "Bình thường",
  high: "Cao",
  urgent: "Khẩn",
};

const OPEN_STATUSES: Status[] = ["todo", "doing", "blocked"];

function byId<T extends { id: string }>(list: T[], id: string) {
  return list.find((item) => item.id === id);
}

function dateText(date: string) {
  return date ? date.split("-").reverse().join("/") : "—";
}

function dateTimeText(iso: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  return d.toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function pct(done: number, total: number) {
  return total ? Math.round((done * 100) / total) : 0;
}

function initials(name: string) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function shortName(name: string) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 2) return name;
  return parts.slice(-2).join(" ");
}

function avgCycleDays(tasks: Task[]): string {
  const durations: number[] = [];
  for (const t of tasks) {
    if (t.status !== "done" || !t.createdAt) continue;
    const end = t.submittedAt || t.approvedAt || t.completedAt;
    if (!end) continue;
    const diff = new Date(end).getTime() - new Date(t.createdAt).getTime();
    if (Number.isFinite(diff) && diff >= 0) {
      durations.push(diff / 86_400_000);
    }
  }
  if (!durations.length) return "—";
  const avg = durations.reduce((sum, v) => sum + v, 0) / durations.length;
  return avg < 1 ? `${Math.max(1, Math.round(avg * 24))} giờ` : `${avg.toFixed(1)} ngày`;
}

function formatTaskDepartments(task: Task, teams: Team[]): string {
  return taskReportDepartments(task, teams).join(", ") || "—";
}

function collectDepartmentNames(tasks: Task[], teams: Team[]): string[] {
  const map = new Map<string, string>();
  const add = (raw: string) => {
    const name = raw.trim();
    const key = normalizeVi(name);
    if (!key || map.has(key)) return;
    map.set(key, name);
  };
  for (const t of tasks) {
    for (const dept of taskReportDepartments(t, teams)) add(dept);
  }
  for (const team of teams) add(team.name);
  return [...map.values()].sort((a, b) => a.localeCompare(b, "vi"));
}

function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function exportTasksCsv(
  tasks: Task[],
  board: Board,
  peopleNames: (emails: string[]) => string,
  overdue: (t: Task) => boolean,
  suffix: string,
) {
  const headers = [
    "Tên công việc",
    "Công việc cha",
    "Dự án",
    "Phòng ban báo cáo",
    "Người phụ trách",
    "Ưu tiên",
    "Trạng thái",
    "Chờ duyệt",
    "Ngày giao",
    "Ngày bắt đầu",
    "Deadline",
    "Giờ hạn",
    "Ngày báo xong",
    "Ngày duyệt",
    "Đánh giá hạn",
    "Ghi chú bàn giao",
    "Lý do yêu cầu sửa",
  ];
  const rows = tasks.map((t) => {
    const waiting = t.status !== "done" && Boolean(t.submittedAt);
    const col = taskKanbanColumn(t);
    const dueEval =
      t.status === "done"
        ? isTaskOnTime(t)
          ? "Đúng hạn"
          : "Trễ hạn"
        : overdue(t)
          ? "Quá hạn"
          : "Trong hạn";
    return [
      t.name,
      t.parentName || "",
      byId(board.projects, t.projectId)?.name || "Độc lập",
      formatTaskDepartments(t, board.teams),
      peopleNames(t.assignees),
      PRIORITIES[t.priority],
      WORKSPACE_KANBAN_COLUMNS[col],
      waiting ? "Có" : "Không",
      t.createdAt ? dateTimeText(t.createdAt) : "",
      dateText(t.start),
      dateText(t.due),
      t.dueTime || "23:59",
      t.submittedAt ? dateTimeText(t.submittedAt) : "",
      t.approvedAt ? dateTimeText(t.approvedAt) : "",
      dueEval,
      t.completionNote || "",
      t.reviewNote || "",
    ];
  });
  const csv = "\uFEFF" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `workspace-report-${suffix || board.today}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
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
  const [actionModal, setActionModal] = useState<TaskActionState | null>(null);
  const [staffModal, setStaffModal] = useState<Person | null>(null);
  const [staffForm, setStaffForm] = useState<StaffFormState>(EMPTY_STAFF_FORM);
  const [profileForm, setProfileForm] = useState({
    fullName: "",
    position: "",
    hrTeams: [] as HrTeamOption[],
  });
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
      setEditor(null);
      setActionModal(null);
      setStaffModal(null);
      setDetailTask(hydrated);
    },
    [hydrateDescription],
  );

  const openEditorClean = useCallback(
    async (
      kind: Kind,
      item: Partial<Team & Project & Task>,
      presets?: { projectId?: string; teamId?: string },
    ) => {
      setDetailTask(null);
      setActionModal(null);
      setStaffModal(null);
      await openEditor(kind, item, presets);
    },
    [openEditor],
  );

  const openActionModal = useCallback((state: TaskActionState) => {
    setEditor(null);
    setDetailTask(null);
    setStaffModal(null);
    setActionModal(state);
  }, []);

  const closeDialogAnimated = useCallback(() => {
    const el = dialogRef.current;
    if (!el || !el.open) {
      setEditor(null);
      setDetailTask(null);
      setActionModal(null);
      setStaffModal(null);
      return;
    }
    if (el.dataset.closing === "true") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.close();
      return;
    }
    el.dataset.closing = "true";
    if (closingTimerRef.current) clearTimeout(closingTimerRef.current);
    closingTimerRef.current = setTimeout(() => {
      delete el.dataset.closing;
      if (el.open) el.close();
      closingTimerRef.current = null;
    }, 240);
  }, []);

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
      if (!document.hidden) {
        setBoard((current) =>
          current
            ? {
              ...current,
              tasks: current.tasks.map((task) => ({
                ...task,
                overdue: isTaskOverdue(task),
              })),
            }
            : current,
        );
      }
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

  const modalOpen = Boolean(editor || detailTask || actionModal || staffModal);
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (modalOpen) {
      if (closingTimerRef.current) {
        clearTimeout(closingTimerRef.current);
        closingTimerRef.current = null;
      }
      delete el.dataset.closing;
      if (!el.open) el.showModal();
    } else if (el.open) {
      closeDialogAnimated();
    }
  }, [modalOpen, closeDialogAnimated]);

  useEffect(() => {
    return () => {
      if (closingTimerRef.current) clearTimeout(closingTimerRef.current);
    };
  }, []);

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
    (item: { status: Status; due: string; dueTime?: string; submittedAt?: string }) =>
      isTaskOverdue(item),
    [],
  );

  const filteredTasks = useMemo(() => {
    if (!board) return [];
    const query = filters.query.trim().toLocaleLowerCase("vi");
    const tasks = board.tasks
      .filter(
        (task) =>
          (!filters.team ||
            task.teamId === filters.team ||
            taskReportDepartments(task, board.teams).some(
              (d) => normalizeVi(d) === normalizeVi(filters.team),
            )) &&
          (!filters.project || task.projectId === filters.project) &&
          (!filters.status ||
            (filters.status === "late"
              ? overdue(task)
              : filters.status === "review"
                ? task.status !== "done" && Boolean(task.submittedAt)
                : task.status === filters.status && !(filters.status !== "done" && task.submittedAt))) &&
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
      closeDialogAnimated();
      if (kind === "tasks") refreshSidebarNotices();
      showToast(`Đã lưu ${kind === "teams" ? "team" : kind === "projects" ? "dự án" : "công việc"}.`);
    } catch (err) {
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function handleTaskAction(
    task: Task,
    action: "set_status" | "submit" | "approve" | "return",
    status: Status,
    note = "",
  ) {
    setBusy(true);
    try {
      const res = await fetch(`/api/workspace/tasks/${task.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, updated: task.updated, action, note }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const next = (await res.json()) as Board;
      setCache(BOARD_CACHE_KEY, next, BOARD_TTL_MS);
      setBoard(next);
      syncProfileForm(next);
      refreshSidebarNotices();
      if (actionModal) closeDialogAnimated();
      setDetailTask((prev) => {
        if (!prev || prev.id !== task.id) return prev;
        const fresh = next.tasks.find((t) => t.id === task.id);
        return fresh ? { ...fresh, description: prev.description } : null;
      });
      const msg =
        action === "submit"
          ? "Đã báo hoàn thành, chờ admin xác nhận."
          : action === "approve"
            ? "Đã duyệt hoàn thành."
            : action === "return"
              ? "Đã yêu cầu làm lại và gửi thông báo."
              : `Đã chuyển sang "${STATUSES[status]}".`;
      showToast(msg);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Cập nhật thất bại";
      showToast(message, true);
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function saveStaff(e: React.FormEvent) {
    e.preventDefault();
    if (!board?.user.admin || busy || !staffForm.id) return;
    setBusy(true);
    try {
      const res = await fetch("/api/workspace/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: staffForm.id,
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
      closeDialogAnimated();
      showToast("Đã cập nhật nhân sự.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lưu thất bại", true);
    } finally {
      setBusy(false);
    }
  }

  function editStaff(person: Person) {
    setEditor(null);
    setDetailTask(null);
    setActionModal(null);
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
    setStaffModal(person);
  }

  async function deleteStaff(person: Person) {
    if (!board?.user.admin || busy) return;
    if (person.email === board.user.email) {
      showToast("Không thể ngừng hoạt động chính bạn.", true);
      return;
    }
    const ok = window.confirm(
      `Ngừng hoạt động "${person.name}" (${person.email}) trong Workspace? Tài khoản đăng nhập vẫn được giữ; để xoá tài khoản, vào trang Quản lý tài khoản.`,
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
      if (staffForm.id === person.id) {
        setStaffForm(EMPTY_STAFF_FORM);
        setStaffModal(null);
      }
      showToast("Đã chuyển nhân sự sang ngừng hoạt động.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Cập nhật thất bại", true);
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
                canUpdateTasks={can("tasks", "update")}
                overdue={overdue}
                peopleNames={peopleNames}
                personName={personName}
                onNewTask={() => void openEditorClean("tasks", {})}
                onNewProject={() => void openEditorClean("projects", {})}
                onOpenTask={(task) => void openDetail(task)}
                onGo={(p) => goToPage(p)}
                onTaskAction={can("tasks", "update") || can("my-tasks", "update") ? handleTaskAction : undefined}
                onOpenAction={can("tasks", "update") || can("my-tasks", "update") ? openActionModal : undefined}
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
                personName={personName}
                overdue={overdue}
                onNew={() => void openEditorClean("projects", {})}
                onEdit={(p) => void openEditorClean("projects", p)}
                onViewTasks={(projectId) => {
                  setFilters({ query: "", status: "", team: "", project: projectId });
                  if (canViewTasks) goToPage("tasks");
                }}
                onAssign={(project) =>
                  void openEditorClean(
                    "tasks",
                    { notificationTeams: project.notificationTeams },
                    { projectId: project.id, teamId: project.teamId },
                  )
                }
              />
            ) : null}
            {page === "tasks" && canViewTasks ? (
              <TasksPage
                board={board}
                canCreate={canCreateTask}
                canEditTasks={can("tasks", "update")}
                filters={filters}
                setFilters={setFilters}
                tasks={filteredTasks}
                teamName={teamName}
                projectName={projectName}
                peopleNames={peopleNames}
                personName={personName}
                overdue={overdue}
                busy={busy}
                onNew={() => void openEditorClean("tasks", {})}
                onEdit={(t) => can("tasks", "update") && t.canEdit ? void openEditorClean("tasks", t) : void openDetail(t)}
                onDetail={(t) => void openDetail(t)}
                onTaskAction={can("tasks", "update") || can("my-tasks", "update") ? handleTaskAction : undefined}
                onOpenAction={can("tasks", "update") || can("my-tasks", "update") ? openActionModal : undefined}
              />
            ) : null}
            {page === "my-tasks" ? (
              <MyTasksPage
                board={board}
                tasks={myTasks}
                canViewAllTasks={canViewTasks}
                canEditTasks={can("tasks", "update")}
                teamName={teamName}
                projectName={projectName}
                overdue={overdue}
                busy={busy}
                onDetail={(t) => void openDetail(t)}
                onTaskAction={can("my-tasks", "update") || can("tasks", "update") ? handleTaskAction : undefined}
                onOpenAction={can("my-tasks", "update") || can("tasks", "update") ? openActionModal : undefined}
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
                onNewTeam={() => void openEditorClean("teams", {})}
                onEditTeam={(t) => void openEditorClean("teams", t)}
                onDeleteTeam={deleteTeam}
                onEditStaff={editStaff}
                onDeleteStaff={deleteStaff}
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
        data-wide={detailTask ? "true" : undefined}
        onClick={(e) => {
          if (e.target === dialogRef.current && !busy) closeDialogAnimated();
        }}
        onClose={() => {
          setEditor(null);
          setDetailTask(null);
          setActionModal(null);
          setStaffModal(null);
        }}
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) closeDialogAnimated();
        }}
      >
        {detailTask ? (
          <div className="curtain-stage" key={`detail-${detailTask.id}`}>
            <TaskDetail
              task={detailTask}
              teamName={teamName}
              projectName={projectName}
              peopleNames={peopleNames}
              personName={personName}
              board={board}
              busy={busy}
              canEdit={can("tasks", "update") && detailTask.canEdit}
              onEdit={() => void openEditorClean("tasks", detailTask)}
              onOpenTask={(t) => void openDetail(t)}
              onTaskAction={can("tasks", "update") || can("my-tasks", "update") ? handleTaskAction : undefined}
              onOpenAction={can("tasks", "update") || can("my-tasks", "update") ? openActionModal : undefined}
              onClose={closeDialogAnimated}
            />
          </div>
        ) : null}
        {actionModal ? (
          <div className="curtain-stage" key={`action-${actionModal.mode}-${actionModal.task.id}`}>
            <TaskActionDialog
              state={actionModal}
              board={board}
              personName={personName}
              busy={busy}
              onClose={closeDialogAnimated}
              onConfirm={async (status, note) => {
                await handleTaskAction(actionModal.task, actionModal.mode, status, note);
              }}
            />
          </div>
        ) : null}
        {staffModal ? (
          <div className="curtain-stage" key={`staff-${staffModal.id}`}>
            <div className="dialog-head">
              <h2>Cập nhật nhân sự</h2>
              <button
                type="button"
                className="ghost"
                disabled={busy}
                onClick={closeDialogAnimated}
                aria-label="Đóng"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <form noValidate onSubmit={saveStaff}>
              <div className="dialog-body" style={{ gridTemplateColumns: "1fr" }}>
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
                  Email (đổi tại Quản lý tài khoản)
                  <input type="email" value={staffForm.email} readOnly disabled />
                </label>
                <label className="field">
                  Vị trí
                  <select
                    value={staffForm.position}
                    onChange={(e) =>
                      setStaffForm((s) => ({ ...s, position: e.target.value }))
                    }
                  >
                    <option value="">— Chưa gán —</option>
                    {HR_POSITION_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="field">
                  <span>Team HR</span>
                  <div className="grid grid-cols-2 gap-1 rounded-lg border border-wewin-border p-2 sm:grid-cols-3">
                    {HR_TEAM_OPTIONS.map((opt) => (
                      <label key={opt} className="hr-dropdown-option">
                        <input
                          type="checkbox"
                          checked={staffForm.hrTeams.includes(opt)}
                          onChange={(e) =>
                            setStaffForm((s) => ({
                              ...s,
                              hrTeams: toggleHrTeam(s.hrTeams, opt, e.target.checked),
                            }))
                          }
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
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
              </div>
              <div className="dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={closeDialogAnimated}
                >
                  Huỷ
                </button>
                <button type="submit" className="primary" disabled={busy}>
                  Lưu thay đổi
                </button>
              </div>
            </form>
          </div>
        ) : null}
        {editor ? (
          <div className="curtain-stage" key={`editor-${editor.kind}-${editor.item.id || "new"}`}>
            <RecordEditor
              canCreateTeam={can("teams", "create")}
              key={`${editor.kind}-${editor.item.id || "new"}`}
              board={board}
              kind={editor.kind}
              item={editor.item}
              presets={editor.presets}
              filters={filters}
              busy={busy}
              onClose={closeDialogAnimated}
              onSave={saveRecord}
            />
          </div>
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
  return isTaskOnTime(task);
}

function Dashboard({
  board,
  canCreateTask,
  canCreateProject,
  canViewAllTasks,
  canViewProjects,
  canViewTeams,
  canUpdateTasks,
  overdue,
  peopleNames,
  personName,
  onNewTask,
  onNewProject,
  onOpenTask,
  onGo,
  onTaskAction,
  onOpenAction,
}: {
  board: Board;
  canCreateTask: boolean;
  canCreateProject: boolean;
  canViewAllTasks?: boolean;
  canViewProjects: boolean;
  canViewTeams: boolean;
  canUpdateTasks?: boolean;
  overdue: (t: Task) => boolean;
  peopleNames: (emails: string[]) => string;
  personName: (email: string) => string;
  onNewTask: () => void;
  onNewProject: () => void;
  onOpenTask: (task: Task) => void;
  onGo: (page: PageKey) => void;
  onTaskAction?: TaskActionFn;
  onOpenAction?: (state: TaskActionState) => void;
}) {
  const [month, setMonth] = useState(board.today.slice(0, 7));
  const [team, setTeam] = useState("");
  const [assignee, setAssignee] = useState("");
  const [priority, setPriority] = useState("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");

  const departmentOptions = useMemo(
    () => collectDepartmentNames(board.tasks, board.teams),
    [board.tasks, board.teams],
  );
  const selectedDeptKey = normalizeVi(team);

  const baseScoped = board.tasks.filter((t) => {
    if (month && !overlapsMonth(t.start, t.due, month)) return false;
    if (
      selectedDeptKey &&
      !taskReportDepartments(t, board.teams).some((d) => normalizeVi(d) === selectedDeptKey)
    ) {
      return false;
    }
    if (priority && t.priority !== priority) return false;
    if (!query.trim()) return true;
    const blob = [
      t.name,
      peopleNames(t.assignees),
      formatTaskDepartments(t, board.teams),
      byId(board.projects, t.projectId)?.name,
    ]
      .join(" ")
      .toLocaleLowerCase("vi");
    return blob.includes(query.trim().toLocaleLowerCase("vi"));
  });

  const assigneeScoped = assignee
    ? baseScoped.filter((t) => t.assignees.includes(assignee))
    : baseScoped;

  const filtered = assigneeScoped.filter((t) => {
    if (!status) return true;
    if (status === "open") return t.status !== "done";
    if (status === "late") return overdue(t);
    if (status === "review") return t.status !== "done" && Boolean(t.submittedAt);
    if (status === "done") return t.status === "done";
    return t.status === status && !t.submittedAt;
  });

  const done = assigneeScoped.filter((t) => t.status === "done").length;
  const openAll = assigneeScoped.length - done;
  const waiting = assigneeScoped.filter((t) => t.status !== "done" && Boolean(t.submittedAt)).length;
  const late = assigneeScoped.filter(overdue).length;
  const projectsInScope = board.projects.filter(
    (p) =>
      (!selectedDeptKey ||
        normalizeVi(byId(board.teams, p.teamId)?.name || "") === selectedDeptKey ||
        board.tasks.some(
          (t) =>
            t.projectId === p.id &&
            taskReportDepartments(t, board.teams).some((d) => normalizeVi(d) === selectedDeptKey),
        )) &&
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

  const deptBuckets = new Map<
    string,
    {
      id: string;
      name: string;
      total: number;
      completed: number;
      open: number;
      late: number;
      onTime: number;
    }
  >();
  for (const t of filtered) {
    for (const deptName of taskReportDepartments(t, board.teams)) {
      const key = normalizeVi(deptName);
      if (selectedDeptKey && key !== selectedDeptKey) continue;
      let bucket = deptBuckets.get(key);
      if (!bucket) {
        bucket = {
          id: key,
          name: deptName,
          total: 0,
          completed: 0,
          open: 0,
          late: 0,
          onTime: 0,
        };
        deptBuckets.set(key, bucket);
      }
      bucket.total += 1;
      if (t.status === "done") {
        bucket.completed += 1;
        if (onTimeDone(t)) bucket.onTime += 1;
      } else {
        bucket.open += 1;
        if (overdue(t)) bucket.late += 1;
      }
    }
  }
  const teamPerf = [...deptBuckets.values()]
    .map((row) => ({
      ...row,
      onTimeRate: pct(row.onTime, row.completed),
      percent: pct(row.completed, row.total),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const perfMax = Math.max(
    1,
    ...teamPerf.map((t) => Math.max(t.completed, t.open, t.late)),
  );
  const assigned = filtered.length;
  const completedAll = filtered.filter((t) => t.status === "done").length;
  const filteredLate = filtered.filter(overdue).length;
  const onTimeRate = pct(
    filtered.filter(onTimeDone).length,
    completedAll || 0,
  );
  const cycleText = avgCycleDays(filtered);

  const staffMap = new Map<
    string,
    {
      email: string;
      name: string;
      hrTeams: string[];
      open: number;
      blocked: number;
      review: number;
      done: number;
      onTime: number;
      late: number;
    }
  >();
  for (const t of baseScoped) {
    for (const email of t.assignees) {
      let row = staffMap.get(email);
      if (!row) {
        const person = board.people.find((p) => p.email === email);
        row = {
          email,
          name: person?.name || personName(email),
          hrTeams: person?.hrTeams || [],
          open: 0,
          blocked: 0,
          review: 0,
          done: 0,
          onTime: 0,
          late: 0,
        };
        staffMap.set(email, row);
      }
      if (t.status === "done") {
        row.done += 1;
        if (onTimeDone(t)) row.onTime += 1;
      } else {
        row.open += 1;
        if (t.submittedAt) row.review += 1;
        else if (t.status === "blocked") row.blocked += 1;
        if (overdue(t)) row.late += 1;
      }
    }
  }
  const staffPerf = [...staffMap.values()].sort(
    (a, b) =>
      b.late - a.late ||
      b.open - a.open ||
      b.review - a.review ||
      a.name.localeCompare(b.name, "vi"),
  );

  const assigneeOptions = useMemo(() => {
    const emails = new Set<string>(board.tasks.flatMap((t) => t.assignees));
    return [...emails]
      .map((email) => ({ email, name: personName(email) }))
      .sort((a, b) => a.name.localeCompare(b.name, "vi"));
  }, [board.tasks, personName]);

  const toggleStatusCard = (next: string) => {
    setStatus((prev) => (prev === next ? "" : next));
  };

  return (
    <>
      <div className="heading">
        <div>
          <h1>Tổng quan công việc</h1>
          <p>Quản lý tiến độ, duyệt việc và hiệu suất toàn hệ thống</p>
        </div>
        <div className="heading-actions">
          <button
            type="button"
            className="secondary"
            disabled={!filtered.length}
            onClick={() =>
              exportTasksCsv(
                filtered,
                board,
                peopleNames,
                overdue,
                [month || "all", team || ""].filter(Boolean).join("-"),
              )
            }
          >
            <Download className="h-4 w-4" aria-hidden />
            Xuất CSV
          </button>
          {canCreateProject ? (
            <button type="button" className="secondary" onClick={onNewProject}>
              ＋ Dự án
            </button>
          ) : null}
          {canCreateTask ? (
            <button type="button" className="primary" onClick={onNewTask}>
              ＋ Giao công việc
            </button>
          ) : null}
        </div>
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
          <option value="">Tất cả phòng ban</option>
          {departmentOptions.map((dept) => (
            <option key={dept} value={dept}>
              {dept}
            </option>
          ))}
        </select>
        <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">Tất cả nhân sự</option>
          {assigneeOptions.map((person) => (
            <option key={person.email} value={person.email}>
              {person.name}
            </option>
          ))}
        </select>
        <select value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">Mọi ưu tiên</option>
          {(Object.keys(PRIORITIES) as Priority[]).map((p) => (
            <option key={p} value={p}>
              {PRIORITIES[p]}
            </option>
          ))}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Tất cả trạng thái</option>
          <option value="open">Chưa hoàn thành</option>
          {(["todo", "doing", "blocked"] as Status[]).map((s) => (
            <option key={s} value={s}>
              {STATUSES[s]}
            </option>
          ))}
          <option value="review">Chờ duyệt</option>
          <option value="done">Hoàn thành</option>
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
        <button
          type="button"
          className={`metric metric-btn tone-purple${status === "open" ? " active" : ""}`}
          onClick={() => toggleStatusCard("open")}
        >
          <span>Chưa hoàn thành</span>
          <b>{openAll}</b>
          <small>{status === "open" ? "Đang lọc · Bấm để bỏ" : "Công việc đang mở"}</small>
        </button>
        <button
          type="button"
          className={`metric metric-btn tone-green${status === "done" ? " active" : ""}`}
          onClick={() => toggleStatusCard("done")}
        >
          <span>Đã hoàn thành</span>
          <b>{done}</b>
          <small>{pct(done, assigneeScoped.length)}% tổng công việc</small>
        </button>
        <button
          type="button"
          className={`metric metric-btn tone-orange${status === "review" ? " active" : ""}`}
          onClick={() => toggleStatusCard("review")}
        >
          <span>Chờ duyệt</span>
          <b>{waiting}</b>
          <small>{status === "review" ? "Đang lọc · Bấm để bỏ" : "Cần admin xác nhận"}</small>
        </button>
        <button
          type="button"
          className={`metric metric-btn risk${status === "late" ? " active" : ""}`}
          onClick={() => toggleStatusCard("late")}
        >
          <span>Quá hạn</span>
          <b>{late}</b>
          <small>{status === "late" ? "Đang lọc · Bấm để bỏ" : "Cần xử lý ngay"}</small>
        </button>
      </div>

      <div className="overview-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Tiến độ dự án</h2>
            {canViewProjects && (
              <button type="button" className="text-button" onClick={() => onGo("projects")}>
                Xem dự án →
              </button>
            )}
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
            <h2>Hiệu suất theo phòng ban</h2>
            {canViewTeams ? (
              <button type="button" className="text-button" onClick={() => onGo("teams")}>
                Xem team →
              </button>
            ) : null}
          </div>
          {teamPerf.length ? (
            <div className="progress-list">
              {teamPerf.slice(0, 8).map((row) => (
                <div key={row.id} className="progress-row">
                  <div className="title">
                    <span>{row.name}</span>
                    <span>
                      {row.total ? `${row.completed}/${row.total} · ` : ""}
                      {row.percent}%
                    </span>
                  </div>
                  <div className="bar">
                    <i style={{ width: `${row.percent}%` }} />
                  </div>
                  <small>
                    {row.completed}/{row.total} công việc hoàn thành
                    {row.late ? ` · ${row.late} quá hạn` : ""}
                  </small>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty">Chưa có dữ liệu.</div>
          )}
        </section>
      </div>

      <TeamPerformancePanel
        assigned={assigned}
        completed={completedAll}
        onTimeRate={onTimeRate}
        late={filteredLate}
        cycleText={cycleText}
        teams={teamPerf}
        max={perfMax}
      />

      <StaffPerformancePanel
        rows={staffPerf}
        selectedEmail={assignee}
        onSelect={(email) => setAssignee((prev) => (prev === email ? "" : email))}
      />

      <section className="panel" style={{ marginTop: 17 }}>
        <div className="panel-head">
          <div>
            <h2>Kanban công việc</h2>
            <p className="panel-sub">
              Kéo-thả giữa các cột để cập nhật nhanh · Bấm vào tên việc để xem chi tiết
            </p>
          </div>
          {canViewAllTasks ? (
            <button type="button" className="text-button" onClick={() => onGo("tasks")}>
              Mở trang Công việc →
            </button>
          ) : null}
        </div>
        <KanbanBoard
          tasks={filtered}
          allTasks={board.tasks}
          board={board}
          canUpdateTasks={Boolean(canUpdateTasks)}
          personName={personName}
          overdue={overdue}
          onOpen={onOpenTask}
          onTaskAction={onTaskAction}
          onOpenAction={onOpenAction}
        />
      </section>

      <aside className="schedule" style={{ marginTop: 17 }}>
        ◷ Báo cáo email hằng tuần: Thứ Hai · khoảng <strong>{board.schedule}</strong> giờ
        Việt Nam · endpoint <code>/api/cron/workspace-weekly-report</code>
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
  cycleText,
  teams,
  max,
}: {
  assigned: number;
  completed: number;
  onTimeRate: number;
  late: number;
  cycleText: string;
  teams: Array<{
    id: string;
    name: string;
    total: number;
    completed: number;
    open: number;
    late: number;
    onTimeRate: number;
  }>;
  max: number;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Team Performance</h2>
          <p className="panel-sub">
            Theo từng phòng ban trong bộ lọc hiện tại · Việc chọn nhiều phòng ban được tính riêng cho từng phòng ban
          </p>
        </div>
      </div>
      <div className="perf-metrics" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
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
        <div>
          <span>Thời gian xử lý TB</span>
          <b className="tone-blue-text" style={{ fontSize: 22 }}>{cycleText}</b>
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
                  title={`Đang mở: ${team.open}`}
                />
                <div
                  className="perf-bar late"
                  style={{ height: `${Math.round((team.late / max) * 120)}px` }}
                  title={`Quá hạn: ${team.late}`}
                />
              </div>
              <strong>{team.name}</strong>
              <small>
                {team.completed}/{team.total} xong
              </small>
              <span className={`perf-meta${team.late > 0 ? " warn" : ""}`}>
                {team.completed ? `Đúng hạn ${team.onTimeRate}%` : "Chưa xong"}
                {team.late > 0 ? ` · ${team.late} trễ` : ""}
              </span>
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
          <i className="open" /> Đang mở
        </span>
        <span>
          <i className="late" /> Quá hạn
        </span>
      </div>
    </section>
  );
}

function StaffPerformancePanel({
  rows,
  selectedEmail,
  onSelect,
}: {
  rows: Array<{
    email: string;
    name: string;
    hrTeams: string[];
    open: number;
    blocked: number;
    review: number;
    done: number;
    onTime: number;
    late: number;
  }>;
  selectedEmail: string;
  onSelect: (email: string) => void;
}) {
  return (
    <section className="panel" style={{ marginTop: 17 }}>
      <div className="panel-head">
        <div>
          <h2>Tải công việc & Hiệu suất nhân sự</h2>
          <p className="panel-sub">
            Bấm vào một dòng để lọc toàn bộ báo cáo và Kanban theo nhân sự đó
          </p>
        </div>
        {selectedEmail ? (
          <button type="button" className="text-button" onClick={() => onSelect(selectedEmail)}>
            Bỏ lọc nhân sự
          </button>
        ) : null}
      </div>
      {rows.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Nhân sự</th>
                <th>Phòng ban</th>
                <th>Đang mở</th>
                <th>Đang vướng</th>
                <th>Chờ duyệt</th>
                <th>Hoàn thành</th>
                <th>Đúng hạn</th>
                <th>Quá hạn</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const rate = pct(row.onTime, row.done);
                const active = selectedEmail === row.email;
                return (
                  <tr
                    key={row.email}
                    className={`staff-perf-row${active ? " active" : ""}`}
                    onClick={() => onSelect(row.email)}
                  >
                    <td>
                      <div className="staff-cell">
                        <span className="avatar-sm">{initials(row.name)}</span>
                        <div>
                          <strong>{row.name}</strong>
                          <small style={{ marginTop: 0 }}>{row.email}</small>
                        </div>
                      </div>
                    </td>
                    <td>{formatHrTeams(row.hrTeams)}</td>
                    <td><strong>{row.open}</strong></td>
                    <td>{row.blocked || "—"}</td>
                    <td>
                      {row.review ? (
                        <span className="pill review" style={{ marginLeft: 0 }}>
                          {row.review}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{row.done}</td>
                    <td>
                      {row.done ? (
                        <div>
                          <div className="bar compact">
                            <i style={{ width: `${rate}%` }} />
                          </div>
                          <small style={{ marginTop: 0 }}>{rate}% ({row.onTime}/{row.done})</small>
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {row.late ? (
                        <span className="pill risk" style={{ marginLeft: 0 }}>
                          {row.late} quá hạn
                        </span>
                      ) : (
                        <span style={{ color: "#166534", fontSize: 12, fontWeight: 600 }}>Ổn</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty">Chưa có dữ liệu nhân sự trong bộ lọc.</div>
      )}
    </section>
  );
}

function TaskCompletionAction({
  task,
  board,
  onOpenAction,
}: {
  task: Task;
  board: Board;
  onOpenAction?: (state: TaskActionState) => void;
}) {
  if (task.status === "done") return null;
  if (task.submittedAt) {
    if (!board.user.admin) {
      return <small className="pill review" style={{ marginLeft: 0 }}>Chờ admin xác nhận</small>;
    }
    return (
      <>
        <button
          type="button"
          className="primary"
          disabled={!onOpenAction}
          onClick={() => onOpenAction?.({ mode: "approve", task })}
        >
          Duyệt xong
        </button>
        <button
          type="button"
          className="danger-btn secondary"
          disabled={!onOpenAction}
          onClick={() => onOpenAction?.({ mode: "return", task, returnStatus: "doing" })}
        >
          Trả lại
        </button>
      </>
    );
  }
  if (!task.assignees.includes(board.user.email)) return null;
  return (
    <button
      type="button"
      className="secondary"
      disabled={!onOpenAction}
      onClick={() => onOpenAction?.({ mode: "submit", task })}
    >
      Báo hoàn thành
    </button>
  );
}

function KanbanBoard({
  tasks,
  allTasks,
  board,
  canUpdateTasks,
  personName,
  overdue,
  onOpen,
  onTaskAction,
  onOpenAction,
}: {
  tasks: Task[];
  allTasks: Task[];
  board: Board;
  canUpdateTasks?: boolean;
  personName: (email: string) => string;
  overdue: (t: Task) => boolean;
  onOpen?: (task: Task) => void;
  onTaskAction?: TaskActionFn;
  onOpenAction?: (state: TaskActionState) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [hoverCol, setHoverCol] = useState<WorkspaceKanbanColumnKey | null>(null);

  const columns: Array<{ id: WorkspaceKanbanColumnKey; label: string; tone: string }> = [
    { id: "todo", label: WORKSPACE_KANBAN_COLUMNS.todo, tone: "kanban-todo" },
    { id: "doing", label: WORKSPACE_KANBAN_COLUMNS.doing, tone: "kanban-doing" },
    { id: "blocked", label: WORKSPACE_KANBAN_COLUMNS.blocked, tone: "kanban-blocked" },
    { id: "review", label: WORKSPACE_KANBAN_COLUMNS.review, tone: "kanban-review" },
    { id: "done", label: WORKSPACE_KANBAN_COLUMNS.done, tone: "kanban-done" },
  ];

  const canChangeOperational = (task: Task) => {
    if (!onTaskAction || !canUpdateTasks || !task.canEdit) return false;
    if (task.status === "done") return board.user.admin;
    if (task.submittedAt) return board.user.admin;
    return true;
  };

  const canDrag = (task: Task) =>
    canChangeOperational(task) ||
    (!task.submittedAt && task.status !== "done" && task.assignees.includes(board.user.email));

  const childrenMap = useMemo(() => {
    const map = new Map<string, { total: number; done: number }>();
    for (const t of allTasks) {
      if (!t.parentId) continue;
      const cur = map.get(t.parentId) || { total: 0, done: 0 };
      cur.total += 1;
      if (t.status === "done") cur.done += 1;
      map.set(t.parentId, cur);
    }
    return map;
  }, [allTasks]);

  const handleDrop = (target: WorkspaceKanbanColumnKey) => {
    setHoverCol(null);
    if (!dragId) return;
    const task = tasks.find((t) => t.id === dragId);
    setDragId(null);
    if (!task) return;
    const current = taskKanbanColumn(task);
    if (current === target) return;

    const isAssignee = task.assignees.includes(board.user.email);

    if (target === "review") {
      if (!task.submittedAt && task.status !== "done" && isAssignee && onOpenAction) {
        onOpenAction({ mode: "submit", task });
      }
      return;
    }
    if (target === "done") {
      if (task.submittedAt && task.status !== "done" && board.user.admin && onOpenAction) {
        onOpenAction({ mode: "approve", task });
      } else if (!task.submittedAt && task.status !== "done" && isAssignee && onOpenAction) {
        onOpenAction({ mode: "submit", task });
      }
      return;
    }
    if (current === "review" || current === "done") {
      if (board.user.admin && onOpenAction) {
        onOpenAction({ mode: "return", task, returnStatus: target });
      }
      return;
    }
    if (canChangeOperational(task) && onTaskAction) {
      void onTaskAction(task, "set_status", target).catch(() => undefined);
    }
  };

  return (
    <div className="kanban-wrap">
      <div className="kanban">
        {columns.map((col) => {
          const list = tasks.filter((t) => taskKanbanColumn(t) === col.id);
          return (
            <section
              key={col.id}
              className={`kanban-col ${col.tone}${hoverCol === col.id ? " drop-active" : ""}`}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                if (hoverCol !== col.id) setHoverCol(col.id);
              }}
              onDragLeave={() => {
                if (hoverCol === col.id) setHoverCol(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                handleDrop(col.id);
              }}
            >
              <header>
                <h3>{col.label}</h3>
                <span>{list.length}</span>
              </header>
              <div className="kanban-list">
                {list.length ? (
                  list.map((task) => {
                    const isLate = overdue(task);
                    const isToday = isTaskDueToday(task, board.today);
                    const isReview = task.status !== "done" && Boolean(task.submittedAt);
                    const isReturned = !isReview && task.status !== "done" && Boolean(task.reviewNote);
                    const projectLabel = byId(board.projects, task.projectId)?.name;
                    const teamLabel = formatTaskDepartments(task, board.teams);
                    const sub = childrenMap.get(task.id);
                    const draggable = canDrag(task);
                    const showStatusSelect = !isReview && task.status !== "done" && canChangeOperational(task);

                    return (
                      <article
                        key={task.id}
                        draggable={draggable}
                        onDragStart={(e) => {
                          setDragId(task.id);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", task.id);
                        }}
                        onDragEnd={() => {
                          setDragId(null);
                          setHoverCol(null);
                        }}
                        className={`kanban-card${dragId === task.id ? " dragging" : ""}${isLate ? " is-overdue" : ""
                          }${task.priority === "urgent" ? " is-urgent" : ""}${isReview ? " is-review" : ""
                          }`}
                      >
                        <div className="kanban-meta-top">
                          {task.priority !== "normal" ? (
                            <span className={`pill priority-${task.priority}`}>
                              {PRIORITIES[task.priority]}
                            </span>
                          ) : null}
                          <span className="kanban-scope" title={`${projectLabel || "Độc lập"} · ${teamLabel || ""}`}>
                            {projectLabel || teamLabel || "Độc lập"}
                          </span>
                        </div>

                        <button
                          type="button"
                          className="kanban-title"
                          onClick={() => onOpen?.(task)}
                        >
                          {task.parentId ? "↳ " : ""}
                          {task.name}
                        </button>

                        {task.parentName ? (
                          <small>Thuộc: {task.parentName}</small>
                        ) : null}

                        {isLate || isToday || isReview || isReturned ? (
                          <div className="kanban-badges">
                            {isLate ? <span className="pill risk">Quá hạn</span> : null}
                            {!isLate && isToday ? (
                              <span className="pill due-today">Hạn hôm nay</span>
                            ) : null}
                            {isReview ? <span className="pill review">Chờ duyệt</span> : null}
                            {isReturned ? <span className="pill returned">Cần sửa lại</span> : null}
                          </div>
                        ) : null}

                        {sub ? (
                          <div className="kanban-subtask">
                            <span>
                              Việc con: {sub.done}/{sub.total}
                            </span>
                            <div className="bar">
                              <i style={{ width: `${pct(sub.done, sub.total)}%` }} />
                            </div>
                          </div>
                        ) : null}

                        <div className="kanban-foot">
                          <div
                            className="avatar-stack"
                            title={task.assignees.map(personName).join(", ") || "Chưa gán cá nhân"}
                          >
                            {task.assignees.slice(0, 2).map((email) => (
                              <span key={email} className="avatar-sm">
                                {initials(personName(email))}
                              </span>
                            ))}
                            {task.assignees.length > 2 ? (
                              <span className="avatar-sm avatar-more">
                                +{task.assignees.length - 2}
                              </span>
                            ) : null}
                            {task.assignees.length === 1 ? (
                              <span className="avatar-label">
                                {shortName(personName(task.assignees[0]))}
                              </span>
                            ) : null}
                            {!task.assignees.length ? (
                              <span className="avatar-label">
                                {task.notificationTeams.join(", ") || "Chưa gán"}
                              </span>
                            ) : null}
                          </div>
                          <span className={`kanban-due${isLate ? " late" : ""}`}>
                            {dateText(task.due)}
                            {task.dueTime ? ` ${task.dueTime}` : ""}
                          </span>
                        </div>

                        {showStatusSelect || onOpenAction ? (
                          <div className="kanban-actions">
                            {showStatusSelect ? (
                              <select
                                aria-label={`Đổi trạng thái ${task.name}`}
                                value={task.status}
                                onChange={(e) => {
                                  const next = e.target.value as Status;
                                  if (next !== task.status && onTaskAction) {
                                    void onTaskAction(task, "set_status", next).catch(() => undefined);
                                  }
                                }}
                              >
                                {OPEN_STATUSES.map((s) => (
                                  <option key={s} value={s}>
                                    {STATUSES[s]}
                                  </option>
                                ))}
                              </select>
                            ) : null}
                            {onOpenAction ? (
                              <TaskCompletionAction
                                task={task}
                                board={board}
                                onOpenAction={onOpenAction}
                              />
                            ) : null}
                          </div>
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
            <th>Phòng ban</th>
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
                <td>{formatTaskDepartments(task, board.teams)}</td>
                <td>{peopleNames(task.assignees)}</td>
                <td className={overdue(task) ? "late" : undefined}>
                  {dateText(task.due)}
                  {task.dueTime ? <small>{task.dueTime}</small> : null}
                  {overdue(task) ? <span className="pill risk">Quá hạn</span> : null}
                </td>
                <td>
                  <span className={`pill priority-${task.priority}`}>
                    {PRIORITIES[task.priority]}
                  </span>
                </td>
                <td>
                  {(() => {
                    const col = taskKanbanColumn(task);
                    return (
                      <span className={`status ${col}`}>
                        {WORKSPACE_KANBAN_COLUMNS[col]}
                      </span>
                    );
                  })()}
                  {!task.submittedAt && task.status !== "done" && task.reviewNote ? (
                    <small style={{ color: "#86198f" }}>Cần sửa lại</small>
                  ) : null}
                </td>
                <td>
                  {onOpen ? (
                    <button type="button" className="secondary" onClick={() => onOpen(task)}>
                      Chi tiết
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
  personName,
  overdue,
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
  personName: (email: string) => string;
  overdue: (t: Task) => boolean;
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
          <p>Theo dõi tiến độ, sức khỏe công việc và nhân sự trong từng dự án.</p>
        </div>
        {canCreate ? (
          <button type="button" className="primary" onClick={onNew}>
            ＋ Tạo dự án
          </button>
        ) : null}
      </div>
      {board.projects.length ? (
        <div className="cards">
          {board.projects.map((project) => {
            const tasks = board.tasks.filter((t) => t.projectId === project.id);
            const done = tasks.filter((t) => t.status === "done").length;
            const lateCount = tasks.filter(overdue).length;
            const reviewCount = tasks.filter((t) => t.status !== "done" && Boolean(t.submittedAt)).length;
            const blockedCount = tasks.filter((t) => t.status === "blocked" && !t.submittedAt).length;
            const percent = pct(done, tasks.length);
            const isProjectDone = tasks.length > 0 && done === tasks.length;
            const isProjectLate = !isProjectDone && Boolean(project.due) && project.due < board.today;
            const visibleMembers = project.people.slice(0, 3);
            const extraMembers = project.people.length - visibleMembers.length;
            const memberTooltip = peopleNames(project.people) || "Chưa phân bổ nhân sự";
            const cardBg = normalizeHexColor(project.bgColor);
            const hasCustomBg = Boolean(cardBg && cardBg !== "#FFFFFF");
            const isDarkBg = Boolean(cardBg && isDarkHexColor(cardBg));

            return (
              <article
                key={project.id}
                className={`panel project-card pj-card${hasCustomBg ? " has-custom-bg" : ""}${isDarkBg ? " is-dark-bg" : ""}${lateCount > 0 || isProjectLate ? " has-risk" : isProjectDone ? " is-done" : ""}`}
                style={cardBg ? { backgroundColor: cardBg } : undefined}
              >
                <div className="pj-top">
                  <span className="pj-team-pill">
                    {project.notificationTeams.length
                      ? project.notificationTeams.join(", ")
                      : teamName(project.teamId)}
                  </span>
                  {canEdit && project.canEdit ? (
                    <button
                      type="button"
                      className="pj-edit-btn"
                      onClick={() => onEdit(project)}
                      aria-label={`Sửa dự án ${project.name}`}
                      title="Chỉnh sửa dự án"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      <span>Sửa</span>
                    </button>
                  ) : null}
                </div>

                <div className="pj-header">
                  <h2>{project.name}</h2>
                  <div className={`pj-dates${isProjectLate ? " late" : ""}`}>
                    <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>
                      {dateText(project.start).slice(0, 5)} – {dateText(project.due)}
                    </span>
                    {isProjectLate ? <span className="pj-tiny-late">Quá hạn</span> : null}
                  </div>
                  {project.description ? (
                    <p className="pj-desc">{project.description}</p>
                  ) : null}
                </div>

                <div className="pj-progress">
                  <div className="pj-progress-head">
                    <strong>{percent}%</strong>
                    <span>
                      {done}/{tasks.length} việc xong
                    </span>
                  </div>
                  <div className={`bar pj-bar${isProjectDone ? " is-done" : ""}`}>
                    <i style={{ width: `${percent}%` }} />
                  </div>
                  {lateCount > 0 || reviewCount > 0 || blockedCount > 0 || isProjectDone ? (
                    <div className="pj-health">
                      {isProjectDone ? (
                        <span className="pill" style={{ background: "#dcfce7", color: "#166534", marginLeft: 0 }}>
                          Hoàn thành
                        </span>
                      ) : null}
                      {lateCount > 0 ? (
                        <span className="pill risk" style={{ marginLeft: 0 }}>
                          {lateCount} quá hạn
                        </span>
                      ) : null}
                      {reviewCount > 0 ? (
                        <span className="pill review" style={{ marginLeft: 0 }}>
                          {reviewCount} chờ duyệt
                        </span>
                      ) : null}
                      {blockedCount > 0 ? (
                        <span className="pill due-today" style={{ marginLeft: 0 }}>
                          {blockedCount} đang vướng
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="pj-footer">
                  <div className="pj-members" title={memberTooltip}>
                    {visibleMembers.length ? (
                      <>
                        <div className="avatar-stack">
                          {visibleMembers.map((email) => (
                            <span key={email} className="avatar-sm pj-avatar">
                              {initials(personName(email))}
                            </span>
                          ))}
                          {extraMembers > 0 ? (
                            <span className="avatar-sm avatar-more pj-avatar">
                              +{extraMembers}
                            </span>
                          ) : null}
                        </div>
                        <span className="pj-member-count">{project.people.length} người</span>
                      </>
                    ) : (
                      <span className="pj-member-count">Chưa phân bổ</span>
                    )}
                  </div>

                  <div className="pj-actions">
                    {canViewAllTasks ? (
                      <button
                        type="button"
                        className="text-button pj-link-btn"
                        onClick={() => onViewTasks(project.id)}
                      >
                        Xem việc
                      </button>
                    ) : null}
                    {canAssign ? (
                      <button
                        type="button"
                        className="primary pj-assign-btn"
                        onClick={() => onAssign(project)}
                      >
                        ＋ Giao việc
                      </button>
                    ) : null}
                  </div>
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
  canEditTasks,
  filters,
  setFilters,
  tasks,
  teamName,
  projectName,
  peopleNames,
  personName,
  overdue,
  busy,
  onNew,
  onEdit,
  onDetail,
  onTaskAction,
  onOpenAction,
}: {
  board: Board;
  canCreate: boolean;
  canEditTasks?: boolean;
  filters: { query: string; team: string; project: string; status: string };
  setFilters: React.Dispatch<
    React.SetStateAction<{ query: string; team: string; project: string; status: string }>
  >;
  tasks: Task[];
  teamName: (id: string) => string;
  projectName: (id: string) => string;
  peopleNames: (e: string[]) => string;
  personName: (email: string) => string;
  overdue: (t: Task) => boolean;
  busy: boolean;
  onNew: () => void;
  onEdit: (t: Task) => void;
  onDetail: (t: Task) => void;
  onTaskAction?: TaskActionFn;
  onOpenAction?: (state: TaskActionState) => void;
}) {
  const [view, setView] = useState<"list" | "kanban">("kanban");
  return (
    <>
      <div className="heading">
        <div>
          <h1>Công việc</h1>
          <p>Giao việc, kéo-thả trạng thái, duyệt hoàn thành và theo dõi việc con.</p>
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
          <option value="">Tất cả phòng ban</option>
          {collectDepartmentNames(board.tasks, board.teams).map((dept) => (
            <option key={dept} value={dept}>
              {dept}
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
          {OPEN_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUSES[s]}
            </option>
          ))}
          <option value="review">Chờ duyệt</option>
          <option value="done">Hoàn thành</option>
          <option value="late">Quá hạn</option>
        </select>
      </div>
      {view === "kanban" ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Bảng Kanban</h2>
              <p className="panel-sub">
                Bấm tên việc để xem chi tiết & thao tác · Kéo-thả để đổi cột
              </p>
            </div>
          </div>
          <KanbanBoard
            tasks={tasks}
            allTasks={board.tasks}
            board={board}
            canUpdateTasks={Boolean(canEditTasks)}
            personName={personName}
            overdue={overdue}
            onOpen={onDetail}
            onTaskAction={onTaskAction}
            onOpenAction={onOpenAction}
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
                    <th>Phòng ban</th>
                    <th>Người thực hiện</th>
                    <th>Hạn</th>
                    <th>Trạng thái</th>
                    <th>Cập nhật</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((task) => {
                    const col = taskKanbanColumn(task);
                    const isReview = col === "review";
                    const canSwitchStatus =
                      Boolean(onTaskAction) &&
                      !isReview &&
                      task.status !== "done" &&
                      Boolean(canEditTasks) &&
                      task.canEdit;
                    return (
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
                              {!isReview && task.status !== "done" && task.reviewNote
                                ? " · Cần sửa lại"
                                : ""}
                            </small>
                          </div>
                        </td>
                        <td>{formatTaskDepartments(task, board.teams)}</td>
                        <td>{peopleNames(task.assignees) || task.notificationTeams.join(", ") || "—"}</td>
                        <td className={overdue(task) ? "late" : undefined}>
                          {dateText(task.due)}
                          {task.dueTime ? <small>{task.dueTime}</small> : null}
                          {overdue(task) ? <small>Quá hạn</small> : null}
                        </td>
                        <td>
                          <span className={`status ${col}`}>
                            {WORKSPACE_KANBAN_COLUMNS[col]}
                          </span>
                        </td>
                        <td>
                          <div className="row-actions">
                            {canSwitchStatus ? (
                              <select
                                aria-label={`Trạng thái ${task.name}`}
                                disabled={busy}
                                value={task.status}
                                onChange={(e) => {
                                  const next = e.target.value as Status;
                                  if (next !== task.status) {
                                    void onTaskAction?.(task, "set_status", next).catch(() => undefined);
                                  }
                                }}
                              >
                                {OPEN_STATUSES.map((s) => (
                                  <option key={s} value={s}>
                                    {STATUSES[s]}
                                  </option>
                                ))}
                              </select>
                            ) : null}
                            <TaskCompletionAction
                              task={task}
                              board={board}
                              onOpenAction={onOpenAction}
                            />
                            {canEditTasks && task.canEdit ? (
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
                    );
                  })}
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
  canEditTasks,
  teamName,
  projectName,
  overdue,
  busy,
  onDetail,
  onTaskAction,
  onOpenAction,
  onGoAll,
}: {
  board: Board;
  tasks: Task[];
  canViewAllTasks?: boolean;
  canEditTasks?: boolean;
  teamName: (id: string) => string;
  projectName: (id: string) => string;
  overdue: (t: Task) => boolean;
  busy: boolean;
  onDetail: (t: Task) => void;
  onTaskAction?: TaskActionFn;
  onOpenAction?: (state: TaskActionState) => void;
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
            Cập nhật trạng thái thực tế và nhấn <strong>Báo hoàn thành</strong> kèm ghi chú/link bàn giao khi xong việc.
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
                  <th>Phòng ban</th>
                  <th>Hạn</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {openTasks.map((task) => {
                  const col = taskKanbanColumn(task);
                  const canSwitch =
                    Boolean(onTaskAction) &&
                    Boolean(canEditTasks) &&
                    task.canEdit &&
                    col !== "review";
                  return (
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
                          {!task.submittedAt && task.reviewNote ? (
                            <small style={{ color: "#92400e", fontWeight: 600 }}>
                              Yêu cầu sửa: {task.reviewNote}
                            </small>
                          ) : null}
                        </div>
                      </td>
                      <td>{formatTaskDepartments(task, board.teams)}</td>
                      <td className={overdue(task) ? "late" : undefined}>
                        {dateText(task.due)}
                        {task.dueTime ? <small>{task.dueTime}</small> : null}
                        {overdue(task) ? <small>Quá hạn</small> : null}
                      </td>
                      <td>
                        <span className={`status ${col}`}>
                          {WORKSPACE_KANBAN_COLUMNS[col]}
                        </span>
                      </td>
                      <td>
                        <div className="row-actions">
                          {canSwitch ? (
                            <select
                              aria-label={`Trạng thái ${task.name}`}
                              disabled={busy}
                              value={task.status}
                              onChange={(e) => {
                                const next = e.target.value as Status;
                                if (next !== task.status) {
                                  void onTaskAction?.(task, "set_status", next).catch(() => undefined);
                                }
                              }}
                            >
                              {OPEN_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {STATUSES[s]}
                                </option>
                              ))}
                            </select>
                          ) : null}
                          <TaskCompletionAction
                            task={task}
                            board={board}
                            onOpenAction={onOpenAction}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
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
                  <th>Phòng ban</th>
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
                    <td>{formatTaskDepartments(task, board.teams)}</td>
                    <td>{dateText(task.due)}</td>
                    <td>
                      <span className="status done">{STATUSES.done}</span>
                      {onTimeDone(task) ? (
                        <small style={{ color: "#166534" }}>Đúng hạn</small>
                      ) : (
                        <small style={{ color: "#be123c" }}>Trễ hạn</small>
                      )}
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
  onEditStaff,
  onDeleteStaff,
  onDeleteTeam,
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
  onEditStaff: (person: Person) => void;
  onDeleteStaff: (person: Person) => void;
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
  const [staffQuery, setStaffQuery] = useState("");
  const [staffPosition, setStaffPosition] = useState("");
  const [staffHrTeam, setStaffHrTeam] = useState("");
  const [staffStatus, setStaffStatus] = useState<"" | "active" | "inactive">(
    "",
  );
  const [selectedTeamId, setSelectedTeamId] = useState("");

  const activeTeamId = board.teams.some((t) => t.id === selectedTeamId)
    ? selectedTeamId
    : "";

  const filteredTeams = useMemo(
    () =>
      activeTeamId
        ? board.teams.filter((t) => t.id === activeTeamId)
        : board.teams,
    [board.teams, activeTeamId],
  );

  const positionOptions = useMemo(() => {
    const unique = new Set<string>();
    for (const person of board.people) {
      const pos = (person.position || "").trim();
      if (pos) unique.add(pos);
    }
    return [...unique].sort((a, b) => a.localeCompare(b, "vi"));
  }, [board.people]);

  const hasStaffFilter = Boolean(
    staffQuery.trim() || staffPosition || staffHrTeam || staffStatus,
  );

  const filteredPeople = useMemo(() => {
    const q = normalizeVi(staffQuery);
    return board.people.filter((person) => {
      const pos = (person.position || "").trim();
      if (staffPosition === "__none__") {
        if (pos) return false;
      } else if (staffPosition && pos !== staffPosition) {
        return false;
      }

      const normalizedTeams = normalizeHrTeams(person.hrTeams || []);
      if (staffHrTeam === "__none__") {
        if (normalizedTeams.length > 0) return false;
      } else if (
        staffHrTeam &&
        !normalizedTeams.includes(staffHrTeam as HrTeamOption)
      ) {
        return false;
      }

      if (staffStatus === "active" && !person.active) return false;
      if (staffStatus === "inactive" && person.active) return false;

      if (q) {
        const haystack = normalizeVi(
          [
            person.name,
            person.email,
            pos,
            normalizedTeams.join(" "),
          ].join(" "),
        );
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [board.people, staffQuery, staffPosition, staffHrTeam, staffStatus]);

  const clearStaffFilters = () => {
    setStaffQuery("");
    setStaffPosition("");
    setStaffHrTeam("");
    setStaffStatus("");
  };

  return (
    <>
      <div className="heading">
        <div>
          <h1>Team & nhân sự</h1>
          <p>Danh sách nhân sự dùng chung với bảng tài khoản.</p>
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
          {board.people.length ? (
            <span className="hr-directory-count">
              {hasStaffFilter
                ? `${filteredPeople.length} / ${board.people.length} nhân sự`
                : `${board.people.length} nhân sự`}
            </span>
          ) : null}
        </div>
        {board.people.length ? (
          <>
            <div className="filters hr-directory-filters">
              <div className="hr-search-field">
                <Search className="hr-search-icon" aria-hidden />
                <input
                  type="search"
                  aria-label="Tìm kiếm nhân sự"
                  placeholder="Tìm theo tên, email, vị trí hoặc Team HR…"
                  value={staffQuery}
                  onChange={(e) => setStaffQuery(e.target.value)}
                />
              </div>
              <select
                aria-label="Lọc theo vị trí"
                value={staffPosition}
                onChange={(e) => setStaffPosition(e.target.value)}
              >
                <option value="">Tất cả vị trí</option>
                <option value="__none__">Chưa có vị trí</option>
                {positionOptions.map((pos) => (
                  <option key={pos} value={pos}>
                    {pos}
                  </option>
                ))}
                {staffPosition &&
                staffPosition !== "__none__" &&
                !positionOptions.includes(staffPosition) ? (
                  <option value={staffPosition}>{staffPosition}</option>
                ) : null}
              </select>
              <select
                aria-label="Lọc theo Team HR"
                value={staffHrTeam}
                onChange={(e) => setStaffHrTeam(e.target.value)}
              >
                <option value="">Tất cả Team HR</option>
                <option value="__none__">Chưa phân team</option>
                {HR_TEAM_OPTIONS.map((team) => (
                  <option key={team} value={team}>
                    {team}
                  </option>
                ))}
              </select>
              <select
                aria-label="Lọc theo trạng thái"
                value={staffStatus}
                onChange={(e) =>
                  setStaffStatus(e.target.value as "" | "active" | "inactive")
                }
              >
                <option value="">Tất cả trạng thái</option>
                <option value="active">Đang làm việc</option>
                <option value="inactive">Ngừng hoạt động</option>
              </select>
              {hasStaffFilter ? (
                <button
                  type="button"
                  className="secondary hr-clear-filter-btn"
                  onClick={clearStaffFilters}
                >
                  Xoá bộ lọc
                </button>
              ) : null}
            </div>
            {filteredPeople.length ? (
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
                    {filteredPeople.map((person) => (
                      <tr key={person.id || person.email}>
                        <td>
                          {person.name}
                          {person.email === board.user.email ? (
                            <small
                              style={{ display: "block", color: "var(--gold)" }}
                            >
                              Bạn
                            </small>
                          ) : null}
                        </td>
                        <td>{person.position || "—"}</td>
                        <td>{formatHrTeams(person.hrTeams)}</td>
                        <td>{person.email}</td>
                        <td>
                          {person.active ? "Đang làm việc" : "Ngừng hoạt động"}
                        </td>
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
                                  busy ||
                                  !canDelete ||
                                  !person.active ||
                                  person.email === board.user.email
                                }
                                onClick={() => onDeleteStaff(person)}
                              >
                                Ngừng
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
              <div className="empty hr-directory-empty">
                Không tìm thấy nhân sự phù hợp với bộ lọc.
              </div>
            )}
          </>
        ) : (
          <div className="empty">Chưa có nhân sự.</div>
        )}
      </section>

      <section className="panel" style={{ marginTop: 15 }}>
        <div className="panel-head">
          <h2>Danh sách team</h2>
          {board.teams.length ? (
            <span className="hr-directory-count">
              {activeTeamId
                ? `${filteredTeams.length} / ${board.teams.length} team`
                : `${board.teams.length} team`}
            </span>
          ) : null}
        </div>
        {board.teams.length ? (
          <>
            <div
              className="team-filter-tabs"
              role="tablist"
              aria-label="Lọc theo team"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!activeTeamId}
                className={`team-filter-tab${!activeTeamId ? " active" : ""}`}
                onClick={() => setSelectedTeamId("")}
              >
                Tất cả
                <span className="team-filter-tab-count">
                  {board.teams.length}
                </span>
              </button>
              {board.teams.map((team) => {
                const isActive = activeTeamId === team.id;
                return (
                  <button
                    key={team.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`team-filter-tab${isActive ? " active" : ""}`}
                    onClick={() => setSelectedTeamId(team.id)}
                  >
                    {team.name}
                  </button>
                );
              })}
            </div>
            <div className="scroll" role="tabpanel">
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
                  {filteredTeams.map((team) => {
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
          </>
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
  personName,
  board,
  busy,
  canEdit,
  onEdit,
  onOpenTask,
  onTaskAction,
  onOpenAction,
  onClose,
}: {
  task: Task;
  teamName: (id: string) => string;
  projectName: (id: string) => string;
  peopleNames: (e: string[]) => string;
  personName: (email: string) => string;
  board: Board;
  busy: boolean;
  canEdit: boolean;
  onEdit: () => void;
  onOpenTask: (task: Task) => void;
  onTaskAction?: TaskActionFn;
  onOpenAction?: (state: TaskActionState) => void;
  onClose: () => void;
}) {
  const leader = byId(board.teams, task.teamId)?.leader;
  const parentTask = task.parentId ? byId(board.tasks, task.parentId) : undefined;
  const col = taskKanbanColumn(task);
  const isLate = isTaskOverdue(task);
  const isToday = isTaskDueToday(task, board.today);
  const isReview = col === "review";
  const isReturned = !isReview && task.status !== "done" && Boolean(task.reviewNote);
  const children = board.tasks.filter((t) => t.parentId === task.id);
  const childDone = children.filter((t) => t.status === "done").length;
  const canSwitch =
    Boolean(onTaskAction) && !isReview && task.status !== "done" && canEdit;

  return (
    <>
      <div className="dialog-head td-head">
        <div className="td-head-main">
          {task.projectId || task.parentName ? (
            <div className="td-breadcrumb">
              {task.projectId ? <span>{projectName(task.projectId)}</span> : null}
              {task.projectId && task.parentName ? <span aria-hidden>/</span> : null}
              {task.parentName ? (
                parentTask ? (
                  <button
                    type="button"
                    className="td-crumb-btn"
                    onClick={() => onOpenTask(parentTask)}
                  >
                    <CornerDownRight className="h-3.5 w-3.5" aria-hidden />
                    {task.parentName}
                  </button>
                ) : (
                  <span className="td-crumb-static">
                    <CornerDownRight className="h-3.5 w-3.5" aria-hidden />
                    {task.parentName}
                  </span>
                )
              ) : null}
            </div>
          ) : null}
          <h2 className="td-title">{task.name}</h2>
          <div className="td-status-row">
            <span className={`status ${col}`}>{WORKSPACE_KANBAN_COLUMNS[col]}</span>
            {task.priority !== "normal" ? (
              <span className={`td-priority-badge priority-${task.priority}`}>
                <i aria-hidden />
                {PRIORITIES[task.priority]}
              </span>
            ) : null}
          </div>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Đóng">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="dialog-body td-body">
        {isReturned ? (
          <div className="td-callout returned" role="note">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
            <div>
              <div className="td-callout-head">
                <strong>Yêu cầu chỉnh sửa lại</strong>
                <span>
                  {[task.reviewedByEmail ? personName(task.reviewedByEmail) : "", task.reviewedAt ? dateTimeText(task.reviewedAt) : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <p>{task.reviewNote}</p>
            </div>
          </div>
        ) : null}

        {isReview ? (
          <div className="td-callout submission" role="note">
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
            <div>
              <div className="td-callout-head">
                <strong>Đang chờ admin duyệt hoàn thành</strong>
                <span>{dateTimeText(task.submittedAt)}</span>
              </div>
              <p>{task.completionNote || "Nhân sự đã báo hoàn thành (chưa kèm ghi chú)."}</p>
            </div>
          </div>
        ) : null}

        <div className="td-layout">
          <div className="td-main">
            <section className="td-section">
              <h3 className="td-label">Mô tả & kết quả cần bàn giao</h3>
              <div className="td-description">
                {task.description || (
                  <span className="td-muted">Chưa có mô tả chi tiết cho công việc này.</span>
                )}
              </div>
            </section>

            {!isReview && task.completionNote ? (
              <section className="td-section">
                <h3 className="td-label">Kết quả bàn giao</h3>
                <div className="detail-note-box submission">{task.completionNote}</div>
              </section>
            ) : null}

            {task.status === "done" && task.reviewNote ? (
              <section className="td-section">
                <h3 className="td-label">
                  Nhận xét duyệt
                  {task.reviewedByEmail ? ` · ${personName(task.reviewedByEmail)}` : ""}
                </h3>
                <div className="detail-note-box">{task.reviewNote}</div>
              </section>
            ) : null}

            {children.length ? (
              <section className="td-section">
                <div className="td-sub-head">
                  <h3 className="td-label" style={{ margin: 0 }}>
                    Công việc con
                  </h3>
                  <span className="td-sub-count">
                    {childDone}/{children.length} xong
                  </span>
                </div>
                <div className="bar" style={{ margin: "6px 0 8px" }}>
                  <i style={{ width: `${pct(childDone, children.length)}%` }} />
                </div>
                <div className="detail-subtasks">
                  {children.map((sub) => {
                    const subCol = taskKanbanColumn(sub);
                    return (
                      <div key={sub.id} className="detail-subtask-row">
                        <button type="button" className="text-button" onClick={() => onOpenTask(sub)}>
                          <CornerDownRight className="inline h-3.5 w-3.5 mr-1" aria-hidden />
                          {sub.name}
                        </button>
                        <span className={`status ${subCol}`}>{WORKSPACE_KANBAN_COLUMNS[subCol]}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>

          <aside className="td-aside">
            <div className={`td-key-block${isLate ? " is-late" : isToday ? " is-today" : ""}`}>
              <div className="td-key-title">
                <CalendarClock className="h-4 w-4" aria-hidden />
                <span>Deadline</span>
                {isLate ? <span className="td-inline-tag late">Quá hạn</span> : null}
                {!isLate && isToday ? <span className="td-inline-tag today">Hôm nay</span> : null}
              </div>
              <div className="td-key-value">
                {dateText(task.due)}
                <span className="td-time"> · {task.dueTime || "23:59"}</span>
              </div>
              <small className="td-key-sub">Bắt đầu: {dateText(task.start)}</small>
            </div>

            <div className="td-key-block">
              <div className="td-key-title">
                <Users className="h-4 w-4" aria-hidden />
                <span>Người thực hiện</span>
              </div>
              <div className="td-assignees">
                {task.assignees.length ? (
                  task.assignees.map((email) => (
                    <span key={email} className="td-person-chip">
                      <span className="avatar-sm td-avatar">{initials(personName(email))}</span>
                      <span>{personName(email)}</span>
                    </span>
                  ))
                ) : (
                  <span className="td-muted">
                    {task.notificationTeams.join(", ") || "Chưa gán cá nhân"}
                  </span>
                )}
              </div>
            </div>

            <div className="td-divider" />

            <dl className="td-meta-list">
              <div>
                <dt>Phòng ban</dt>
                <dd>{formatTaskDepartments(task, board.teams)}</dd>
              </div>
              <div>
                <dt>Trưởng nhóm</dt>
                <dd>{leader ? peopleNames([leader]) : "—"}</dd>
              </div>
              {task.createdAt ? (
                <div>
                  <dt>Ngày giao</dt>
                  <dd>{dateTimeText(task.createdAt)}</dd>
                </div>
              ) : null}
              {task.submittedAt ? (
                <div>
                  <dt>Báo xong</dt>
                  <dd>{dateTimeText(task.submittedAt)}</dd>
                </div>
              ) : null}
              {task.approvedAt ? (
                <div>
                  <dt>Đã duyệt</dt>
                  <dd>{dateTimeText(task.approvedAt)}</dd>
                </div>
              ) : null}
            </dl>
          </aside>
        </div>
      </div>

      <div className="dialog-actions td-actions">
        <div className="row-actions" style={{ flexWrap: "wrap" }}>
          {canSwitch ? (
            <label className="td-status-picker">
              <span>Trạng thái</span>
              <select
                aria-label="Chuyển trạng thái"
                disabled={busy}
                value={task.status}
                onChange={(e) => {
                  const next = e.target.value as Status;
                  if (next !== task.status) {
                    void onTaskAction?.(task, "set_status", next).catch(() => undefined);
                  }
                }}
              >
                {OPEN_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUSES[s]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <TaskCompletionAction task={task} board={board} onOpenAction={onOpenAction} />
          {task.status === "done" && board.user.admin && onOpenAction ? (
            <button
              type="button"
              className="secondary danger-btn"
              disabled={busy}
              onClick={() => onOpenAction({ mode: "return", task, returnStatus: "doing" })}
            >
              Mở lại việc
            </button>
          ) : null}
        </div>
        <div className="row-actions">
          {canEdit ? (
            <button type="button" className="secondary" disabled={busy} onClick={onEdit}>
              Chỉnh sửa
            </button>
          ) : null}
          <button type="button" className="primary" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </>
  );
}

function TaskActionDialog({
  state,
  board,
  personName,
  busy,
  onClose,
  onConfirm,
}: {
  state: TaskActionState;
  board: Board;
  personName: (email: string) => string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (status: Status, note: string) => Promise<void>;
}) {
  const { mode, task } = state;
  const [note, setNote] = useState("");
  const [targetStatus, setTargetStatus] = useState<Status>(
    state.returnStatus === "blocked" || state.returnStatus === "todo"
      ? state.returnStatus
      : "doing",
  );
  const [error, setError] = useState<string | null>(null);
  const submittedLate =
    Boolean(task.submittedAt) &&
    isTaskOverdue({ ...task, status: "doing" });

  const titles: Record<TaskActionMode, string> = {
    submit: "Báo hoàn thành công việc",
    approve: "Admin xác nhận hoàn thành",
    return: "Yêu cầu chỉnh sửa / Trả lại",
  };

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (mode === "return" && !note.trim()) {
      setError("Vui lòng nhập lý do yêu cầu chỉnh sửa.");
      return;
    }
    try {
      const nextStatus: Status = mode === "return" ? targetStatus : "done";
      await onConfirm(nextStatus, note.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Thao tác thất bại");
    }
  }

  return (
    <form className="workspace-editor" noValidate onSubmit={onSubmit}>
      <div className="dialog-head">
        <div>
          <h2>{titles[mode]}</h2>
          <p>{task.name}</p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Đóng">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="dialog-body" style={{ gridTemplateColumns: "1fr" }}>
        {mode === "submit" ? (
          <div className="info-banner">
            Chỉ cần <strong>một người</strong> báo hoàn thành là áp dụng cho toàn bộ người được giao (
            {task.assignees.map(personName).join(", ") || "—"}). Công việc sẽ chuyển sang cột{" "}
            <strong>Chờ duyệt</strong> để admin xác nhận.
          </div>
        ) : null}

        {mode === "approve" ? (
          <>
            <div className="info-banner">
              Xác nhận hoàn thành cho toàn bộ người được giao. Mốc tính đúng hạn được lấy theo thời
              điểm nhân sự báo xong ({dateTimeText(task.submittedAt)}){" "}
              {submittedLate ? (
                <span className="pill risk">Trễ hạn</span>
              ) : (
                <span className="pill" style={{ background: "#dcfce7", color: "#166534" }}>
                  Đúng hạn
                </span>
              )}
            </div>
            {task.completionNote ? (
              <div className="detail-item">
                <strong>Kết quả bàn giao từ nhân sự</strong>
                <div className="detail-note-box submission">{task.completionNote}</div>
              </div>
            ) : null}
          </>
        ) : null}

        {mode === "return" ? (
          <label className="field">
            Chuyển về cột trạng thái
            <select
              value={targetStatus}
              onChange={(e) => setTargetStatus(e.target.value as Status)}
            >
              <option value="doing">Đang thực hiện</option>
              <option value="blocked">Đang vướng</option>
              <option value="todo">Chưa bắt đầu</option>
            </select>
          </label>
        ) : null}

        <label className="field editor-description">
          {mode === "submit"
            ? "Ghi chú / Link kết quả bàn giao (khuyến khích)"
            : mode === "approve"
              ? "Nhận xét cho nhân sự (không bắt buộc)"
              : "Lý do yêu cầu chỉnh sửa *"}
          <textarea
            rows={4}
            maxLength={2000}
            required={mode === "return"}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              mode === "submit"
                ? "Ví dụ: Đã hoàn tất file báo cáo, link Google Drive..."
                : mode === "approve"
                  ? "Ví dụ: Đã kiểm tra, kết quả đạt yêu cầu."
                  : "Nêu rõ điểm cần bổ sung hoặc chỉnh sửa để nhân sự xử lý lại..."
            }
          />
        </label>
        {mode === "return" && !board.user.admin ? (
          <div className="alert">Chỉ quản trị viên mới có quyền trả lại công việc.</div>
        ) : null}
      </div>
      <div className="dialog-actions">
        {error ? (
          <div className="alert" role="alert">
            {error}
          </div>
        ) : null}
        <button type="button" className="secondary" onClick={onClose}>
          Hủy
        </button>
        <button
          type="submit"
          className={`primary${mode === "return" ? " danger-btn" : ""}`}
          disabled={busy}
        >
          {mode === "submit"
            ? "Gửi báo hoàn thành"
            : mode === "approve"
              ? "Xác nhận hoàn thành"
              : "Gửi yêu cầu làm lại"}
        </button>
      </div>
    </form>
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
  const [taskStatus, setTaskStatus] = useState<Status>(item.status || "todo");
  const [notificationTeams, setNotificationTeams] = useState<string[]>(item.notificationTeams || []);
  const [dueTime, setDueTime] = useState(item.dueTime || "");
  const [priority, setPriority] = useState<Priority>(item.priority || "normal");
  const [start, setStart] = useState(item.start || board.today);
  const [due, setDue] = useState(item.due || board.today);
  const [description, setDescription] = useState(item.description || "");
  const [bgColor, setBgColor] = useState(() => normalizeHexColor(item.bgColor) || "");
  const [bgColorDraft, setBgColorDraft] = useState(() => normalizeHexColor(item.bgColor) || "");
  const [people, setPeople] = useState<string[]>(item.people || item.assignees || []);
  const [personQuery, setPersonQuery] = useState("");
  const [personTeamFilter, setPersonTeamFilter] = useState("");
  const [error, setError] = useState<string | null>(null);

  const workloadByEmail = useMemo(() => {
    const map = new Map<string, { open: number; late: number }>();
    for (const t of board.tasks) {
      if (t.status === "done") continue;
      const late = isTaskOverdue(t);
      for (const email of t.assignees) {
        const cur = map.get(email) || { open: 0, late: 0 };
        cur.open += 1;
        if (late) cur.late += 1;
        map.set(email, cur);
      }
    }
    return map;
  }, [board.tasks]);

  const linkedTeamId =
    kind === "tasks"
      ? byId(board.projects, projectId)?.teamId || byId(board.tasks, parentId)?.teamId || ""
      : "";
  const linkedTeamName = linkedTeamId ? byId(board.teams, linkedTeamId)?.name || "" : "";

  const handleToggleDepartment = (team: HrTeamOption, checked: boolean) => {
    const nextDepts = checked
      ? [...new Set([...notificationTeams, team])]
      : notificationTeams.filter((t) => t !== team);
    setNotificationTeams(nextDepts);
    if (checked && !linkedTeamName) {
      const match = taskTeamOptions.find(
        (opt) => normalizeVi(opt) === normalizeVi(team),
      );
      if (match) setTeamName(match);
    }
    const teamKey = normalizeVi(team);
    const activeMembers = board.people.filter(
      (person) =>
        person.active &&
        person.hrTeams.some((ht) => normalizeVi(ht) === teamKey),
    );
    if (checked) {
      const toAdd = activeMembers.map((p) => p.email);
      if (toAdd.length) setPeople((prev) => [...new Set([...prev, ...toAdd])]);
      if (kind === "tasks") setPersonTeamFilter(team);
    } else {
      const nextKeys = new Set(nextDepts.map(normalizeVi));
      const toRemove = new Set(
        activeMembers
          .filter((p) => !p.hrTeams.some((ht) => nextKeys.has(normalizeVi(ht))))
          .map((p) => p.email),
      );
      if (toRemove.size) {
        setPeople((prev) => prev.filter((email) => !toRemove.has(email)));
      }
    }
  };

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

  const personTeamFilterOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const name of HR_TEAM_OPTIONS) names.set(normalizeVi(name), name);
    for (const person of board.people) {
      for (const team of person.hrTeams) {
        const key = normalizeVi(team);
        if (key && !names.has(key)) names.set(key, team);
      }
    }
    return [...names.values()];
  }, [board.people]);

  const personQueryKey = personQuery.trim().toLocaleLowerCase("vi");
  const projectTeamKey = kind === "projects" ? normalizeVi(teamName) : "";
  const projectTeamMapsToHr = Boolean(
    projectTeamKey &&
      (personTeamFilterOptions.some((name) => normalizeVi(name) === projectTeamKey) ||
        candidates.some((person) =>
          person.hrTeams.some((ht) => normalizeVi(ht) === projectTeamKey),
        )),
  );
  const personTeamFilterKey =
    kind === "projects"
      ? projectTeamMapsToHr
        ? projectTeamKey
        : ""
      : personTeamFilter
        ? normalizeVi(personTeamFilter)
        : "";
  const visibleCandidates = candidates.filter((person) => {
    const matchesTeam =
      !personTeamFilterKey ||
      people.includes(person.email) ||
      person.hrTeams.some((ht) => normalizeVi(ht) === personTeamFilterKey);
    const matchesQuery =
      !personQueryKey ||
      `${person.name} ${person.email} ${person.position}`
        .toLocaleLowerCase("vi")
        .includes(personQueryKey);
    return matchesTeam && matchesQuery;
  });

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
        const trimmedColor = bgColorDraft.trim();
        const normalizedColor = trimmedColor ? normalizeHexColor(trimmedColor) : "";
        if (trimmedColor && !normalizedColor) {
          setError("Mã màu không hợp lệ. Vui lòng nhập theo dạng #RRGGBB (ví dụ: #DBEAFE).");
          return;
        }
        await onSave("projects", {
          id: item.id || "",
          updated: item.updated || "",
          name,
          description,
          bgColor: normalizedColor || "",
          teamName,
          teamId: effectiveTeamId,
          notificationTeams,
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
          teamId: linkedTeamId || item.teamId || "",
          projectId,
          parentId,
          status: taskStatus,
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
        <label className={kind === "projects" ? "field editor-span" : "field"}>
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
            <fieldset className="people-picker">
              <legend>Phòng ban / Team nhận việc và thông báo</legend>
              <div className="people-options dept-options">
                {HR_TEAM_OPTIONS.map((team) => (
                  <label key={team} className="person-option">
                    <input
                      type="checkbox"
                      checked={notificationTeams.includes(team)}
                      onChange={(e) => handleToggleDepartment(team, e.target.checked)}
                    />
                    <span>{team}</span>
                  </label>
                ))}
              </div>
              <small style={{ color: "var(--muted)", display: "block", marginTop: 4 }}>
                Tích chọn phòng ban sẽ tự chọn các thành viên thuộc phòng ban đó bên dưới; mỗi phòng ban sẽ có thống kê báo cáo riêng.
              </small>
            </fieldset>

            <fieldset className="people-picker">
              <legend>
                {kind === "tasks"
                  ? `Nhân sự phụ trách (${people.length} đã chọn)`
                  : `Nhân sự tham gia (${people.length} đã chọn)`}
              </legend>
              <div className="people-filters">
                {kind === "projects" ? (
                  <select
                    required
                    aria-label="Team"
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
                ) : (
                  <select
                    aria-label="Lọc nhân sự theo team"
                    value={personTeamFilter}
                    onChange={(e) => setPersonTeamFilter(e.target.value)}
                  >
                    <option value="">Tất cả team</option>
                    {personTeamFilterOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="search"
                  aria-label="Tìm nhân sự theo tên hoặc email"
                  placeholder="Tìm theo tên hoặc email"
                  value={personQuery}
                  onChange={(e) => setPersonQuery(e.target.value)}
                />
              </div>
              <div className="people-options">
                {visibleCandidates.length === 0 ? (
                  <small className="people-empty">Không có nhân sự phù hợp.</small>
                ) : null}
                {visibleCandidates.map((person) => {
                  const load = kind === "tasks" ? workloadByEmail.get(person.email) : undefined;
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
                      <span title={person.email}>
                        {person.name}
                        {person.position ? ` · ${person.position}` : ""}
                        {person.active ? "" : " · Ngừng hoạt động"}
                        {load ? (
                          <span className={`workload-tag${load.late > 0 ? " warn" : ""}`}>
                            {load.open} mở{load.late > 0 ? ` · ${load.late} trễ` : ""}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {kind === "tasks" && item.status !== "done" && !item.submittedAt ? (
              <label className="field">
                Trạng thái công việc
                <select
                  value={taskStatus}
                  onChange={(e) => setTaskStatus(e.target.value as Status)}
                >
                  {OPEN_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUSES[s]}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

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
                      <option value="">Không</option>
                      {projectsForTeam.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Gốc việc lớn
                    <select
                      value={parentId}
                      onChange={(e) => setParentId(e.target.value)}
                    >
                      <option value="">Không</option>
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
            {kind === "projects" ? (
              <fieldset className="pj-color-panel">
                <legend>Màu nền thẻ dự án</legend>
                <div className="pj-color-controls">
                  <label className="pj-color-native-wrap" title="Mở bảng màu đầy đủ">
                    <input
                      type="color"
                      aria-label="Chọn màu nền thẻ dự án"
                      className="pj-color-native"
                      value={bgColor || "#FFFFFF"}
                      onChange={(e) => {
                        const next = e.target.value.toUpperCase();
                        setBgColor(next);
                        setBgColorDraft(next);
                        setError(null);
                      }}
                    />
                  </label>
                  <input
                    type="text"
                    aria-label="Mã màu hex"
                    className="pj-color-hex"
                    placeholder="#FFFFFF"
                    maxLength={7}
                    value={bgColorDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setBgColorDraft(raw);
                      const norm = normalizeHexColor(raw);
                      if (norm) setBgColor(norm);
                      else if (!raw.trim()) setBgColor("");
                      setError(null);
                    }}
                  />
                  <span
                    className={`pj-color-preview${isDarkHexColor(bgColor) ? " is-dark" : ""}`}
                    style={{ backgroundColor: bgColor || "#FFFFFF" }}
                  >
                    Thẻ xem trước
                  </span>
                  {bgColor || bgColorDraft ? (
                    <button
                      type="button"
                      className="secondary pj-color-reset"
                      onClick={() => {
                        setBgColor("");
                        setBgColorDraft("");
                        setError(null);
                      }}
                    >
                      Mặc định
                    </button>
                  ) : null}
                </div>
                <div className="pj-color-swatches" role="group" aria-label="Bảng màu nhanh">
                  {PROJECT_COLOR_SWATCHES.map((swatch) => {
                    const active =
                      swatch.hex === "#FFFFFF"
                        ? !bgColor || bgColor === "#FFFFFF"
                        : bgColor === swatch.hex;
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        title={`${swatch.label} (${swatch.hex})`}
                        aria-label={`${swatch.label} (${swatch.hex})`}
                        aria-pressed={active}
                        className={`pj-color-swatch${active ? " is-active" : ""}`}
                        style={{ backgroundColor: swatch.hex }}
                        onClick={() => {
                          const next = swatch.hex === "#FFFFFF" ? "" : swatch.hex;
                          setBgColor(next);
                          setBgColorDraft(next);
                          setError(null);
                        }}
                      />
                    );
                  })}
                </div>
                <small style={{ color: "var(--muted)", display: "block" }}>
                  Bấm ô màu bên trái để mở đầy đủ bảng màu, hoặc nhập trực tiếp mã màu hex (ví dụ: #DBEAFE).
                </small>
              </fieldset>
            ) : null}
            {kind === "tasks" ? <label className="field">Giờ kết thúc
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
