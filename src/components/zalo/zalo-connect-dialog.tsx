"use client";

import { useEffect } from "react";
import { Link2, X } from "lucide-react";
import type { ZaloOaAccount } from "@/lib/zalo/mock-data";
import type { ZaloPublicConfig } from "@/lib/zalo/types";

type Props = {
  oa: ZaloOaAccount;
  zalo: ZaloPublicConfig;
  onClose: () => void;
};

const primaryBtn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white transition hover:bg-wewin-navy-hover disabled:cursor-not-allowed disabled:opacity-60";

const ghostBtn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-wewin-border bg-white px-4 py-2 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-50";

export function ZaloConnectDialog({ oa, zalo, onClose }: Props) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-wewin-navy/50 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="zalo-connect-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-4 w-full max-w-lg rounded-2xl border border-wewin-border bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-wewin-border px-5 py-4">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-wewin-gold">
              WeWIN · Zalo OA
            </p>
            <h2
              id="zalo-connect-title"
              className="mt-1 text-lg font-bold text-zinc-900"
            >
              Kết nối {oa.label}
            </h2>
            <p className="mt-1 text-sm text-zinc-500">
              Một OA dùng chung NTL + XVNT. Admin OA bấm Cho phép trên Zalo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="space-y-4 px-5 py-4">
          <div
            className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${
              zalo.authorized
                ? "border-emerald-200 bg-emerald-50"
                : zalo.configured
                  ? "border-sky-200 bg-sky-50"
                  : "border-amber-200 bg-amber-50"
            }`}
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-wewin-navy shadow-sm">
              <Link2 className="h-5 w-5" aria-hidden />
            </span>
            <div className="min-w-0 text-sm">
              <p className="font-semibold text-zinc-900">{oa.oaName}</p>
              <p className="mt-0.5 text-xs text-zinc-600">
                {zalo.authorized
                  ? "Đã có access token trên server."
                  : zalo.configured
                    ? "Env sẵn sàng — chờ admin OA cấp quyền."
                    : "Thiếu biến môi trường Zalo trên server."}
              </p>
            </div>
          </div>

          <dl className="grid gap-2 rounded-xl border border-wewin-border bg-zinc-50/80 px-4 py-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-500">App ID</dt>
              <dd className="font-mono text-xs font-semibold text-wewin-navy">
                {zalo.appId || "—"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-500">OA ID</dt>
              <dd className="font-mono text-xs font-semibold text-wewin-navy">
                {zalo.oaId || "—"}
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-zinc-500">Callback</dt>
              <dd className="break-all font-mono text-[11px] text-zinc-700">
                {zalo.oauthCallbackUrl}
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-zinc-500">Webhook</dt>
              <dd className="break-all font-mono text-[11px] text-zinc-700">
                {zalo.webhookUrl}
              </dd>
            </div>
          </dl>

          <ol className="list-decimal space-y-2 pl-5 text-sm text-zinc-700">
            <li>
              Trên Zalo Developers, Callback URL ={" "}
              <span className="font-mono text-xs">{zalo.oauthCallbackUrl}</span>
            </li>
            <li>
              Webhook URL ={" "}
              <span className="font-mono text-xs">{zalo.webhookUrl}</span>
            </li>
            <li>
              Bấm nút bên dưới → đăng nhập tài khoản admin OA → Cho phép.
            </li>
          </ol>
        </div>

        <footer className="flex flex-wrap justify-end gap-2 border-t border-wewin-border px-5 py-4">
          <button type="button" className={ghostBtn} onClick={onClose}>
            Đóng
          </button>
          <a
            href={zalo.configured ? zalo.oauthStartPath : undefined}
            aria-disabled={!zalo.configured}
            className={primaryBtn}
            onClick={(e) => {
              if (!zalo.configured) e.preventDefault();
            }}
          >
            {zalo.authorized ? "Cấp lại quyền OA" : "Kết nối / Cấp quyền OA"}
          </a>
        </footer>
      </div>
    </div>
  );
}
