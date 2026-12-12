"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Camera,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Users,
} from "lucide-react";
import { AvatarCropDialog } from "@/components/avatar-crop-dialog";
import {
  cachedFetch,
  invalidateCachePrefix,
  isCacheFresh,
  peekCache,
} from "@/lib/client-cache";

const USERS_CACHE_PREFIX = "/api/admin/users";
const USERS_TTL_MS = 30_000;

type AdminRole =
  | "ADMIN"
  | "OFFICE"
  | "ACA"
  | "ACCOUNTANT"
  | "LEADER"
  | "TEACHER"
  | "TA";

type AccountRow = {
  id: string;
  email: string;
  username: string;
  fullName: string | null;
  role: AdminRole;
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
  password: string;
};

const EMPTY_FORM: FormState = {
  email: "",
  username: "",
  fullName: "",
  role: "OFFICE",
  password: "",
};

const ROLE_LABEL: Record<AdminRole, string> = {
  ADMIN: "Admin",
  OFFICE: "Office",
  ACA: "ACA",
  ACCOUNTANT: "Kế toán",
  LEADER: "Leader",
  TEACHER: "Teacher",
  TA: "TA",
};

const ROLE_CLASS: Record<AdminRole, string> = {
  ADMIN: "bg-amber-100 text-amber-800 border-amber-200",
  OFFICE: "bg-sky-100 text-sky-800 border-sky-200",
  ACA: "bg-violet-100 text-violet-800 border-violet-200",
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
  AVATAR_REQUIRED: "Vui lòng chọn ảnh đại diện.",
  AVATAR_TOO_LARGE: "Ảnh đại diện tối đa 1MB.",
  AVATAR_TYPE_INVALID: "Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP.",
};

function rowInitials(row: AccountRow) {
  const name = row.fullName || row.username;
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("") || "?"
  );
}

function avatarSrc(userId: string, updatedAt: string) {
  return `/api/admin/users/${userId}/avatar?v=${encodeURIComponent(updatedAt)}`;
}

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString("vi-VN", {
    timeZone: "Asia/Bangkok",
  });
}

function messageFromBody(body: { code?: string; message?: string } | null) {
  if (!body) return "Thao tác thất bại.";
  if (body.message) return body.message;
  if (body.code && FIELD_ERROR[body.code]) return FIELD_ERROR[body.code];
  return body.code || "Thao tác thất bại.";
}

type Props = {
  currentUserId: string;
};

export function AdminAccounts({ currentUserId }: Props) {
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
  const [avatarTarget, setAvatarTarget] = useState<AccountRow | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropUrl, setCropUrl] = useState<string | null>(null);
  const [cropError, setCropError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function showToast(text: string, isError = false) {
    setToast({ text, error: isError });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }

  const load = useCallback(async (force = false) => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "30",
      role,
    });
    if (q.trim()) params.set("q", q.trim());
    const cacheKey = `${USERS_CACHE_PREFIX}?${params}`;

    if (!force) {
      const cached = peekCache<ListResponse>(cacheKey);
      if (cached) {
        setData(cached);
        setError(null);
        setLoading(false);
        if (isCacheFresh(cacheKey)) return;
      }
    }

    if (force || !peekCache<ListResponse>(cacheKey)) setLoading(true);
    setError(null);
    try {
      const body = await cachedFetch<ListResponse>(
        cacheKey,
        async () => {
          const res = await fetch(cacheKey, { cache: "no-store" });
          const json = (await res.json().catch(() => null)) as ListResponse | null;
          if (!res.ok) {
            throw new Error(messageFromBody(json));
          }
          return json as ListResponse;
        },
        USERS_TTL_MS,
        { force },
      );
      setData(body);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Không tải được danh sách tài khoản.",
      );
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [page, q, role]);

  useEffect(() => {
    void load();
  }, [load]);

  function bustUsersCacheAndReload() {
    invalidateCachePrefix(USERS_CACHE_PREFIX);
    void load(true);
  }

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (cropUrl) URL.revokeObjectURL(cropUrl);
    };
  }, [cropUrl]);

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

  function openAvatarPicker(row: AccountRow) {
    if (busy) return;
    setAvatarTarget(row);
    setCropError(null);
    avatarInputRef.current?.click();
  }

  function onAvatarFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !avatarTarget) return;
    if (cropUrl) URL.revokeObjectURL(cropUrl);
    setCropUrl(URL.createObjectURL(file));
    setCropError(null);
    setCropOpen(true);
  }

  function closeCrop() {
    if (busy) return;
    setCropOpen(false);
    setCropError(null);
    setAvatarTarget(null);
    if (cropUrl) {
      URL.revokeObjectURL(cropUrl);
      setCropUrl(null);
    }
  }

  async function saveCroppedAvatar(file: File) {
    if (!avatarTarget) return;
    setBusy(true);
    setCropError(null);
    try {
      const body = new FormData();
      body.append("avatar", file);
      const res = await fetch(`/api/admin/users/${avatarTarget.id}/avatar`, {
        method: "POST",
        body,
      });
      const json = (await res.json().catch(() => null)) as {
        code?: string;
        message?: string;
        avatarUpdatedAt?: string;
      } | null;
      if (!res.ok) {
        setCropError(messageFromBody(json));
        return;
      }
      const updatedAt = json?.avatarUpdatedAt || new Date().toISOString();
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((row) =>
                row.id === avatarTarget.id
                  ? { ...row, avatarUpdatedAt: updatedAt }
                  : row,
              ),
            }
          : prev,
      );
      invalidateCachePrefix(USERS_CACHE_PREFIX);
      if (avatarTarget.id === currentUserId) {
        window.dispatchEvent(
          new CustomEvent("wewin-avatar-updated", {
            detail: { avatarUpdatedAt: updatedAt },
          }),
        );
      }
      showToast(
        avatarTarget.id === currentUserId
          ? "Đã cập nhật ảnh đại diện."
          : `Đã cập nhật ảnh đại diện cho ${avatarTarget.username}.`,
      );
      setCropOpen(false);
      setAvatarTarget(null);
      if (cropUrl) {
        URL.revokeObjectURL(cropUrl);
        setCropUrl(null);
      }
    } catch {
      setCropError("Không kết nối được máy chủ.");
    } finally {
      setBusy(false);
    }
  }

  async function submitForm(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !mode) return;
    setBusy(true);
    setFieldError(null);

    try {
      if (mode === "create") {
        const res = await fetch("/api/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: form.email,
            username: form.username,
            fullName: form.fullName,
            role: form.role,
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
        showToast("Đã tạo tài khoản.");
        setMode(null);
        invalidateCachePrefix(USERS_CACHE_PREFIX);
        if (page !== 1) setPage(1);
        else void load(true);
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
        return;
      }

      const res = await fetch(`/api/admin/users/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.email,
          username: form.username,
          fullName: form.fullName,
          role: form.role,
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
      showToast("Đã cập nhật tài khoản.");
      setMode(null);
      bustUsersCacheAndReload();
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
      showToast("Đã xoá tài khoản.");
      bustUsersCacheAndReload();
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
              Admin only
            </p>
            <h1 className="mt-1 text-2xl font-bold text-wewin-navy">
              Quản lý tài khoản & role
            </h1>
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              <Link
                href="/admin"
                className="inline-flex items-center gap-1.5 rounded-lg border border-wewin-border px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-50"
              >
                <Shield className="h-3.5 w-3.5" aria-hidden />
                Nhật ký đăng nhập
              </Link>
            </div>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover"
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
              <option value="OFFICE">Office</option>
              <option value="ACA">ACA</option>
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
                  <th className="px-4 py-3 font-semibold">Avatar</th>
                  <th className="px-4 py-3 font-semibold">Tài khoản</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Tạo lúc</th>
                  <th className="px-4 py-3 font-semibold text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => {
                  const isSelf = row.id === currentUserId;
                  const initials = rowInitials(row);
                  return (
                    <tr
                      key={row.id}
                      className="border-t border-wewin-border/80 align-middle"
                    >
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openAvatarPicker(row)}
                          className="group relative grid h-11 w-11 place-items-center overflow-hidden rounded-full bg-wewin-navy text-xs font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wewin-gold disabled:opacity-40"
                          title="Đổi ảnh đại diện"
                          aria-label={`Đổi ảnh đại diện ${row.username}`}
                        >
                          {row.avatarUpdatedAt ? (
                            // eslint-disable-next-line @next/next/no-img-element -- authenticated admin avatar API
                            <img
                              src={avatarSrc(row.id, row.avatarUpdatedAt)}
                              alt=""
                              className="h-full w-full object-cover"
                              draggable={false}
                            />
                          ) : (
                            <span aria-hidden>{initials}</span>
                          )}
                          <span className="absolute inset-0 grid place-items-center bg-black/0 transition group-hover:bg-black/40">
                            <Camera
                              className="h-4 w-4 text-white opacity-0 transition group-hover:opacity-100"
                              aria-hidden
                            />
                          </span>
                          <span className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full border-2 border-white bg-wewin-navy text-white shadow-sm">
                            <Camera className="h-2.5 w-2.5" aria-hidden />
                          </span>
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-zinc-900">
                          {row.fullName || row.username}
                          {isSelf ? (
                            <span className="ml-2 text-[11px] font-semibold uppercase tracking-wide text-wewin-gold">
                              Bạn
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
                      <td className="whitespace-nowrap px-4 py-3 text-zinc-600">
                        {formatWhen(row.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-1.5">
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
                          <button
                            type="button"
                            disabled={busy || isSelf}
                            onClick={() => void onDelete(row)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            Xoá
                          </button>
                        </div>
                      </td>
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
        className="w-[min(100%,440px)] rounded-2xl border border-wewin-border bg-white p-0 shadow-xl backdrop:bg-wewin-navy/40"
        onClose={closeDialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <form noValidate onSubmit={(e) => void submitForm(e)} className="p-5">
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
                    <option value="OFFICE">Office</option>
                    <option value="ACA">ACA</option>
                    <option value="ACCOUNTANT">Kế toán</option>
                    <option value="LEADER">Leader</option>
                    <option value="TEACHER">Teacher</option>
                    <option value="TA">TA</option>
                    <option value="ADMIN">Admin</option>
                  </select>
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

          <div className="mt-5 flex justify-end gap-2">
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

      <input
        ref={avatarInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        tabIndex={-1}
        onChange={onAvatarFileChange}
      />

      <AvatarCropDialog
        open={cropOpen}
        imageUrl={cropUrl}
        busy={busy}
        error={cropError}
        title="Chọn ảnh đại diện"
        hint={
          avatarTarget
            ? `Ảnh đại diện của ${avatarTarget.fullName || avatarTarget.username} hiển thị trong panel WeWIN.`
            : "Ảnh đại diện hiển thị trong panel WeWIN."
        }
        onClose={closeCrop}
        onSave={saveCroppedAvatar}
      />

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
