"use client";

import { Loader2, RefreshCw, UserRound } from "lucide-react";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";

type Props = {
  customerName: string | null;
  avatarUrl: string | null;
  userId: string | null;
  oaName: string;
  oaId: string;
  authorized: boolean;
  refreshing?: boolean;
  onRefreshProfile?: () => void;
};

export function ZaloOaInfoPanel({
  customerName,
  avatarUrl,
  userId,
  oaName,
  oaId,
  authorized,
  refreshing = false,
  onRefreshProfile,
}: Props) {
  if (!customerName) {
    return (
      <div className="grid h-full place-items-center px-4 text-center text-[12px] text-zinc-400">
        <div>
          <UserRound className="mx-auto mb-2 h-8 w-8" aria-hidden />
          Chưa chọn hội thoại
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="border-b border-[#eef0f2] px-4 py-3">
        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
          Khách hàng
        </p>
      </div>
      <div className="space-y-4 px-4 py-4">
        <div className="flex items-center gap-3">
          <ZaloAvatar
            name={customerName}
            avatarUrl={avatarUrl}
            sizeClass="h-14 w-14"
            textClass="text-base"
          />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold text-[#081c36]">
              {customerName}
            </p>
            <p className="mt-0.5 break-all text-[12px] text-zinc-500">
              {userId || "—"}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-[#e5e7eb] bg-[#f7f8fa] px-3 py-2.5">
          <p className="text-[11px] font-semibold text-zinc-500">OA</p>
          <p className="mt-0.5 text-[13px] font-medium text-[#081c36]">{oaName}</p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            ID {oaId || "—"} · {authorized ? "Đã ủy quyền" : "Chưa ủy quyền"}
          </p>
        </div>

        {onRefreshProfile ? (
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefreshProfile}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-[#e5e7eb] bg-white px-3 py-2 text-[13px] font-medium text-[#081c36] hover:bg-[#f5f6f8] disabled:opacity-60"
          >
            {refreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            )}
            Làm mới hồ sơ
          </button>
        ) : null}

        <p className="text-[11px] leading-relaxed text-zinc-500">
          Tên và avatar lấy từ OA API <code>user/detail</code>. Cập nhật realtime
          khi enrich xong.
        </p>
      </div>
    </div>
  );
}
