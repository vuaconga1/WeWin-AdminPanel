"use client";

import { useEffect, useState } from "react";
import { Send } from "lucide-react";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import type { ZaloDeskConversationDto } from "@/lib/zalo-desk/realtime-events";

type Props = {
  accountId: string;
  contactName: string;
  onSend: (recipient: ZaloDeskConversationDto) => void;
};

export function DeskCardRecipientPicker({
  accountId,
  contactName,
  onSend,
}: Props) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<ZaloDeskConversationDto[]>([]);
  const [recipient, setRecipient] = useState<ZaloDeskConversationDto | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    const timer = window.setTimeout(
      async () => {
        try {
          const params = new URLSearchParams({
            accountId,
            q: query.trim(),
            take: "100",
          });
          const res = await fetch(`/api/zalo-desk/conversations?${params}`, {
            signal: controller.signal,
            cache: "no-store",
          });
          if (!res.ok) throw new Error("LOAD_CONVERSATIONS_FAILED");
          const data: { conversations: ZaloDeskConversationDto[] } =
            await res.json();
          if (!controller.signal.aborted)
            setRows(
              data.conversations.filter((row) => row.accountId === accountId),
            );
        } catch {
          if (!controller.signal.aborted) setFailed(true);
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      },
      query ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [accountId, query, retry]);

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (recipient && !loading && !failed) onSend(recipient);
      }}
    >
      <p className="text-sm text-zinc-600">
        Danh thiếp của{" "}
        <strong className="text-wewin-navy">{contactName}</strong>
      </p>
      <input
        autoFocus
        type="search"
        aria-label="Tìm người nhận"
        placeholder="Tìm người hoặc nhóm nhận"
        maxLength={120}
        value={query}
        className="w-full rounded-lg border border-wewin-border px-3 py-2 text-sm"
        onChange={(e) => {
          setQuery(e.target.value);
          setRecipient(null);
        }}
      />
      <fieldset className="max-h-[42dvh] space-y-1 overflow-y-auto">
        <legend className="sr-only">Chọn hội thoại nhận danh thiếp</legend>
        {loading ? (
          <p role="status" className="py-3 text-sm text-zinc-500">
            Đang tải hội thoại…
          </p>
        ) : failed ? (
          <p role="alert" className="text-sm text-rose-700">
            Không tải được hội thoại.{" "}
            <button
              type="button"
              className="underline"
              onClick={() => setRetry((n) => n + 1)}
            >
              Thử lại
            </button>
          </p>
        ) : !rows.length ? (
          <p className="py-3 text-sm text-zinc-500">
            Không tìm thấy hội thoại.
          </p>
        ) : (
          rows.map((row) => (
            <label
              key={row.id}
              className="flex cursor-pointer items-center gap-3 rounded-lg p-2 hover:bg-wewin-bg has-checked:bg-wewin-accent-blue-bg"
            >
              <input
                type="radio"
                name="desk-card-recipient"
                checked={recipient?.id === row.id}
                onChange={() => setRecipient(row)}
              />
              <ZaloAvatar
                name={row.title}
                avatarUrl={row.avatarUrl}
                sizeClass="size-9"
              />
              <span className="min-w-0 text-sm">
                <span className="block truncate font-semibold">
                  {row.title}
                </span>
                {row.threadType === "GROUP" && (
                  <span className="text-xs text-zinc-500">Nhóm</span>
                )}
              </span>
            </label>
          ))
        )}
      </fieldset>
      <button
        type="submit"
        disabled={!recipient || loading || failed}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-wewin-accent-blue-bg px-3 py-2 text-sm font-semibold text-blue-800 disabled:opacity-50"
      >
        <Send size={15} /> Gửi danh thiếp
      </button>
    </form>
  );
}
