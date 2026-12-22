"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Send } from "lucide-react";
import { CHAT_ADD_ACCOUNT_EVENT } from "@/lib/chat-hub-events";

type PageRow = { id: string; pageId: string; name: string };
type ConversationRow = {
  id: string;
  displayName: string;
  lastPreview: string;
  lastMessageAt: string;
  unreadCount: number;
};
type MessageRow = {
  id: string;
  direction: "IN" | "OUT";
  body: string;
  sentAt: string;
};

type Props = { active?: boolean; canConnect: boolean; canSend: boolean };

export function MessengerApp({ active = true, canConnect, canSend }: Props) {
  const [pages, setPages] = useState<PageRow[]>([]);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [pageId, setPageId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [draft, setDraft] = useState("");
  const [connectOpen, setConnectOpen] = useState(false);
  const [form, setForm] = useState({ pageId: "", pageAccessToken: "", name: "" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadPages = useCallback(async () => {
    const res = await fetch("/api/messenger/pages", { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as
      | { pages?: PageRow[]; webhookUrl?: string; code?: string }
      | null;
    if (!res.ok) throw new Error(body?.code || "LOAD_FAILED");
    const next = body?.pages ?? [];
    setPages(next);
    setWebhookUrl(body?.webhookUrl || "");
    setPageId((current) => current ?? next[0]?.id ?? null);
    if (!next.length) setConnectOpen(true);
  }, []);

  const loadConversations = useCallback(async (id: string) => {
    const res = await fetch(`/api/messenger/conversations?pageId=${encodeURIComponent(id)}&take=50`, {
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as
      | { conversations?: ConversationRow[]; code?: string }
      | null;
    if (!res.ok) throw new Error(body?.code || "LOAD_FAILED");
    setConversations(body?.conversations ?? []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadPages()
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "LOAD_FAILED");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadPages]);

  useEffect(() => {
    if (!active || !pageId) return;
    void loadConversations(pageId).catch(() => undefined);
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void loadConversations(pageId).catch(() => undefined);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [active, pageId, loadConversations]);

  useEffect(() => {
    if (!active) return;
    function onAdd() {
      if (canConnect) setConnectOpen(true);
    }
    window.addEventListener(CHAT_ADD_ACCOUNT_EVENT, onAdd);
    return () => window.removeEventListener(CHAT_ADD_ACCOUNT_EVENT, onAdd);
  }, [active, canConnect]);

  async function openConversation(id: string) {
    setSelectedId(id);
    const res = await fetch(`/api/messenger/conversations/${encodeURIComponent(id)}?take=50`, {
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as
      | { messages?: MessageRow[]; code?: string }
      | null;
    if (!res.ok) {
      setError(body?.code || "LOAD_FAILED");
      return;
    }
    setMessages(body?.messages ?? []);
    setConversations((rows) =>
      rows.map((row) => (row.id === id ? { ...row, unreadCount: 0 } : row)),
    );
  }

  async function connectPage() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/messenger/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const body = (await res.json().catch(() => null)) as { page?: PageRow; code?: string } | null;
      if (!res.ok || !body?.page) throw new Error(body?.code || "MESSENGER_CONNECT_FAILED");
      setForm({ pageId: "", pageAccessToken: "", name: "" });
      setConnectOpen(false);
      await loadPages();
      setPageId(body.page.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "MESSENGER_CONNECT_FAILED");
    } finally {
      setSaving(false);
    }
  }

  async function sendReply() {
    if (!selectedId || !draft.trim() || !canSend) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/messenger/conversations/${encodeURIComponent(selectedId)}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: draft.trim() }),
      });
      const body = (await res.json().catch(() => null)) as { message?: MessageRow; code?: string } | null;
      if (!res.ok || !body?.message) throw new Error(body?.code || "MESSENGER_SEND_FAILED");
      setMessages((rows) => [...rows, body.message!]);
      setDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "MESSENGER_SEND_FAILED");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-[#eef2f6]">
        <Loader2 className="h-7 w-7 animate-spin text-wewin-navy" aria-label="Đang tải" />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      {error ? (
        <p className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">{error}</p>
      ) : null}
      {connectOpen ? (
        <section className="border-b border-wewin-border bg-zinc-50 px-4 py-4 sm:px-5">
          <h2 className="text-base font-bold text-zinc-900">Thêm Messenger Fanpage</h2>
          <p className="mt-1 text-xs text-zinc-500">
            Dán Page ID và Page Access Token. Token được mã hóa, không trả về trình duyệt.
          </p>
          {webhookUrl ? (
            <p className="mt-2 break-all text-xs text-zinc-600">Webhook: {webhookUrl}</p>
          ) : null}
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <input
              className="rounded-lg border border-wewin-border px-3 py-2 text-sm"
              placeholder="Page ID"
              value={form.pageId}
              onChange={(e) => setForm((prev) => ({ ...prev, pageId: e.target.value }))}
            />
            <input
              className="rounded-lg border border-wewin-border px-3 py-2 text-sm"
              placeholder="Tên gợi nhớ (tuỳ chọn)"
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
            />
            <input
              className="rounded-lg border border-wewin-border px-3 py-2 text-sm"
              placeholder="Page Access Token"
              type="password"
              value={form.pageAccessToken}
              onChange={(e) => setForm((prev) => ({ ...prev, pageAccessToken: e.target.value }))}
            />
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={!canConnect || saving}
              onClick={() => void connectPage()}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Kết nối Fanpage
            </button>
            {pages.length ? (
              <button
                type="button"
                className="rounded-lg border border-wewin-border px-4 py-2 text-sm font-semibold text-zinc-700"
                onClick={() => setConnectOpen(false)}
              >
                Đóng
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[280px] shrink-0 flex-col border-r border-wewin-border">
          <div className="flex items-center gap-2 border-b border-wewin-border px-3 py-3">
            <select
              className="min-w-0 flex-1 rounded-lg border border-wewin-border px-2 py-2 text-sm"
              value={pageId ?? ""}
              onChange={(e) => {
                setPageId(e.target.value || null);
                setSelectedId(null);
                setMessages([]);
              }}
            >
              {pages.map((page) => (
                <option key={page.id} value={page.id}>
                  {page.name}
                </option>
              ))}
            </select>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {conversations.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => void openConversation(row.id)}
                  className={`w-full px-3 py-3 text-left hover:bg-zinc-50 ${
                    selectedId === row.id ? "bg-wewin-accent-blue-bg" : ""
                  }`}
                >
                  <strong className="block truncate text-sm text-zinc-900">{row.displayName}</strong>
                  <span className="mt-0.5 block truncate text-xs text-zinc-500">{row.lastPreview}</span>
                </button>
              </li>
            ))}
            {!conversations.length ? (
              <li className="px-3 py-8 text-center text-sm text-zinc-500">
                {pages.length ? "Chưa có hội thoại Messenger." : "Chưa kết nối Fanpage."}
              </li>
            ) : null}
          </ul>
        </aside>
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-[#f7f8fa] p-4">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.direction === "OUT" ? "justify-end" : "justify-start"}`}
              >
                <p
                  className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm ${
                    message.direction === "OUT"
                      ? "bg-wewin-navy text-white"
                      : "bg-white text-zinc-900"
                  }`}
                >
                  {message.body}
                </p>
              </div>
            ))}
          </div>
          <form
            className="flex gap-2 border-t border-wewin-border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void sendReply();
            }}
          >
            <input
              className="min-w-0 flex-1 rounded-lg border border-wewin-border px-3 py-2 text-sm"
              placeholder="Nhập tin nhắn"
              value={draft}
              disabled={!selectedId || !canSend}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button
              type="submit"
              disabled={!selectedId || !canSend || saving || !draft.trim()}
              className="grid h-10 w-10 place-items-center rounded-lg bg-wewin-navy text-white disabled:opacity-60"
              aria-label="Gửi"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
