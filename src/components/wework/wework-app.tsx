"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { writeKey, type WriteAction } from "@/lib/page-access";
import { STATE_LABEL, type DerivedState } from "@/lib/wework/constants";
import "./wework.css";

type Tab = "my-tasks" | "spaces" | "reports" | "settings";
type SpaceKind = "department" | "project";
type Scope = "assigned" | "assigned-by" | "following" | "visible-in-spaces";
type SpaceView = "list" | "kanban" | "gantt" | "calendar" | "stream" | "period";

type Person = { email: string; name: string; position: string; hrTeams: string[] };
type SpaceLite = {
  id: string; kind: SpaceKind; name: string; ownerEmail: string; role: string;
  start: string; due: string; membersSeeAll: boolean; reviewEnabled: boolean; allowPercent: boolean;
  members: { email: string; role: string }[];
};
type Boot = {
  user: { email: string; name: string; admin: boolean };
  today: string;
  assignedOpen: number;
  people: Person[];
  spaces: SpaceLite[];
};
type TaskCard = {
  id: string; spaceId: string; listId: string; parentId: string; name: string;
  assignerEmail: string; assigneeEmail: string; start: string; due: string; dueTime: string;
  status: string; state: DerivedState; starred: boolean; important: boolean; urgent: boolean;
  progressPercent: number; updated: string; spaceName: string; listName: string;
};
type TaskDetail = TaskCard & {
  description: string; resultText: string; followers: string[];
  children: TaskCard[];
  checklists: { id: string; title: string; items: { id: string; title: string; done: boolean; assigneeEmail: string | null }[] }[];
  comments: { id: string; authorEmail: string; body: string; createdAt: string }[];
  attachments: { id: string; fileName: string; mimeType: string; sizeBytes: number }[];
  fields: { id: string; name: string; type: string; options: string[]; forResult: boolean; value: string }[];
  dependencies: { id: string; name: string; status: string }[];
  canEdit: boolean; canManage: boolean; canReview: boolean; canComplete: boolean;
  space: { allowPercent: boolean; allowFail: boolean; reviewEnabled: boolean; allowDelete: boolean };
};
type SpaceDetail = SpaceLite & {
  description: string; updated: string; canManage: boolean;
  reviewByAssigner: boolean; membersSeeAll: boolean; allowPercent: boolean; allowFail: boolean;
  lists: { id: string; name: string; position: number; closed: boolean }[];
  fields: { id: string; name: string; type: string; options: string[]; forResult: boolean }[];
};

const TABS: Record<Tab, string> = {
  "my-tasks": "Công việc của tôi",
  spaces: "Phòng ban / dự án",
  reports: "Báo cáo",
  settings: "Thiết lập",
};
const SCOPES: Record<Scope, string> = {
  assigned: "Giao cho tôi",
  "assigned-by": "Tôi giao đi",
  following: "Đang theo dõi",
  "visible-in-spaces": "Trong dự án được xem",
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", credentials: "include", ...init });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message || body?.code || `HTTP ${res.status}`);
  return body as T;
}

function dateText(value: string) {
  return value ? value.split("-").reverse().join("/") : "—";
}

export function WeworkApp({ allowed, writes }: { allowed: string[]; writes: string[] }) {
  const can = (tab: Tab, action: WriteAction) => writes.includes(writeKey("wework." + tab, action));
  const tabs = (Object.keys(TABS) as Tab[]).filter((tab) => allowed.includes(tab));
  const [tab, setTab] = useState<Tab>(tabs[0] || "my-tasks");
  const [boot, setBoot] = useState<Boot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [spaceId, setSpaceId] = useState("");
  const [task, setTask] = useState<TaskDetail | null>(null);

  const loadBoot = useCallback(async () => {
    const data = await api<Boot>("/api/wework/bootstrap");
    setBoot(data);
  }, []);

  useEffect(() => {
    void loadBoot().catch((err) => setError(err instanceof Error ? err.message : "Không tải được."));
  }, [loadBoot]);

  const peopleName = useCallback(
    (email: string) => boot?.people.find((p) => p.email === email)?.name || email,
    [boot],
  );

  async function openTask(id: string) {
    setBusy(true);
    try {
      setTask(await api<TaskDetail>("/api/wework/tasks/" + id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không mở được công việc.");
    } finally {
      setBusy(false);
    }
  }

  if (!boot) {
    return <div className="wework-root"><div className="wework-main">{error || "Đang tải…"}</div></div>;
  }

  return (
    <div className="wework-root">
      <nav className="wework-nav">
        {tabs.map((key) => (
          <button key={key} type="button" aria-current={tab === key ? "page" : undefined} onClick={() => { setTab(key); setSpaceId(""); }}>
            {TABS[key]}
          </button>
        ))}
      </nav>
      <div className="wework-main">
        {error ? <p className="wework-alert">{error}</p> : null}
        {tab === "my-tasks" ? (
          <MyTasks boot={boot} peopleName={peopleName} canUpdate={can("my-tasks", "update")} onOpen={openTask} onReload={loadBoot} />
        ) : null}
        {tab === "spaces" && !spaceId ? (
          <SpacesHome boot={boot} canCreate={can("spaces", "create")} onOpen={setSpaceId} onReload={loadBoot} />
        ) : null}
        {tab === "spaces" && spaceId ? (
          <SpaceBoard
            boot={boot}
            spaceId={spaceId}
            peopleName={peopleName}
            canCreate={can("spaces", "create")}
            canUpdate={can("spaces", "update")}
            onBack={() => setSpaceId("")}
            onOpenTask={openTask}
            onReload={loadBoot}
          />
        ) : null}
        {tab === "reports" ? <Reports boot={boot} /> : null}
        {tab === "settings" ? <SettingsPane boot={boot} canUpdate={can("settings", "update") || boot.user.admin} onReload={loadBoot} /> : null}
      </div>
      {task ? (
        <TaskDrawer
          task={task}
          boot={boot}
          peopleName={peopleName}
          busy={busy}
          onClose={() => setTask(null)}
          onChange={setTask}
          onReload={loadBoot}
        />
      ) : null}
    </div>
  );
}

function MyTasks({
  boot, peopleName, canUpdate, onOpen, onReload,
}: {
  boot: Boot; peopleName: (e: string) => string; canUpdate: boolean;
  onOpen: (id: string) => void; onReload: () => Promise<void>;
}) {
  const [scope, setScope] = useState<Scope>("assigned");
  const [groupBy, setGroupBy] = useState("due");
  const [layout, setLayout] = useState<"table" | "gantt" | "calendar">("table");
  const [data, setData] = useState<{ groups: { label: string; tasks: TaskCard[] }[]; items: TaskCard[] } | null>(null);
  const [views, setViews] = useState<{ id: string; name: string; scope: string; groupBy: string; layout: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ scope, groupBy });
    setData(await api("/api/wework/my-tasks?" + qs.toString()));
    setViews((await api<{ items: typeof views }>("/api/wework/views")).items);
  }, [scope, groupBy]);

  useEffect(() => { void load().catch((err) => setError(err.message)); }, [load]);

  async function complete(task: TaskCard) {
    if (!canUpdate) return;
    await api("/api/wework/tasks/" + task.id + "/ops", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "complete", updated: task.updated }),
    });
    await load();
    await onReload();
  }

  async function patch(task: TaskCard, body: Record<string, unknown>) {
    await api("/api/wework/tasks/" + task.id, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ updated: task.updated, ...body }),
    });
    await load();
  }

  return (
    <>
      <div className="wework-head">
        <div>
          <h1>Công việc của tôi</h1>
          <p>{boot.assignedOpen} việc đang mở giao cho {boot.user.name}.</p>
        </div>
      </div>
      <div className="wework-toolbar">
        {(Object.keys(SCOPES) as Scope[]).map((key) => (
          <button key={key} type="button" className={scope === key ? "primary" : "secondary"} onClick={() => setScope(key)}>{SCOPES[key]}</button>
        ))}
      </div>
      <div className="wework-filters">
        <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
          <option value="due">Nhóm theo thời hạn</option>
          <option value="status">Nhóm theo trạng thái</option>
          <option value="start">Nhóm theo ngày bắt đầu</option>
          <option value="assigner">Nhóm theo người giao</option>
          <option value="assignee">Nhóm theo người nhận</option>
          <option value="space">Nhóm theo dự án</option>
        </select>
        <select value={layout} onChange={(e) => setLayout(e.target.value as typeof layout)}>
          <option value="table">Bảng</option>
          <option value="gantt">Gantt</option>
          <option value="calendar">Lịch</option>
        </select>
        {canUpdate ? (
          <button type="button" className="secondary" onClick={() => {
            const name = prompt("Tên view mới");
            if (!name) return;
            void api("/api/wework/views", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, scope, groupBy, layout, filters: {} }) }).then(() => load());
          }}>Lưu view</button>
        ) : null}
        {views.map((view) => (
          <button key={view.id} type="button" className="ghost" onClick={() => { setScope(view.scope as Scope); setGroupBy(view.groupBy); setLayout(view.layout as typeof layout); }}>{view.name}</button>
        ))}
      </div>
      {error ? <p className="wework-alert">{error}</p> : null}
      {layout === "gantt" ? <Gantt items={data?.items || []} onOpen={onOpen} /> : null}
      {layout === "calendar" ? <Calendar items={data?.items || []} today={boot.today} onOpen={onOpen} /> : null}
      {layout === "table" ? (data?.groups || []).map((group) => (
        <section key={group.label} className="wework-panel">
          <h2>{STATE_LABEL[group.label as DerivedState] || group.label} ({group.tasks.length})</h2>
          <TaskTable tasks={group.tasks} peopleName={peopleName} canUpdate={canUpdate} onOpen={onOpen} onComplete={complete} onPatch={patch} people={boot.people} />
        </section>
      )) : null}
    </>
  );
}

function TaskTable({
  tasks, peopleName, canUpdate, onOpen, onComplete, onPatch, people,
}: {
  tasks: TaskCard[]; peopleName: (e: string) => string; canUpdate: boolean;
  onOpen: (id: string) => void; onComplete: (t: TaskCard) => Promise<void>;
  onPatch: (t: TaskCard, body: Record<string, unknown>) => Promise<void>;
  people: Person[];
}) {
  if (!tasks.length) return <div className="wework-empty">Không có công việc.</div>;
  return (
    <table className="wework-table">
      <thead><tr><th>Công việc</th><th>Người nhận</th><th>Hạn</th><th>Trạng thái</th><th></th></tr></thead>
      <tbody>
        {tasks.map((task) => (
          <tr key={task.id}>
            <td>
              <button type="button" className="link" onClick={() => onOpen(task.id)}>{task.starred ? "★ " : ""}{task.name}</button>
              <div className="wework-empty">{task.spaceName} · {task.listName}{task.urgent ? " · Khẩn cấp" : ""}{task.important ? " · Quan trọng" : ""}</div>
            </td>
            <td>
              {canUpdate ? (
                <select value={task.assigneeEmail} onChange={(e) => void onPatch(task, { assigneeEmail: e.target.value })}>
                  {people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}
                </select>
              ) : peopleName(task.assigneeEmail)}
            </td>
            <td>
              {canUpdate ? (
                <input type="date" value={task.due} onChange={(e) => void onPatch(task, { due: e.target.value })} />
              ) : dateText(task.due)}
            </td>
            <td><span className={"wework-tag " + task.state}>{STATE_LABEL[task.state]}</span></td>
            <td>
              {canUpdate && task.status === "open" ? (
                <button type="button" className="secondary" onClick={() => void onComplete(task)}>Hoàn thành</button>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SpacesHome({
  boot, canCreate, onOpen, onReload,
}: { boot: Boot; canCreate: boolean; onOpen: (id: string) => void; onReload: () => Promise<void> }) {
  const [kind, setKind] = useState<SpaceKind>("department");
  const [name, setName] = useState("");
  const [start, setStart] = useState(boot.today);
  const [due, setDue] = useState(boot.today);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    void api<{ items: { id: string; name: string }[] }>("/api/wework/templates").then((d) => setTemplates(d.items)).catch(() => undefined);
  }, []);
  return (
    <>
      <div className="wework-head">
        <div><h1>Phòng ban / dự án</h1><p>Phòng ban cho việc thường xuyên. Dự án có ngày bắt đầu và kết thúc.</p></div>
      </div>
      {canCreate ? (
        <form className="wework-panel" onSubmit={(e) => {
          e.preventDefault();
          void api("/api/wework/spaces", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind, name, description: "", start: kind === "project" ? start : "", due: kind === "project" ? due : "", members: [] }),
          }).then(() => { setName(""); return onReload(); });
        }}>
          <div className="wework-filters">
            <select value={kind} onChange={(e) => setKind(e.target.value as SpaceKind)}>
              <option value="department">Phòng ban</option>
              <option value="project">Dự án</option>
            </select>
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Tên phòng ban hoặc dự án" />
            {kind === "project" ? (
              <>
                <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
                <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
              </>
            ) : null}
            <button className="primary" type="submit">Tạo mới</button>
          </div>
          {templates.length ? (
            <div className="wework-filters">
              {templates.map((tpl) => (
                <button key={tpl.id} type="button" className="secondary" onClick={() => void api("/api/wework/templates/" + tpl.id, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then(() => onReload())}>
                  Tạo từ mẫu: {tpl.name}
                </button>
              ))}
            </div>
          ) : null}
        </form>
      ) : null}
      <section className="wework-panel">
        {boot.spaces.map((space) => (
          <div key={space.id} className="wework-card">
            <button type="button" className="link" onClick={() => onOpen(space.id)}>{space.name}</button>
            <div className="wework-empty">{space.kind === "project" ? "Dự án" : "Phòng ban"} · {space.role === "manager" ? "Quản lý" : "Thành viên"}</div>
          </div>
        ))}
        {!boot.spaces.length ? <div className="wework-empty">Chưa có phòng ban hoặc dự án.</div> : null}
      </section>
    </>
  );
}

function SpaceBoard({
  boot, spaceId, peopleName, canCreate, canUpdate, onBack, onOpenTask, onReload,
}: {
  boot: Boot; spaceId: string; peopleName: (e: string) => string; canCreate: boolean; canUpdate: boolean;
  onBack: () => void; onOpenTask: (id: string) => void; onReload: () => Promise<void>;
}) {
  const [space, setSpace] = useState<SpaceDetail | null>(null);
  const [view, setView] = useState<SpaceView>("kanban");
  const [tasks, setTasks] = useState<TaskCard[]>([]);
  const [activities, setActivities] = useState<{ id: string; summary: string; createdAt: string }[]>([]);
  const [creating, setCreating] = useState(false);
  const load = useCallback(async () => {
    const detail = await api<SpaceDetail>("/api/wework/spaces/" + spaceId);
    setSpace(detail);
    const list = await api<{ items: TaskCard[]; activities: { id: string; summary: string; createdAt: string }[] }>(
      "/api/wework/spaces/" + spaceId + "/tasks?view=" + view,
    );
    setTasks(list.items);
    setActivities(list.activities || []);
  }, [spaceId, view]);
  useEffect(() => { void load(); }, [load]);
  const views: SpaceView[] = space?.kind === "department"
    ? ["stream", "period", "kanban", "calendar"]
    : ["list", "kanban", "gantt", "calendar"];
  if (!space) return <div className="wework-empty">Đang tải…</div>;
  return (
    <>
      <div className="wework-head">
        <div>
          <button type="button" className="ghost" onClick={onBack}>← Danh sách</button>
          <h1>{space.name}</h1>
          <p>{space.kind === "project" ? `Dự án ${dateText(space.start)} – ${dateText(space.due)}` : "Phòng ban"}</p>
        </div>
        <div className="wework-toolbar">
          {views.map((key) => (
            <button key={key} type="button" className={view === key ? "primary" : "secondary"} onClick={() => setView(key)}>{key}</button>
          ))}
          {canCreate ? <button type="button" className="primary" onClick={() => setCreating(true)}>Giao việc</button> : null}
          {space.canManage ? (
            <>
              <a className="secondary" href={"/api/wework/io?spaceId=" + space.id}>Xuất Excel</a>
              <button type="button" className="secondary" onClick={() => {
                const name = prompt("Tên mẫu");
                if (name) void api("/api/wework/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, spaceId: space.id }) });
              }}>Lưu mẫu</button>
            </>
          ) : null}
        </div>
      </div>
      {space.canManage && canUpdate ? (
        <SpaceSettings space={space} people={boot.people} onSaved={async () => { await load(); await onReload(); }} />
      ) : null}
      {view === "kanban" ? <Kanban lists={space.lists} tasks={tasks} onOpen={onOpenTask} onMove={async (task, listId) => {
        await api("/api/wework/tasks/" + task.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ updated: task.updated, listId }) });
        await load();
      }} /> : null}
      {view === "list" || view === "period" ? (
        <section className="wework-panel">
          <TaskTable tasks={view === "period" ? tasks.filter((t) => t.status !== "done" || (t.due && t.due.slice(0, 7) === boot.today.slice(0, 7))) : tasks} peopleName={peopleName} canUpdate={false} onOpen={onOpenTask} onComplete={async () => undefined} onPatch={async () => undefined} people={boot.people} />
        </section>
      ) : null}
      {view === "gantt" ? <Gantt items={tasks} onOpen={onOpenTask} /> : null}
      {view === "calendar" ? <Calendar items={tasks} today={boot.today} onOpen={onOpenTask} /> : null}
      {view === "stream" ? (
        <section className="wework-panel">
          {activities.map((a) => <div key={a.id} className="wework-card">{a.summary}<div className="wework-empty">{a.createdAt}</div></div>)}
        </section>
      ) : null}
      {creating ? <AssignForm boot={boot} space={space} onClose={() => setCreating(false)} onSaved={async () => { setCreating(false); await load(); await onReload(); }} /> : null}
    </>
  );
}

function SpaceSettings({ space, people, onSaved }: { space: SpaceDetail; people: Person[]; onSaved: () => Promise<void> }) {
  const [listName, setListName] = useState("");
  const [fieldName, setFieldName] = useState("");
  return (
    <section className="wework-panel">
      <h2>Thiết lập</h2>
      <div className="wework-filters">
        <label><input type="checkbox" checked={space.membersSeeAll} onChange={(e) => void api("/api/wework/spaces/" + space.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...space, members: space.members, membersSeeAll: e.target.checked, start: space.start, due: space.due }) }).then(onSaved)} /> Thành viên xem mọi việc</label>
        <label><input type="checkbox" checked={space.reviewEnabled} onChange={(e) => void api("/api/wework/spaces/" + space.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...space, members: space.members, reviewEnabled: e.target.checked, start: space.start, due: space.due }) }).then(onSaved)} /> Đánh giá trước khi hoàn thành</label>
        <label><input type="checkbox" checked={space.allowPercent} onChange={(e) => void api("/api/wework/spaces/" + space.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...space, members: space.members, allowPercent: e.target.checked, start: space.start, due: space.due }) }).then(onSaved)} /> Phần trăm hoàn thành</label>
      </div>
      <form className="wework-filters" onSubmit={(e) => { e.preventDefault(); void api("/api/wework/spaces/" + space.id + "/lists", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: listName }) }).then(() => { setListName(""); return onSaved(); }); }}>
        <input value={listName} onChange={(e) => setListName(e.target.value)} placeholder="Nhóm công việc mới" />
        <button className="secondary" type="submit">Thêm nhóm</button>
      </form>
      <form className="wework-filters" onSubmit={(e) => { e.preventDefault(); void api("/api/wework/fields", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spaceId: space.id, name: fieldName, type: "text", options: [] }) }).then(() => { setFieldName(""); return onSaved(); }); }}>
        <input value={fieldName} onChange={(e) => setFieldName(e.target.value)} placeholder="Trường tùy chỉnh" />
        <button className="secondary" type="submit">Thêm trường</button>
      </form>
      <form className="wework-filters" onSubmit={(e) => {
        e.preventDefault();
        const file = (e.currentTarget.elements.namedItem("csv") as HTMLInputElement).files?.[0];
        if (!file || !space.lists[0]) return;
        void file.text().then((csv) => api("/api/wework/io", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spaceId: space.id, listId: space.lists[0].id, csv }) })).then(onSaved);
      }}>
        <input name="csv" type="file" accept=".csv,text/csv" />
        <button className="secondary" type="submit">Nhập CSV</button>
      </form>
      <div className="wework-people">
        {people.slice(0, 40).map((p) => (
          <label key={p.email}><input type="checkbox" checked={space.members.some((m) => m.email === p.email)} onChange={(e) => {
            const members = e.target.checked ? [...space.members, { email: p.email, role: "member" }] : space.members.filter((m) => m.email !== p.email);
            void api("/api/wework/spaces/" + space.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...space, members, start: space.start, due: space.due }) }).then(onSaved);
          }} /> {p.name}</label>
        ))}
      </div>
    </section>
  );
}

function Kanban({ lists, tasks, onOpen, onMove }: {
  lists: { id: string; name: string }[]; tasks: TaskCard[];
  onOpen: (id: string) => void; onMove: (task: TaskCard, listId: string) => Promise<void>;
}) {
  return (
    <div className="wework-kanban">
      {lists.map((list) => (
        <div key={list.id} className="wework-col" onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
          const id = e.dataTransfer.getData("text/plain");
          const task = tasks.find((t) => t.id === id);
          if (task) void onMove(task, list.id);
        }}>
          <strong>{list.name}</strong>
          {tasks.filter((t) => t.listId === list.id && !t.parentId).map((task) => (
            <div key={task.id} className="wework-card" draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", task.id)}>
              <button type="button" className="link" onClick={() => onOpen(task.id)}>{task.name}</button>
              <div className="wework-empty">{dateText(task.due)} · {STATE_LABEL[task.state]}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Gantt({ items, onOpen }: { items: TaskCard[]; onOpen: (id: string) => void }) {
  return (
    <div className="wework-panel wework-gantt">
      {items.map((task) => (
        <div key={task.id} className="wework-gantt-row">
          <button type="button" className="link" onClick={() => onOpen(task.id)}>{task.name}</button>
          <div className="wework-bar" style={{ width: `${Math.max(12, task.progressPercent || 40)}%` }} title={`${task.start} → ${task.due}`} />
        </div>
      ))}
    </div>
  );
}

function Calendar({ items, today, onOpen }: { items: TaskCard[]; today: string; onOpen: (id: string) => void }) {
  const month = today.slice(0, 7);
  const days = Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0")).filter((d) => {
    const date = `${month}-${d}`;
    return date.slice(0, 7) === month && !Number.isNaN(new Date(date + "T00:00:00Z").getTime()) && new Date(date + "T00:00:00Z").toISOString().slice(0, 7) === month;
  });
  return (
    <div className="wework-cal">
      {days.map((d) => {
        const date = `${month}-${d}`;
        return (
          <div key={d}>
            <strong>{d}</strong>
            {items.filter((t) => t.due === date).map((t) => (
              <button key={t.id} type="button" className="link" onClick={() => onOpen(t.id)}>{t.name}</button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function AssignForm({ boot, space, onClose, onSaved }: { boot: Boot; space: SpaceDetail; onClose: () => void; onSaved: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [listId, setListId] = useState(space.lists[0]?.id || "");
  const [assignees, setAssignees] = useState<string[]>([]);
  const [followers, setFollowers] = useState<string[]>([]);
  const [due, setDue] = useState(boot.today);
  const [description, setDescription] = useState("");
  const [assignerEmail, setAssignerEmail] = useState("");
  const [principals, setPrincipals] = useState<string[]>([]);
  const [recurrence, setRecurrence] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { dialog.current?.showModal(); void api<{ principals: string[] }>("/api/wework/delegations").then((d) => setPrincipals(d.principals)); }, []);
  return (
    <dialog ref={dialog} className="wework-dialog" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault();
        void api("/api/wework/tasks", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            spaceId: space.id, listId, name, description, due, start: boot.today,
            assigneeEmails: assignees, followerEmails: followers, assignerEmail: assignerEmail || undefined,
            recurrence: recurrence || undefined,
          }),
        }).then(onSaved).catch((err) => setError(err.message));
      }}>
        <h2>Giao công việc</h2>
        <label className="field">Tên<input required maxLength={155} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">Nhóm
          <select value={listId} onChange={(e) => setListId(e.target.value)}>{space.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </label>
        {principals.length ? (
          <label className="field">Người giao
            <select value={assignerEmail} onChange={(e) => setAssignerEmail(e.target.value)}>
              <option value="">Tôi</option>
              {principals.map((email) => <option key={email} value={email}>{email}</option>)}
            </select>
          </label>
        ) : null}
        <div className="wework-people">
          <strong>Người nhận (chọn nhiều sẽ tạo nhiều việc)</strong>
          {boot.people.map((p) => (
            <label key={p.email}><input type="checkbox" checked={assignees.includes(p.email)} onChange={(e) => setAssignees((prev) => e.target.checked ? [...prev, p.email] : prev.filter((x) => x !== p.email))} /> {p.name}</label>
          ))}
        </div>
        <div className="wework-people">
          <strong>Người theo dõi</strong>
          {boot.people.map((p) => (
            <label key={p.email}><input type="checkbox" checked={followers.includes(p.email)} onChange={(e) => setFollowers((prev) => e.target.checked ? [...prev, p.email] : prev.filter((x) => x !== p.email))} /> {p.name}</label>
          ))}
        </div>
        <label className="field">Hạn<input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
        <label className="field">Lặp lại
          <select value={recurrence} onChange={(e) => setRecurrence(e.target.value)}>
            <option value="">Không lặp</option>
            <option value="week">Hàng tuần</option>
            <option value="month">Hàng tháng</option>
            <option value="quarter">Hàng quý</option>
            <option value="year">Hàng năm</option>
          </select>
        </label>
        <label className="field">Mô tả<textarea value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        {error ? <p className="wework-alert">{error}</p> : null}
        <div className="wework-toolbar">
          <button type="button" className="secondary" onClick={onClose}>Hủy</button>
          <button type="submit" className="primary">Giao việc</button>
        </div>
      </form>
    </dialog>
  );
}

function TaskDrawer({
  task, boot, peopleName, busy, onClose, onChange, onReload,
}: {
  task: TaskDetail; boot: Boot; peopleName: (e: string) => string; busy: boolean;
  onClose: () => void; onChange: (t: TaskDetail) => void; onReload: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [comment, setComment] = useState("");
  const [checkTitle, setCheckTitle] = useState("");
  const [itemTitle, setItemTitle] = useState("");
  const [result, setResult] = useState(task.resultText);
  const [percent, setPercent] = useState(task.progressPercent);
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function op(body: Record<string, unknown>) {
    onChange(await api<TaskDetail>("/api/wework/tasks/" + task.id + "/ops", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    await onReload();
  }
  return (
    <dialog ref={dialog} className="wework-dialog" onClose={onClose}>
      <div className="body">
        <div className="wework-head">
          <h2>{task.name}</h2>
          <button type="button" className="ghost" onClick={onClose}>Đóng</button>
        </div>
        <p>{task.description || "Không có mô tả."}</p>
        <p>Người nhận: {peopleName(task.assigneeEmail)} · Người giao: {peopleName(task.assignerEmail)}</p>
        <p>Hạn: {dateText(task.due)} {task.dueTime} · <span className={"wework-tag " + task.state}>{STATE_LABEL[task.state]}</span></p>
        {task.canComplete && task.status === "open" ? <button type="button" className="primary" disabled={busy} onClick={() => void op({ op: "complete", updated: task.updated })}>Báo hoàn thành</button> : null}
        {task.canReview && task.status === "review" ? (
          <div className="wework-toolbar">
            <button type="button" className="primary" onClick={() => void op({ op: "review", updated: task.updated, accept: true })}>Duyệt</button>
            <button type="button" className="secondary" onClick={() => void op({ op: "review", updated: task.updated, accept: false })}>Trả lại</button>
          </div>
        ) : null}
        {task.space.allowFail && task.canManage ? <button type="button" className="secondary" onClick={() => void op({ op: "fail", updated: task.updated })}>Thất bại</button> : null}
        {task.space.allowPercent ? (
          <label className="field">Kết quả / %
            <textarea value={result} onChange={(e) => setResult(e.target.value)} />
            <input type="range" min={0} max={100} value={percent} onChange={(e) => setPercent(Number(e.target.value))} />
            <button type="button" className="secondary" onClick={() => void api<TaskDetail>("/api/wework/tasks/" + task.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ updated: task.updated, resultText: result, progressPercent: percent }) }).then(onChange)}>Lưu kết quả</button>
          </label>
        ) : (
          <label className="field">Kết quả
            <textarea value={result} onChange={(e) => setResult(e.target.value)} />
            <button type="button" className="secondary" onClick={() => void api<TaskDetail>("/api/wework/tasks/" + task.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ updated: task.updated, resultText: result }) }).then(onChange)}>Lưu kết quả</button>
          </label>
        )}
        {task.fields.map((field) => (
          <label key={field.id} className="field">{field.name}
            <input defaultValue={field.value} onBlur={(e) => void op({ op: "fields", values: [{ fieldId: field.id, value: e.target.value }] })} />
          </label>
        ))}
        <div>
          <strong>Checklist</strong>
          {task.checklists.map((list) => (
            <div key={list.id}>
              <div>{list.title}</div>
              {list.items.map((item) => (
                <label key={item.id}><input type="checkbox" checked={item.done} onChange={(e) => void op({ op: "toggle-item", itemId: item.id, done: e.target.checked })} /> {item.title}</label>
              ))}
              <form className="wework-filters" onSubmit={(e) => { e.preventDefault(); void op({ op: "checklist-item", checklistId: list.id, title: itemTitle }).then(() => setItemTitle("")); }}>
                <input value={itemTitle} onChange={(e) => setItemTitle(e.target.value)} placeholder="To-do" />
                <button className="secondary" type="submit">Thêm</button>
              </form>
            </div>
          ))}
          <form className="wework-filters" onSubmit={(e) => { e.preventDefault(); void op({ op: "checklist", title: checkTitle }).then(() => setCheckTitle("")); }}>
            <input value={checkTitle} onChange={(e) => setCheckTitle(e.target.value)} placeholder="Checklist mới" />
            <button className="secondary" type="submit">Thêm checklist</button>
          </form>
        </div>
        <div>
          <strong>Việc con</strong>
          {task.children.map((child) => <div key={child.id}>{child.name} · {peopleName(child.assigneeEmail)}</div>)}
          <button type="button" className="secondary" onClick={() => {
            const name = prompt("Tên việc con");
            if (!name) return;
            void api("/api/wework/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spaceId: task.spaceId, listId: task.listId, parentId: task.id, name, assigneeEmail: task.assigneeEmail, due: task.due, start: task.start }) }).then(() => api<TaskDetail>("/api/wework/tasks/" + task.id).then(onChange));
          }}>Thêm việc con</button>
        </div>
        <div>
          <strong>File</strong>
          {task.attachments.map((file) => <div key={file.id}><a href={"/api/wework/attachments/" + file.id}>{file.fileName}</a></div>)}
          <input type="file" onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const data = new FormData();
            data.set("file", file);
            void fetch("/api/wework/tasks/" + task.id + "/files", { method: "POST", body: data, credentials: "include" }).then((r) => r.json()).then((body: TaskDetail) => onChange(body));
          }} />
        </div>
        <div>
          <strong>Bình luận</strong>
          {task.comments.map((c) => <div key={c.id}><b>{peopleName(c.authorEmail)}</b>: {c.body}</div>)}
          <form className="wework-filters" onSubmit={(e) => { e.preventDefault(); void op({ op: "comment", body: comment }).then(() => setComment("")); }}>
            <input value={comment} onChange={(e) => setComment(e.target.value)} />
            <button className="secondary" type="submit">Gửi</button>
          </form>
        </div>
        <div className="wework-toolbar">
          <button type="button" className="secondary" onClick={() => {
            const dependsOnId = prompt("ID công việc phải xong trước");
            if (dependsOnId) void op({ op: "depend", dependsOnId });
          }}>Thêm phụ thuộc</button>
          <button type="button" className="secondary" onClick={() => void op({ op: "duplicate" })}>Nhân bản</button>
          {task.space.allowDelete && task.canManage ? <button type="button" className="secondary" onClick={() => void api("/api/wework/tasks/" + task.id, { method: "DELETE" }).then(onClose)}>Xóa</button> : null}
        </div>
      </div>
    </dialog>
  );
}

function Reports({ boot }: { boot: Boot }) {
  const [spaceId, setSpaceId] = useState("");
  const [data, setData] = useState<{ total: number; done: number; review: number; members: { email: string; name: string; total: number; done: number; overdue: number; doneRate: number }[] } | null>(null);
  useEffect(() => {
    const qs = spaceId ? "?spaceId=" + spaceId : "";
    void api<typeof data>("/api/wework/reports" + qs).then(setData);
  }, [spaceId]);
  return (
    <>
      <div className="wework-head"><div><h1>Báo cáo</h1><p>Khối lượng, tỷ lệ hoàn thành và việc trễ hạn.</p></div></div>
      <select value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
        <option value="">Tất cả</option>
        {boot.spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {data ? (
        <section className="wework-panel">
          <p>Tổng {data.total} · Hoàn thành {data.done} · Chờ đánh giá {data.review}</p>
          <table className="wework-table">
            <thead><tr><th>Nhân sự</th><th>Tổng</th><th>Xong</th><th>Trễ</th><th>%</th></tr></thead>
            <tbody>{data.members.map((m) => <tr key={m.email}><td>{m.name}</td><td>{m.total}</td><td>{m.done}</td><td>{m.overdue}</td><td>{m.doneRate}%</td></tr>)}</tbody>
          </table>
        </section>
      ) : null}
    </>
  );
}

function SettingsPane({ boot, canUpdate, onReload }: { boot: Boot; canUpdate: boolean; onReload: () => Promise<void> }) {
  const [delegates, setDelegates] = useState<string[]>([]);
  useEffect(() => { void api<{ delegates: string[] }>("/api/wework/delegations").then((d) => setDelegates(d.delegates)); }, []);
  return (
    <>
      <div className="wework-head"><div><h1>Thiết lập</h1><p>Ủy quyền giao việc, tối đa 10 người.</p></div></div>
      <section className="wework-panel">
        <div className="wework-people">
          {boot.people.map((p) => (
            <label key={p.email}><input type="checkbox" checked={delegates.includes(p.email)} disabled={!canUpdate && p.email !== boot.user.email} onChange={(e) => setDelegates((prev) => e.target.checked ? [...prev, p.email] : prev.filter((x) => x !== p.email))} /> {p.name}</label>
          ))}
        </div>
        <button type="button" className="primary" onClick={() => void api("/api/wework/delegations", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ emails: delegates }) }).then(onReload)}>Lưu ủy quyền</button>
      </section>
    </>
  );
}
