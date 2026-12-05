"use client";

import { useEffect, useRef, useState } from "react";
import { KeyRound } from "lucide-react";

const ERROR_MAP: Record<string, string> = {
  WEAK_PASSWORD: "Mật khẩu mới 8–128 ký tự, gồm ít nhất một chữ và một số.",
  SAME_PASSWORD: "Mật khẩu mới phải khác mật khẩu hiện tại.",
  BAD_CURRENT_PASSWORD: "Mật khẩu hiện tại không đúng.",
  LOGIN_REQUIRED: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
  FORBIDDEN_ROLE: "Tài khoản không được phép đổi mật khẩu.",
  NOT_FOUND: "Không tìm thấy tài khoản.",
  INVALID_INPUT: "Dữ liệu không hợp lệ.",
  SERVER_ERROR: "Không đổi được mật khẩu. Thử lại sau.",
};

type Props = {
  open: boolean;
  onClose: () => void;
  accountLabel: string;
};

export function ChangePasswordDialog({ open, onClose, accountLabel }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setFieldError(null);
      setDone(false);
      setBusy(false);
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  function handleClose() {
    if (busy) return;
    onClose();
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFieldError(null);

    if (newPassword !== confirmPassword) {
      setFieldError("Xác nhận mật khẩu không khớp.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const body = (await res.json().catch(() => null)) as {
        code?: string;
        message?: string;
      } | null;
      if (!res.ok) {
        const code = body?.code || "SERVER_ERROR";
        setFieldError(
          ERROR_MAP[code] || body?.message || ERROR_MAP.SERVER_ERROR,
        );
        return;
      }
      setDone(true);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      setFieldError(ERROR_MAP.SERVER_ERROR);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="w-[min(100%,420px)] rounded-2xl border border-wewin-border bg-white p-0 shadow-xl backdrop:bg-wewin-navy/40"
      onClose={handleClose}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
    >
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sky-100 text-sky-800">
            <KeyRound className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-wewin-navy">Đổi mật khẩu</h3>
            <p className="mt-1 text-sm text-zinc-500">
              Đổi mật khẩu cho tài khoản{" "}
              <span className="font-medium text-zinc-700">{accountLabel}</span>.
            </p>
          </div>
        </div>

        {done ? (
          <div className="mt-4 space-y-4">
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              Đã đổi mật khẩu thành công.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover"
              >
                Đóng
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-4 space-y-3">
              <label className="block text-sm">
                <span className="mb-1 block text-zinc-500">Mật khẩu hiện tại</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    setFieldError(null);
                  }}
                  className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                  required
                />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block text-zinc-500">Mật khẩu mới</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    setFieldError(null);
                  }}
                  className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                  required
                />
                <span className="mt-1 block text-xs text-zinc-400">
                  Tối thiểu 8 ký tự, có chữ và số.
                </span>
              </label>
              <label className="block text-sm">
                <span className="mb-1 block text-zinc-500">
                  Xác nhận mật khẩu mới
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    setFieldError(null);
                  }}
                  className="w-full rounded-lg border border-wewin-border px-3 py-2 outline-none focus:ring-2 focus:ring-wewin-accent-blue/30"
                  required
                />
              </label>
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
                onClick={handleClose}
                className="rounded-lg border border-wewin-border px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
              >
                Huỷ
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover disabled:opacity-40"
              >
                {busy ? "Đang lưu…" : "Đổi mật khẩu"}
              </button>
            </div>
          </>
        )}
      </form>
    </dialog>
  );
}
