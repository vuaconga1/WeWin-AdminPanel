"use client";

import { Loader2, Plus, QrCode, RefreshCw } from "lucide-react";
import type { ZaloDeskAccountDto } from "@/lib/zalo-desk/realtime-events";

type Props = {
  qr: string | null;
  busy: boolean;
  error: string | null;
  accounts: ZaloDeskAccountDto[];
  selectedAccountId: string | null;
  onRetry: () => void;
  onSelectAccount: (account: ZaloDeskAccountDto) => void;
  onDismissError: () => void;
  canAddAccount?: boolean;
  onAddAccount?: () => void;
};

function qrSrc(qr: string) {
  return qr.startsWith("data:") ? qr : `data:image/png;base64,${qr}`;
}

/** Zalo-Web-style QR gate — shown until at least one Desk nick is CONNECTED. */
export function ZaloDeskQrLogin({
  qr,
  busy,
  error,
  accounts,
  selectedAccountId,
  onRetry,
  onSelectAccount,
  onDismissError,
  canAddAccount = false,
  onAddAccount,
}: Props) {
  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center overflow-auto bg-[#eef2f6] px-4 py-8">
      <div className="mb-6 text-center">
        <p className="text-[42px] font-bold leading-none tracking-tight text-[#0068ff]">
          Zalo
        </p>
        <p className="mx-auto mt-3 max-w-[280px] text-[14px] leading-snug text-[#081c36]">
          Đăng nhập tài khoản Zalo để kết nối với WeWIN Desk
        </p>
      </div>

      <div className="w-full max-w-[400px] overflow-hidden rounded-xl bg-white shadow-[0_8px_30px_rgb(8_28_54_/0.08)]">
        <div className="flex items-center justify-between border-b border-[#f0f1f3] px-5 py-3.5">
          <h1 className="text-[16px] font-semibold text-[#081c36]">
            Đăng nhập qua mã QR
          </h1>
          <button
            type="button"
            onClick={onRetry}
            disabled={busy}
            title="Lấy mã QR mới"
            aria-label="Lấy mã QR mới"
            className="grid h-8 w-8 place-items-center rounded-lg text-[#0068ff] hover:bg-[#e8f3ff] disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden />
            )}
          </button>
        </div>

        <div className="flex flex-col items-center px-6 py-7">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrSrc(qr)}
              alt="Mã QR đăng nhập Zalo Desk"
              className="h-[220px] w-[220px] rounded-lg bg-white object-contain"
            />
          ) : (
            <div className="flex h-[220px] w-[220px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[#d0d5dd] bg-[#f7f8fa] text-[#6b7280]">
              {busy ? (
                <>
                  <Loader2
                    className="h-8 w-8 animate-spin text-[#0068ff]"
                    aria-hidden
                  />
                  <p className="px-4 text-center text-[12px]">
                    Đang lấy mã QR từ Zalo…
                  </p>
                </>
              ) : (
                <>
                  <QrCode className="h-10 w-10 text-[#9ca3af]" aria-hidden />
                  <p className="px-4 text-center text-[12px]">
                    Chưa có mã QR — bấm làm mới
                  </p>
                </>
              )}
            </div>
          )}

          <p className="mt-5 text-center text-[14px] font-medium leading-snug text-[#0068ff]">
            Chỉ dùng để đăng nhập
            <br />
            Zalo Desk trên WeWIN
          </p>

          {error ? (
            <div className="mt-4 w-full rounded-lg bg-rose-50 px-3 py-2 text-center text-[12px] text-rose-700">
              {error}
              <button
                type="button"
                className="ml-2 underline"
                onClick={onDismissError}
              >
                Ẩn
              </button>
            </div>
          ) : null}

          <button
            type="button"
            disabled={busy}
            onClick={onRetry}
            className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-[#0068ff] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#0059db] disabled:opacity-60"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {busy ? "Đang tạo QR…" : qr ? "Lấy QR mới" : "Tạo mã QR"}
          </button>
        </div>

        {accounts.length > 1 || canAddAccount ? (
          <div className="border-t border-[#f0f1f3] px-4 py-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
              Chọn nick
            </p>
            <ul className="flex flex-wrap items-center gap-2">
              {accounts.map((a) => {
                const active = a.id === selectedAccountId;
                return (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => onSelectAccount(a)}
                      className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition ${
                        active
                          ? "bg-[#0068ff] text-white"
                          : "bg-[#f0f2f5] text-[#081c36] hover:bg-[#e5e7eb]"
                      }`}
                    >
                      {a.displayName || a.label}
                    </button>
                  </li>
                );
              })}
              {canAddAccount && onAddAccount ? (
                <li>
                  <button
                    type="button"
                    title="Thêm tài khoản"
                    aria-label="Thêm tài khoản"
                    disabled={busy}
                    onClick={onAddAccount}
                    className="grid h-8 w-8 place-items-center rounded-full bg-[#e8f3ff] text-[#0068ff] hover:bg-[#d6e9ff] disabled:opacity-60"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </div>

      <p className="mt-6 max-w-[360px] text-center text-[12px] leading-relaxed text-zinc-500">
        Mở Zalo trên điện thoại → Quét mã QR. Sau khi đăng nhập thành công, giao
        diện Desk sẽ hiện ngay.
      </p>
    </div>
  );
}
