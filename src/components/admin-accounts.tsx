"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { invalidateCache } from "@/lib/client-cache";
import {
  HR_POSITION_OPTIONS,
  HR_TEAM_OPTIONS,
  formatHrTeams,
  type HrTeamOption,
} from "@/lib/workspace/constants";
import {
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Users,
} from "lucide-react";

type AdminRole =
  | "ADMIN"
  | "OFFICE"
  | "ACA"
  | "MARKETING"
  | "ACCOUNTANT"
  | "LEADER"
  | "TEACHER"
  | "TA";

type AdminCampus = "NTL" | "XVNT";

type AccountRow = {
  id: string;
  email: string;
  username: string;
  fullName: string | null;
  role: AdminRole;
  campus: AdminCampus | null;
  position: string;
  hrTeams: string[];
  active: boolean;
  avatarUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type ListResponse = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: AccountRow[];
  code?: string;
  message?: string;
};

type FormState = {
  email: string;
  username: string;
  fullName: string;
  role: AdminRole;
  campus: AdminCampus | "";
  position: string;
  hrTeams: HrTeamOption[];
  active: boolean;
  password: string;
};

const EMPTY_FORM: FormState = {
  email: "",
  username: "",
  fullName: "",
  role: "OFFICE",
  campus: "",
  position: "",
  hrTeams: [],
  active: true,
  password: "",
};

const ROLE_LABEL: Record<AdminRole, string> = {
  ADMIN: "Admin",
  OFFICE: "Sale (Office)",
  ACA: "ACA",
  MARKETING: "Marketing",
  ACCOUNTANT: "Kế toán",
  LEADER: "Leader",
  TEACHER: "Teacher",
  TA: "TA",
};

const ROLE_CLASS: Record<AdminRole, string> = {
  ADMIN: "bg-amber-100 text-amber-800 border-amber-200",
  OFFICE: "bg-sky-100 text-sky-800 border-sky-200",
  ACA: "bg-violet-100 text-violet-800 border-violet-200",
  MARKETING: "bg-pink-100 text-pink-800 border-pink-200",
  ACCOUNTANT: "bg-emerald-100 text-emerald-800 border-emerald-200",
  LEADER: "bg-orange-100 text-orange-800 border-orange-200",
  TEACHER: "bg-teal-100 text-teal-800 border-teal-200",
  TA: "bg-cyan-100 text-cyan-800 border-cyan-200",
};

const FIELD_ERROR: Record<string, string> = {
  INVALID_EMAIL: "Email không hợp lệ.",
  EMAIL_TYPO_GMAIL: "Email có vẻ gõ sai (gợi ý: gmail.com).",
  INVALID_USERNAME: "Username 2–64 ký tự, chỉ chữ/số và . _ -",
  WEAK_PASSWORD: "Mật khẩu không hợp lệ (tối đa 128 ký tự).",
  EMAIL_TAKEN: "Email đã được sử dụng.",
  USERNAME_TAKEN: "Username đã được sử dụng.",
  LAST_ADMIN: "Không thể hạ/xoá admin cuối cùng.",
  CANNOT_DELETE_SELF: "Không thể xoá tài khoản đang đăng nhập.",
  EMPTY_UPDATE: "Không có thay đổi để lưu.",
  INVALID_CAMPUS: "Vui lòng chọn cơ sở NTL hoặc XVNT.",
};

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

function messageFromBody(body: { code?: string; message?: string } | null) {
  if (!body) return "Thao tác thất bại.";
  if (body.message) return body.message;
  if (body.code && FIELD_ERROR[body.code]) return FIELD_ERROR[body.code];
  return body.code || "Thao tác thất bại.";
}

type Props = {
  currentUserId: string;
  canViewLogs: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
};

export function AdminAccounts({ currentUserId, canViewLogs, canCreate, canUpdate, canDelete }: Props) {
  const canManage = canUpdate || canDelete;
  const [role, setRole] = useState<"ALL" | AdminRole>("ALL");
  const [q, setQ] = useState("");
  const [draftQ, setDraftQ] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ListResponse | null>(null);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(
    null,
  );
  const [mode, setMode] = useState<"create" | "edit" | "password" | null>(null);
  const [editing, setEditing] = useState<AccountRow | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRequest = useRef<AbortController | null>(null);

  function showToast(text: string, isError = false) {
    setToast({ text, error: isError });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }

  const load = useCallback(async () => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "30",
      role,
    });
    if (q.trim()) params.set("q", q.trim());
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/users?${params}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => null)) as ListResponse | null;
      if (controller.signal.aborted) return;
      if (!res.ok || !body) throw new Error(messageFromBody(body));
      setData(body);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Không tải được danh sách tài khoản.",
      );
      setData(null);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [page, q, role]);

  useEffect(() => {
    void load();
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      listRequest.current?.abort();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  useEffect(() => {
    if (window.location.hash === "#permissions-saved") {
      showToast("Đã lưu phân quyền.");
      window.history.replaceState(null, "", window.location.pathname);
    }
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (mode) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [mode]);

  function onSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setQ(draftQ.trim());
  }

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFieldError(null);
    setMode("create");
  }

  function openEdit(row: AccountRow) {
    setEditing(row);
    setForm({
      email: row.email,
      username: row.username,
      fullName: row.fullName || "",
      role: row.role,
      campus: row.campus ?? "",
      position: row.position || "",
      hrTeams: (row.hrTeams || []).filter((t): t is HrTeamOption =>
        (HR_TEAM_OPTIONS as readonly string[]).includes(t),
      ),
      active: row.active,
      password: "",
    });
    setFieldError(null);
    setMode("edit");
  }

  function openPassword(row: AccountRow) {
    setEditing(row);
    setForm({ ...EMPTY_FORM, password: "" });
    setFieldError(null);
    setMode("password");
  }

  function closeDialog() {
    if (busy) return;
    setMode(null);
    setEditing(null);
    setFieldError(null);
  }

  async function submitForm(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !mode) return;
    setBusy(true);
    setFieldError(null);

    try {
      if (mode === "create") {
        if (form.campus !== "NTL" && form.campus !== "XVNT") {
          setFieldError(FIELD_ERROR.INVALID_CAMPUS);
          return;
        }
        const res = await fetch("/api/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: form.email,
            username: form.username,
            fullName: form.fullName,
            role: form.role,
            campus: form.campus,
            position: form.position,
            hrTeams: form.hrTeams,
            active: form.active,
            password: form.password,
          }),
        });
        const body = (await res.json().catch(() => null)) as {
          code?: string;
          message?: string;
        } | null;
        if (!res.ok) {
          setFieldError(messageFromBody(body));
          return;
        }
        invalidateCache("/api/workspace/board");
        showToast("Đã tạo tài khoản.");
        setMode(null);
        setDraftQ("");
        setQ("");
        setRole("ALL");
        setPage(1);
        if (page === 1 && !q && role === "ALL") void load();
        return;
      }

      if (!editing) return;

      if (mode === "password") {
        const res = await fetch(`/api/admin/users/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: form.password }),
        });
        const body = (await res.json().catch(() => null)) as {
          code?: string;
          message?: string;
        } | null;
        if (!res.ok) {
          setFieldError(messageFromBody(body));
          return;
        }
        showToast("Đã đặt lại mật khẩu.");
        setMode(null);
        void load();
        return;
      }

      if (form.campus !== "NTL" && form.campus !== "XVNT") {
        setFieldError(FIELD_ERROR.INVALID_CAMPUS);
        return;
      }

      const payload: Record<string, unknown> = {
        email: form.email,
        username: form.username,
        fullName: form.fullName,
        role: form.role,
        campus: form.campus,
        hrTeams: form.hrTeams,
        active: form.active,
      };
      if (form.position !== (editing.position || "")) {
        payload.position = form.position;
      }

      const res = await fetch(`/api/admin/users/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => null)) as {
        code?: string;
        message?: string;
      } | null;
      if (!res.ok) {
        setFieldError(messageFromBody(body));
        return;
      }
      invalidateCache("/api/workspace/board");
      showToast("Đã cập nhật tài khoản.");
      setMode(null);
      void load();
    } catch {
      setFieldError("Không kết nối được máy chủ.");
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(row: AccountRow) {
    if (busy) return;
    if (row.id === currentUserId) {
      showToast("Không thể xoá tài khoản đang đăng nhập.", true);
      return;
    }
    const ok = window.confirm(
      `Xoá tài khoản “${row.username}” (${row.email})? Thao tác không hoàn tác.`,
    );
    if (!ok) return;

    setBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${row.id}`, {
        method: "DELETE",
      });
      const body = (await res.json().catch(() => null)) as {
        code?: string;
        message?: string;
      } | null;
      if (!res.ok) {
        showToast(messageFromBody(body), true);
        return;
      }
      invalidateCache("/api/workspace/board");
      showToast("Đã xoá tài khoản.");
      if (data?.items.length === 1 && page > 1) setPage((p) => p - 1);
      else void load();
    } catch {
      showToast("Không kết nối được máy chủ.", true);
    } finally {
      setBusy(false);
    }
  }

  const dialogTitle =
    mode === "create"
      ? "Thêm tài khoản"
      : mode === "password"
        ? "Đặt lại mật khẩu"
        : "Sửa tài khoản";

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-wewin-border bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-wewin-navy text-white">
            <Users className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-wewin-gold">
              WeWIN Admin
            </p>
            <h1 className="mt-1 text-2xl font-bold text-wewin-navy">
              Quản lý tài khoản & role
            </h1>
            <p className="mt-2 text-sm text-zinc-600">{canUpdate ? "Bấm vào tên tài khoản để phân quyền theo trang và tab." : "Bạn không có quyền sửa tài khoản hoặc phân quyền."}</p>
            {canViewLogs && <div className="mt-3 flex flex-wrap gap-2 text-sm">
              <Link
                href="/admin"
                className="inline-flex items-center gap-1.5 rounded-lg border border-wewin-border px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-50"
              >
                <Shield className="h-3.5 w-3.5" aria-hidden />
                Nhật ký đăng nhập
              </Link>
            </div>}
          </div>
          <button
            hidden={!canCreate}
            type="button"
            onClick={openCreate}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-wewin-navy px-4 py-2.5 text-sm font-semibold text-white hover:bg-wewin-navy-hover sm:w-auto"
          >
            <Plus className="h-4 w-4" aria-hidden />
            Thêm tài khoản
          </button>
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
              onChange={(e) => {
                setDraftQ(e.target.value);
                setFieldError(null);
              }}
              placeholder="Username, email hoặc họ tên"
              className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
            />
          </label>
          <label className="block text-sm sm:w-44">
            <span className="mb-1 block text-zinc-500">Role</span>
            <select
              value={role}
              onChange={(e) => {
                setPage(1);
                setRole(e.target.value as typeof role);
              }}
              className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
            >
              <option value="ALL">Tất cả</option>
              <option value="ADMIN">Admin</option>
              <option value="OFFICE">Sale (Office)</option>
              <option value="ACA">ACA</option>
              <option value="MARKETING">Marketing</option>
              <option value="ACCOUNTANT">Kế toán</option>
              <option value="LEADER">Leader</option>
              <option value="TEACHER">Teacher</option>
              <option value="TA">TA</option>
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
              onClick={() => void load()}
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
            Tài khoản panel
            {data ? (
              <span className="ml-2 font-normal text-zinc-500">
                ({data.total})
              </span>
            ) : null}
          </h2>
        </div>

        {loading ? (
          <p className="px-5 py-8 text-sm text-zinc-500">Đang tải…</p>
        ) : error ? (
          <p className="px-5 py-8 text-sm text-rose-700">{error}</p>
        ) : !data?.items.length ? (
          <p className="px-5 py-8 text-sm text-zinc-500">
            Chưa có tài khoản phù hợp.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tài khoản</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Cơ sở</th>
                  <th className="px-4 py-3 font-semibold">Vị trí</th>
                  <th className="px-4 py-3 font-semibold">Team HR</th>
                  {canManage && <th className="px-4 py-3 font-semibold text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => {
                  const isSelf = row.id === currentUserId;
                  return (
                    <tr
                      key={row.id}
                      className="border-t border-wewin-border/80 align-middle"
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-zinc-900">
                          {canUpdate ? <Link
                            href={`/admin/accounts/${row.id}/permissions`}
                            title="Phân quyền trang"
                            className="font-semibold text-wewin-accent-blue underline-offset-4 hover:underline"
                          >
                            {row.fullName || row.username}
                          </Link> : (row.fullName || row.username)}
                          {isSelf ? (
                            <span className="ml-2 text-[11px] font-semibold uppercase tracking-wide text-wewin-gold">
                              Bạn
                            </span>
                          ) : null}
                          {!row.active ? (
                            <span className="ml-2 inline-flex rounded-full border border-zinc-200 bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600">
                              Ngừng hoạt động
                            </span>
                          ) : null}
                        </p>
                        <p className="text-xs text-zinc-500">
                          {row.username} · {row.email}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${ROLE_CLASS[row.role]}`}
                        >
                          {ROLE_LABEL[row.role]}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-zinc-700">
                        {row.campus ?? (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-zinc-700">
                        {row.position || (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-zinc-700">
                        {row.hrTeams.length ? (
                          formatHrTeams(row.hrTeams)
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                      {canManage && <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {canUpdate && <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => openEdit(row)}
                            className="inline-flex items-center gap-1 rounded-lg border border-wewin-border px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                            Sửa
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => openPassword(row)}
                            className="inline-flex items-center gap-1 rounded-lg border border-wewin-border px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                          >
                            <KeyRound className="h-3.5 w-3.5" aria-hidden />
                            Mật khẩu
                          </button>
                          </>}
                          {canDelete && <button
                            type="button"
                            disabled={busy || isSelf}
                            onClick={() => void onDelete(row)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            Xoá
                          </button>}
                        </div>
                      </td>}
                    </tr>
                  );
                })}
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

      <dialog
        ref={dialogRef}
        className="w-[min(100%,520px)] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-wewin-border bg-white p-0 shadow-xl backdrop:bg-wewin-navy/40"
        onClose={closeDialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <form noValidate onSubmit={(e) => void submitForm(e)} className="px-5 pt-5">
          <h3 className="text-lg font-bold text-wewin-navy">{dialogTitle}</h3>
          <p className="mt-1 text-sm text-zinc-500">
            {mode === "password"
              ? `Đặt mật khẩu mới cho ${editing?.username || "tài khoản"}.`
              : "Thông tin đăng nhập panel WeWIN Admin."}
          </p>

          <div className="mt-4 space-y-3">
            {mode === "create" || mode === "edit" ? (
              <>
                <label className="block text-sm">
                  <span className="mb-1 block text-zinc-500">Email</span>
                  <input
                    type="email"
                    autoComplete="off"
                    value={form.email}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, email: e.target.value }));
                      setFieldError(null);
                    }}
                    className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                    required
                  />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block text-zinc-500">Username</span>
                  <input
                    autoComplete="off"
                    value={form.username}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, username: e.target.value }));
                      setFieldError(null);
                    }}
                    className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                    required
                  />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block text-zinc-500">
                    Họ tên (tuỳ chọn)
                  </span>
                  <input
                    value={form.fullName}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, fullName: e.target.value }));
                      setFieldError(null);
                    }}
                    className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                  />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block text-zinc-500">Role</span>
                  <select
                    value={form.role}
                    onChange={(e) => {
                      setForm((f) => ({
                        ...f,
                        role: e.target.value as AdminRole,
                      }));
                      setFieldError(null);
                    }}
                    className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                  >
                    <option value="OFFICE">Sale (Office)</option>
                    <option value="ACA">ACA</option>
                    <option value="MARKETING">Marketing</option>
                    <option value="ACCOUNTANT">Kế toán</option>
                    <option value="LEADER">Leader</option>
                    <option value="TEACHER">Teacher</option>
                    <option value="TA">TA</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block text-zinc-500">Cơ sở</span>
                  <select
                    value={form.campus}
                    onChange={(e) => {
                      setForm((f) => ({
                        ...f,
                        campus: e.target.value as AdminCampus | "",
                      }));
                      setFieldError(null);
                    }}
                    className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                    required
                  >
                    <option value="" disabled>
                      Chọn cơ sở
                    </option>
                    <option value="NTL">NTL</option>
                    <option value="XVNT">XVNT</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block text-zinc-500">Vị trí</span>
                  <select
                    value={form.position}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, position: e.target.value }));
                      setFieldError(null);
                    }}
                    className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                  >
                    <option value="">— Chưa gán —</option>
                    {editing?.position &&
                    !(HR_POSITION_OPTIONS as readonly string[]).includes(
                      editing.position,
                    ) ? (
                      <option value={editing.position}>
                        {editing.position}
                      </option>
                    ) : null}
                    {HR_POSITION_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="block text-sm">
                  <span className="mb-1 block text-zinc-500">Team HR</span>
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-wewin-border p-2.5 sm:grid-cols-3">
                    {HR_TEAM_OPTIONS.map((opt) => {
                      const checked = form.hrTeams.includes(opt);
                      return (
                        <label
                          key={opt}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs text-zinc-700 hover:bg-zinc-50"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setForm((f) => ({
                                ...f,
                                hrTeams: toggleHrTeam(
                                  f.hrTeams,
                                  opt,
                                  e.target.checked,
                                ),
                              }));
                              setFieldError(null);
                            }}
                            className="h-3.5 w-3.5 rounded border-wewin-border accent-wewin-navy"
                          />
                          <span>{opt}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-zinc-700">
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, active: e.target.checked }));
                      setFieldError(null);
                    }}
                    className="h-4 w-4 rounded border-wewin-border accent-wewin-navy"
                  />
                  <span>Đang làm việc</span>
                </label>
              </>
            ) : null}

            {mode === "create" || mode === "password" ? (
              <label className="block text-sm">
                <span className="mb-1 block text-zinc-500">
                  {mode === "password" ? "Mật khẩu mới" : "Mật khẩu"}
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, password: e.target.value }));
                    setFieldError(null);
                  }}
                  className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                  required
                  maxLength={128}
                />
              </label>
            ) : null}
          </div>

          {fieldError ? (
            <p className="mt-3 text-sm text-rose-700" role="alert">
              {fieldError}
            </p>
          ) : null}

          <div className="sticky bottom-0 -mx-5 mt-5 flex justify-end gap-2 border-t border-wewin-border bg-white px-5 py-3">
            <button
              type="button"
              disabled={busy}
              onClick={closeDialog}
              className="rounded-lg border border-wewin-border px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover disabled:opacity-40"
            >
              {busy ? "Đang lưu…" : "Lưu"}
            </button>
          </div>
        </form>
      </dialog>

      {toast ? (
        <div
          className={`fixed bottom-5 right-5 z-50 max-w-sm rounded-xl border px-4 py-3 text-sm shadow-lg ${
            toast.error
              ? "border-rose-200 bg-rose-50 text-rose-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          }`}
          role="status"
        >
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}
